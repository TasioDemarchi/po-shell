import test from "node:test";
import assert from "node:assert/strict";
import {
  cacheHit,
  daysUntil,
  formatSpan,
  planLines,
  formatTokensShort,
  sessionMetrics,
  statsLines,
  evaluateHints,
  hintRows,
  hintAlert,
  hitRateRing,
  CTX_OK,
  CTX_NOTICE,
  CTX_WARN,
  CACHE_WARN,
  COMPACTION_WARN,
  COMPACTION_URGENT,
} from "../src/stats.js";

test("formatTokensShort switches unit by magnitude", () => {
  assert.equal(formatTokensShort(850), "850");
  assert.equal(formatTokensShort(412_000), "412k");
  assert.equal(formatTokensShort(9_100_000), "9.1M");
  assert.equal(formatTokensShort(0), "0");
});

test("formatSpan reads like a clock", () => {
  assert.equal(formatSpan(38_000), "38s");
  assert.equal(formatSpan(252_000), "4m12s");
  assert.equal(formatSpan(6_120_000), "1h 42m");
  assert.equal(formatSpan(0), "0s");
});

test("sessionMetrics counts assistant turns and tool results", () => {
  const metrics = sessionMetrics([
    { type: "message", timestamp: "2026-11-25T10:00:00.000Z", message: { role: "user" } },
    { type: "message", timestamp: "2026-11-25T10:01:00.000Z", message: { role: "assistant" } },
    { type: "message", timestamp: "2026-11-25T10:01:10.000Z", message: { role: "toolResult" } },
    { type: "message", timestamp: "2026-11-25T10:01:20.000Z", message: { role: "toolResult", isError: true } },
    { type: "thinking_level_change", timestamp: "2026-11-25T10:02:00.000Z" },
  ]);
  assert.equal(metrics.turns, 1);
  assert.equal(metrics.toolCalls, 2);
  assert.equal(metrics.failed, 1);
  assert.equal(metrics.ms, 120_000);
  assert.deepEqual(sessionMetrics(undefined), { ms: 0, turns: 0, toolCalls: 0, failed: 0 });
});

test("cacheHit is the share of the prompt that was cached", () => {
  assert.equal(cacheHit({ input: 10, cached: 90 }), 90);
  assert.equal(cacheHit({ input: 0, cached: 0 }), null);
  assert.equal(cacheHit({}), null);
});

function cost() {
  return {
    events: 14,
    credits: 18.62,
    unknownModels: 0,
    tokens: { input: 412_000, cached: 9_100_000, output: 38_000, cacheWrite: 0 },
    byRole: [
      { key: "orchestrator", credits: 16.52 },
      { key: "worker", credits: 2.1 },
    ],
    byModel: [
      { key: "deepseek-v4-flash", events: 12, credits: 0.9, tokens: { input: 100_000, cached: 200_000, output: 20_000 } },
      { key: "deepseek-v4-pro", events: 2, credits: 15.6, tokens: { input: 130_000, cached: 0, output: 0 } },
    ],
  };
}

test("statsLines prints the block the doc describes", () => {
  const lines = statsLines({
    session: { ms: 6_120_000, turns: 14, toolCalls: 96, failed: 2 },
    cost: cost(),
  });
  assert.deepEqual(lines, [
    "session  1h 42m · 14 turns · 96 tool calls · 2 failed",
    "spent    18.6cr  (orchestrator 16.5cr · subagents 2.10cr)",
    "tokens   in 412k · out 38k · cache R 9.1M (95.7% hit) · W 0",
    "models   deepseek-v4-flash  12 turns · 320k · 0.90cr",
    "         deepseek-v4-pro  2 turns · 130k · 15.6cr",
  ]);
});

test("statsLines has no task row: it is not what /usage is asked", () => {
  const lines = statsLines({
    session: { ms: 1000, turns: 1, toolCalls: 0, failed: 0 },
    cost: cost(),
    task: { id: "x", number: 1, title: "a task with a very long title", risk: "high", evidence: [] },
  });
  assert.ok(!lines.some((line) => line.startsWith("task")));
  assert.equal(lines.length, 5);
});

