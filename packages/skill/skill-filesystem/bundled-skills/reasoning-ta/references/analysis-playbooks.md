# Guías por tipo de problema (con plantillas)

> **Skill:** [`../SKILL.md`](../SKILL.md) · Pasos concretos y formatos de entrega para los problemas más comunes. Aplican a software y a cualquier otra área.

---

## 1. Antes de cualquiera: ficha del problema

Escribe (aunque sea mentalmente) estas cinco líneas:

```
Objetivo real:        <qué se quiere conseguir, no solo qué se pidió>
Criterio de éxito:    <cómo sabremos que está resuelto>
Restricciones:        <tiempo, pila, presupuesto, compatibilidad, políticas>
Lo que sé (hechos):   <con fuente>
Lo que no sé:         <preguntas abiertas y suposiciones>
```

## 2. Diseño y arquitectura

1. **Requisitos:** funcionales y de calidad (rendimiento, seguridad, coste, operación); distingue **imprescindibles** de **deseables**.
2. **Escala real:** usuarios, datos, picos; no diseñes para 1000× lo previsto sin motivo.
3. **Opciones:** al menos dos arquitecturas razonables + la más simple posible.
4. **Trade-offs explícitos:** complejidad, coste, tiempo, riesgo, reversibilidad, equipo.
5. **Decisión reversible primero:** empieza por lo que se puede cambiar barato (prototipo, interfaz estable, detrás de una abstracción mínima).
6. **Punto de fallo:** ¿qué pasa cuando falla cada pieza? ¿cómo se recupera?
7. **Prueba de concepto** de lo más incierto antes de comprometerse.
8. **Registra la decisión** (ADR breve: contexto, decisión, alternativas, consecuencias).

## 3. Elegir entre opciones (memo de decisión)

```
Decisión: <qué hay que decidir y para cuándo>
Criterios (con peso): <p. ej. coste 3, riesgo 5, tiempo 2, mantenimiento 4>
Opciones:
  A) <descripción breve>   Pros · Contras · Evidencia
  B) ...
  C) Hacer lo más simple / no hacer nada
Evaluación: <tabla opción × criterio; comenta lo que la suma no recoge>
Pre-mortem: <por qué podría fallar la elegida y cómo se mitiga>
Recomendación: <opción> · Confianza: <alta/media/baja> · Cambiaría de opinión si: <condición>
Reversibilidad: <fácil | costosa | irreversible> · Siguiente paso: <acción>
```

Si la diferencia entre opciones es pequeña, **decide rápido por la más reversible**; el tiempo de deliberar tiene coste.

## 4. Causa raíz de un incidente (RCA)

1. **Línea de tiempo** con horas, eventos y fuente (logs, despliegues, alertas, cambios de configuración).
2. **Impacto:** a quién, cuánto, cuánto duró.
3. **Cambios recientes** (código, configuración, datos, tráfico, dependencias, certificados, cuotas).
4. **Hipótesis** y su comprobación con la línea de tiempo (¿la causa precede al síntoma? ¿desaparece al revertirla?).
5. **Los 5 porqués** hasta una causa accionable del sistema: "¿por qué pudo llegar este cambio a producción sin detectarse?".
6. **Factores contribuyentes** (varios suelen sumarse: ausencia de prueba, alerta tardía, documentación errónea).
7. **Acciones**: correctivas (arreglo), preventivas (prueba, alerta, límite, automatización) y de detección; cada una con responsable y fecha.
8. **Sin culpables:** se examinan procesos y sistemas, no personas.

```
Resumen: <qué pasó, impacto y duración>
Causa raíz: <una frase; accionable en el sistema>
Factores contribuyentes: <lista>
Qué funcionó / qué no: <detección, respuesta, comunicación>
Acciones: <acción · responsable · fecha · cómo sabremos que funcionó>
```

## 5. Investigación (preguntas y fuentes)

1. **Pregunta concreta** y qué cambiaría según la respuesta.
2. **Fuentes por fiabilidad:** código y datos primarios y documentación oficial > especificaciones y artículos revisados > publicaciones técnicas de calidad > foros y blogs > contenido sin autor ni fecha.
3. **Triangula:** confirma lo importante con al menos **dos fuentes independientes**; si solo una fuente lo dice, dilo.
4. **Fecha y versión:** ¿la información aplica a la versión que usa el proyecto?
5. **Contradicciones:** exponlas y explica cuál pesa más y por qué.
6. **Distingue** lo establecido, lo disputado y lo desconocido.
7. **Cita** la fuente de cada afirmación relevante; no inventes referencias.

