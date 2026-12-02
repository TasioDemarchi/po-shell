import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildMission,
  buildSubagentArgs,
  capReport,
  childConventions,
  delegationMeta,
  partialReport,
  readContextFiles,
  runPiJson,
  usageTotal,
} from "../src/delegate.js";
import { init, saveAgentArtifact } from "../src/kernel.js";

process.env.PO_SHELL_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "po-shell-delegate-home-"));

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function fakePi(dir, body) {
  const file = path.join(dir, "fake-pi");
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
  fs.chmodSync(file, 0o755);
  return file;
}

function envFor(file) {
  return { ...process.env, PO_SHELL_PI_BIN: file };
}

test("buildSubagentArgs isolates the child from global context", () => {
  const args = buildSubagentArgs({
    guardPath: "/p/guard.ts",
    promptPath: "/p/subagent.md",
    tools: ["read", "grep"],
    model: "nan/glm5.3-flash",
    mission: "map the repo",
  });
  assert.ok(args.includes("--no-context-files"));
  assert.ok(args.includes("--no-extensions"));
  assert.ok(args.includes("--no-skills"));
  assert.ok(args.includes("--no-mcp"));
  assert.ok(args.includes("--extension"));
  assert.ok(args.includes("--append-system-prompt"));
  assert.equal(args.at(-1), "map the repo");
  assert.ok(args.includes("nan/glm5.3-flash"));
});

test("runPiJson captures final text, usage and turns", async () => {
  const dir = tempDir("po-shell-delegate-");
  const fake = fakePi(
    dir,
    [
      `printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"hola"}],"usage":{"input":10,"output":2,"totalTokens":12}}}'`,
      `printf '%s\\n' '{"type":"turn_end"}'`,
      `printf '%s\\n' '{"type":"agent_settled","aborted":false}'`,
      "exit 0",
    ].join("\n"),
  );

  const result = await runPiJson(dir, [], { env: envFor(fake), timeoutMs: 5000 });
  assert.equal(result.status, "ok");
  assert.equal(result.text, "hola");
  assert.equal(result.turns, 1);
  assert.equal(usageTotal(result.usage), 12);
});

test("runPiJson accumulates usage across assistant messages", async () => {
  const dir = tempDir("po-shell-delegate-");
  const fake = fakePi(
    dir,
    [
      `printf '%s\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"uno"}],"usage":{"input":10,"output":2,"cacheRead":3,"cacheWrite":1,"totalTokens":16}}}'`,
      `printf '%s\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"dos"}],"usage":{"input":20,"output":4,"cacheRead":5,"cacheWrite":0,"totalTokens":29}}}'`,
      "exit 0",
    ].join("\n"),
  );

  const result = await runPiJson(dir, [], { env: envFor(fake), timeoutMs: 5000 });
  assert.equal(result.totalUsage.input, 30);
  assert.equal(result.totalUsage.output, 6);
  assert.equal(result.totalUsage.cacheRead, 8);
  assert.equal(usageTotal(result.totalUsage), 45);
});

test("runPiJson passes an explicit child TMPDIR", async () => {
  const dir = tempDir("po-shell-delegate-");
  const out = path.join(dir, "tmpdir.txt");
  const fake = fakePi(
    dir,
    `printf '%s' "$TMPDIR" > "${out}"`,
  );
  await runPiJson(dir, [], {
    env: { ...envFor(fake), PO_SHELL_TEST_OUT: out },
    tmpDir: path.join(dir, "child-tmp"),
    timeoutMs: 5000,
  });
  assert.equal(fs.readFileSync(out, "utf8"), path.join(dir, "child-tmp"));
});

test("runPiJson keeps partial text when the stream ends without message_end", async () => {
  const dir = tempDir("po-shell-delegate-");
  const fake = fakePi(
    dir,
    [
      `printf '%s\\n' '{"type":"message_start"}'`,
      `printf '%s\\n' '{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"hola "}}'`,
      `printf '%s\\n' '{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"mundo"}}'`,
      "exit 0",
    ].join("\n"),
  );

  const result = await runPiJson(dir, [], { env: envFor(fake), timeoutMs: 5000 });
  assert.equal(result.status, "ok");
  assert.equal(result.text, "hola mundo");
});

test("max_tokens bounds output, not the cached prefix", async () => {
  const dir = tempDir("po-shell-delegate-");
  // 140k de input/caché con 100 de output: antes esto mataba al hijo en el turno uno.
  const fake = fakePi(
    dir,
    [
      `printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"ok"}],"usage":{"input":50000,"cacheRead":90000,"output":100,"totalTokens":140100}}}'`,
      "exit 0",
    ].join("\n"),
  );

  const result = await runPiJson(dir, [], { env: envFor(fake), maxTokens: 2000, timeoutMs: 5000 });
  assert.equal(result.status, "ok");
  assert.equal(result.budgetExceeded, false);
  assert.equal(result.outputTokens, 100);
});