test("statsLines degrades without a session, costs or task", () => {
  assert.deepEqual(statsLines({}), []);
  assert.deepEqual(statsLines({ cost: { events: 0 } }), []);
  assert.deepEqual(
    statsLines({ scope: "project", cost: { ...cost(), unknownModels: 2 }, models: 1 }),
    [
      "spent    18.6cr  (orchestrator 16.5cr · subagents 2.10cr) · 2 unpriced",
      "tokens   in 412k · out 38k · cache R 9.1M (95.7% hit) · W 0",
      "models   deepseek-v4-flash  12 turns · 320k · 0.90cr",
    ],
  );
});

const usage = {
  ok: true,
  remaining: 6389.4,
  used: 610.8,
  requests: 5831,
  tokens: 1_479_772_424,
  periodEnd: "2026-12-13T20:50:03Z",
  frozen: false,
  packCredits: 0,
  byModel: [
    { model: "deepseek-v4-flash", credits: 460.7, tokens: 1_148_528_426, requests: 10872 },
    { model: "deepseek-v4-pro", credits: 94.1, tokens: 4_570_799, requests: 184 },
    { model: "glm5.3-flash", credits: 10.7, tokens: 263_913_639, requests: 4107 },
  ],
};

test("daysUntil rounds up and never goes negative", () => {
  assert.equal(daysUntil("2026-12-13T20:50:03Z", new Date("2026-11-25T12:00:00Z")), 19);
  assert.equal(daysUntil("2026-11-20T00:00:00Z", new Date("2026-11-25T00:00:00Z")), 0);
  assert.equal(daysUntil("nope"), null);
});

test("planLines shows what is left, when it renews and who ate the period", () => {
  const lines = planLines(usage, { now: new Date("2026-11-25T12:00:00Z") });
  assert.deepEqual(lines, [
    "plan     6389.4cr left · renews (19d)",
    "period   610.8cr · 5831 requests · 1.48B tokens",
    "models   deepseek-v4-flash  81.5% · 1.15B t · 10872 req",
    "         deepseek-v4-pro  16.6% · 4.6M t · 184 req",
    "         glm5.3-flash  1.9% · 263.9M t · 4107 req",
  ]);
});

test("planLines flags a frozen plan and extra packs", () => {
  const lines = planLines({ ...usage, frozen: true, packCredits: 500 }, { now: new Date("2026-11-25T12:00:00Z") });
  assert.equal(lines[0], "plan     6389.4cr left · renews (19d) · +500.0cr pack · frozen");
});

test("planLines says why it has no numbers", () => {
  assert.deepEqual(planLines({ ok: false, reason: "no Nan credentials" }), [
    "plan     unavailable (no Nan credentials)",
  ]);
  assert.deepEqual(planLines(null), ["plan     unavailable (unknown)"]);
});

/* ---------------------------- thresholds ---------------------------- */

test("thresholds export correct values", () => {
  assert.equal(CTX_OK, 30);
  assert.equal(CTX_NOTICE, 50);
  assert.equal(CTX_WARN, 70);
  assert.equal(CACHE_WARN, 90);
  assert.equal(COMPACTION_WARN, 3);
  assert.equal(COMPACTION_URGENT, 5);
});

/* ---------------------------- evaluateHints ---------------------------- */

test("evaluateHints returns ok for all signals when nothing is wrong", () => {
  const result = evaluateHints({ ctxPercent: 0, cacheStats: { cached: 0, input: 0 }, compactionCount: 0 });
  assert.equal(result.ctx.level, "ok");
  assert.equal(result.ctx.text, "nothing to do");
  assert.equal(result.cache.level, "ok");
  assert.equal(result.cache.text, "nothing to do");
  assert.equal(result.compaction.level, "ok");
  assert.equal(result.compaction.text, "nothing to do");
});

test("evaluateHints context: green below 30%, blue 30-50, yellow 50-70, red >=70", () => {
  assert.equal(evaluateHints({ ctxPercent: 0, cacheStats: { cached: 0, input: 0 }, compactionCount: 0 }).ctx.level, "ok");
  assert.equal(evaluateHints({ ctxPercent: 29, cacheStats: { cached: 0, input: 0 }, compactionCount: 0 }).ctx.level, "ok");
  assert.equal(evaluateHints({ ctxPercent: 30, cacheStats: { cached: 0, input: 0 }, compactionCount: 0 }).ctx.level, "notice");
  assert.equal(evaluateHints({ ctxPercent: 49, cacheStats: { cached: 0, input: 0 }, compactionCount: 0 }).ctx.level, "notice");
  assert.equal(evaluateHints({ ctxPercent: 50, cacheStats: { cached: 0, input: 0 }, compactionCount: 0 }).ctx.level, "warn");
  assert.equal(evaluateHints({ ctxPercent: 69, cacheStats: { cached: 0, input: 0 }, compactionCount: 0 }).ctx.level, "warn");
  assert.equal(evaluateHints({ ctxPercent: 70, cacheStats: { cached: 0, input: 0 }, compactionCount: 0 }).ctx.level, "urgent");
  assert.equal(evaluateHints({ ctxPercent: 100, cacheStats: { cached: 0, input: 0 }, compactionCount: 0 }).ctx.level, "urgent");
});

