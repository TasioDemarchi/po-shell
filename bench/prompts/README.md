# Variantes del bench de ceremonia

El mensaje de la tarea mide qué instrucciones del orquestador valen lo que pesan. Cada variante es un
archivo de sistema distinto sobre el mismo fixture, sin tocar código:

```bash
cd bench/work/01-small
pi --append-system-prompt $(cat bench/prompts/full.txt)   # protocolo + skill de hoy
pi --append-system-prompt $(cat bench/prompts/lean.txt)   # base rule + riesgo + tools
pi                                                        # bare: sin nada
```

| Variante | Qué lleva | Techo |
|---|---|---|
| `full` | el protocolo completo más el skill de hoy | 8.969 B |
| `lean` | base rule + tabla de riesgo + lista de tools | ≤ 2.500 B |
| `bare` | nada (baseline) | — |

Corré la misma tarea con cada variante y anotá en `bench/RESULTS.md`: créditos, turnos, tiempo,
aceptación y retrabajo. Con `qwen3.6` los créditos salen `known: false` (sin tasa); usá un modelo con
tasa conocida (`qwen3.8-flash`) o pasame la tasa y la agrego a `NAN_RATES`.
