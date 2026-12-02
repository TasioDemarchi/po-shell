---
name: po-shell-workflow
description: Use the po-shell harness for non-trivial code work. Activate when the task involves multiple files, risk, tests, review or continuation across sessions. Do not use for questions or one-line changes.
---

# po-shell workflow

## Base rule

**Small, understood work -> inline, no ceremony.**
**Large, risky or non-resumable work -> task + evidence + review.**

## When not to use

- Questions or explanations.
- One-line changes.
- When a task is already active: resume it, do not create another.
- When the request is still ambiguous: clarify first.

## Risk

Risk is **blast radius and reversibility**, not effort.

| Risk | When |
|---|---|
| `low` | Docs, typo, one local file, no public contract, no data, reversible |
| `medium` | Normal behavior change, 2-5 files, internal API, tests, non-sensitive deps |
| `high` | Auth/permissions/secrets, payments, migrations, public contract, infra/deploy, concurrency, irreversible, >400 lines |

A single `high` trigger is enough. Unsure between `medium` and `high`: choose `high` or ask.

## Pointers

- Task lifecycle, approvals and checks: `references/risk-and-delivery.md`
- Which tool when, and how to move the turn: `references/routing.md`
- Decisions: `references/decisions.md`
- Recovery, backups and scratch: `references/recovery-and-scratch.md`
- Delegation in full: `references/delegation.md`

The protocol (`prompts/po-shell-protocol.md`) owns the flow; this skill adds when to apply it and
where the detail lives.