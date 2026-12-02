import assert from "node:assert/strict";
import test from "node:test";
import {
  ALERT_MAX_COLUMNS,
  ALERT_MIN_COLUMNS,
  FOOTER_GAP,
  FRAME_BODY_MAX,
  FRAME_HINT,
  TOOL_STYLE,
  alertWidth,
  cacheLabel,
  contextLabel,
  createRecencyGate,
  creditLabel,
  dirtyCount,
  editStats,
  frameBodyMax,
  footerLine,
  formatCall,
  formatFrame,
  formatDuration,
  formatResult,
  gitLabel,
  homePath,
  hintBlock,
  ISOLATION_MIN_REASON,
  ISOLATION_PROTECTS,
  isolationPrompt,
  lineCount,
  memorySaveLines,
  modelLabel,
  oneLine,
  panelRowChildren,
  panelRowEvidence,
  panelRowTask,
  panelRows,
  resultText,
  shortModel,
  shortPath,
  shouldShowPanel,
  stripAnsi,
  taskLabel,
  textWidth,
  toolStyle,
} from "../src/minimal-ui.js";

const cwd = "/home/dev/project";

function result(text) {
  return { content: [{ type: "text", text }], details: undefined };
}

test("oneLine collapses whitespace and cuts with an ellipsis", () => {
  assert.equal(oneLine("  npm   test  "), "npm test");
  assert.equal(oneLine("a\nb\tc"), "a b c");
  assert.equal(oneLine("x".repeat(80), 10), "xxxxxxxxx…");
  assert.equal(oneLine("", 10), "");
  assert.equal(oneLine(null, 10), "");
});

test("shortPath is repo-relative inside cwd and home-relative outside", () => {
  assert.equal(shortPath("/home/dev/project/src/a.js", cwd), "src/a.js");
  assert.equal(shortPath("src/a.js", cwd), "src/a.js");
  assert.equal(shortPath("/elsewhere/b.js", cwd), "/elsewhere/b.js");
  const previous = process.env.HOME;
  process.env.HOME = "/home/dev";
  try {
    assert.equal(shortPath("/home/dev/other/c.js", cwd), "~/other/c.js");
  } finally {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
  }
});

test("formatDuration switches unit by magnitude", () => {
  assert.equal(formatDuration(90), "90ms");
  assert.equal(formatDuration(6500), "6.5s");
  assert.equal(formatDuration(125_000), "2m05s");
  assert.equal(formatDuration(undefined), "");
});

test("editStats counts lines of every edit and ignores empty sides", () => {
  assert.deepEqual(editStats([{ oldText: "a\nb", newText: "a\nb\nc" }]), { added: 3, removed: 2 });
  assert.deepEqual(editStats([{ oldText: "", newText: "nuevo" }]), { added: 1, removed: 0 });
  assert.deepEqual(editStats(undefined), { added: 0, removed: 0 });
  assert.equal(lineCount(""), 0);
  assert.equal(lineCount("a\nb"), 2);
});

test("resultText joins text parts and ignores the rest", () => {
  assert.equal(resultText(result("hola")), "hola");
  assert.equal(resultText({ content: [{ type: "image", data: "x" }] }), "");
  assert.equal(resultText(undefined), "");
});

test("toolStyle falls back to a neutral marker", () => {
  assert.equal(toolStyle("bash").icon, "$");
  assert.equal(toolStyle("nope").icon, "·");
  assert.equal(toolStyle("nope").label, "");
});

test("every known tool carries an English label", () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(TOOL_STYLE).map(([name, style]) => [name, style.label])),
    {
      bash: "shell",
      read: "read",
      write: "write",
      edit: "edit",
      grep: "search",
      find: "search",
      context_search: "search",
      ls: "list",
      context_get: "get",
      web_fetch: "web",
      web_search: "web",
      po_shell_task: "task",
      po_shell_memory: "memory",
      po_shell_check: "check",
      po_shell_ask: "ask",
      po_shell_review: "review",
      po_shell_delegate: "delegate",
      po_shell_status: "status",
    },
  );
});

test("each action family keeps one sigil and no two families share theirs", () => {
  const families = {
    shell: ["bash"],
    read: ["read"],
    write: ["write"],
    edit: ["edit"],
    search: ["grep", "find", "context_search"],
    list: ["ls"],
    get: ["context_get"],
    web: ["web_fetch", "web_search"],
    task: ["po_shell_task"],
    memory: ["po_shell_memory"],
    check: ["po_shell_check"],
    ask: ["po_shell_ask"],
    review: ["po_shell_review"],
    delegate: ["po_shell_delegate"],
  };
  const sigils = Object.entries(families).map(([family, names]) => {
    const icons = new Set(names.map((name) => toolStyle(name).icon));
    assert.equal(icons.size, 1, `${family} must draw one sigil`);
    return [family, [...icons][0]];
  });
  assert.deepEqual(Object.fromEntries(sigils), {
    shell: "$",
    read: ":",
    write: "+",
    edit: "~",
    search: "/",
    list: ".",
    get: "^",
    web: "@",
    task: "#",
    memory: "=",
    check: "!",
    ask: "?",
    review: "%",
    delegate: ">",
  });
  const drawn = sigils.map(([, icon]) => icon);
  assert.equal(new Set(drawn).size, drawn.length, "two families must not share a sigil");
});

test("every icon is one ASCII cell, never an emoji a font may not have", () => {
  // Emoji without coverage render as a box (▯) and the row loses its marker.
  // One cell also keeps the gutter after the icon the same in every row.
  for (const [name, style] of Object.entries(TOOL_STYLE)) {
    assert.equal(textWidth(style.icon), 1, `${name} icon ${JSON.stringify(style.icon)} is not one cell`);
    assert.match(style.icon, /^[\x20-\x7e]$/, `${name} icon ${JSON.stringify(style.icon)} is not ASCII`);
  }
});

test("textWidth counts text dingbats as one cell and emoji as two", () => {
  assert.equal(textWidth("✓"), 1);
  assert.equal(textWidth("✏️"), 2, "the emoji selector widens the glyph it follows");
  assert.equal(textWidth("✅"), 2, "this one is emoji on its own");
  assert.equal(textWidth("📋"), 2);
});

test("formatCall carries the label and drops it from the text", () => {
  const bash = formatCall("bash", { command: "npm test" }, { cwd });
  assert.equal(bash.label, "shell");
  assert.equal(bash.text, "npm test");

  assert.equal(formatCall("edit", { path: "src/a.js", edits: [] }, { cwd }).label, "edit");
  assert.equal(formatCall("write", { path: "a.md", content: "" }, { cwd }).label, "write");
  assert.equal(formatCall("read", { path: "a.md" }, { cwd }).label, "read");
  assert.equal(formatCall("grep", { pattern: "x" }, { cwd }).label, "search");
  assert.equal(formatCall("find", { pattern: "x" }, { cwd }).label, "search");
  assert.equal(formatCall("ls", { path: "." }, { cwd }).label, "list");

  const wordless = formatCall("po_shell_check", {}, { cwd });
  assert.equal(wordless.label, "check");
  assert.equal(wordless.text, "");
  assert.equal(formatCall("po_shell_status", {}, { cwd }).text, "");

  const task = formatCall("po_shell_task", { action: "new", title: "Un título largo" }, { cwd });
  assert.equal(task.label, "task");
  assert.equal(task.text, "new · Un título largo");

  const delegate = formatCall("po_shell_delegate", { role: "worker", task: "Implementar U1" }, { cwd });
  assert.equal(delegate.text, "worker");
  assert.equal(delegate.meta, "Implementar U1");
});

test("label plus subject fits in 80 columns", () => {
  const call = formatCall("bash", { command: `echo ${"x".repeat(200)}` }, { cwd });
  assert.ok(`${call.label} · ${call.text}`.length <= 80);
  const edit = formatCall("edit", { path: "src/a.js", edits: [{ oldText: "a", newText: "b" }] }, { cwd });
  assert.ok(`${edit.label} · ${edit.text}  ${edit.meta}`.length <= 80);
});

