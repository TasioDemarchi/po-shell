// Pure recogniser for long-life detachable processes launched from bash.
//
// Zero dependencies. Tokenises bash command strings line-by-line and flags
// patterns that survive the shell that created them:
//   tmux -L x new-session -d, systemd-run, setsid, daemon, nohup … &
// and trailing & background jobs (including "cmd & disown").
//
// Does NOT match: mid-line &, plain foreground commands, wait,
// continuation lines (trailing \), comments, & inside quotes.

/** Default time-to-live for a spawned process (10 minutes). */
export const DEFAULT_TTL_MS = 10 * 60 * 1000;

/** How often the reaper runs (3 minutes). */
export const REAPER_INTERVAL_MS = 3 * 60 * 1000;

/**
 * Check whether a process with the given pid is alive.
 *
 * Returns false for a non-integer or <=0 pid. Returns true when
 * `process.kill(pid, 0)` succeeds. On throw, returns true for EPERM
 * (process exists but we lack permission to signal it) and false otherwise.
 */
export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

// Regex: tmux + optional flags + new-session + optional trailing flags
// Handles: "tmux new-session -d", "tmux -L x new-session -d true", "tmux -d new-session"
const TMUX_NEW_SESSION_RE = /^tmux\s+(?:-\w+\s+)*(-L\s+\S+\s+)?new-session/i;
const TMUX_DETACHED_RE = /(-d|-D)\b/;

/**
 * Parse a bash command string (possibly multi-line) and return spawn records.
 *
 * @param {string} commands - A bash command string, may contain newlines.
 * @returns {{cmd: string, kind: string}[]}
 */
export function detectSpawns(commands) {
  if (typeof commands !== "string" || !commands.trim()) return [];

  const lines = commands.split("\n");
  const out = [];

  for (const raw of lines) {
    const stripped = raw.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, "");
    const trimmed = stripped.trim();

    // Empty or comment → skip
    if (!trimmed || trimmed.startsWith("#")) continue;

    // Continuation line (trailing backslash, not escaped)
    if (/\\\s*$/.test(stripped)) continue;

    // "cmd & disown" — disown is the last token, no trailing &.
    // Must be checked before the trailing-& branch; the line ends with
    // "disown" so /\s&$/ never matches it.
    if (/&\s*disown\s*$/.test(stripped)) {
      out.push({ cmd: raw.trim(), kind: "bg-disown" });
      continue;
    }

    // Background: trailing & (not &&)
    if (/\s&$/.test(stripped)) {
      out.push({ cmd: raw.trim(), kind: "background" });
      continue;
    }

    // tmux new-session -d (with optional -L socket before new-session)
    if (TMUX_NEW_SESSION_RE.test(stripped) && TMUX_DETACHED_RE.test(stripped)) {
      out.push({ cmd: raw.trim(), kind: "tmux-detached" });
      continue;
    }

    // systemd-run (with optional leading wrappers like env, sudo)
    if (/^\s*(?:\S+\s+)*systemd-run\b/i.test(stripped)) {
      out.push({ cmd: raw.trim(), kind: "systemd-run" });
      continue;
    }

    // setsid (with optional leading wrappers)
    if (/^\s*(?:\S+\s+)*setsid\b/i.test(stripped)) {
      out.push({ cmd: raw.trim(), kind: "setsid" });
      continue;
    }

    // daemon (with optional leading wrappers)
    if (/^\s*(?:\S+\s+)*daemon\b/i.test(stripped)) {
      out.push({ cmd: raw.trim(), kind: "daemon" });
      continue;
    }

    // nohup … &  (detect nohup even with trailing &)
    if (/^\s*(?:\S+\s+)*nohup\b/i.test(stripped)) {
      out.push({ cmd: raw.trim(), kind: "nohup" });
      continue;
    }
  }

  return out;
}

/**
 * Classify spawned processes as alive, killable, or expired.
 *
 * @param {{id: string, pid: number, cmd: string, startedAt: string, ttlMs: number, renewedAt?: string}[]} spawned
 * @param {number} [now] - Current timestamp (ms). Defaults to Date.now().
 * @param {{isAlive?: (pid: number) => boolean}} [opts] - Injected process-aliveness probe.
 * @returns {{alive: string[], killed: string[], expired: string[]}}
 */
export function reapSpawns(spawned, now, opts) {
  now = now ?? Date.now();
  const { isAlive } = opts ?? {};

  const aliveFn =
    typeof isAlive === "function"
      ? isAlive
      : isProcessAlive;

  const alive = [];
  const killed = [];
  const expired = [];

  for (const spawn of spawned) {
    const { id, pid, ttlMs, startedAt, renewedAt } = spawn;
    const age = now - new Date(renewedAt ?? startedAt).getTime();

    if (!aliveFn(pid)) {
      expired.push(id);
    } else if (Number.isFinite(ttlMs) && age > ttlMs) {
      killed.push(id);
    } else {
      alive.push(id);
    }
  }

  return { alive, killed, expired };
}