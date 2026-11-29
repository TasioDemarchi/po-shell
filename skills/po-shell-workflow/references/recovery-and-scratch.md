# Recovery, backups and scratch (read on demand)

Detail for the `po-shell-workflow` skill.

## Temporary files

- Put throwaway scripts and test data under `PO_SHELL_TMP` (the runtime's `TMPDIR`), never in the repo.
- Subagents get their own scratch; the parent removes it. A child does not delete.
- Tests use `mktemp` outside the worktree.
- Before returning, check `git status --short`; no `tmp/`, `.tmp/`, caches or fixtures may remain.
- If a temporary test becomes durable, promote it to `test/` or `scripts/`.
- `po-shell scratch list` shows leftovers; `po-shell scratch clean` removes ended sessions.

## Before a risky state change

- If the change touches migrations, SQLite, backups, restore, reviews or `~/.po-shell`: run
  `po-shell backup` and `po-shell integrity` first.
- Do not delete `~/.po-shell`, task JSON, reviews or `context.db` to "fix" state.
- If `po-shell integrity` reports an ERROR: stop and follow `docs/recovery.md`.
- `po-shell restore` requires `--yes`; do not restore without an explicit human request.

## Recovery

- `po-shell integrity` is the first diagnostic.
- `po-shell integrity --fix` imports missing memory mirrors; it does not overwrite existing rows.
- `po-shell backup` includes state, SQLite snapshot, global memory and a Git bundle.
- Read `docs/recovery.md` before restoring or editing central state.
- After recovery: `po-shell integrity`, `po-shell status`, `po-shell index`, then run checks.