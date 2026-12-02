---
type: feature
status: active
---

# Turnos de subagentes: por qué se agotan (medición 78 runs)

Risk: low

## Outcome

El diagnóstico pedido (Urgente 2): de 78 runs con ledger completo
(`agents/*/meta.json` + `events.jsonl`), 27 terminaron `turns_exceeded`
(35%). La tasa se explica en tres patrones de falla distintos, con causas
y remedios diferentes — no es un solo bug del cálculo del padre.

## Data

Dataset: los 78 agentes de este proyecto con meta.json legible.

- OK (50): avg 62% del presupuesto usado. Exceeded (27): avg 103%.
- Los 27 terminaron con exit 143 (SIGTERM del kernel; 3 exit 0/1), y
  **ninguno llegó al timeout del rol** (ninguno ≥95% del timeout):
  el presupuesto que los tumba es siempre `maxTurns`, no el reloj.
- Correlación taskLen → ex-rate: <1k 33% · 1k-2k 26% · 2k-3k 41% ·
  ≥3k **63%**. Y 7 runs `ok` terminaron al 92–97% del presupuesto
  (casi-queda sin margen).

## Patrones de falla (los 27, por turn_start reales y tools)

1. **Genuinos (19/27)** — turn_start reales ≥ maxTurns, con tool calls
   en casi todos: el trabajo efectivamente necesitó más turnos del que
   el tope del rol dio. Incluye explorers 16/16 con 30–38 tool calls y
   reviewers 15/15 con 15–25. Detalle importante: el mecanismo ya
   protege el turno de reporte (mata en `turns > maxTurns`), de modo
   que el 41/40 es el hijo consumiendo el permiso del turno extra y
   siendo cortado *en medio* del reporte.
2. **Colgados sin turn_end (2/27)** — `zn0-luos`, `d9m-6vfb`: el
   events.jsonl (cap de 2000 líneas, solo conserva el final) muestra
   thinking/toolcall_delta interminable, 0 herramientas terminadas.
   El hijo entró en generación infinita; el padre lo mató por
   presupuesto. La pérdida del inicio del events es el cap
   (`maxEvents=2000`), no un bug del hijo.
3. **Cortados temprano (6/27)** — turn_start ≤ mitad del presupuesto
   pero matados igual: la misión fue abortada desde afuera (abort del
   padre/espera del humano), no es presupuesto.

## Lectura

El cálculo del padre es correcto (nota: los 41/40 son maxTurns+1 por el
diseño del turno-final). El principal problema es del padre en otra
parte: **misión demasiado ancha para el presupuesto del rol**,
más una deficiencia real de explorers: 16 turnos no alcanzan para
misiones de exploración abierta (30+ lecturas de 60 líneas).

## Remedios (candidatos para el task de implementación)

- Por pattern 1: acotar misiones antes de lanzarlas (regla ya escrita en
  la lección `el-hijo-no-administra-lo-que-no-ve`) y subir el techo de
  los explorers de misión abierta o partir en 2 explorers.
- Por pattern 2: detectar el no-turn_end (budget + kill sin reporte) y
  contarlo con status distinto (`stalled`) en vez de turnss_exceeded.
- Reporte del hijo: el events cap 2000 hace imposible post-mortem de los
  colgados — guardar los primeros N además de los últimos 2000.
