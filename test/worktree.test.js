import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  branchName,
  cleanWorktrees,
  createWorktree,
  listWorktrees,
  removeWorktree,
  worktreeChanges,
  worktreePath,
  worktreesDir,
} from "../src/worktree.js";
import { createSubagentScratch } from "../src/scratch.js";
import { init } from "../src/kernel.js";
import { main } from "../src/cli.js";

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-wt-repo-"));
  const git = (...args) => {
    const proc = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(proc.status, 0, proc.stderr);
  };
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-qm", "init");
  return dir;
}

function scratch() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-wt-scratch-"));
}

test("branchName and worktreePath keep git and the filesystem happy", () => {
  assert.equal(branchName("run-mwv123"), "po-shell/run-mwv123");
  assert.equal(branchName("a b/c?"), "po-shell/a-b-c");
  assert.equal(branchName(""), "po-shell/child");
  assert.equal(worktreePath("/tmp/x", "run 1"), "/tmp/x/worktree-run-1");
});

test("the child works in its own worktree, not in the parent's", () => {
  const dir = repo();
  const box = scratch();
  const made = createWorktree(dir, { id: "run-1", dir: box });
  assert.equal(made.ok, true, made.error);
  assert.ok(made.path.startsWith(box));
  assert.ok(fs.existsSync(path.join(made.path, "a.txt")));

  fs.writeFileSync(path.join(made.path, "a.txt"), "one\ntwo\n");
  fs.writeFileSync(path.join(made.path, "b.txt"), "new\n");

  const changes = worktreeChanges(made.path);
  assert.equal(changes.ok, true);
  assert.equal(changes.files.length, 2, "tracked change plus untracked file");
  assert.ok(changes.stat.includes("a.txt"));
  assert.ok(changes.patch.includes("+two"));

  // The parent's tree never noticed.
  const parent = spawnSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" });
  assert.equal(parent.stdout.trim(), "");

  const removed = removeWorktree(dir, made.path, { branch: made.branch });
  assert.equal(removed.ok, true, removed.error);
  assert.equal(fs.existsSync(made.path), false);
});

test("creating a worktree without scratch fails instead of guessing a path", () => {
  const result = createWorktree(repo(), { id: "run-2" });
  assert.equal(result.ok, false);
  assert.match(result.error, /scratch/);
});

