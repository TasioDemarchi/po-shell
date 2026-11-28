---
type: feature
status: active
---

# Feature: el worktree del hijo sobrevive a la delegación

Risk: medium

## Outcome

Que el trabajo de un hijo aislado en worktree no desaparezca al terminar la delegación, y que el
padre reciba siempre la ruta, la rama y el diff —también cuando el hijo falla— para poder mergear o
descartar con una decisión.

## Pain

Hoy el worktree del hijo se crea **dentro de su scratch** (`src/worktree.js:52-55`) y el `finally`
de la delegación borra el scratch entero (`extensions/po-shell.ts`, `childScratch.cleanup()`). El
worker tiene prohibido commitear (`prompts/subagents/worker.md:20`). Resultado: **todo cambio no
commiteado de un hijo aislado se pierde, salga bien o mal**, y en el camino de fallo el reporte ni
menciona la ruta ni la rama.

Reproducido en `/tmp`: worktree creado, `a.txt` modificado, `cleanup()` → el directorio ya no existe.

El `README.md § Aislamiento en worktree` promete lo contrario: «el padre reporta la ruta, la rama y
los archivos tocados; mergear o descartar es una decisión del humano». Hoy es imposible.

## Design

- **El worktree vive fuera del scratch y fuera del estado del proyecto**: `~/.po-shell/worktrees/<id>/worktree-<run>`.
  El scratch es temporal (puede estar en `TMPDIR` y systemd lo limpia al reiniciar); el estado del
  proyecto lo copia `po-shell backup` entero, así que meter ahí checkouts completos inflaría el
  backup y dejaría worktrees restaurados apuntando a otro repo. El `finally` sigue borrando el
  scratch, y ya no toca el worktree.
- **Sin export nuevo**: el llamador arma la ruta con `poShellHome(env)` y `poShellPath(ctx.cwd)` (ambos
  ya disponibles) y se la pasa a `createWorktree({ dir })`. El mapa generado (`docs/code-map.md`) no cambia.
- **El reporte de fallo dice dónde quedó el trabajo**: `partialReport` acepta `worktree: { path, branch }`
  y lo imprime junto al `changed so far`; el padre puede revisar, mergear o descartar.
- **Descartar sigue siendo del humano**: `git worktree remove --force <path>` + `git branch -D <branch>`.

## Units

- [x] **U1 — El worktree fuera del scratch.** La delegación crea el worktree bajo
      `~/.po-shell/worktrees/<id>`; el scratch se limpia igual y el worktree sigue ahí. Test en
      `test/worktree.test.js` que crea scratch + worktree, corre `cleanup()` y verifica que el
      directorio y su cambio sobreviven. (D1)
- [x] **U2 — El reporte de fallo con worktree.** `partialReport` imprime `worktree` y `branch` cuando
      los recibe; el camino `status !== ok` le pasa el worktree real. Tests en `test/delegate.test.js`
      con worktree limpio, con diff y sin worktree. (D1)
- [x] **U3 — Los documentos.** `README.md § Aislamiento en worktree` con la ruta nueva y el comando de
      descarte; `PROJECT.md § Pendiente` con el ítem de limpieza al día. (D2)

## Out of scope

- Commitear por el hijo o mergear automáticamente.
- Limpiar worktrees viejos (`po-shell scratch clean` no los conoce todavía).
- Cambiar quién puede aislar: la decisión sigue siendo del humano.

## Decisions

- D1 — El worktree va al home de po-shell (`~/.po-shell/worktrees/<id>`) y no al scratch ni al estado
  del proyecto: el scratch es temporal por diseño, y el estado lo copia el backup entero. El `finally`
  no se condiciona: sigue limpiando lo suyo.
- D2 — La pérdida del worktree se arregla antes que los turnos del worker: es la que destruye trabajo
  y es barata; los turnos (inline de `context_files` + presupuesto derivado) van en una tarea aparte.
