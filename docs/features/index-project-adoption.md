---
type: feature
status: active
---

# Feature: el índice adopta un proyecto por `root`, no solo por `id`

Risk: high

## Outcome

Que después de un `po-shell restore` cuyo `context.db` viene de otra máquina o de otro checkout,
`po-shell index --rebuild` funcione sin `--no-db`: el índice reconoce el proyecto por su `root` y
migra las filas al id actual en vez de insertar una segunda.

## Pain

`upsertProject` resuelve el conflicto solo por `id` (`indexer.js:224`). Si el `context.db` restaurado
tiene la fila de ese `root` con el id viejo —el id sale del remote o del path, y cualquiera de los dos
cambia al migrar—, el `INSERT` del id nuevo choca con el `UNIQUE(root)`:

```
UNIQUE constraint failed: projects.root
```

Hoy el bootstrap lo esquiva restaurando con `--no-db` y reindexando desde el estado
(`docs/recovery.md:50`). El runbook queda mintiendo: el restore completo no se puede reindexar.

## Design

- **Reconocer por `root` y migrar, no borrar**: si existe una fila de `projects` con el mismo `root` y
  otro `id`, se actualizan `projects.id`, `docs.project_id`, `doc_chunks.project_id` y
  `memories.project_id` al id actual. Las memorias son canónicas en SQLite y no se borran.
- **Idempotente**: si no hay choque, el `INSERT ... ON CONFLICT(id)` de siempre.
- **Sin tocar el esquema** ni los triggers de FTS: la migración es un `UPDATE` de `project_id`.
- **Sin exports nuevos**: cambia el cuerpo de `upsertProject`.

## Units

- [x] **U1 — La adopción por root.** `upsertProject` migra las filas cuando el `root` ya existe con
      otro id y después inserta/actualiza. Test en `test/indexer.test.js`: DB sembrada con
      `projects(id_viejo, root)` + una memoria, `indexProject` con el id nuevo no tira, queda **una**
      fila de proyecto con el id nuevo, la memoria sobrevive y los docs quedan bajo el id nuevo. (D7)

## Out of scope

- Cambiar cómo se calcula el id del proyecto.
- Borrar filas de otros proyectos que no compartan `root`.
- El caso de dos filas con el mismo `root` (imposible por el `UNIQUE`).

## Decisions

- D7 — La reconciliación del índice es por `root`: adoptar y migrar las filas al id actual preserva la
  memoria canónica. Borrar y reinsertar hubiera sido más simple, pero perdería memorias que el índice
  no puede reconstruir.
