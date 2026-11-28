import test from "node:test";
import assert from "node:assert/strict";
import { shellWriteTargets, subagentToolBlock } from "../src/subagent-policy.js";

test("blocks po-shell orchestrator tools", () => {
  assert.ok(subagentToolBlock("po_shell_memory", {}));
  assert.ok(subagentToolBlock("po_shell_task", {}));
  assert.equal(subagentToolBlock("read", { path: "README.md" }), null);
});

test("blocks Markdown and po-shell state writes", () => {
  assert.ok(subagentToolBlock("write", { path: "README.md" }));
  assert.ok(subagentToolBlock("edit", { path: "docs/design.MD" }));
  assert.ok(subagentToolBlock("write", { path: ".po-shell/tasks/x.json" }));
  assert.equal(subagentToolBlock("write", { path: "src/app.js" }), null);
});

test("blocks shell writes to Markdown and po-shell state", () => {
  assert.ok(subagentToolBlock("bash", { command: "echo hola >> README.md" }));
  assert.ok(subagentToolBlock("bash", { command: "sed -i 's/a/b/' docs/design.md" }));
  assert.ok(subagentToolBlock("bash", { command: "echo x > .po-shell/events.jsonl" }));
  assert.equal(subagentToolBlock("bash", { command: "grep hola README.md" }), null);
});

test("blocks destructive shell commands in children, confirmed or not", () => {
  assert.match(subagentToolBlock("bash", { command: "rm -rf /" }), /destructivos/);
  assert.match(subagentToolBlock("bash", { command: "rm -rf build/" }), /destructivos/);
  assert.match(subagentToolBlock("bash", { command: 'sh -c "git reset --hard"' }), /destructivos/);
  assert.equal(subagentToolBlock("bash", { command: "rm build/tmp.txt" }), null);
  assert.equal(subagentToolBlock("bash", { command: "git status" }), null);
});

test("a writer is confined to its declared surfaces", () => {
  const cwd = "/repo";
  const surfaces = ["src/", "test/helpers.js", "docs/*.md"];
  assert.equal(subagentToolBlock("write", { path: "src/app.js" }, cwd, { surfaces }), null);
  assert.equal(subagentToolBlock("write", { path: "src/deep/nested.js" }, cwd, { surfaces }), null);
  assert.equal(subagentToolBlock("edit", { path: "/repo/test/helpers.js" }, cwd, { surfaces }), null);
  assert.match(subagentToolBlock("write", { path: "lib/other.js" }, cwd, { surfaces }), /fuera/);
  assert.match(subagentToolBlock("write", { path: "/repo/package.json" }, cwd, { surfaces }), /fuera/);
  assert.match(subagentToolBlock("edit", { path: "../outside.txt" }, cwd, { surfaces }), /fuera|superficies/);
});

test("shell writes outside the surfaces are refused too", () => {
  const cwd = "/repo";
  const surfaces = ["src/"];
  assert.equal(subagentToolBlock("bash", { command: "npm test" }, cwd, { surfaces }), null);
  assert.equal(subagentToolBlock("bash", { command: "echo x > src/a.js" }, cwd, { surfaces }), null);
  assert.match(subagentToolBlock("bash", { command: "echo x >> lib/b.js" }, cwd, { surfaces }), /fuera/);
  assert.match(subagentToolBlock("bash", { command: "sed -i 's/a/b/' tools/c.sh" }, cwd, { surfaces }), /fuera/);
});

test("without surfaces nothing new is blocked", () => {
  assert.equal(subagentToolBlock("write", { path: "src/app.js" }, "/repo", {}), null);
  assert.equal(subagentToolBlock("bash", { command: "echo x > anywhere.txt" }, "/repo"), null);
});

/* --------------------------- shell write targets --------------------------- */

test("arrows and comparisons are not redirects", () => {
  assert.deepEqual(shellWriteTargets(`node -e 'lines.push(a + " -> " + b)'`), []);
  assert.deepEqual(shellWriteTargets("node -e 'const f = (x) => x'"), []);
  assert.deepEqual(shellWriteTargets(`printf '%s' "a -> b"`), []);
  assert.deepEqual(shellWriteTargets("if [ $a -gt $b ]; then echo a >= b; fi"), []);
  assert.deepEqual(
    shellWriteTargets(`node -e 'for (const f of files) out.push(f); lines.push(f + " -> " + n + " | -> " + m);'`),
    [],
  );
  assert.deepEqual(shellWriteTargets(`node --input-type=module -e 'const rows = files.map((_, i) => String(i + 1))'`), []);
});

