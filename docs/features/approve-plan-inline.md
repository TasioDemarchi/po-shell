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

- En el slot de llamada (`renderCall`), para `po_shell_task` con `action: "approve"` y la herramienta
  todavía corriendo (`durationMs === undefined`), el cuerpo del marco se muestra **siempre**: la fila
  se auto-expande sola, sin el toggle global `ctrl+o`. El plan está delante mientras se decide, sin
  que el humano sepa que hay que apretar nada.
- La tarea se lee del estado en vivo (`getTask` por `args.id`, o la activa si no viene id), con una
  caché de 1 s: el render corre por frame y el archivo es el dueño del estado.
- Si la tarea no existe o no tiene plan, el cuerpo dice `(sin plan guardado)` — nunca callado.
- Cuando el resultado existe, manda el cuerpo del resultado (lo de siempre) y la fila vuelve a
  respetar el toggle global.
- El diálogo sigue compacto (título + resumen): leer es cosa del chat.

## Out of scope

- Cambiar el diálogo, el gate o las opciones.
- El cuerpo de otras tools mientras corren.

## Units

- [x] **U1 — El cuerpo en el slot de llamada.** `renderCall` de approve arma el marco con
      el resumen de la tarea vivo; caché de lectura de 1 s; fallback `(sin plan guardado)`. (D1)
- [x] **U2 — Auto-expansión solo para approve.** El cuerpo de approve corriendo se muestra sin el
      toggle global: la condición `expanded` sale de la rama. Ya logrado, la fila vuelve al toggle.
- [x] **U3 — Verificación en pty real.** Diálogo abierto, plan visible con `capture-pane`, sin
      apretar `ctrl+o`; verificada de nuevo en vivo por el jefe tras reiniciar (D2).

## Decisions

- D1 (#74) — El plan se lee en el chat, no en el diálogo; el diálogo queda compacto.
- D2 — Mientras el diálogo bloquea, la fila de approve se auto-expande sola: el plan se ve sin el
  toggle global ctrl+o; al aterrizar el resultado, la fila vuelve a respetar el toggle.
