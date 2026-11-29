// Human-facing dialogues: destructive confirmation and high-risk plan approval.
//
// The policy decides; these ask. Both are UI-agnostic on purpose so the
// fail-closed path and the exact text can be tested: without a usable UI the
// answer is always "no", and every dialogue carries its own title.

export const CONFIRM_ALLOW = "Allow once";
export const CONFIRM_DENY = "Deny";
export const PLAN_APPROVE = "Approve";
export const PLAN_REJECT = "Reject";

/** Human label per guard key (src/destructive.js). Never show the raw key. */
export const GUARD_TITLES = {
  rmRecursive: "recursive delete",
  findDelete: "bulk delete with find",
  gitResetHard: "hard reset (discards changes)",
  gitCleanForce: "forced clean",
  gitCheckoutOverwrite: "checkout/restore that overwrites files",
  gitBranchDelete: "branch delete",
  gitRebase: "rebase",
  gitStashDrop: "stash drop/clear",
  gitPushForce: "forced push",
  destructiveSql: "SQL that deletes data",
  diskWrite: "write to a device",
};

const FALLBACK_TITLE = "destructive command";

export function previewCommand(input, limit = 240) {
  const command = String(input?.command ?? "").replace(/\s+/g, " ").trim();
  return command.length > limit ? `${command.slice(0, limit)}…` : command;
}

export function guardLabel(key) {
  return GUARD_TITLES[key] ?? FALLBACK_TITLE;
}

/**
 * Title of the destructive confirmation: what is about to happen, in words a
 * human reads, with the exact command and its targets as context.
 */
export function destructiveTitle(verdict, input) {
  const label = guardLabel(verdict?.key);
  const targets = (verdict?.targets ?? []).filter(Boolean).join(" ");
  const detail = targets ? ` · ${targets}` : "";
  return `Allow destructive command · ${label}${detail}\n${previewCommand(input)}`;
}

const SUMMARY_LIMIT = 220;
/** The dialog shows the plan itself; past this it is cut with a note, not hidden. */
const PLAN_CEILING = 2400;
const FIELD_LIMIT = 200;

function oneFieldLine(text, limit = FIELD_LIMIT) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

function oneLine(text) {
  const line = String(text ?? "")
    .split("\n")
    .map((value) => value.replace(/^\s*(?:[-*+]|\d+[.)])\s*/, "").trim())
    .find(Boolean) ?? "";
  return line.length > SUMMARY_LIMIT ? `${line.slice(0, SUMMARY_LIMIT)}…` : line;
}

/**
 * Title of the plan approval: the whole task, so the human approves with the
 * plan in front of them, not from a one-line summary they must trust. The
 * plan is cut at `PLAN_CEILING` with a note of the remainder; the agent still
 * walks the full plan in its reply.
 */
export function planApprovalTitle(task) {
  const title = `Approve plan · ${task?.title ?? "task"}`;
  const lines = [title];
  if (task?.scope) lines.push(`scope: ${oneFieldLine(task.scope)}`);
  if (task?.outOfScope) lines.push(`fuera de scope: ${oneFieldLine(task.outOfScope)}`);
  const plan = String(task?.plan ?? "").trim();
  if (plan) {
    lines.push("plan:");
    lines.push(
      plan.length > PLAN_CEILING
        ? `${plan.slice(0, PLAN_CEILING).trimEnd()}… (+${plan.length - PLAN_CEILING} caracteres)`
        : plan,
    );
  } else {
    const summary = String(task?.planSummary ?? "").trim();
    lines.push(summary ? `resumen: ${oneFieldLine(summary, SUMMARY_LIMIT)}` : "(sin plan guardado)");
  }
  lines.push(`delegación: ${task?.delegation ?? "inline"} · riesgo: ${task?.risk ?? "high"}`);
  return lines.join("\n");
}

/**
 * Returns true only when a human explicitly allowed this call.
 * No UI, a broken UI or an unknown answer all mean "no".
 */
export async function confirmDestructive(ctx, verdict, input) {
  if (ctx?.hasUI !== true || typeof ctx?.ui?.select !== "function") return false;
  try {
    const choice = await ctx.ui.select(destructiveTitle(verdict, input), [CONFIRM_ALLOW, CONFIRM_DENY]);
    return choice === CONFIRM_ALLOW;
  } catch {
    return false;
  }
}
