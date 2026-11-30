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

## Design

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

### Señal 3 — compactaciones acumuladas

- Contarlas en el ledger de la sesión (~1 línea por compactación).
- ≥ 4 compactaciones en la misma sesión: «fidelidad baja: cerrá el tema o
  cambiá a sesión nueva» (context rot + resúmenes de resúmenes; el artículo de
  Anthropic señala la pérdida sutil de contexto como el riesgo real).

### Prácticas de comunicación (para docs del usuario)

De best-practices.md verificado: prompt específico (archivo, síntoma,
"arreglado" se ve así) ahorra una ronda de corrección; lo que el modelo no
puede leer del repo es lo único que conviene escribir; decisiones y reglas a
 disco (AGENTS.md/memory) porque lo dicho en chat puede perderse al compactar;
spec en un archivo y **sesión nueva** para construir; pedir *"be ambitious"*
declara alcance; explorar con prompts vagos es legítimo.

## Units

1. Esta doc (hecha). D1 (no implementar por ahora, la doc queda como
   referencia) se aplicó al cerrar #87; la implementación futura referencia D1
   y elige los umbrales de la tabla de arriba como punto de partida.
2. Implementación de triggers: task aparte, medium, con decision del humano
   sobre umbrales y copy (chrome en inglés).

## Non-goals

Cambiar `context-guard` (es modelo-facing); implementar el display del
*expected rebuild* de CC en esta doc.

## Decisions

- D1 — No implementar los triggers todavía: la doc de diseño docs/features/displays-triggers-cache-contexto.md queda como referencia para cuando se retome.
