# TraceAgent UI Motion: curvas, duraciones y microinteracciones

Usa este documento como contexto obligatorio cada vez que un agente o una IA diseñe, audite o implemente **animaciones, microinteracciones y estados vivos** en la interfaz web de TraceAgent. Aplícalo junto con [UI-UX.md](./UI-UX.md), que define la estética, los materiales, la legibilidad y la ergonomía. Los valores exactos de los tokens están en `packages/client/ui-theme/src/styles/traceagent-tokens.css` y en [hilo.tokens.json](../../tokens/hilo.tokens.json).

---

## 1. Principio: el movimiento explica, no decora

TraceAgent vende precisión. Cada animación debe responder a una de estas preguntas: **¿de dónde viene esto?**, **¿qué cambió?** o **¿se hizo lo que pedí?** Si no responde a ninguna, sobra.

Una interfaz premium y moderna se nota en la **continuidad** (nada aparece ni desaparece de golpe), la **respuesta inmediata** (el control reacciona en el mismo fotograma en que lo tocas) y la **contención** (el movimiento termina antes de que lo notes). El rebote, el exceso de escala y las duraciones largas restan, no suman: hacen que la herramienta parezca de juguete y retrasan la lectura.

## 2. Curvas

| Token | Curva | Úsala para |
|---|---|---|
| `--ta-ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | La opción por defecto: hover, pulsación y liberación, cambios de color o de posición, rotación de chevrons |
| `--ta-ease-enter` | `cubic-bezier(0.16, 1, 0.3, 1)` | Algo que aparece: menús, popovers, modales, tarjetas nuevas, toasts |
| `--ta-ease-exit` | `cubic-bezier(0.4, 0, 1, 1)` | Algo que se va: cierre de menús y modales, descartes |
| `--ta-ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | Algo que se mueve dentro de la página sin entrar ni salir: expandir/contraer, reordenar, desplazar un indicador de pestaña |
| `--ta-ease-pop` | `cubic-bezier(0.34, 1.3, 0.64, 1)` | **Solo** la confirmación de una acción completada (ver la sección 3) |

`--ta-ease-spring-snappy` y `--ta-ease-spring` son alias sin rebote que equivalen a `--ta-ease-enter` y siguen existiendo por compatibilidad. `--ta-ease-spring-bounce` es un alias heredado de `--ta-ease-pop`: no lo uses, y el lint lo rechaza en los componentes.

Nunca escribas un `cubic-bezier(...)` a mano en un componente: si ninguna curva encaja, propón un token. `pnpm run lint:css` rechaza cualquier `cubic-bezier` literal cuyo primer punto de control vertical supere 1, es decir, con rebote.

## 3. Rebote: cuándo sí y cuándo no

El rebote (pasarse del destino y volver) comunica **"hecho"**. Si aparece en todas partes, deja de comunicar nada y la interfaz se vuelve blanda.

**Sí, con `--ta-ease-pop`, en un elemento pequeño y una sola vez:**

- Confirmar que se copió algo (el icono pasa a check).
- Marcar una tarea o un paso como completado.
- El pulgar de un `Switch` al cambiar de estado.
- Soltar un elemento arrastrado en su destino.
- Una insignia o contador que aparece por primera vez para avisar de algo nuevo.

**No, nunca:**

- Hover, pulsación y liberación de botones, chips, filas o pestañas.
- Entradas y salidas de menús, popovers, modales, hojas, islas o toasts.
- Cambios de estado de un control: enviar ↔ detener, abrir ↔ cerrar, conectado ↔ desconectado.
- Expandir o contraer secciones, árboles, razonamientos o bloques de herramientas.
- Indicadores que representan datos: medidores de contexto, barras de progreso, gráficas. Pasarse del valor es mostrar un dato falso.
- Rotaciones de chevrons y flechas.
- Cualquier elemento grande (más de ~64 px) o con texto: el rebote deforma la lectura.
- Cualquier cosa que ocurra muchas veces seguidas (streaming, listas que crecen).

## 4. Duraciones

| Token | Valor | Úsalo para |
|---|---|---|
| `--ta-dur-fast` / `--ta-dur-1` | 100 ms | Pulsación, cambios de color y fondo en hover |
| `--ta-motion-fast` | 140 ms | Crossfade de iconos, aparición de acciones en hover |
| `--ta-motion-confirm` | 160 ms | Confirmaciones con `--ta-ease-pop` |
| `--ta-dur-base` / `--ta-dur-2` | 180 ms | Entrada de menús, popovers y tarjetas pequeñas |
| `--ta-dur-slow` / `--ta-dur-3` / `--ta-motion-expand` | 280 ms | Modales, hojas, expandir/contraer |
| `--ta-dur-4` / `--ta-motion-slow` | 420 ms | Solo transiciones grandes de layout que no bloquean (paneles que se abren) |