test("worktree survives scratch.cleanup when stored under project state dir", () => {
  const repoDir = repo();
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-wt-state-"));
  try {
    const scratch = createSubagentScratch({ PO_SHELL_TMP: stateDir });
    const made = createWorktree(repoDir, { id: "run-persist", dir: path.join(stateDir, "worktrees") });
    assert.equal(made.ok, true, made.error);

    // Write a change inside the worktree
    fs.writeFileSync(path.join(made.path, "delta.txt"), "survives cleanup\n");

    // Clean the scratch — worktree dir must remain
    scratch.cleanup();
    assert.ok(fs.existsSync(made.path), "worktree dir must survive scratch cleanup");

    // The change is visible
    const changes = worktreeChanges(made.path);
    assert.equal(changes.ok, true, changes.error);
    assert.ok(changes.files.some((f) => f.includes("delta.txt")), "worktreeChanges shows the modified file");

    removeWorktree(repoDir, made.path, { branch: made.branch });
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test("listWorktrees returns entries with branch, files and dirty", () => {
  const repoDir = repo();
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-wt-home-"));
  const env = { PO_SHELL_HOME: tmpHome };
  try {
    // No worktrees yet
    assert.equal(listWorktrees(repoDir, { env }).length, 0);

    // Create a worktree under the project's worktrees dir
    const wtDir = worktreesDir(repoDir, env);
    const made = createWorktree(repoDir, { id: "run-x", dir: wtDir });
    assert.equal(made.ok, true, made.error);

    const entries = listWorktrees(repoDir, { env });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].name, "worktree-run-x");
    assert.equal(entries[0].branch, "po-shell/run-x");
    assert.equal(entries[0].dirty, false);
    assert.equal(entries[0].files.length, 0);
    assert.ok(entries[0].path.startsWith(wtDir));
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("listWorktrees shows dirty when files change", () => {
  const repoDir = repo();
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-wt-home-"));
  const env = { PO_SHELL_HOME: tmpHome };
  try {
    const wtDir = worktreesDir(repoDir, env);
    const made = createWorktree(repoDir, { id: "run-d", dir: wtDir });
    assert.equal(made.ok, true, made.error);

    const entries = listWorktrees(repoDir, { env });
    assert.equal(entries[0].dirty, false);

    // Write a file inside the worktree
    fs.writeFileSync(path.join(made.path, "new.txt"), "data\n");

    const entries2 = listWorktrees(repoDir, { env });
    assert.equal(entries2[0].dirty, true);
    assert.ok(entries2[0].files.length > 0);

    removeWorktree(repoDir, made.path, { branch: made.branch });
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("cleanWorktrees refuses dirty without force", () => {
  const repoDir = repo();
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-wt-home-"));
  const env = { PO_SHELL_HOME: tmpHome };
  try {
    const wtDir = worktreesDir(repoDir, env);
    const made = createWorktree(repoDir, { id: "run-f", dir: wtDir });
    assert.equal(made.ok, true, made.error);

    fs.writeFileSync(path.join(made.path, "dirty.txt"), "dirty data\n");

    const result = cleanWorktrees(repoDir, { names: ["worktree-run-f"], env });
    assert.equal(result.removed.length, 0);
    assert.equal(result.refused.length, 1);
    assert.equal(result.refused[0].reason, "dirty");

    // Dir still exists
    assert.ok(fs.existsSync(made.path));

    removeWorktree(repoDir, made.path, { branch: made.branch });
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("cleanWorktrees with force removes dir but keeps branch", () => {
  const repoDir = repo();
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-wt-home-"));
  const env = { PO_SHELL_HOME: tmpHome };
  try {
    const wtDir = worktreesDir(repoDir, env);
    const made = createWorktree(repoDir, { id: "run-forc", dir: wtDir });
    assert.equal(made.ok, true, made.error);

    fs.writeFileSync(path.join(made.path, "forced.txt"), "data\n");

    const result = cleanWorktrees(repoDir, { names: ["worktree-run-forc"], force: true, env });
    assert.equal(result.removed.length, 1);
    assert.equal(result.removed[0], "worktree-run-forc");
    assert.equal(fs.existsSync(made.path), false);

    // Branch still exists
    const branchList = spawnSync("git", ["branch", "--list", made.branch], {
      cwd: repoDir,
      encoding: "utf8",
    });
    assert.equal(branchList.status, 0);
    assert.ok(branchList.stdout.trim().includes(made.branch));
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("cleanWorktrees with deleteBranch removes the branch too", () => {
  const repoDir = repo();
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-wt-home-"));
  const env = { PO_SHELL_HOME: tmpHome };
  try {
    const wtDir = worktreesDir(repoDir, env);
    const made = createWorktree(repoDir, { id: "run-db", dir: wtDir });
    assert.equal(made.ok, true, made.error);

    const result = cleanWorktrees(repoDir, { names: ["worktree-run-db"], deleteBranch: true, env });
    assert.equal(result.removed.length, 1);

    // Branch is gone
    const branchList = spawnSync("git", ["branch", "--list", made.branch], {
      cwd: repoDir,
      encoding: "utf8",
    });
    assert.equal(branchList.status, 0);
    assert.equal(branchList.stdout.trim(), "");
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("cleanWorktrees unknown name", () => {
  const repoDir = repo();
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-wt-home-"));
  const env = { PO_SHELL_HOME: tmpHome };
  try {
    const result = cleanWorktrees(repoDir, { names: ["worktree-nobody"], env });
    assert.equal(result.removed.length, 0);
    assert.equal(result.refused.length, 1);
    assert.equal(result.refused[0].name, "worktree-nobody");
    assert.equal(result.refused[0].reason, "unknown");
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("worktrees clean CLI flag parsing", async () => {
  const original = process.env.PO_SHELL_HOME;
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-wt-home-"));
  const repoDir = repo();
  try {
    process.env.PO_SHELL_HOME = tmpHome;

    // Properly initialize the project
    init(repoDir);

    // Create a worktree under the project's worktrees dir
    const wtDir = worktreesDir(repoDir);
    const made = createWorktree(repoDir, { id: "run-cli", dir: wtDir });
    assert.equal(made.ok, true, made.error);
    const worktreePathValue = made.path;
    assert.ok(fs.existsSync(worktreePathValue));

    const logs = [];
    const origLog = console.log;
    console.log = (...args) => logs.push(args);

    try {
      await main(["worktrees", "clean", "--yes", "worktree-run-cli"], repoDir);
    } finally {
      console.log = origLog;
    }

    // Directory must be removed
    assert.equal(fs.existsSync(worktreePathValue), false, "worktree directory should be removed");

    // Report should show it was removed
    assert.ok(logs.some((l) => l.some((s) => s.includes("Removidos: 1"))));
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
    if (original !== undefined) {
      process.env.PO_SHELL_HOME = original;
    } else {
      delete process.env.PO_SHELL_HOME;
    }
  }
});
