---
type: feature
status: active
---

# Feature: expandir todo sin congelar la sesión (cache, techo y 50 recientes)

Risk: medium

## Outcome

Con el toggle global `ctrl+o` en una sesión larga (511 tool results, ~11k líneas de resultados),
la terminal deja de ser lenta al escribir y scrollear. Tres palancas:

1. **A — Cache de frame.** `frameComponent` recalcula `formatFrame` + ANSI por frame y devuelve un
   componente nuevo cada vez: el diff de Pi no encuentra nada estable. Los docs de Pi lo piden
   explícito ("Cache expensive layout... clear that cache from `invalidate()`").
2. **B — Techo del cuerpo + ventana.** `FRAME_BODY_MAX` baja de 400 a 100 (configurable con
   `PO_SHELL_FRAME_BODY_MAX`); el resto se ve con `/output`, overlay nueva que lista los últimos
   resultados de tool y muestra el texto completo elegido con scroll.
3. **C — Expandir todo = las 50 más recientes.** Con el toggle global, solo las 50 filas más
   recientes se muestran expandidas; las anteriores quedan colapsadas por sí solas.

## Design

### A (cache)

- `frameComponent(build, key)` recibe una clave de caché: identidad del resultado y args (el
  renderer lo saca de `result`/`args`), width, expanded y la referencia del theme (el tema cambia a
  runtime y el ANSI depende de él).
- El componente usa `context.lastComponent`: si la clave coincide, devuelve el mismo render sin
  recomputar; `invalidate()` limpia. Capturas por `{ cwd, width, frame-object-identity, expanded }`.

### B (techo + `/output`) (D1: la ventana completa vive en `/output`, no en el transcript)

- `FRAME_BODY_MAX = 100` por defecto, sobreescrito con `PO_SHELL_FRAME_BODY_MAX` (4..1000).
- La línea de overflow sigue: `… +N lines`. Lo que Corta la B es `/output`: overlay con lista de
  los últimos 20 resultados (tool · primera línea · tamaño), enter abre un segundo overlay con el
  texto completo en `ScrollView`; esc cierra. Nada entra al transcript, nada al contexto del modelo.

### C (50 recientes) (D2)

- Registro de primera aparición de cada `toolCallId` en el render (map con secuencia incremental,
  podado a las últimas ~500 entradas); el orden de primer render es el orden del transcript.
- El toggle global expande solo las filas con secuencia en las últimas 50. La rama de auto-expansión
  de approve no se toca (es during-blocking y su propia regla).

## Verification

- `npm test`, `check`, `docs:check`.
- pty con sesión sintética (40 filas × 200 líneas): `ctrl+o` activo, escribir/scrollear fluido,
  contador de CPU antes/después, `/output` abriendo el texto completo de un resultado.

## Out of scope

- Virtualización del transcript (es de Pi, aguas arriba).
- El formato de las filas, colores, o la rama approve-inline.

## Units

- [ ] **U1 (A+C) — Cache y 50 recientes.** `frameComponent` con cache por clave y `lastComponent`;
      registro de recencia en `src/minimal-ui.js` (puro, testable) y gate en el renderer.
- [ ] **U2 (B) — Techo y `/output`.** `FRAME_BODY_MAX` configurable a 100; comando `/output` con
      lista y ventana scrollable; tests del techo y del parser de resultados.
- [ ] **U3 — Verificación pty.** Medición de CPU por tecla colapsado/expandido antes y después, y
      el flujo de `/output` en pty real.

## Decisions

- D1 — La ventana completa vive en `/output`, no en el transcript: el cuerpo lleva el techo, el
  visor completo es un overlay que no infla el buffer del transcript.
- D2 — Expandir todo afecta a las 50 filas más recientes: el toggle sigue existiendo pero su
  promesa con techo es 'lo último completo, lo viejo colapsado'.