test("formatCall renders one line per tool", () => {
  const bash = formatCall("bash", { command: "npm test -- --watch" }, { cwd });
  assert.equal(bash.text, "npm test -- --watch");
  assert.equal(bash.tone, "accent");

  const edit = formatCall("edit", { path: "/home/dev/project/src/a.js", edits: [{ oldText: "a", newText: "a\nb" }] }, { cwd });
  assert.equal(edit.text, "src/a.js");
  assert.equal(edit.meta, "+2 −1");

  const write = formatCall("write", { path: "docs/x.md", content: "a\nb\nc" }, { cwd });
  assert.equal(write.text, "docs/x.md");
  assert.equal(write.meta, "3 L");

  const read = formatCall("read", { path: "src/a.js", offset: 10, limit: 5 }, { cwd });
  assert.equal(read.text, "src/a.js:11-15");

  const task = formatCall("po_shell_task", { action: "new", title: "Un título largo" }, { cwd });
  assert.equal(task.text, "new · Un título largo");

  const delegate = formatCall("po_shell_delegate", { role: "worker", task: "Implementar U1" }, { cwd });
  assert.equal(delegate.text, "worker");
  assert.equal(delegate.meta, "Implementar U1");
});

test("formatCall truncates a very long command", () => {
  const call = formatCall("bash", { command: `echo ${"x".repeat(200)}` }, { cwd });
  assert.ok(call.text.length <= 72);
  assert.ok(call.text.endsWith("…"));
});

test("formatResult says ok and fail in words, never a check mark", () => {
  // The output is the body's job: the footer is only the outcome and its cost.
  assert.deepEqual(formatResult("bash", {}, result("all good\nmany lines"), { durationMs: 6500 }), [
    { tone: "success", text: "ok · 6.5s" },
  ]);
  assert.deepEqual(formatResult("bash", {}, result(""), { durationMs: 6500 }), [
    { tone: "success", text: "ok · 6.5s" },
  ]);

  const failed = formatResult("bash", {}, result("boom\nline 2\nline 3\nline 4"), { isError: true });
  assert.equal(failed.length, 3);
  assert.equal(failed[0].tone, "error");
  assert.equal(failed[0].text, "fail");
  assert.equal(failed[1].text, "  boom");
  assert.equal(failed[2].text, "  line 2", "a failure keeps up to two reason lines below the frame");

  const exit = formatResult("bash", {}, result("boom\nCommand exited with code 2"), {
    isError: true,
    durationMs: 1200,
  });
  assert.equal(exit[0].text, "fail · exit 2 · 1.2s");

  // Without a duration the exit code still says which code.
  const bare = formatResult("bash", {}, result("boom\nCommand exited with code 2"), { isError: true });
  assert.equal(bare[0].text, "fail · exit 2");

  // A failure with no exit code at least says how long it took.
  const timed = formatResult("bash", {}, result("boom\nline 2"), { isError: true, durationMs: 1200 });
  assert.equal(timed[0].text, "fail · 1.2s");

  assert.deepEqual(formatResult("bash", {}, result(""), { isError: true }), [
    { tone: "error", text: "fail" },
  ]);
});

test("formatResult keeps the memory key in the call row and the outcome in the footer", () => {
  const saved = formatResult(
    "po_shell_memory",
    { action: "save", title: "lesson/x" },
    result("Memoria guardada: lesson/x"),
    {},
  );
  assert.deepEqual(saved, [{ tone: "success", text: "saved" }]);
  assert.ok(!saved[0].text.includes("Memoria"), "the footer never repeats the tool's line");
  assert.ok(!saved[0].text.includes("lesson/x"), "the key already rides the call row");

  assert.deepEqual(
    formatResult("po_shell_memory", { action: "save" }, result("po-shell error: sin espacio"), {
      isError: true,
    }),
    [{ tone: "error", text: "not saved" }],
  );

  // A search reports hits or the absence of them, never the raw text.
  const found = formatResult(
    "po_shell_memory",
    { action: "search", query: "x" },
    result("## mem:1 · lesson\nsnippet"),
    {},
  );
  assert.deepEqual(found, [{ tone: "success", text: "found" }]);
  const none = formatResult(
    "po_shell_memory",
    { action: "search", query: "x" },
    result("(sin resultados)"),
    {},
  );
  assert.deepEqual(none, [{ tone: "muted", text: "none" }]);
});

test("memorySaveLines sums up a save in at most three lines", () => {
  assert.deepEqual(memorySaveLines({}), "");
  assert.equal(
    memorySaveLines({ title: "lesson/frame", what: "keep the frame narrow" }),
    "\nlesson/frame\nkeep the frame narrow",
  );
  // No title: the topic speaks, and what can stand alone.
  assert.equal(memorySaveLines({ topic: "state/64", what: "resumen" }), "\nstate/64\nresumen");
  assert.equal(memorySaveLines({ what: "one line" }), "\none line");
  // Long fields become one line each, never more.
  const long = memorySaveLines({ title: "x".repeat(200), what: "y".repeat(200) });
  assert.equal(long.split("\n").length, 3);
});

test("formatFrame keeps a narrow width exact, so the frame never wraps", () => {
  for (const width of [24, 40, 59]) {
    const frame = formatFrame(
      "bash",
      { command: "npm run build:all the things" },
      result("ok"),
      { cwd, width },
    );
    assert.equal(textWidth(frame.top.text), width, `top at ${width}`);
    assert.equal(textWidth(frame.bottom.text), width, `bottom at ${width}`);
  }
});

test("formatResult gives every tool a useful bottom line", () => {
  assert.deepEqual(formatResult("read", {}, result("a\nb\nc"), {}), [{ tone: "muted", text: "3 lines" }]);
  assert.deepEqual(formatResult("read", {}, result("solo"), {}), [{ tone: "muted", text: "1 line" }]);
  assert.deepEqual(formatResult("edit", {}, result("Applied 1 edit block(s)."), {}), [
    { tone: "muted", text: "no changes" },
  ]);
  // The `+N −M` rides the top rule; the bottom says only what the edit did.
  assert.deepEqual(
    formatResult("edit", { edits: [{ oldText: "a", newText: "a\nb" }] }, result("ok"), {}),
    [{ tone: "success", text: "applied" }],
  );
  assert.deepEqual(formatResult("write", { content: "a\nb" }, result("ok"), {}), [
    { tone: "success", text: "2 lines" },
  ]);
  assert.deepEqual(formatResult("ls", {}, result(""), {}), [{ tone: "muted", text: "no matches" }]);
});

test("formatResult counts hits for search tools and summarizes po-shell tools", () => {
  assert.deepEqual(formatResult("grep", {}, result("a:1\nb:2"), {}), [{ tone: "muted", text: "2 results" }]);
  assert.deepEqual(formatResult("grep", {}, result("a:1"), {}), [{ tone: "muted", text: "1 result" }]);
  assert.deepEqual(formatResult("find", {}, result(""), {}), [{ tone: "muted", text: "no matches" }]);

  const task = formatResult("po_shell_task", {}, result("Tarea creada.\ndetalle\nmás"), {});
  assert.deepEqual(task, [{ tone: "muted", text: "Tarea creada. +2" }]);

  const ask = formatResult("po_shell_ask", {}, result("Aprobar"), {});
  assert.deepEqual(ask, [{ tone: "muted", text: "Aprobar" }]);
});

test("formatResult summarizes a check with its verdict, counts and task", () => {
  const pass = formatResult(
    "po_shell_check",
    {},
    result("PASS npm test (exit 0, 900ms)\nPASS npm run check (exit 0, 20ms)\nTarea: #12 · implementing"),
    {},
  );
  assert.deepEqual(pass, [{ tone: "success", text: "PASS · 2/2 · #12" }]);

  const fail = formatResult("po_shell_check", {}, result("PASS npm test (exit 0, 900ms)\nFAIL npm run check (exit 1, 20ms)"), {
    isError: true,
  });
  assert.deepEqual(fail, [{ tone: "error", text: "FAIL · 1/2" }]);
});

