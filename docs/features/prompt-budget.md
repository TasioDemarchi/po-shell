---
type: feature
status: active
---

# Feature: presupuesto de contexto con referencias lazy

Risk: medium

## Outcome

Que el texto siempre-presente del orquestador tenga un techo de bytes verificado por test (protocolo +
skill activo), y que el detalle del flujo viva en `references/` que el agente lee a demanda, como
hace gentle-shell. Menos bytes por sesión y una regla que impide volver a acumular.

## Pain

Hoy entran ~14,5 KB de instrucciones de flujo por sesión: protocolo (7,5 KB) más `SKILL.md` del
skill `po-shell-workflow` (7,0 KB), con solapamiento medido (decisiones 8/17 menciones, recovery
8/6, delegación 8/6). No hay techo: nada impide que crezcan. gentle-shell resuelve esto con un
núcleo de 6,6 KB con test que fija el techo en bytes (`tests/orchestrator-budget.test.ts`,
`BUDGET_BYTES = 9396`) y 13 referencias lazy con punteros con ruta; su tarea de dedup midió −32%
de costo del padre y −20% total sin regresión de calidad.

## Design

- **Techo con test**: `tests/prompt-budget.test.js` mide `Buffer.byteLength` de
  `prompts/po-shell-protocol.md` y `skills/po-shell-workflow/SKILL.md` y falla al superar el techo.
  Techo inicial: protocolo 7.700 B, skill 2.600 B (los números actuales menos margen).
- **Skill delgado**: el cuerpo queda con el activador, la regla base (small → inline / big → task),
  la tabla de riesgo compacta y punteros con ruta exacta a `references/*.md`. El detalle actual
  (fases paso a paso, decisiones en extenso, recovery, scratch, delegación) baja a
  `skills/po-shell-workflow/references/*.md`, que el agente lee solo cuando el flujo llega ahí.
- **El protocolo no se corta en este corte**: es el contrato global y ya quedó con dueño único tras
  D8. El techo lo congela para que no crezca.
- **Duplicados protocolo↔skill**: las secciones que el protocolo ya tiene salen del skill; el
  puntero reemplaza la repetición.

## Result

SKILL.md: 7.039 -> 1.445 B; referencias: risk-and-delivery 2.546, recovery-and-scratch 1.445,
decisions 1.140 (delegation.md ya existía, 2.313). Siempre-presente de flujo: protocolo 7.524 +
skill 1.445 = 8.969 B (antes 14.563). Surface skills/ habilitada para el orquestador (D10).

## Units

- [x] **U1 — El techo.** Test de presupuesto de bytes para los dos archivos siempre-presentes, con
      los números actuales como techo. (D9)
- [x] **U2 — La surface y el skill delgado.** `skills/` entra en `PARENT_WRITE_SURFACES` (el hijo no puede escribir `.md` y el contenido es prosa del harness). `SKILL.md` recortado con punteros; detalle movido a `references/` `SKILL.md` recortado con punteros; detalle movido a `references/`
      (`risk-and-delivery.md`, `recovery-and-scratch.md`, `decisions.md`, `delegation.md` ya existe).
      Medición de bytes antes/después. (D9, D10)

## Out of scope

- Cortar el protocolo (queda como está, con techo).
- Managed blocks con tags en `AGENTS.md` (no aplican: Pi no los filtra).
- Cambiar el comportamiento de la delegación o de las tools.

## Decisions

- D9 — Se copia el patrón de gentle-shell: techo de bytes con test para lo siempre-presente y
  detalle en referencias que se leen a demanda. El protocolo queda congelado en su tamaño actual; el
  skill baja a un cuerpo mínimo con punteros con ruta exacta.
- D10 — Ampliar las superficies del orquestador a skills/ para que pueda escribir los SKILL.md y sus references/ (prosa del propio harness), manteniendo bloqueados src/, extensions/, test/, bin/, scripts/ y templates/.
