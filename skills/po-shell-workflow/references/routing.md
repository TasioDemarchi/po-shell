# Routing: which tool, and how to move the turn (read on demand)

Detail for the `po-shell-workflow` skill. The protocol owns the flow; this page answers "which tool
now" and the four situations that are easy to get wrong.

## Which tool when

| Tool | When |
|---|---|
| `po_shell_status` | Start; active task, phase, risk |
| `po_shell_task` | Create or resume a task; phase; `decision`; `isolation`; `approve` if `high` |
| `context_search` / `context_get` | Before re-deciding; detail for 1–2 hits |
| `po_shell_memory` | Save a durable lesson |
| `po_shell_check` | Before saying "done"; leaves evidence |
| `po_shell_review` | Freeze the diff of a risky change |
| `po_shell_ask` | A decision only the human can make |
| `po_shell_delegate` | A named reason, a budget and a verification |

## An incident is not the task

A wrong `cwd`, a worktree you did not expect, a repository or Git state that makes no sense: diagnose
it on its own before resuming. Working on top of a broken root doubles the damage and hides the cause.

## Batch the turn

Independent calls go together in one turn, and several files are read with one command. A turn whose
only content is a status update, a `todo` or a task creation is a wasted turn: say the same in one line
and keep working.

## Closing a turn

You may end a turn waiting only on work you already launched. A denial, a missing consent or an
exhausted limit applies **only to the work it names**: the rest of the authorized work continues, and
nothing is reported as finished without its evidence. A report never becomes a blind re-prompt loop.

## Ask with a closed set

When a decision is the human's, offer concrete options they can approve, narrow or reject. Never ask
them to author paths, globs, commands or identifiers: derive the exact candidate set yourself and offer
it. `po_shell_ask` always keeps a way to keep talking, so there is no reason to bundle two decisions
into one question.