test("a heredoc body with arrows is not a redirect", () => {
  const command = ["python3 - <<'PY'", "for f in files:", "    print(f, '<-', '->', f)", "PY"].join("\n");
  assert.deepEqual(shellWriteTargets(command), []);
});

test("real redirects and file-copying commands are still detected", () => {
  assert.deepEqual(shellWriteTargets("echo hi > out.txt"), ["out.txt"]);
  assert.deepEqual(shellWriteTargets("cat x >> log.txt"), ["log.txt"]);
  assert.deepEqual(shellWriteTargets("cmd 2>err.log"), ["err.log"]);
  assert.deepEqual(shellWriteTargets("tee -a notes.md"), ["notes.md"]);
  assert.deepEqual(shellWriteTargets("cp a.js b.js"), ["b.js"]);
  assert.deepEqual(shellWriteTargets('echo "x" > "out file.txt"'), ["out file.txt"]);
});

test("a > inside single quotes is not a redirect", () => {
  assert.deepEqual(shellWriteTargets("python3 -c 'print(1 if a > b else 2)'"), []);
  assert.deepEqual(shellWriteTargets("awk '$1 > 3 {print}'"), []);
  assert.deepEqual(shellWriteTargets("node -e 'x = y > z'"), []);
});

test("a > inside double quotes is not a redirect", () => {
  assert.deepEqual(shellWriteTargets('echo "a > b"'), []);
});

test("a target that is not path-like is dropped", () => {
  assert.deepEqual(shellWriteTargets("echo x > (a, b)"), []);
  assert.deepEqual(shellWriteTargets("echo x > out1.txt out2.txt"), ["out1.txt"]);
});

test("a real redirect survives an arrow in the same command", () => {
  assert.deepEqual(shellWriteTargets(`node -e 'const f = (x) => x' > out.txt`), ["out.txt"]);
  assert.deepEqual(shellWriteTargets(`node -e 'const f = (x) => x' >> out.txt; echo done > other.txt`), [
    "out.txt",
    "other.txt",
  ]);
});

test("a read-only analysis command is not a surface violation", () => {
  const surfaces = ["src/"];
  const command = `node -e 'const f = (x) => x; lines.push(a + " -> " + b)'`;
  assert.deepEqual(shellWriteTargets(command), []);
  assert.equal(subagentToolBlock("bash", { command }, "/repo", { surfaces }), null);
});

/* --------------------------- role matrix --------------------------- */

const repoCwd = "/home/dev/project";
const roleCase = (tool, input, options) => subagentToolBlock(tool, input, repoCwd, options);

test("the role matrix refuses a write tool a role does not have", () => {
  assert.match(roleCase("edit", { path: "src/a.js" }, { role: "explorer" }), /explorer no escribe/);
  assert.match(roleCase("write", { path: "src/a.js" }, { role: "reviewer" }), /reviewer no escribe/);
  assert.equal(roleCase("write", { path: "src/a.js", content: "x" }, { role: "worker", surfaces: ["src"] }), null);
});

test("a worker without surfaces cannot write, even with the tool", () => {
  assert.match(roleCase("write", { path: "src/a.js", content: "x" }, { role: "worker" }), /sin superficies/);
});

test("the explorer reads the repo, its scratch and only the granted prefixes", () => {
  assert.equal(roleCase("read", { path: "src/a.js" }, { role: "explorer" }), null);
  assert.equal(roleCase("read", { path: `${repoCwd}/src/a.js` }, { role: "explorer" }), null);
  assert.equal(roleCase("grep", { pattern: "x", path: "src" }, { role: "explorer" }), null);
  assert.equal(roleCase("read", { path: "/etc/passwd" }, {}), null, "no role means the old behaviour");
  assert.match(roleCase("read", { path: "/etc/passwd" }, { role: "explorer" }), /queda fuera/);
  assert.equal(
    roleCase("read", { path: "/home/tachii/dev/gentle-shell/lib/a.ts" }, { role: "explorer", readOutside: ["/home/tachii/dev/gentle-shell"] }),
    null,
    "a mission can grant a prefix",
  );
  assert.match(
    roleCase("read", { path: "/home/tachii/notes/private.md" }, { role: "explorer", readOutside: ["/home/tachii/dev/gentle-shell"] }),
    /queda fuera/,
  );
});