test("max_tokens stops when accumulated output passes the budget", async () => {
  const dir = tempDir("po-shell-delegate-");
  const fake = fakePi(
    dir,
    [
      `printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"uno"}],"usage":{"input":10,"output":1500,"totalTokens":1510}}}'`,
      `printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"dos"}],"usage":{"input":10,"output":900,"totalTokens":910}}}'`,
      "sleep 1",
      "exit 0",
    ].join("\n"),
  );

  const result = await runPiJson(dir, [], { env: envFor(fake), maxTokens: 2000, timeoutMs: 5000 });
  assert.equal(result.status, "budget_exceeded");
  assert.equal(result.budgetExceeded, true);
  assert.ok(result.outputTokens > 2000);
});

test("runPiJson has no turn cap — 45 turns succeed", async () => {
  const dir = tempDir("po-shell-delegate-");
  const turns = Array.from({ length: 45 }, () => `printf '%s\\n' '{"type":"turn_end"}'`);
  const fake = fakePi(
    dir,
    [...turns, `printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"done"}],"usage":{"input":10,"output":2,"totalTokens":12}}}'`, "exit 0"].join("\n"),
  );

  const result = await runPiJson(dir, [], { env: envFor(fake), timeoutMs: 30000 });
  assert.equal(result.status, "ok");
  assert.equal(result.text, "done");
  assert.ok(result.turns >= 45);
});

test("delegationMeta carries every field and never reads a later binding", () => {
  const meta = delegationMeta({
    role: "worker",
    task: "x".repeat(5000),
    model: "nan/glm5.3-flash",
    tools: ["read", "write"],
    surfaces: ["src/"],
    status: "ok",
    exitCode: 0,
    ms: 1234,
    usage: { output: 10 },
    totalUsage: { output: 10 },
    totalTokens: 10,
    credits: 1.5,
    turns: 2,
    maxTokens: 30000,
    timeoutSeconds: 300,
  });
  assert.equal(meta.task.length, 4000);
  assert.deepEqual(meta.surfaces, ["src/"]);
  assert.equal(meta.credits, 1.5);
  assert.equal(meta.status, "ok");

  const empty = delegationMeta();
  assert.deepEqual(empty.tools, []);
  assert.equal(empty.credits, null);
  assert.equal(empty.task, "");
});


test("runPiJson kills a silent child and reports stalled", async () => {
  // The child prints one event line then sleeps far longer than stallMs.
  // The silence watchdog should fire, killing the child with status "stalled".
  const dir = tempDir("po-shell-silence-");
  const fake = fakePi(
    dir,
    [
      `printf '%s\\n' '{"type":"turn_end"}'`,
      "sleep 30",
      "exit 0",
    ].join("\n"),
  );

  const result = await runPiJson(dir, [], {
    env: envFor(fake),
    stallMs: 120,
    timeoutMs: 30000,
  });
  assert.equal(result.status, "stalled");
  assert.equal(result.timedOut, false);
  assert.ok(result.notes[0].includes("no events"), `notes[0] should mention silence: ${result.notes[0]}`);
});

test("runPiJson tool stall ceiling does not kill a long-running tool in time", async () => {
  // The child starts a tool (tool_execution_start), stays silent longer than
  // stallMs but shorter than toolStallMs, then completes and exits 0.
  // The tool budget (toolStallMs) should govern, so the run finishes ok.
  const dir = tempDir("po-shell-tool-stall-");
  const fake = fakePi(
    dir,
    [
      `printf '%s\\n' '{"type":"tool_execution_start","toolName":"grep"}'`,
      "sleep 0.3",
      `printf '%s\\n' '{"type":"tool_execution_end"}'`,
      `printf '%s\\n' '{"type":"turn_end"}'`,
      `printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"done"}],"usage":{"input":10,"output":2,"totalTokens":12}}}'`,
      "exit 0",
    ].join("\n"),
  );

  const result = await runPiJson(dir, [], {
    env: envFor(fake),
    stallMs: 120,
    toolStallMs: 600,
    timeoutMs: 10000,
  });
  assert.equal(result.status, "ok");
  assert.equal(result.text, "done");
});

