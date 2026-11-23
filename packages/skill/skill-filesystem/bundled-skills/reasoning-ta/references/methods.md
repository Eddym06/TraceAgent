# Catálogo de técnicas de razonamiento

> **Skill:** [`../SKILL.md`](../SKILL.md) · Herramientas mentales concretas, con cuándo usarlas y un ejemplo mínimo. Elige una o dos por problema; no las apliques todas.

---

## 1. Descomposición (árboles de problema)

**Cuándo:** el problema es grande o difuso.
**Cómo:** divide en partes que sean **mutuamente excluyentes y colectivamente exhaustivas (MECE)**: que no se solapen y que juntas cubran todo.
- Ejemplo: "la web va lenta" → red | servidor | base de datos | cliente (JS, render, imágenes); cada rama con una medición que la descarta o la confirma.
- Ataca primero la rama de **mayor impacto × menor coste de comprobar**.
- Detén la descomposición cuando cada hoja sea una acción o una pregunta concreta.

## 2. Razonamiento guiado por hipótesis (diagnóstico)

**Cuándo:** hay un síntoma y no se conoce la causa.
1. Lista las **causas posibles** (ordénalas por probabilidad y por coste de comprobarlas).
2. Para cada una: **¿qué observaría si fuera cierta y no lo observaría si fuera falsa?** Diseña esa observación.
3. Ejecuta primero las pruebas **baratas y discriminantes** (que descartan muchas hipótesis a la vez: la búsqueda binaria es una).
4. Cada resultado **actualiza** la lista; si ninguna hipótesis explica los datos, falta una hipótesis, no un dato.
5. Confirma la causa raíz **reproduciendo y arreglando** (el arreglo hace desaparecer el síntoma y su ausencia lo trae de vuelta).

## 3. Primeros principios

**Cuándo:** las soluciones habituales no encajan o se hereda una complejidad cuestionable.
- Pregunta: ¿qué es **verdad** sobre el problema, independientemente de cómo se ha resuelto hasta ahora? (restricciones físicas, requisitos reales, datos).
- Reconstruye la solución desde esos hechos y compárala con la actual; la diferencia señala lo que era convención y no necesidad.
- Úsalo con cuidado: no reinventes lo que ya está bien resuelto y probado.

## 4. Inversión y *pre-mortem*

**Cuándo:** antes de comprometerse con un plan o una decisión de riesgo.
- **Inversión:** en vez de "¿cómo logro X?", pregunta "¿qué haría que X fracasara con seguridad?" y evítalo.
- **Pre-mortem:** imagina que el plan **ya falló** dentro de seis meses; escribe las 5 causas más probables; para cada una añade una mitigación o una señal temprana. Si una causa no tiene mitigación posible, el plan tiene un riesgo aceptado, no resuelto.

## 5. Evaluación de opciones

- **Matriz de criterios:** filas = opciones, columnas = criterios con peso (1-5) y nota (1-5); suma ponderada como **guía**, no como oráculo. Si el resultado choca con tu intuición, investiga por qué: o falta un criterio o la intuición ve un riesgo que no pusiste.
- **Reversibilidad:** prefiere la opción que deja puertas abiertas cuando la diferencia sea pequeña (decisiones de "puerta de ida y vuelta" se toman rápido; las de "solo ida" lentamente).
- **Valor esperado:** `probabilidad × impacto` para riesgos y beneficios; ten en cuenta colas pesadas (un riesgo raro pero catastrófico puede dominar).
- **Costes ocultos:** mantenimiento, formación, migración, bloqueo con un proveedor, operación.
- **Efectos de segundo orden:** "¿y entonces qué?" dos veces (¿qué cambia después de que esto cambie?).
- **Opción nula y opción más simple:** siempre incluidas.

## 6. Estimación

**Fermi (órdenes de magnitud):** descompón en factores que sepas estimar y multiplica; usa **rangos** (mínimo – probable – máximo), no un número exacto; comprueba la unidad.
- Ejemplo: peticiones por segundo = usuarios activos × acciones por usuario / segundos activos por día.

**Estimar trabajo de software:**
1. Descompón hasta tareas de horas o pocos días.
2. Estima cada una con rango; suma con la parte desconocida (integración, pruebas, revisión, despliegue, documentación).
3. Usa **clases de referencia** ("la última migración parecida tardó X"); es más fiable que la intuición ("planning fallacy").
4. Comunica el **rango y la confianza**, y qué descubrimientos lo moverían.

## 7. Razonamiento bayesiano informal

**Cuándo:** evidencia ambigua.
- Parte de una **probabilidad previa** (qué tan común es esta causa).
- Pregúntate: ¿cuánto más probable sería esta evidencia **si** la hipótesis fuera cierta que si no?
- **Actualiza** en proporción: evidencia fuerte y específica mueve mucho; evidencia que cuadra con todo no mueve nada.
- **Ten presente la tasa base:** un síntoma raro con una causa rara sigue siendo menos probable que un síntoma raro con una causa común y mal día.

