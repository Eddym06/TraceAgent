# Casos de referencia: qué hacen bien y qué corregir

> **Skill:** [`../SKILL.md`](../SKILL.md) · Dos proyectos reales de nivel profesional, destilados en decisiones reutilizables. Úsalos para calibrar el listón según el tipo de trabajo. Si el usuario tiene proyectos propios que quiere como referencia, léelos con el mismo método: pila, tokens, tipografía, movimiento, estados, accesibilidad, y qué no copiarías.

---

## 1. Landing editorial en HTML, CSS y TypeScript sin framework (producto ficticio "Krono")

**Qué es:** sitio de producto en modo oscuro, Vite + TypeScript vanilla, CSS propio dividido en cuatro archivos (`base`, `hero`, `sections`, `motion`), fuentes autoalojadas, cero librerías de UI ni de animación. 130 KB de código fuente en total.

**Qué hace bien (copia la idea, no el código):**
1. **Contraste tipográfico dentro de un mismo titular.** Grotesca variable para la afirmación y serif itálica para la parte emocional, más mono para etiquetas técnicas. Tres familias con roles claros dan carácter sin decoración.
2. **Paleta mínima y escalonada por opacidad.** Tinta casi negra, "papel" cálido y una escala de transparencias (90/72/56/40/26 %) para jerarquía de texto, líneas con tres intensidades y **un solo acento** cálido. Todo sale de tokens.
3. **Datos como ornamento con sentido.** El bento muestra instrumentos reales del producto (hipnograma, anillo de recuperación, sparkline, celdas de batería, regla de profundidad) en vez de tarjetas con iconos.
4. **Pieza visual propia.** Un plano técnico en SVG con cotas en vez de una imagen de stock.
5. **Movimiento sobrio y con soporte:** entrada escalonada con `data-hero-item`, revelados con `animation-timeline: view()` dentro de `@supports` y de `prefers-reduced-motion: no-preference`; el tilt 3D usa un único `requestAnimationFrame` que solo escribe custom properties y se apaga con reduced-motion y con puntero grueso.
6. **Accesibilidad como parte del diseño:** skip link, un `h1`, popover nativo para el menú móvil, formulario con `:user-invalid`, `aria-invalid`, descripciones enlazadas y regiones `role="status"`.
7. **Copy con postura** ("No medimos tu esfuerzo. Medimos tu capacidad de repetirlo."), no promesas genéricas.

**Qué auditoría automática (assets/audit-snippet.js) encuentra en él, para elevar el listón:**
- Muchas etiquetas de **8–10 px** (mono en versalitas). Por debajo de ~11 px son ilegibles en móvil; súbelas o reserva ese tamaño solo para adornos.
- Texto secundario con transparencia que cae a **≈ 3.4:1** sobre el fondo (por debajo de 4.5:1 en texto pequeño): sube la opacidad mínima de los tokens de texto.
- Los revelados por scroll dejan la página "vacía" en capturas de página completa; compruébalo con scroll real, y asegúrate de que sin soporte de `animation-timeline` el contenido sea visible.
- Para convertirlo en pieza de portafolio completa: imagen Open Graph, medición de LCP, y un modo claro opcional si el producto lo pide.

**Lección general:** el nivel "premium" viene de **restricción + una idea tipográfica + datos propios + detalle técnico**, no de más efectos.

## 2. Aplicación de datos 3D en React (Earth Trend Detective)

**Qué es:** observatorio interactivo con globo Three.js, datos científicos reales (series climáticas, eventos naturales, ciclones, sismos), backend FastAPI y frontend React 19 + Vite + TypeScript. Premiado en un hackatón internacional. Es un ejemplo de **aplicación compleja**, no de landing.

**Qué hace bien:**
1. **Rendimiento deliberado.** Render bajo demanda que entra en reposo cuando la escena está quieta, modo de ahorro de energía (ECO), geometría pesada en un **Web Worker** con buffers transferibles y estado de `hover` en un **store externo** (`useSyncExternalStore`) para no re-renderizar el árbol entero al mover el ratón.
2. **Honestidad de datos.** Cada capa muestra leyenda, fecha de los datos y **fuente**; hay avisos de "no disponible" en vez de rellenar; los textos describen y no atribuyen causas. Máximo dos capas a la vez para limitar la carga cognitiva.
3. **Navegación pensada para expertos.** Buscador `Ctrl+K`, atajos con ayuda (`?`), enlaces compartibles que restauran lugar, variable, modo y zoom, y versión móvil con hojas "Contexto" y "Datos".
4. **Accesibilidad en una capa propia** (`a11y.css`, WCAG 2.2 AA): foco visible, objetivos mínimos, `forced-colors`, `usePrefersReducedMotion`, teclado en el globo (flechas, +/−, Enter).
5. **i18n desde el inicio** (diccionarios ES/EN), con tipografía y formatos de número por idioma.
6. **Pruebas donde importan:** funciones puras de geometría, proyecciones y políticas con `node --test`, y documentación por dominio (API, base de datos, fuentes, validación estadística).
7. **Robustez:** error boundary de aplicación, fetch cancelable, caché y prefetch de API.

**Qué elevar para ser modelo de referencia:**
- Un único `globals.css` de ~80 KB: dividir por módulos y extraer tokens (color, espaciado, elevación, movimiento) lo haría más mantenible y coherente.
- Regresión visual automatizada (capturas por viewport y tema) y pruebas e2e del flujo principal, porque el globo WebGL es lo más difícil de revisar a mano.
- Presupuesto explícito de peso y de FPS en móvil de gama media, y póster estático si WebGL falla.
- Revisión con lector de pantalla pendiente en su propio registro de tareas.

**Lección general:** en aplicaciones complejas, el diseño excelente es **arquitectura de estado y de rendimiento** además de estética: aislar lo que cambia mucho, mover trabajo fuera del hilo principal, documentar el origen de cada dato y dar rutas rápidas al usuario experto.

## 3. Cómo usar estos casos

| Tarea | Caso a tener en cuenta |
|---|---|
| Landing, portafolio, sitio de producto | Caso 1: restricción, tipografía con carácter, datos propios, `@supports` en motion, accesibilidad desde el marcado |
| Dashboard, herramienta científica o de datos, experiencia 3D | Caso 2: rendimiento bajo demanda, estado aislado, fuentes visibles, atajos, deep links, i18n |
| Cualquiera | El listón de entrega: contenido real, estados completos, reduced-motion, auditoría automática y autocrítica (`self-critique-loop.md`) |
