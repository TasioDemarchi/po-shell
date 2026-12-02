---
type: feature
status: active
---

# Por qué el cache hit no supera ~87%

Risk: low

## Outcome

Explicado con datos (ledgers reales de `cost_events`, 1.308 turnos de tres
sesiones grandes) por qué el hit agregado de las sesiones de esta semana
quedó en 84–93% en vez de los ~99% celebrados en la referencia: es el
*comportamiento del harness*, no un bug — reproducible con tres números.

## Data

Dataset: `cost_events` en `~/.po-shell/context.db`, `source='chat'`,
`role='orchestrator'`. Tres sesiones de referencia (nov 28–30):

| Sesión | Turnos | Hit | Cold/compact (turnos / unc avg) | Normales (avg unc) |
|---|---|---|---|---|
| A (96.5%) | 526 | 96.5% | 11 turnos / 269k | 515 · 1.7k |
| B (92.6%) | 519 | 92.6% | 20 turnos / 134k | 499 · 4.3k |
| C (85.8%) | 526 | 85.8% | 26 turnos / 87k | 526 · 6.5k |

El uncached se parte en tres comidas: (1) turnos tras pausa >5 min que
rompen el TTL (17 pausas en la peor; cada revivir pago 200–340k uncached);
(2) turnos post-compact con el mismo costo de re-cache masivo; (3) la
cola per-turn de ~1–7k tokens (estado + directivas + el turno mismo).
El hallazgo que importa: **la media por turno normal varía 1.7k vs 6.5k
entre sesiones y explica buena parte de la diferencia de hit rate, al
lado del número de cold-turns**. La cola per-turn crece con el tamaño del
estado y con resultados de bash que cruzan el corte (toolResults avg 2.7k,
max 356k).

## Findings

1. **No es rompe del harness**: el prefijo (system prompt + tools +
   historial) no se reescribe entre turnos. Sin ninguna pausa ni
   compaction, sesiones largas batiendo 96%+ (sesión A) los turnos
   normales promedian 1.7k uncached, consistente con la cola per-turn.
2. **La fórmula del hit global**: `hit = cached/(cached+input)`. Cada
   revisita fría inyecta 200–340k uncached *para cada uno de esos
   turnos* y tira el promedio hacia abajo: 20 cold-turnos en una sesión
   de 500 ≈ −6–8 puntos de hit; la cola per-turn explican otros −1–3.
3. **87% en una semana con pausas, compacts y workers es esperado**;
   el 99% de la referencia promediar sesiones largas sin frías, no
   semanas enteras.
4. La sesión con más frías muestra el otro extremo imperfecto:
   varias pausas de 5–14 min *no* rompieron cache (turnos de 1–2k
   uncached) — el TTL sirve con margen hasta ~15 min en esta ventana.
5. La cola per-turn puede mejorar un poco (estado + directivas ~2.1k);
   pero el mayor gasto está en las frías y en toolResults gigantes que
   cruzan el corte — no en el harness per-turn.

## Decision

D4 (humano): documentar como expected behavior, no corregir — el harness
no rompe el prefijo; el hit baja por pausas/compacts y cola per-turn. El
trigger cache <90% del diseño D2 (ya implementado) queda como la señal
correcta: en régimen estable los turnos normales no bajan de ~96%; un
régimen que baja <90% persistente sí exige mirar.

## Follow-ups

- Medir #2 (turns de workers) con la misma lógica de ledger.
- El mejor número para mostrar en el footer es el hit de la *ventana
  reciente* (últimos N turnos), no el agregado histórico: sensibilidad
  la cambia por orden de magnitud.
