# Recuperación e integridad

Este documento es el runbook de recuperación de po-shell. Aplica al estado central en `~/.po-shell` y al repositorio.

## Principio

> Un backup no sirve si nunca se probó. Una recuperación no sirve si no es repetible.

Antes de una operación riesgosa:

```bash
po-shell backup
po-shell integrity
```

Operaciones riesgosas incluyen migraciones, cambios de schema, limpieza de estado, reindexado, restauración y cualquier tarea con `risk: high`.

## Qué guarda un backup

`po-shell backup` crea un directorio bajo:

```text
~/.po-shell/backups/<project-id>/<timestamp>/
```

Contiene:

```text
manifest.json        versión, proyecto, fecha y advertencias
state/               tasks, config, memoria, reviews y eventos
context.db           snapshot SQLite consistente
global-memory/       copia del espejo global, si existe
repo.bundle          historial Git, si el proyecto es un repo
```

`repo.bundle` incluye commits, no archivos sin trackear ni cambios sin commitear. Hacé commit antes de un backup importante.

El scratch efímero (`~/.po-shell/tmp/`) no se incluye: no es estado durable.

El directorio del backup se crea con permisos `0700` en sistemas POSIX.

## Comandos

```bash
po-shell backup                    # crear backup del proyecto actual
po-shell backup --output <dir>     # destino explícito
po-shell backup list               # backups del proyecto actual
po-shell backup list --all         # backups de todos los proyectos
po-shell restore <backup-dir> --yes
po-shell restore <backup-dir> --yes --no-db

Un restore completo seguido de `po-shell index --rebuild` funciona aunque el `context.db` venga de otra
máquina: si el proyecto estaba indexado bajo otro id con el mismo `root`, el índice adopta la fila y
migra los docs, los chunks, las memorias y el costo al id actual.
po-shell restore <backup-dir> --yes --global
po-shell integrity
po-shell integrity --fix
po-shell integrity --json
```

`restore` requiere `--yes` y mueve el estado anterior a:

```text
~/.po-shell/trash/restore-<timestamp>/<project-id>/
```

Ese directorio es la red de seguridad inmediata.

## Verificación

```bash
po-shell integrity
```

Chequea:

- `config.json` y tareas JSON;
- fases válidas;
- `active` apuntando a una tarea existente;
- líneas corruptas en `events.jsonl`;
- hashes de reviews congelados;
- `PRAGMA integrity_check`;
- memorias Markdown que faltan o están desincronizadas respecto de SQLite.

Códigos:

- **ERROR**: no entregar ni seguir sin reparar.
- **WARN**: revisar; puede ser recuperable.

`po-shell integrity --fix` importa memorias Markdown que falten en SQLite. No sobrescribe memorias existentes ni borra filas.

## Escenarios

### 1. La DB SQLite está corrupta

1. Detené po-shell.
2. Hacé un backup del estado actual si es legible:

```bash
po-shell backup --output ~/po-shell-emergency-$(date +%s)
```

3. Restaurá el último backup sano:

```bash
po-shell restore ~/.po-shell/backups/<project-id>/<timestamp> --yes
po-shell integrity
```

4. Si no hay backup, preservá `~/.po-shell` completo antes de tocar nada. No borres la DB sin copiarla.

### 2. Falta una memoria en SQLite pero existe el Markdown

```bash
po-shell integrity          # debe mostrar WARN memory mirror
po-shell integrity --fix
po-shell integrity
```

El fix solo inserta memorias faltantes. Si hay hashes distintos, revisalos a mano: el Markdown puede ser el mirror viejo.

### 3. Una tarea JSON está corrupta

1. No edites el JSON a ciegas.
2. Buscá el último `task.updated` en `events.jsonl`.
3. Restaurá el backup más cercano o reconstruí la tarea desde el evento.
4. Verificá:

```bash
po-shell integrity
po-shell status
```

`events.jsonl` es append-only y sirve como evidencia, no como replay automático.

### 4. Un review no coincide con su hash

```bash
po-shell integrity
```

No entregues ese cambio. Revisá el diff actual, confirmá que es lo esperado y volvé a congelar:

```bash
po-shell review freeze
```

### 5. Se perdió o corrompió el índice

```bash
po-shell index --rebuild
```

El rebuild preserva las memorias canónicas. No borra `context.db` ni el estado de tareas.

### 6. Se perdió el repositorio

Si el backup tiene `repo.bundle`:

```bash
git clone ~/.po-shell/backups/<project-id>/<timestamp>/repo.bundle <destino>
```

Los archivos sin commitear no están en el bundle. Recuperalos desde el working tree o desde otro backup.

### 7. Se perdió la sesión de Pi

La sesión `.jsonl` es de Pi, no de po-shell. po-shell guarda:

- `session/current` antes de compactar;
- tareas y evidencia en `~/.po-shell/projects/<id>/`;
- memoria durable;
- `docs/features/<slug>.md` cuando corresponde.

Para retomar: abrí la sesión desde su ruta, leé `po-shell status` y buscá `session/current` con `context_search`.

### 8. El estado "desapareció" después de agregar un remote

Síntoma: `po-shell where` muestra un id nuevo con `inicializado: no` y las tareas no aparecen.

Causa: la identidad es `sha256(remote || root)`. Agregar o cambiar el remote cambia el id calculado.

Qué hace po-shell: si el root ya tiene estado bajo otro id, lo adopta (`adoptStateId` en `src/project.js`) en vez de crear un directorio vacío. Verificá:

```bash
po-shell where          # inicializado: sí, con el id viejo
po-shell status
po-shell integrity
```

Si el id calculado ya tuviera su propio estado (dos estados para el mismo root), no hay fusión automática:

1. `po-shell backup`.
2. Copiá a mano `tasks/`, `memory/`, `reviews/` y `agents/` del directorio que quieras conservar.
3. Mové el directorio descartado a `~/.po-shell/trash/`; no lo borres.
4. `po-shell integrity` y `po-shell index`.

Nunca muevas ni borres un directorio de proyecto sin backup previo.

## Restore selectivo

- `--no-db`: no toca `context.db`; útil para recuperar solo tareas, reviews o config, o para conservar
  el índice actual. Ya no hace falta para evitar el choque de `projects.root`: el índice lo resuelve.
- `--global`: restaura también `global-memory/`; por defecto no se toca para no pisar otros proyectos.
- Sin flags: restaura estado del proyecto y el snapshot completo de la DB.

## Seguridad del backup

- El backup puede contener memorias y eventos internos. No lo subas a un repo ni a la nube sin cifrarlo.
- No guardes secretos en tareas, memoria, eventos ni backups.
- `repo.bundle` contiene todo el historial de commits; tratalo como al repositorio.
- La policy no es un sandbox. Un backup no reemplaza el aislamiento del sistema operativo.

## Checklist después de recuperar

```text
[ ] po-shell integrity
[ ] po-shell status
[ ] po-shell index
[ ] po-shell context search "<tema>" para verificar memoria
[ ] revisar tarea activa y próximo paso
[ ] correr el check del proyecto
[ ] commit de estado si corresponde
```
