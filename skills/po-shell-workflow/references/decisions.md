# Decisions (read on demand)

Detail for the `po-shell-workflow` skill.

The moment the human accepts, capture it: `po_shell_task action=decision` with one line, or let
`po_shell_ask` capture it for you. It becomes `D<n>` in the Decisions section of the feature doc, which
survives a compaction; the chat does not.

- **A proposal is not a decision.** Record what the human accepted, chose or dictated. A rejection is
  a decision too: descartado: X, porque Y.
- **Ask before deciding.** Put the reasoning in your reply and only the options in `po_shell_ask`,
  always with one that keeps the conversation open (the kernel appends keep analyzing if every
  option is a commitment). Pass `decision` with the line to record: picking an option captures it in
  the same turn.
- **One id per item.** A yes-to-everything over three proposals is three decisions, not one.
- **Say who decided.** `by: "agent"` when a plan already delegated the choice; the line reads
  (agente) and nobody re-litigates it later.

Do not wait for the end of the session, and do not batch them: what is not captured in the turn is
lost when the context is compacted.