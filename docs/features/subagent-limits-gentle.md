---
type: feature
status: proposed
---

# Portar la gestión de límites del jefe (gentle-shell)

Risk: medium

## Outcome

Que un worker de po-shell no muera sin que el padre sepa qué quedó, y que el corte no dependa de un
contador que el hijo no puede ver. Se copia de `~/dev/gentle-shell` lo que ya está probado allí:
corte por silencio en vez de por turno, presupuesto que el padre no puede tocar, contrato del hijo en
un archivo dirigido al hijo, y el reporte separado del diagnóstico.

No es "subir el techo": el techo ya se movió (explorer 16→24, `worker-turns-remedies.md`) y la tasa
de `turns_exceeded` sigue en 31 %.

## Qué no se copia

- Que no exista techo alguno: po-shell corre misiones desatendidas y necesita un backstop.
- La prosa que autoriza parar (`return status: partial only if the same cause fails again…`): es la
  misma clase de frase que nos está cortando ahora, y en el jefe vive dentro de un contrato de 95
  líneas, no dentro del manual del orquestador.

## Línea base (108 runs en `~/.po-shell/projects/*/agents`)

- 34/108 `turns_exceeded` (31 %); workers 24/70 (34 %); explorers 7/16 (44 %). 0 timeouts.
- Los `ok` usan 65 % del presupuesto de mediana y 93 % en p90: no falta presupuesto en general.
- Techo 40 → 24 % de exceso; techo <40 → 36 %. El turno explica un tercio del problema.
- 80 % de los `turns_exceeded` entregan <200 B de reporte, y el texto es un preámbulo (`"Now the
  tests:"`); 0 % en los `ok`. Sin worktree no hay `diffStat`, así que el padre no ve el trabajo.
- `events.jsonl`: ~190 deltas de thinking por turno → 2000 eventos cubren 2–3 turnos, no la corrida.
- Seis workers de hoy, todos con presupuesto explícito: 6/6 murieron en el turno pedido.
- El reloj ya casi muerde: la corrida más larga hizo 824 s contra un techo de 900 s.

## Qué tiene el jefe, y qué hacemos con eso

| jefe (gentle-shell) | po-shell hoy | unidad |
|---|---|---|
| Silencio 4 min, tool en vuelo 30 min, query 2 min | solo `timeoutSeconds` total (900 s) | U1 |
| El padre no puede pasar presupuesto (`subagent_run` no tiene `max_turns`) y **no hay techo de turnos** | `max_turns`/`max_tokens` en la tool, piso `2·archivos+2·DONE+3` y techo de rol (24/40/15) | U2 |
| El hijo lee un contrato corto dirigido a él | el hijo recibe el `AGENTS.md` entero (8.3 KB) con reglas del orquestador | U3 |
| Reporte al padre ≠ diagnóstico; en fallo, la respuesta retenida va como diagnóstico | el reporte parcial *es* el último texto, que suele ser un preámbulo | U4 |
| Task solo `completed` en `agent_settled`; el resto `failed`/`cancelled`/`timed_out` | `ok`/`turns_exceeded`/`stalled`/`error`/`timeout` | U4 |
| Thread completo en disco por task | `events.jsonl` de 2000 eventos que cubre 2–3 turnos | U5 |
| Escritor acotado en worktree propio | worktree opcional; el diff solo se calcula con worktree | U6 |

## Unidades

**U1 — Watchdog de silencio, no de reloj total.** `src/delegate.js`: `lastEventAt` por corrida;
timer de silencio (4 min) que mata con `status: "stalled"`; mientras hay un `tool_execution_start`
sin `end`, rige el techo de tool (30 min) como en `agents-runner.ts:950-963`. `timeoutSeconds` pasa
a 30 min y queda de backstop absoluto, no como el único corte: el loop *ocupado* que nunca calla
muere ahí. Tests: silencio, tool largo que no debe matarse, backstop absoluto.

**U2 — No queda techo de turnos.** Fuera `max_turns`/`max_tokens` del schema de
`po_shell_delegate`, fuera `missionFloor`/`budgetCheck` **y fuera el techo interno del rol**
(`subagent-roles.js:33-60`): el rol conserva tools, superficies de escritura y `outside`, no un
contador. La misión deja de declarar turnos (el hijo no los puede contar). El contrato se mantiene
entero: `task`, `done`, `build_test`, `surfaces`. Tests: la tool rechaza igual una misión sin
`done`/`surfaces`; un `max_turns` residual se ignora con aviso, no con error; el corte por turno ya
no existe en el runner.

**U3 — Al hijo le llega el contrato del hijo.** `extensions/po-shell.ts:1740` deja de pasar
`agentsMd`; `src/delegate.js` recibe un extracto (`## Commands`, `## Risk`, mapa del repo) de ~2–3 KB.
Las reglas de comportamiento se mueven a `prompts/subagents/{explore,worker,reviewer}.md`: dos causas
de parada nombradas, verificación en primer plano y el formato del reporte. Del `AGENTS.md` no viaja
nada del orquestador. Tests: el bloque de convenciones no contiene las frases del padre y respeta el cap.

