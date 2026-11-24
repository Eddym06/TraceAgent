# Interactividad, canvas y juegos web

Para todo lo que reacciona al usuario en tiempo real: juegos, simulaciones, editores, visualizaciones arrastrables, fondos generativos, demos. Un juego es solo el caso más exigente; las mismas reglas valen para un dashboard con arrastre o una landing con un elemento jugable.

## 1. Elegir la superficie de render

| Necesidad | Usa | Por qué |
|---|---|---|
| Pocas entidades, UI, tableros, cartas, formularios jugables | DOM + CSS/WAAPI | Accesible, selectable, sin bucle propio |
| Muchas entidades 2D, partículas, arcade, simulación | `<canvas>` 2D | Control total y rendimiento predecible |
| 3D, miles de sprites, shaders | WebGL con Three.js / PixiJS | Aceleración por GPU |
| Gráficos vectoriales con pocos elementos animados | SVG | Escala nítida y se estiliza con CSS |
| Física compleja | Matter.js (2D) o Rapier (WASM, 2D/3D) | No reescribas colisiones y resolución de contactos |

Empieza por el más simple que aguante la carga prevista. Un juego de 40 entidades no necesita WebGL; un campo de 5 000 partículas no cabe en DOM. Un motor completo (Phaser, Excalibur) solo si el juego tiene escenas, assets, animaciones por hojas de sprites y audio a gran escala; para un prototipo o una demo, canvas más tu propio bucle es más ligero y más fácil de pulir.

## 2. Bucle de juego correcto (plantilla en `assets/game-loop.js`)

1. **`requestAnimationFrame` con paso fijo de simulación.** Acumula el tiempo real y actualiza la lógica en pasos de 1/60 s; dibuja una vez por fotograma (interpola con el resto si se nota). Así la velocidad no depende de la tasa de refresco (60, 120, 144 Hz).
2. **Limita `dt`** (por ejemplo a 100 ms) para que volver de otra pestaña no teletransporte todo ni dispare mil pasos.
3. **Pausa con `document.visibilitychange`** y al perder el foco; reanuda sin saltos de tiempo.
4. **Estados explícitos** en una máquina pequeña: `menu → jugando → pausado → fin`. Cada estado decide qué actualiza y qué dibuja. Todo juego necesita: pantalla de inicio, pausa, fin con puntuación y reinicio inmediato (un solo gesto).
5. **Canvas nítido en pantallas densas:** tamaño interno = tamaño CSS × `devicePixelRatio` (con tope de 2 o 3), `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)`, y reajuste con `ResizeObserver`, no con `window.resize`.
6. **Separa estado, lógica y dibujo.** El estado es un objeto plano serializable; `update(state, dt, input)` no toca el DOM; `render(ctx, state)` no cambia el estado. Facilita pausar, reiniciar, guardar y probar.
7. **Sin asignaciones por fotograma** en la ruta caliente: reutiliza arrays y objetos (pool de partículas y proyectiles), evita crear cierres y cadenas por fotograma.

## 3. Entrada

- **Una sola capa de entrada** que normaliza teclado, ratón, táctil y mando (`Gamepad API`) en acciones (`izquierda`, `salto`, `disparo`), no en teclas sueltas. Soporta WASD y flechas.
- **Pointer Events** (`pointerdown/move/up`) en vez de mouse + touch por separado; `setPointerCapture` para arrastres que salen del elemento; `touch-action: none` en el lienzo para que el navegador no haga scroll ni zoom.
- **Móvil de verdad:** controles táctiles visibles y con tamaño mínimo de 44 px (joystick virtual, botones), `viewport` con `viewport-fit=cover`, bloqueo del rebote del scroll (`overscroll-behavior: none`) y orientación considerada.
- **Teclado accesible:** foco visible, `Esc` pausa, `Espacio/Enter` activa; los botones de la interfaz (menú, pausa) son `<button>` reales sobre el canvas, no dibujados.
- **Entrada buffered y coyote time** en plataformas: acepta el salto pulsado 80–120 ms antes de tocar el suelo y 80–100 ms después de dejarlo. Se siente justo sin que el jugador sepa por qué.

## 4. Sensación de juego ("game feel")