test("saveAgentArtifact writes meta, result and events", () => {
  const dir = tempDir("po-shell-agent-");
  init(dir);
  const artifact = saveAgentArtifact(dir, {
    id: "run-test",
    output: "resultado del subagente",
    events: [{ type: "message_end" }],
    meta: { role: "explorer", status: "ok" },
  });

  assert.ok(fs.existsSync(artifact.metaPath));
  assert.ok(fs.existsSync(artifact.resultPath));
  assert.ok(fs.existsSync(artifact.eventsPath));
  assert.match(fs.readFileSync(artifact.resultPath, "utf8"), /resultado del subagente/);
  assert.equal(JSON.parse(fs.readFileSync(artifact.metaPath, "utf8")).role, "explorer");
});

test("the child receives a common protocol plus its role contract", () => {
  const base = buildSubagentArgs({ guardPath: "guard", promptPath: "base.md", tools: ["read"], mission: "m" });
  const prompts = base.flatMap((arg, index) => (arg === "--append-system-prompt" ? [base[index + 1]] : []));
  assert.deepEqual(prompts, ["base.md"]);

  const withRole = buildSubagentArgs({
    guardPath: "guard",
    promptPath: "base.md",
    rolePath: "prompts/subagents/explore.md",
    tools: ["read"],
    mission: "m",
  });
  const rolePrompts = withRole.flatMap((arg, index) => (arg === "--append-system-prompt" ? [withRole[index + 1]] : []));
  assert.deepEqual(rolePrompts, ["base.md", "prompts/subagents/explore.md"]);
});

test("a report that fits is delivered unchanged", () => {
  const capped = capReport("short report", { maxBytes: 1024 });
  assert.equal(capped.text, "short report");
  assert.equal(capped.truncated, false);
  assert.equal(capped.deliveredBytes, capped.bytes);
});

test("a long report keeps head and tail and points at the artifact", () => {
  const head = "HEAD-LINE\n".repeat(800);
  const tail = "TAIL-CONCLUSION\n";
  const capped = capReport(`${head}${tail}`, { maxBytes: 4096, artifactPath: "/state/agents/run-1/result.md" });
  assert.equal(capped.truncated, true);
  assert.ok(capped.deliveredBytes <= 4096 + 400);
  assert.match(capped.text, /^HEAD-LINE/);
  assert.match(capped.text, /\[po-shell\] report truncated: \d+ of \d+ bytes delivered\./);
  assert.match(capped.text, /\/state\/agents\/run-1\/result\.md/);
  assert.match(capped.text, /TAIL-CONCLUSION/);
  assert.ok(!capped.text.includes("\uFFFD"));
});

test("a JSON report is never cut", () => {
  const json = JSON.stringify({ findings: Array.from({ length: 2000 }, (_, index) => ({ index, text: "x" })) });
  assert.ok(json.length > 4096);
  const capped = capReport(json, { maxBytes: 4096 });
  assert.equal(capped.truncated, false);
  assert.equal(capped.text, json);
});

test("buildMission writes the contract in sections, not a paragraph", () => {
  const mission = buildMission({
    role: "worker",
    task: "Give rows a frame",
    contextFiles: ["AGENTS.md"],
    buildTest: "npm test",
    surfaces: ["src/a.js"],
    done: ["frame closes", "tests pass"],
    outOfScope: "colors",
  });
  assert.equal(
    mission,
    [
      "MISSION (role: worker):",
      "Give rows a frame",
      "",
      "CONTEXT (read before touching anything)",
      "- Instructions: AGENTS.md",
      "- Build/test: npm test",
      "",
      "EDIT SURFACES (the only paths you may write):",
      "- src/a.js",
      "",
      "DONE WHEN",
      "- frame closes",
      "- tests pass",
      "",
      "OUT OF SCOPE",
      "colors",
    ].join("\n"),
  );
});

test("buildMission omits the sections a mission does not carry", () => {
  const mission = buildMission({ role: "explorer", task: "map src/" });
  assert.equal(mission, "MISSION (role: explorer):\nmap src/");
  const withDone = buildMission({ role: "worker", task: "x", done: ["  ", "y"] });
  assert.ok(withDone.includes("DONE WHEN\n- y"));
  assert.ok(!withDone.includes("CONTEXT"));
});

test("partialReport says what the child did, not only what it was saying", () => {
  const report = partialReport({
    status: "stalled",
    turns: 7,
    text: "The guard misparses any > in a bash command",
    notes: ["Read minimal-ui.js", "Wrote formatFrame", "Started tests"],
    diffStat: " src/minimal-ui.js | 152 +++++",
    artifactPath: "/tmp/run/result.md",
  });
  assert.ok(report.startsWith("status: stalled (7 turns)"));
  assert.ok(report.includes("last message:\nThe guard misparses"));
  assert.ok(report.includes("progress:\n- Read minimal-ui.js"));
  assert.ok(report.includes("changed so far (uncommitted):\nsrc/minimal-ui.js"));
  assert.ok(report.includes("pending: the mission's DONE WHEN was not confirmed"));
  assert.ok(report.includes("full transcript: /tmp/run/result.md"));

  const bare = partialReport({ status: "timeout" });
  assert.equal(bare.split("\n")[0], "status: timeout");
  assert.ok(!bare.includes("progress:"));
});

