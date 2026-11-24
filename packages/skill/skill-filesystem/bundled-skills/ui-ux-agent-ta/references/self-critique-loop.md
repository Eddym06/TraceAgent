# Bucle de autocrítica visual

> **Skill:** [`../SKILL.md`](../SKILL.md) · Es el paso que más sube la calidad: mirar lo que construiste como lo vería un director de arte, puntuarlo y rehacer lo que falle. Obligatorio en proyectos nuevos, rediseños y pantallas completas; en un ajuste pequeño basta con mirar la zona tocada con la rúbrica.

---

## 1. Condiciones

- Necesitas **ver** la interfaz: captura de pantalla real de la vista en el navegador. Sin navegador, no finjas que miraste: razona desde el código, di "no verificado visualmente" y aplica la rúbrica solo a lo que puedas deducir.
- Captura la vista **con datos realistas** (nombres largos, números grandes, listas con 0, 1 y 30 elementos), no con "Lorem ipsum" ni con una fila.
- Captura: 1280 px y 375 px, claro y oscuro (o el único tema del proyecto). Si hay estados (vacío, error, cargando), captura cada uno.
- Los revelados por scroll (`animation-timeline`) y los efectos de entrada no aparecen en capturas de página completa tomadas sin desplazarse. Recorre la página con scroll antes de capturar y no consideres "vacío" lo que aún no se reveló.

## 2. Pasos

1. **Prueba de entrecerrar los ojos.** Mira la captura reducida o desenfocada (puedes aplicar `filter: blur(6px)` por JS o escalarla al 25 %). Debes distinguir: qué es lo más importante, qué agrupa con qué y dónde está la acción principal. Si no, la jerarquía falla.
2. **Ejecuta `assets/audit-snippet.js`** en la página (herramienta de JavaScript del navegador) en cada viewport. Corrige todo lo que devuelva salvo falsos positivos que puedas justificar.
3. **Puntúa con la rúbrica** de la sección 3, criterio por criterio, anotando la evidencia concreta (qué elemento, qué valor).
4. **Elige los 3 defectos de mayor impacto** (los 0 primero, luego los 1 que más pesen) y arréglalos. No dispares cambios en todas direcciones.
5. **Vuelve a capturar y puntúa.** Máximo 2 iteraciones de corrección en una tarea normal (3 en un rediseño completo); si queda un criterio en 0, repórtalo como limitación conocida con la causa. **Detente** en cuanto no haya ningún 0 y la suma sea al menos 70 % de la máxima: pulir más es gold-plating y se ofrece como sugerencia.
   - Las capturas y comprobaciones son herramientas temporales: **no crees páginas de vista previa, arneses ni scripts de revisión dentro del proyecto** (como un `preview.html` con varios viewports). Usa el emulador de tamaño del navegador o capturas separadas, y si generas algo auxiliar, bórralo antes de entregar.
6. **Compara con una referencia** cuando exista: capturas del propio proyecto, el sistema de diseño del usuario o `assets/examples/` de esta skill (¿tu pantalla está al nivel de `gallery-light.png`?).

## 3. Rúbrica (0 = falla · 1 = aceptable · 2 = sólido)

