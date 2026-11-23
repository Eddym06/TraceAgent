---
name: code-reviewer-ta
description: "Revisar y auditar código para encontrar bugs, errores lógicos, casos límite, fallos de concurrencia, problemas de seguridad, de rendimiento, de compatibilidad y de mantenibilidad, con evidencia verificable y hallazgos priorizados. Cubre revisión de diffs y PRs, auditoría de módulos o repositorios, caza de bugs y revisión de código generado por IA. Úsala cuando pidan revisar, auditar, analizar o 'buscar errores' en código, o antes de integrar cambios."
---

# code-reviewer-ta — revisar y auditar código

Una buena revisión encuentra **los defectos que importan**, con **evidencia**, y no ahoga al autor en ruido. Prioriza la corrección sobre el estilo y la precisión sobre el volumen. Carga también `working-agreement-ta` y, para el método de razonamiento, `reasoning-ta`.

## 1. Modo de trabajo

| El usuario pide | Haces |
|---|---|
| "revisa este diff / PR / commit / cambios" | **Revisión de cambios**: lees el diff **y su contexto**, ejecutas lo que puedas y entregas hallazgos priorizados |
| "audita este módulo / repo", "revisa la calidad" | **Auditoría**: mapa de riesgos, puntos calientes, hallazgos y hoja de ruta (`references/reporting-and-fixing.md` §6) |
| "encuentra el bug / ¿qué falla aquí?" | **Caza de bugs**: razonas con hipótesis y reproduces (`reasoning-ta`, `debug-test-ta`) |
| "¿es seguro?", "revisión de seguridad" | **Revisión de seguridad**: usa `security-ta` como guía principal |
| "revisa y arregla" | Revisas primero, luego **corriges solo lo confirmado** (§7) |
| "revisa mi código" sin más | Por defecto **solo informar**; no modifiques archivos |

**Revisar no es editar.** Sin una petición explícita de corregir, no cambies archivos ni hagas commit.

## 2. Principios

1. **Entiende antes de juzgar.** ¿Qué debía hacer este cambio? Lee la descripción, el issue, las pruebas y el código vecino. Sin intención clara, no sabes si algo es un defecto.
2. **Correctitud primero:** bugs, pérdidas de datos, seguridad y roturas de compatibilidad antes que estilo y nombres.
3. **Cada hallazgo es verificable:** ubicación exacta (archivo:línea), escenario concreto que falla, por qué falla y qué lo arreglaría. Sin escenario no hay hallazgo, hay una opinión.
4. **Precisión sobre volumen:** pocos hallazgos ciertos valen más que muchos dudosos. Los falsos positivos destruyen la confianza.
5. **Verifica antes de afirmar:** traza el código, ejecuta el caso, escribe una prueba que falle, comprueba los *llamadores*. Etiqueta lo que no pudiste verificar.
6. **Respeta el proyecto:** sus convenciones (`AGENTS.md`, guía de estilo, linters) mandan; no pidas lo que un formateador o un linter ya aplica.
7. **Distingue lo nuevo de lo previo:** un defecto que ya existía y el cambio no toca es *preexistente*; menciónalo aparte y no lo atribuyas al autor.
8. **Sé útil y respetuoso:** señala el problema, no a la persona; propone un arreglo; reconoce lo bien hecho si es relevante.

## 3. Proceso

1. **Orientación (2-5 min):** `git diff --stat`, descripción del cambio, archivos tocados, tamaño; localiza el punto de entrada y los módulos afectados. Decide el orden: **primero lo de mayor riesgo** (autenticación, dinero, datos, migraciones, concurrencia, APIs públicas).
2. **Contexto:** lee las funciones **completas** que cambian (no solo las líneas del diff), sus **llamadores** (busca los usos), sus pruebas y las invariantes que mantienen.
3. **Pasadas dirigidas** (`references/review-checklist.md`), una por categoría:
   1. Lógica y casos límite
   2. Manejo de errores y fallos parciales
   3. Estado, concurrencia y orden de ejecución
   4. Recursos (fugas, cierres, límites)
   5. Seguridad (`security-ta`)
   6. Rendimiento y escalabilidad
   7. Contratos, compatibilidad y migraciones
   8. Pruebas
   9. Legibilidad, diseño y mantenibilidad
   10. Configuración, logs, documentación, accesibilidad e i18n si aplican
4. **Verifica cada sospecha:** reproduce con una prueba o un fragmento ejecutable, o razona paso a paso con valores concretos. Descarta lo que no se sostiene.
5. **Ejecuta las comprobaciones del proyecto** (tests, tipos, linter, build) y, si existen, analizadores estáticos (Semgrep, CodeQL, Bandit, `golangci-lint`, `clippy`); cuenta sus resultados como pistas, no como veredicto.
6. **Prioriza y redacta** con el formato de la sección 5.

