---
type: feature
status: active
---

# Footer cache hit

## Goal

Show the session's prompt-cache hit rate permanently in the footer's right block
(`cache 99%`, next to the context-usage label), so a harness that breaks the
cacheable prefix is visible without opening `/usage`.

## Background

Prompt caching bills a cached read at ~0.1x input and is what makes long agent
sessions affordable and fast. The prefix (system prompt, tools, history) is only
cached while it stays byte-identical between requests; a harness that injects
changing content into the prefix pays full input every turn. The only way to
detect that is to measure the hit rate, and the only place a human looks at is
the footer.

## Decisions

- D2: the hit rate is always visible in the footer's right block
  (`cache 99%`, next to the context usage); the full detail stays in `/usage`.

## Design

- The orchestrator's per-message usage already arrives at the existing
  `message_end` handler in `extensions/po-shell.ts` (`message.usage` carries
  `input`, `cacheRead`, `cacheWrite`, the same fields `src/costs.js` reads).
- Aggregate the session's `cached` and `input` tokens there next to
  `sessionCredits` (undefined → hide the label; rendering starts with whatever
  the session has so far, same as credits).
- New `cacheLabel(hitRate)` in `src/minimal-ui.js`, next to `creditLabel` /
  `contextLabel`: chrome in English (`cache 99%`), `null`/no-data → omitted,
  compact form for narrow widths (`99%`), dim styling like the other labels.
- The footer composes it from `cacheHit()` (`src/stats.js`, already computes the
  share) plus the label; the footer's collapsible/part logic needs no change,
  only one more right-side block.
- Detail stays in `/usage` (`statsLines` already prints hit, reads and writes).

## Units

1. `cacheLabel()` in `src/minimal-ui.js` + tests in `test/minimal-ui.test.js`
   (D2: the id the kernel indexed when the human chose this display).
2. Session aggregation in the `message_end` handler and the right-block entry
   in `applyFooter` (`extensions/po-shell.ts`): the hit rate (D2) is always
   visible in the footer's right block.
3. TUI verification in a real pty (tmux + pi + capture-pane): label shows, no
   label before the first assistant turn, narrow width compacts.

## Non-goals

- No per-child/hit-rate reporting changes in the delegation flow.
- No TTL, 1-hour cache or breakpoints tuning: the provider and Pi own that.
- No new persistent ledger: the aggregate lives in the session like
  `sessionCredits`.