test("evaluateHints cache: ok when fully cached or no data", () => {
  assert.equal(evaluateHints({ ctxPercent: 0, cacheStats: { cached: 0, input: 0 }, compactionCount: 0 }).cache.level, "ok");
  assert.equal(evaluateHints({ ctxPercent: 0, cacheStats: { cached: 100, input: 0 }, compactionCount: 0 }).cache.level, "ok");
  assert.equal(evaluateHints({ ctxPercent: 0, cacheStats: { cached: 100, input: 1 }, compactionCount: 0 }).cache.level, "ok");
});

test("evaluateHints cache: warn when below 90% with 3+ stable turns", () => {
  const result = evaluateHints({
    ctxPercent: 0,
    cacheStats: { cached: 80, input: 20 },
    compactionCount: 0,
    recentRates: [95, 92, 85],
  });
  assert.equal(result.cache.level, "warn");
  assert.ok(result.cache.text.includes("90%"));
  assert.ok(result.cache.text.includes("invalidating"));
});

test("evaluateHints cache: ok below 90% with fewer than 3 turns", () => {
  const result = evaluateHints({
    ctxPercent: 0,
    cacheStats: { cached: 80, input: 20 },
    compactionCount: 0,
    recentRates: [],
  });
  assert.equal(result.cache.level, "ok");
});

test("evaluateHints cache: urgent when >=2 of recentRates below 80", () => {
  const result = evaluateHints({
    ctxPercent: 0,
    cacheStats: { cached: 70, input: 30 },
    compactionCount: 0,
    recentRates: [85, 70, 60],
  });
  assert.equal(result.cache.level, "urgent");
  assert.ok(result.cache.text.includes("repeated invalidation"));
});

test("evaluateHints cache: cold cache recovering", () => {
  const result = evaluateHints({
    ctxPercent: 0,
    cacheStats: { cached: 2, input: 100 },
    compactionCount: 0,
    recentRates: [95, 90, 88, 85, 70],
  });
  assert.equal(result.cache.level, "ok");
  assert.ok(result.cache.text.includes("cold cache"));
  assert.ok(result.cache.text.includes("recovering"));
});

test("evaluateHints cache: ok when 0 recentRates with low hit rate", () => {
  const result = evaluateHints({
    ctxPercent: 0,
    cacheStats: { cached: 10, input: 90 },
    compactionCount: 0,
    recentRates: [],
  });
  assert.equal(result.cache.level, "ok");
});

test("evaluateHints cache: ok when 100% (no input)", () => {
  const result = evaluateHints({ ctxPercent: 0, cacheStats: { cached: 1000, input: 0 }, compactionCount: 0 });
  assert.equal(result.cache.level, "ok");
});

test("evaluateHints compaction: ok below 3, warn 3-4, urgent >=5", () => {
  assert.equal(evaluateHints({ ctxPercent: 0, cacheStats: { cached: 0, input: 0 }, compactionCount: 0 }).compaction.level, "ok");
  assert.equal(evaluateHints({ ctxPercent: 0, cacheStats: { cached: 0, input: 0 }, compactionCount: 2 }).compaction.level, "ok");
  assert.equal(evaluateHints({ ctxPercent: 0, cacheStats: { cached: 0, input: 0 }, compactionCount: 3 }).compaction.level, "warn");
  assert.equal(evaluateHints({ ctxPercent: 0, cacheStats: { cached: 0, input: 0 }, compactionCount: 4 }).compaction.level, "warn");
  assert.equal(evaluateHints({ ctxPercent: 0, cacheStats: { cached: 0, input: 0 }, compactionCount: 5 }).compaction.level, "urgent");
  assert.equal(evaluateHints({ ctxPercent: 0, cacheStats: { cached: 0, input: 0 }, compactionCount: 10 }).compaction.level, "urgent");
});