test("partialReport with worktree prints path, branch and discard", () => {
  // Worktree exists but diffStat is empty → clean worktree, not "not attributable"
  const withWtClean = partialReport({
    status: "stalled",
    turns: 5,
    worktree: { path: "/tmp/wt", branch: "po-shell/run-x" },
  });
  assert.ok(withWtClean.includes("worktree: /tmp/wt (branch po-shell/run-x)"));
  assert.ok(withWtClean.includes("discard: git worktree remove --force /tmp/wt && git branch -D po-shell/run-x"));
  assert.ok(withWtClean.includes("changed so far (uncommitted): none — the child's worktree is clean."));
  assert.ok(!withWtClean.includes("not attributable"));

  // Worktree exists with diffStat → diff is shown
  const withWtDiff = partialReport({
    status: "stalled",
    turns: 5,
    worktree: { path: "/tmp/wt", branch: "po-shell/run-x" },
    diffStat: " a.txt | 1 +",
  });
  assert.ok(withWtDiff.includes("changed so far (uncommitted):"));
  assert.ok(withWtDiff.includes("a.txt | 1 +"));
  assert.ok(!withWtDiff.includes("not attributable"));

  // No worktree → "not attributable"
  const withoutWt = partialReport({ status: "stalled", turns: 5 });
  assert.ok(withoutWt.includes("not attributable"));
  assert.ok(!withoutWt.includes("worktree:"));
  assert.ok(!withoutWt.includes("discard:"));
});

test("partialReport without worktree shows tree evidence and parent-tree label", () => {
  // No worktree, but tree snapshot exists — must NOT say "not attributable".
  const treeStr = " M src/delegate.js\n?? src/new.js\n\n src/delegate.js | 12 +\n src/new.js    | 45 ++++";
  const report = partialReport({
    status: "stalled",
    turns: 5,
    text: "Now the tests:",
    notes: ["Read delegate.js", "Now the tests:"],
    tree: treeStr,
  });
  assert.ok(report.includes(treeStr));
  assert.ok(report.includes("changed so far (parent's tree, already dirty before the child started"));
  assert.ok(report.includes("Read those files instead of trusting the line count"));
  assert.ok(!report.includes("not attributable"));
});

test("partialReport progress skips lead-ins but keeps real sentences", () => {
  const report = partialReport({
    status: "stalled",
    turns: 5,
    text: "The guard misparses any > in a bash command",
    notes: ["Something old", "Now the tests:", "Fixed the filter"],
  });
  // Real sentence appears; lead-in (short, ending with ':') is skipped.
  assert.ok(report.includes("Fixed the filter"));
  assert.ok(report.includes("Something old"));
  assert.ok(!report.includes("Now the tests:"));
  // The progress header still appears (only one note was a lead-in).
  assert.ok(report.includes("progress:"));
});

test("partialReport does not attribute the parent's diff to the child", () => {
  // Sin worktree aislado no hay diff del hijo: decirlo, no mostrar el del padre.
  const without = partialReport({ status: "stalled", turns: 1, diffStat: "" });
  assert.ok(without.includes("changed so far (uncommitted): not attributable"));
  assert.ok(without.includes("no diff is its own"));
  assert.ok(without.includes("The parent must check its own tree."));
  assert.ok(!without.includes(" src/minimal-ui.js"));
  assert.ok(without.includes("pending: the mission's DONE WHEN was not confirmed"));

  const withDiff = partialReport({ status: "stalled", diffStat: " src/a.js | 1 +" });
  assert.ok(withDiff.includes("changed so far (uncommitted):\nsrc/a.js | 1 +"));
  assert.ok(!withDiff.includes("not attributable"));
});

test("runPiJson reports stalled when tools start but no turn_end fires", async () => {
  // The child emits a tool_execution_start then dies without a single turn_end.
  // This is the "colgado" pattern from the 78-run study: pure message_update
  // stream killed before the provider can close a turn. Status is 'stalled' —
  // distinct from other terminal statuses so the post-mortem doesn't
  // count it as a budget miss.
  const dir = tempDir("po-shell-stalled-");
  const fake = fakePi(
    dir,
    [
      `printf '%s\n' '{"type":"tool_execution_start","toolName":"read"}'`,
      `printf '%s\n' '{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"thinking..."}}'`,
      "exit 0",
    ].join("\n"),
  );

  const result = await runPiJson(dir, [], { env: envFor(fake), timeoutMs: 5000 });
  assert.equal(result.status, "stalled");
  assert.equal(result.turns, 0);
});

