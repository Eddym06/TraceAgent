# Análisis: TraceAgent completo

Fecha: 2026-12-22. Rama `refactor/remove-dsw-layer` (`aec0d38`, con cambios sin confirmar en `ui-theme`). Se miró la app web compilada en un `TA_HOME` temporal, en Chrome, a 1440×900 (claro y oscuro) y 390×844, con copias de sesiones reales.

**Veredicto:** el motor de TraceAgent está bastante más maduro que su primer contacto. Lo que más frena hoy no es la falta de funciones, sino que una persona nueva puede escribir, enviar y recibir un error técnico en inglés porque nadie le pidió la clave.

## Decisiones del 2026-12-22

Estas decisiones mandan sobre cualquier punto de abajo que las contradiga (en especial el orden de la sección 8, el plan de la 9 y las preguntas abiertas).

- **Para quién:** público general, primero programadores; quien no programa también debe poder crear.
- **Promesa:** TraceAgent es un ingeniero autónomo que trabaja contigo y convierte tu idea en algo que funciona. Entiende tu proyecto, pregunta lo justo, te enseña lo que propone antes de cambiarlo y construye hasta comprobar que está bien. Síguelo de cerca o sigue con tu día: tú pones la visión y tienes la última palabra.
- **Titular de inicio:** "¿Qué vas a hacer realidad?" / "What will you make real?".
- **Lema de marca (propuesto):** "Suelta la idea. Vuelve y está viva."
- **Clave de API:** cada usuario pone la suya, con un paso guiado.
- **Móvil:** también para trabajar.
- **Permisos:** se mantiene "Acceso completo", con un aviso la primera vez.
- **Función nueva:** ver los cambios antes de elegirlos ([diseño](DISENO-VISTA-DE-PROPUESTAS.md)).

| Fase | Contenido | Tamaño |
|---|---|---|
| 1. Empezar bien | paso de clave, errores claros, aviso de permisos, titular, Ajustes opacos, "3 meses" | S |
| 2. Ver antes de elegir | V1 a V5 del diseño | L |
| 3. Terminado de verdad | entrega con pruebas, verificación obligatoria, banco de tareas | L |
| 4. Seguirlo desde fuera | avisos al móvil, PC despierto, dirección estable, móvil para trabajar | L |
| 5. Flujo y elegancia | proyectos en paralelo, trayectoria sin ruido, vocabulario humano | M |
| Lanzamiento | CI, paquete npm, instalador firmado, actualizador propio | M, depende de cuentas y pagos del propietario |

## 1. Qué entendí

TraceAgent es un agente de código para una persona que programa. Corre como app web, escritorio (Electron), CLI y SDK, todo compuesto por plugins Cordis (306 paquetes). Su promesa es "cada paso, trazado".

- **Trabajo del usuario:** cuando tengo una tarea en mi repositorio, quiero delegarla viendo qué hace y pudiendo deshacerlo, para confiar en el resultado sin revisarlo todo a ciegas.
- **Éxito medible (propuesto):** de la instalación al primer resultado útil en menos de 5 minutos, y ningún turno cuyo resultado no se pueda explicar y revertir.
- **Suposiciones:** usuario principal en Windows y escritorio; móvil solo para vigilar y aprobar; producto no comercial.
- **Fuera de alcance:** auditar el código por dentro, seguridad ofensiva y rendimiento del modelo.

## 2. Flujo de trabajo

```
Instalar → Arrancar (CLI/escritorio) → ⏸ Clave y espacio de trabajo → Sesión → Mensaje
  → [preparar espacio: copia/punto de control ∥ arrancar MCP] → petición al modelo
  → (herramientas ∥ subagentes ∥ trabajos en segundo plano) → ⏸ aprobación/pregunta → respuesta
  → ⏸ Mantener / Deshacer → Git (confirmar, fusionar, push)
```

| Paso | Sale | Tiempo | Coste | Dónde se guarda | Repetible sin daño |
|---|---|---|---|---|---|
| Carga de la web | interfaz | DOM 0,3 s, último recurso 2,6 s, 14,3 MB sin comprimir en 28 peticiones | 0 | caché del navegador | sí |
| Abrir sesión guardada | transcripción | menos de 0,2 s hasta las pestañas | 0 | `~/.ta/sessions` | sí |
| Preparar primer turno | espacio listo | 9–20 s en un repo de 23k archivos (medido el 2026-10-19, no repetido) | disco | `branch-views`, `checkpoints` | sí |
| Petición al modelo | texto y llamadas | la sesión mirada: 2 min 46 s, 17 pasos | 821K tok, 95 % de caché | registro de sesión | los reintentos quedan como intento |
| Herramientas | efectos en disco | variable | 0 | registro | **no** (comandos, push, borrados) |
| Mantener / Deshacer | archivos | segundos | disco | almacén de puntos de control | sí |