**U4 — Reporte y diagnóstico separados.** `partialReport` deja de usar solo el último texto: guarda
los últimos 3–5 mensajes como *diagnóstico*, suma `git status --short` + `git diff --stat` de las
surfaces **siempre** (haya worktree o no) y dice en una línea qué quedó en el árbol. El cap de 16 KB
sobre la copia entregada se mantiene. Tests: con último texto preámbulo, el reporte igual describe el
trabajo; sin worktree el diff aparece.

**U5 — Post-mortem legible.** `src/kernel.js saveAgentArtifact` guarda los eventos sin
`message_update` (quedan `session`, `agent_start`, `message_start/end`, `tool_execution_*`,
`turn_start/end`, `agent_end`) y escribe `diagnostics.md` con nombre de tool + primera línea de
entrada/salida. Tests: el artefacto de una corrida larga conserva todos sus `turn_end`.

**U6 — Worktree por worker (decisión aparte, después de D5).** Todo worker en su worktree: el trabajo
parcial sobrevive, el diff siempre existe y dos workers no se pelean por el mismo árbol. Toca estado
git y el reaper de D5; se decide con D5 cerrado.

## Fases (decisión D1/D2)

El padre carga `src/delegate.js` y `extensions/po-shell.ts` una vez: los cambios de misión, corte y
reporte solo valen para sesiones nuevas. Por eso el trabajo va en dos fases con un reinicio en el medio.

**Fase 1, esta sesión.** U4 → U3 → U1 → U2, después `po_shell_check`, `po_shell_review freeze` y
commit. Un worker por unidad, con `max_turns` en el techo del rol (40), nunca en el piso: los seis
workers del último día murieron en el turno que se les pidió. U1 va antes que U2 porque sin techo y
sin watchdog un colgado corre hasta el deadline.

**Fase 2, sesión nueva (ya sin techo).** U5, la medición con ≥10 delegaciones reales y U6 cuando D5
esté cerrado.

## Cortes que quedan después de U2

| corte | valor | protege |
|---|---|---|
| silencio | 4 min | el colgado que no emite eventos |
| tool en vuelo | 30 min | el comando largo sin matarlo |
| deadline absoluto | 30 min | el loop ocupado que nunca calla |

## Fuera de alcance

- `WAITING`/`ask` hijo→padre: el hijo corre con `pi --mode json` sin canal de steer; copiarlo pide
  un canal nuevo, no un timer.
- Ruteo de modelos y concurrencia: otro slice.
- D5 (spawns huérfanos): tarea `#90`, en curso.

## Verificación

`npm test`, `npm run check`, `npm run docs:check`, un test nuevo por unidad, y una medición posterior
con ≥10 delegaciones reales:

- reportes parciales de <200 B en fallos: 80 % → 0 %;
- `turns_exceeded` sobre corridas nuevas: 31 % → <25 %;
- 100 % de los artefactos no-ok con `git status`/`diff --stat` y ≥6 `turn_end` visibles;
- bloque de convenciones del hijo ≤3 KB y sin frases dirigidas al orquestador;
- ningún `turns_exceeded` nuevo: el status desaparece del vocabulario y un corte solo puede ser
  `stalled`, `timeout` o `error`.

## Decisions

- D1 — Copiamos la gestión de límites del jefe (gentle-shell) en vez de seguir subiendo techos de turnos: watchdog de silencio, padre sin presupuesto, contrato del hijo aparte del AGENTS.md, y reporte separado del diagnóstico.
- D2 — Después de U2 no queda techo de turnos, como el jefe: cortan silencio 4 min, tool en vuelo 30 min y deadline absoluto 30 min. Fuera también el techo interno del rol.

## Fase 1 (hecho)

Lo que quedó en el árbol al cerrar la fase:

- **U4 — reporte ≠ diagnóstico.** `treeSnapshot(cwd, surfaces)` captura `git status --porcelain`
  (tope 15 líneas) y `git diff --stat HEAD` acotado a las surfaces, sin worktree y sin lanzar. El
  reporte de un corte sin worktree ya no dice "not attributable": trae el árbol del padre etiquetado
  como tal y los últimos textos del hijo, salteando los preámbulos (`"Now the tests:"`).
- **U3 — el contrato del hijo.** `childConventions` deja del `AGENTS.md` (8.3 KiB) solo `## Commands`,
  `## Risky paths` y `## Map`, con tope de 3 KiB: el hijo no recibe más "Cortá a la segunda" ni "los
  documentos del proyecto son del orquestador". Las dos causas de parada nombradas, la verificación en
  primer plano y el formato del reporte viven en `prompts/subagents/worker.md`.
- **U1 — watchdog de silencio.** `runPiJson` re-arma un timer en cada evento: 4 min sin nada
  (`stalled`), 30 min mientras hay una tool en vuelo, y el deadline absoluto del rol como backstop
  (worker 30 min, explorer y reviewer 15). El kill va al grupo de procesos: un `bash` nieto ya no
  sobrevive al hijo.
- **U2 — no hay techo de turnos.** Fuera `max_turns`/`max_tokens` del schema, fuera `missionFloor`,
  `budgetCheck` y el techo por rol. `turns_exceeded` desaparece del vocabulario: un corte es `stalled`,
  `timeout` o `error`. Un hijo con 45 turnos termina ok.

Pendiente de la fase (requiere sesión nueva para que el padre cargue este código): medir con ≥10
delegaciones y decidir U6 (worktree por worker).