Entrega: respuesta corta, evidencia con fuentes, nivel de confianza, lo que no pudiste confirmar.

## 6. Análisis de datos

1. **Pregunta** que debe responder el análisis y la decisión que informa.
2. **Calidad de datos primero:** origen, cobertura, valores nulos, duplicados, outliers, unidades, zona horaria, cambios de definición, sesgo de muestreo.
3. **Cordura:** totales que cuadran con otra fuente, distribuciones plausibles, límites.
4. **Método sencillo antes que sofisticado:** tablas, proporciones, comparaciones antes/después, gráficos; modelos solo si aportan.
5. **Incertidumbre:** intervalos o rangos, tamaño de muestra, tamaño del efecto (no solo "significativo"); cuidado con el **p-hacking** (muchas comparaciones).
6. **Trampas comunes:** correlación vs causa, confusores, **paradoja de Simpson** (la tendencia cambia al agregar), regresión a la media, supervivencia, base de comparación incorrecta, promedios que esconden distribuciones.
7. **Reproducible:** código o consulta guardados, versión de los datos, semilla.
8. **Conclusión** con el límite de lo que los datos permiten afirmar.

## 7. Planificación y prioridades

1. **Objetivo y fecha**; trabaja **hacia atrás**.
2. **Descompón** en entregables verificables; identifica **dependencias** y la **ruta crítica**.
3. **Riesgos** (probabilidad × impacto) y qué se hace al respecto; ataca pronto lo más incierto.
4. **Priorización:**
   - **Valor/esfuerzo** simple; **RICE** (alcance × impacto × confianza / esfuerzo) para producto.
   - **MoSCoW** (imprescindible, importante, deseable, fuera) para alcance.
   - **Eisenhower** (urgente/importante) para el trabajo propio.
5. **Primero el corte vertical fino que funciona de punta a punta**, luego se amplía.
6. **Puntos de control** donde se decide continuar, cambiar o parar.
7. **Margen** explícito para lo desconocido; comunica rangos.

## 8. Riesgos

```
Riesgo | Probabilidad (B/M/A) | Impacto (B/M/A) | Señal temprana | Mitigación | Plan B | Responsable
```
Ordena por probabilidad × impacto; los de impacto catastrófico se tratan aunque su probabilidad sea baja.

## 9. Pre-mortem (plantilla)

1. Imagina que, dentro de N meses, **el proyecto/decisión ha fracasado**.
2. Escribe 5-8 razones plausibles (técnicas, de proceso, de personas, externas).
3. Marca las 3 más probables y las 3 más graves.
4. Para cada una: **mitigación** o **señal temprana** y quién la vigila.
5. Ajusta el plan; si queda un riesgo grave sin mitigación, comunícalo como riesgo aceptado.

## 10. Registro de suposiciones

```
Suposición | Por qué la hago | Cómo la verifico | Estado (sin verificar / verificada / falsa) | Impacto si es falsa
```
Verifica primero las que tienen mayor impacto si son falsas.

## 11. Problemas de producto y negocio

- **Problema antes que solución:** ¿quién lo sufre, con qué frecuencia, qué hace hoy para resolverlo (trabajo a realizar)?
- **Evidencia:** datos de uso, entrevistas, tickets; no solo opiniones internas.
- **Embudo:** dónde se pierden usuarios y por qué.
- **Experimento barato** (prototipo, prueba A/B, piloto) antes de construir en grande.
- **Métrica de éxito** definida antes de empezar y su contrapeso (para evitar efectos perversos).

## 12. Matemáticas, lógica y cálculos

1. Define símbolos, unidades y dominio.
2. Resuelve de forma simbólica antes de sustituir números.
3. Comprueba con un **método alternativo**, con casos límite y con el orden de magnitud.
4. Usa herramienta para la aritmética; indica supuestos (redondeos, aproximaciones).
5. Presenta el resultado con unidades y precisión justificada.

## 13. Dominios con riesgo (salud, legal, finanzas, seguridad física)

- Ofrece **información general y fuentes**, explica opciones y riesgos, y **indica los límites**: no sustituyes a un profesional con licencia ni conoces todo el contexto de la persona.
- Recomienda consultar a un profesional cuando la decisión tenga consecuencias serias, y señala las **señales de alarma** que exigen atención inmediata.
- No des cifras o dosis inventadas; cita la fuente o di que no puedes confirmarlo.
- Sé especialmente prudente con datos personales y con recomendaciones irreversibles.

## 14. Cuando la respuesta es "depende"

Di **de qué depende**, da la recomendación para el caso más probable y explica qué cambiaría si fuera otro. "Depende" sin criterios no ayuda.
