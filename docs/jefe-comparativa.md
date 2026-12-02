# El jefe y nosotros: orquestador, permisos y `.md`

Comparación de po-shell contra **el jefe** (~/dev/gentle-shell), enfocada en el comportamiento del
agente orquestador: qué permisos tiene, qué archivos `.md` los definen y cómo están estructurados.
Es material para decidir; precede a los planes de `docs/ports-jefe.md`.

Fecha del relevamiento: 2026-12. Se leyó: `~/dev/gentle-shell/assets/orchestrator*.md`,
`~/dev/gentle-shell/assets/agents/*.md`, `~/dev/gentle-shell/docs/permission-modes.md`,
`~/dev/gentle-shell/docs/yolo-mode.md`, `~/dev/gentle-shell/docs/work-continuity.md`,
`~/dev/gentle-shell/docs/delegated-verification.md`, `~/dev/gentle-shell/docs/prompt-budget.md`,
`~/dev/gentle-shell/docs/skill-style-guide.md`, `~/dev/gentle-shell/odd/tasks/*`, y del lado nuestro
`prompts/`, `src/policy.js`, `src/confirm.js`, `src/destructive.js`, `src/kernel.js`,
`src/doc-checks.js`, `src/decisions.js`, `skills/`.

## Escala (no es una comparación simétrica)

| | el jefe | po-shell |
|---|---|---|
| Código | ~92.600 L (`lib/` + `extensions/`) | ~13.200 L (`src/` 10.838 + `extensions/` 2.366) |
| Tests | ~240.000 L | ~9.100 L |
| `.md` totales | 396 | 51 (incl. 33 feature docs) |
| Prompt siempre-encendido | 9.158 B (`~/dev/gentle-shell/assets/orchestrator.md`) | 7.638 B (`prompts/po-shell-protocol.md`) |
| Fragmentos perezosos | 13 assets, 561 L | 0 |
| Skills | 16 `SKILL.md` / 29 `.md` con `references/` | 4 `SKILL.md` / 8 `.md` |
| Definiciones de agente | 10 en `assets/agents/` | 3 en `prompts/subagents/` |
| Autoridades externas | Engram (npm) + binario `gentle-ai` | ninguna (SQLite propio, cero deps) |

El jefe es una plataforma; po-shell es un arnés auditable en una sentada. No todo lo del jefe es
portable ni conveniente.

## Permisos

### El jefe: modos

| Modo | Qué hace |
|---|---|
| Normal | confirmaciones con tres alcances: *Allow once* / *Allow for this session* / *Always allow \<family\>* |
| Auto | un clasificador (el modelo de la sesión, otra llamada) juzga cada acción contra la intención viva |
| YOLO | permiso permanente para trabajo ya autorizado y entrega; destructivos siguen preguntando |
| Super Yolo | ningún prompt, salvo rutas sensibles y hard-denies de código |

Detalles que importan más que los modos:

- **Identidad de guard, no texto**: un push se recuerda por operación y variante (`gitPush:plain`,
  `--delete`, `--force`); un `git -C <dir>` inicial se reconoce e ignora para la identidad.
- **Excepción de scratch propio**: `rm -rf` sobre el temporal de *esta* sesión no pregunta, con
  condiciones verificables (ruta literal bajo tmp, dueño, forma de `mktemp`, el `rm` primero).
- **Guard de rutas sensibles en todos los modos**: `.env`, `.ssh`, keychains, `*.pem/*.key/*.p12/
  *.pfx`, `auth.json`, `secrets/`, credenciales cloud; una línea de shell se juzga entera.
- **El store de permisos es del humano**: el `write`/`edit` del modelo no puede tocarlo ni con un
  veredicto Auto a favor.
- **Los hijos no heredan el modo** del padre.
- **Fallo técnico no es veredicto**: timeout, contexto excedido o veredicto inválido no autorizan; y
  cambiar de modo es siempre decisión humana.

### Nosotros: un gate

`src/policy.js` (`denyPaths`, `denyCommands`, `guards` por clave estable con `confirm`/`block`,
`allowPush: false`, `requireTaskForWrite`, `maxChangedLines`), `src/destructive.js` (reconocedor
léxico con `hardDeny`) y `src/confirm.js` (**`Allow once` / `Deny` y nada más**; sin UI se niega).

### Dónde ganamos

1. Fail-closed de verdad: `confirmDestructive` devuelve `false` sin UI usable. No hay camino donde la
   ausencia de humano se lea como permiso.
