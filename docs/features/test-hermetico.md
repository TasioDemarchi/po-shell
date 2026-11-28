---
type: feature
status: active
---

# Feature: una suite de tests que no toca la red

Risk: medium

## Outcome

Que `npm test` (y cada archivo de test corrido suelto) use búsqueda léxica y nunca llame a la API
semántica de NaN: sin red, sin créditos, sin 429 de 60 requests/min y con el mismo resultado en
cualquier máquina.

## Pain

`npm test` exporta `PO_SHELL_SEMANTIC=off`, pero los tests de búsqueda arman su propio env con
`envFor(dir)` = `{ PO_SHELL_HOME, PO_SHELL_CONTEXT_DB }`. `semanticConfig(env)` mira solo ese objeto:
no ve el flag, cae en `providerConfig`, lee `~/.pi/agent/auth.json` y `models.json` reales, y cada
`searchContext` dispara `POST /embeddings` (+ `/rerank`) contra la API real.

Medido: `embedTexts(["hola"])` con el env real tarda 1270 ms; los tests de búsqueda tardan 2.5–3.2 s;
con `HOME` vacío los mismos tests pasan en ~10 ms. Una corrida completa multiplica búsquedas por 40
archivos en paralelo y supera los 60 requests/min de la key —el 429 que vimos durante el desarrollo,
sin ningún worker en paralelo—.

Efecto secundario: los 5 tests rojos del baseline no eran un bug de búsqueda. Con semántica activa
aparecen resultados que el FTS no encuentra (`returns no results for an unknown term`) y cambian los
conteos por tipo.

## Design

- **Los tests declaran su propio aislamiento**: el helper `envFor()` de los tests de búsqueda agrega
  `PO_SHELL_SEMANTIC: "off"` y `PI_CODING_AGENT_DIR` apuntando a un directorio temporal, así correr un
  archivo suelto tampoco lee credenciales reales. La suite deja de depender de `npm test`.
- **Sin capa extra en `semanticConfig`**: no se hace que caiga a `process.env` cuando el env inyectado
  es parcial. Eso cambiaría el significado de un env explícito (y los tests de `semanticConfig` tendrían
  que pasar `on` para seguir probando lo que probaban). Un env explícito debe alcanzar; el test lo
  completa.
- **Sin exports nuevos**: no cambia `docs/code-map.md`.

## Units

- [x] **U1 — El helper de los tests.** `envFor()` en `test/context.test.js`,
      `test/cross-project.test.js` y `test/global-memory.test.js` agrega `PO_SHELL_SEMANTIC: "off"` y
      `PI_CODING_AGENT_DIR` temporal. `test/search-cases.test.js` ya lo apaga y se revisa igual.
- [x] **U2 — La verificación.** `npm test` completo en verde con la key real presente, y
      `node --test test/context.test.js` suelto (sin el flag del npm script) también en verde. (D2)

## Out of scope

- Cambiar la semántica de la búsqueda o el ranking entre proyectos.
- Tocar la delegación o el worktree.
- Agregar un contador de RPM al harness (queda como pendiente propio si hace falta).

## Decisions

- D2 — El arreglo va en una sola capa, el helper de los tests: `PO_SHELL_SEMANTIC: "off"` y
  `PI_CODING_AGENT_DIR` temporal en `envFor()`. No se hace caer `semanticConfig` a `process.env` porque
  un env explícito tiene que poder apagar sin ambigüedad, y el fallback cambiaría el contrato de los
  tests de `semanticConfig`.