test("evaluateHints returns all three signals at once", () => {
  const result = evaluateHints({
    ctxPercent: 65,
    cacheStats: { cached: 40, input: 60 },
    compactionCount: 3,
    recentRates: [95, 92, 85],
  });
  assert.equal(result.ctx.level, "warn");
  assert.equal(result.cache.level, "warn");
  assert.equal(result.compaction.level, "warn");
  assert.ok(result.ctx.text.includes("50%"));
  assert.ok(result.cache.text.includes("invalidating"));
  assert.ok(result.compaction.text.includes("3"));
});

/* ---------------------------- hitRateRing ---------------------------- */

test("hitRateRing tracks last N rates", () => {
  const ring = hitRateRing(3);
  ring.push(95);
  ring.push(80);
  ring.push(10);
  assert.deepEqual(ring.values(), [95, 80, 10]);
  // Evicts oldest when capacity reached.
  ring.push(50);
  assert.deepEqual(ring.values(), [80, 10, 50]);
});

test("hitRateRing handles zero and null gracefully", () => {
  const ring = hitRateRing(3);
  ring.push(0);
  ring.push(null);
  ring.push(undefined);
  assert.deepEqual(ring.values(), [0, 0, 0]);
});

/* ---------------------------- hintRows ---------------------------- */

test("hintRows returns three rows in context, cache, compact order", () => {
  const hints = evaluateHints({
    ctxPercent: 60,
    cacheStats: { cached: 80, input: 20 },
    compactionCount: 3,
    recentRates: [95, 92, 85],
  });
  const rows = hintRows(hints);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].level, "warn"); // ctx at 60 → warn
  assert.equal(rows[1].level, "warn"); // cache invalidating → warn
  assert.equal(rows[2].level, "warn"); // 3 compactions → warn
});

test("hintRows ok row starts with ✓, notice with ℹ, warn/urgent with ⚠", () => {
  const hints = evaluateHints({ ctxPercent: 0, cacheStats: { cached: 100, input: 0 }, compactionCount: 0 });
  const rows = hintRows(hints);
  assert.ok(rows[0].text.startsWith("✓ "), `context ok: ${rows[0].text}`);
  assert.ok(rows[1].text.startsWith("✓ "), `cache ok: ${rows[1].text}`);
  assert.ok(rows[2].text.startsWith("✓ "), `compact ok: ${rows[2].text}`);

  // notice
  const notice = evaluateHints({ ctxPercent: 40, cacheStats: { cached: 100, input: 0 }, compactionCount: 0 });
  const noticeRows = hintRows(notice);
  assert.ok(noticeRows[0].text.startsWith("ℹ "), `context notice: ${noticeRows[0].text}`);

  // warn – 3+ recent rates below 90% → cache warns
  const warn = evaluateHints({
    ctxPercent: 60,
    cacheStats: { cached: 80, input: 20 },
    compactionCount: 3,
    recentRates: [95, 92, 85],
  });
  const warnRows = hintRows(warn);
  assert.ok(warnRows[0].text.startsWith("⚠ "), `context warn: ${warnRows[0].text}`);
  assert.ok(warnRows[1].text.startsWith("⚠ "), `cache warn: ${warnRows[1].text}`);
  assert.ok(warnRows[2].text.startsWith("⚠ "), `compact warn: ${warnRows[2].text}`);

  // urgent
  const urgent = evaluateHints({
    ctxPercent: 80,
    cacheStats: { cached: 0, input: 100 },
    compactionCount: 6,
    recentRates: [70, 60],
  });
  const urgentRows = hintRows(urgent);
  assert.ok(urgentRows[0].text.startsWith("⚠ "), `context urgent: ${urgentRows[0].text}`);
  assert.ok(urgentRows[1].text.startsWith("⚠ "), `cache urgent: ${urgentRows[1].text}`);
  assert.ok(urgentRows[2].text.startsWith("⚠ "), `compact urgent: ${urgentRows[2].text}`);
});

test("hintRows aligns the message column across all three rows", () => {
  const hints = evaluateHints({
    ctxPercent: 60,
    cacheStats: { cached: 80, input: 20 },
    compactionCount: 3,
    recentRates: [95, 92, 85],
  });
  const rows = hintRows(hints);
  const texts = [hints.ctx.text, hints.cache.text, hints.compaction.text];
  // "icon space label(8) space" → the message always starts at the same column.
  rows.forEach((row, index) => {
    assert.equal(row.text.slice(11), texts[index], `row ${index}: "${row.text}"`);
  });
});