| Criterio | Qué mirar (evidencia) | 0 si… |
|---|---|---|
| **Jerarquía** | Un foco principal por pantalla; tamaño y peso ordenan la lectura; una acción primaria | Todo pesa igual, o hay dos o más CTA compitiendo |
| **Alineación y rejilla** | Bordes izquierdos que coinciden, columnas consistentes, centrados solo cuando tienen sentido | Elementos "casi alineados" (1-3 px de diferencia), márgenes distintos sin motivo |
| **Espaciado y ritmo** | Escala de 4/8 px, más aire entre grupos que dentro de ellos, densidad coherente | Espaciado uniforme en todo (no agrupa), huecos muertos o elementos pegados |
| **Tipografía** | ≤ 2 familias, escala clara, medida de lectura 60-75 caracteres, interlineado correcto, `tabular-nums` en cifras | Tamaños arbitrarios, párrafos de 120 caracteres por línea, titulares sin tracking ni balance |
| **Color y contraste** | Paleta pequeña con un acento; texto ≥ 4.5:1 (3:1 en grande); estado nunca solo por color | Grises ilegibles, más de un acento compitiendo, colores fuera de los tokens |
| **Coherencia** | Mismos radios, bordes, sombras, iconos y estados en toda la vista; usa los tokens | Dos estilos de botón sin razón, mezcla de radios o de sets de iconos |
| **Detalles y estados** | Hover, foco, activo, disabled, carga, vacío y error cuidados; contenido real y copy específico | Faltan estados, "Lorem ipsum", "No data", texto genérico |
| **Responsive y táctil** | 375 px sin scroll horizontal ni texto cortado; objetivos ≥ 44 px; jerarquía conservada | Desborda, se comprime a columnas ilegibles, controles minúsculos |
| **Carácter** (solo si hay diseño libre) | Hay un rasgo distintivo coherente con el brief; no parece plantilla | Parece cualquier otro sitio generado: hero centrado + tres tarjetas + degradado |
| **Movimiento** (solo si hay animación) | Cada animación tiene propósito, se interrumpe, respeta reduced-motion | Fade-up en todo, rebotes en herramientas serias, sin reduced-motion |

**Umbral de entrega:** ningún criterio en 0 y al menos 80 % de los puntos posibles. Los criterios que no apliquen se omiten del total.

## 4. Catálogo de síntomas y arreglos habituales

| Síntoma | Causa típica | Arreglo |
|---|---|---|
| Se ve "plano" y sin jerarquía | Todo tiene el mismo tamaño y peso | Un titular claramente mayor; reduce el resto; un solo elemento con acento |
| Se ve "barato" aunque esté ordenado | Sombras grandes y borrosas, bordes gruesos, degradados saturados | Borde de 1 px tenue, sombra de dos capas suave, superficies planas con realce interior |
| Parece una plantilla | Hero centrado + tres tarjetas + iconos en cajas | Retícula asimétrica, tamaños distintos, un dato real como protagonista, titular alineado a la izquierda |
| Texto cansa o no se lee | Gris claro sobre blanco, líneas larguísimas, interlineado ajustado | Sube a `--ink-2`/`--ink-3` calculado, `max-width: 65ch`, interlineado 1.5-1.6 |
| Desalineado "sin saber por qué" | Paddings distintos, iconos de tamaños distintos, alturas de control mezcladas | Una escala de espaciado y una altura de control; `align-items: center`; `gap` en vez de márgenes sueltos |
| Densidad desigual | Algunas zonas apretadas, otras vacías | Agrupa con espacio (proximidad), elimina separadores innecesarios, iguala la altura de las filas |
| La tabla o lista cansa | Rejilla completa, números a la izquierda, filas altas | Solo líneas horizontales, cifras a la derecha, `tabular-nums`, filas de 40-48 px |
| El modo oscuro se ve sucio | Negro puro, sombras negras, acento saturado | Grafito (L ≈ 0.16-0.2), bordes por luminosidad, acento con menos saturación y más luminosidad |
| Los botones parecen deshabilitados o iguales | Sin jerarquía de variantes | Primario sólido, secundario con borde, terciario fantasma; uno primario por vista |
| La animación estorba | Largas, siempre iguales o no interrumpibles | 120-250 ms, solo en cambios de estado o entradas relevantes, interrumpibles |
| El formulario agobia | Etiquetas pegadas, errores rojos en bloque, relleno inconsistente | Etiqueta arriba, ayuda gris debajo, error junto al campo, un único ancho de columna |

## 5. Qué reportar

En el reporte final incluye **una línea** por criterio solo si quedó por debajo de 2, con lo que quedó pendiente; y la puntuación final (p. ej. "autocrítica: 15/18, mejoré jerarquía y coherencia en 2 iteraciones"). No pegues la rúbrica completa.