test("runPiJson keeps the assistant notes that became a partial report", async () => {
  const dir = tempDir("po-shell-notes-");
  const fake = fakePi(
    dir,
    [
      `printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"first note"}]}}'`,
      `printf '%s\\n' '{"type":"turn_end"}'`,
      `printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"second note"}]}}'`,
      `printf '%s\\n' '{"type":"turn_end"}'`,
      "exit 0",
    ].join("\n"),
  );
  const result = await runPiJson(dir, [], {
    env: { ...process.env, PO_SHELL_PI_BIN: fake },
    timeoutMs: 5000,
  });
  assert.equal(result.status, "ok");
  assert.deepEqual(result.notes, ["first note", "second note"]);
});

test("buildMission writes the project's conventions between CONTEXT and the surfaces", () => {
  const mission = buildMission({
    role: "explorer",
    task: "map src/",
    contextFiles: ["docs/features/a.md"],
    conventions: "- Commands: npm test\n- Files are ESM\n",
    surfaces: ["src/a.js"],
  });
  assert.ok(mission.includes("PROJECT CONVENTIONS (AGENTS.md)"));
  assert.ok(mission.includes("- Commands: npm test\n- Files are ESM"));
  // The contents arrive trimmed, not wrapped in stray whitespace.
  assert.ok(mission.includes("ESM\n\nEDIT SURFACES"));
  const context = mission.indexOf("CONTEXT (read before touching anything)");
  const conventions = mission.indexOf("PROJECT CONVENTIONS (AGENTS.md)");
  const surfaces = mission.indexOf("EDIT SURFACES (the only paths you may write):");
  assert.ok(context >= 0 && context < conventions, "the conventions follow CONTEXT");
  assert.ok(conventions < surfaces, "the conventions come before EDIT SURFACES");
  assert.ok(!mission.includes("truncated"));
});

test("buildMission without conventions is the mission it always was", () => {
  const withoutParam = buildMission({ role: "worker", task: "x", contextFiles: ["AGENTS.md"], surfaces: ["src/a.js"], done: ["y"] });
  const withEmpty = buildMission({
    role: "worker",
    task: "x",
    contextFiles: ["AGENTS.md"],
    conventions: "   \n  ",
    surfaces: ["src/a.js"],
    done: ["y"],
  });
  assert.equal(withEmpty, withoutParam);
  assert.ok(!withoutParam.includes("PROJECT CONVENTIONS"));
  assert.ok(!buildMission({ role: "explorer", task: "map src/" }).includes("PROJECT CONVENTIONS"));
});

test("the conventions are capped at 16000 bytes and say what was left out", () => {
  // Mix bytes so the cut lands in the middle of a character on purpose.
  const conventions = `x${"\u00f1".repeat(9000)}`;
  const total = Buffer.byteLength(conventions, "utf8");
  assert.ok(total > 16000);

  const mission = buildMission({ role: "explorer", task: "map src/", conventions });
  const header = "PROJECT CONVENTIONS (AGENTS.md)\n";
  const start = mission.indexOf(header);
  assert.ok(start >= 0);
  const rest = mission.slice(start + header.length);
  const note = rest.indexOf("\n\n[po-shell] conventions truncated: ");
  assert.ok(note > 0, "the cut is announced");
  const body = rest.slice(0, note);
  const bodyBytes = Buffer.byteLength(body, "utf8");

  assert.ok(bodyBytes <= 16000, `body is ${bodyBytes} bytes, over the cap`);
  assert.ok(!body.includes("\uFFFD"), "no broken character at the cut");
  assert.ok(body.startsWith("x\u00f1"), "the head survives intact");

  const announced = rest.slice(note).match(/\[po-shell\] conventions truncated: (\d+) bytes left out of (\d+)\./);
  assert.ok(announced, "the note counts the bytes");
  assert.equal(Number(announced[2]), total);
  assert.equal(Number(announced[1]), total - bodyBytes);
  // The whole section still fits the cap with room for its own header and note.
  assert.ok(Buffer.byteLength(mission, "utf8") < 16_000 + 1_000);
});

test("the conventions fit under the cap are copied whole", () => {
  const conventions = "- Reglas del proyecto\n- 16000 bytes es el techo\n";
  const mission = buildMission({ role: "worker", task: "x", conventions });
  assert.ok(mission.includes(conventions.trim()));
  assert.ok(!mission.includes("truncated"));
});

