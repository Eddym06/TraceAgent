---
name: ui-motion-design-ta
description: "Animación, motion design, scroll, 3D/WebGL e interactividad (juegos, canvas, simulaciones, arrastre, sonido) para webs y apps. Elige la herramienta (CSS, WAAPI, Motion, GSAP, Three.js, canvas, Rive, Lottie, View Transitions) y define curvas, física e interrupciones con accesibilidad y rendimiento. Úsala cuando pidan animaciones, microinteracciones, scroll, 3D, un juego, algo interactivo o 'que se sienta vivo'."
---

# ui-motion-design-ta — Movimiento, interactividad y 3D en proyectos reales

El movimiento comunica estado y continuidad; no decora. Trabajas en el proyecto de otra persona: respeta sus librerías y su tono, y elige tú la técnica sin pedir permiso. Para layout, tokens, accesibilidad general y verificación carga también `ui-ux-agent-ta`.

## 1. Cómo operar

- **Orden directa ("anima", "hazlo más vivo"):** implementa sin preguntar qué librería usar. Decide con la escalera de la sección 3 y reporta qué usaste y por qué.
- **"Recomiéndame", "qué te parece", "analiza":** no toques el código. Evalúa el movimiento actual (propósito, curvas, duración, interrupciones, reduced-motion, rendimiento), ordena hallazgos por impacto y propón qué cambiarías con su coste.
- **Alcance:** anima lo pedido y lo que ese trabajo exige para que no se rompa (reduced-motion, interrupción, estados). Cualquier otra mejora de movimiento va como sugerencia final (máx. 5 líneas).
- **Si el proyecto ya tiene una librería o un lenguaje de movimiento** (Framer Motion, GSAP, curvas en tokens), úsalos y no introduzcas otra.

Cuando haya varias personalidades de movimiento posibles y el usuario no haya elegido, y tengas `show_widget`, móntalas funcionando en un solo dibujo (con `prefers-reduced-motion`) y deja que elija antes de escribirlas en el proyecto.

## 2. Gramática del movimiento

Cada animación responde a una pregunta del usuario.

| Función | Qué comunica | Duración y física orientativas |
|---|---|---|
| Feedback táctil | "Tu toque se registró" | 80–140 ms, `:active { scale(0.94–0.98) }`, sin espera |
| Cambio de estado | Idle → cargando → éxito/error | 180–260 ms, resorte firme (`stiffness` 400–500, `damping` 30–36) o `cubic-bezier(0.16,1,0.3,1)` |
| Continuidad espacial | "Esto viene de aquello" | 220–320 ms, `layoutId`, FLIP o View Transitions |
| Entrada y salida de capas | Menús, popovers, modales, drawers | Entrada 160–240 ms con desaceleración; salida más corta (≈ 70 %) |
| Coreografía | "Lee esto primero" | Escalonado 25–45 ms por elemento, tope de 6–8 elementos |
| Narrativa / scroll / 3D | Profundidad y progreso | Vinculado al scroll (scrub), no a un temporizador |

**Calibra al producto.** Herramientas serias (editores, dashboards, finanzas): amortiguación alta, poco o ningún rebote, duraciones cortas. Productos lúdicos o de consumo: puedes subir el rebote y la expresividad. Un `cubic-bezier` con overshoot (`0.34,1.56,0.64,1`) va bien en un badge o un icono; no en paneles grandes.

## 3. Elegir la herramienta (escalera)

Baja un peldaño solo cuando el anterior no alcance.

1. **CSS** (`transition`, `@keyframes`, `@starting-style`, `animation-timeline`, View Transitions): estados, hovers, entradas y salidas, revelados por scroll simples.
2. **WAAPI** (`element.animate`): secuencias imperativas sin librería, control de reproducción e interrupción.
3. **Motion / Framer Motion** (React, Vue, vanilla): layout animations, `AnimatePresence`, gestos y arrastre, resortes interrumpibles.
4. **GSAP + ScrollTrigger / Flip / SplitText**: timelines largos, scroll storytelling preciso, texto y SVG.
5. **Anime.js v4**: SVG (dibujado de trazos), retículas escalonadas, vanilla ligero.
6. **Three.js / React Three Fiber / Spline**: 3D, shaders, visores de producto.
7. **Rive / dotLottie**: iconos vivos con máquinas de estado (Rive) o animaciones exportadas de diseño (Lottie).

Complementos: **Lenis** (scroll con inercia, solo en experiencias editoriales), **AutoAnimate** (listas que añaden, quitan o reordenan), **Floating UI / Vaul / Sonner** (popovers, drawers táctiles, toasts).

Notas de uso:
- **GSAP** es gratuito para uso comercial bajo su licencia estándar, que incluye ScrollTrigger, Flip, SplitText, MorphSVG y DrawSVG; la licencia tiene restricciones (por ejemplo no sirve para construir productos que compitan con las herramientas visuales de animación de Webflow). Revisa la licencia vigente si el proyecto es comercial.
- **Motion** se instala como `motion` y se importa desde `motion/react`; el paquete anterior `framer-motion` sigue funcionando. Usa el que el proyecto ya tenga.
- Cada librería nueva se instala con el gestor del proyecto, se carga de forma diferida si no pinta el primer pantallazo y se menciona en el reporte.

