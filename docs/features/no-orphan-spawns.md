---
type: feature
status: active
---

# Los spawns de larga vida del agente no quedan huérfanos

Risk: low

## Problem

Una misión de debugging lanzó `tmux new-session -L psa -d` dos veces para
medir performance; el bash que los creó terminó, tmux se re-parentó a
systemd --user y las dos sesiones node dentro quedaron vivas 3 horas. Nadie
las mató: el scratch sweep del harness cubre el dir de la sesión, no los
procesos que un turno spawnneó adentro; y el proceso no está registrado en
ningún lado, así que ni el repo ni el estado central saben que existe.

## Decision

D3 — Registro + kill al cerrar la sesión: los spawns de larga vida que el
agente lance (tmux detached, daemons, servidores de prueba) se registran en
el ledger del scratch dir de la sesión, y el `sweepScratch` existente los
mata al terminar la sesión. Los procesos lanzados por el humano fuera del
agente no se tocan.

## Design sketch

- Detección: reconocedor léxico en el gate de bash (mismo patrón que
  `src/destructive.js`): patrones spawn (`tmux [-L x] new-session -d`,
  `nohup ... &`, `daemon`, `systemd-run`, servidores en background con `&`).
  No es sandbox: registra y avisa, no bloquea.
- Ledger: los PIDs registrados viven en el ledger del scratch dir de la
  sesión (le sumar `spawned: [{ pid, cmd, startedAt }]`).
- Kill en el sweep: `sweepScratch` ya sabe si la sesión está viva
  (`isProcessAlive`); al limpiarla, mata los PIDs registrados.
- Cerrarle bien la elegancia: los comandos de una sola vez no se registran;
  solo procesos desprendidos que sobreviven al bash que los creó.

## Non-goals

- No matar procesos fuera de la sesión (los del humano).
- No sandbox, no ptrace: advierte y registra (la invariant ya lo dice).