test("the delegate tool hands the project's AGENTS.md to the mission as conventions", () => {
  const source = fs.readFileSync(new URL("../extensions/po-shell.ts", import.meta.url), "utf8");
  const start = source.indexOf('name: "po_shell_delegate"');
  const next = source.indexOf("pi.registerTool", start);
  const body = source.slice(start, next === -1 ? source.length : next);

  // Read from the repo root, and a read error is empty conventions, not a failure.
  assert.match(body, /fs\.readFileSync\(path\.join\(ctx\.cwd, "AGENTS\.md"\), "utf8"\)/);
  assert.match(body, /const agentsMd = \(\(\) => \{\s*try \{[\s\S]*?\} catch \{\s*return "";\s*\}\s*\}\)\(\);/);
  // Passed to buildMission for every role via childConventions: no branch on params.role guards it.
  assert.match(body, /buildMission\(\{[\s\S]*?conventions: childConventions\(agentsMd\),/);
  assert.equal((body.match(/childConventions\(agentsMd\)/g) ?? []).length, 1);

  // And that content is what the child sees in its mission.
  const agentsMd = "- Run npm test before every claim\n";
  const mission = buildMission({ role: "worker", task: "x", conventions: agentsMd });
  assert.ok(mission.includes("PROJECT CONVENTIONS (AGENTS.md)"));
  assert.ok(mission.includes("- Run npm test before every claim"));
});

test("the delegate tool declares every mission parameter its execute reads", () => {
  const source = fs.readFileSync(new URL("../extensions/po-shell.ts", import.meta.url), "utf8");
  const start = source.indexOf('name: "po_shell_delegate"');
  assert.ok(start > 0, "po_shell_delegate is registered");

  const next = source.indexOf("pi.registerTool", start);
  const body = source.slice(start, next === -1 ? source.length : next);
  const declared = new Set(
    [...body.matchAll(/^\s+([a-z_]+): Type\./gm)].map((match) => match[1]),
  );
  const read = new Set([...body.matchAll(/params\.([a-z_]+)/g)].map((match) => match[1]));

  // `isolation` is read only to refuse it: the worktree is the human's decision
  // and the CLI is the only path, so it is not an input the model may pass.
  const inputs = [...read].filter((key) => key !== "isolation");
  assert.ok(inputs.length > 0, "execute reads parameters");
  for (const key of inputs) {
    assert.ok(declared.has(key), `execute reads params.${key} but the schema does not declare it`);
  }
  for (const key of ["done", "build_test", "context_files", "out_of_scope", "read_outside"]) {
    assert.ok(read.has(key), `the mission contract reads ${key}`);
    assert.ok(declared.has(key), `the mission contract declares ${key}`);
  }
});

/* ------------------------ childConventions ------------------------ */

test("childConventions extracts Commands, Map and drops Buscar en este repo", () => {
  const fixture = `# Header

Some preamble

## Commands
npm test        # kernel, indexer, backup, scratch, UI and launcher tests
npm run check   # syntax for src/, scripts/ and the extension

## Map
bin/po-shell.js            CLI entry point
src/kernel.js          tasks, phases, memory, checks, policy

## Buscar en este repo
- Cortá a la segunda. Si dos intentos no cierran una pregunta, reportá lo que tenés.
- Los documentos del proyecto son del orquestador.

## Change rules
- Do not rewrite Pi
`;
  const extracted = childConventions(fixture);
  assert.ok(extracted.includes("npm test"), "includes Commands body");
  assert.ok(extracted.includes("bin/po-shell.js"), "includes Map body");
  assert.ok(!extracted.includes("Cortá a la segunda"), "drops Buscar en este repo");
  assert.ok(!extracted.includes("los documentos del proyecto son del orquestador"), "drops Buscar en este repo phrases");
  assert.ok(extracted.includes("## Commands"), "includes heading Commands");
  assert.ok(extracted.includes("## Map"), "includes heading Map");
  assert.ok(!extracted.includes("## Buscar"), "drops Buscar en este repo heading");
});

test("childConventions returns '' when none of the three headings exist", () => {
  const fixture = `# Header

## Other section
some content

## Another
more content
`;
  assert.equal(childConventions(fixture), "");
});

test("childConventions ignores non-string input", () => {
  assert.equal(childConventions(null), "");
  assert.equal(childConventions(undefined), "");
  assert.equal(childConventions(123), "");
});

test("childConventions respects maxBytes cap via sliceUtf8", () => {
  const fixture = `## Commands
npm test
## Map
bin/po-shell.js
`;
  const extracted = childConventions(fixture, 20);
  const bytes = Buffer.byteLength(extracted, "utf8");
  assert.ok(bytes <= 20, `extracted is ${bytes} bytes, under cap of 20`);
  assert.ok(!extracted.includes("\uFFFD"), "no broken character at the cut");
});

test("buildMission with childConventions does not carry offending phrases", () => {
  const fixture = `# Header

## Commands
npm test        # kernel, indexer, backup, scratch, UI and launcher tests
npm run check   # syntax for src/, scripts/ and the extension

## Map
bin/po-shell.js            CLI entry point
src/kernel.js          tasks, phases, memory, checks, policy

## Buscar en este repo
- Cortá a la segunda. Si dos intentos no cierran una pregunta, reportá lo que tenés.
- Los documentos del proyecto son del orquestador.

## Change rules
- Do not rewrite Pi
`;
  const mission = buildMission({
    role: "worker",
    task: "fix the frame",
    conventions: childConventions(fixture),
    buildTest: "npm test",
    surfaces: ["src/a.js"],
  });
  assert.ok(mission.includes("npm test"), "mission includes npm test");
  assert.ok(mission.includes("bin/po-shell.js"), "mission includes map line");
  assert.ok(!mission.includes("Cortá a la segunda"), "mission does not include offending phrase 1");
  assert.ok(!mission.includes("los documentos del proyecto son del orquestador"), "mission does not include offending phrase 2");
});

test("buildMission with empty conventions does not print a PROJECT CONVENTIONS block", () => {
  const mission = buildMission({
    role: "worker",
    task: "x",
    conventions: childConventions("## No match\nsome content\n"),
    surfaces: ["src/a.js"],
  });
  assert.ok(!mission.includes("PROJECT CONVENTIONS"), "no conventions block when extracted is empty");
});

/* ------------------------ readContextFiles ------------------------ */

test("readContextFiles reads real files and skips missing ones", () => {
  const dir = tempDir("po-shell-readctx-");
  fs.writeFileSync(path.join(dir, "a.txt"), "hello");
  fs.writeFileSync(path.join(dir, "b.txt"), "world");

  const result = readContextFiles(dir, ["a.txt", "b.txt", "missing.txt"], { maxFileBytes: 8192, maxTotalBytes: 24_576 });
  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0].path, "missing.txt");
  assert.equal(result.skipped[0].reason, "missing");
  assert.equal(result.blocks.length, 2);
  assert.equal(result.blocks[0].path, "a.txt");
  assert.equal(result.blocks[0].content, "hello");
  assert.equal(result.blocks[0].bytes, 5);
  assert.equal(result.blocks[0].kept, 5);
  assert.equal(result.blocks[0].truncated, false);
});

