---
type: feature
status: active
---

# Triggers visuales de cache y contexto a partir de investigación

Risk: low

## Outcome

Que el humano sepa qué hacer cuando mira el footer: cada señal visible
(`cache N%`, `ctx N%`, compactaciones acumuladas) queda mapeada a la acción
recomendada, con umbral, mensaje y fuente que la respalda. Incluye la práctica
de comunicación del usuario que sostiene esas señales.

## Sources (verified, full bodies fetched)

Las dos exploraciones delegadas chocaron con páginas JS-rendered; la lectura
final se hizo directo con `curl` (los dominios Mintlify sirven `.md` crudo) y
extracción del flight data de anthropic.com. Cada afirmación abajo es del
cuerpo real del documento citado:

- Anthropic, *Prompt caching* (platform.claude.com/docs/en/build-with-claude/
  prompt-caching.md): pricing y TTL; jerarquía `tools` → `system` → `messages`
  y tabla de invalidación; `tool_choice` y presencia/ausencia de imágenes
  invalidan; tracking con `cache_creation_input_tokens` /
  `cache_read_input_tokens`; mínimo cacheable por modelo (menores al mínimo no
  cachean y no avisan); prompts concurrentes no comparten cache hasta que la
  primera respuesta arranca.
- Claude Code (code.claude.com/docs/en/: prompt-caching.md, costs.md,
  model-config.md, context-window.md, troubleshooting.md, best-practices.md):
  cache por modelo (cambiar de modelo = turno completo sin cache); "elegí el
  modelo al arrancar la sesión y guardá `/compact` para cortes naturales entre
  tareas"; `/usage` muestra hit ratio + misses + *expected rebuild* (compaction
  o limpieza de tool results) + *warm/cold*; auto-compact window configurable,
  default ~967k de 1M (mín 100k); qué sobrevive a la compactación (reinyección
  de reglas y memoria desde disco, resumen de la conversación);
  `/compact <focus>` para dirigir el resumen; `/rewind` vuelve a un prefijo ya
  cacheado; *autocompact thrashing* y su remedio (chunks, focus, subagente,
  `/clear`); la página de costos muestra la fila-acción `30% · Compact before
  you step away · run /compact`; conversaciones en vivo son señales débiles
  ("don't push until I've reviewed" puede perderse al compactar — lo que
  importa pertenece a reglas/disk, no al chat).
- Anthropic, *Effective context engineering for AI agents*
  (anthropic.com/research/effective-context-engineering-for-ai-agents):
  *context rot* (recall decae con el tamaño del contexto); presupuesto de
  atención; el conjunto *más chico* de tokens de alta señal; compactación como
  primera palanca y el arte de qué se descarta (compactación agresiva pierde
  contexto sutilmente crítico); limpieza de tool results como la forma más
  segura y liviana de compactar; notas estructuradas fuera de la ventana
  (NOTES.md, todos); subagentes que devuelven resúmenes de 1–2k tokens en vez
  de explorar en el contexto propio.

## Design (cerrado en D2; los tabulares de abajo son el investigado, D2 manda)

### Señal 1 — `cache N%` en el footer

| Disparo | Acción mostrada al humano | Respaldo |
|---|---|---|
| `< 90%` tras 3+ turnos (régimen estable) | «el prefijo se está invalidando: mirá qué cambió» | Anthropic: un cambio en cualquier capa invalida esa capa y las siguientes |
| `≈ 100%` y lento igual | problema de generación, no de cache | read barato no acelera el output |
| Caída a `< 5%` con salto chico | *cold cache*: pausa o cambio de modelo; se recupera solo | TTL 5 min; cache por modelo (CC docs) |

### Señal 2 — `ctx N%` en el footer

| Disparo | Acción mostrada |
|---|---|
| `≥ 50%` | compactar en el próximo corte natural del task, no a mitad de task (*run /compact at a natural break*, CC costs) |
| `≥ 70%` | compactar ya; si el contexto crece por archivos grandes → subagente; por output grande → soltarlo con `/compact <focus>` (CC troubleshooting: thrashing) |
| Warn ya activo en el guard (15/30%) | son niveles para *el modelo* (delegar); para compactar a estas dosis el humano necesita la acción visible |

### Señal 3 — compactaciones acumuladas (D2 f)

- Señal propia con hint y bloque en `/hints`. Contadas en memoria de sesión
  desde los eventos `session_compact`.
