---
type: feature
status: active
---

# Remedios del turns_exceeded (medición 78 runs)

Risk: medium

## Outcome

Los tres problemas confirmados por la medición
(`docs/features/worker-turns-exceeded.md`) con su fix en código:
explorers con techo corto para misión abierta, colgados sin turn_end
contados como exceeded, y el events cap que borra el inicio del
post-mortem. El cuarto remedio (misión quirúrgica) es un cambio de
protocolo, no de código: documentado aquí y en la lección.

## Changes

1. **Techo del explorer: 16 → 24 turnos** (`subagent-roles.js`). Los
   explorers de misión abierta necesitaron 17–18 turnos reales; 24 les
   da margen sin ampliar workers. El padre sigue pudiendo pedir menos
   (`roleBudgets` hace `Math.min`, el rol pone el techo).
2. **Status `stalled`** (`delegate.js`): si el child muere (close/SIGTERM
   del presupuesto) sin ningún `turn_end` registrado después del último
   `turn_start` — generación infinita — status `stalled` en vez de
   `turns_exceeded`. Señal distinta en meta.json y en el reporte: los
   colgados ya no ensucian la estadística de presupuestos.
3. **Events cap: head + tail** (`kernel.js saveAgentArtifact`): con
   `maxEvents=2000`, guardar los primeros 200 más los últimos 1800 con
   una línea marcadora `… N earlier events elided …` en el medio. El
   post-mortem de un colgado vuelve a tener el arranque (mission,
   primeros tools) además del final.
4. **Misión quirúrgica (protocolo, no código)**: regla explícita para el
   orquestador en `prompts/po-shell-protocol.md`: si una misión de
   worker tiene ≥3 objetivos o done items disjuntos, partirla: un
   worker por unidad. Basado en la ex-rate (≥3k chars → 63% exceeded).

## Non-goals

- No cambiar el mecanismo del kill (turno de reporte ya protegido).
- No tocar `roleBudgets`: el Math.min del padre sobre el techo del rol
  ya es correcto.
- Los 2 colgados reales (zn0, d9m) son generación infinita del proveedor:
  outside de este task.
