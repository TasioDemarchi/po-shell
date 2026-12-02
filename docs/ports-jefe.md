# Portes del jefe: plan por tandas

Plan de ejecución de lo que se trae del jefe (~/dev/gentle-shell). El porqué y el dónde están en
`docs/jefe-comparativa.md`; acá sólo qué se hace, en qué orden, con qué test y cuánto cuesta.

Criterio de criticidad: **C0** = sin esto el arnés te hace aprobar a ciegas o devuelve evidencia que no
prueba nada; **C1** = cuesta trabajo o confianza todos los días; **C2** = cuesta claridad y turnos en
flujos largos; **C3** = forma y mantenimiento.

Reglas de ejecución:

- Una tarea por unidad de conducta. Nunca dos tareas activas: el puntero se pisa (bug abierto).
- `low` se edita inline; `medium`/`high` van con `delegate-writes`, feature doc y worker con
  superficies. `high` suma plan aprobado y review congelada.
- Un feature doc por tanda (`ports-jefe-a-*`, `ports-jefe-b-*`, `ports-jefe-c-*`), no uno por programa.
- La prosa se verifica con presupuesto de bytes y un test de contrato que fija las secciones.

## Tanda A — fricción de un día (C0/C1)

Resultado observable: el agente deja de pedir ceremonia en cambios chicos, los checks dejan de dar
rojos falsos, el reviewer sabe qué evidencia corresponde a cada tipo de cambio, y las preguntas al
humano son cerradas.

### T-A1 · `check-env-limpio` — low, inline, sin feature doc

- **Dolor**: `runChecks` usa `env: process.env`; dentro de una sesión hereda `PO_SHELL_SCRATCH_ID`,
  `PO_SHELL_TMP` y `TMPDIR`, y `npm test` da 26–71 rojos falsos.
- **Cambio**: helper exportado `checkEnv(process.env)` que borra las `PO_SHELL_*` de sesión y deja
  `TMPDIR` del sistema; el `spawnSync` de los checks lo usa.
- **Superficies**: `src/kernel.js`, `test/checks.test.js`.
- **Test**: con esas variables seteadas, el hijo no las ve; el resto del env pasa intacto.
- **Aceptación**: el resultado de los checks es igual al de correrlos con `env -u`. ~30 L.

### T-A2 · `policy-secretos-anchos` — low, inline

- **Cambio**: `denyPaths` suma `**/auth.json`, `~/.netrc`, `~/.docker/config.json`,
  `~/.config/gcloud/**`, `**/.npmrc`.
- **Superficies**: `src/policy.js`, `test/policy.test.js`.
- **Test**: cada patrón bloquea `read`, `write` y también dentro de `bash` (`cat ~/.netrc`).
- **Aceptación**: `.env` y `.ssh` siguen bloqueados. ~10 L.

### T-A3 · `protocolo-reglas-de-ruteo` — medium, worker, feature doc `ports-jefe-a-protocolo.md`

El protocolo está en 7.638 B de un techo de 7.700 B: no entra nada. Estrategia propuesta:

1. Mover a `skills/po-shell-workflow/references/` lo situacional: `Temporary files` (187 B),
   `Recovery` (296 B) y `Checklist` (240 B) = 723 B liberados.
2. Sumar al protocolo sólo lo always-on: definición de trabajo sustancial (Task Size) y la tabla de
   fallo técnico.
3. El resto a un `routing.md` nuevo bajo `references/` (regla de incidente, batch de llamadas,
   cierre de turno, preguntas cerradas) con un puntero en el protocolo.

- **Unidad U-A3.1**: mudanza y techos (protocolo ~7.400 B; skill con sus referencias nuevas).
- **Unidad U-A3.2**: reglas nuevas (Task Size: entendido + riesgo contenido + resumible desde el
  `git diff`; tabla de fallo técnico; puntero a routing).
- **Superficies**: `prompts/po-shell-protocol.md`, `skills/po-shell-workflow/SKILL.md`,
  `skills/po-shell-workflow/references/*.md`, `test/prompt-budget.test.js`,
  `test/protocol-contract.test.js` (nuevo).