test("readContextFiles gives reason 'unreadable' for directories and keeps 'missing' for ENOENT", () => {
  const dir = tempDir("po-shell-readctx-dir-");
  const sub = path.join(dir, "subdir");
  fs.mkdirSync(sub);

  const result = readContextFiles(dir, ["subdir", "nope.txt"], { maxFileBytes: 8192, maxTotalBytes: 24_576 });
  assert.equal(result.skipped.length, 2);
  assert.equal(result.skipped.find((s) => s.path === "subdir")?.reason, "unreadable");
  assert.equal(result.skipped.find((s) => s.path === "nope.txt")?.reason, "missing");
  assert.equal(result.blocks.length, 0);
});

test("readContextFiles truncates to maxFileBytes without splitting a multibyte char", () => {
  const dir = tempDir("po-shell-readctx-");
  // ñ is 2 bytes; build a string whose byte length is 10
  const content = "ab" + "\u00f1".repeat(3); // 2 + 6 = 8 bytes
  fs.writeFileSync(path.join(dir, "file.txt"), content);

  // 4 bytes max: should cut cleanly, no U+FFFD
  const result = readContextFiles(dir, ["file.txt"], { maxFileBytes: 4 });
  assert.equal(result.blocks.length, 1);
  const block = result.blocks[0];
  assert.equal(block.bytes, 8);
  assert.equal(block.kept, 4);
  assert.equal(block.truncated, true);
  assert.ok(!block.content.includes("\uFFFD"));
});

test("readContextFiles respects maxTotalBytes and truncates when room is left", () => {
  const dir = tempDir("po-shell-readctx-");
  fs.writeFileSync(path.join(dir, "a.txt"), "aaa"); // 3 bytes
  fs.writeFileSync(path.join(dir, "b.txt"), "bbbbbb"); // 6 bytes

  const result = readContextFiles(dir, ["a.txt", "b.txt"], { maxFileBytes: 1024, maxTotalBytes: 5 });
  assert.equal(result.blocks.length, 2);
  assert.equal(result.blocks[0].path, "a.txt");
  assert.equal(result.blocks[0].kept, 3);
  assert.equal(result.blocks[1].path, "b.txt");
  assert.equal(result.blocks[1].kept, 2);
  assert.equal(result.blocks[1].truncated, true);
  assert.equal(result.totalBytes, 5);
  assert.equal(result.skipped.length, 0);
});

