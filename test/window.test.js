import test from "node:test";
import assert from "node:assert/strict";
import { WINDOW_MIN_COLUMNS, windowFrame, windowWidth } from "../src/window.js";

const texts = (rows) => rows.map((row) => row.text);

test("windowFrame draws a titled box around the body", () => {
  const rows = windowFrame({
    title: "plan",
    body: ["plan     6387.7cr left", "period   612.3cr"],
    hint: "esc close",
    width: 40,
  });
  assert.deepEqual(texts(rows), [
    `┌${"─".repeat(32)} plan ┐`,
    `│ ${"plan     6387.7cr left".padEnd(36)} │`,
    `│ ${"period   612.3cr".padEnd(36)} │`,
    `│ ${" ".repeat(36)} │`,
    `│ ${"esc close".padEnd(36)} │`,
    `└${"─".repeat(38)}┘`,
  ]);
  assert.equal(new Set(rows.map((row) => row.text.length)).size, 1, "every row is one width");
  assert.equal(rows.at(-1).kind, "border");
  assert.equal(rows.at(-2).kind, "hint");
});

test("windowFrame never cuts the title, and grows for it", () => {
  const rows = windowFrame({ title: "subscriptions of nan", body: [], width: 10 });
  assert.ok(rows[0].text.endsWith(" subscriptions of nan ┐"));
  assert.ok(rows[0].text.length > 10);
});

test("windowFrame truncates a long row instead of breaking the box", () => {
  const rows = windowFrame({ title: "usage", body: ["x".repeat(200)], width: 30 });
  for (const row of rows) assert.equal(row.text.length, 30);
  assert.ok(rows[1].text.includes("…"));
});

test("windowFrame without a title or hint still closes cleanly", () => {
  const rows = windowFrame({ body: ["a"], width: 20 });
  assert.equal(rows[0].text, "┌──────────────────┐");
  assert.equal(rows.at(-1).text, "└──────────────────┘");
  assert.equal(rows.length, 3);
  assert.deepEqual(windowFrame({}).length, 2);
});

test("windowWidth is the content, not the terminal", () => {
  const widest = "models   deepseek-v4-flash  75.6% · 760.6M t · 3640 req";
  assert.equal(windowWidth({ title: "plan", body: ["period   612.3cr", widest], hint: "esc close" }), widest.length + 4);
  // The title can be the longest row; the hint never wins against a body line.
  assert.equal(windowWidth({ title: "x".repeat(60) }), 64);
  assert.equal(windowWidth({}), WINDOW_MIN_COLUMNS + 4, "a short body is still a window");
  assert.equal(windowWidth({ body: ["a"] }), WINDOW_MIN_COLUMNS + 4);
  assert.equal(windowWidth({ min: 20 }), 24, "the floor is configurable");
});

test("windowFrame appends one body spacer before the hint row", () => {
  const rows = windowFrame({ title: "x", body: ["a", "b"], hint: "esc close", width: 30 });
  const bodyRows = rows.filter((row) => row.kind === "body");
  // One body row per input line, plus the empty spacer.
  assert.equal(bodyRows.length, 2 + 1, "body.length + 1 body rows");
  // The last body row is the spacer: nothing visible between the two vertical borders.
  const spacer = bodyRows.at(-1);
  assert.equal(spacer.text.slice(2, -2).trim(), "", "spacer inner is empty (all spaces)");
  // The spacer sits immediately before the hint row.
  const spacerIndex = rows.indexOf(spacer);
  const hintRow = rows.find((row) => row.kind === "hint");
  assert.equal(rows[spacerIndex + 1], hintRow, "spacer is directly before the hint row");
});

test("windowFrame at the needed width fits the content exactly", () => {
  const body = ["plan     6387.7cr left · renews (19d)", "period   612.3cr"];
  const width = windowWidth({ title: "plan", body, hint: "esc close" });
  const rows = windowFrame({ title: "plan", body, hint: "esc close", width });
  assert.equal(rows.length, 6);
  for (const row of rows) {
    assert.equal(row.text.length, width);
    assert.ok(!row.text.includes("…"), "nothing is cut when the box asks for what it needs");
  }
});