- **Test**: el contrato fija las secciones nuevas y que el protocolo nombre cada referencia que lo
  extiende; el presupuesto no se pasa.
- **Aceptación**: leído en frío, dice cuándo **no** crear tarea y que una negativa aplica sólo a ese
  trabajo. ~100 L.

### T-A4 · `reviewer-triage` — medium, worker, mismo feature doc

- **Cambio**: `prompts/subagents/reviewer.md` gana la tabla por tipo de cambio (herramienta externa /
  texto de contrato / falla del usuario reproducida en baseline), la preparación acotada (1 intento +
  1 corrección + blocker con los checks `unverified`) y el spot check del padre explícito.
- **Superficies**: `prompts/subagents/reviewer.md`, `test/prompt-budget.test.js`.
- **Test**: techo de bytes y contrato de las frases clave. ~40 L.

**Orden**: T-A1 → T-A2 → T-A3 → T-A4 (T-A3 toca el archivo más caliente del repo: secuencial).

## Tanda B — kernel y evidencia (C0/C1)

Resultado observable: un hijo no puede devolver «listo» sin decir qué observó, y el humano deja de
aprobar a ciegas.

### T-B1 · `worker-return-contract` — medium, worker, feature doc `ports-jefe-b-contrato.md`

- **Cambio**: esquema de retorno en `prompts/subagents/worker.md` y `explore.md` (`status`,
  `files_changed`, `validation: <cmd>: <resultado observado>`, `risks`, `not_run`); `src/delegate.js`
  expone `reportFields(text)` y `po_shell_delegate` avisa si faltó `status:` o `validation:`
  (aviso, no bloqueo).
- **Superficies**: `prompts/subagents/worker.md`, `prompts/subagents/explore.md`, `src/delegate.js`,
  `extensions/po-shell.ts`, `test/delegate.test.js`.
- **Test**: reporte sin `status` avisa; con ambos no; `partialReport` sigue igual. ~70 L.

### T-B2 · `consentimiento-con-memoria` — **high** (permisos), worker + plan aprobado

- **Cambio**: `confirmDestructive` con tres opciones (Allow once / Allow for this session / Always
  allow \<familia\>), identidad = `verdict.key`. «Sesión» en un `Map` de la instancia de la extensión;
  «siempre» escribe `policy.guards[key] = "allow"` por una API nueva del kernel (`allowGuard`), nunca
  por `write` del modelo.
- **Superficies**: `src/confirm.js`, `src/kernel.js`, `extensions/po-shell.ts`, `test/confirm.test.js`,
  `test/kernel.test.js`.
- **Test**: la segunda vez con «sesión» no abre diálogo; con `rmRecursive: "allow"` tampoco;
  `gitPushForce` sigue `block` aunque se pida «siempre»; sin UI se niega en las tres.
- **Invariante**: el store sólo lo escribe el humano; verificar que `checkPolicy` bloquee
  `write`/`edit` sobre `config.json` (si no, es una unidad más). ~90 L.

### T-B3 · `scratch-rm-sin-dialogo` — medium, worker, mismo doc

- **Cambio**: un `rm` recursivo cuyos targets literales estén todos dentro de `PO_SHELL_TMP`, sean del
  usuario y no sean el root del temporal, no pide confirmación; cualquier mezcla pide como hoy.
- **Superficies**: `src/policy.js`, `test/destructive.test.js`, `test/policy.test.js`.
- **Test**: `rm -rf $PO_SHELL_TMP/x` no confirma; con `~/dev` en la misma línea sí; con el root sí;
  sin la variable, todo confirma como hoy.
- **Riesgo a cuidar**: la variable la setea el agente; validar path real bajo el tmp del sistema y
  ruta literal, sin expansión. ~50 L.

### T-B4 · `feature-doc-y-check-de-acuerdo` — medium, worker, mismo doc

