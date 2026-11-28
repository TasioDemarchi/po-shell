---
type: feature
status: active
---

# Feature: el gate de `delivered` acepta la review de su task

Risk: high

## Outcome

Que una task `high` pueda pasar a `delivered` con **cualquier** review congelada de esa misma task,
aunque después se haya congelado otra de otra task, y que la review quede registrada en la task al
congelarla.

## Pain

El gate actual pide que la **última review del repo** sea de esa task (`latestReview(cwd)` en
`src/kernel.js:453`). Si entre la review y la entrega se congela otra (otra task, otro cambio), la
entrega se rechaza para siempre y no hay forma de destrabarla salvo re-congelar. Siete tasks `high`
están trabadas así (`PROJECT.md § Pendiente`).

## Design

- **Al congelar, la task recuerda su review**: `freezeReview` escribe `review: { id, hash, risk, at }`
  en la task activa, además del `meta.json` que ya escribe.
- **Al entregar, se busca la review de esa task**: un helper `reviewForTask(cwd, taskId)` recorre
  `reviews/*/meta.json` y devuelve la más nueva con ese `taskId`. El gate usa esa, no la última global.
- **Sin review de la task, sigue rechazando**: el invariante no se afloja, solo deja de depender del
  orden de las reviews del repo.
- **Sin exports nuevos de conveniencia**: `reviewForTask` se exporta porque los tests lo usan; el mapa
  generado se regenera.

## Units

- [x] **U1 — La review en la task.** `freezeReview` estampa `review` en la task activa y lo registra en
      el evento. Test: congelar deja el id/hash en la task. (D3)
- [x] **U2 — El gate por task.** `reviewForTask` y el gate de `delivered` lo usan; una review posterior
      de otra task ya no bloquea. Tests: (a) review de la misma task + otra más nueva → delivered pasa;
      (b) high sin review → sigue rechazando. (D3)

## Out of scope

- Cambiar cuándo hace falta review (sigue siendo solo `high`).
- Verificar que el hash de la review coincida con el árbol al entregar.
- Congelar reviews automáticamente.

## Decisions

- D3 — El gate de `delivered` deja de mirar la última review del repo y busca la última review **de
  esa task**; `freezeReview` además deja el id y el hash en la task para que la entrega no dependa del
  orden en que se congelaron otras.

## Reconciliación histórica (D4)

Cuatro tasks `high` quedaron `ready` con su trabajo ya en `main` y sin ninguna review propia: la
review se congeló bajo otra task y el gate viejo las bloqueó. No hay diff nuevo que congelar (el
trabajo está commiteado), así que la review no se puede producir retroactivamente sin inventarla.

La salida es explícita y auditada, no silenciosa: `updateTask` acepta `phase: "delivered"` con
`reconcile: { reason }` solo cuando la task está `ready`, es `high`, no tiene review y el motivo tiene
al menos 20 caracteres. Guarda `reconciled: { reason, at }` en la task y registra `task.reconciled`.
El camino normal no cambia: sin review y sin reconciliación, la entrega sigue rechazándose.

- [x] **U3 — La reconciliación.** `reconcile` en el gate de `delivered`, evento y tests: rechaza sin
  motivo, rechaza desde `implementing`, acepta desde `ready` y guarda el motivo. (D4)

- D4 — Las cuatro tasks históricas se cierran con una reconciliación registrada (motivo + prueba en
  archivos), because no existe una review de su task y fabricar una review de un diff que ya no está
  sería mentir sobre lo revisado.