2. Una sola superficie: política, guard, confirmación y evidencia en tres archivos legibles.
3. El permiso destructivo está atado al **estado de la tarea** (plan aprobado, fases), no a la sesión.
4. Cero costo por acción: el gate no llama a ningún modelo.
5. `git push` bloqueado por defecto; el humano es dueño de la entrega.
6. `testScratchViolation` impide scratch dentro del worktree (el jefe no lo tiene).

### Dónde perdemos

1. Sin consentimiento recordado: cada guard destructivo vuelve a preguntar, y eso entrena a aprobar
   sin leer. El store ya existe (`policy.guards.<key> = "allow"` en `config.json`); falta el diálogo.
2. `git push` binario: no hay identidad por variante ni grant por tarea.
3. Lista de secretos más angosta: falta `auth.json`, `.netrc`, `.docker/config.json`, gcloud, `.npmrc`.
4. `rm -rf` sobre nuestro propio scratch pide la misma confirmación que borrar datos del usuario.
5. No hay tabla escrita de "fallo técnico ≠ veredicto".

## Los `.md`

| Pieza | el jefe | po-shell |
|---|---|---|
| Reglas globales | `orchestrator.md` (86 L) + 13 fragmentos perezosos | protocolo único (160 L) |
| Reglas del proyecto | `AGENTS.md` de **1 línea** | `AGENTS.md` de 157 L (manual operativo real) |
| Rol de cada hijo | 10 `.md` con frontmatter `tools:` (worker: 131 L) | 3 contratos (27–58 L) + matriz en `src/subagent-roles.js` |
| Documento de trabajo | `odd/tasks/<slug>.md` con `Specs`/`Tasks`/`Log` | feature doc con `Specs`/`Decisions`/`Tasks` |
| Decisiones | citas **verbatim** en el `Log`, sin id | `D<n>` con `by`, y detección de huérfanas |
| Estado | markdown (no hay kernel) | kernel: tarea, fase, evidencia, review congelada |
| Verificación de docs | bytes del contrato de review + presupuesto de prompt | `src/doc-checks.js`: links, frontmatter, techos, huérfanas |
| Memoria | Engram (npm) + espejo del doc | SQLite FTS5 propio + directivas `behavior` |

Patrones del jefe que valen:

- **Core + fragmentos**: el núcleo dice *cuándo* leer el fragmento, no lo repite. Nuestro protocolo
  hace eso en chiquito con su tabla de documentos, pero no tiene fragmentos.
- **Contrato de retorno del hijo** con esquema fijo (`status`, `validation: <cmd>: <resultado
  observado>`, `tdd_evidence` RED/GREEN/PRESERVE, `risks`). Nuestro worker no lo tiene: el formato lo
  inventa el modelo en cada corrida.
- **Triage por tipo de cambio** en el verificador (herramienta externa / texto de contrato / falla
  reportada por el usuario reproducida en baseline) y **preparación acotada** (1 intento + 1
  corrección + blocker con los checks `unverified`).
- **Specs con citas verbatim** del humano y **ruta declarada por unidad** en el doc de trabajo, para
  que una delegación salteada sea visible.
- **Preguntas cerradas**: nunca pedirle al humano que escriba paths o globs; derivar el conjunto
  candidato exacto.
- **Presupuesto medido sobre el ensamblado**, con *headroom* publicado.

Lo que el jefe tiene y nosotros no queremos: clasificador Auto, cuatro modos con store y menús,
contratos de review nativo, RPC de hijos, desktop, voz, prompt history y su TUI. `PROJECT.md`
§ No-objetivos ya los excluye.

## Hallazgo propio (no es del jefe)

`skills/feature-doc/SKILL.md` sigue documentando `## State` y `## Log` en su plantilla, y
`src/doc-checks.js` los rechaza (sólo cuatro entradas perdonadas en `KNOWN_DEBT`). Un agente que siga
la plantilla al pie de la letra en un feature doc nuevo **rompe `npm run docs:check`**. Se arregla en
el porte de la tanda B.

## Balance

**po-shell mejor en**: kernel determinista con fases y evidencia, decisiones con id y huérfanas,
`docs:check` mecánico, `AGENTS.md` como manual, fail-closed sin costo por acción, cero dependencias,
push bloqueado por defecto, `delegate-writes` aplicado por el kernel, guard de scratch.

**el jefe mejor en**: consentimiento con memoria e identidad de variante, secretos más anchos,
excepción de scratch propio, store de permisos inmune al modelo, reglas de fallo escritas, contrato
de retorno del hijo, triage del verificador, verbatim y ruta por unidad, preguntas cerradas,
presupuesto medido sobre el ensamblado.

Los portes, ordenados por criticidad y con su costo, viven en `docs/ports-jefe.md`.
