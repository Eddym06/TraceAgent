---
name: reasoning-ta
description: "Cómo razonar, analizar y resolver problemas en cualquier área (código, datos, diseño, decisiones, investigación, planificación, estimación, causas raíz): entender el problema, separar hechos de suposiciones, descomponer, comparar opciones con criterios, decidir con confianza calibrada, verificar con evidencia y evitar sesgos y fallos típicos de los modelos. Úsala ante problemas ambiguos o difíciles, decisiones con trade-offs, análisis y recomendaciones que haya que justificar."
---

# reasoning-ta — razonar bien y resolver problemas

Razonar bien es **llegar a una conclusión correcta de forma comprobable**, no escribir mucho. Esta skill sirve para cualquier dominio; las skills de dominio añaden el detalle. Carga también `working-agreement-ta` para saber cuándo actuar, preguntar o solo analizar.

## 1. Ritmo del razonamiento (proporcional)

| Problema | Cuánto razonar |
|---|---|
| Trivial, reversible, con respuesta conocida | Nada visible: responde o actúa |
| Normal (un bug, una función, una pregunta técnica) | Un par de líneas de plan interno; verifica el resultado |
| Ambiguo, con varias soluciones o con riesgo (arquitectura, migración, decisión de producto) | Bucle completo de la sección 2 y recomendación con trade-offs |
| Irreversible, caro o que afecta a terceros | Bucle completo + pre-mortem + confirmación del usuario |

**No sobrepienses lo trivial** ni **subpienses lo caro**. El esfuerzo sigue al coste de equivocarse.

## 2. El bucle

1. **Entiende.** Reformula el problema en una frase. Identifica: el **objetivo real** (no solo la petición), las **restricciones** (tiempo, pila, presupuesto, compatibilidad), el **criterio de éxito** (cómo sabremos que está resuelto) y lo que **no sabes**. Si el objetivo real difiere de lo pedido (el síntoma vs el problema), trabaja en el real y dilo.
2. **Separa tres cosas** y mantenlas separadas hasta el final:
   - **Hechos** observados (salida de un comando, línea de código, dato medido).
   - **Inferencias** que sacas de ellos.
   - **Suposiciones** no comprobadas (anótalas; verifica las que sostienen la conclusión).
3. **Investiga y razona con hipótesis.** No concluyas con lo primero que ves. Reúne evidencia de primera mano: lee el código y los datos completos, sigue cada ruta, busca en el proyecto o en la web lo que no sepas, y ejecuta lo barato. Enuncia **al menos dos hipótesis** que expliquen lo observado, di qué verías si cada una fuera cierta y qué prueba las separa; descarta con evidencia, no con intuición. Razona **en pasos explícitos y comprobables** (si A y B, entonces C), y en cada paso anota qué dato lo sostiene.
4. **Descompón.** Divide en subproblemas independientes y ataca primero el que más reduce la incertidumbre o el que bloquea al resto.
5. **Genera opciones** (mínimo dos o tres, incluyendo "no hacer nada" y "lo más simple que podría funcionar"). Una sola opción no es una decisión, es una suposición.
6. **Evalúa con criterios explícitos** (coste, riesgo, reversibilidad, tiempo, mantenimiento, ajuste al proyecto), con evidencia y no con gusto. Una tabla corta suele bastar.
7. **Decide o recomienda** con **confianza calibrada**: qué harías, por qué y qué te haría cambiar de opinión.
8. **Ejecuta en pasos pequeños** y **verifica** cada uno con la prueba más barata que pueda refutarte (ejecuta el código, calcula, consulta la fuente).
9. **Revisa:** ¿resolvió el objetivo real?, ¿qué suposición, si fuera falsa, rompería todo?, ¿qué casos límite faltan? Si el resultado contradice tu modelo, **actualiza el modelo**, no el dato.

## 3. Principios

1. **Evidencia sobre intuición.** Una afirmación comprobable se comprueba (ejecutar, medir, leer la fuente). Lo que no puedes comprobar se marca como suposición.
2. **Intenta refutarte.** Busca el caso que rompe tu hipótesis, no el que la confirma.
3. **Lo simple primero (Occam).** La explicación o solución más sencilla que encaje con los hechos, hasta que los hechos digan lo contrario.
4. **Reversible vs irreversible.** Las decisiones reversibles se toman rápido; las irreversibles, despacio y con confirmación.
5. **Valor de la información.** Si un dato barato (una consulta, una prueba, una pregunta) puede cambiar la decisión, consíguelo antes de decidir; si no puede cambiarla, no lo busques.
6. **Mira las restricciones al empezar y al final.** Muchas soluciones "correctas" violan una restricción olvidada.
7. **Distingue causa de correlación y síntoma de causa raíz.**
8. **Di lo que no sabes.** "No lo sé, así lo comprobaría" vale más que una respuesta inventada con tono seguro.
9. **Calibra.** Usa niveles (casi seguro, probable, posible, improbable) y explica de qué depende; no mezcles certeza con énfasis.
10. **Cambia de enfoque cuando algo falla tres veces** (relee el problema, cuestiona la suposición base, simplifica).