test("a worker reads its own scratch but not the user's home", () => {
  const scratch = "/home/tachii/.po-shell/tmp/po-shell-sub-abc";
  assert.equal(roleCase("read", { path: `${scratch}/probe.js` }, { role: "worker", scratch }), null);
  assert.match(roleCase("read", { path: "/home/tachii/some-file" }, { role: "worker", scratch }), /queda fuera/);
});

test("only the explorer gets the web, and only the reviewer and worker run bash", () => {
  assert.equal(roleCase("web_search", { query: "x" }, { role: "explorer" }), null);
  assert.match(roleCase("web_search", { query: "x" }, { role: "worker" }), /no tiene acceso a la web/);
  assert.match(roleCase("bash", { command: "npm test" }, { role: "explorer" }), /no ejecuta comandos/);
  assert.equal(roleCase("bash", { command: "npm test" }, { role: "reviewer", scratch: "/tmp/x" }), null);
});

test("only the explorer gets memory_search, and nobody gets po_shell_*", () => {
  assert.equal(roleCase("memory_search", { query: "upload" }, { role: "explorer" }), null);
  assert.match(roleCase("memory_search", { query: "upload" }, { role: "worker" }), /no busca en la memoria del proyecto/);
  assert.match(roleCase("memory_search", { query: "upload" }, { role: "reviewer" }), /no busca en la memoria del proyecto/);
  // Read-only search is not a way back into the orchestrator's tools.
  for (const role of ["explorer", "worker", "reviewer"]) {
    for (const tool of ["po_shell_memory", "po_shell_task", "po_shell_status", "po_shell_delegate"]) {
      assert.match(roleCase(tool, {}, { role }), /no puede usar tools de memoria/, `${role} + ${tool}`);
    }
  }
  assert.equal(roleCase("read", { path: "src/a.js" }, {}), null, "no role keeps the old behaviour");
  assert.equal(roleCase("memory_search", { query: "upload" }, {}), null, "the guard only knows roles");
});

test("an unknown role is refused instead of falling back to worker", () => {
  assert.match(roleCase("read", { path: "src/a.js" }, { role: "planner" }), /unknown subagent role/);
});

test("a child never commits, publishes or installs", () => {
  const worker = { role: "worker", surfaces: ["src/a.js"] };
  const git = "git";
  for (const command of [`${git} commit -am x`, `${git} add .`, `${git} push origin main`, `${git} stash`, "npm install lodash", "pip install requests"]) {
    assert.match(roleCase("bash", { command }, worker), /queda en manos del padre/, command);
  }
  // Destructive forms may be caught earlier; either way they never run.
  assert.ok(roleCase("bash", { command: `${git} checkout -- .` }, worker), "checkout is blocked");
  assert.equal(roleCase("bash", { command: `${git} status --short` }, worker), null, "reading git state stays allowed");
  assert.equal(roleCase("bash", { command: "npm test" }, worker), null);
});

test("the reviewer writes only inside its scratch copy", () => {
  const scratch = "/home/dev/.po-shell/tmp/po-shell-sub-abc";
  const reviewer = { role: "reviewer", scratch };
  assert.equal(roleCase("bash", { command: `echo ok > ${scratch}/probe.txt` }, reviewer), null, "its scratch lives under ~/.po-shell/tmp");
  assert.match(roleCase("bash", { command: "echo x > /home/dev/.po-shell/projects/p/config.json" }, reviewer), /estado central/);
  assert.match(roleCase("bash", { command: "echo ok > src/a.js" }, reviewer), /solo en su copia scratch/);
  assert.equal(
    roleCase("bash", { command: `tar -cf - . | tar -xf - -C ${scratch}/work` }, reviewer),
    null,
    "copying the repo into the scratch is the whole point",
  );
});