test("formatResult reads a delegation's role, status and turns", () => {
  const ok = formatResult(
    "po_shell_delegate",
    { role: "worker" },
    result("role: worker\nstatus: ok\nexit: 0\nturns: 7\nbudget: max_turns=40"),
    {},
  );
  assert.deepEqual(ok, [{ tone: "success", text: "worker · ok · turns 7" }]);

  const timeout = formatResult(
    "po_shell_delegate",
    { role: "worker" },
    result("role: worker\nstatus: timeout\nturns: 12/40"),
    {},
  );
  assert.deepEqual(timeout, [{ tone: "error", text: "worker · timeout · turns 12/40" }]);

  const refused = formatResult("po_shell_delegate", { role: "worker" }, result("po_shell_delegate: falta surfaces"), {
    isError: true,
  });
  assert.deepEqual(refused, [{ tone: "error", text: "po_shell_delegate: falta surfaces" }]);
});

test("formatResult puts a settled delegation's credits in the footer, before the turns", () => {
  const settled = formatResult("po_shell_delegate", { role: "worker" }, delegateResult(), {});
  assert.deepEqual(settled, [{ tone: "success", text: "ok · 1.39cr · 29 turns · 2m19s" }]);

  const unknown = formatResult("po_shell_delegate", { role: "worker" }, delegateResult({ credits: null }), {});
  assert.deepEqual(unknown, [{ tone: "success", text: "ok · no cost · 29 turns · 2m19s" }]);

  const failed = formatResult(
    "po_shell_delegate",
    { role: "worker" },
    delegateResult({ status: "timeout" }),
    { isError: true },
  );
  assert.deepEqual(failed, [{ tone: "error", text: "timeout · 1.39cr · 29 turns · 2m19s" }]);
});

test("formatResult while streaming shows the last line", () => {
  const partial = formatResult("bash", {}, result("line 1\nline 2\n"), { isPartial: true });
  assert.deepEqual(partial, [{ tone: "dim", text: "line 2" }]);
  assert.deepEqual(formatResult("bash", {}, result(""), { isPartial: true }), [{ tone: "dim", text: "⋯" }]);
});

test("dirtyCount and gitLabel say how dirty the worktree is", () => {
  assert.equal(dirtyCount(""), 0);
  assert.equal(dirtyCount(" M a.js\n?? b.js\n"), 2);
  assert.equal(dirtyCount(" \n\n"), 0);
  assert.equal(gitLabel("main", 0), "main");
  assert.equal(gitLabel("main", 3), "main ±3");
  assert.equal(gitLabel("", 3), "");
  assert.equal(gitLabel("main", "x"), "main");
});

test("homePath keeps the path short and the last segment shorter", () => {
  assert.equal(homePath("/home/dev/po-shell", "/home/dev"), "~/po-shell");
  assert.equal(homePath("/home/dev/po-shell", "/home/tachii"), "/home/dev/po-shell");
  assert.equal(homePath("/home/dev", "/home/dev"), "~");
  assert.equal(homePath("/srv/app", "/home/dev"), "/srv/app");
  assert.equal(homePath("/srv/app", ""), "/srv/app");
});

test("creditLabel rounds by size and marks unknown rates", () => {
  assert.equal(creditLabel(0), "0cr");
  assert.equal(creditLabel(0.3141), "0.31cr");
  assert.equal(creditLabel(18.62), "18.6cr");
  assert.equal(creditLabel(2.5), "2.50cr");
  assert.equal(creditLabel(18.62, { known: false }), "~18.6cr");
  assert.equal(creditLabel(undefined), "0cr");
});

test("contextLabel says ctx ? when Pi has no estimate", () => {
  assert.equal(contextLabel(12.4), "ctx 12%");
  assert.equal(contextLabel(0), "ctx 0%");
  assert.equal(contextLabel(null), "ctx ?");
  assert.equal(contextLabel(undefined), "ctx ?");
});

test("cacheLabel formats the hit rate with English chrome", () => {
  assert.equal(cacheLabel(99), "cache 99%");
  assert.equal(cacheLabel(99.5), "cache 99.5%");
  assert.equal(cacheLabel(98.5), "cache 98.5%");
  assert.equal(cacheLabel(50), "cache 50%");
  assert.equal(cacheLabel(100), "cache 100%");
  assert.equal(cacheLabel(0), "cache 0%");
  // Compact form: just the percentage.
  assert.equal(cacheLabel(99, { compact: true }), "99%");
  assert.equal(cacheLabel(99.5, { compact: true }), "99.5%");
  // Null/undefined/NaN returns null so the block is omitted.
  assert.equal(cacheLabel(null), null);
  assert.equal(cacheLabel(undefined), null);
  assert.equal(cacheLabel(NaN), null);
});

test("modelLabel keeps the model and the thinking level", () => {
  assert.equal(modelLabel("deepseek-v4-flash", "low"), "deepseek-v4-flash · low");
  assert.equal(modelLabel("deepseek-v4-flash", undefined), "deepseek-v4-flash");
  assert.equal(modelLabel("", "low"), "low");
  assert.equal(shortModel("deepseek-v4-flash"), "flash");
  assert.equal(shortModel("glm5.3"), "glm5.3");
  assert.equal(shortModel(""), "");
});

test("taskLabel shows the phase, not the whole task", () => {
  assert.equal(taskLabel({ phase: "ready", title: "algo" }), "📋 ready");
  assert.equal(taskLabel(null), "");
  assert.equal(taskLabel({}), "");
});

function footerBlocks() {
  return {
    left: [
      { text: "~/dev/po-shell", compact: "po-shell" },
      { text: "main ±3", compact: "main" },
      { text: "📋 ready" },
    ],
    right: [
      { text: "18.6cr", keep: true },
      { text: "ctx 12%", keep: true },
      { text: "deepseek-v4-flash · low", compact: "flash" },
    ],
  };
}

const WIDE = "~/dev/po-shell · main ±3 · 📋 ready";
const MODEL = "18.6cr · ctx 12% · deepseek-v4-flash · low";
const COMPACT = "18.6cr · ctx 12% · flash";
const COMPACT_LEFT = "po-shell · main · 📋 ready";

function spaced(width, left, right) {
  return `${left}${" ".repeat(Math.max(FOOTER_GAP, width - textWidth(left) - textWidth(right)))}${right}`;
}

test("textWidth counts columns, not code points", () => {
  assert.equal(textWidth("main"), 4);
  assert.equal(textWidth("📋 ready"), 8);
  assert.equal(textWidth("✏️"), 2);
  assert.equal(textWidth(""), 0);
});

test("textWidth ignores ANSI escapes and equals the plain text width", () => {
  const plain = "cache 90% · ctx 12%";
  const dimmed = `\u001b[2m${plain}\u001b[0m`;
  assert.equal(textWidth(dimmed), textWidth(plain));

  const bold = `\u001b[1mctx 12%\u001b[0m`;
  assert.equal(textWidth(bold), textWidth("ctx 12%"));

  // OSC escapes (window title) — should also be zero width
  const osc = `\u001b]0;hello\u0007world`;
  assert.equal(textWidth(osc), textWidth("world"));

  // Two-byte escape
  const twoByte = `\u001bSworld`;
  assert.equal(textWidth(twoByte), textWidth("world"));

  // Mixed: emoji survives, CJK survives
  const mixed = `\u001b[2m📋 done\u001b[0m · \u001b[1m中\u001b[0m`;
  assert.equal(textWidth(mixed), textWidth("📋 done · 中"));
  assert.equal(textWidth("📋 done · 中"), 12);
});

test("stripAnsi returns plain text without escape sequences", () => {
  assert.equal(stripAnsi("hello"), "hello");
  assert.equal(stripAnsi("\u001b[2mhello\u001b[0m"), "hello");
  assert.equal(stripAnsi("\u001b[1;31mred\u001b[0m"), "red");
  assert.equal(stripAnsi("\u001b]0;title\u0007text"), "text");
  assert.equal(stripAnsi("\u001bStext"), "text");
  // Multiple escapes interleaved
  assert.equal(stripAnsi("\u001b[2m\u001b[1ma\u001b[0mb\u001b[2mc\u001b[0m"), "abc");
});

