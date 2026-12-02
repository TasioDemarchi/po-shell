import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export function addUsage(total, usage) {
  if (!usage) return total;
  total.input += Number(usage.input) || 0;
  total.output += Number(usage.output) || 0;
  total.cacheRead += Number(usage.cacheRead) || 0;
  total.cacheWrite += Number(usage.cacheWrite) || 0;
  return total;
}

function emptyUsage() {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
}

export function usageTotal(usage) {
  if (!usage) return 0;
  if (Number.isFinite(usage.totalTokens)) return usage.totalTokens;
  return (
    (usage.input ?? 0) +
    (usage.output ?? 0) +
    (usage.cacheRead ?? 0) +
    (usage.cacheWrite ?? 0)
  );
}

function assistantText(message) {
  if (!message || message.role !== "assistant" || !Array.isArray(message.content)) return "";
  return message.content
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

/**
 * The project's conventions travel with the mission, but never at any price: a
 * root AGENTS.md is a whole document, and the child pays for every byte on
 * every turn of its cached prefix.
 */
function sliceUtf8(text, maxBytes) {
  if (maxBytes <= 0) return "";
  const raw = Buffer.from(text, "utf8").subarray(0, maxBytes).toString("utf8");
  if (raw.includes("\uFFFD")) return raw.slice(0, raw.lastIndexOf("\uFFFD")).trimEnd();
  return raw;
}

function conventionsSection(conventions, maxBytes) {
  const full = String(conventions ?? "").trim();
  if (!full) return [];
  let body = full;
  const bytes = Buffer.byteLength(full, "utf8");
  if (bytes > maxBytes) {
    body = sliceUtf8(full, maxBytes);
  }
  const section = [
    "PROJECT CONVENTIONS (AGENTS.md)",
    "- You are a child agent: ignore anything below about delegating, writing project documents or closing a task.",
    body,
  ];
  const kept = Buffer.byteLength(body, "utf8");
  if (bytes > kept) section.push("", `[po-shell] conventions truncated: ${bytes - kept} bytes left out of ${bytes}.`);
  return ["", ...section];
}

const DEFAULT_CONVENTIONS_MAX_BYTES = 16_000;

/**
 * The mission is a contract with sections, not a paragraph.
 *
 * A child gets its role, the files it must read first, what "done" means, the
 * exact command that proves it and what it must not touch. Everything the parent
 * knows and the child does not has to be written here: the child cannot ask.
 */
export function buildMission({
  role,
  task,
  contextFiles = [],
  conventions = "",
  buildTest = "",
  surfaces = [],
  done = [],
  outOfScope = "",
  contextContents = [],
  maxTurns,
} = {}) {
  const files = (Array.isArray(contextFiles) ? contextFiles : []).map((file) => String(file).trim()).filter(Boolean);
  const items = (Array.isArray(done) ? done : []).map((item) => String(item).trim()).filter(Boolean);
  const blocks = (Array.isArray(contextContents) ? contextContents : []).filter((b) => b && typeof b.content === "string");
  const lines = [`MISSION (role: ${role}):`, String(task ?? "").trim()];

  const context = [];
  if (files.length) context.push(`- Instructions: ${files.join(", ")}`);
  if (buildTest) context.push(`- Build/test: ${buildTest}`);
  if (context.length) {
    lines.push("", "CONTEXT (read before touching anything)", ...context);
    if (blocks.length) {
      lines.push("", "- These files are inlined below. Do not re-read them unless you need a range that was truncated.");
      for (const block of blocks) {
        const truncated = block.truncated ? " (truncated to " + block.kept + " of " + block.bytes + " bytes)" : "";
        lines.push("");
        lines.push("-----BEGIN " + block.path + truncated + "-----");
        lines.push(block.content);
        lines.push("-----END " + block.path + "-----");
      }
    }
  }

  // Right after CONTEXT: the project's own rules reach the child without a turn.
  lines.push(...conventionsSection(conventions, DEFAULT_CONVENTIONS_MAX_BYTES));

  if (surfaces.length) {
    lines.push("", "EDIT SURFACES (the only paths you may write):", ...surfaces.map((surface) => `- ${surface}`));
  }
  // A child cannot administer a budget it does not see, so the ceiling is
  // written down and the final turn is reserved for the plain-text report.
  const turnBudget = Math.trunc(Number(maxTurns) || 0);
  if (turnBudget > 0) {
    // One turn has no "last one": it is the only one, so the sentence says so
    // instead of counting down from turn 0.
    const budgetLine =
      turnBudget === 1
        ? "- You have one turn in total. Answer in plain text now: no tool calls, just the report."
        : `- You have ${turnBudget} turns in total. Spend the last one answering in plain text: no tool calls after turn ${turnBudget - 1}.`;
    lines.push("", "BUDGET (turns)", budgetLine);
  }
  if (items.length) lines.push("", "DONE WHEN", ...items.map((item) => `- ${item}`));
  if (outOfScope) lines.push("", "OUT OF SCOPE", String(outOfScope).trim());

  return lines.filter((line) => line !== undefined).join("\n").trim();
}

/**
 * What the parent gets when the child did not finish: a report, not a sentence.
 *
 * `text` on a killed child is whatever it was saying when the axe fell, so the
 * notes and the pending work are what make the handoff usable.
 */
export function partialReport({ status, turns = 0, maxTurns = 0, text = "", notes = [], diffStat = "", artifactPath = "", worktree = null } = {}) {
  const reason = String(status ?? "partial");
  const budget = maxTurns ? ` (${turns}/${maxTurns} turns)` : "";
  const last = String(text ?? "").trim();
  const history = (Array.isArray(notes) ? notes : []).map((note) => String(note).trim()).filter(Boolean);
  const lines = [`status: ${reason}${budget}`];
  if (last) lines.push("", "last message:", last);
  if (history.length > 1) {
    lines.push("", "progress:");
    for (const note of history.slice(-3)) lines.push(`- ${note.split("\n")[0].slice(0, 240)}`);
  }
  // An unattributed diff is worse than no diff: without its own worktree the
  // only tree to look at is the parent's, and that one was already dirty.
  if (worktree?.path) {
    lines.push("", `worktree: ${worktree.path} (branch ${worktree.branch})`, `discard: git worktree remove --force ${worktree.path} && git branch -D ${worktree.branch}`);
  }
  const diff = String(diffStat ?? "").trim();
  if (diff) {
    lines.push("", `changed so far (uncommitted):`, diff);
  } else if (worktree?.path) {
    lines.push("", "changed so far (uncommitted): none — the child's worktree is clean.");
  } else {
    lines.push(
      "",
      "changed so far (uncommitted): not attributable — the child ran without an isolated worktree, so no diff is its own. The parent must check its own tree.",
    );
  }
  lines.push(
    "",
    "pending: the mission's DONE WHEN was not confirmed. Read the diff before trusting any of it.",
  );
  if (artifactPath) lines.push(`full transcript: ${artifactPath}`);
  return lines.join("\n").trim();
}

export function buildSubagentArgs({ guardPath, promptPath, rolePath, tools, model, mission }) {
  const args = [
    "--mode",
    "json",
    "--no-session",
    "--no-extensions",
    "--extension",
    guardPath,
    "--no-skills",
    "--no-prompt-templates",
    "--no-mcp",
    "--no-context-files",
    "--append-system-prompt",
    promptPath,
  ];
  // The role contract is a second, short prompt: one contract per role beats
  // one long prompt for every child.
  if (rolePath) args.push("--append-system-prompt", rolePath);
  args.push("--tools", tools.join(","));
  if (model) args.push("--model", model);
  args.push(mission);
  return args;
}

/* ------------------------------ report cap ------------------------------ */

export const DEFAULT_REPORT_MAX_BYTES = 16_384;
const REPORT_TAIL_BYTES = 2_048;
const LINE_WINDOW_BYTES = 512;

/** Cut `text` at a byte budget without splitting a character; prefer a line break. */
function cutAt(text, budget) {
  if (budget <= 0) return "";
  let body = Buffer.from(text, "utf8").subarray(0, budget).toString("utf8");
  if (body.includes("\uFFFD")) body = body.slice(0, body.lastIndexOf("\uFFFD"));
  const lastBreak = body.lastIndexOf("\n");
  if (lastBreak > 0 && body.length - lastBreak <= LINE_WINDOW_BYTES) body = body.slice(0, lastBreak);
  return body;
}

function tailAt(text, budget) {
  if (budget <= 0) return "";
  const bytes = Buffer.from(text, "utf8");
  let body = bytes.subarray(Math.max(0, bytes.length - budget)).toString("utf8");
  const fffd = body.indexOf("\uFFFD");
  if (fffd >= 0) body = body.slice(fffd + 1);
  const firstBreak = body.indexOf("\n");
  if (firstBreak >= 0 && firstBreak <= LINE_WINDOW_BYTES) body = body.slice(firstBreak + 1);
  return body;
}

function looksLikeJson(text) {
  const trimmed = text.trim();
  if (!trimmed || !["{", "["].includes(trimmed[0])) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

/**
 * Bound the copy of a child report that enters the parent's context.
 * The stored artifact keeps every byte; this only decides what is delivered.
 * A JSON report is never cut, and a report that fits is delivered unchanged.
 */
export function capReport(text, { maxBytes = DEFAULT_REPORT_MAX_BYTES, artifactPath } = {}) {
  const value = String(text ?? "");
  const bytes = Buffer.byteLength(value, "utf8");
  if (!value || bytes <= maxBytes || looksLikeJson(value)) {
    return { text: value, truncated: false, bytes, deliveredBytes: bytes };
  }
  const tailBudget = Math.min(REPORT_TAIL_BYTES, Math.floor(maxBytes / 4));
  const head = cutAt(value, maxBytes - tailBudget);
  const tail = tailAt(value, tailBudget);
  const pointer = [
    "",
    `[po-shell] report truncated: ${Buffer.byteLength(head, "utf8") + Buffer.byteLength(tail, "utf8")} of ${bytes} bytes delivered.`,
    artifactPath ? `Full text: ${artifactPath}` : "Full text: ask the parent for the artifact path.",
    "",
  ].join("\n");
  const capped = `${head}${pointer}${tail}`;
  return {
    text: capped,
    truncated: true,
    bytes,
    deliveredBytes: Buffer.byteLength(capped, "utf8"),
  };
}

/**
 * Metadata for a delegation artifact. Every input is an argument on purpose: an
 * earlier version referenced a variable declared further down, threw a TDZ
 * ReferenceError inside a silent catch, and no artifact was ever written.
 */
export function delegationMeta({
  role,
  task,
  model,
  tools,
  surfaces,
  status,
  exitCode,
  ms,
  usage,
  totalUsage,
  totalTokens,
  credits,
  turns,
  maxTokens,
  maxTurns,
  timeoutSeconds,
  done,
  buildTest,
  contextFiles,
  notes,
} = {}) {
  return {
    role: role ?? null,
    task: String(task ?? "").slice(0, 4000),
    model: model ?? null,
    tools: Array.isArray(tools) ? [...tools] : [],
    surfaces: Array.isArray(surfaces) ? [...surfaces] : [],
    status: status ?? null,
    exitCode: exitCode ?? null,
    ms: Number(ms) || 0,
    usage: usage ?? null,
    totalUsage: totalUsage ?? null,
    totalTokens: Number(totalTokens) || 0,
    credits: credits ?? null,
    turns: Number(turns) || 0,
    maxTokens: maxTokens ?? null,
    maxTurns: maxTurns ?? null,
    timeoutSeconds: timeoutSeconds ?? null,
    done: Array.isArray(done) ? [...done] : [],
    buildTest: String(buildTest ?? ""),
    contextFiles: Array.isArray(contextFiles) ? [...contextFiles] : [],
    notes: Array.isArray(notes) ? [...notes] : [],
  };
}

export function readContextFiles(cwd, files, { maxFileBytes = 8192, maxTotalBytes = 24_576 } = {}) {
  const blocks = [];
  const skipped = [];
  let totalBytes = 0;

  for (const file of files) {
    const resolved = path.resolve(cwd, file);
    let content;
    try {
      content = fs.readFileSync(resolved, "utf8");
    } catch (error) {
      skipped.push({ path: file, reason: error?.code === "ENOENT" ? "missing" : "unreadable" });
      continue;
    }

    const originalBytes = Buffer.byteLength(content, "utf8");
    let truncated = false;
    let kept = originalBytes;

    if (originalBytes > maxFileBytes) {
      content = sliceUtf8(content, maxFileBytes);
      truncated = true;
    }

    kept = Buffer.byteLength(content, "utf8");

    const room = maxTotalBytes - totalBytes;
    if (room <= 0) {
      skipped.push({ path: file, reason: "total cap" });
      continue;
    }

    if (kept > room) {
      content = sliceUtf8(content, room);
      kept = Buffer.byteLength(content, "utf8");
      truncated = true;
    }

    if (kept === 0) {
      skipped.push({ path: file, reason: "total cap" });
      continue;
    }

    totalBytes += kept;
    blocks.push({ path: file, content, bytes: originalBytes, kept, truncated });
  }

  return { blocks, totalBytes, skipped };
}

export function runPiJson(cwd, args, options = {}) {
  const env = options.env ?? process.env;
  const maxTokens = Number(options.maxTokens) || 0;
  const maxTurns = Number(options.maxTurns) || 0;
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 300_000);
  const signal = options.signal;

  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({
        code: null,
        text: "",
        stderr: "",
        events: [],
        usage: {},
        totalUsage: emptyUsage(),
        turns: 0,
        status: "aborted",
        budgetExceeded: false,
        turnsExceeded: false,
        timedOut: false,
        notes: [],
      });
      return;
    }

    const childEnv = { ...env, PO_SHELL_SUBAGENT: "1" };
    if (Array.isArray(options.surfaces) && options.surfaces.length) {
      childEnv.PO_SHELL_SUBAGENT_SURFACES = options.surfaces.join(",");
    }
    if (options.role) childEnv.PO_SHELL_SUBAGENT_ROLE = String(options.role);
    if (Array.isArray(options.readOutside) && options.readOutside.length) {
      childEnv.PO_SHELL_SUBAGENT_READ_OUTSIDE = options.readOutside.join(",");
    }
    if (options.tmpDir) {
      childEnv.TMPDIR = options.tmpDir;
      if (process.platform === "win32") {
        childEnv.TMP = options.tmpDir;
        childEnv.TEMP = options.tmpDir;
      }
    }
    const child = spawn(env.PO_SHELL_PI_BIN || "pi", args, {
      cwd,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let buffer = "";
    let stderr = "";
    let events = [];
    let usage = {};
    let totalUsage = emptyUsage();
    let turns = 0;
    let text = "";
    let liveText = "";
    let lastLiveText = "";
    const notes = [];
    let exitCode = null;
    let budgetExceeded = false;
    // Spend is completed output. Counting input or cache here killed children
    // whose cached prefix alone exceeded the budget on turn one.
    let outputSpent = 0;
    let turnsExceeded = false;
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let forceTimer = null;
    // Track whether a tool execution was launched: a child that starts a tool
    // but dies without completing a full turn is "stalled" (generation was
    // under way) rather than truly exceeded or errored.
    let toolsStarted = 0;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (forceTimer) clearTimeout(forceTimer);
      signal?.removeEventListener("abort", onAbort);
      // Stalled: generation was under way (tools started) but no turn completed.
      // The child started tool execution but died without a turn_end — the provider
      // killed it while streaming thinking/tool deltas (the "colgados" from the
      // 78-run study: pure message_update streams with zero turn_end). Status is
      // distinct from turns_exceeded so the post-mortem and meta.json signal it.
      // Guard: no timeout, no budget kill, no abort, zero turns, but at least one
      // tool was launched.  (turnsExceeded can never be true here: it flips only
      // via turn_end, which we require is absent.)
      if (
        !timedOut &&
        !budgetExceeded &&
        !aborted &&
        turns === 0 &&
        toolsStarted > 0
      ) {
        return resolve({
          code: exitCode,
          text: text || lastLiveText || liveText,
          stderr,
          events,
          usage,
          totalUsage,
          outputTokens: outputSpent,
          turns,
          status: "stalled",
          budgetExceeded,
          turnsExceeded,
          timedOut,
          notes,
        });
      }

      const status = timedOut
        ? "timeout"
        : budgetExceeded
          ? "budget_exceeded"
          : turnsExceeded
            ? "turns_exceeded"
            : aborted
              ? "aborted"
              : exitCode === 0
                ? "ok"
                : "error";
      resolve({
        code: exitCode,
        text: text || lastLiveText || liveText,
        stderr,
        events,
        usage,
        totalUsage,
        outputTokens: outputSpent,
        turns,
        status,
        budgetExceeded,
        turnsExceeded,
        timedOut,
        notes,
      });
    };

    const kill = () => {
      if (child.killed) return;
      child.kill("SIGTERM");
      forceTimer = setTimeout(() => child.kill("SIGKILL"), 2000);
      forceTimer.unref?.();
    };

    const onAbort = () => {
      aborted = true;
      kill();
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    timeoutTimer.unref?.();

    const handleLine = (line) => {
      const raw = line.replace(/\r$/, "").trim();
      if (!raw) return;
      let event;
      try {
        event = JSON.parse(raw);
      } catch {
        return;
      }
      if (events.length < 5000) events.push(event);

      if (event.type === "message_start") {
        liveText = "";
      }

      if (event.type === "message_update") {
        // Partial usage is not spend: only a finished message counts.
        if (event.usage) usage = event.usage;
        const update = event.assistantMessageEvent;
        if (update?.type === "text_delta" && typeof update.delta === "string") {
          liveText += update.delta;
        } else if (update?.type === "text_end" && typeof update.content === "string") {
          liveText = update.content;
        }
      }

      if (event.type === "message_end" && event.message) {
        if (event.message.usage) {
          usage = event.message.usage;
          addUsage(totalUsage, usage);
          outputSpent += Number(usage.output) || 0;
          if (maxTokens && outputSpent > maxTokens) {
            budgetExceeded = true;
            kill();
          }
        }
        const messageText = assistantText(event.message);
        if (messageText) {
          text = messageText;
          if (notes.length < 10) notes.push(messageText);
        }
        liveText = "";
      }

      if (event.type === "turn_end") {
        turns += 1;
        if (liveText) {
          lastLiveText = liveText;
          liveText = "";
        }
        if (maxTurns && turns >= maxTurns) {
          turnsExceeded = true;
        }
        // The child was told in its mission to spend the last turn reporting, so
        // the axe waits one turn instead of throwing away a finished tree.
        if (maxTurns && turns > maxTurns) {
          kill();
        }
      }

      // Track tool execution events: a stalled child starts a tool (generation)
      // but the provider kills it before the next turn_end can complete the turn.
      if (event.type === "tool_execution_start") {
        toolsStarted += 1;
      }

      if (event.type === "agent_end" && !text && Array.isArray(event.messages)) {
        for (let i = event.messages.length - 1; i >= 0; i -= 1) {
          const messageText = assistantText(event.messages[i]);
          if (messageText) {
            text = messageText;
            break;
          }
        }
      }
    };

    child.stdout?.on("data", (chunk) => {
      buffer += String(chunk);
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        handleLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
    });

    child.stderr?.on("data", (chunk) => {
      const next = String(chunk);
      if (stderr.length < 40_000) stderr += next.slice(0, 40_000 - stderr.length);
    });

    child.on("error", (error) => {
      stderr += `${stderr ? "\n" : ""}${error.message}`;
      exitCode = 1;
      finish();
    });

    child.on("close", (code, signal) => {
      if (buffer.trim()) handleLine(buffer);
      exitCode = code ?? (signal ? 1 : 0);
      finish();
    });
  });
}