- ≥ 3 compactaciones → amarillo: la calidad empieza a degradar, cerrá el tema
  pronto. ≥ 5 → rojo: sesión nueva, llevate las decisiones, no el historial
  (context rot + resúmenes de resúmenes).

### Visual (D2 b/d)

- **Hint de alerta**: entry de TUI (D6), negrita centrada al ancho entre dos
  rules con el color del nivel, `⚠` y sin `ctrl+o`. Un disparo por cruce de
  umbral; a la vez solo el hint de mayor prioridad; sin hint para cold cache.
- **Footer**: `ctx` y `cache` coloreados del nivel (semántico del theme:
  `ok/dim`, azul `notice`, amarillo `warn`, rojo `urgent`), sincronizados con
  el hint por una única función de evaluación. El color se aplica **antes** del
  layout, así que cualquier medida de ancho (textWidth) ignora los escapes.
- **`/hints`**: ventana de `openWindow` como `/usage` y `/plan` (D5), una fila
  por señal (`context`, `cache`, `compact`), mensaje por estado incluso en
  verde («nothing to do»), iconos por severidad (`✓ ok`, `ℹ notice`,
  `⚠ warn/urgent`) y rol del theme por fila (`ok/dim`, `notice/accent`,
  `warn/warning`, `urgent/error`). El texto enseña la escala: cada fila nombra
  su umbral.
- **Estado**: niveles y «ya avisado» en memoria de sesión (como
  `sessionCredits`), sin persistencia en disco.

## Units

1. Esta doc (hecha). D1 quedó superada por D2: los triggers sí se
   implementan cuando se cree el task.
