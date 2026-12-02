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
  (`isProcessAlive`; EPERM significa vivo, no muerto — D1); al limpiarla, mata los PIDs registrados.
- Cerrarle bien la elegancia: los comandos de una sola vez no se registran;
  solo procesos desprendidos que sobreviven al bash que los creó.

## Lifecycle (D5, humano)

El kill al cerrar la sesión es la red final, no el reloj. Ciclo de vida
por proceso: **TTL 10 min, configurable, + renew** (elección agresiva
del humano para laptops con poca batería):

```
spawn (bash) → ledger {pid, cmd, startedAt, TTL 10m}
                ↓ reaper cada 2–5 min (en la extensión, como el scratch sweep)
    TTL vencido sin renew → kill + aviso
    task delivered → kill (los spawns mueren con su task)
    sesión cerrada → kill
```

- **Renew**: el agente llama `spawns renew <id>` mientras el proceso lo
  sea útil; nadie que lo renueve no muere. Un dev-server que la sesión
  usa durante toda la tarea se renueva explícitamente en cada tramo; el
  huérfano (nadie lo siguió usando) muere en su TTL.
- **Reaper**: periódico, cada 2–5 min, corriendo desde la extensión
  (mismo patrón que el sweep de scratch).
- **Visibilidad**: `po-shell spawns` lista los vivos con edad y TTL
  restante; el panel lo muestra.
- Comandos de una sola vez no se registran; solo desprendidos que
  sobreviven al bash que los creó.

## Non-goals

- No matar procesos fuera de la sesión (los del humano).
- No sandbox, no ptrace: advierte y registra (la invariant ya lo dice).

## Decisions

- D1 — Cerrar D5 antes del port: fix del probe EPERM, suite contra baseline real 26, po_shell_check, re-freeze y commit; después U4.