test("footerLine with coloured right parts fits exactly (regression)", () => {
  // Simulate the extension already wrapping right parts in color escapes.
  // `cache 90%` is dim, `ctx 12%` is bold.
  const blocks = {
    left: [
      { text: "~/dev/po-shell" },
      { text: "main" },
      { text: "📋 ready" },
    ],
    right: [
      { text: "\u001b[2mcache 90%\u001b[0m", keep: true },
      { text: "\u001b[1mctx 12%\u001b[0m", keep: true },
      { text: "flash" },
    ],
  };
  const width = 120;
  const line = footerLine(blocks, { width });
  // textWidth ignores escapes, so the line must be exactly `width` columns
  assert.equal(textWidth(line), width, `line is ${textWidth(line)} cols, expected ${width}`);
  // The line ends with the plain-text of the last right part (flush right).
  assert.ok(
    line.endsWith("flash"),
    `line should end with plain "flash", got: ${JSON.stringify(line.slice(-10))}`,
  );
  // Strip escapes and verify the visible portion matches the expected layout.
  const plainLine = stripAnsi(line);
  const expected = `${"~/dev/po-shell · main · 📋 ready"}${" ".repeat(
    Math.max(FOOTER_GAP, width - textWidth("~/dev/po-shell · main · 📋 ready") - textWidth("cache 90% · ctx 12% · flash")),
  )}${"cache 90% · ctx 12% · flash"}`;
  assert.equal(plainLine, expected);
});

test("footerLine with coloured parts never compact what fits", () => {
  // Narrow width that still fits all parts (escapes add bytes but no visible columns)
  const blocks = {
    left: [{ text: "proj" }],
    right: [{ text: "\u001b[2mv\u001b[0m" }],
  };
  const line = footerLine(blocks, { width: 40 });
  assert.equal(textWidth(line), 40);
  assert.ok(stripAnsi(line).includes("proj"));
  assert.ok(stripAnsi(line).includes("v"));
});

test("footerLine puts the project left and the model right", () => {
  const line = footerLine(footerBlocks(), { width: 120 });
  assert.equal(line, spaced(120, WIDE, MODEL));
  assert.equal(textWidth(line), 120);
  assert.ok(line.startsWith(WIDE));
  assert.ok(line.endsWith(MODEL));

  const wide = footerLine(footerBlocks(), { width: 200 });
  assert.equal(textWidth(wide), 200);
  assert.ok(wide.endsWith(MODEL));
});

test("footerLine without a width or without blocks stays plain", () => {
  assert.equal(footerLine(footerBlocks()), `${WIDE}${" ".repeat(FOOTER_GAP)}${MODEL}`);
  assert.equal(footerLine({}, { width: 80 }), "");
  assert.equal(footerLine({ left: [{ text: "" }] }, { width: 80 }), "");
});

test("footerLine compacts both blocks before dropping anything", () => {
  const line = footerLine(footerBlocks(), { width: 64 });
  assert.equal(line, spaced(64, COMPACT_LEFT, COMPACT));
  assert.equal(textWidth(line), 64);
});

test("footerLine drops the project before the model and never the credits", () => {
  const narrow = footerLine(footerBlocks(), { width: 40 });
  assert.equal(narrow, spaced(40, "📋 ready", COMPACT));
  assert.ok(!narrow.includes("main"));

  const tiny = footerLine(footerBlocks(), { width: 28 });
  assert.equal(tiny, `${" ".repeat(28 - textWidth(COMPACT))}${COMPACT}`);
  assert.equal(textWidth(tiny), 28);
  assert.ok(tiny.startsWith(" "));

  const exact = footerLine(footerBlocks(), { width: textWidth(COMPACT) });
  assert.equal(exact, COMPACT);
});

test("footerLine cuts the model block, not the padding, when nothing fits", () => {
  const cut = footerLine(footerBlocks(), { width: 12 });
  assert.ok(textWidth(cut) <= 12);
  assert.ok(cut.startsWith("18.6"));
  assert.ok(cut.endsWith("…"));
});

test("panelRowTask leads with the number and the title, not the id", () => {
  const row = panelRowTask({
    id: "guard-de-contexto-mwvfpt33",
    number: 12,
    title: "Guard de contexto",
    phase: "ready",
    risk: "medium",
    next: "review the frozen diff",
    evidence: [{ kind: "checks" }, { kind: "review" }],
  });
  assert.equal(
    row,
    "📋 #12 · guard de contexto · ready · med · evidence 2 · next: review the frozen diff",
  );
  assert.equal(panelRowTask({ id: "x", phase: "planned" }), "📋 x · planned · evidence 0");
  assert.equal(panelRowTask({ id: "y", title: "Sin número" }), "📋 y · sin número · evidence 0");
  assert.equal(panelRowTask(null), "");
  assert.equal(panelRowTask({}), "");
});

test("panelRowChildren lists live children with elapsed and credits", () => {
  const row = panelRowChildren([
    { role: "worker", elapsedMs: 41_000, credits: 0.314 },
    { role: "explorer", elapsedMs: 12_000 },
  ]);
  assert.equal(row, "🤖 worker 41.0s · 0.31cr     🤖 explorer 12.0s · ·");
  assert.equal(panelRowChildren([]), "");
  assert.equal(panelRowChildren([{ elapsedMs: 1 }]), "");
});

test("panelRowEvidence says pass or fail, review and dirty files", () => {
  assert.equal(
    panelRowEvidence({ checks: { total: 185, failed: 0 }, review: { id: "mwvis2b5" }, dirty: 8 }),
    "✓ 185/185 · review mwvis2b5 · 8 files uncommitted",
  );
  assert.equal(panelRowEvidence({ checks: { total: 3, failed: 1 } }), "✗ 2/3");
  assert.equal(panelRowEvidence({ dirty: 1 }), "1 file uncommitted");
  assert.equal(panelRowEvidence({}), "");
});

test("panelRows hides a row that does not fit instead of cutting it", () => {
  const state = {
    task: { id: "guard-de-contexto-mwvfpt33", number: 3, phase: "ready", risk: "medium", evidence: [] },
    children: [{ role: "worker", elapsedMs: 41_000, credits: 0.31 }],
    checks: { total: 185, failed: 0 },
    dirty: 3,
  };
  assert.equal(panelRows(state, { width: 120 }).length, 3);

  // The task row is 33 columns and the evidence row is wider than 30: only the
  // child row survives, and it survives whole, not cut.
  const narrow = panelRows(state, { width: 30 });
  assert.deepEqual(narrow, ["🤖 worker 41.0s · 0.31cr"]);
  assert.equal(panelRows(state, { maxRows: 2 }).length, 2);
  assert.deepEqual(panelRows({}, { width: 80 }), []);
});

test("shouldShowPanel stays quiet in auto until something is wrong", () => {
  assert.equal(shouldShowPanel({ mode: "auto" }), false);
  assert.equal(shouldShowPanel({ mode: "auto", dirty: 0, contextLevel: "ok" }), false);
  assert.equal(shouldShowPanel({ mode: "off", children: [{ role: "worker" }] }), false);
  assert.equal(shouldShowPanel({ mode: "on" }), true);

  const triggers = [
    { children: [{ role: "worker" }] },
    { lastCheckFailed: true },
    { pendingHighPlan: true },
    { contextLevel: "warn" },
    { contextLevel: "delegate" },
    { dirty: 2 },
  ];
  for (const trigger of triggers) {
    assert.equal(shouldShowPanel({ mode: "auto", ...trigger }), true, JSON.stringify(trigger));
  }
});

test("panelRowEvidence does not repeat the review prefix", () => {
  assert.equal(
    panelRowEvidence({ checks: { total: 9, failed: 0 }, review: { id: "review-mwvis2b5" } }),
    "✓ 9/9 · review mwvis2b5",
  );
  assert.equal(panelRowEvidence({ review: { id: "mwvis2b5" } }), "review mwvis2b5");
});

