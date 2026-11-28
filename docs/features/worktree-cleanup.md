---
type: feature
status: active
---

# Feature: listar y limpiar los worktrees de la delegación

Risk: high

## Outcome

Que el humano pueda ver qué worktrees dejó la delegación en `~/.po-shell/worktrees/<id>` y
descartarlos con un comando, con la rama conservada salvo que pida lo contrario.

## Pain

Desde `worktree-retention` los worktrees sobreviven a la delegación (era el punto), pero nadie los
lista ni los borra: se acumulan checkouts completos fuera del scratch y `po-shell scratch clean` no los
toca porque no son scratch. El único camino es `git worktree remove` a mano, ruta por ruta.

## Design

- **Sin ledger**: la carpeta `~/.po-shell/worktrees/<id>/worktree-*` es la lista. Cada entry se
  enriquece con `git -C <path> rev-parse --abbrev-ref HEAD` (rama) y `worktreeChanges` (archivos
  sucios). El directorio lo arma un helper compartido con la delegación, para no tener dos fórmulas.
- **La rama se conserva por defecto**: limpiar libera el checkout, no los commits. `--delete-branch`
  es opt-in y explícito.
- **Sucio no se borra solo**: si el worktree tiene cambios sin commitear, se rechaza salvo `--force`;
  el mensaje nombra los archivos. El default es el camino seguro.
- **`--yes` obligatorio para borrar**: sin él, el comando imprime lo que haría y sale. Igual que
  `restore`.
- **Solo el proyecto activo**: `po-shell worktrees` mira el id del cwd; limpiar el estado de otros
  proyectos no es parte de esto.

## Units

- [x] **U1 — El helper y la lista.** `worktreesDir(cwd, env)` compartido, `listWorktrees(cwd, env)`
      con rama y archivos sucios; la delegación usa el mismo helper. Test en `test/worktree.test.js`.
      (D6)
- [x] **U2 — El comando.** `po-shell worktrees [list]` y `worktrees clean [<name>|--all] [--yes]
      [--force] [--delete-branch]`, con `--json`. Tests del rechazo por sucio, del `--yes` faltante y
      de conservar la rama. (D6)

## Out of scope

- Limpiar worktrees de otros proyectos.
- Borrar ramas por defecto.
- Automatizar la limpieza sin que el humano la pida.

## Decisions

- D6 — La limpieza es del humano y segura por defecto: `--yes` para borrar, rama conservada, worktree
  sucio rechazado salvo `--force`. Sin ledger: la carpeta y `git worktree list` son la fuente.
