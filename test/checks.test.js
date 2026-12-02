import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyChecks, suggestChecks } from "../src/checks.js";
import { checkEnv, loadConfig, runChecks } from "../src/kernel.js";

process.env.PO_SHELL_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-checks-home-"));

function tempProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-checks-"));
}

test("suggests npm scripts", () => {
  const dir = tempProject();
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ scripts: { test: "node --test", lint: "eslint ." } }),
  );
  fs.writeFileSync(path.join(dir, "package-lock.json"), "{}");
  const result = suggestChecks(dir);
  assert.deepEqual(result.commands, ["npm test", "npm run lint"]);
});

test("uses pnpm when the lockfile says so", () => {
  const dir = tempProject();
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts: { test: "vitest" } }));
  fs.writeFileSync(path.join(dir, "pnpm-lock.yaml"), "");
  assert.deepEqual(suggestChecks(dir).commands, ["pnpm test"]);
});

test("suggests Go checks", () => {
  const dir = tempProject();
  fs.writeFileSync(path.join(dir, "go.mod"), "module example.com/x\n");
  assert.deepEqual(suggestChecks(dir).commands, ["go test ./...", "go vet ./..."]);
});

test("applies suggestions without duplicating existing checks", () => {
  const dir = tempProject();
  fs.writeFileSync(path.join(dir, "Cargo.toml"), "[package]\nname='x'\n");
  const checks = applyChecks(dir, ["cargo test"]);
  assert.deepEqual(checks, ["cargo test"]);
  assert.deepEqual(loadConfig(dir).checks, ["cargo test"]);
});

test("checkEnv drops the session scratch and keeps configuration", () => {
  const env = checkEnv({
    PATH: "/bin",
    HOME: "/home/po",
    PO_SHELL_HOME: "/home/po/.po-shell",
    PO_SHELL_TMP_ROOT: "/tmp/po-shell",
    PO_SHELL_SCRATCH_ID: "session-1",
    PO_SHELL_SHELL: "1",
    PO_SHELL_TMP: "/tmp/po-shell/session-1",
    TMPDIR: "/tmp/po-shell/session-1",
  });
  assert.equal(env.PO_SHELL_SCRATCH_ID, undefined);
  assert.equal(env.PO_SHELL_SHELL, undefined);
  assert.equal(env.PO_SHELL_TMP, undefined);
  assert.equal(env.TMPDIR, undefined);
  // Configuration and the rest of the environment survive untouched.
  assert.equal(env.PO_SHELL_HOME, "/home/po/.po-shell");
  assert.equal(env.PO_SHELL_TMP_ROOT, "/tmp/po-shell");
  assert.equal(env.PATH, "/bin");
  assert.equal(env.HOME, "/home/po");
});

test("checkEnv keeps a TMPDIR the human set outside the scratch", () => {
  const env = checkEnv({ PO_SHELL_TMP: "/tmp/po-shell/session-1", TMPDIR: "/var/tmp/mine" });
  assert.equal(env.PO_SHELL_TMP, undefined);
  assert.equal(env.TMPDIR, "/var/tmp/mine");
  // A sibling directory is not inside the scratch either.
  assert.equal(checkEnv({ PO_SHELL_TMP: "/tmp/po-shell/a", TMPDIR: "/tmp/po-shell/ab" }).TMPDIR, "/tmp/po-shell/ab");
});

test("checkEnv drops a TMPDIR under the scratch root even without PO_SHELL_TMP", () => {
  // The process that owns the session may not carry PO_SHELL_TMP: the scratch is
  // still identifiable by its root under the home, and TMPDIR must not leak.
  const env = checkEnv({
    PO_SHELL_HOME: "/home/po/.po-shell",
    TMPDIR: "/home/po/.po-shell/tmp/po-shell-abc123",
    PATH: "/bin",
  });
  assert.equal(env.TMPDIR, undefined);
  assert.equal(env.PO_SHELL_HOME, "/home/po/.po-shell");
  // An unrelated TMPDIR survives, also when the root is configured elsewhere.
  assert.equal(
    checkEnv({ PO_SHELL_HOME: "/home/po/.po-shell", TMPDIR: "/var/tmp/mine" }).TMPDIR,
    "/var/tmp/mine",
  );
  assert.equal(
    checkEnv({ PO_SHELL_TMP_ROOT: "/scratch", TMPDIR: "/scratch/po-shell-a" }).TMPDIR,
    undefined,
  );
});

test("a check does not see the session scratch", () => {
  const dir = tempProject();
  const saved = {};
  for (const key of ["PO_SHELL_SCRATCH_ID", "PO_SHELL_SHELL", "PO_SHELL_TMP", "TMPDIR"]) {
    saved[key] = process.env[key];
  }
  const scratch = path.join(os.tmpdir(), "po-shell-scratch-fake");
  process.env.PO_SHELL_SCRATCH_ID = "session-1";
  process.env.PO_SHELL_SHELL = "1";
  process.env.PO_SHELL_TMP = scratch;
  process.env.TMPDIR = scratch;
  try {
    const probe = "const e=process.env;console.log(JSON.stringify({id:e.PO_SHELL_SCRATCH_ID,shell:e.PO_SHELL_SHELL,tmp:e.PO_SHELL_TMP,tmpdir:e.TMPDIR}))";
    const run = runChecks(dir, [`node -e '${probe}'`]);
    const seen = JSON.parse(run.results[0].output.trim());
    assert.equal(run.ok, true);
    assert.equal(seen.id, undefined);
    assert.equal(seen.shell, undefined);
    assert.equal(seen.tmp, undefined);
    assert.notEqual(seen.tmpdir, scratch);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