/* ---------------------------- tool frame ---------------------------- */

/** A settled delegation: the report in the text, the cost in `details`. */
function delegateResult(overrides = {}) {
  return {
    content: [{ type: "text", text: "role: worker\nstatus: ok\nturns: 29" }],
    details: {
      role: "worker",
      status: "ok",
      turns: 29,
      ms: 139_000,
      credits: 1.39,
      model: "deepseek-v4-flash",
      tokens: 12_000,
      artifact: "~/.po-shell/artifacts/run.json",
      ...overrides,
    },
  };
}

function frameOf(name, args, result, options = {}) {
  return formatFrame(name, args, result, { cwd, width: 60, ...options });
}

test("formatFrame draws a two-line frame whose lines are the same width", () => {
  const frame = frameOf("edit", { path: "README.md", edits: [{ oldText: "a", newText: "a\nb" }] }, result("ok"));
  assert.equal(textWidth(frame.top.text), 60);
  assert.equal(textWidth(frame.bottom.text), 60);
  assert.ok(frame.top.text.startsWith("╭─ ~ edit · README.md  +2 −1 "));
  assert.ok(frame.top.text.endsWith("─╮"));
  assert.ok(frame.bottom.text.startsWith("╰"));
  assert.ok(frame.bottom.text.endsWith("╯"));
  // `applied` is the bottom; the `+2 −1` totals live in the top rule.
  assert.ok(frame.bottom.text.includes("applied"));
  assert.ok(!frame.bottom.text.includes("+2 −1"));
  assert.deepEqual(frame.body, []);
  assert.equal(frame.overflow, 0);
});

test("formatFrame puts the result in the bottom rule, not in a third line", () => {
  const frame = frameOf("bash", { command: "npm test" }, result("ok"), { durationMs: 12_000 });
  // The output is the body's job: the footer is only the outcome and its cost.
  assert.equal(frame.meta, "ok · 12.0s");
  assert.ok(frame.bottom.text.startsWith("╰─ ok · 12.0s "));
  assert.ok(!frame.bottom.text.includes("· ok"));
  assert.deepEqual(frame.extra, []);
  assert.equal(frame.body.length, 0);
  assert.equal(textWidth(frame.bottom.text), 60);
});

test("the hint is ctrl+o in both modes and only the expanded frame carries a body", () => {
  const collapsed = frameOf("bash", { command: "npm test" }, result("one\ntwo\nthree\nfour"));
  assert.ok(collapsed.top.text.includes(FRAME_HINT), "the collapsed frame names the key");
  assert.ok(!collapsed.top.text.includes("expand"), "the hint does not name the action");
  assert.ok(!collapsed.top.text.includes("collapse"));
  assert.deepEqual(collapsed.body, []);
  assert.equal(collapsed.overflow, 0);

  const expanded = frameOf("bash", { command: "npm test" }, result("one\ntwo\nthree\nfour"), {
    expanded: true,
  });
  assert.ok(expanded.top.text.includes(FRAME_HINT), "the expanded frame names the same key");
  assert.ok(!expanded.top.text.includes("expand"));
  assert.ok(!expanded.top.text.includes("collapse"));
  assert.equal(textWidth(expanded.top.text), 60);
  assert.equal(textWidth(expanded.bottom.text), 60);
});

test("formatFrame keeps the width exact in both modes", () => {
  for (const expanded of [false, true]) {
    const frame = frameOf("bash", { command: "npm test" }, result("a\nb\nc\nd"), { expanded });
    assert.equal(textWidth(frame.top.text), 60, `top at expanded=${expanded}`);
    assert.equal(textWidth(frame.bottom.text), 60, `bottom at expanded=${expanded}`);
    for (const row of frame.body) {
      assert.ok(textWidth(row.text) <= 60 - 6, `body row ${JSON.stringify(row.text)} overflows`);
    }
  }
});

test("the expanded body is every result line, cut to the inner width", () => {
  const ten = Array.from({ length: 10 }, (_, index) => `line ${index + 1}`).join("\n");
  const ok = frameOf("bash", { command: "npm test" }, result(ten), { expanded: true });
  // The full action rides first, then the result: everything the call was.
  assert.equal(ok.body.length, 11, "expanded does not stop at three lines");
  assert.equal(ok.overflow, 0);
  assert.equal(ok.body[0].text, "  $ shell · npm test");
  assert.deepEqual(
    ok.body.slice(1).map((row) => row.text),
    Array.from({ length: 10 }, (_, index) => `  line ${index + 1}`),
  );

  // A memory save is summarized from the call's args, not from the result: an
  // old row whose frozen result is one line expands to the same three lines a
  // new one gets.
  const oldRow = frameOf(
    "po_shell_memory",
    { action: "save", title: "lesson/old", what: "keep the frame narrow" },
    result("Memoria guardada: lesson-old"),
    { expanded: true },
  );
  assert.deepEqual(
    oldRow.body.map((row) => row.text),
    ["  Memoria guardada: lesson-old", "  lesson/old", "  keep the frame narrow"],
  );
  assert.equal(oldRow.overflow, 0);

  // Extra args beyond the ceiling do not make the body grow.
  const memory = frameOf(
    "po_shell_memory",
    { action: "save", title: "lesson/frame", what: "keep the frame narrow" },
    result("Memoria guardada: lesson/frame\nlesson/frame\nkeep the frame narrow\nand a fourth"),
    { expanded: true },
  );
  assert.equal(memory.body.length, 3, "the save sticks to three lines");
  assert.equal(memory.overflow, 0);

  // A failure shows the whole result too, head first, not only the tail.
  const failed = frameOf("bash", { command: "npm test" }, result(ten), { expanded: true, isError: true });
  assert.equal(failed.body.length, 11);
  assert.equal(failed.body[1].text, "  line 1");
  assert.equal(failed.overflow, 0);

  const short = frameOf("read", { path: "a.js" }, result("one\ntwo"), { expanded: true });
  assert.deepEqual(
    short.body.map((row) => row.text),
    ["  : read · a.js", "  one", "  two"],
  );
  assert.equal(short.overflow, 0);

  const wide = frameOf("bash", { command: "x" }, result(`before\n${"y".repeat(400)}\nafter`), {
    expanded: true,
  });
  assert.equal(wide.body.length, 4, "the call row rides on top of the result");
  for (const row of wide.body) {
    assert.ok(textWidth(row.text) <= 54, `body row ${textWidth(row.text)} cells is too wide`);
    assert.ok(row.text.startsWith("  "));
  }
  assert.ok(wide.body[2].text.endsWith("…"), "a line wider than the frame is cut, not wrapped");
});

test("the expanded frame shows the whole action line, wrapped and never cut", () => {
  const long = "npm run build:all con un comando lo bastante largo para no caber";
  const frame = frameOf("bash", { command: long }, result("ok"), { expanded: true });
  const callLines = frame.body
    .filter((row) => !row.text.startsWith("  ok"))
    .map((row) => row.text);
  // Rebuilt from the parts: every character, wrapped over lines, no ellipsis.
  assert.equal(callLines.map((t) => t.trim()).join(" "), `$ shell · ${long}`);
  assert.ok(!callLines.some((t) => t.includes("\u2026")), "the action is never cut");
  for (const row of callLines) {
    assert.ok(textWidth(row) <= 54, `call row ${textWidth(row)} cells is too wide`);
  }

  // Collapsed keeps its cut row and an empty body.
  const collapsed = frameOf("bash", { command: long }, result("ok"));
  assert.deepEqual(collapsed.body, []);

  // A save of memory already reads itself in the body: its row repeats nothing.
  const save = frameOf(
    "po_shell_memory",
    { action: "save", title: "lesson/once" },
    result("Memoria guardada: lesson-once"),
    { expanded: true },
  );
  assert.equal(save.body.length, 2, "key and title; the save row repeats nothing");
  assert.ok(!save.body.some((row) => row.text.includes("save ·")));
});