**Estados de un turno**

```
en cola → preparando → pidiendo al modelo ⇄ ejecutando herramientas → cerrado
                ↘              ↘                    ↘
              fallido      esperando a la persona   interrumpido (reinicio)
```

**Invariantes que ya sostiene el diseño:** lo que ve el modelo está en el registro; las generaciones de sesión confirmadas no se sobrescriben; las esperas humanas y los trabajos perdidos por reinicio se anuncian.

**Fallos**

| Fallo | Respuesta actual | Hueco |
|---|---|---|
| Sin clave | turno fallido con `MISSING_CREDENTIAL` | se detecta tarde y sin botón de salida (comprobado) |
| Proveedor caído | reintentos y conmutación de proveedor (según notas, no probado) | no probado |
| Herramienta que falla | queda en la traza | no probado en vivo |
| Cierre o reinicio | reparación del turno al reabrir; trabajos perdidos avisados | no probado |
| Deshacer parcial | la barra dice "In situ · parcial" | no explica qué quedó fuera |

**Datos y privacidad:** todo vive en `~/.ta` (sesiones, vistas de rama, puntos de control, registros, credenciales). No vi en la interfaz cuánto ocupa ni una forma de purgarlo; `du` sobre esa carpeta no terminó en 5 minutos.

**Seguridad:** el modo por defecto es "Acceso completo"; solo `git push` pide confirmación, mientras borrar archivos y ejecutar comandos no. Es una decisión tuya y la respeto; la consecuencia es que una persona nueva puede perder archivos fuera de los puntos de control sin haber elegido ese riesgo. El control remoto y la exposición en red no se auditaron.

**Observabilidad:** muy buena dentro del producto (trayectoria, tokens, tok/s, acierto de caché). No hay medida del embudo de primera vez.

**Crecimiento:** los proveedores, el almacenamiento y las herramientas ya son piezas sustituibles. Lo primero que se romperá con uso intenso es el disco y la lista de sesiones (hoy con títulos repetidos "(1)", "(2)").

## 3. Perspectiva del usuario

### Momentos

- **Primera vez:** ve una bienvenida que habla de "versión preliminar" y un botón Continuar. Luego el héroe "Cada paso, trazado" y "Elegir espacio de trabajo". Elige carpeta en el diálogo del sistema. El campo dice "Describe lo que quieres construir" y hay cuatro sugerencias. Escribe, envía y, sin clave, recibe el error en inglés. **Aquí se pierde a la persona.**
- **Uso habitual:** la app responde bien. La sesión abre al instante, los archivos editados se resumen con Deshacer y Mantener, y la barra inferior cuenta lo gastado.
- **Vuelta tras semanas:** ve muchas sesiones con nombres casi iguales, "28 d" y "3 me" (meses, mal abreviado). Para reorientarse tiene que abrirlas una a una.
- **Desde el móvil:** pantalla limpia con menú, pero el borde izquierdo deja ver la sombra del cajón cerrado y no aparece el selector de modo.

### Lectura visual

| Pantalla | Primero que se mira | Qué funciona | Qué falla |
|---|---|---|---|
| Inicio | el titular y la marca | identidad propia, una acción clara | no dice si falta algo para funcionar |
| Chat | el texto de la respuesta | lectura cómoda, archivos entregados como tarjetas | los números del pie compiten: dos líneas de métricas en gris pequeño bajo el campo |
| Trayectoria | las barras de color | la traza completa, la mejor seña de identidad | filas internas ("Time sampled while preparing turn 1, step 13…") y JSON crudo tapan lo importante; "bloqueado" no se explica |
| Panel derecho | cuatro tarjetas | entradas claras | antes de abrirlo ya existe "Resumen" con los mismos accesos: dos puertas al mismo sitio |
| Ajustes | la lista de secciones | ordenado y en español | **el fondo se transparenta**: el titular de inicio se lee detrás de "Idioma" y "Apariencia" |

### Contrato de interacción

| Acción | Respuesta hoy | Debería |
|---|---|---|
| Enviar sin clave | burbuja enviada, luego error técnico | no dejar enviar: aviso sobre el campo con "Añadir clave" y el texto conservado |
| Elegir carpeta | "Esperando al explorador de archivos…" con Reintentar y Cancelar | está bien |
| Terminar un turno con la pestaña oculta | marca ✓ en el título, sonido y notificación (visto en código, no probado) | está bien |
| Deshacer | un botón en la barra de archivos | añadir qué archivos quedan fuera cuando es parcial |
| Escape en Ajustes | cierra | está bien |

