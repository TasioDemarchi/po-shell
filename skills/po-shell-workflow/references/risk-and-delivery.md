# Risk, delivery and lifecycle (read on demand)

Detail for the `po-shell-workflow` skill. The protocol (`prompts/po-shell-protocol.md`) owns the flow;
this adds the operational detail.

## Before touching code

1. `po_shell_status` to see the active task.
2. If this is a new project without `PROJECT.md`, draft `PROJECT.md` first (goal, MVP, non-goals,
   stack, constraints) and ask for approval before creating a feature doc or code.
3. If there is no task and the change is substantial: `po_shell_task` with `action: "new"`, `title`,
   `risk`, `scope`, `out_of_scope`.
4. If the task exists: move it to `exploring` or `implementing`.
5. If it is substantial or multi-session, follow the `feature-doc` skill and create
   `docs/features/<slug>.md`. If it is small, do not create a feature doc.
6. `context_search` before re-deciding something that may already be recorded.
7. On resume, search memory first; if there is no hit or it is stale, read the feature doc.

## Risk rules (detail)

- A large refactor covered by tests may be `medium`, but split it into units.
- Add the risky paths declared by the project's `AGENTS.md`.
- If the change touches auth, payments, migrations, shared contracts or concurrency: `risk: "high"`.
- A task's risk only goes up. If the work turns out riskier, `po_shell_task` with `action: "update"`,
  `risk` and `risk_reason`: reaching `high` resets the approval, returns the task to `planned` and
  needs `action: "approve"` again. To work with less risk, open a new task.

## During work

- One unit of behavior at a time.
- Test first when a deterministic test is possible.
- If the task is `high`, save a concise plan in `po_shell_task`'s `plan` field, show a 5-10 line
  summary in chat, and use `po_shell_task` with `action: "approve"`; do not edit until the human
  approves. Do not ask for approval in chat: the `approve` selector is the approval, and it shows the
  saved plan - an empty plan is rejected.
- If the forecast exceeds ~400 lines: split into reviewable commits/units.

## Before saying "done"

1. `po_shell_task` -> `phase: "checking"`.
2. `po_shell_check` (without arguments uses the project's central config).
3. If it fails: fix and repeat. Do not report success without evidence.
4. If it passes: `phase: "ready"`.

## Before a risky delivery

1. `po_shell_review` with `action: "freeze"`.
2. Review the frozen `diff.patch`, not the live worktree.
3. If risk is `high`, ask for an independent reviewer (`po_shell_delegate` with `role: "reviewer"`).
4. One bounded correction. If it fails again, `po_shell_ask`.
5. You may commit to save state; push/PR are the human's decision.

## At close

- Task in the right phase, with a passing check that ran after the work started.
- Decisions captured with ids; memory saved if durable (`po_shell_memory`).
- `git status --short` shows no scratch; `po-shell integrity` passes if state was touched.
- `po_shell_memory` with `action: "save"`: What / Why / Where / Learned.
- `po_shell_task` -> `phase: "delivered"`.
- If something remains pending, write it in `next`.