---
type: feature
status: active
---

# Feature: el protocolo rutea sin crecer

Risk: medium

## Outcome

Que el protocolo siga siendo la única regla siempre-presente y aun así diga cuándo **no** crear
tarea, qué hacer ante un fallo técnico y adónde ir para lo situacional. Lo que no se necesita leer
en el primer turno vive en `skills/po-shell-workflow/references/`, con un puntero nombrado.

## Pain

`prompts/po-shell-protocol.md` está en 7.638 B de un techo de 7.700 B: no entra una regla nueva. Y le
faltan tres cosas que hoy se resuelven por intuición del modelo:

- "Substantial work" nunca se define, así que hay ceremonia de más en cambios de tres líneas y de
  menos en uno de trescientos.
- No hay tabla de "fallo técnico no es veredicto": tras un timeout o un contexto excedido el agente
  no sabe si reintentar, rodear el bloqueo o parar.
- Las reglas de ruteo (incidente de cwd/worktree, batchear llamadas, cierre de turno esperando un
  hijo, preguntas cerradas) no están escritas en ningún lado.

## Specs

- **S1 Mover, no cortar.** `## Temporary files`, `## Recovery` y `## Checklist` salen del protocolo a
  referencias, con un puntero que las nombra; ningún contenido se pierde.
- **S2 Techos.** El protocolo baja su techo en `test/prompt-budget.test.js` a lo que mida después de
  la mudanza; la skill y sus referencias suben el suyo en la misma medida.
- **S3 Always-on mínimo.** Al protocolo sólo entran la definición de trabajo sustancial (Task Size) y
  la tabla de fallo técnico.
- **S4 Routing.** Las cuatro reglas de ruteo viven en un `routing.md` nuevo bajo
  `skills/po-shell-workflow/references/`, con un puntero desde el protocolo.
- **S5 Contrato.** `test/protocol-contract.test.js` fija las secciones nuevas y que el protocolo
  nombre cada referencia que lo extiende, para que una edición futura no las borre en silencio.

## Units

- U1 — mudanza y techos (S1, S2, D2). Ruta: el orquestador escribe `prompts/` y `skills/`; el
  test de presupuesto es código y va por un worker con superficie `test/prompt-budget.test.js`.
- U2 — Task Size y tabla de fallo técnico en el protocolo (S3). Ruta: orquestador.
- U3 — `routing.md` con las cuatro reglas y el puntero (S4). Ruta: orquestador.
- U4 — contrato de secciones (S5, D2). Ruta: worker con superficie `test/protocol-contract.test.js`.

## Decisions

- D2 — T-A3: el protocolo se mantiene capado. `Temporary files`, `Recovery` y `Checklist` se mudan a `skills/po-shell-workflow/references/` con un puntero nombrado, en vez de subir el techo y aceptar ~1 KB más por sesión en todas las sesiones. Elegido por el humano sobre la alternativa de subir el techo.
