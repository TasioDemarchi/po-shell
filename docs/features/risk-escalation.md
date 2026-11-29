---
type: feature
status: active
---

# Feature: el riesgo escala a mitad de task, nunca baja

Risk: high

## Outcome

Que una task que nació `medium` y a mitad de camino descubre que toca auth suba a `high` de verdad:
el kernel le re-arma la aprobación del plan, la devuelve a `planned` y no la deja implementar hasta
que el humano apruebe. El riesgo nunca baja: para trabajar con menos riesgo se abre otra task.

## Pain

`updateTask` ya acepta `risk`, pero no le pone reglas. Una task `medium` nace con
`planApproved: true`; si a mitad de la implementación el orquestador la sube a `high`, conserva esa
aprobación y sigue editando: el gate de high-risk queda salteado en silencio. En el otro sentido,
bajar `high` a `low` borra de un plumazo la aprobación y la review congelada que la task ya exigía.
El jefe resuelve lo mismo con su `escalate`: sube y nunca baja.

## Design

- **Monotónico por rango.** `low < medium < high`. `updateTask` acepta una suba y rechaza una baja
  con un error que manda a abrir otra task; el mismo riesgo es un no-op.
- **El motivo es obligatorio.** Una suba sin `risk_reason` se rechaza: el escalado es un ítem
  nombrado, no un cambio de campo.
- **Suba a `high` re-arma el gate.** El kernel fuerza `planApproved: false` y devuelve la task a
  `planned` (desde una fase viva) o la deja `blocked`; el humano tiene que aprobar el plan antes de
  volver a implementar. Aprobar el plan con `action: "approve"` es lo único que la desbloquea. Si el
  mismo patch pide otra fase (`ready`, `checking`, …) se rechaza en vez de descartarla en silencio.
- **Una task entregada no escala.** `delivered` es un cierre: se abre otra task.
- **Queda registrado.** Cada suba agrega `{from, to, reason, at}` a `riskEscalations` y un evento
  `task.risk_escalated`; el `next` avisa que el plan quedó pendiente.
- **El review ya toma el máximo.** `riskFor` compara el riesgo de la task con el inferido del diff y
  se queda con el mayor; no hace falta tocarlo.

## Units

- [x] **U1 — El kernel monotónico.** Rangos en `updateTask`, motivo obligatorio, `riskEscalations`,
      evento y re-arme de la aprobación al llegar a `high`; tests de suba, baja, sin motivo,
      `low → medium` en `implementing`, `high` re-armado y `delivered` rechazado. (D1)
- [x] **U2 — La tool lo expone.** `po_shell_task` acepta `risk_reason` en `action: "update"` y su
      descripción dice que el riesgo solo sube y que llegar a `high` re-arma la aprobación. (D1)

## Out of scope

- La gramática `Risk: item N` del jefe y su `assess escalate`: po-shell no tiene assess.
- Bajar el riesgo con motivo: descartado, se abre otra task.
- Reabrir una task `delivered` escalándola.

## Result

`updateTask` sube el riesgo y nunca lo baja: una suba sin `risk_reason` (≥8 caracteres) se rechaza,
la suba queda en `riskEscalations` y en el evento `task.risk_escalated` (recién después del write, así
un patch rechazado no deja evento), y llegar a `high` deja `planApproved: false` y la task en
`planned` (o `blocked` si ya lo estaba). `delivered` no escala. La tool pasó a `risk_reason` y su
descripción explica la regla. 12 tests nuevos en `test/kernel.test.js`; suite en 455/455.

## Decisions

- D1 — Escalado de riesgo a mitad de task: el riesgo solo sube (low→medium→high); al llegar a high la task vuelve a planned con planApproved=false y exige approve; bajar se rechaza y cada suba registra su motivo.