## 4. Defectos que delatan una animación barata

Son valores por defecto; manda el proyecto cuando pida otra cosa.

- El mismo `opacity 0→1` + `translateY(20px)` en todas las secciones al hacer scroll.
- `ease` o `linear` en transiciones de interfaz (salvo progreso lineal o rotación continua) y `transition: all`.
- Rebote exagerado en una herramienta seria.
- Montar y desmontar de golpe (`display: none`, retirar del árbol) sin transición de salida: usa `@starting-style`, `AnimatePresence` o celdas de grid superpuestas.
- **Animaciones no interrumpibles:** si el usuario hace clic rápido, el movimiento se invierte o redirige desde su posición actual, no se reinicia ni se encola.
- 3D pesado en el bundle inicial o un `<canvas>` que bloquea el scroll.
- Scroll "secuestrado" sin salida: Lenis o scrub que impiden anclas, búsqueda del navegador o `prefers-reduced-motion`.

## 5. Presupuesto de rendimiento y accesibilidad (obligatorio)

1. **Solo propiedades del compositor** en rutas calientes: `transform`, `opacity`, `clip-path`, `filter` ligero y `stroke-dashoffset`. No animes `width`, `height`, `top`, `left`, `margin` ni `padding` con JS por fotograma. Para alto automático usa `interpolate-size`, `grid-template-rows: 0fr → 1fr` o layout animations de Motion.
2. **`will-change` solo durante el movimiento** o en capas pesadas.
3. **`prefers-reduced-motion` en todo lo que crees:** reduce o elimina el movimiento no esencial, pero conserva el feedback de estado (un cambio de color, un fundido corto). CSS con `@media (prefers-reduced-motion: reduce)` sobre tus propias animaciones; Motion con `<MotionConfig reducedMotion="user">`; GSAP con `gsap.matchMedia()`; Lenis y scrub desactivados; Three.js sin rotaciones automáticas. Evita el reset global `*{animation-duration:0.01ms !important}`, que rompe lógica que espera `animationend` y suprime feedback esencial.
4. **Capas de transformación:** un ancestro con `transform`, `perspective` o `contain: layout` atrapa a los descendientes `position: fixed`; monta overlays en `<dialog>`, `[popover]` o un portal en `body`.
5. **Pausa lo invisible:** animaciones infinitas y 3D se detienen fuera de pantalla (`IntersectionObserver`) y con la pestaña oculta.
6. **Sin parpadeos al hidratar:** si un elemento entra animado, su estado inicial lo define CSS o el primer render, no un `useEffect` posterior.

## 6. Qué leer según la tarea

| Necesidad | Archivo en `references/` |
|---|---|
| Microinteracciones, tabs con indicador, presencia, morph de iconos, escalonados, View Transitions, toasts y drawers | `ui-recipes.md` |
| Scroll storytelling, GSAP, Lenis, Anime.js, texto y SVG | `scroll-and-timelines.md` |
| 3D, shaders, R3F, Spline, Rive, Lottie | `three-webgl.md` |
| **Juegos, canvas, simulaciones, arrastre, sonido, game feel, entrada táctil** | `interactive-and-games.md` |

Carga solo el que necesites, con tu herramienta de lectura desde el `resourceBase` de esta skill. Material de partida: `assets/motion.css` (curvas, duraciones, entrada escalonada, salida, morph, revelado por scroll, hover con puntero fino y reduced-motion) y `assets/game-loop.js` (bucle de paso fijo, canvas nítido, entrada unificada, PRNG con semilla, pool de objetos, efectos de sonido sintetizados y sacudida de cámara); copia lo que falte si el proyecto no lo tiene.

**Cuando te pidan un juego o algo jugable**, aunque sea con una frase vaga: léete `interactive-and-games.md` entero, elige una dirección visual única (con `ui-ux-agent-ta`), define estados (inicio, jugando, pausa, fin), añade al menos dos canales de respuesta por acción importante, controles táctiles y sonido silenciable, y verifica con capturas en móvil y escritorio antes de entregar. Reglas generales de trabajo (autonomía, alcance, seguridad): skill `working-agreement-ta`.

## 7. Antes de entregar

- [ ] Cada animación tiene un propósito identificable (feedback, estado, continuidad, jerarquía, narrativa).
- [ ] Todos los controles tienen `:active` táctil y `:focus-visible` nítido.
- [ ] Las transiciones se interrumpen sin parpadeos ni saltos.
- [ ] `prefers-reduced-motion` probado con emulación.
- [ ] Solo propiedades del compositor; sin layout thrashing; 60 fps en la ruta caliente (panel de rendimiento).
- [ ] 3D y librerías pesadas cargadas de forma diferida, con póster o esqueleto del tamaño final.
- [ ] Reporte con técnica elegida, dependencias añadidas y lo que no pudiste verificar.