2. Implementación (task #88, entregada): evaluación única de niveles, hint en
   cuadro de alerta, colores del footer, contador de compactaciones, `/hints`
   con los copy por estado en inglés, tests y verificación en TUI real (D4:
   el diagnóstico posterior del hit ~87% confirmó que el trigger <90% es la
   señal correcta; análisis en docs/features/cache-hit-87.md).
3. El proceso-huérfano que motivó la pregunta de D3 se resolvió aparte
   (doc propia: no-orphan-spawns), no en esta feature.
4. Regresión de D2c (task #92): los colores de `cache`/`ctx` viajan como
   escapes ANSI dentro de las partes y `textWidth` los contaba como columnas,
   así que desde el primer turno (cuando `hintLevels` deja de ser null) el
   bloque derecho se despegaba del borde y compactaba de más. `textWidth` ahora
   ignora CSI/OSC, `stripAnsi` expone la forma plana y `cutWidth` corta sobre
   ella; test de regresión con partes ya coloreadas en test/minimal-ui.test.js.
   Verificado en pty real (tmux, 100 columnas): con `cache` y `ctx` coloreados
   la línea mide 100 y el bloque derecho queda pegado al borde; el medidor
   viejo reportaba 121 para esa misma fila. La ventana por fila llega en D5.
5. Ventana de `/hints` (task #93, D5): el comando armaba sus tres bloques con
   `hintBlock` al ancho de terminal y después los enmarcaba otra vez con
   `windowFrame`, que corta a `inner = min(width-4, 96)`. Con 100 columnas el
   body medía 100, el inner quedaba en 94 y cada regla pre-dibujada salía
   cortada con `…` dentro de un segundo marco; encima todo iba con
   `theme.fg("dim")` sobre la fila entera, así que el `kind` se ignoraba y el
   título perdía el acento. Ahora `/hints` llama a `openWindow` como `/usage` y
   `/plan`, con `hintRows` (puro, en src/stats.js) devolviendo una fila por
   señal y `openWindow` aceptando filas `{text, role}` para pintar el rol del
   theme sin escapes. `windowFrame` cierra el body con una fila vacía de
   `kind: "body"` (el separador antes del `esc close`), así que el render
   consume rol solo mientras queden filas: sin eso el contador se pasaba y
   `.role` tiraba, que Pi traga pintando la fila nativa. Verificado en pty real
   (tmux, 100 y 130 columnas): 52 columnas de ancho, todas las filas parejas,
   sin `…`, centrada y del ancho del contenido también en 130.
6. Aviso de alerta (task #94, D6): el cruce se decidía con
   `nivel > anterior && !hintCtxShown`, y `hintCtxShown` se ponía en true en el
   primer aviso sin resetearse hasta `session_start`. Una sesión nueva gastaba
   su único aviso de ctx en el escalón de 30% y el warn de 50% quedaba mudo
   aunque el footer se pintara amarillo (el footer pinta el nivel, no el
   aviso). Ahora el estado es «último nivel avisado» por señal y la regla vive
   en `hintAlert` (src/stats.js): avisa al escalar sobre lo ya avisado y se
   re-arma cuando el nivel baja, así también vuelve a avisar después de una
   compactación. El cruce se evalúa en `message_end` (medición fresca) y en
   `before_agent_start`, ambos por el mismo helper. La entrega pasó de
   `pi.sendMessage` a `pi.appendEntry` + `registerEntryRenderer`: aparece en el
   momento, no entra al contexto del modelo y no lo interrumpe; el renderer del
   mensaje se queda para las sesiones viejas. En pty real con la copia literal
   del renderer: `Box` con hijos por constructor no pinta nada como entry (Pi
   traga el fallo, la entry queda en blanco) y con `addChild` pinta el bloque
   completo, warn en amarillo y urgent en rojo.
7. Ancho del aviso en terminales angostas (task #95): los dos renderers
   calculaban `Math.max(60, min(120, columns))`, así que en una terminal de 40
   columnas el bloque medía 60 y las rules se salían del ancho; encima
   `hintBlock` recortaba el texto con `…` en una sola línea aunque hubiera lugar
   para envolverlo. Ahora `alertWidth` (puro, en src/minimal-ui.js) mide la
   terminal con piso 20 y techo 120 (`0` o sin tty cae en 80) y `hintBlock`
   envuelve por palabras: la primera línea lleva el icono, las siguientes se
   centran solas, y una palabra más ancha que el bloque se recorta con `…` en
   vez de desbordar; un texto vacío sigue devolviendo tres líneas. Además los
   dos renderers devuelven un componente que mide **en cada pintada**
   (`render(width)`), no un `Box` con `Text` de ancho fijo: medido en pty, un
   bloque creado a 100 columnas se quedaba en 100 al achicar la ventana a 40 y
   desbordaba, y con el componente refluye a 40 (envuelto, sin desborde) y
   vuelve a 100 al agrandar. Verificado en pty real con la copia literal del
   renderer: 100 → 40 → 100, warn en amarillo (`38;5;3`), y tests de
   `alertWidth` y del wrap (40 columnas, palabra impronunciable, texto vacío)
   en `test/minimal-ui.test.js`.

## Decisions

- D1 — No implementar los triggers todavía: la doc de diseño docs/features/displays-triggers-cache-contexto.md queda como referencia para cuando se retome.
- D2 — Diseño de triggers cerrado y aprobado: (a) escala ctx verde <30 / azul 30-50 / amarillo 50-70 / rojo ≥70; cache dim ≥90, amarillo <90 estable, rojo por invalidación repetida, cold cache sin color; (b) hint como mensaje del harness (negrita centrada, rules con color de alerta, sin ctrl+o, un disparo por cruce, solo el de mayor prioridad); (c) footer ctx/cache coloreado sincronizado por la misma evaluación; (d) comando /hints que devuelve siempre 3 bloques (ctx, cache, compactaciones) con mensaje por estado incluso en verde, iconos por severidad (✓/ℹ/⚠), estilo atenuado respecto de la alerta; (e) estado de hints en memoria de sesión; (f) compactaciones como señal propia: amarillo ≥3, rojo ≥5.
- D3 — Movida a su propia feature doc: docs/features/no-orphan-spawns.md (registro + kill al cerrar la sesión).
- D4 — D4: el hit ~87% es expected behavior — el harness no rompe el prefijo cacheable; el hit global baja por turnos fríos (pausas >TTL y post-compaction, 56% del uncached) y la cola per-turn (~1.7-6.5k según sesión). No se corrige nada; el trigger cache <90% ya implementado es la señal correcta; la doc docs/features/cache-hit-87.md queda como referencia.
- D5 — /hints deja los bloques pre-enmarcados y abre la ventana de `openWindow` como /usage y /plan, con una fila por señal (`context`, `cache`, `compact`), icono de severidad y color por nivel (ok dim, notice accent, warn warning, urgent error). Supera el «marco igual a la alerta pero atenuado» de D2d.
- D6 — El hint de alerta se muestra en el momento del cruce como entry de TUI (`appendEntry` + `registerEntryRenderer`): aparece ya, no entra al contexto del modelo y no interrumpe el run. El aviso dejó de ser un mensaje (`pi.sendMessage`) y el renderer del mensaje se queda solo para las sesiones viejas.