test("the expanded body stops at FRAME_BODY_MAX and counts the rest as +N lines", () => {
  const many = Array.from({ length: FRAME_BODY_MAX + 50 }, (_, index) => `l${index + 1}`).join("\n");
  const capped = frameOf("bash", { command: "cat big.log" }, result(many), { expanded: true });
  assert.equal(capped.body.length, FRAME_BODY_MAX + 1, "the call row rides on top of the body");
  assert.equal(capped.overflow, 50, "the rest is what the renderer shows as … +50 lines");
  assert.equal(capped.body[0].text, "  $ shell · cat big.log");
  assert.equal(capped.body[1].text, "  l1");
  assert.equal(capped.body.at(-1).text, `  l${FRAME_BODY_MAX}`);
});

test("the expanded edit body walks every hunk, not the first six source lines", () => {
  const frame = frameOf(
    "edit",
    {
      path: "src/a.js",
      edits: [
        { oldText: "one\ntwo", newText: "one\ntwo\nthree" },
        { oldText: "four", newText: "five" },
      ],
    },
    result("Applied 2 edit block(s)."),
    { expanded: true },
  );
  assert.deepEqual(
    frame.body.map((row) => row.text),
    [
      "  ~ edit · src/a.js  +4 −3",
      "  - one",
      "  - two",
      "  + one",
      "  + two",
      "  + three",
      "  - four",
      "  + five",
    ],
  );
  assert.equal(frame.meta, "applied");
  assert.ok(frame.bottom.text.includes("applied"));
  assert.ok(frame.top.text.includes("+4 −3"), "the totals stay in the top meta");
  assert.ok(!frame.bottom.text.includes("+4 −3"), "the bottom does not repeat the totals");
  assert.equal(frame.overflow, 0, "7 body lines after the call row and nothing left out");
  assert.ok(frame.body[0].text.startsWith("  ~ edit · src/a.js"));
  assert.ok(frame.body[1].text.startsWith("  - "));
  assert.ok(frame.body[3].text.startsWith("  + "));

  // Four hunks: the collapsed scrape would stop at six lines; expanded shows them all.
  const hunks = Array.from({ length: 4 }, (_, index) => ({
    oldText: `old ${index + 1}`,
    newText: `new ${index + 1}`,
  }));
  const whole = frameOf("edit", { path: "src/a.js", edits: hunks }, result("Applied 4 edit block(s)."), {
    expanded: true,
  });
  assert.equal(whole.body.length, 9, "two lines per hunk, all four hunks, plus the call row");
  assert.deepEqual(
    whole.body.slice(1).map((row) => row.text),
    hunks.flatMap((hunk) => [`  - ${hunk.oldText}`, `  + ${hunk.newText}`]),
  );
  assert.equal(whole.overflow, 0);
});

function everyToolResult() {
  return [
    ["bash", { command: "npm test" }, result("all good"), { durationMs: 1200 }],
    ["bash", { command: "npm test" }, result("boom\nCommand exited with code 2"), { isError: true }],
    ["read", { path: "src/a.js" }, result("a\nb\nc"), {}],
    ["edit", { path: "a.js", edits: [{ oldText: "a", newText: "b" }] }, result("ok"), {}],
    ["write", { path: "a.js", content: "a\nb" }, result("ok"), {}],
    ["grep", { pattern: "x" }, result("a:1"), {}],
    ["find", { pattern: "x" }, result(""), {}],
    ["ls", { path: "." }, result("a.js"), {}],
    ["po_shell_check", {}, result("PASS npm test (exit 0, 3ms)"), {}],
    ["po_shell_task", { action: "new" }, result("Tarea creada."), {}],
    ["po_shell_memory", { action: "search" }, result("3 memorias"), {}],
    ["po_shell_ask", { question: "¿Sigo?" }, result("Sí"), {}],
    ["po_shell_review", { action: "freeze" }, result("Review congelado: r1"), {}],
    ["po_shell_delegate", { role: "worker" }, result("role: worker\nstatus: ok\nturns: 4"), {}],
    ["web_fetch", { url: "https://example.com" }, result("title: Example"), {}],
  ];
}

test("no tool leaves the bottom rule empty", () => {
  for (const [name, args, res, options] of everyToolResult()) {
    const frame = formatFrame(name, args, res, { cwd, width: 100, ...options });
    assert.ok(frame.meta.length > 0, `${name} has no bottom line`);
    assert.match(frame.bottom.text, /^╰─ .+ /, `${name} bottom rule is a bare rule`);
    assert.equal(textWidth(frame.bottom.text), 100, `${name} bottom rule is not the frame width`);
    assert.notEqual(frame.meta, "✗ failed with no output");
  }
});

test("formatFrame drops the hint before cutting the subject, and still closes", () => {
  const long = { command: `sed -n 158,182p ${"docs/features/x.md".repeat(4)}` };
  const frame = frameOf("bash", long, null);
  const withHint = frameOf("bash", { command: "npm test" }, null);
  assert.ok(withHint.top.text.includes(FRAME_HINT), "a short row keeps the hint");
  assert.ok(!frame.top.text.includes(FRAME_HINT), "a long row loses the hint first");
  assert.ok(frame.top.text.includes("…"), "the subject is what gets cut");
  assert.equal(textWidth(frame.top.text), 60);
  assert.ok(frame.top.text.endsWith("─╮"));
});

test("formatFrame lists a failing bash's reasons from the top, below the frame", () => {
  const frame = frameOf("bash", { command: "npm test" }, result("boom\nline 2\nline 3"), { isError: true });
  // The reason lines are below the frame; the footer is only the outcome.
  assert.equal(frame.meta, "fail");
  assert.ok(frame.bottom.text.includes("fail"));
  assert.ok(!frame.bottom.text.includes("boom"));
  assert.deepEqual(
    frame.extra.map((row) => row.text),
    ["  boom", "  line 2"],
  );
});

test("formatFrame summarizes po-shell tools the same way formatResult did", () => {
  const frame = frameOf("po_shell_task", { action: "new", title: "Un título" }, result("Tarea creada.\ndetalle"));
  assert.equal(frame.meta, "Tarea creada. +1");
  assert.ok(frame.top.text.includes("# task · new · Un título"));
});

test("a finished delegation shows its credits in the footer, never in the top rule", () => {
  const frame = formatFrame("po_shell_delegate", { role: "worker", task: "Implementar U1" }, delegateResult(), {
    cwd,
    width: 100,
  });
  // The cost is a result: it rides the footer with the turns and the time.
  assert.equal(frame.meta, "ok · 1.39cr · 29 turns · 2m19s");
  assert.ok(frame.bottom.text.startsWith("╰─ ok · 1.39cr · 29 turns · 2m19s "));
  assert.ok(!frame.top.text.includes("cr"), "the top rule carries the call, not the cost");
  assert.ok(!("note" in frame), "the frame has no note field to carry a cost");
  const hint = frame.top.segments.at(-2);
  assert.equal(hint.kind, "hint");
  assert.equal(hint.text, ` ${FRAME_HINT} `);
  assert.equal(textWidth(frame.top.text), 100);
  assert.equal(textWidth(frame.bottom.text), 100);

  // The row no longer competes with a cost note, so the hint survives even narrow.
  const narrow = formatFrame("po_shell_delegate", { role: "worker", task: "Implementar U1" }, delegateResult(), {
    cwd,
    width: 60,
  });
  assert.ok(narrow.top.text.includes(FRAME_HINT));
  assert.ok(narrow.top.text.includes("Implementar U1"));
  assert.ok(!narrow.top.text.includes("1.39cr"));
  assert.equal(textWidth(narrow.top.text), 60);
});

