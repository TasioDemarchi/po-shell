# Delegation, in full

The protocol says when to delegate. This file says how, and what the kernel refuses.

## Roles

| Role | Reads | Runs | Writes | Web | Turns / time |
|---|---|---|---|---|---|
| `explorer` | repo, `read_outside` prefixes, project memory | no | no | yes | 16 / 420 s |
| `worker` | repo and its scratch | yes, the mission's checks | only `surfaces` | no | 40 / 900 s |
| `reviewer` | repo and its scratch | yes, in a copy of the repo | no | no | 15 / 600 s |

`planner` does not exist: the plan is the orchestrator's, because only it has the user's words and
what was already tried.

## The mission

The kernel refuses an incomplete one (`validateMission`):

| Field | Required | What it is |
|---|---|---|
| `task` | always | the goal, at least 10 characters |
| `done` | always | the observable items that mean finished |
| `build_test` | worker, reviewer | the exact command that proves it |
| `surfaces` | worker | repo-relative paths or globs it may write |
| `context_files` | recommended | files to read first; the task's `feature_doc` is added by the kernel |
| `out_of_scope` | recommended | what not to touch or decide |
| `read_outside` | explorer only | prefixes it may read outside the repo |

`buildMission` assembles them into MISSION / CONTEXT / EDIT SURFACES / DONE WHEN / OUT OF SCOPE. The
kernel refuses an incomplete one and prints every problem at once.

## Reviewer admission (the boss's gate, gentle-shell#2478)

The `reviewer` is not launched on a hunch: `po_shell_delegate` **rejects** a reviewer delegation
unless the mission declares the risk with the boss's grammar — a line that starts with
`Risk: item N` (N 1-6, optional reason in parentheses) at the start of a line **or** a sentence,
not counting after `;` or `,` — **or** the active task has a feature doc. The rejection says to run
the change's focused test and suite inline instead, not to retry the launch, and never to add a
Risk line only to get the reviewer admitted.

The verdict is **per DONE WHEN item** (`met / unmet / unverified`) with probes derived from the
request, and a finding costs **one correction batch + one recheck of the blockers only**: never a
new full sweep. The reviewer is never weaker than the model that wrote the change (here:
`deepseek-v4-flash` reviewing what `qwen3.6` writes).

`buildMission` assembles them into MISSION / CONTEXT / EDIT SURFACES / DONE WHEN / OUT OF SCOPE. The
child has no `AGENTS.md` (`--no-context-files`) and no history: if the mission does not say it, the
child guesses.

## Budgets

The role sets the ceiling; the mission may ask for less, never more. No `max_turns` means the role
default, not unlimited.

## Result

- `status: ok` — the report is the child's own; verify it.
- `status: partial | turns_exceeded | budget_exceeded | timeout` — `partialReport`: last message, the
  progress notes, `git diff --stat`, and the warning that DONE WHEN was not confirmed. Read the diff.
- The full transcript is always in `~/.po-shell/projects/<id>/agents/<run>/`.

## Profiles and isolation

- `low` risk edits in place; `medium` and `high` delegate the writes. A `high` task without an
  approved plan cannot delegate at all.
- `po-shell task isolation worktree` (or `po_shell_task action=isolation` with a `reason`) gives the
  child its own branch and directory; the parent's tree never changes. Merging or discarding is the
  human's.