test("hintRows has no pre-drawn rules (no ─)", () => {
  const hints = evaluateHints({ ctxPercent: 60, cacheStats: { cached: 80, input: 20 }, compactionCount: 3, recentRates: [95, 92, 85] });
  const rows = hintRows(hints);
  for (const row of rows) {
    assert.ok(!row.text.includes("─"), `row contains rule character: ${row.text}`);
  }
});

test("hintRows has no ANSI escapes (color is a theme role)", () => {
  const hints = evaluateHints({ ctxPercent: 60, cacheStats: { cached: 80, input: 20 }, compactionCount: 3, recentRates: [95, 92, 85] });
  const rows = hintRows(hints);
  for (const row of rows) {
    assert.ok(!/\u001b\[/.test(row.text), `row contains escape: ${JSON.stringify(row.text)}`);
  }
});

/* ---------------------------- hintAlert ---------------------------- */

test("hintAlert fires on every escalation once: ok→notice", () => {
  let alerted = "ok";
  let r = hintAlert("notice", alerted);
  assert.equal(r.fire, true);
  assert.equal(r.alerted, "notice");
  alerted = r.alerted;

  // Same level does not fire again.
  r = hintAlert("notice", alerted);
  assert.equal(r.fire, false);
  assert.equal(r.alerted, "notice");
  alerted = r.alerted;

  r = hintAlert("notice", alerted);
  assert.equal(r.fire, false);
  assert.equal(r.alerted, "notice");
});

test("hintAlert fires on every escalation once: notice→warn→urgent", () => {
  let alerted = "ok";
  let r = hintAlert("warn", alerted);
  assert.equal(r.fire, true);
  assert.equal(r.alerted, "warn");
  alerted = r.alerted;

  r = hintAlert("warn", alerted);
  assert.equal(r.fire, false);
  alerted = r.alerted;

  r = hintAlert("urgent", alerted);
  assert.equal(r.fire, true);
  assert.equal(r.alerted, "urgent");
  alerted = r.alerted;
});

test("hintAlert full chain: ok→notice→warn→urgent all fire once", () => {
  let alerted = "ok";
  const sequence = ["notice", "warn", "urgent"];
  for (const level of sequence) {
    const r = hintAlert(level, alerted);
    assert.equal(r.fire, true, `escalation to ${level} should fire`);
    assert.equal(r.alerted, level);
    alerted = r.alerted;
  }
  // No more fires until a drop.
  for (const level of sequence) {
    const r = hintAlert(level, alerted);
    assert.equal(r.fire, false, `repeat ${level} should not fire`);
  }
});

test("hintAlert: drop re-arms the signal", () => {
  let alerted = "warn";
  // Drop to ok does not fire.
  let r = hintAlert("ok", alerted);
  assert.equal(r.fire, false);
  assert.equal(r.alerted, "ok");
  alerted = r.alerted;

  // Now climbing back from ok should fire.
  r = hintAlert("notice", alerted);
  assert.equal(r.fire, true);
  assert.equal(r.alerted, "notice");
  alerted = r.alerted;

  r = hintAlert("warn", alerted);
  assert.equal(r.fire, true);
  assert.equal(r.alerted, "warn");
});

test("hintAlert: drop straight to lower level never fires", () => {
  let alerted = "urgent";
  let r = hintAlert("ok", alerted);
  assert.equal(r.fire, false);
  assert.equal(r.alerted, "ok");
  alerted = r.alerted;

  r = hintAlert("notice", alerted);
  assert.equal(r.fire, true); // ok→notice fires because alerted is now ok
  assert.equal(r.alerted, "notice");
});

test("hintAlert: unknown levels count as ok", () => {
  let r = hintAlert("unknown_level", "ok");
  assert.equal(r.fire, false);
  assert.equal(r.alerted, "ok");

  r = hintAlert("ok", "unknown_level");
  assert.equal(r.fire, true);
  assert.equal(r.alerted, "ok");
});

test("hintAlert: default alerted is ok", () => {
  const r = hintAlert("notice");
  assert.equal(r.fire, true);
  assert.equal(r.alerted, "notice");
});
