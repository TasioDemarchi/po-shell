import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { main } from "../src/cli.js";
import { cleanupSessionScratch, createSessionScratch, SCRATCH_VERSION } from "../src/scratch.js";

/**
 * Create a temporary scratch session (with optional spawned entries),
 * set the required process.env keys so main() can find it, run fn(session),
 * then clean up env keys, scratch and the home dir.
 */
function withSession(spawned, fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-spawns-home-"));
  return async () => {
    const env = { PO_SHELL_HOME: home, PO_SHELL_TMP_ROOT: path.join(home, "tmp") };
    process.env.PO_SHELL_HOME = home;
    process.env.PO_SHELL_TMP_ROOT = env.PO_SHELL_TMP_ROOT;

    try {
      const session = createSessionScratch(env);
      if (spawned !== undefined) {
        const ledger = JSON.parse(fs.readFileSync(session.ledgerPath, "utf8"));
        ledger.spawned = spawned;
        fs.writeFileSync(session.ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`, {
          encoding: "utf8",
          mode: 0o600,
        });
      }
      process.env.PO_SHELL_TMP = session.scratchDir;
      process.env.PO_SHELL_SCRATCH_ID = session.id;
      try {
        return await fn(session);
      } finally {
        cleanupSessionScratch(session);
        delete process.env.PO_SHELL_HOME;
        delete process.env.PO_SHELL_TMP_ROOT;
        delete process.env.PO_SHELL_TMP;
        delete process.env.PO_SHELL_SCRATCH_ID;
        fs.rmSync(home, { recursive: true, force: true });
      }
    } catch (err) {
      // If creation fails before env is set, still clean up home.
      delete process.env.PO_SHELL_HOME;
      delete process.env.PO_SHELL_TMP_ROOT;
      fs.rmSync(home, { recursive: true, force: true });
      throw err;
    }
  };
}

test("spawns list prints id when there is one entry", async () => {
  const cleanup = withSession([
    { id: "abc123", pid: 42, cmd: "tmux new-session -d", startedAt: new Date().toISOString(), ttlMs: 600_000 },
  ], async (session) => {
    const output = [];
    const originalLog = console.log;
    console.log = (...args) => output.push(args.join(" "));

    try {
      await main(["spawns", "list"], process.cwd());
    } finally {
      console.log = originalLog;
    }

    const joined = output.join("\n");
    assert.ok(joined.includes("abc123"), `expected "abc123" in: ${joined}`);
    assert.ok(joined.includes("42"), `expected "42" in: ${joined}`);
    assert.ok(joined.includes("tmux"), `expected "tmux" in: ${joined}`);
  });
  await cleanup();
});

test("spawns list shows (sin spawns) when session exists but no spawned", async () => {
  const cleanup = withSession(undefined, async () => {
    const output = [];
    const originalLog = console.log;
    console.log = (...args) => output.push(args.join(" "));

    try {
      await main(["spawns", "list"], process.cwd());
    } finally {
      console.log = originalLog;
    }

    const joined = output.join("\n");
    assert.ok(joined.includes("(sin spawns)"), `expected "(sin spawns)" in: ${joined}`);
  });
  await cleanup();
});

test("spawns renew updates renewedAt and persists", async () => {
  const now = Date.now();
  const cleanup = withSession([
    { id: "aaa", pid: 100, cmd: "sleep 999", startedAt: new Date(now - 5000).toISOString(), ttlMs: 600_000, renewedAt: new Date(now - 5000).toISOString() },
  ], async (session) => {
    const ledgerPath = session.ledgerPath;
    const output = [];
    const originalLog = console.log;
    console.log = (...args) => output.push(args.join(" "));

    try {
      await main(["spawns", "renew", "aaa"], process.cwd());
    } finally {
      console.log = originalLog;
    }

    const joined = output.join("\n");
    assert.ok(joined.includes("renewed: aaa"), `expected "renewed: aaa" in: ${joined}`);

    // Check persistence
    const persisted = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
    assert.ok(persisted.spawned);
    assert.equal(persisted.spawned.length, 1);
    assert.equal(persisted.spawned[0].id, "aaa");
    assert.ok(new Date(persisted.spawned[0].renewedAt).getTime() >= now);
  });
  await cleanup();
});

test("spawns clean removes expired/killed and persists", async () => {
  const now = Date.now();
  const cleanup = withSession([
    { id: "fresh", pid: 1, cmd: "tmux -L x new-session -d", startedAt: new Date(now - 1000).toISOString(), ttlMs: 600_000, renewedAt: new Date(now - 1000).toISOString() },
    { id: "old", pid: 999_999, cmd: "sleep 100 &", startedAt: new Date(now - 200_000).toISOString(), ttlMs: 60_000, renewedAt: new Date(now - 200_000).toISOString() },
  ], async (session) => {
    const ledgerPath = session.ledgerPath;
    const output = [];
    const originalLog = console.log;
    console.log = (...args) => output.push(args.join(" "));

    try {
      await main(["spawns", "clean"], process.cwd());
    } finally {
      console.log = originalLog;
    }

    const joined = output.join("\n");
    assert.ok(joined.includes("spawns limpiados"), `expected "spawns limpiados" in: ${joined}`);
    assert.ok(joined.includes("old"), `expected "old" to be cleaned in: ${joined}`);

    // Check persistence: only "fresh" should remain
    const persisted = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
    assert.ok(persisted.spawned);
    assert.equal(persisted.spawned.length, 1);
    assert.equal(persisted.spawned[0].id, "fresh");
  });
  await cleanup();
});

test("spawns list --json returns array of records", async () => {
  const cleanup = withSession(undefined, async () => {
    const output = [];
    const originalLog = console.log;
    console.log = (...args) => output.push(args.join(" "));

    try {
      await main(["spawns", "list", "--json"], process.cwd());
    } finally {
      console.log = originalLog;
    }

    const parsed = JSON.parse(output[0]);
    assert.ok(Array.isArray(parsed));
    assert.ok(parsed.length >= 1);
  });
  await cleanup();
});

test("spawns renew on unknown id fails", async () => {
  const cleanup = withSession([
    { id: "x", pid: 1, cmd: "foo", startedAt: new Date().toISOString(), ttlMs: 60_000 },
  ], async () => {
    const stderr = [];
    const originalErr = console.error;
    const originalExit = process.exit;
    console.error = (...args) => stderr.push(args.join(" "));
    // fail() del CLI llama process.exit(1): con stub el test sobrevive y puede
    // asertar el mensaje en vez de morir con el runner.
    process.exit = (...args) => { throw new Error(`__exit__`); };

    try {
      await main(["spawns", "renew", "notfound"], process.cwd());
    } catch (e) {
      // Expected: fail() printed and called process.exit (stubbed as __exit__)
    } finally {
      console.error = originalErr;
      process.exit = originalExit;
    }

    const joined = stderr.join("\n");
    assert.ok(joined.includes("no encontrado"), `expected "no encontrado" in: ${joined}`);
  });
  await cleanup();
});

test("spawns clean with no spawned prints (sin spawns)", async () => {
  const cleanup = withSession([], async () => {
    const output = [];
    const originalLog = console.log;
    console.log = (...args) => output.push(args.join(" "));

    try {
      await main(["spawns", "clean"], process.cwd());
    } finally {
      console.log = originalLog;
    }

    const joined = output.join("\n");
    assert.ok(joined.includes("(sin spawns)"), `clean with zero spawns has nothing to clean: ${joined}`);
  });
  await cleanup();
});