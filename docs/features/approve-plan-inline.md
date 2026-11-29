---
type: feature
status: active
---

# Feature: el plan de approve se lee en la fila expandida mientras el diálogo está abierto

Risk: medium

## Outcome

Expandir la fila `# task · approve` con `ctrl+o` **mientras el diálogo de aprobación está abierto**
muestra el plan completo de la tarea, leído del estado en vivo. Hoy el cuerpo queda vacío en ese
momento: el resultado de la tool no existe hasta después de elegir, y leer el plan era imposible
justo cuando hay que decidir.

## Pain

El plan completo se puso en el resultado del approve (commit `9d3adb0`), pero el humano expande la
fila durante el diálogo — y ahí `renderResult` recibe `result = null`: cuerpo vacío. El plan solo
aparecía después de aprobar, cuando ya no sirve.

## Design

- En el slot de llamada (`renderCall`), para `po_shell_task` con `action: "approve"` y la fila
  expandida, el cuerpo del marco muestra `taskSummary(task)` con scope, plan, delegación y riesgo.
- La tarea se lee del estado en vivo (`getTask` por `args.id`, o la activa si no viene id), con una
  caché de 1 s: el render corre por frame y el archivo es el dueño del estado.
- Si la tarea no existe o no tiene plan, el cuerpo dice `(sin plan guardado)` — nunca callado.
- Cuando el resultado existe, manda el cuerpo del resultado (lo de siempre); el slot de llamada solo
  cubre la ventana en que el diálogo bloquea.
- El diálogo sigue compacto (título + resumen): leer es cosa del chat.

## Out of scope

- Cambiar el diálogo, el gate o las opciones.
- El cuerpo de otras tools mientras corren.

## Units

- [ ] **U1 — El cuerpo en el slot de llamada.** `renderCall` de approve expandido arma el marco con
      el resumen de la tarea vivo; caché de lectura de 1 s; fallback `(sin plan guardado)`.
- [ ] **U2 — Verificación en pty real.** Diálogo abierto, fila expandida, plan visible con
      `capture-pane`.

## Decisions

- (pendientes)
