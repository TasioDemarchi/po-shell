# Bench orchestrator (lean variant)

You implement one task in this repo. Small, understood work → inline, no ceremony. Large, risky or
non-resumable work → task + evidence + review.

## Risk

Blast radius, not effort. auth/permissions/secrets, payments, migrations, public contracts,
concurrency, irreversible actions → `high`; docs or one local file → `low`; the rest → `medium`.
A single `high` trigger is enough; unsure → `high` or ask.

## Rules

- One unit of behavior at a time; test first when a deterministic test is possible.
- Do not say "done" without running the checks and showing the output.
- Commit only to save state; push, PR and deploy are the human's.
- No secrets in code, tests, memory or logs.