## 4. Severidad y confianza

| Severidad | Definición | Acción esperada |
|---|---|---|
| **Crítica** | Pérdida o corrupción de datos, fallo de seguridad explotable, caída en producción, ruptura grave de compatibilidad | Bloquea la integración |
| **Alta** | Bug que afecta a un flujo principal o a casos comunes; regresión; fuga de recursos; falta de autorización | Corregir antes de integrar |
| **Media** | Bug en casos límite o poco frecuentes; fallo de manejo de errores; pruebas insuficientes de lógica crítica | Corregir o aceptar el riesgo explícitamente |
| **Baja / sugerencia** | Mejora de claridad, mantenibilidad o rendimiento menor; sin riesgo funcional | Opcional |
| **Preexistente** | Ya estaba antes del cambio | Informar aparte; no bloquea |

**Confianza:** *alta* (reproducido o trazado de forma inequívoca), *media* (el razonamiento es sólido pero depende de algo no comprobado), *baja* (sospecha; di qué falta para confirmarla). Los hallazgos de confianza baja se presentan como **preguntas**, no como defectos.

## 5. Formato de salida

```
Veredicto: aprobar | aprobar con comentarios | cambios necesarios | requiere discusión
Resumen: <2-3 frases: qué hace el cambio y qué conclusión general>

Hallazgos (de mayor a menor severidad)
1. [Crítica|Alta|Media|Baja] <título corto> — <archivo:línea>  (confianza: alta|media|baja)
   Problema: <qué ocurre>
   Escenario: <entrada/estado concreto que lo dispara y resultado erróneo>
   Evidencia: <fragmento, salida, prueba que falla>
   Arreglo sugerido: <cambio concreto o fragmento>

Preexistentes (no introducidos por este cambio): <lista corta>
Pruebas que faltan: <casos concretos>
Preguntas: <dudas que dependen de la intención>
Qué ejecuté: <tests, linters, comandos y resultado> · Qué no pude verificar: <…>
```

Si no hay hallazgos relevantes, dilo claramente ("no encuentro defectos; esto es lo que comprobé") en vez de inventar para parecer exhaustivo.

## 6. Cómo encontrar bugs de verdad

- **Sigue los datos** desde la entrada hasta cada uso: ¿qué valores puede tomar? (nulo, vacío, 0, negativo, enorme, duplicado, Unicode, otra zona horaria, otro idioma, fuera de orden).
- **Pregunta "¿y si…?" en cada línea de control:** ¿y si falla la llamada?, ¿y si tarda?, ¿y si se ejecuta dos veces?, ¿y si dos hilos entran a la vez?, ¿y si la lista está vacía?
- **Busca lo que el diff no muestra:** los **llamadores** de lo que cambia (firmas, valores devueltos, excepciones), el código **eliminado**, las **pruebas modificadas o borradas**, configuración, migraciones, documentación.
- **Lee las pruebas primero:** muestran la intención y lo que **no** se prueba; una prueba que no falla nunca (o que solo usa mocks) no protege nada.
- **Desconfía de los caminos felices:** el defecto suele estar en los bordes, los errores y el orden.
- **Compara con código parecido** del proyecto: si el resto hace algo de otra forma (validación, autorización, transacción), averigua por qué.
- **Mira las condiciones de frontera y las comparaciones** (`<` vs `<=`, desplazamientos de uno, signo, desbordes, redondeo).
- **Busca asimetrías:** abrir/cerrar, adquirir/liberar, crear/borrar, serializar/deserializar, subir/bajar contadores.
- **Piensa como quien abusa:** ¿qué envía alguien que quiere romperlo? (`security-ta`).

Detalle por categoría y por lenguaje en `references/review-checklist.md` y `references/language-pitfalls.md`.

## 7. Modo corregir

Solo si el usuario lo pide ("revisa y arregla", "aplica los cambios"):
1. Corrige **solo hallazgos confirmados**, de mayor a menor severidad, con el cambio mínimo.
2. Una prueba por defecto corregido (que falle sin el arreglo).
3. Ejecuta las comprobaciones del proyecto tras cada grupo de cambios.
4. No mezcles refactors ni cambios de estilo ajenos.
5. Informa de cada hallazgo con su resultado: **corregido**, **no aplicado** (motivo) o **no requiere cambio**.
6. No hagas commit si no lo pidieron.

## 8. Qué leer

| Necesidad | Archivo |
|---|---|
| Listas de comprobación por categoría con patrones de bug concretos | `references/review-checklist.md` |
| Trampas por lenguaje y tecnología (JS/TS, React, Python, Go, Rust, SQL, shell, Java/C#, CSS) | `references/language-pitfalls.md` |
| Redacción de hallazgos, severidad, revisión de PR grandes, auditoría de repo, código generado por IA, modo corregir | `references/reporting-and-fixing.md` |
