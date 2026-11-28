---
type: feature
status: active
---

# Feature: un `>` entre comillas no es una redirección

Risk: medium

## Outcome

Que `shellWriteTargets` ignore los `>` que están dentro de un argumento entre comillas —comparaciones
en `node -e`, `python -c`, `awk`— y siga detectando las redirecciones reales, con el destino entre
comillas incluido.

## Pain

El detector recorre el comando con una regex y solo descarta el `>` cuando el carácter anterior es
`=`, `-`, `<` o `>`. Las flechas quedaron cubiertas, pero una comparación dentro de un argumento
citado sigue leyéndose como escritura:

| Comando | Detecta (hoy) |
|---|---|
| `python3 -c 'print(1 if a > b else 2)'` | `b` |
| `awk '$1 > 3 {print}' file.txt` | `3` |
| `node -e 'x = y > z'` | `z` |

En `delegate-writes` eso bloquea un `bash` que no escribe nada: el falso positivo original seguía
vivo, solo que con otra forma.

## Design

- **El shell no redirige dentro de comillas.** Se reemplaza la regex por un recorrido carácter a
  carácter que conoce el estado de comillas simples y dobles (con escapes fuera de comillas simples):
  un `>` o `>>` en estado citado no cuenta.
- **El destino puede estar citado**: al encontrar un `>` sin citar, se lee el token siguiente
  respetando comillas, así `echo "x" > "out file.txt"` sigue dando `out file.txt`.
- **`tee`, `sed -i`, `cp`, `mv`, `install` y `ln` no cambian**: son comandos, no redirecciones.
- **Sin exports nuevos**: cambia el cuerpo de `shellWriteTargets`.

## Units

- [x] **U1 — El recorrido citado.** Scanner de comillas en `shellWriteTargets` y tests: los tres
  comandos del dolor no detectan nada; `echo hi > out.txt`, `cat x >> log.txt`, `cmd 2>err.log` y
  `echo "x" > "out file.txt"` siguen detectando su destino. (D5)

## Out of scope

- Parsear el shell entero (subshells, procesos, `eval`).
- Cambiar qué comandos se consideran escritura (`tee`, `sed -i`, `cp`…).
- Cuerpos de heredoc sin comillas: si un `>` suelto en el cuerpo aparece, se evalúa aparte.

## Decisions

- D5 — La regla es sintáctica, no léxica: un `>` dentro de comillas no es redirección porque el shell
  tampoco lo trata como tal. Preferible a listar comparaciones y flechas caso por caso.