test("a running delegation says running and invents no credits", () => {
  for (const running of [null, result("")]) {
    const frame = formatFrame("po_shell_delegate", { role: "worker", task: "Implementar U1" }, running, {
      cwd,
      width: 100,
    });
    assert.equal(frame.meta, "running…");
    assert.ok(frame.bottom.text.startsWith("╰─ running… "));
    assert.ok(!("note" in frame));
    assert.ok(!frame.top.text.includes("cr"), "no credits while it runs");
    assert.ok(frame.top.text.includes(FRAME_HINT));
    assert.equal(textWidth(frame.top.text), 100);
    assert.equal(textWidth(frame.bottom.text), 100);
  }
});

test("a delegation without a calculable cost says no cost in the footer, not a fake number", () => {
  const frame = formatFrame(
    "po_shell_delegate",
    { role: "worker", task: "Implementar U1" },
    delegateResult({ credits: null }),
    { cwd, width: 100 },
  );
  assert.equal(frame.meta, "ok · no cost · 29 turns · 2m19s");
  assert.ok(frame.bottom.text.includes("no cost"));
  assert.ok(!frame.top.text.includes("no cost"));
  assert.equal(textWidth(frame.top.text), 100);
  assert.equal(textWidth(frame.bottom.text), 100);
});

test("formatFrame survives a width below the minimum without throwing", () => {
  const frame = formatFrame("bash", { command: "x".repeat(200) }, null, { cwd, width: 4 });
  assert.ok(frame.top.text.length >= 2);
  assert.ok(frame.top.text.startsWith("╭"));
});

test("the isolation dialog explains itself or refuses to open", () => {
  const prompt = isolationPrompt({
    handle: "#12",
    reason: "El hijo toca el kernel y la migración, dos archivos con cambios sin commitear.\nSepararlo evita mezclar su trabajo con el tuyo.",
  });
  assert.ok(prompt.question.startsWith("El hijo toca el kernel"));
  assert.ok(prompt.question.includes(ISOLATION_PROTECTS));
  assert.ok(prompt.question.endsWith("Isolate #12 in a worktree?"));
  assert.deepEqual(prompt.options, ["Yes, isolate it in a worktree", "No, keep it in the tree"]);

  const back = isolationPrompt({ handle: "#12", reason: "x".repeat(ISOLATION_MIN_REASON), isolate: false });
  assert.ok(back.question.endsWith("Return #12 to the working tree?"));
  assert.deepEqual(back.options, ["Yes, back to the working tree", "No, keep it isolated"]);

  assert.throws(() => isolationPrompt({ handle: "#12", reason: "porque sí" }), /at least 20 characters/);
  assert.throws(() => isolationPrompt({ handle: "#12" }), /at least 20 characters/);
});

// The adapter is TypeScript and cannot be imported here (pi-tui lives in Pi's
// runtime), so a missing import only shows up at render time, where Pi swallows
// the exception and silently draws its own rows. This is the cheap guard: every
// name the extension takes from this module has to be imported.
test("the extension imports every minimal-ui name it uses", async () => {
  const fs = await import("node:fs");
  const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
  const extension = read("../extensions/po-shell.ts");
  const moduleText = read("../src/minimal-ui.js");
  const exported = [...moduleText.matchAll(/^export (?:function|const) (\w+)/gm)].map((m) => m[1]);
  const block = /import \{([^}]*)\} from "\.\.\/src\/minimal-ui\.js"/.exec(extension)?.[1] ?? "";
  const imported = new Set(block.split(",").map((name) => name.trim()).filter(Boolean));
  const missing = exported.filter(
    (name) => new RegExp(`\\b${name}\\b`).test(extension) && !imported.has(name),
  );
  assert.deepEqual(missing, [], `po-shell.ts uses ${missing.join(", ")} without importing it`);
});

/* ---------------------------- recency gate ---------------------------- */

test("createRecencyGate: first 60 IDs, last 50 are recent", () => {
  const gate = createRecencyGate(50, 500);
  for (let i = 1; i <= 60; i += 1) {
    gate.note(`id-${i}`);
  }
  // First 10 (seq 1-10) are NOT recent (outside the last 50)
  for (let i = 1; i <= 10; i += 1) {
    assert.equal(gate.recent(`id-${i}`), false, `id-${i} should not be recent`);
  }
  // Last 50 (seq 11-60) ARE recent
  for (let i = 11; i <= 60; i += 1) {
    assert.equal(gate.recent(`id-${i}`), true, `id-${i} should be recent`);
  }
});

test("createRecencyGate: repeated note() does not change sequence", () => {
  const gate = createRecencyGate(50, 500);
  gate.note("id-a");
  gate.note("id-a");
  gate.note("id-a");
  assert.equal(gate.recent("id-a"), true);
  // Adding a second ID
  gate.note("id-b");
  // id-a should still be in the last 50
  assert.equal(gate.recent("id-a"), true);
});

test("createRecencyGate: after 500+ notes, old IDs are pruned and recent() stays correct", () => {
  const gate = createRecencyGate(50, 500);
  // Prime with 500 IDs
  for (let i = 1; i <= 500; i += 1) {
    gate.note(`id-${i}`);
  }
  // Now note 501 more IDs (501..1001)
  for (let i = 501; i <= 1001; i += 1) {
    gate.note(`id-${i}`);
  }
  // The first ~50 IDs should have been pruned (evicted)
  assert.equal(gate.recent("id-1"), false, "id-1 should have been pruned");
  // IDs around the middle of the first batch
  assert.equal(gate.recent("id-100"), false, "id-100 should have been pruned");
  // The last 50 IDs (952..1001) should be recent
  for (let i = 952; i <= 1001; i += 1) {
    assert.equal(gate.recent(`id-${i}`), true, `id-${i} should be recent`);
  }
  // The boundary: id-951 should NOT be recent (it's the 51st from the end)
  assert.equal(gate.recent("id-951"), false, "id-951 should not be recent (51st from end)");
});

test("createRecencyGate: defaults to capacity 50, pruneAfter 500", () => {
  const gate = createRecencyGate();
  for (let i = 1; i <= 60; i += 1) {
    gate.note(`x-${i}`);
  }
  for (let i = 1; i <= 10; i += 1) {
    assert.equal(gate.recent(`x-${i}`), false);
  }
  for (let i = 11; i <= 60; i += 1) {
    assert.equal(gate.recent(`x-${i}`), true);
  }
});

test("createRecencyGate: recent() false for never-noted IDs", () => {
  const gate = createRecencyGate(50, 500);
  gate.note("id-a");
  assert.equal(gate.recent("id-b"), false);
  assert.equal(gate.recent(""), false);
});

/* -------------------------- frameBodyMax -------------------------- */

test("frameBodyMax returns the default (100) when env is absent or empty", () => {
  assert.equal(frameBodyMax({}), 100);
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "" }), 100);
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: undefined }), 100);
});

test("frameBodyMax parses a valid integer within range", () => {
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "600" }), 600);
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "10" }), 10);
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "4" }), 4);
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "1000" }), 1000);
});

test("frameBodyMax clamps below minimum to 4", () => {
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "2" }), 4);
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "0" }), 4);
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "-10" }), 4);
});

test("frameBodyMax clamps above maximum to 1000", () => {
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "2000" }), 1000);
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "99999" }), 1000);
});

test("frameBodyMax falls back to default on invalid values", () => {
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "abc" }), 100);
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "3.14" }), 4, "3 truncated then clamped to min 4");
  assert.equal(frameBodyMax({ PO_SHELL_FRAME_BODY_MAX: "  " }), 100);
});

/* ---------------------------- hintBlock ---------------------------- */

test("hintBlock draws a block with correct width", () => {
  const block = hintBlock("ok", "nothing to do", 40);
  // Every line is exactly `width` columns.
  for (const line of block.lines) {
    assert.equal(textWidth(line), 40, "line is exactly 40 columns");
  }
  assert.equal(block.lines.length, 3, "three lines: rule, text, rule");
  // text is the joined version; top/bottom are rule lines with role prefix.
  assert.ok(block.text.includes("nothing to do"));
  // Top line is a rule (has dashes).
  assert.ok(block.lines[0].includes("─"), "top line is a rule");
  assert.ok(block.lines[2].includes("─"), "bottom line is a rule");
});