La diferencia entre un prototipo plano y algo pulido está en la respuesta, no en los gráficos.

| Recurso | Receta |
|---|---|
| **Aceleración y fricción** | Velocidad objetivo con interpolación (`v += (objetivo - v) * (1 - exp(-k·dt))`), no saltos bruscos |
| **Anticipación y squash & stretch** | Escala breve (0.85–1.15) al saltar y aterrizar, 80–140 ms |
| **Hit-stop** | Congela 40–80 ms al impactar fuerte |
| **Sacudida de cámara** | Amplitud decreciente con `exp(-t)`, 120–250 ms, con tope pequeño |
| **Partículas** | Ráfaga corta (8–24) en impacto, recogida y muerte, con vida 300–700 ms y desvanecimiento |
| **Destellos de color** | 1–2 fotogramas en blanco o en el color de acento al recibir daño |
| **Números flotantes** | Puntos que suben y se desvanecen en el sitio del evento |
| **Combos y multiplicadores** | Escalan la respuesta (más partículas, más tono), no solo el número |
| **Telegrafiar el peligro** | Aviso 300–600 ms antes de un ataque enemigo |

Cada acción importante debe tener al menos **dos canales de respuesta** (visual + sonido, o visual + movimiento). Calibra: lo común es sutil, lo raro es espectacular.

## 5. Sonido

- **Web Audio API** (`AudioContext`) para efectos de baja latencia; el contexto empieza suspendido y solo se activa tras un gesto del usuario (`resume()` en el primer clic o toque).
- **Efectos sintetizados** con osciladores y envolventes (ataque corto, caída exponencial) para saltos, monedas, golpes y fin de partida: cero ficheros y arranque instantáneo. Varía ligeramente el tono (±5 %) en cada reproducción para que no suene repetitivo.
- **Música opcional, desactivada por defecto o con control visible de silencio.** Botón de silencio siempre accesible y estado recordado. Nunca reproduzcas audio al cargar.
- Para ficheros reales usa formatos comprimidos (OGG/MP3/AAC), decodifica una vez y reutiliza el buffer.

## 6. Dificultad, progreso y estado

- **Curva de dificultad:** empieza fácil, introduce una mecánica por vez, sube de forma gradual y alterna tensión y descanso. Dificultad adaptativa suave (menos enemigos si el jugador muere varias veces seguidas) mejor que un modo "fácil" escondido.
- **Persistencia ligera:** mejor puntuación y ajustes en `localStorage` con `try/catch` (puede estar bloqueado). Guarda lo mínimo y versiona la clave.
- **Reinicio instantáneo** y mensajes de fin que invitan a repetir ("Otra vez"), con el récord visible.
- **Aleatoriedad con semilla** (por ejemplo un PRNG sencillo como mulberry32) si quieres niveles reproducibles, pruebas deterministas o "reto diario".

## 7. Estética y dirección visual para una app o juego

- **Elige una dirección y cúmplela:** neón sobre fondo oscuro, pixel art con rejilla estricta, vector plano, glassmorphism, retro CRT, papel y tinta. Mezclar dos estilos a medias es lo que hace que se vea barato.
- **Paleta cerrada de 4–6 colores** definida en tokens (`oklch()`), con un color de acento reservado para lo que importa (jugador, objetivo, peligro). Contraste suficiente entre jugador, enemigos y fondo incluso en pantallas pequeñas.
- **Fondo con profundidad:** capas con parallax sutil, rejilla, estrellas, gradientes o ruido ligero; nunca un fondo plano muerto detrás de un personaje animado.
- **Resplandor y luz con moderación:** `shadowBlur` y `globalCompositeOperation = 'lighter'` son caros; limítalos a pocos elementos o píntalos en un canvas fuera de pantalla y reutilízalo.
- **HUD limpio:** puntuación, vidas y objetivo con tipografía de la escala del proyecto, números tabulares (`font-variant-numeric: tabular-nums`), contraste AA, fuera de la zona de juego cuando sea posible y respetando las áreas seguras del móvil.
- **Transiciones entre pantallas** (menú ↔ juego ↔ fin) animadas con CSS o WAAPI, no cortes secos.
- **Evita el aspecto genérico:** sin degradado morado por defecto, sin emojis como arte final, sin texto de relleno. Si no hay assets, genera formas con código (polígonos, curvas, ruido) y dales identidad con color, luz y movimiento.

