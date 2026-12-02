/**
 * po-shell — deterministic harness for Pi.
 *
 * This extension is the adapter between Pi and the po-shell kernel.
 * The kernel owns state (tasks, memory, reviews, policy, events).
 * Pi owns the model loop.
 */

import { Type } from "typebox";
import fs from "node:fs";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Box, Container, Text } from "@earendil-works/pi-tui";
import {
  cacheLabel,
  contextLabel,
  createRecencyGate,
  creditLabel,
  dirtyCount,
  footerLine,
  formatCall,
  formatFrame,
  formatResult,
  gitLabel,
  homePath,
  hintBlock,
  isolationPrompt,
  modelLabel,
  oneLine,
  panelRows,
  shouldShowPanel,
  shortModel,
  taskLabel,
  textWidth,
} from "../src/minimal-ui.js";
import { applyUiMode, panelMode, setPanelMode, uiMode } from "../src/ui.js";
import { activeDirectives, getContext, searchContext } from "../src/context.js";
import { confirmDestructive, planApprovalTitle, PLAN_APPROVE, PLAN_REJECT } from "../src/confirm.js";
import { buildMission, buildSubagentArgs, capReport, delegationMeta, partialReport, readContextFiles, runPiJson, usageTotal } from "../src/delegate.js";
import { formatCredits, costSummary, recordCost } from "../src/costs.js";
import { createSubagentScratch, listScratch, DEFAULT_TTL_MS, REAPER_INTERVAL_MS, reapSpawns, killSpawned, renewSpawn } from "../src/scratch.js";
import { detectSpawns } from "../src/spawns.js";
import { memoryAction, taskAction } from "../src/tool-defaults.js";
import { PACKAGE_ROOT } from "../src/shell.js";
import { mutatingCommand } from "../src/policy.js";
import { semanticConfig } from "../src/semantic.js";
import { cacheHit, planLines, sessionMetrics, statsLines, evaluateHints, hitRateRing } from "../src/stats.js";
import { windowFrame, windowWidth } from "../src/window.js";
import { askOptions, isFollowUp } from "../src/decisions.js";
import { looksUnfilled } from "../src/scaffold.js";
import { budgetCheck, roleBudgets, roleTools, validateMission } from "../src/subagent-roles.js";
import { createWorktree, worktreeChanges, worktreesDir } from "../src/worktree.js";
import { fetchUsage } from "../src/nan-usage.js";
import {
  activeTask,
  addDecision,
  appendEvent,
  attributableTask,
  checkPolicy,
  createTask,
  freezeReview,
  getTask,
  init,
  isInitialized,
  knowledgeSince,
  listTasks,
  loadConfig,
  latestReview,
  taskLabelOf,
  messagePromptTokens,
  missionContextFiles,
  saveContextPressure,
  poShellPath,
  readContextPressure,
  renderContext,
  renderStatus,
  reviewDiff,
  runChecks,
  saveAgentArtifact,
  saveMemory,
  updateTask,
} from "../src/kernel.js";
import { addDiscoveryBytes, bumpDiscovery } from "../src/discovery.js";


function text(value: string) {
  return { content: [{ type: "text" as const, text: value }], details: undefined };
}

/** Atomic JSON write, mirrored from scratch.js writeJsonPrivate. */
function writeJsonPrivate(file: string, value: unknown) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, file);
  } catch (error) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // Ya se renombró o nunca existió.
    }
    throw error;
  }
}

/** Find a session scratch ledger by its id. */
function findLedger(id: string) {
  const items = listScratch();
  return items.find((i) => i.ledger.id === id);
}