### Comprensión

Vocabulario que una persona nueva no entiende: "In situ · se puede deshacer", "parcial", "bloqueado", "Acierto de caché", "Preajustes de agente", "Sin agrupar", "Fusionar rama" (no dice cuál ni a dónde). En la sesión mirada, la narración intermedia del agente salió en inglés aunque se le escribió en español; la respuesta final sí salió en español.

### Momentos emocionales, confianza y accesibilidad

- **Espera:** los grupos "leyó 2 archivos", "ejecutó 1 comando" cuentan bien lo que pasa. El turno en vivo no se observó.
- **Éxito:** las tarjetas de archivo con "Abrir" son un buen final.
- **Error:** es el momento peor diseñado: código interno visible, idioma equivocado, sin botón.
- **Accesibilidad:** 5 de 52 controles visibles sin nombre accesible y 13 de menos de 28 px en el chat de escritorio. A 390 px no hay desplazamiento horizontal; 57 de 66 botones miden menos de 44 px de alto (medido redimensionando el escritorio, no en un dispositivo táctil). En el recorrido con Tab, dos paradas parecían no tener foco visible (heurística, por confirmar). Lector de pantalla y alto contraste no probados.

## 4. Cruce

| # | Paso del sistema | Tiempo | Qué vive la persona | Respuesta que debe dar la app | Si falla | Valor / esfuerzo |
|---|---|---|---|---|---|---|
| C1 | Arranque sin credencial | inmediato | cree que está listo | paso de clave tras la bienvenida, con prueba de la clave | se puede saltar; queda aviso fijo sobre el campo | Alto / Bajo |
| C2 | Turno fallido | 1 s | susto y confusión | frase en su idioma y botón "Abrir Modelos" o "Reintentar" | detalle técnico plegado | Alto / Bajo |
| C3 | Permisos por defecto | — | no sabe que actúa sin preguntar | en el primer envío, una línea: "Acceso completo · cambiar" | — | Alto / Bajo |
| C4 | Preparar primer turno | 9–20 s | duda si se colgó | etapas visibles ("Guardando punto de partida", "Conectando MCP") | qué etapa falló y seguir sin ella | Alto / Medio (verificar qué muestra hoy) |
| C5 | Turno largo | minutos | quiere irse | estado vivo, aviso al terminar, parar en un toque | se conserva lo hecho | Alto / Bajo (verificar) |
| C6 | Aprobación o pregunta | hasta que responda | no se entera | aviso fuera de la pestaña y desde el móvil, con los argumentos completos | caduca sin ejecutar | Alto / Medio |
| C7 | Deshacer | segundos | teme perder trabajo | lista de lo que vuelve y lo que no | nada a medias; reintentar | Alto / Medio |
| C8 | Encontrar una sesión vieja | — | no la reconoce | título distinto, carpeta y "2 archivos, +98 −35" en la fila | búsqueda por contenido | Medio / Medio |
| C9 | Leer la traza | — | busca el error y ve ruido | ocultar eventos internos por defecto, filtro "solo fallos" y "solo cambios" | — | Alto / Medio |
| C10 | Abrir Ajustes | inmediato | lee texto sobre texto | superficie opaca | — | Alto / Bajo |
| C11 | Disco que crece | semanas | el equipo se llena | "Puntos de control: X GB · Liberar" | aviso antes del límite | Medio / Medio |
| C12 | Actualización disponible | — | botón azul inesperado | decir versión y qué cambia; no reiniciar con un turno activo | seguir en la versión actual | Medio / Bajo (verificar) |

## 5. Rendimiento

- **Ya va bien:** abrir sesiones y el primer pintado local. La trayectoria está virtualizada.
- **Carga:** 14,3 MB sin comprimir es poco problema en `localhost` y mucho en el control remoto desde móvil. Medir lo transferido y separar lo que no se usa al inicio (diagramas y grafos están entre los trozos más grandes del `dist`).
- **Precargar:** la sesión bajo el puntero y el contenido de Ajustes.
- **Optimista:** renombrar, archivar y votar.
- **Presupuestos propuestos:** inicio útil bajo 1,5 s en local; primera señal de vida tras enviar bajo 100 ms; primer turno bajo 5 s en un repo mediano.

## 6. Servicios

| Pieza | Hoy | Riesgo | Alternativa |
|---|---|---|---|
| Modelo | DeepSeek y proveedores añadibles | primera vez depende de una clave | permitir elegir proveedor en el paso de clave |
| Datos de benchmarks | BenchLM, OpenRouter, AA | BenchLM es CC BY-NC: no vale si se comercializa | `benchLmUrl: ''` |
| Distribución | según revisión del 2026-12-01 (no repetida): CI bloqueada por facturación, sin paquete en npm, actualizador de escritorio apuntando a un bucket ajeno | no se puede lanzar ni actualizar con seguridad | bucket propio y releases de GitHub |

