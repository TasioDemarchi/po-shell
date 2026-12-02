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

- **Hint de alerta**: mensaje del harness, negrita centrada al ancho entre dos
  rules con el color del nivel, `⚠` y sin `ctrl+o`. Un disparo por cruce de
  umbral; a la vez solo el hint de mayor prioridad; sin hint para cold cache.
- **Footer**: `ctx` y `cache` coloreados del nivel (semántico del theme:
  `ok/dim`, azul `notice`, amarillo `warn`, rojo `urgent`), sincronizados con
  el hint por una única función de evaluación. El color se aplica **antes** del
  layout, así que cualquier medida de ancho (textWidth) ignora los escapes.
- **`/hints`**: siempre tres bloques completos (ctx, cache, compactaciones),
  mensaje por estado incluso en verde («no hace falta nada»), iconos por
  severidad (`✓ ok`, `ℹ notice`, `⚠ warn/urgent`), marco igual a la alerta pero
  atenuado. El texto enseña la escala: cada bloque nombra su umbral.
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
   viejo reportaba 121 para esa misma fila.

## Decisions

- D1 — No implementar los triggers todavía: la doc de diseño docs/features/displays-triggers-cache-contexto.md queda como referencia para cuando se retome.
- D2 — Diseño de triggers cerrado y aprobado: (a) escala ctx verde <30 / azul 30-50 / amarillo 50-70 / rojo ≥70; cache dim ≥90, amarillo <90 estable, rojo por invalidación repetida, cold cache sin color; (b) hint como mensaje del harness (negrita centrada, rules con color de alerta, sin ctrl+o, un disparo por cruce, solo el de mayor prioridad); (c) footer ctx/cache coloreado sincronizado por la misma evaluación; (d) comando /hints que devuelve siempre 3 bloques (ctx, cache, compactaciones) con mensaje por estado incluso en verde, iconos por severidad (✓/ℹ/⚠), estilo atenuado respecto de la alerta; (e) estado de hints en memoria de sesión; (f) compactaciones como señal propia: amarillo ≥3, rojo ≥5.
- D3 — Movida a su propia feature doc: docs/features/no-orphan-spawns.md (registro + kill al cerrar la sesión).
- D4 — D4: el hit ~87% es expected behavior — el harness no rompe el prefijo cacheable; el hit global baja por turnos fríos (pausas >TTL y post-compaction, 56% del uncached) y la cola per-turn (~1.7-6.5k según sesión). No se corrige nada; el trigger cache <90% ya implementado es la señal correcta; la doc docs/features/cache-hit-87.md queda como referencia.