/** Best-effort pgrep for a command string; returns pid or null. */
function pgrepCommand(firstToken: string): number | null {
  try {
    const out = execFileSync("pgrep", ["-f", firstToken.split(/\s+/)[0]], {
      encoding: "utf8",
      timeout: 500,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const line = out.trim().split(/\n/)[0];
    const pid = Number(line);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function snapshotTask(cwd: string, task: any) {
  if (!task) return;
  try {
    saveMemory(cwd, {
      title: `Task state: ${task.id}`,
      what: `${task.title} · ${task.phase} · risk ${task.risk}`,
      why: "Automatic state snapshot for fast resume.",
      where: task.scope || "",
      learned: `next: ${task.next || "(none)"}; evidence: ${(task.evidence ?? []).length}`,
      type: "state",
      scope: "project",
      topic: `state/${task.id}`,
      status: "active",
    });
  } catch {
    // A snapshot must never block the task operation.
  }
}

// Informational, never a gate: the closing of a task names the memory it lacks
// and moves on. `snapshotTask` runs after this read, so the automatic state
// memory cannot mask the line it is meant to trigger.
const MEMORY_NUDGE = "memoria: 0 desde implementing — si aprendiste la causa, guardala";

function memoryNudge(cwd: string, task: any) {
  if (!task?.implementingAt) return "";
  try {
    return knowledgeSince(cwd, task).total === 0 ? MEMORY_NUDGE : "";
  } catch {
    return "";
  }
}

/** The echo of a phase: closing a task that passed through implementing. */
function closingNudge(cwd: string, task: any) {
  if (!["ready", "delivered"].includes(String(task?.phase ?? ""))) return "";
  return memoryNudge(cwd, task);
}

function taskSummary(task: any) {
  if (!task) return "(sin tarea)";
  return [
    `${taskLabelOf(task)} · ${task.id} · ${task.phase} · riesgo ${task.risk}`,
    `título: ${task.title}`,
    task.scope ? `scope: ${task.scope}` : "",
    task.outOfScope ? `out of scope: ${task.outOfScope}` : "",
    task.planSummary ? `resumen: ${task.planSummary}` : "",
    task.plan ? `plan:
${task.plan}` : "",
    `delegación: ${task.delegation ?? "inline"}`,
    task.isolation === "worktree" ? `aislamiento: worktree · ${isolationCommand(task)}` : "",
    task.next ? `próximo paso: ${task.next}` : "",
    `evidencia: ${(task.evidence ?? []).length}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export default function poShellExtension(pi: ExtensionAPI) {
  let pendingCheckpoint = "";

  /* ------------------------------- display ------------------------------- */

  // The mode is read at render time, so `/ui` switches without a reload.
  let minimal = uiMode(process.env) === "minimal";

  /* -------------------------------- footer -------------------------------- */

  // Session credits: the orchestrator's own turns, as Pi reports them. Children
  // need `session_id` on cost_events, which is phase 2 of the design.
  let sessionCredits = 0;
  let sessionCreditsKnown = true;
  // Session prompt-cache aggregation for the footer hit-rate label.
  let sessionCacheRead = 0;
  let sessionInput = 0;

  /* ------------------------- hint state (session memory) ----------------- */

  /** Per-signal last-seen level and whether that level was already shown. */
  let hintCtxLevel = "ok";
  let hintCtxShown = false;
  let hintCacheLevel = "ok";
  let hintCacheShown = false;
  let hintCompactionLevel = "ok";
  let hintCompactionShown = false;
  /** Compaction counter accumulated from session_compact events. */
  let hintCompactionCount = 0;
  /** Ring buffer of last 5 per-turn hit rates for repeated-invalidation. */
  const hitRateRingBuffer = hitRateRing(5);
  /** Evaluated hint levels stored once per turn, read by footer render. */
  let hintLevels: { ctx: { level: string; text: string }; cache: { level: string; text: string }; compaction: { level: string; text: string } } | null = null;

  const GIT_TTL_MS = 2000;
  const TASK_TTL_MS = 1000;
  let gitCache: { cwd: string; at: number; branch: string; dirty: number } | null = null;
  let taskCache: { cwd: string; at: number; task: any } | null = null;

  /** Pi's session id, so costs can be summed per session, orchestrator plus children. */
  function sessionIdOf(ctx: any) {
    try {
      return String(ctx.sessionManager?.getSessionId?.() ?? "").trim();
    } catch {
      return "";
    }
  }

  function addSessionCredits(cost: any) {
    if (!cost) return;
    sessionCredits += Number(cost.credits) || 0;
    if (!cost.known) sessionCreditsKnown = false;
  }

  /** Branch and dirty count. The footer renders on every frame, so this caches. */
  function gitState(cwd: string, branch: string) {
    const now = Date.now();
    if (gitCache && gitCache.cwd === cwd && now - gitCache.at < GIT_TTL_MS) return gitCache;
    const name = oneLine(branch, 40);
    let dirty = 0;
    try {
      dirty = dirtyCount(
        execFileSync("git", ["status", "--porcelain"], {
          cwd,
          encoding: "utf8",
          timeout: 1500,
          stdio: ["ignore", "pipe", "ignore"],
        }),
      );
    } catch {
      // Not a repository, or no git on PATH: the branch alone has to do.
    }
    gitCache = { cwd, at: now, branch: name, dirty };
    return gitCache;
  }

  function currentTask(cwd: string) {
    const now = Date.now();
    if (taskCache && taskCache.cwd === cwd && now - taskCache.at < TASK_TTL_MS) return taskCache.task;
    let task: any = null;
    try {
      task = activeTask(cwd);
    } catch {
      task = null;
    }
    taskCache = { cwd, at: now, task };
    return task;
  }

  // Cache for approvePlanText so the file owner stays the single source of
  // truth across rapid re-renders while the approval dialog blocks.
  const APPROVE_PLAN_TTL_MS = 1000;
  let approvePlanCache: { cwd: string; id: string; at: number; summary: string } | null = null;

  // ---- Frame cache (U1) & recency gate (U2) ----

  /** Frame cache: key → lines. `invalidate()` clears it. */
  let frameCacheInvalidated = false;
  const frameCache = new Map<string, string[]>();

  /**
   * Build a frame component with content-based caching.
   *
   * The caller supplies a key that uniquely identifies the content being built
   * (tool name, args, result, expanded, cwd, theme ref). When the key matches
   * a cached entry the lines are returned without re-computing, so Pi's diff
   * can reuse the same reference.  `invalidate()` forces a re-compute on the
   * next render.
   */
  function frameComponent(build: (width: number) => string[], key: string | (() => string)) {
    return {
      _fc: key,
      render(width: number, context?: any): string[] {
        if (frameCacheInvalidated) {
          frameCache.clear();
          frameCacheInvalidated = false;
        }

        const effectiveKey = typeof key === "function" ? key() : key;
        const cached = frameCache.get(effectiveKey);

        // If Pi passes back our own component with matching key, use the cache.
        if (context?.lastComponent && context.lastComponent._fc === effectiveKey) {
          if (cached) return cached;
        }

        if (cached) return cached;

        const lines = build(Math.min(Math.trunc(Number(width)) || 80, 140));
        frameCache.set(effectiveKey, lines);
        return lines;
      },
      invalidate() {
        frameCacheInvalidated = true;
      },
    };
  }

  /**
   * Derive a stable key for the recency gate when toolCallId is absent.
   */
  function stableKey(toolName: string, args: any): string {
    try {
      return `${toolName}:${JSON.stringify(args).slice(0, 200)}`;
    } catch {
      return `${toolName}:${String(args)}`;
    }
  }

  /** One recency gate per session: 50 most recent tool calls stay expanded. */
  const recencyGate = createRecencyGate(50, 500);

  /** Read the active task summary for an in-flight approve call.
   *
   * The human expands the row *while* the tool is running; result is null
   * there, so we read from live state instead.  One second of cache keeps
   * the file system calls from piling up across frames.
   */
  function approvePlanText(cwd: string, id: string | undefined) {
    const now = Date.now();
    const cacheKey = id ?? "active";
    if (approvePlanCache && approvePlanCache.cwd === cwd && approvePlanCache.id === cacheKey && now - approvePlanCache.at < APPROVE_PLAN_TTL_MS) {
      return approvePlanCache.summary;
    }
    let task: any = null;
    try {
      task = id ? getTask(cwd, id) : activeTask(cwd);
    } catch {
      task = null;
    }
    const summary = task ? taskSummary(task) : "(sin plan guardado)";
    approvePlanCache = { cwd, id: cacheKey, at: now, summary };
    return summary;
  }

  /* --------------------------------- panel --------------------------------- */

  // `auto` means "do not exist while everything is normal": the panel is a
  // reaction to an anomaly, not a decoration above the editor.
  const PANEL_ID = "po-shell";
  let panel = panelMode(process.env);
  const liveChildren = new Map<string, { role: string; startedAt: number }>();
  let panelTimer: any = null;
  let reaperTimer: any = null;
  /** Last known session context for reaper notifications; guarded mutable. */
  let lastCtx: any = null;

  function lastChecks(task: any) {
    const entries = Array.isArray(task?.evidence) ? task.evidence : [];
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (entry?.kind !== "checks" || !Array.isArray(entry.results)) continue;
      const total = entry.results.length;
      const failed = entry.results.filter((result: any) => !result?.ok).length;
      return { total, failed, passed: total - failed, ok: entry.ok !== false };
    }
    return null;
  }

  function panelState(ctx: any) {
    const task = currentTask(ctx.cwd);
    let contextLevel = "ok";
    try {
      contextLevel = readContextPressure(ctx.cwd)?.level ?? "ok";
    } catch {
      contextLevel = "ok";
    }
    let review: any = null;
    try {
      review = latestReview(ctx.cwd);
    } catch {
      review = null;
    }
    const checks = lastChecks(task);
    return {
      mode: panel,
      task,
      children: [...liveChildren.values()].map((child) => ({
        role: child.role,
        elapsedMs: Date.now() - child.startedAt,
      })),
      checks,
      lastCheckFailed: Boolean(checks && (checks.failed > 0 || checks.ok === false)),
      pendingHighPlan: Boolean(
        task && task.risk === "high" && task.planApproved !== true && task.phase === "planned",
      ),
      contextLevel,
      review: review?.id ? { id: review.id } : null,
      dirty: gitState(ctx.cwd, "").dirty,
    };
  }

  function applyPanel(ctx: any) {
    if (!ctx.hasUI) return;
    const state = panelState(ctx);
    const rows = shouldShowPanel(state)
      ? panelRows(state, { width: Number(process.stdout.columns) || 0 })
      : [];
    ctx.ui.setWidget(PANEL_ID, rows.length ? rows : undefined);
  }

  /** A ticker only while a child runs: idle panels must not repaint the screen. */
  function startPanelTicker(ctx: any) {
    if (panelTimer || liveChildren.size === 0) return;
    panelTimer = setInterval(() => {
      if (liveChildren.size === 0) {
        clearInterval(panelTimer);
        panelTimer = null;
        return;
      }
      try {
        applyPanel(ctx);
      } catch {
        // Un panel que falla no debe romper la sesión.
      }
    }, 1000);
    panelTimer.unref?.();
  }

  function trackChild(role: string) {
    const id = `${role}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    liveChildren.set(id, { role, startedAt: Date.now() });
    return id;
  }

  /**
   * One line, replacing Pi's footer rather than sitting under it: two bars is
   * one bar too many. `full` restores the native one.
   */
  /** Map a signal level to a Pi theme color for the footer (dim for ok). */
  function hintLevelRole(level: string): string {
    if (level === "urgent") return "error";
    if (level === "warn") return "warning";
    if (level === "notice") return "accent";
    return "dim"; // ok → dim so the healthy footer stays quiet
  }

  function hitRate(): number | null {
    return cacheHit({ cached: sessionCacheRead, input: sessionInput });
  }

  /** Color right-block parts based on stored hint levels (no side effects). */
  function coloredParts(right: any[], theme: any) {
    if (!hintLevels) return right.map((part: any) => ({ ...part }));
    const ctxColor = hintLevelRole(hintLevels.ctx.level);
    const cacheColor = hintLevelRole(hintLevels.cache.level);
    return right.map((part: any, i: number) => {
      if (i === 1) return { ...part, text: theme.fg(cacheColor, part.text) }; // cache
      if (i === 2) return { ...part, text: theme.fg(ctxColor, part.text) }; // context
      return { ...part };
    });
  }

  function applyFooter(ctx: any) {
    if (!ctx.hasUI) return;
    if (!minimal) {
      ctx.ui.setFooter(undefined);
      return;
    }
    ctx.ui.setFooter((_tui: any, theme: any, footerData: any) => ({
      render(width: number) {
        const git = gitState(ctx.cwd, footerData?.getGitBranch?.() ?? "");
        const model = (ctx.model as any)?.id ?? (ctx.model as any)?.name ?? "";
        const rightParts = [
          { text: creditLabel(sessionCredits, { known: sessionCreditsKnown }), keep: true },
          { text: cacheLabel(hitRate()) ?? "", compact: cacheLabel(hitRate(), { compact: true }) ?? "", keep: true },
          { text: contextLabel(ctx.getContextUsage?.()?.percent), keep: true },
          { text: modelLabel(model, ctx.thinkingLevel), compact: shortModel(model) },
        ];
        const coloredRight = coloredParts(rightParts, theme);
        const parts = {
          left: [
            { text: homePath(ctx.cwd), compact: path.basename(ctx.cwd) },
            { text: gitLabel(git.branch, git.dirty), compact: git.branch },
            { text: taskLabel(currentTask(ctx.cwd)) },
          ],
          right: coloredRight,
        };
        return [theme.fg("dim", footerLine(parts, { width }))];
      },
      invalidate() {},
    }));
  }

  function applyUi(ctx: any) {
    if (!ctx.hasUI) return;
    ctx.ui.setToolsExpanded(!minimal);
    if (minimal) {
      ctx.ui.setHiddenThinkingLabel("… thinking…");
      ctx.ui.setWorkingIndicator({
        frames: ["·  ", "·· ", "···"],
        intervalMs: 280,
      });
    } else {
      ctx.ui.setHiddenThinkingLabel();
      ctx.ui.setWorkingIndicator();
    }
    applyFooter(ctx);
    applyPanel(ctx);
  }

  /* --------------------- message renderer (po-shell-hint) --------------------- */

  pi.registerMessageRenderer("po-shell-hint", (message: any, _ctx: any, theme: any) => {
    const role = hintLevelRole(message?.details?.level ?? "warn");
    const width = Math.max(60, Math.min(120, process.stdout.columns || 80));
    const block = hintBlock(message.details.level, String(message.content), width, { muted: false });
    const tinted = block.lines.map((line: string) => theme.fg(role, line));
    return new Box(0, 1, (t) => theme.bg("customMessageBg", t), ...tinted.map((s: string) => new Text(s, 0, 0)));
  });

  /** Reap expired/killed spawns from the live session ledger every REAPER_INTERVAL_MS. */
  function startReaper() {
    if (reaperTimer) return; // already running
    try {
      reaperTimer = setInterval(() => {
        try {
          // Read the live session ledger
          const items = listScratch(process.env);
          const targetId = process.env.PO_SHELL_SCRATCH_ID ?? "";
          const liveItem = items.find(
            (i) => i.live && i.ledger && i.ledger.id === targetId,
          );
          if (!liveItem) return; // no live session to reap

          const spawned = liveItem.ledger.spawned || [];
          if (!spawned.length) return; // nothing to reap

          // Classify: alive / killed / expired
          const result = reapSpawns(spawned);
          if (!result.killed.length && !result.expired.length) return; // nothing changed

          // Best-effort kill of the killed ones
          for (const spawn of spawned) {
            if (result.killed.includes(spawn.id) && Number.isInteger(spawn.pid) && spawn.pid > 0) {
              try {
                process.kill(spawn.pid, "SIGTERM");
              } catch {
                // Best effort: already gone or EPERM
              }
            }
          }

          // Persist: filter out killed + expired from ledger.spawned
          const kept = spawned.filter(
            (s) => !result.killed.includes(s.id) && !result.expired.includes(s.id),
          );
          if (kept.length !== spawned.length) {
            liveItem.ledger.spawned = kept;
            try {
              writeJsonPrivate(liveItem.ledgerPath, liveItem.ledger);
            } catch {
              // A failed write must not block the reaper.
            }
          }

          // Notify via last known ctx.ui only if the reference exists
          if (lastCtx && lastCtx.hasUI && lastCtx.ui && (result.killed.length || result.expired.length)) {
            try {
              lastCtx.ui.notify(
                `Spawns: ${result.killed.length} killed, ${result.expired.length} expired`,
                "info",
              );
            } catch {
              // notify must never throw
            }
          }
        } catch {
          // The reaper must never throw.
        }
      }, REAPER_INTERVAL_MS);
      reaperTimer.unref?.();
    } catch {
      // Must never throw.
    }
  }

  pi.on("session_start", async (_event, ctx) => {
    minimal = uiMode(process.env) === "minimal";
    applyUi(ctx);
    // Reset hint state on session restart: levels and shown flags.
    hintCtxLevel = "ok";
    hintCtxShown = false;
    hintCacheLevel = "ok";
    hintCacheShown = false;
    hintCompactionLevel = "ok";
    hintCompactionShown = false;
    hintCompactionCount = 0;
    // Store a reference to ctx.ui for reaper notifications (guarded mutable).
    lastCtx = ctx;
    // Start the spawn reaper if not already running.
    startReaper();
  });

  pi.on("session_end", () => {
    if (reaperTimer) {
      clearInterval(reaperTimer);
      reaperTimer = null;
    }
  });

  pi.on("shutdown", () => {
    if (reaperTimer) {
      clearInterval(reaperTimer);
      reaperTimer = null;
    }
  });

  pi.registerCommand("ui", {
    description: "Cambiar la estética: /ui minimal | /ui full",
    handler: async (args, ctx) => {
      const value = String(args ?? "")
        .trim()
        .toLowerCase();
      if (!value) {
        ctx.ui.notify(`UI: ${minimal ? "minimal" : "full"}`, "info");
        return;
      }
      try {
        const result = applyUiMode(value, process.env);
        minimal = result.mode === "minimal";
        applyUi(ctx);
        const thinking = result.changed ? " · thinking applies next session (or ctrl+t)" : "";
        ctx.ui.notify(`UI: ${result.mode}${thinking}`, "info");
      } catch (error) {
        ctx.ui.notify(String((error as Error).message), "warning");
      }
    },
  });

  // One frame per tool, collapsed or expanded: the frame is ours in both modes,
  // and Pi's native view only comes back under `ui full`.

  /**
   * Frame lines drawn at the width Pi hands the component, not a width guessed
   * from `process.stdout.columns` at call time: the transcript is narrower than
   * the terminal, and a frame wider than its container wraps its own right
   * edge. Pi re-renders on resize, so the frame re-fits itself.
   */
  function frameComponent(build: (width: number) => string[]) {
    return {
      render(width: number) {
        return build(Math.min(Math.trunc(Number(width)) || 80, 140));
      },
      invalidate() {},
    };
  }

  /** Segments carry a role, not a color: the theme decides the tone here. */
  function paintLine(line: any, theme: any, callTone: string) {
    const tone = (kind: string) => {
      if (kind === "icon") return callTone;
      if (kind === "subject") return "text";
      if (kind === "border" || kind === "label" || kind === "hint" || kind === "callMeta") return "dim";
      return kind;
    };
    return (line?.segments ?? []).map((segment: any) => theme.fg(tone(segment.kind), segment.text)).join("");
  }

  pi.registerToolRenderer((toolName: string, next: any) => {
    // The resolver has to hand back the whole definition, not only the renderers:
    // Pi rejects a partial object and silently falls back to its native rows.
    const base = next() ?? {};
    return {
      ...base,
      // `self` takes the row out of Pi's Box, and that Box is what paints
      // toolPendingBg / toolSuccessBg / toolErrorBg behind every call: the green
      // and red blocks. We draw plain text lines instead.
      ...(minimal ? { renderShell: "self" as const } : {}),
      renderCall(args: any, theme: any, context: any) {
        if (!minimal) return base?.renderCall?.(args, theme, context) ?? new Text(toolName, 0, 0);
        // The top rule is drawn here in both modes: the call slot renders as soon
        // as the tool starts, so an expanded row still shows its header while the
        // command runs instead of appearing only when the result lands.
        const expanded = Boolean(context?.expanded);
        const running = context?.durationMs === undefined;
        const isApprove = toolName === "po_shell_task" && args?.action === "approve";
        // Recency gate: register this call so renderResult can check recentness.
        const key = String(context?.toolCallId ?? "") || stableKey(toolName, args);
        recencyGate.note(key);
        // While the approval dialog blocks (running), the result is null and
        // renderResult cannot paint a body.  Read the plan from live state so
        // the human can inspect it before deciding; this branch auto-expands
        // regardless of the global `expanded` toggle.
        if (running && isApprove) {
          const cwd = context?.cwd ?? "";
          const id = args?.id;
          return frameComponent(
            (width) => {
              const frame = formatFrame(toolName, args ?? {}, { content: [{ type: "text" as const, text: approvePlanText(cwd, id) }] }, {
                cwd,
                width,
                expanded: true,
              });
              const lines: string[] = [paintLine(frame.top, theme, frame.tone)];
              for (const row of frame.body ?? []) {
                lines.push(theme.fg("toolOutput", row.text));
              }
              return lines;
            },
            `call:${toolName}:${JSON.stringify({ args, expanded, cwd: context?.cwd, theme: String(theme), key })}`,
          );
        }
        return frameComponent(
          (width) => {
            const frame = formatFrame(toolName, args ?? {}, null, {
              cwd: context?.cwd,
              width,
              expanded,
            });
            return [paintLine(frame.top, theme, frame.tone)];
          },
          `call:${toolName}:${JSON.stringify({ args, expanded, cwd: context?.cwd, theme: String(theme), key })}`,
        );
      },
      renderResult(result: any, options: any, theme: any, context: any) {
        if (!minimal) return base?.renderResult?.(result, options, theme, context) ?? new Container();
        // Recency gate: only the 50 most recent rows expand with the global toggle.
        const expanded = Boolean(options?.expanded ?? context?.expanded);
        const key = String(context?.toolCallId ?? "") || stableKey(toolName, context?.args);
        recencyGate.note(key);
        const expandedGet = expanded && recencyGate.recent(key);
        return frameComponent(
          (width) => {
            const frame = formatFrame(toolName, context?.args ?? {}, result, {
              cwd: context?.cwd,
              width,
              isPartial: options?.isPartial,
              isError: context?.isError,
              durationMs: context?.durationMs,
              expanded: expandedGet,
            });
            if (!expandedGet) {
              // The bottom rule closes the frame the call opened, and carries the
              // result: two lines per call, never three.
              const lines = [paintLine(frame.bottom, theme, frame.tone)];
              for (const row of frame.extra ?? []) {
                lines.push(theme.fg(row.kind === "error" ? "error" : "muted", row.text));
              }
              return lines;
            }
            // Expanded is the same frame with the prepared body inside: no side
            // bars, every line the result had up to the ceiling, and the count of
            // what stayed out. The top rule already came from the call slot, so it
            // is not repeated here.
            const lines: string[] = [];
            for (const row of frame.body ?? []) lines.push(theme.fg("toolOutput", row.text));
            if (frame.overflow > 0) lines.push(theme.fg("dim", `  … +${frame.overflow} lines`));
            lines.push(paintLine(frame.bottom, theme, frame.tone));
            return lines;
          },
          `result:${toolName}:${JSON.stringify({ args: context?.args, resultContent: result?.content?.[0]?.text ?? "", expanded: expandedGet, cwd: context?.cwd, theme: String(theme), key })}`,
        );
      },
    };
  });

  pi.registerCommand("semantic", {
    description: "Turn semantic memory search on or off for this session: /semantic on|off",
    handler: async (args, ctx) => {
      const value = String(args ?? "").trim().toLowerCase();
      if (!value) {
        ctx.ui.notify(`Semantic: ${semanticConfig(process.env) ? "on" : "off"}`, "info");
        return;
      }
      if (value !== "on" && value !== "off") {
        ctx.ui.notify("Usage: /semantic on|off", "warning");
        return;
      }
      process.env.PO_SHELL_SEMANTIC = value;
      const available = Boolean(semanticConfig(process.env));
      ctx.ui.notify(
        `Semantic: ${value}${value === "on" && !available ? " (no Nan credentials/models)" : ""}`,
        value === "on" && !available ? "warning" : "info",
      );
    },
  });

  /** Muted hint blocks for /hints, built from the real evaluated state. */
  function hintsBlocks(width: number, ctxPercent: number): string[] {
    const result = evaluateHints({
      ctxPercent,
      cacheStats: { cached: sessionCacheRead, input: sessionInput },
      compactionCount: hintCompactionCount,
      recentRates: hitRateRingBuffer.values(),
    });
    return [
      ...hintBlock(result.ctx.level, result.ctx.text, width, { muted: true }).lines,
      ...hintBlock(result.cache.level, result.cache.text, width, { muted: true }).lines,
      ...hintBlock(result.compaction.level, result.compaction.text, width, { muted: true }).lines,
    ];
  }

  pi.registerCommand("hints", {
    description: "Show all context, cache and compaction hints (muted, informational)",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) {
        ctx.ui.notify("hints: command requires UI", "warning");
        return;
      }
      const width = Math.min(Number(process.stdout.columns) || 80, 120);
      const ctxPercent = ctx.getContextUsage?.()?.percent ?? 0;
      const blocks = hintsBlocks(width, ctxPercent);
      const hint = "esc close";
      if (ctx.mode !== "tui" || !ctx.hasUI) {
        ctx.ui.notify(blocks.join("\n"), "info");
        return Promise.resolve();
      }
      const columns = Number(process.stdout.columns) || 0;
      const wanted = windowWidth({ title: "hints", body: blocks, hint });
      const winWidth = columns > 20 ? Math.min(wanted, columns - 2) : wanted;

      return ctx.ui.custom(
        (tui: any, theme: any, keybindings: any, done: (value?: unknown) => void) => ({
          render() {
            return windowFrame({ title: "hints", body: blocks, hint, width: winWidth }).map(
              (row: any) => theme.fg("dim", row.text),
            );
          },
          handleInput(data: string) {
            if (keybindings.matches(data, "tui.select.cancel") || data === "q") done(undefined);
          },
          invalidate() {},
        }),
        {
          overlay: true,
          overlayOptions: { width: winWidth, anchor: "center", margin: 1 },
          blocked: { kind: "question", message: "hints" },
        },
      );
    },
  });

  pi.registerCommand("po-shell", {
    description: "Show po-shell state (tasks, checks, last frozen review)",
    handler: async (args, ctx) => {
      const cwd = ctx.cwd;
      if (!isInitialized(cwd)) {
        if (String(args).trim() === "init") {
          init(cwd);
          ctx.ui.notify("po-shell initialized", "info");
          return;
        }
        ctx.ui.notify("po-shell is not initialized. Run: po-shell init", "warning");
        return;
      }
      ctx.ui.notify(renderStatus(cwd), "info");
    },
  });

  // `/usage` and `/plan` open a window over the chat instead of printing into
  // it: the numbers are a detour, not part of the conversation. esc closes it,
  // and it only paints: nothing reaches the model's context.
  //
  // The body is final before the window opens. An overlay keeps the width it was
  // created with, so growing it later (`fetching…` → four model rows) left a box
  // too narrow for its own content, with every row cut.
  function openWindow(ctx: any, options: { title: string; body: string[]; hint?: string }) {
    const hint = options.hint ?? "esc close";
    const body = options.body;
    if (ctx.mode !== "tui" || !ctx.hasUI) {
      // No TUI to draw on: the numbers still have to be reachable somehow.
      ctx.ui.notify(body.join("\n"), "info");
      return Promise.resolve();
    }

    // As wide as the content and no wider, capped by the terminal: an overlay
    // that fills a percentage paints over chat lines it is not talking about.
    const columns = Number(process.stdout.columns) || 0;
    const wanted = windowWidth({ title: options.title, body, hint });
    const width = columns > 20 ? Math.min(wanted, columns - 2) : wanted;

    return ctx.ui.custom(
      (tui: any, theme: any, keybindings: any, done: (value?: unknown) => void) => ({
        render() {
          return windowFrame({ title: options.title, body, hint, width }).map((row: any) =>
            theme.fg(row.kind === "border" || row.kind === "hint" ? "dim" : "text", row.text),
          );
        },
        handleInput(data: string) {
          if (keybindings.matches(data, "tui.select.cancel") || data === "q") done(undefined);
        },
        invalidate() {},
      }),
      {
        overlay: true,
        overlayOptions: { width, anchor: "center", margin: 1 },
        blocked: { kind: "question", message: options.title },
      },
    );
  }

  pi.registerCommand("usage", {
    description: "Créditos, tokens y modelos de la sesión (ventana, no entra al contexto)",
    handler: async (_args, ctx) => {
      const cwd = ctx.cwd;
      if (!isInitialized(cwd)) {
        ctx.ui.notify("po-shell is not initialized. Run: po-shell init", "warning");
        return;
      }
      try {
        const cost = costSummary({ sessionId: sessionIdOf(ctx), env: process.env });
        const lines = statsLines({
          session: sessionMetrics(ctx.sessionManager?.getEntries?.() ?? []),
          cost,
        });
        await openWindow(ctx, {
          title: "usage",
          body: lines.length ? lines : ["(nothing recorded yet)"],
        });
      } catch (error) {
        ctx.ui.notify(String((error as Error).message), "warning");
      }
    },
  });

  /** Last-20 tool results from Pi's session, for `/output`. */
  function lastToolResults(ctx: any) {
    const entries = ctx.sessionManager?.getEntries?.() ?? [];
    const results: { name: string; text: string; nlines: number }[] = [];
    for (let i = entries.length - 1; i >= 0 && results.length < 20; i--) {
      const entry = entries[i];
      if (entry?.type !== "message") continue;
      const msg = entry.message;
      if (msg?.role !== "toolResult") continue;
      const content = msg.content as any[] | undefined;
      if (!Array.isArray(content)) continue;
      const text = content
        .filter((p) => p?.type === "text" && typeof p.text === "string")
        .map((p) => p.text)
        .join("\n")
        .trim();
      if (!text) continue;
      const name = String(msg.toolName ?? "");
      const nlines = text.split("\n").length;
      results.push({ name, text, nlines });
    }
    // Reverse so the oldest of the last-20 appears first in the list.
    results.reverse();
    return results;
  }

  pi.registerCommand("output", {
    description: "List last 20 tool results and view the full text of one (overlay, not transcript)",
    handler: async (_args, ctx) => {
      const cwd = ctx.cwd;
      if (!isInitialized(cwd)) {
        ctx.ui.notify("po-shell is not initialized. Run: po-shell init", "warning");
        return;
      }
      try {
        const results = lastToolResults(ctx);
        if (!results.length) {
          ctx.ui.notify("output: no tool results yet", "info");
          return;
        }

        // Build selection options: tool · first line · N lines (label cut to ~80 cols).
        const options = results.map((r) => {
          const firstLine = r.text.split("\n")[0] ?? "";
          const shortFirst = oneLine(firstLine, 80);
          return `${r.name} · ${shortFirst} · ${r.nlines} lines`;
        });

        const title = `Tool output · ${results.length} result${results.length === 1 ? "" : "s"}`;
        const choice = await ctx.ui.select(title, options);
        if (!choice) return; // user cancelled

        // Find the matching result to display its full text.
        const match = results.find(
          (r) => { const fl = r.text.split("\n")[0] ?? ""; return `${r.name} · ${oneLine(fl, 80)} · ${r.nlines} lines` === choice; },
        );
        if (match) {
          // Wrap long lines to fit the window's inner width.
          const wrapped = String(match.text).split("\n").map((line) => {
            if (textWidth(line) <= 92) return line;
            // Greedy wrap at word boundaries, or slice mid-word.
            const parts: string[] = [];
            let buf = "";
            for (const word of line.split(" ")) {
              if (buf && textWidth(`${buf} ${word}`) > 92) {
                parts.push(buf);
                buf = word;
              } else {
                buf = buf ? `${buf} ${word}` : word;
              }
            }
            if (buf) parts.push(buf);
            return parts.join("\n");
          });
          await openWindow(ctx, { title: "output", body: wrapped });
        }
      } catch (error) {
        ctx.ui.notify(String((error as Error).message), "warning");
      }
    },
  });

  // The subscription lives upstream: 60 s of cache, because two calls per
  // `/plan` are two network round trips and the number does not move that fast.
  const PLAN_TTL_MS = 60_000;
  let planCache: { at: number; value: any } | null = null;

  pi.registerCommand("plan", {
    description: "Créditos de la suscripción Nan: disponibles, renovación y por modelo",
    handler: async (_args, ctx) => {
      let usage: any;
      if (!planCache || Date.now() - planCache.at > PLAN_TTL_MS) {
        // Two network calls: say so, or the terminal looks hung for two seconds.
        ctx.ui.notify("plan: fetching from Nan…", "info");
        try {
          planCache = { at: Date.now(), value: await fetchUsage({ env: process.env }) };
        } catch (error) {
          planCache = { at: Date.now(), value: { ok: false, reason: String((error as Error).message) } };
        }
      }
      usage = planCache.value;
      await openWindow(ctx, { title: "plan", body: planLines(usage) });
    },
  });

  pi.registerCommand("panel", {
    description: "Panel de tarea e hijos: /panel on | off | auto",
    handler: async (args, ctx) => {
      const value = String(args ?? "")
        .trim()
        .toLowerCase();
      if (!value) {
        ctx.ui.notify(`Panel: ${panel}`, "info");
        return;
      }
      try {
        panel = setPanelMode(value, process.env);
        applyPanel(ctx);
        ctx.ui.notify(`Panel: ${panel}`, "info");
      } catch (error) {
        ctx.ui.notify(String((error as Error).message), "warning");
      }
    },
  });

  // The panel toggle used to hang off ctrl+shift+p, but the binding collided with
  // another one and broke the shortcut. It is rarely used by hand: `po-shell ui
  // panel` (or `/panel`) still toggles it.

  pi.registerTool({
    name: "po_shell_status",
    label: "po-shell status",
    description:
      "Show the current po-shell task, phase, risk, evidence count and last frozen review. Use before planning or when unsure what state the work is in.",
    parameters: Type.Object({}),
    async execute(_id, _params, _signal, _onUpdate, ctx) {
      return text(renderStatus(ctx.cwd));
    },
  });

  pi.registerTool({
    name: "po_shell_task",
    label: "po-shell task",
    description:
      "Manage the deterministic work state. Actions: new (title, risk, scope, out_of_scope, plan), phase (id?, phase), approve (id?, high-risk plan), list, show (id?), update (phase, risk, scope, plan, plan_summary, delegation, next). Risk: low=local reversible/docs; medium=normal behavior; high=auth/permissions/secrets, payments, migrations, public contracts, infra/deploy, concurrency or irreversible actions. Risk only goes up (low→medium→high); lowering requires a new task. Increasing risk demands `risk_reason` (≥8 chars). Reaching high re-arms approval: the task resets to `planned` (or stays `blocked`) with `planApproved=false` and needs `action: \"approve\"` before implementing again. High-risk tasks require a saved plan and human approval before editing: `plan` carries the detailed plan you explain in your reply, `plan_summary` is one or two lines for the approval dialogue. Delegation profile: inline (default, the parent implements) or delegate-writes (the parent decides, explores, writes docs/features and commits; every code mutation goes to a bounded worker with surfaces).",
    parameters: Type.Object({
      action: Type.Optional(
        Type.Union([
          Type.Literal("new"),
          Type.Literal("phase"),
          Type.Literal("list"),
          Type.Literal("show"),
          Type.Literal("update"),
          Type.Literal("approve"),
          Type.Literal("isolation"),
          Type.Literal("decision"),
        ]),
      ),
      title: Type.Optional(Type.String()),
      isolation: Type.Optional(
        Type.Union([Type.Literal("worktree"), Type.Literal("none")], {
          description:
            "Only with action=isolation, and only as a request: the kernel asks the human before changing it.",
        }),
      ),
      reason: Type.Optional(
        Type.String({
          description:
            "With action=isolation: two lines, in the user's language, about why this project needs it and what it protects. Required — the dialog shows it.",
        }),
      ),
      text: Type.Optional(
        Type.String({
          description:
            "With action=decision: the decision the human just made, in one line. Capture it in the same turn; it becomes D<n> in the feature doc and survives a compaction.",
        }),
      ),
      durable: Type.Optional(
        Type.Boolean({
          description:
            "With action=decision: true when the decision outlives this slice. It also saves a `lesson` memory in the same call, because the D<n> only indexes the units.",
        }),
      ),
      id: Type.Optional(
        Type.String({
          description: "Task id, or its human number (`#12` or `12`) as shown in the panel and `po-shell task list`.",
        }),
      ),
      phase: Type.Optional(Type.String()),
      risk: Type.Optional(Type.Union([Type.Literal("low"), Type.Literal("medium"), Type.Literal("high")])),
      scope: Type.Optional(Type.String()),
      out_of_scope: Type.Optional(Type.String()),
      plan: Type.Optional(Type.String()),
      feature_doc: Type.Optional(
        Type.String({
          description:
            "Path to this slice's feature doc (`docs/features/<slug>.md`). Required for medium and high risk: the kernel refuses the task without it and injects it into every mission of that task.",
        }),
      ),
      plan_summary: Type.Optional(Type.String()),
      next: Type.Optional(Type.String()),
      risk_reason: Type.Optional(
        Type.String({
          description:
            "With action=update: required when increasing risk (at least 8 characters). Risk only goes up; going back requires a new task.",
        }),
      ),
      acceptance: Type.Optional(Type.Array(Type.String())),
      delegation: Type.Optional(
        Type.Union([Type.Literal("inline"), Type.Literal("delegate-writes")]),
      ),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const cwd = ctx.cwd;
      const action = taskAction(params);
      try {
        if (action === "approve") {
          const task = params.id ? getTask(cwd, params.id) : activeTask(cwd);
          if (!task) return { ...text("No hay tarea activa para aprobar."), isError: true };
          if (task.risk !== "high") {
            return text(`La tarea ${task.id} no es high-risk; no requiere aprobación de plan.`);
          }
          if (task.planApproved === true) {
            return text(`La tarea ${task.id} ya tiene el plan aprobado.`);
          }
          if (!String(task.plan ?? "").trim()) {
            return {
              ...text(
                `La tarea ${task.id} no tiene plan guardado. Guardalo con po_shell_task action="update" plan="..." y mostralo antes de pedir aprobación.`,
              ),
              isError: true,
            };
          }
          if (!ctx.hasUI) {
            return {
              ...text("No hay UI para aprobar el plan. La tarea queda bloqueada."),
              isError: true,
            };
          }
          const choice = await ctx.ui.select(planApprovalTitle(task), [PLAN_APPROVE, PLAN_REJECT]);
          if (choice !== PLAN_APPROVE) {
            const blocked = updateTask(cwd, task.id, {
              phase: "blocked",
              next: "Plan rechazado por el humano.",
            });
            snapshotTask(cwd, blocked);
            return { ...text(`Plan rechazado. La tarea quedó bloqueada.\n${taskSummary(blocked)}`), isError: true };
          }
          const updated = updateTask(cwd, task.id, {
            planApproved: true,
            phase: "planned",
            next: "Plan aprobado; implementar.",
          });
          snapshotTask(cwd, updated);
          return text(`Plan aprobado.\n${taskSummary(updated)}`);
        }
        if (action === "new") {
          const task = createTask(cwd, {
            title: params.title ?? "",
            risk: params.risk ?? "medium",
            scope: params.scope ?? "",
            outOfScope: params.out_of_scope ?? "",
            acceptance: params.acceptance ?? [],
            plan: params.plan ?? "",
            planSummary: params.plan_summary,
            delegation: params.delegation,
            featureDoc: params.feature_doc,
          });
          snapshotTask(cwd, task);
          const next =
            task.risk === "high"
              ? "\n\nPlan approval pending. Mostrá el plan y llamá po_shell_task con action=\"approve\". No pidas aprobación por chat."
              : "";
          return text(`Tarea creada.\n${taskSummary(task)}${next}`);
        }
        if (action === "phase") {
          const task = updateTask(cwd, params.id, {
            phase: params.phase,
            next: params.next,
          });
          const memory = closingNudge(cwd, task);
          snapshotTask(cwd, task);
          return text(`Fase actualizada.\n${taskSummary(task)}${memory ? `\n${memory}` : ""}`);
        }
        if (action === "update") {
          const task = updateTask(cwd, params.id, {
            phase: params.phase,
            risk: params.risk,
            riskReason: params.risk_reason,
            scope: params.scope,
            plan: params.plan,
            planSummary: params.plan_summary,
            delegation: params.delegation,
            next: params.next,
          });
          const memory = closingNudge(cwd, task);
          snapshotTask(cwd, task);
          return text(`${taskSummary(task)}${memory ? `\n${memory}` : ""}`);
        }
        if (action === "decision") {
          try {
            const decision = addDecision(cwd, {
              text: params.text ?? "",
              taskId: params.id,
              durable: params.durable === true,
            });
            const orphan = decision.orphans.length ? ` · ${decision.orphans.length} orphan (${decision.orphans.join(", ")})` : "";
            const memory = decision.durable
              ? decision.memory
                ? " · memoria guardada"
                : " · memoria NO guardada (revisá po_shell_memory)"
              : "";
            return text(
              `${decision.id} · ${decision.total} decision(es)${memory}${orphan}${decision.doc ? `\n${decision.doc}` : "\n(task JSON: la tarea no tiene feature doc)"}`,
            );
          } catch (error) {
            return { ...text(`po_shell_task: ${(error as Error).message}`), isError: true };
          }
        }

        if (action === "isolation") {
          const task = params.id ? getTask(cwd, params.id) : activeTask(cwd);
          if (!task) return { ...text("(sin tarea)"), isError: true };
          const wanted = String(params.isolation ?? "worktree").trim().toLowerCase();
          const command = isolationCommand(task, wanted);
          if (!ctx.hasUI) {
            return text(
              `Sin UI no hay quién decida. Pedile al humano: ${command}`,
            );
          }
          const isolate = task.isolation !== "worktree";
          let prompt: { question: string; options: string[] };
          try {
            prompt = isolationPrompt({
              handle: taskLabelOf(task),
              reason: String(params.reason ?? ""),
              isolate,
            });
          } catch (error) {
            return { ...text(`po_shell_task: ${(error as Error).message}`), isError: true };
          }
          const choice = await ctx.ui.select(prompt.question, prompt.options);
          const accepted = String(choice ?? "").startsWith("Yes");
          if (!accepted) {
            return text(`El humano decidió no cambiar el aislamiento. Tarea ${taskLabelOf(task)} · ${task.isolation}.`);
          }
          const next = wanted === "worktree" ? "none" : "worktree";
          const updated = setTaskIsolation(cwd, task.id, next);
          appendEvent(cwd, "task.isolation", { id: updated.id, isolation: next, via: "po_shell_task" });
          return text(
            `Aislamiento de ${taskLabelOf(updated)}: ${updated.isolation}.${next === "worktree" ? `\nEquivale a: ${command}` : ""}`,
          );
        }

        if (action === "show") {
          return text(taskSummary(params.id ? getTask(cwd, params.id) : activeTask(cwd)));
        }
        const tasks = listTasks(cwd);
        if (!tasks.length) return text("(sin tareas)");
        return text(
          tasks
            .map((t: any) => `${taskLabelOf(t)} · ${t.phase} · ${t.risk} · ${t.title}`)
            .join("\n"),
        );
      } catch (error) {
        return { ...text(`po-shell error: ${(error as Error).message}`), isError: true };
      }
    },
  });

  pi.registerTool({
    name: "po_shell_memory",
    label: "po-shell memory",
    description:
      "Project memory. Actions: save (title?, what, why?, where?, learned?, topic?, type?, scope?, priority?, trigger?, aliases?, status?), search (query). Types: lesson, state, feature, session, behavior. Use stable topics such as state/<task-id>, feature/<slug> or session/current so snapshots overwrite. Search memory first; if there is no hit or it is stale, read the feature doc. Save a short What/Why/Where/Learned entry after a decision, bug fix, discovery, constraint or user rule. Aliases are optional bilingual search terms, comma-separated. For a human behavior rule use type=behavior, scope=global|project, priority=low|medium|high and an optional trigger.",
    parameters: Type.Object({
      action: Type.Optional(
        Type.Union([Type.Literal("save"), Type.Literal("search")]),
      ),
      query: Type.Optional(Type.String()),
      title: Type.Optional(Type.String()),
      what: Type.Optional(Type.String()),
      why: Type.Optional(Type.String()),
      where: Type.Optional(Type.String()),
      learned: Type.Optional(Type.String()),
      topic: Type.Optional(Type.String()),
      type: Type.Optional(Type.String()),
      scope: Type.Optional(Type.String()),
      priority: Type.Optional(Type.String()),
      trigger: Type.Optional(Type.String()),
      aliases: Type.Optional(Type.String()),
      status: Type.Optional(Type.String()),
      include_global: Type.Optional(Type.Boolean()),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const action = memoryAction(params);
      try {
        if (action === "save") {
          const result = saveMemory(ctx.cwd, {
            title: params.title ?? "",
            what: params.what ?? "",
            why: params.why ?? "",
            where: params.where ?? "",
            learned: params.learned ?? "",
            topic: params.topic ?? "",
            type: params.type ?? "",
            scope: params.scope ?? "",
            priority: params.priority ?? "",
            trigger: params.trigger ?? "",
            aliases: params.aliases ?? "",
            status: params.status ?? "",
          });
          return text(`Memoria guardada: ${result.slug}`);
        }
        const result = await searchContext(ctx.cwd, params.query ?? "", {
          kinds: ["memory"],
          limit: 5,
          allowGlobal: params.include_global === true,
        });
        if (!result.results.length) {
          return text(
            result.globalBlocked
              ? "Global memory found. Stop and ask the user; call again with include_global=true only after confirmation."
              : "(sin resultados)",
          );
        }
        const lines = result.results.map(
          (item: any) => `## ${item.id} · ${item.title}\n${item.snippet}`,
        );
        if (result.requiresConfirmation) {
          lines.unshift("WARN: global memory found. Stop and ask the user before using it.");
        }
        return text(lines.join("\n\n"));
      } catch (error) {
        return { ...text(`po-shell error: ${(error as Error).message}`), isError: true };
      }
    },
  });

  pi.registerTool({
    name: "context_search",
    label: "Context search",
    description:
      "Search memories first, then project specs when memory has no hit or lacks detail. Returns compact previews with stable IDs. Use before substantial work and when the user asks to recall or resume. Memories are global: the current project is searched first, then the rest. If a result has requiresConfirmation=true, it is a global memory: stop and ask the user before using it; pass include_global=true only after the user confirms. Set project to search a registered project from any cwd. Set all_projects=true only when you need lessons from other projects; specs still come from the selected/current project.",
    parameters: Type.Object({
      query: Type.String(),
      kinds: Type.Optional(
        Type.Array(Type.Union([Type.Literal("spec"), Type.Literal("memory")])),
      ),
      type: Type.Optional(Type.String()),
      limit: Type.Optional(Type.Number()),
      project: Type.Optional(Type.String()),
      all_projects: Type.Optional(Type.Boolean()),
      include_global: Type.Optional(Type.Boolean()),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      try {
        const result = await searchContext(ctx.cwd, params.query, {
          project: params.project,
          kinds: params.kinds,
          type: params.type,
          limit: params.limit,
          allProjects: params.all_projects,
          allowGlobal: params.include_global === true,
        });
        if (!result.results.length) {
          return text(
            result.globalBlocked
              ? "Global memory found. Stop and ask the user; call again with include_global=true only after confirmation."
              : "(sin resultados)",
          );
        }
        const lines = result.results.map((item: any) => {
          const label =
            item.kind === "spec"
              ? `${item.id} · ${item.breadcrumb}`
              : `${item.id} · ${item.project ?? "proyecto"} · ${item.type} · ${item.title}`;
          return `[${item.kind}] ${label}\n  ${item.snippet.replace(/\s+/g, " ").trim()}`;
        });
        if (result.requiresConfirmation) {
          lines.unshift(
            "WARN: global memory found. Stop and ask the user before using it.",
          );
        }
        return text(lines.join("\n\n"));
      } catch (error) {
        return { ...text(`po-shell error: ${(error as Error).message}`), isError: true };
      }
    },
  });

  pi.registerTool({
    name: "context_get",
    label: "Context get",
    description:
      "Fetch the full content of one spec section or one memory by its stable ID returned from context_search. IDs can be mem:key, mem:global:key or mem:project:<id>:key. Use only after choosing a result; do not fetch every result.",
    parameters: Type.Object({
      kind: Type.Union([Type.Literal("spec"), Type.Literal("memory")]),
      id: Type.String(),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      try {
        const item = getContext(ctx.cwd, { kind: params.kind, id: params.id });
        const header =
          item.kind === "spec"
            ? `[spec] ${item.path}#${item.ordinal} · ${item.breadcrumb} (L${item.lineStart}-L${item.lineEnd})`
            : `[memory] ${item.id} · ${item.project ?? "proyecto"} · ${item.type} · ${item.title}`;
        return text(`${header}\n\n${item.content}`);
      } catch (error) {
        return { ...text(`po-shell error: ${(error as Error).message}`), isError: true };
      }
    },
  });

  pi.registerTool({
    name: "po_shell_check",
    label: "po-shell check",
    description:
      "Run the configured deterministic checks (tests, lint, typecheck) and record the result as evidence on the active task. Use before saying work is ready. Optional commands override the checks in the project's central po-shell config.",
    parameters: Type.Object({
      commands: Type.Optional(Type.Array(Type.String())),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      try {
        const result = runChecks(ctx.cwd, params.commands ?? null);
        const checked = activeTask(ctx.cwd);
        snapshotTask(ctx.cwd, checked);
        const lines = result.results.map(
          (r: any) => `${r.ok ? "PASS" : "FAIL"} ${r.command} (exit ${r.exitCode}, ${r.ms}ms)`,
        );
        // The evidence belongs to one task: say which one, or a misattributed check
        // stays invisible until a gate rejects it for being old.
        if (result.task) lines.push(`Tarea: ${taskLabelOf(result.task)} · ${result.task.phase}`);
        if (result.discovery?.text) lines.push(`Descubrimiento: ${result.discovery.text}`);
        // Zero captured knowledge with a clock running is the moment to say it.
        if (result.knowledge?.total === 0 && checked?.implementingAt) lines.push(MEMORY_NUDGE);
        const failed = result.results.filter((r: any) => !r.ok);
        if (failed.length) {
          lines.push("", "Salida del primer fallo:", failed[0].output);
        }
        return { ...text(lines.join("\n")), isError: !result.ok };
      } catch (error) {
        return { ...text(`po-shell error: ${(error as Error).message}`), isError: true };
      }
    },
  });

  pi.registerTool({
    name: "po_shell_review",
    label: "po-shell review",
    description:
      "Freeze the exact current candidate (git diff + untracked files) and return its hash, risk and stats. Actions: freeze (base?), show (id?, include_diff?). Use before a risky delivery; the freeze is what a reviewer should inspect.",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("freeze"), Type.Literal("show")]),
      base: Type.Optional(Type.String()),
      id: Type.Optional(Type.String()),
      include_diff: Type.Optional(Type.Boolean()),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      try {
        if (params.action === "freeze") {
          const meta = freezeReview(ctx.cwd, { base: params.base ?? "HEAD" });
          return text(
            [
              `Review congelado: ${meta.id}`,
              `hash: ${meta.hash}`,
              `riesgo: ${meta.risk}`,
              `archivos: ${meta.files.length}`,
              `+${meta.added} / -${meta.deleted}`,
              meta.overLimit ? `aviso: supera maxChangedLines (${meta.limit})` : "",
              `diff: ${path.join(poShellPath(ctx.cwd), "reviews", meta.id, "diff.patch")}`,
            ].join("\n"),
          );
        }
        const { meta, diff } = reviewDiff(ctx.cwd, params.id ?? null);
        return text(
          [
            JSON.stringify(meta, null, 2),
            params.include_diff ? `\n--- DIFF ---\n${diff.slice(0, 60_000)}` : "",
          ].join("\n"),
        );
      } catch (error) {
        return { ...text(`po-shell error: ${(error as Error).message}`), isError: true };
      }
    },
  });

  pi.registerTool({
    name: "po_shell_ask",
    label: "po-shell ask",
    description:
      "Ask the human a decision that the agent must not make alone: scope, a design choice, destructive actions, security or delivery. Put the reasoning in your reply and only the options here. Always offer a way to keep talking; the kernel appends one if every option is a commitment. When the human picks an option, pass `decision` with the line to record and it is captured as D<n> in the same turn.",
    parameters: Type.Object({
      question: Type.String(),
      options: Type.Array(Type.String()),
      decision: Type.Optional(
        Type.String({
          description:
            "The decision to record if the human picks an option (not on keep-analyzing). Omit when the question is not a decision.",
        }),
      ),
      by: Type.Optional(
        Type.Union([Type.Literal("human"), Type.Literal("agent")], {
          description: "Who decided. `human` unless the plan already delegated this choice to you.",
        }),
      ),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      if (!ctx.hasUI) {
        return {
          ...text("No hay UI para preguntar. La decisión queda bloqueada."),
          isError: true,
        };
      }
      const choice = await ctx.ui.select(params.question, askOptions(params.options));
      if (!choice) return { ...text("El humano canceló la decisión."), isError: true };
      if (isFollowUp(choice)) return text(`El humano quiere seguir analizando; no hay decisión todavía.`);

      const wanted = String(params.decision ?? "").trim();
      if (!wanted) return text(`Decisión humana: ${choice}`);
      try {
        const recorded = addDecision(ctx.cwd, { text: wanted, by: params.by ?? "human" });
        return text(
          `Decisión humana: ${choice}\nCapturada como ${recorded.id} · ${recorded.total} decision(es)${recorded.doc ? `\n${recorded.doc}` : ""}`,
        );
      } catch (error) {
        // A decision that could not be written down must not vanish silently.
        return text(`Decisión humana: ${choice}\nNo se pudo capturar: ${(error as Error).message}`);
      }
    },
  });

  const subagentGuard = path.join(PACKAGE_ROOT, "extensions", "po-shell-subagent.ts");
  const subagentPrompt = path.join(PACKAGE_ROOT, "prompts", "po-shell-subagent.md");
  const rolePrompts: Record<string, string> = {
    explorer: path.join(PACKAGE_ROOT, "prompts", "subagents", "explore.md"),
    worker: path.join(PACKAGE_ROOT, "prompts", "subagents", "worker.md"),
    reviewer: path.join(PACKAGE_ROOT, "prompts", "subagents", "reviewer.md"),
  };

  pi.registerTool({
    name: "po_shell_delegate",
    label: "po-shell delegate",
    description:
      "Run one bounded subagent in a separate Pi process with a fresh, isolated context. The child gets a common protocol plus a short role contract, the allowed tools, a model for its role, and no access to po-shell memory, tasks or central state. A worker must declare `surfaces` (repo-relative paths or globs) and the child guard refuses writes outside them; a markdown or central-state write is refused for every role. Exploration of an area you do not know is delegation, not a few greps. Supports token/turn budgets, a renewable silence budget, a capped report (full text stays in the artifact) and audit artifacts under the central po-shell state directory. Returns the child's final text; the parent must verify it, not trust it.",
    parameters: Type.Object({
      role: Type.Union([
        Type.Literal("explorer"),
        Type.Literal("worker"),
        Type.Literal("reviewer"),
      ]),
      task: Type.String(),
      surfaces: Type.Optional(Type.Array(Type.String())),
      done: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "DONE WHEN: what finished looks like, one observable item each. Required for every role: the child cannot ask.",
        }),
      ),
      build_test: Type.Optional(
        Type.String({
          description:
            "The exact command that proves the work. Required for a worker and a reviewer; an explorer does not run commands.",
        }),
      ),
      context_files: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Repo-relative files the child must read first. The task's feature_doc is prepended automatically.",
        }),
      ),
      out_of_scope: Type.Optional(
        Type.String({ description: "What the child must not touch or decide." }),
      ),
      read_outside: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Paths (absolute or ~) an explorer may read outside the repo. Only the explorer accepts it; every other role keeps reads inside.",
        }),
      ),
      tools: Type.Optional(Type.Array(Type.String())),
      model: Type.Optional(Type.String()),
      timeout_seconds: Type.Optional(Type.Number()),
      max_tokens: Type.Optional(Type.Number()),
      max_turns: Type.Optional(Type.Number()),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      // The same gate the tool_call hook applies, repeated where the work starts:
      // a high-risk task without an approved plan never reaches a child.
      const delegateVerdict = checkPolicy(ctx.cwd, "po_shell_delegate", {});
      if (delegateVerdict.block) {
        return { ...text(delegateVerdict.reason), isError: true };
      }
      const surfaces = (params.surfaces ?? []).map((value: string) => String(value).trim()).filter(Boolean);
      if (params.role === "worker" && surfaces.length === 0) {
        return {
          ...text(
            "po_shell_delegate: un worker necesita `surfaces` (paths o globs repo-relativos). Sin superficies declaradas no hay límite de escritura y el kernel no lo acepta.",
          ),
          isError: true,
        };
      }
      // The role matrix decides the tools: asking for one the role cannot have is
      // an error the parent must see now, not a silently narrowed child.
      let tools: string[];
      try {
        tools = roleTools(params.role, params.tools);
      } catch (error) {
        return { ...text(`po_shell_delegate: ${(error as Error).message}`), isError: true };
      }
      const budgets = roleBudgets(params.role, {
        maxTurns: params.max_turns,
        maxTokens: params.max_tokens,
        timeoutSeconds: params.timeout_seconds,
      });
      // Isolation is the human's decision, recorded on the task by the CLI. A
      // parent that could enable it unilaterally would be deciding the human's
      // blast radius for them.
      if (params.isolation) {
        return {
          ...text(
            "po_shell_delegate: el aislamiento no lo decide el orquestador. El humano lo habilita con `po-shell task isolation worktree` sobre la tarea activa.",
          ),
          isError: true,
        };
      }
      const isolation = activeTask(ctx.cwd)?.isolation === "worktree" ? "worktree" : "none";

      // The child only learns the project's conventions if they travel in the
      // mission: the child runs with --no-context-files and will not go hunting
      // for an AGENTS.md. Read it here, once, and never fail the delegation for it.
      const agentsMd = (() => {
        try {
          return fs.readFileSync(path.join(ctx.cwd, "AGENTS.md"), "utf8");
        } catch {
          return "";
        }
      })();

      // A file full of `<command>` teaches the child nothing. Say so; do not block
      // the work.
      const agentsNote = (() => {
        if (!fs.existsSync(path.join(ctx.cwd, "AGENTS.md")))
          return "AGENTS.md: missing (the mission's CONTEXT is the child's only instruction)";
        return looksUnfilled(agentsMd) ? "AGENTS.md: still has placeholders" : "";
      })();

      const readOutside = (params.read_outside ?? [])
        .map((value: string) => String(value).trim())
        .filter(Boolean)
        .map((value: string) => (value.startsWith("~") ? path.join(process.env.HOME ?? "", value.slice(1)) : path.resolve(ctx.cwd, value)));
      let model = params.model;
      if (!model) {
        try {
          model = loadConfig(ctx.cwd).models?.[params.role];
        } catch {
          model = undefined;
        }
      }
      const done = (params.done ?? []).map((value: string) => String(value).trim()).filter(Boolean);
      // The task's feature doc is injected here, not remembered by the parent.
      const contextFiles = missionContextFiles(
        ctx.cwd,
        (params.context_files ?? []).map((value: string) => String(value).trim()),
      );
      const buildTest = String(params.build_test ?? "").trim();
      // Contract first, then budget, then context: the child only needs content
      // if the delegation is valid.
      const t = activeTask(ctx.cwd);
      const contract = validateMission({
        role: params.role,
        task: params.task,
        done,
        buildTest,
        surfaces,
        contextFiles,
        readOutside: params.read_outside,
        hasFeatureDoc: Boolean(t?.featureDoc),
      });
      if (!contract.ok) {
        return {
          ...text(`po_shell_delegate: mission incomplete — ${contract.errors.join("; ")}`),
          isError: true,
        };
      }
      const budget = budgetCheck(params.role, { requested: params.max_turns ?? 0, files: contextFiles.length, done: done.length });
      if (!budget.ok) {
        return { ...text(`po_shell_delegate: ${budget.message}`), isError: true };
      }
      // Read context files so the mission carries their content inline.
      const { blocks: contextBlocks } = readContextFiles(ctx.cwd, contextFiles);
      const prompt = buildMission({
        role: params.role,
        task: params.task,
        contextFiles,
        conventions: agentsMd,
        buildTest,
        surfaces,
        done,
        outOfScope: String(params.out_of_scope ?? ""),
        contextContents: contextBlocks,
        maxTurns: budgets.maxTurns,
      });
      const args = buildSubagentArgs({
        guardPath: subagentGuard,
        promptPath: subagentPrompt,
        rolePath: rolePrompts[params.role],
        tools,
        model,
        mission: prompt,
      });
      const timeoutMs = budgets.timeoutSeconds * 1000;
      const started = Date.now();
      const runSeed = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      let childScratch: any = null;
      const childId = trackChild(params.role);
      startPanelTicker(ctx);
      applyPanel(ctx);
      try {
        try {
          childScratch = createSubagentScratch(process.env);
        } catch {
          // Sin scratch propio el hijo hereda el temp de la sesión.
        }
        let childCwd = ctx.cwd;
        let worktree: any = null;
        if (isolation === "worktree") {
          const worktreeDir = worktreesDir(ctx.cwd, process.env);
          worktree = createWorktree(ctx.cwd, { id: runSeed, dir: worktreeDir, env: process.env });
          if (!worktree.ok) {
            return {
              ...text(`po_shell_delegate: no se pudo aislar la tarea en un worktree: ${worktree.error}`),
              isError: true,
            };
          }
          childCwd = worktree.path;
        }
        const result = await runPiJson(childCwd, args, {
          signal: _signal,
          maxTokens: budgets.maxTokens || undefined,
          maxTurns: budgets.maxTurns,
          timeoutMs,
          tmpDir: childScratch?.dir,
          surfaces,
          role: params.role,
          readOutside,
        });
        const output = result.text.trim() || result.stderr.trim() || "(sin salida)";
        const runId = runSeed;
        const usage = result.totalUsage ?? result.usage ?? {};
        const total = usageTotal(usage);
        const costModel = model ?? (ctx.model as any)?.id ?? (ctx.model as any)?.name ?? "unknown";
        // Cost first, artifact second: the artifact meta carries the credits, and
        // computing them afterwards once hid a TDZ error inside a silent catch.
        let subagentCost: any = null;
        if (isInitialized(ctx.cwd)) {
          try {
            const task = attributableTask(ctx.cwd);
            subagentCost = recordCost(ctx.cwd, {
              usage,
              model: costModel,
              role: params.role,
              source: "subagent",
              sessionId: sessionIdOf(ctx),
              taskId: task?.id ?? null,
              taskTitle: task?.title ?? null,
            });
            addSessionCredits(subagentCost);
          } catch {
            // El ledger no debe romper la delegación.
          }
        }
        let artifact = null;
        let artifactError: string | null = null;
        if (isInitialized(ctx.cwd)) {
          try {
            artifact = saveAgentArtifact(ctx.cwd, {
              id: runId,
              output,
              events: result.events,
              meta: delegationMeta({
                role: params.role,
                task: params.task,
                model,
                tools,
                surfaces,
                status: result.status,
                exitCode: result.code,
                ms: Date.now() - started,
                usage: result.usage,
                totalUsage: result.totalUsage,
                totalTokens: total,
                credits: subagentCost?.credits ?? null,
                turns: result.turns,
                maxTokens: budgets.maxTokens || null,
                maxTurns: budgets.maxTurns,
                timeoutSeconds: budgets.timeoutSeconds,
                done,
                buildTest,
                contextFiles,
                notes: result.notes ?? [],
              }),
            });
          } catch (error) {
            // La auditoría no tumba la delegación, pero tampoco se esconde.
            artifactError = (error as Error).message;
          }
        }
        const config = (() => {
          try {
            return loadConfig(ctx.cwd);
          } catch {
            return null;
          }
        })();
        const capped = capReport(output, {
          maxBytes: Number(config?.reportMaxBytes) || undefined,
          artifactPath: artifact?.resultPath,
        });
        if (result.status !== "ok") {
          // Without an isolated worktree the only diff in reach is the parent's
          // own, already dirty before the child started: it is not the child's.
          const diffStat = worktree
            ? (() => {
                try {
                  return worktreeChanges(worktree.path).stat;
                } catch {
                  return "";
                }
              })()
            : "";
          return text(
            [
              `role: ${params.role}`,
              `status: ${result.status}`,
              `turns: ${result.turns}/${budgets.maxTurns}`,
              `credits: ${subagentCost ? formatCredits(subagentCost.credits) : "n/a"}`,
              agentsNote,
              artifact?.resultPath ? `artifact: ${artifact.resultPath}` : "",
              "",
              partialReport({
                status: result.status,
                turns: result.turns,
                maxTurns: budgets.maxTurns,
                text: output,
                notes: result.notes ?? [],
                diffStat,
                artifactPath: artifact?.resultPath ?? "",
                worktree: worktree ? { path: worktree.path, branch: worktree.branch } : null,
              }),
            ]
              .filter(Boolean)
              .join("\n"),
          );
        }
        // The frame reads the cost from these, never from the report: the text
        // above stays the report a human reads, `details` is what the row uses.
        const elapsedMs = Date.now() - started;
        return {
          ...text(
            [
              `role: ${params.role}`,
              `status: ${result.status}`,
              `exit: ${result.code}`,
              `ms: ${elapsedMs}`,
              `turns: ${result.turns}`,
              `tools: ${tools.join(",")}`,
              `usage: input=${usage.input ?? 0} output=${usage.output ?? 0} cache=${(usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0)} total=${total}`,
              `credits: ${subagentCost ? formatCredits(subagentCost.credits) : "n/a"}`,
              `model: ${costModel || "(default)"}`,
              agentsNote,
              worktree ? `worktree: ${worktree.path} (branch ${worktree.branch})` : "",
              worktree ? `changes: ${worktreeChanges(worktree.path).files.length} files — revisá el diff antes de mergear o descartar` : "",
              `budget: max_tokens=${params.max_tokens ?? 0} (output acumulado) max_turns=${budgets.maxTurns}`,
              `output: ${result.outputTokens ?? 0} tokens`,
              capped.truncated ? `report: ${capped.deliveredBytes} of ${capped.bytes} bytes (full text in the artifact)` : "",
              `artifact: ${artifact ? artifact.resultPath : artifactError ? `fallo (${artifactError})` : "(no guardado)"}`,
              "",
              capped.text,
            ].join("\n"),
          ),
          isError: result.status !== "ok",
          details: {
            role: params.role,
            status: result.status,
            turns: result.turns,
            ms: elapsedMs,
            credits: subagentCost?.credits ?? null,
            model: costModel || null,
            tokens: total,
            artifact: artifact?.resultPath ?? null,
          },
        };
      } catch (error) {
        return { ...text(`po-shell delegate error: ${(error as Error).message}`), isError: true };
      } finally {
        liveChildren.delete(childId);
        if (childScratch) childScratch.cleanup();
        applyPanel(ctx);
      }
    },
  });

  pi.on("tool_call", async (event, ctx) => {
    if (!isInitialized(ctx.cwd)) return undefined;
    try {
      // Counting is bookkeeping: a counter that fails must never block a tool call.
      try {
        bumpDiscovery(ctx.cwd, event.toolName, activeTask(ctx.cwd));
      } catch {
        // Ignored on purpose.
      }
      const verdict = checkPolicy(ctx.cwd, event.toolName, event.input ?? {});
      if (verdict.block) return { block: true, reason: verdict.reason };
      if (verdict.confirm) {
        const allowed = await confirmDestructive(ctx, verdict, event.input ?? {});
        if (!allowed) {
          return {
            block: true,
            reason:
              `po-shell policy: ${verdict.key} sin confirmación. ` +
              "Sin UI se niega por defecto: el humano lo corre a mano o cambia el guard en config.",
          };
        }
      }
      const task = activeTask(ctx.cwd);
      if (task?.risk === "high" && task.planApproved !== true) {
        const writesFile = event.toolName === "edit" || event.toolName === "write";
        const writesShell =
          event.toolName === "bash" && mutatingCommand(event.input?.command);
        if (writesFile || writesShell) {
          return {
            block: true,
            reason:
              "High-risk task requires plan approval. Show the plan and call po_shell_task with action=approve before editing.",
          };
        }
      }
      return undefined;
    } catch (error) {
      // Fail closed: if the policy cannot be evaluated, do not run the tool.
      return { block: true, reason: `po-shell policy error: ${(error as Error).message}` };
    }
  });

  // Bytes are the other half of the signal: one 50 KB read finds as much as three
  // greps. Bookkeeping must never alter or block the result it measures.
  pi.on("tool_result", async (event, ctx) => {
    try {
      if (!isInitialized(ctx.cwd)) return undefined;
      const bytes = (event.content ?? []).reduce((sum, part) => {
        if (part?.type !== "text" || typeof part.text !== "string") return sum;
        return sum + Buffer.byteLength(part.text, "utf8");
      }, 0);
      if (bytes > 0) addDiscoveryBytes(ctx.cwd, event.toolName, activeTask(ctx.cwd), bytes);

      // Spawn detection for bash: register long-lived processes.
      if (event.toolName === "bash") {
        try {
          const cmd =
            (event.args as any)?.command ??
            (event.input as any)?.command ??
            "";
          if (typeof cmd === "string" && cmd.trim()) {
            const spawns = detectSpawns(cmd);
            if (spawns.length > 0) {
              const sessionItem = findLedger(process.env.PO_SHELL_SCRATCH_ID ?? "");
              if (sessionItem?.ledger) {
                if (!Array.isArray(sessionItem.ledger.spawned)) {
                  sessionItem.ledger.spawned = [];
                }
                for (const spawn of spawns) {
                  const firstToken = spawn.cmd.split(/\s+/)[0];
                  const pid = pgrepCommand(firstToken);
                  sessionItem.ledger.spawned.push({
                    id: randomUUID().slice(0, 8),
                    pid: pid,
                    cmd: spawn.cmd,
                    kind: spawn.kind,
                    startedAt: new Date().toISOString(),
                    ttlMs: DEFAULT_TTL_MS,
                  });
                  const note = pid !== null
                    ? `[spawn registered: ${spawn.cmd.slice(0, 60)} · pid ${pid} · ttl 10m · renew with: po-shell spawns renew <id>]`
                    : `[spawn registered: ${spawn.cmd.slice(0, 60)} · ttl 10m (untracked) · renew with: po-shell spawns renew <id>]`;
                  // Prepend the note to the result text the model sees.
                  if (event.content && Array.isArray(event.content)) {
                    const firstText = event.content.find((p: any) => p?.type === "text");
                    if (firstText) {
                      firstText.text = note + "\n" + firstText.text;
                    }
                  }
                }
                // Persist the ledger.
                try {
                  writeJsonPrivate(sessionItem.ledgerPath, sessionItem.ledger);
                } catch {
                  // A failed write must not block the tool call.
                }
              }
            }
          }
        } catch {
          // A spawn detection failure must never break the tool call.
        }
      }
    } catch {
      // Ignored on purpose: counting must never break a tool call.
    }
    return undefined;
  });

  pi.on("message_end", async (event, ctx) => {
    const message = event.message as any;
    if (!isInitialized(ctx.cwd)) return;
    if (message?.role !== "assistant" || !message.usage) return;
    try {
      const task = attributableTask(ctx.cwd);
      const recorded = recordCost(ctx.cwd, {
        usage: message.usage,
        model: (ctx.model as any)?.id ?? (ctx.model as any)?.name ?? "unknown",
        role: "orchestrator",
        source: "chat",
        sessionId: sessionIdOf(ctx),
        taskId: task?.id ?? null,
        taskTitle: task?.title ?? null,
      });
      addSessionCredits(recorded);
      // Aggregate cached/input tokens for the footer cache-hit label.
      sessionCacheRead += Number(message.usage.cacheRead ?? message.usage.cached) || 0;
      sessionInput += Number(message.usage.input) || 0;
      // Context pressure is measured from the prompt the provider just saw, and
      // the window comes from the active model: a hardcoded size would lie for
      // every model with a different one.
      const window =
        Number((ctx.model as any)?.contextWindow) || Number(loadConfig(ctx.cwd)?.contextWindow) || 0;
      const tokens = messagePromptTokens(message.usage);
      if (window > 0 && tokens > 0) saveContextPressure(ctx.cwd, { tokens, window });
      // Track per-turn hit rate for the repeated-invalidation heuristic.
      const cacheRead = Number(message.usage.cacheRead ?? message.usage.cached) || 0;
      const input = Number(message.usage.input) || 0;
      const total = cacheRead + input;
      if (total > 0) {
        hitRateRingBuffer.push((cacheRead / total) * 100);
      }
    } catch {
      // El ledger no debe romper el loop del agente.
    }
  });

  /** Evaluate hint signals once per turn, store levels for footer rendering. */
  function evaluateAndStoreHintLevels(ctx: any) {
    try {
      const usage = ctx.getContextUsage?.();
      hintLevels = evaluateHints({
        ctxPercent: usage?.percent ?? 0,
        cacheStats: { cached: sessionCacheRead, input: sessionInput },
        compactionCount: hintCompactionCount,
        recentRates: hitRateRingBuffer.values(),
      });
    } catch {
      // Hint evaluation must not block rendering.
    }
  }

  pi.on("session_before_compact", async (event, ctx) => {
    try {
      const task = activeTask(ctx.cwd);
      const lines = [
        "<po_shell_checkpoint>",
        `reason: ${event.reason}`,
        `created: ${new Date().toISOString()}`,
        task
          ? `task: ${task.id} · ${task.phase} · risk ${task.risk} · ${task.title}`
          : "task: none",
        task?.next ? `next: ${task.next}` : "",
        task?.scope ? `scope: ${task.scope}` : "",
        task?.outOfScope ? `out_of_scope: ${task.outOfScope}` : "",
        task ? `evidence: ${(task.evidence ?? []).length}` : "",
        "</po_shell_checkpoint>",
      ].filter(Boolean);
      pendingCheckpoint = lines.join("\n");
      if (task) {
        saveMemory(ctx.cwd, {
          title: "Session checkpoint",
          what: `Compaction checkpoint for ${task.id}.`,
          why: `Automatic checkpoint before compaction (${event.reason}).`,
          where: "",
          learned: `phase: ${task.phase}; next: ${task.next || "(none)"}`,
          type: "session",
          scope: "project",
          topic: "session/current",
          status: "active",
        });
      }
    } catch {
      // Checkpointing must never block compaction.
    }
  });

  pi.on("session_compact", async () => {
    // The checkpoint is injected on the next before_agent_start.
    hintCompactionCount += 1;
  });

  pi.on("session_compact_failed", async () => {
    pendingCheckpoint = "";
  });

  pi.on("before_agent_start", async (_event, ctx) => {
    if (!isInitialized(ctx.cwd)) return undefined;
    const content = renderContext(ctx.cwd);
    let directives: any[] = [];
    try {
      directives = activeDirectives(ctx.cwd);
    } catch {
      // Una directiva rota no debe bloquear la sesión.
    }
    const directiveBlock = directives.length
      ? [
          "<po_shell_directives>",
          ...directives.map(
            (item: any) =>
              `- [${item.scope}, ${item.priority}] ${item.rule}${item.trigger ? ` (cuando: ${item.trigger})` : ""}`,
          ),
          "</po_shell_directives>",
        ].join("\n")
      : "";

    // Evaluate hint signals once, store levels for footer rendering.
    evaluateAndStoreHintLevels(ctx);

    // Per-signal crossing check: fire one alert at the highest-severity signal.
    const levelOrder = ["ok", "notice", "warn", "urgent"];
    let alertText: string | null = null;
    let bestSignal: { level: string; text: string } | null = null;
    try {
      // Check each signal independently for level increase.
      const ctxCrossed =
        levelOrder.indexOf(hintLevels!.ctx.level) > levelOrder.indexOf(hintCtxLevel) && !hintCtxShown;
      const cacheCrossed =
        levelOrder.indexOf(hintLevels!.cache.level) > levelOrder.indexOf(hintCacheLevel) &&
        !hintCacheShown;
      const compactionCrossed =
        hintLevels!.compaction.level !== hintCompactionLevel && !hintCompactionShown;

      // Collect fired signals and pick the highest severity.
      const crossedSignals: { level: string; text: string }[] = [];
      if (ctxCrossed) {
        crossedSignals.push(hintLevels!.ctx);
        hintCtxShown = true;
      }
      if (cacheCrossed) {
        crossedSignals.push(hintLevels!.cache);
        hintCacheShown = true;
      }
      if (compactionCrossed) {
        crossedSignals.push(hintLevels!.compaction);
        hintCompactionShown = true;
      }
      if (crossedSignals.length > 0) {
        // Pick the highest severity among fired signals.
        bestSignal = crossedSignals[0];
        for (let i = 1; i < crossedSignals.length; i++) {
          if (levelOrder.indexOf(crossedSignals[i].level) > levelOrder.indexOf(bestSignal!.level)) {
            bestSignal = crossedSignals[i];
          }
        }
        alertText = bestSignal.text;
      }

      // Update stored levels after processing.
      hintCtxLevel = hintLevels!.ctx.level;
      hintCacheLevel = hintLevels!.cache.level;
      hintCompactionLevel = hintLevels!.compaction.level;
    } catch {
      // Hint evaluation must never block the agent.
    }

    const parts = [content, directiveBlock, pendingCheckpoint].filter(Boolean);
    pendingCheckpoint = "";
    if (alertText) {
      pi.sendMessage({
        customType: "po-shell-hint",
        content: alertText,
        display: true,
        details: { level: bestSignal!.level },
      });
    }
    if (!parts.length) return undefined;
    return {
      message: {
        customType: "po-shell-context",
        content: parts.join("\n\n"),
        display: false,
      },
    };
  });
}