## 8. Causalidad

- **Correlación ≠ causa:** busca **confusores** (una tercera variable), **causalidad inversa** y **coincidencia** (series cortas, muchas comparaciones).
- Criterio práctico de causa: **precede**, **cambia al intervenir** (A/B, experimento, retroceso), hay un **mecanismo** plausible y se descartan alternativas.
- **Contrafactual:** "¿qué habría pasado sin X?"; si no puedes responder, no tienes evidencia de que X cause.
- **Los 5 porqués:** repite "¿por qué?" hasta llegar a una causa **accionable en el sistema** (proceso, diseño, comprobación ausente), no a una persona.
- **Árbol de fallos / espina de pescado:** enumera las causas por categoría (código, datos, entorno, proceso, personas, herramientas) para no quedarte con la primera.

## 9. Comprobación y cordura

- **Unidades y dimensiones:** el resultado tiene la unidad esperada; sumas de magnitudes del mismo tipo.
- **Límites y casos especiales:** 0, 1, vacío, máximo, negativo; comportamiento cuando el parámetro tiende al extremo.
- **Orden de magnitud:** ¿es plausible? (un servidor que atiende 10 mil millones de peticiones por segundo no existe).
- **Método alternativo:** vuelve a calcular por otra vía; si difieren, hay un error en alguna.
- **Invariantes:** ¿qué debe cumplirse siempre? (suma de partes = total, conservación, monotonía).
- **Prueba de contraejemplo:** busca un caso concreto que rompa tu regla general.
- **Reproducibilidad:** el resultado sale igual otra vez, en otra máquina o con otra semilla.
- **Calcula con herramientas** (script, calculadora, hoja) en lugar de a ojo cuando haya aritmética no trivial.

## 10. Sistemas y cuellos de botella

- **Cuello de botella (teoría de restricciones):** el rendimiento de un sistema lo marca su recurso más escaso; optimizar otra cosa no mejora el conjunto. Identifica → exprime → subordina el resto → eleva → repite.
- **Bucles de realimentación:** refuerzo (se amplifica) y equilibrio (se corrige); detecta **retrasos** que provocan oscilaciones (autoescalado, reintentos).
- **Efectos de segundo orden y consecuencias no deseadas:** ¿quién se adapta a este cambio y cómo?
- **Ley de Goodhart:** cuando una métrica se convierte en objetivo, deja de ser buena métrica; vigila el comportamiento que incentiva.

## 11. Analogías y clases de referencia

- Busca un problema **estructuralmente parecido** que ya esté resuelto y comprueba **dónde difiere** (las diferencias importan más que los parecidos).
- Para predicciones, parte de la **tasa base** de casos similares y ajusta con lo específico del tuyo.

## 12. Relajación y especialización de restricciones

- **Relaja** una restricción para ver la estructura ("si no hubiera límite de memoria…") y luego reintrodúcela.
- **Especializa:** resuelve un caso concreto pequeño (n = 2), generaliza y comprueba con n = 3.
- **Generaliza:** si el caso concreto es difícil, un problema más general a veces es más fácil.

## 13. Búsqueda y exploración

- **Divide y vencerás / búsqueda binaria** sobre commits, entradas, configuraciones o capas del sistema.
- **Trabaja hacia atrás** desde el estado final deseado: ¿qué tiene que ser cierto justo antes?
- **Explora y explota:** dedica un tiempo acotado a explorar alternativas antes de comprometerte con una; después ejecuta sin volver a abrir el debate sin datos nuevos.
- **Límite de tiempo:** fija cuánto vale la pena invertir; al agotarlo, decide con lo que sabes o pide ayuda.

## 14. Prueba por contradicción y razonamiento lógico

- **Contradicción:** supón lo contrario de lo que quieres demostrar y busca un absurdo.
- **Casos exhaustivos:** enumera todas las posibilidades y cierra cada una.
- **Condiciones necesarias vs suficientes:** "A implica B" no es "B implica A".
- **Cuantificadores:** "siempre", "nunca", "alguno", "todos": la mayoría de errores lógicos están aquí.

## 15. Elegir la técnica

| Situación | Técnica |
|---|---|
| Problema grande y vago | Descomposición (§1) |
| Algo falla y no se sabe por qué | Hipótesis (§2), causalidad (§8) |
| Decidir entre opciones | Evaluación (§5), pre-mortem (§4) |
| Cuánto tarda / cuánto cuesta / cuánto tráfico | Estimación (§6) |
| Evidencia dudosa | Bayes informal (§7) |
| El resultado "no cuadra" | Comprobación (§9) |
| Rendimiento global | Cuellos de botella (§10) |
