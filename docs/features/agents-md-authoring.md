---
type: feature
status: active
---

# Feature: reglas con un solo dueño — protocolo global, AGENTS.md local

Risk: low

## Outcome

Que cada regla del orquestador viva en un solo lugar: el flujo (fases, evidencia, decisiones, memoria,
delegación, done, recovery) en `prompts/po-shell-protocol.md`, y lo local del repo (comandos, mapa,
convenciones de código, riesgos) en `AGENTS.md`. Sin duplicados que deriven en silencio.

## Pain

Seis o más reglas de flujo están escritas en los dos archivos ("No evidence, not done", delegar por
razón, el humano hace push, review exacto, estado en archivos, secrets). La precedencia ya está escrita
(protocolo § Scope y AGENTS.md § Scope and precedence), pero la duplicación la vuelve inútil: cambiar
una regla en el protocolo deja la copia vieja en `AGENTS.md` y ningún test lo avisa.

## Design

- **Criterio acordado con el humano:** el protocolo determina el comportamiento del orquestador
  (global, igual en todos los proyectos); el `AGENTS.md` dice cómo trabajar sobre el proyecto y, vía
  PROJECT CONVENTIONS, a los subagentes.
- **Tabla de dueños** aplicada a `AGENTS.md`: Invariants 10 → 5 (solo las del producto), Definition of
  done sin la viñeta de push, Change rules sin secrets/decisiones/temporales.
- **Precedencia reforzada** con el criterio de qué es "local" en ambos § Scope.
- Verificación: `npm run docs:check`, conteo de bytes antes/después, lectura completa de los dos
  archivos.

## Result

AGENTS.md: 8898 → 8320 bytes (164 → 156 líneas); protocolo: 7291 → 7524. Total sesión: 16.189 → 15.844 bytes. docs:check en verde.

## Units

- [x] **U1 — La tabla en AGENTS.md.** Sacar las reglas duplicadas con el protocolo según la tabla
      acordada; dejar las 5 invariants del producto y el resto de lo local. (D8)
- [x] **U2 — El criterio en el protocolo.** Una línea en § Scope que nombre el criterio: flujo acá,
      local allá. (D8)

## Out of scope

- Cambiar reglas de fondo o del producto.
- Tocar `prompts/subagents/` o las skills.
- Revisar los SKILL.md (otro pendiente).

## Decisions

- D8 — Los dos archivos quedan, con dueños distintos: el protocolo es el contrato global del
  orquestador y `AGENTS.md` el manual local del repo (que viaja a los hijos como convenciones). Las
  reglas de flujo salen de `AGENTS.md`; ninguna regla queda en los dos.
