---
name: debug-test-ta
description: "Depurar errores, escribir y mejorar pruebas, y diagnosticar rendimiento en cualquier proyecto (TypeScript/Node, Python, Go, Rust, web y backend). Método: reproducir, aislar, hipótesis, causa raíz, arreglo mínimo y test de regresión; estrategia de tests (unitarios, integración, e2e, visuales, contratos, propiedades, mutación); profiling con medición antes y después. Úsala ante fallos, comportamiento raro, tests flaky, falta de cobertura útil o lentitud."
---

# debug-test-ta — depurar, probar y medir

Los errores se arreglan con evidencia, no con intuición, y los arreglos se protegen con una prueba que falla antes y pasa después. Carga también `working-agreement-ta`.

## 1. Qué modo es

| El usuario pide | Haces |
|---|---|
| "no funciona", "falla", "error", "se rompe", "a veces pasa" | **Depurar**: reproduces, encuentras la causa raíz, arreglas y dejas una prueba de regresión |
| "¿por qué pasa esto?", "analiza este fallo" | **Diagnosticar sin editar**: causa probable con evidencia, cómo la confirmarías y el arreglo propuesto |
| "añade tests", "cubre esto", "mejora los tests", "tests flaky" | **Probar**: eliges nivel y herramienta, escribes pruebas de comportamiento y las ejecutas |
| "va lento", "optimiza", "consume mucha memoria" | **Medir**: perfilas, aíslas el cuello de botella real, cambias una cosa y vuelves a medir |
| "recomiéndame qué probar / cómo testear" | **Analizar**: estrategia por riesgo con prioridades; no escribes nada |

## 2. Bucle de depuración (obligatorio)

1. **Reproduce.** Sin una reproducción fiable no hay arreglo verificable. Obtén la entrada, el entorno y los pasos exactos; ejecútalos y observa el fallo con tus propios ojos. Si es intermitente, aumenta la frecuencia (bucle, estrés, semillas fijas, sincronización forzada).
2. **Minimiza.** Reduce hasta el caso más pequeño que sigue fallando: quita datos, módulos, pasos. El caso mínimo suele señalar la causa.
3. **Observa antes de teorizar.** Lee el error **completo** y su causa original (`Caused by`, primera excepción, no la última). Añade evidencia: trazas, valores intermedios, estado antes y después.
4. **Formula una hipótesis concreta y refutable** ("falla porque X llega nulo cuando Y") y diseña la prueba más barata que la confirme o la descarte. Una variable por vez.
5. **Localiza la causa raíz**, no el síntoma: ¿por qué llegó ese valor?, ¿quién rompió la suposición?, ¿cuándo empezó a fallar (`git bisect`)?
6. **Arregla con el cambio mínimo** que corrige la causa y respeta las convenciones del código. Sin refactors de paso.
7. **Escribe la prueba de regresión** que falla sin el arreglo y pasa con él; asegúrate de haberla visto fallar.
8. **Verifica:** la reproducción original, la suite relacionada y los casos vecinos. Revisa que no escondas el error (`try/catch` vacío, `skip`, `@ts-ignore`, aumentar el timeout).
9. **Informa:** causa raíz, evidencia, qué cambió, prueba añadida y qué no pudiste confirmar.

**Reglas de hierro:** sin reproducción no hay arreglo; no "pruebes cosas" sin hipótesis; tres intentos sin progreso → cambia de enfoque (revisa suposiciones, versión, entorno, caché, ruta equivocada); nunca borres, silencies ni marques como "skip" una prueba para que pase.

## 3. Estrategia de pruebas (resumen)

- **Prueba comportamiento observable**, no detalles internos. Una prueba rota por un refactor sin cambio de comportamiento es una mala prueba.
- **Prioriza por riesgo y valor:** lógica de negocio, bordes y errores, integraciones entre módulos, flujos críticos del usuario; no persigas un porcentaje de cobertura.
- **Forma de la suite:** muchas pruebas rápidas de unidad y de integración con dependencias reales cuando sean baratas (base de datos en contenedor, servidor en memoria), y **pocas** e2e para los caminos críticos.
- **Deterministas, aisladas y rápidas:** controla tiempo, aleatoriedad, red y orden; sin dependencias entre pruebas.
- **Mocks solo en las fronteras** (HTTP externo, reloj, correo, pagos), nunca de tu propio código interno sin motivo.
- **Un test = un comportamiento**, con nombre que lo describe ("rechaza el pedido si el stock es cero").
- **Prueba primero cuando arreglas un bug** y cuando el comportamiento esperado está claro.

Detalle, herramientas por lenguaje y plantillas: `references/testing.md`.

## 4. Rendimiento (resumen)

1. Define la métrica y el presupuesto (p. ej. LCP < 2.5 s, p95 < 200 ms).
2. **Mide en condiciones reales** (build de producción, datos realistas) y guarda la línea base.
3. **Perfila** para encontrar el cuello de botella verdadero; no optimices a ojo.
4. Cambia **una cosa**, mide otra vez, conserva solo lo que mejora de forma significativa y no empeora la legibilidad sin motivo.
5. Deja un test o presupuesto que evite la regresión.

Detalle: `references/performance.md`.

## 5. Qué leer

| Necesidad | Archivo |
|---|---|
| Técnicas de depuración, `git bisect`, entorno, concurrencia, memoria, front y back | `references/debugging.md` |
| Estrategia y herramientas de test, plantillas, flaky, cobertura, mutación | `references/testing.md` |
| Profiling web y backend, benchmarks, carga | `references/performance.md` |

Relaciones: errores de interfaz y accesibilidad → `ui-ux-agent-ta`; vulnerabilidades → `security-ta`; bases de datos lentas → `backend-data-ta`; CI y despliegue → `delivery-ta`.

## 6. Informe

```
Causa raíz: <qué falla y por qué>
Evidencia: <salida, traza, comparación antes/después>
Arreglo: <qué cambió y dónde>
Prueba: <test añadido; falla sin el arreglo y pasa con él>
Verificado: <comandos ejecutados y resultado>
No verificado / riesgos: <lo que falta>
```