## 7. Validación

**Pre-mortem: en marzo nadie lo usa. ¿Por qué?**

1. Instalaron, enviaron "hola", vieron `MISSING_CREDENTIAL` y cerraron. Lo evita C1.
2. El agente borró algo que el punto de control no cubría. Lo evitan C3 y C7.
3. Hay tantas superficies (Git, terminal, navegador, memoria, plugins, preajustes, remoto) que no se entiende qué lo hace distinto. La respuesta es poner la traza en el centro (C9).
4. El disco se llenó con vistas y puntos de control (C11).
5. No se pudo publicar ni actualizar (sección 6).

**Criterios de aceptación**

- Sin clave, el envío no crea un turno fallido: muestra cómo añadirla y conserva el texto.
- Ningún error visible para la persona contiene el nombre de un paquete ni un código sin traducción.
- Con Ajustes abierto, ningún texto del fondo es legible a través del panel.
- Antes del primer turno con acceso completo, la pantalla lo dice.
- "Deshacer" parcial enumera lo que no se revirtió.

**No verificado:** turno en vivo con clave, aprobaciones y preguntas pendientes, subagentes, navegador del agente, terminal, Git Control, control remoto, escritorio Electron, CLI, SDK, móvil físico, lector de pantalla, red lenta, doble clic y recarga a mitad de turno.

## 8. Ahora y después

- **Debe:** C1, C2, C3, C10 y "3 me" → "3 meses".
- **Debería:** C4, C7, C9, C8 y los objetivos táctiles en móvil.
- **Puede esperar:** C11 con gestión fina, nuevas superficies y más agentes externos. Recomiendo no añadir funciones hasta cerrar el "debe".

## 9. Plan de construcción

**Ruta crítica:** C1, C2 y C9. Las dos primeras salvan la primera vez; la tercera es lo que diferencia al producto.

| Tarea | Filas | Aceptación | Cómo se verifica |
|---|---|---|---|
| T1. Paso de clave y aviso sobre el campo (`ui-settings-models`, junto a `WelcomeNotice`) | C1 | sin clave no hay turno fallido | arranque limpio sin `.env`; snapshot |
| T2. Error de turno traducido con acción | C2 | criterio 2 | forzar clave vacía y clave inválida |
| T3. Superficie opaca en Ajustes | C10 | criterio 3 | capturas claro y oscuro |
| T4. Línea de permiso en el primer envío | C3 | criterio 4 | prueba de componente |
| T5. Abreviaturas de tiempo en `ui-workspace`, `ui-reference`, `ui-subagent` | C8 | "3 meses" | prueba de diccionario |
| T6. Trayectoria sin ruido por defecto y filtros | C9 | un fallo se encuentra en menos de 5 s | sesión de 17 pasos |
| T7. Etapas visibles del primer turno | C4, C5 | nunca más de 1 s sin explicación | turno real en repo grande |
| T8. Detalle de Deshacer parcial | C7 | criterio 5 | archivo fuera del punto de control |

## 10. Cinco propuestas de impacto

1. **Primer resultado sin fricción** (Alto / Bajo). Tras la bienvenida: clave con "Probar", carpeta y una tarea de ejemplo de solo lectura ("Explorar el proyecto").
2. **La traza como portada de cada turno** (Alto / Medio). Una línea por turno: "17 pasos · 2 archivos +98 −35 · 41 comprobaciones · ver". Al pulsar, la trayectoria filtrada a ese turno.
3. **Contrato de reversión visible** (Alto / Medio). Cada acción marcada como reversible o no; junto a Deshacer, "3 vuelven, 1 comando no".
4. **Sesiones que se reconocen** (Medio / Medio). Fila con carpeta, resultado y cambios; quitar los sufijos "(1)".
5. **Un solo pie bajo el campo** (Medio / Bajo). Contexto y coste a la vista; tok/s, caché y pasos en un desplegable.

## Sobre las auditorías anteriores

`UI-TRACEAGENT-AUDITORIA.md` y su parte 2 siguen siendo útiles para el detalle de componentes, pero parte ya está corregida en esta rama: el pie de turno ya envuelve línea y las filas recientes ya no se atenúan con opacidad. Antes de usar esa lista como plan conviene volver a comprobar cada punto.

## Preguntas abiertas

1. ¿Para quién se lanza primero: tú y gente técnica cercana, o público general? Cambia cuánto pesa la primera vez.
2. ¿El móvil es para vigilar y aprobar, o también para trabajar? Cambia todo el diseño táctil.