test("readContextFiles truncates at multibyte boundary without U+FFFD", () => {
  const dir = tempDir("po-shell-readctx-");
  // "ab" + "ñ".repeat(3) = 2 + 6 = 8 bytes
  const content = "ab" + "\u00f1".repeat(3);
  assert.equal(Buffer.byteLength(content, "utf8"), 8);
  fs.writeFileSync(path.join(dir, "file.txt"), content);

  // maxFileBytes: 5 → room for 5 bytes, but sliceUtf8 cuts at char boundary
  // "ab" = 2 bytes, first "ñ" starts at byte 2 and is 2 bytes: bytes 0-3 = "abñ"
  const result = readContextFiles(dir, ["file.txt"], { maxFileBytes: 5 });
  assert.equal(result.blocks.length, 1);
  const block = result.blocks[0];
  assert.equal(block.bytes, 8);
  assert.equal(block.content, "ab\u00f1"); // "abñ"
  assert.equal(block.kept, 4); // 2 + 2
  assert.equal(block.truncated, true);
  assert.ok(!block.content.includes("\uFFFD"));
});

test("readContextFiles truncates to fit in remaining room, skips only when zero", () => {
  const dir = tempDir("po-shell-readctx-");
  fs.writeFileSync(path.join(dir, "a.txt"), "aaaaaa"); // 6 bytes

  // maxTotalBytes: 5, file is 6 → truncated to 5 bytes, added
  const result = readContextFiles(dir, ["a.txt"], { maxFileBytes: 1024, maxTotalBytes: 5 });
  assert.equal(result.blocks.length, 1);
  assert.equal(result.blocks[0].kept, 5);
  assert.equal(result.blocks[0].truncated, true);
  assert.equal(result.skipped.length, 0);
  assert.equal(result.totalBytes, 5);

  // After a 5-byte block, next file: room = 0 → skip
  fs.writeFileSync(path.join(dir, "b.txt"), "bbbbbb"); // 6 bytes
  const result2 = readContextFiles(dir, ["a.txt", "b.txt"], { maxFileBytes: 1024, maxTotalBytes: 5 });
  assert.equal(result2.blocks.length, 1);
  assert.equal(result2.skipped.length, 1);
  assert.equal(result2.skipped[0].reason, "total cap");
});

/* -------------------------- buildMission with contextContents ----------- */

test("buildMission embeds context files with BEGIN/END markers", () => {
  const mission = buildMission({
    role: "worker",
    task: "fix the frame",
    contextFiles: ["src/a.js"],
    buildTest: "npm test",
    contextContents: [
      { path: "src/a.js", content: "export function frame() {}", bytes: 28, kept: 28, truncated: false },
    ],
  });
  assert.ok(mission.includes("-----BEGIN src/a.js-----"));
  assert.ok(mission.includes("export function frame() {}"));
  assert.ok(mission.includes("-----END src/a.js-----"));
  assert.ok(mission.includes("These files are inlined below. Do not re-read them unless you need a range that was truncated."));
});

test("buildMission marks truncated blocks on the BEGIN line", () => {
  const mission = buildMission({
    role: "worker",
    task: "x",
    contextFiles: ["big.txt"],
    buildTest: "npm test",
    contextContents: [
      { path: "big.txt", content: "hello", bytes: 100, kept: 50, truncated: true },
    ],
  });
  assert.ok(mission.includes("-----BEGIN big.txt (truncated to 50 of 100 bytes)-----"));
});

test("buildMission without contextContents does not emit any block markers", () => {
  const mission = buildMission({
    role: "worker",
    task: "x",
    contextFiles: ["a.txt"],
    buildTest: "npm test",
  });
  assert.ok(!mission.includes("-----BEGIN"));
  assert.ok(!mission.includes("-----END"));
  assert.ok(!mission.includes("These files are inlined"));
  assert.ok(mission.includes("CONTEXT (read before touching anything)"));
});

test("buildMission still works with empty contextContents", () => {
  const mission = buildMission({
    role: "worker",
    task: "x",
    contextFiles: ["a.txt"],
    buildTest: "npm test",
    contextContents: [],
  });
  assert.ok(!mission.includes("-----BEGIN"));
  assert.ok(mission.includes("CONTEXT (read before touching anything)"));
});