## 8. Rendimiento y robustez

- **Mide:** FPS, tiempo de fotograma y memoria en el panel de rendimiento. Objetivo: 60 fps estables en un móvil de gama media; sin tirones por recolección de basura (pools).
- **Limita el coste por entidad:** colisiones con malla espacial (rejilla o quadtree) cuando haya más de unas decenas; evita comparar todas contra todas.
- **Dibuja por capas:** fondo estático en un canvas aparte (o como CSS), entidades en otro, HUD en el DOM.
- **`OffscreenCanvas` y Web Workers** para simulaciones pesadas; no bloquees el hilo principal.
- **Aislamiento:** `contain: strict` en el contenedor del juego y `touch-action`/`user-select: none` donde corresponda.
- **Fallos que debes probar:** pestaña en segundo plano y regreso, cambio de tamaño y rotación, ratón y táctil, `prefers-reduced-motion`, teclado sin ratón, 0 vidas y reinicio repetido durante cinco minutos (sin fugas ni listeners duplicados).

## 9. Accesibilidad y reducción de movimiento

- **`prefers-reduced-motion`:** desactiva sacudidas de cámara, parpadeos y parallax; mantén el feedback con cambios de color y sonido. Ofrece un ajuste en pantalla para sacudidas y efectos intensos.
- **Sin destellos peligrosos:** nada que parpadee más de 3 veces por segundo en áreas grandes.
- **No dependas solo del color** para diferenciar equipos, peligros o estados: añade forma, icono o patrón.
- **Pausa fácil y reanudación sin penalización**; texto alternativo y `aria-live="polite"` para anunciar puntuación, fin de partida y avisos relevantes a lectores de pantalla en lo que no sea puramente visual.
- Los controles de menú son elementos HTML reales con etiquetas; el lienzo lleva `role="img"` y `aria-label` (o `aria-hidden` si hay equivalente textual) según el caso.

## 10. Interactividad no jugable (arrastre, simulación, visualización)

- **Arrastrar y reordenar:** Pointer Events con captura, inercia con resorte al soltar, `transform` en vez de `top/left`, y alternativa por teclado (mover con flechas, confirmar con Enter). Librerías: `@dnd-kit` (React), `Motion` (`drag`), `SortableJS`.
- **Física decorativa:** resortes y amortiguación simples (`pos += vel·dt`, `vel += (objetivo - pos)·k·dt − vel·c·dt`) bastan; Matter.js solo si hay colisiones reales.
- **Fondos generativos:** campos de ruido, flocking, partículas con `canvas` o WebGL; reducidos o estáticos con `prefers-reduced-motion` y en pestañas ocultas; con coste acotado en móviles.
- **Visualizaciones interactivas:** hover con detalle bajo demanda, transiciones de datos que preservan la identidad de los elementos (`key`/id estable), zoom y brush con límites; carga tabular accesible como alternativa.
- **Cursor y puntero:** efectos que siguen al ratón solo con puntero fino (`@media (hover: hover) and (pointer: fine)`), con retraso suave y sin ocultar el cursor real salvo que el diseño lo justifique.

## 11. Antes de entregar algo interactivo

- [ ] Funciona con teclado, ratón y táctil; el área jugable no hace scroll ni zoom accidentales.
- [ ] Estados completos: inicio, jugando, pausa, fin, reinicio; la pausa sale con `Esc` y al ocultar la pestaña.
- [ ] El tiempo no depende de la tasa de refresco (probado a 60 y 120+ Hz si es posible).
- [ ] Hay respuesta visual y sonora en cada acción importante, y el sonido se puede silenciar.
- [ ] Canvas nítido (`devicePixelRatio`), responsive y sin deformarse al cambiar de tamaño.
- [ ] Sin fugas: reiniciar muchas veces no acumula listeners, temporizadores ni memoria.
- [ ] `prefers-reduced-motion` y contraste AA verificados; texto del HUD ≥ 12 px.
- [ ] Capturas en móvil y escritorio revisadas con ojo crítico (`ui-ux-agent-ta`, `self-critique-loop.md`).