test("hintBlock centers the text between horizontal rules", () => {
  const width = 40;
  const block = hintBlock("ok", "centered text", width);
  const bodyLines = block.lines.slice(1, -1);
  assert.ok(bodyLines.join(" ").includes("centered text"));
  // Top and bottom are plain horizontal rules — no role prefix.
  assert.ok(bodyLines[0] !== block.lines[0] && bodyLines[0] !== block.lines[2]);
  assert.ok(block.lines[0].startsWith("─"), "top line is a rule");
  assert.ok(block.lines[2].startsWith("─"), "bottom line is a rule");
});

test("hintBlock severity icon per level", () => {
  // Muted blocks show severity icons for all levels.
  const mutedOk = hintBlock("ok", "nothing to do", 30, { muted: true });
  assert.ok(mutedOk.lines[1].includes("✓"), "muted ok has checkmark");
  const mutedNotice = hintBlock("notice", "breathing room", 30, { muted: true });
  assert.ok(mutedNotice.lines[1].includes("ℹ"), "muted notice has info");
  const mutedWarn = hintBlock("warn", "compact soon", 30, { muted: true });
  assert.ok(mutedWarn.lines[1].includes("⚠"), "muted warn has warning");
  const mutedUrgent = hintBlock("urgent", "compact now", 30, { muted: true });
  assert.ok(mutedUrgent.lines[1].includes("⚠"), "muted urgent has warning");
  // Non-muted blocks only show ⚠ for warn/urgent.
  const nonMutedWarn = hintBlock("warn", "compact soon", 30, { muted: false });
  assert.ok(nonMutedWarn.lines[1].includes("⚠"), "non-muted warn has warning");
  const nonMutedUrgent = hintBlock("urgent", "compact now", 30, { muted: false });
  assert.ok(nonMutedUrgent.lines[1].includes("⚠"), "non-muted urgent has warning");
  const nonMutedOk = hintBlock("ok", "nothing to do", 30, { muted: false });
  assert.ok(!nonMutedOk.lines[1].includes("✓"), "non-muted ok has no icon prefix");
});

test("hintBlock muted variant is dimmer", () => {
  const muted = hintBlock("warn", "muted warning", 30, { muted: true });
  assert.equal(muted.muted, true);
  const bright = hintBlock("warn", "muted warning", 30, { muted: false });
  assert.equal(bright.muted, false);
  // Both muted and bright rules are plain dashes — no role prefix.
  // The extension applies theme.fg(role, line) per line itself.
  assert.ok(muted.lines[0].startsWith("─"), "muted top rule is plain dashes");
  // For short messages: body is at index 1, bottom rule at index 2.
  assert.ok(muted.lines[2].startsWith("─"), "muted bottom rule is plain dashes");
  assert.ok(bright.lines[0].startsWith("─"), "bright top rule is plain dashes");
  assert.ok(bright.lines[2].startsWith("─"), "bright bottom rule is plain dashes");
  // Both have the icon in body.
  assert.ok(muted.lines[1].includes("⚠"), "muted includes warn icon");
  assert.ok(bright.lines[1].includes("⚠"), "bright includes warn icon");
});

test("hintBlock handles wide text with clipping", () => {
  const wide = hintBlock("ok", "x".repeat(50), 40);
  assert.ok(wide.lines.length > 0, "renders even with very long text");
  assert.equal(textWidth(wide.lines[0]), 40, "top line stays at width");
  assert.equal(textWidth(wide.lines[1]), 40, "body line stays at width");
  assert.equal(textWidth(wide.lines[2]), 40, "bottom line stays at width");
});

test("hintBlock handles minimum width", () => {
  const narrow = hintBlock("ok", "ok", 10);
  assert.ok(narrow.lines.length > 0, "renders at minimum width");
  for (const line of narrow.lines) {
    assert.equal(textWidth(line), 10, `line at width 10: "${line}"`);
  }
});

test("hintBlock returns level and muted in shape", () => {
  const ok = hintBlock("ok", "msg", 30);
  assert.equal(ok.level, "ok");
  assert.equal(ok.muted, false);
  const warn = hintBlock("warn", "msg", 30, { muted: true });
  assert.equal(warn.level, "warn");
  assert.equal(warn.muted, true);
});

test("hintBlock each line is exactly width via textWidth", () => {
  for (const width of [20, 40, 60, 80]) {
    const block = hintBlock("warn", "check", width);
    for (let i = 0; i < block.lines.length; i++) {
      assert.equal(
        textWidth(block.lines[i]),
        width,
        `line ${i} at width ${width} is ${textWidth(block.lines[i])}`,
      );
    }
  }
});

/* ---------------------------- alertWidth ---------------------------- */

test("alertWidth returns clamped values", () => {
  assert.equal(alertWidth(100), 100);
  assert.equal(alertWidth(40), 40);
  assert.equal(alertWidth(300), ALERT_MAX_COLUMNS);
  assert.equal(alertWidth(0), 80);
  assert.equal(alertWidth(undefined), 80);
  assert.equal(alertWidth(10), ALERT_MIN_COLUMNS);
});

/* ---------------------------- hintBlock wrapping ---------------------------- */

test("hintBlock wraps long text on word boundaries", () => {
  const msg = "3 compactions · quality degrades · close the topic";
  const block = hintBlock("warn", msg, 40);
  // More than one body line (top rule + bottom rule + at least 2 body lines).
  assert.ok(block.lines.length > 3, "has multiple body lines");
  // Every line is exactly 40 columns.
  for (const line of block.lines) {
    assert.equal(textWidth(line), 40, `line is 40: "${line}"`);
  }
  // No ellipsis — text wrapped, nothing was clipped.
  for (const line of block.lines) {
    assert.ok(!line.includes("…"), `no ellipsis in line: "${line}"`);
  }
  // Concatenation of body words (excluding icon) equals original message words.
  const bodyLines = block.lines.slice(1, -1);
  const bodyWords = bodyLines.flatMap((l) => l.split(/\s+/).filter(Boolean)).filter((w) => w !== "⚠");
  const msgWords = msg.split(/\s+/);
  assert.deepEqual(bodyWords, msgWords, "body words match original");
});

test("hintBlock clips a single word wider than width", () => {
  const longWord = "x".repeat(50);
  const block = hintBlock("ok", longWord, 40);
  // Exactly one body line (the word can't be split).
  assert.equal(block.lines.length, 3, "three lines: rule, text, rule");
  // Body line content (stripped) ends with ellipsis.
  assert.ok(block.lines[1].trimEnd().endsWith("…"), "body line clipped with ellipsis");
  // Body line is exactly 40 columns.
  assert.equal(textWidth(block.lines[1]), 40, "body line is 40 columns");
});

test("hintBlock short message returns exactly three lines", () => {
  const block = hintBlock("warn", "compact soon", 40);
  assert.equal(block.lines.length, 3, "three lines: rule, text, rule");
  for (const line of block.lines) {
    assert.equal(textWidth(line), 40, "line is exactly 40 columns");
  }
});

test("hintBlock with empty or whitespace-only text still returns three lines", () => {
  // Empty string: no words, so bodyLines stays empty → must push one empty body line.
  const blockEmpty = hintBlock("warn", "", 40);
  assert.equal(blockEmpty.lines.length, 3, "three lines: rule, empty body, rule");
  for (const line of blockEmpty.lines) {
    assert.equal(textWidth(line), 40, "line is exactly 40 columns");
  }
  assert.equal(blockEmpty.lines[1], "".padEnd(40, " "), "middle body line is blank (space-padded)");

  // Whitespace-only string: same behaviour.
  const blockWhitespace = hintBlock("warn", "   ", 40);
  assert.equal(blockWhitespace.lines.length, 3, "three lines: rule, empty body, rule");
  for (const line of blockWhitespace.lines) {
    assert.equal(textWidth(line), 40, "line is exactly 40 columns");
  }

  // width 0: no throw, still 3 lines.
  const blockZero = hintBlock("warn", "x", 0);
  assert.equal(blockZero.lines.length, 3, "three lines even when width is 0");
});