- **La salida dura menos que la entrada:** alrededor del 70 % (por ejemplo, entra en 180 ms y sale en 120–140 ms). Lo que se cierra no debe hacer esperar.
- **Nada que bloquee la interacción dura más de 280 ms.** Los 420 ms se reservan para cambios que el usuario puede ignorar mientras sigue trabajando.
- **Escalonar listas:** 20–30 ms entre elementos y un máximo de 6 elementos escalonados; el resto entra a la vez.
- Usa siempre los tokens. Con `prefers-reduced-motion: reduce`, `traceagent-tokens.css` los pone a 0 y fuerza duraciones mínimas en todo el documento; un valor en milisegundos escrito a mano no se beneficia del primer mecanismo.

## 5. Microinteracciones

- **Pulsación.** `:active` aplica `transform: scale(0.96)` en botones con texto y `scale(0.92)` en botones de solo icono, con `--ta-dur-fast` y `--ta-ease-out`. La liberación vuelve a 1 con la misma curva, sin rebote. Tarjetas y filas anchas: `scale(0.98)` como mucho, o solo un cambio de fondo.
- **Hover.** Cambia fondo, borde o tinta. No hagas que el control crezca más de un 2 % ni que se eleve más de 1 px: lo que salta bajo el cursor parece inestable.
- **Intercambio de estado en la misma celda.** Si un control cambia de función (trabajando → detener, icono → check, enviar → detener), superpón ambos estados en una celda (`display: grid; place-items: center;` con los dos hijos en `grid-area: 1 / 1`) y haz un crossfade de `opacity` con una ligera `scale` (0.8 → 1) en `--ta-motion-fast` con `--ta-ease-out`. Nunca `display: none`. Las acciones que aparecen en hover aparecen también con `:focus-within`.
- **Entradas desde su ancla.** Menús, popovers y modales entran desde el control que los abrió: `transform-origin` en el ancla, `scale(0.96) → 1` más un desplazamiento de 4–8 px y `opacity 0 → 1`, con `--ta-ease-enter`. La salida invierte el recorrido con `--ta-ease-exit` y menos duración. El keyframe compartido `ta-rise-in` ya implementa la entrada estándar.
- **Expandir y contraer.** Anima `grid-template-rows: 0fr → 1fr` con `--ta-ease-standard`, o `transform` y `opacity` del contenido. No animes `height` con valores fijos.

## 6. Estados vivos

- **Sin spinners genéricos.** El trabajo en curso se muestra con un indicador mínimo coherente con la estética grafito: puntos escalonados, un barrido de luz (*sheen*) o un pulso suave de opacidad con `--ta-motion-pulse`.
- **Un solo indicador vivo por zona.** Si un turno ya muestra que trabaja, sus filas internas no añaden más pulsos.
- **Lo que pierde protagonismo baja de tinta, no de opacidad.** Las filas antiguas de un turno en curso pasan a `--ta-ink-3`/`--ta-ink-4` (ver [UI-UX.md](./UI-UX.md#2-color-contraste-y-tipografía)); el texto nunca baja del contraste mínimo.
- **El streaming no anima cada fragmento.** El texto que llega se añade sin transición; solo un bloque nuevo (párrafo, tarjeta de herramienta) entra con un fundido breve de `--ta-motion-fade` como mucho.

## 7. Rendimiento y accesibilidad

- **Anima solo `transform` y `opacity`** (y `stroke-dasharray`/`stroke-dashoffset` en SVG pequeños). No animes `width`, `height`, `top`, `left`, `margin`, `filter: blur()` ni `box-shadow` en elementos grandes o repetidos; para una sombra que cambia, haz un fundido de la opacidad de un pseudo-elemento con la sombra final.
- **`will-change` solo durante la animación**, nunca permanente en listas.
- **Movimiento reducido.** La regla global de `traceagent-tokens.css` ya pone las duraciones a casi cero. Además, un componente con animación infinita, paralaje o desplazamiento grande añade su propio `@media (prefers-reduced-motion: reduce)` que la sustituye por un estado estático o un cambio de opacidad.
- **Lee el `.tsx` antes de superponer o animar contenedores** para confirmar la jerarquía real de padres y hermanos.

## 8. Cómo proponer y entregar

1. Si un componente admite varias personalidades de movimiento (botón principal, pestañas, indicadores de carga, tarjetas), describe primero **3–5 opciones** con curva, duración y propiedades, o móntalas en el catálogo (`apps/web/?catalog`), antes de implementar la elegida.
2. Cada propuesta indica qué pregunta de la sección 1 responde y, si usa `--ta-ease-pop`, en qué caso de la lista de la sección 3 encaja.
3. Antes de entregar, ejecuta los pasos de verificación de [UI-UX.md](./UI-UX.md#6-cómo-proponer-implementar-y-verificar). En concreto: `pnpm run lint:css` sin infracciones nuevas, y comprobación a mano de apertura, cierre, hover, foco por teclado y movimiento reducido, sin parpadeos ni saltos de layout.

---

## Plantilla de invocación

```text
Lee y aplica docs/design/UI-Motion-Design.md junto con docs/design/UI-UX.md.
Audita [componente / vista / packages/client/...] y propón 3–5 opciones de movimiento y microinteracciones, indicando para cada una curva (token), duración (token) y propiedades animadas. No edites código hasta que elija una.
```