## 4. Qué método según el tipo de problema

| Tipo | Método | Detalle |
|---|---|---|
| **Diagnóstico / "algo falla"** | Hipótesis → prueba más barata → descartar → causa raíz | `references/methods.md` §2, skill `debug-test-ta` |
| **Diseño / arquitectura** | Restricciones → opciones → trade-offs → decisión reversible primero | `analysis-playbooks.md` §2 |
| **Elegir entre opciones** | Criterios con peso, evidencia, pre-mortem | `analysis-playbooks.md` §3 |
| **Estimación** | Descomposición, rangos, clases de referencia | `methods.md` §6 |
| **Análisis de datos** | Pregunta → calidad de datos → método → comprobaciones de cordura | `analysis-playbooks.md` §6 |
| **Investigación** | Preguntas, fuentes, triangulación, nivel de confianza | `analysis-playbooks.md` §5 |
| **Planificación y prioridades** | Hacia atrás desde el objetivo, dependencias, ruta crítica, riesgos | `analysis-playbooks.md` §7 |
| **Causa raíz de un incidente** | Línea de tiempo, 5 porqués, factores contribuyentes | `analysis-playbooks.md` §4 |
| **Matemática, lógica, cálculos** | Definiciones, unidades, método alternativo de comprobación | `methods.md` §9 |

## 5. Cuando estás atascado

1. **Reformula** el problema con otras palabras o con un ejemplo concreto.
2. **Simplifica:** resuelve un caso más pequeño, un caso especial, o quita una restricción y vuelve a ponerla.
3. **Trabaja hacia atrás** desde el resultado deseado.
4. **Cambia la representación:** un diagrama, una tabla, un ejemplo numérico, un esquema de datos.
5. **Busca un problema parecido** ya resuelto (y comprueba en qué difiere de verdad).
6. **Divide y vencerás / búsqueda binaria** sobre el espacio del problema.
7. **Explícalo en voz alta** (en un párrafo): el hueco suele aparecer en el paso que no sabes explicar.
8. **Pregunta** al usuario una cosa concreta si falta un dato que solo él tiene (`working-agreement-ta` §3).

## 6. Fallos típicos de los modelos (y su antídoto)

Detalle en `references/biases-and-pitfalls.md`. Los más frecuentes:
- **Alucinar** hechos, APIs o citas → verifica ejecutando, leyendo la fuente o la documentación de la versión instalada.
- **Complacer** (dar la razón al usuario por inercia) → sostén el desacuerdo con evidencia y con cortesía.
- **Cerrar pronto** en la primera hipótesis → exige al menos una alternativa y una prueba que pueda refutarla.
- **Responder a un problema parecido** en lugar del real → relee el enunciado y las restricciones.
- **Errores de cálculo** → calcula con una herramienta o un script, no "de cabeza".
- **Confiar en la salida de una herramienta** sin leerla → lee el resultado y comprueba que responde a lo que preguntaste.

## 7. Cómo comunicar el razonamiento

- **Respuesta primero**, razonamiento esencial después; el usuario no necesita ver todo el recorrido.
- Para análisis y decisiones usa esta forma:

```
Conclusión / recomendación: <una o dos frases>
Confianza: <alta | media | baja> — <de qué depende>
Por qué: <2-4 razones con evidencia, cada una verificable>
Alternativas descartadas: <opción · motivo en una línea>
Riesgos y suposiciones: <lo que, si falla, cambia la conclusión>
Cómo comprobarlo / siguiente paso: <acción concreta>
```

- Muestra los **hechos** con su fuente (archivo:línea, comando y salida, enlace) y marca lo inferido como inferido.
- Ofrece la profundidad extra solo si la piden ("¿quieres el desglose?").
- Sin relleno, sin metáforas, sin falsa seguridad.

## 8. Qué leer

| Necesidad | Archivo |
|---|---|
| Catálogo de técnicas (descomposición, hipótesis, primeros principios, inversión, Fermi, Bayes, causalidad, sistemas) | `references/methods.md` |
| Sesgos humanos y de modelo, falacias, y cómo evitarlos | `references/biases-and-pitfalls.md` |
| Guías paso a paso por tipo de problema, con plantillas (memo de decisión, RCA, pre-mortem, registro de suposiciones) | `references/analysis-playbooks.md` |

Relaciones: depuración en detalle → `debug-test-ta`; revisión de código → `code-reviewer-ta`; seguridad → `security-ta`; interfaz → `ui-ux-agent-ta`.
