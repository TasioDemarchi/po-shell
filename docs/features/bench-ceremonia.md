---
type: feature
status: paused
---

# Feature: medir el costo de la regla (bench de ceremonia)

Risk: low

## Outcome

Un número propio para la pregunta "¿cuánto nos cuesta cada pieza de ceremonia del harness?": créditos,
turnos, tiempo y aceptación, por variante, sobre el mismo fixture. Con eso se decide qué regla vale lo
que pesa, como midió el jefe con su ceremonia (−32% del padre, −20% total, calidad plancha).

## Pain

Las reglas del protocolo y del skill se justifican hoy por intuición. El bench existente (`bench/`)
mide po-shell vs baseline, pero **no mide piezas de adentro**: no hay forma de saber cuánto cuesta la
tabla de riesgo, el checklist, la sección de memoria, o el gate de aprobación — ni cuáles sobran.

## Design

- **Variantes por corte de prosa**: el mensaje de la tarea es always-on; cambiar qué instrucciones
  entran cambia la variante. Cada variante es un `--append-system-prompt` distinto sobre el mismo
  fixture, sin tocar código:
  - `full`: protocolo + skill como hoy (8.969 B);
  - `lean`: solo base rule + riesgo + tools (lo que quedó del skill) — sin memoria, sin recovery,
    sin checklist;
  - `bare`: sin nada (baseline).
- **Créditos por modelo**: `creditsFor` (src/costs.js) ya convierte tokens a créditos con la tasa por
  modelo (`NAN_RATES`); un `qwen3.6` sin tasa conocida reporta `known: false` — el uso se reporta en
  tokens y créditos solo cuando la tasa existe. Para creditar al modelo que corre el bench hace falta
  agregar su tasa a `NAN_RATES` (o correr con un modelo ya numerado, como `qwen3.8-flash`).
- **Medición automática**: los events de la sesión ya registran tools y tokens; el reporte sale de
  `agents/run-*/meta.json` (rol, presupuesto, créditos) y del ledger de costos.
- **El hijo de apodo**: «el jefe» = gentle-shell, válido solo en este repo.

## Units

- [x] U1 — Los mensajes de variante (full / lean / bare) como archivos en `bench/prompts/`.
- [x] U2 — El andamiaje (mensajes de variante + plantilla de resultados). Las corridas son del humano: elegir tarea, aprobar la high y ejecutarlas con el modelo elegido. (D11)
- [x] U2b — Pausado (D12): no se corren las corridas; la medición queda para cuando haya señal real.
- [x] U2c — Cierre del experimento (D12) tareas × 3 variante × 2 repeticiones con un modelo numerado, anotando créditos,
  turnos, tiempo y aceptación en `bench/RESULTS.md`. El modelo sin tasa (`qwen3.6`) reporta
  `known: false`; elegir otro o pasar la tasa. (D11) 3 tareas × 3 variante × 2 repeticiones con un modelo numerado, anotando créditos,
  turnos, tiempo y aceptación en `bench/RESULTS.md`.
- [ ] U3 — El veredicto: qué piezas se quedan, cuáles bajan a referencia, con números.

## Out of scope

- Medir delegación (los subagentes ya se midieron en el análisis de turnos).
- Cambiar el harness durante la medición.

## Decisions

- D11 — El bench de ceremonia compara variantes de mensaje (full/lean/bare) sobre el mismo fixture;
  los créditos salen de `creditsFor` y requieren modelo con tasa conocida.
- D12 — El bench queda pausado, no eliminado: correr 18 sesiones es más ceremonia que el valor que
  puede devolver hoy. El andamiaje queda en `bench/prompts/` para retomar cuando haya una semana de
  uso real que dé la señal sin experimento.
- D12 — Dejar el bench de ceremonia pausado (no eliminado): las variantes full/lean/bare quedan en bench/prompts/ para cuando haya señal real, y se baja el ítem de PROJECT.md § Pendiente a § Pausado. La medición del costo de la ceremonia no se sigue por ahora.