- **Cambio**: la plantilla de `skills/feature-doc/SKILL.md` deja de documentar `## State`/`## Log`
  (hoy choca con `src/doc-checks.js`), y suma citas verbatim en `Specs` y ruta por unidad
  (`T# — ruta: inline|explorer|worker`); `doc-checks` valida que cada `T#` declare su ruta.
- **Superficies**: `skills/feature-doc/SKILL.md`, `src/doc-checks.js`, `test/doc-checks.test.js`,
  `test/protocol-contract.test.js`.
- **Test**: un doc con `## Log` falla como hoy; la plantilla nueva pasa; un `T#` sin ruta se reporta.
  ~40 L.

**Orden**: T-B1 → T-B2 → T-B3 → T-B4 (B2 toca la evaluación, B3 el diálogo y el hook: si se cruzan el
diff no se revisa).

## Tanda C — observabilidad y forma (C2/C3)

### T-C1 · `agents-list-show` — medium, worker, feature doc `ports-jefe-c-forma.md`

- **Unidad U-C1.1**: lectura de `agents/run-*/` (`listAgentRuns`, `readAgentRun`).
- **Unidad U-C1.2**: CLI `po-shell agents list|show <id>`, ayuda en `bin/po-shell.js`, línea en
  `README.md` y en `docs/subagentes.md`.
- **Superficies**: `src/kernel.js`, `src/cli.js`, `bin/po-shell.js`, `test/kernel.test.js`,
  `README.md`, `docs/subagentes.md`.
- **Test**: dos runs se listan ordenados con rol, créditos y estado; `show` imprime el reporte capado y
  el path del artefacto; id inexistente da error accionable. ~70 L.

### T-C2 · `skill-output-contract` — low, inline

- **Cambio**: `skills/skill-md-authoring/SKILL.md` exige `Output Contract` y `Decision Gates` y un
  techo en tokens además del de líneas; las 4 skills existentes ganan su `Output Contract` en 3–4
  líneas.
- **Superficies**: `skills/skill-md-authoring/SKILL.md`, `skills/*/SKILL.md`.
- **Test**: el contrato de skills exige los dos encabezados en cada `SKILL.md`. ~40 L.

### T-C3 · `prompt-budget-ensamblado` — low, inline

- **Cambio**: el test suma techo para los tres contratos de rol y publica el total siempre-presente
  (protocolo + skill + contratos) contra un techo, como el jefe (16.600 B core + 40.000 B ensamblado).
- **Superficies**: `test/prompt-budget.test.js`, nota en `docs/features/prompt-budget.md`.
- **Test**: el propio test, con los números actuales como techo. ~40 L.

## Tanda D — decisiones humanas (sin código hasta la respuesta)

### T-D1 · `push-por-variante` — sería high

- **A (recomendada)**: `allowPush` pasa de booleano a `"never" | "task" | "always"`. Con `"task"` el
  push se habilita sólo si la tarea está en `ready` y tiene review congelada de esa tarea, y sólo para
  variantes planas (`plain`, `-u`, `--tags`); `--force`, `--delete` y `--mirror` siguen hard-block.
- **B (más chica)**: comando humano `po-shell task allow-push` que escribe un grant por tarea; menos
  código, una pieza de estado más. ~50 L.

### T-D2 · `commits-por-unidad` — sería medium

¿Una entrega = un commit (hoy) o un commit por unidad de conducta con su check? La segunda mejora el
review congelado, pero parte el `git diff` que hoy es el artefacto del review.

## Diferido con costo medido

| Pieza | Por qué no ahora | Costo |
|---|---|---|
| Verificación git-dependiente aislada (`prepare-verifier`) | el reviewer excluye `.git`; limitación real, pero cara | ~200 L + tests |

## Decisiones pendientes del humano

1. **Presupuesto del protocolo** (T-A3): mover secciones situacionales a referencias —recomendado— o
   subir el techo y aceptar ~1 KB más por sesión.
2. **¿El protocolo es contrato público?** Si sí, T-A3 y T-A4 pasan a `high` con aprobación de plan.
3. **Push** (T-D1) y **commits por unidad** (T-D2).
