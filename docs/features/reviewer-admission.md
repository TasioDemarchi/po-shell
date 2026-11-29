---
type: feature
status: active
---

# Feature: el reviewer se admite con riesgo nombrado, como el jefe

Risk: high

## Outcome

Que el reviewer corra de verdad: admitido solo cuando la task declara un ítem de alto riesgo con la
gramática determinista (jefe §2478), con veredicto por ítem y un solo lote de corrección + recheck de
los bloqueos.

## Pain

En 55 delegaciones del proyecto corrieron 44 workers y 11 explorers: **cero reviewers**, frente a 32
reviews congeladas. La regla del protocolo ("verificación high-risk → reviewer") es prosa sin gatillo:
nadie la activa y el kernel no la aplica. Además el reviewer configurado (`glm5.3-flash`) es **más
débil que el worker** (`qwen3.6`), lo que rompe la regla del propio proyecto ("el reviewer nunca más
débil que el cambio que revisa") y desincentiva usarlo.

## Design

- **Admisión determinista (el gate del jefe):** `validateMission` valida antes de lanzar: una
  delegación `reviewer` requiere que el task de la misión declare el ítem de riesgo con la gramática
  estricta (`Risk: item N (razón)` al inicio de línea o de oración) **o** que la task activa tenga
  feature doc. Sin eso, se rechaza antes de
  lanzar con el mensaje que manda a correr los checks inline y prohíbe crear la línea solo para entrar.
- **El ítem de riesgo vive en la gramática `Risk: item N` de la misión misma**; no hay campo nuevo en
  `createTask`.
- **Veredicto por ítem**: el template de reviewer sube al `DONE WHEN` un veredicto **por ítem**
  (`met / unmet / unverified`), no un resumen. El puntero está en `prompts/subagents/reviewer.md`.
- **Un lote de corrección + recheck de los bloqueos**: regla de protocolo (skill § Before a risky
  delivery), no de kernel — el kernel no cuenta lotes, solo congelar + review.
- **Reviewer ≥ worker**: desde `roleBudgets` y la tabla de sugerencia en README, el reviewer pasa a
  `deepseek-v4-flash` en la config del proyecto. La regla por defecto (doc): si el worker es más caro,
  el reviewer no puede ser el flash más barato de la lista.

## Units

- [x] **U1 — El gate de admisión.** `validateMission` rechaza `role=reviewer` sin `Risk: item N` en el
      task ni feature doc en la task activa; tests de admitido y rechazado. (D13)
- [x] **U2 — El veredicto por ítem.** `prompts/subagents/reviewer.md` con veredicto por ítem del
      DONE WHEN y probes derivados del pedido. (D13)
- [x] **U3 — El modelo y la doc.** `config.json` del proyecto con reviewer `deepseek-v4-flash`;
      README y el skill § Delegation al día con la regla de admisión. (D13)

## Out of scope

- Escalado `escalate` a mitad de task (queda asociado a la creacción; se toma en otro corte).
- FTD (R1/R3) del jefe y native assess.
- Verificadores siempre: el freeze del kernel sigue siendo la primera línea.

## Result

Verificado en la suite: 32/32 en subagent-roles, 441/441 total. La gramática rechaza Risk: item 7,
risk en minúscula, y la mención tras ; o ,; admite lista y oración. La extensión pasa
hasFeatureDoc de la task activa. Config del proyecto: reviewer deepseek-v4-flash.

## Decisions

- D13 — Copiamos el gate de admisión del jefe: el reviewer solo se lanza con un ítem de riesgo nombrado
  (`Risk: item N`) o una task con feature doc, con veredicto por ítem y un único lote de corrección.
  El modelo del reviewer sube a uno no más débil que el worker.
