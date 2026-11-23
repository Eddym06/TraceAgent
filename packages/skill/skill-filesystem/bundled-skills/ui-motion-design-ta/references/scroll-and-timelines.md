# Scroll, timelines, texto y SVG (GSAP, Lenis, Anime.js, CSS)

> **Skill:** [`../SKILL.md`](../SKILL.md) · Narrativa de scroll y coreografías largas. Antes de instalar nada, comprueba si el proyecto ya usa GSAP o Motion y si CSS (`animation-timeline`) alcanza.

---

## 1. Cuándo scroll con coreografía y cuándo no

- **Sí:** landings editoriales, showcases de producto, páginas de historia o casos, portafolios.
- **No:** aplicaciones y dashboards (el scroll es trabajo, no espectáculo), formularios, contenido que se consulta rápido.
- Cada efecto debe ayudar a entender (progreso, relación causa-efecto, profundidad). Máximo un efecto "protagonista" por pantalla.
- El contenido debe seguir siendo legible y operable sin JS y con reduced-motion.

## 2. CSS primero: scroll-driven animations

```css
@supports (animation-timeline: view()) {
  .reveal {
    animation: reveal-in linear both;
    animation-timeline: view();
    animation-range: entry 0% cover 28%;
  }
  @keyframes reveal-in { from { opacity: 0; transform: translateY(16px); } }
}
@media (prefers-reduced-motion: reduce) { .reveal { animation: none; } }
```
Barra de progreso de lectura: `animation-timeline: scroll(root)` con `transform: scaleX()`. Sin `@supports`, el contenido queda visible, que es el comportamiento correcto.

## 2b. Motion (React) vinculado al scroll

```tsx
import { motion, useScroll, useTransform } from 'motion/react';

const ref = useRef<HTMLElement>(null);
const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
const y = useTransform(scrollYProgress, [0, 1], ['-8%', '8%']);
// <motion.img style={{ y }} />  (paralaje sutil)
```

## 3. GSAP 3 + ScrollTrigger

```tsx
import { useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';

gsap.registerPlugin(ScrollTrigger, useGSAP);

export function FeatureShowcase() {
  const scope = useRef<HTMLDivElement>(null);

  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.from('[data-reveal]', {
        y: 24, opacity: 0, duration: 0.65, stagger: 0.07, ease: 'power3.out',
        clearProps: 'transform',
        scrollTrigger: { trigger: scope.current, start: 'top 80%', once: true },
      });
    });
  }, { scope });

  return <section ref={scope}>{/* elementos con data-reveal */}</section>;
}
```
- `useGSAP` limpia timelines y ScrollTriggers al desmontar; fuera de React usa `gsap.context()` y `ctx.revert()`.
- `scrub: true` o `scrub: 0.5` para vincular al scroll; `pin: true` para escenas ancladas (comprueba móvil: el pin y la barra del navegador causan saltos; usa `pinType`/`anticipatePin` si hace falta).
- `ScrollTrigger.refresh()` tras cargar imágenes o fuentes que cambian la altura.
- **Flip** para continuidad de layout (`Flip.getState` → cambio de DOM → `Flip.from`), útil para galerías y filtros.
- **SplitText** para titulares por caracteres, palabras o líneas; mantén el texto accesible (la versión actual añade `aria-label` por defecto; verifícalo) y revierte (`split.revert()`) al redimensionar si cambia el salto de línea.
- **MorphSVG / DrawSVG** para formas y trazos; Anime.js hace el dibujado de trazos si no quieres GSAP.
- Prefiere `gsap.from` con `immediateRender` controlado para evitar parpadeos de contenido en su estado final.

## 4. Lenis (scroll suave)

Úsalo solo en experiencias editoriales o de showcase. Efectos secundarios a asumir: cambia la sensación del scroll nativo y puede interferir con anclas, búsqueda en página y lectores de pantalla.

```ts
import Lenis from 'lenis';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if (!reduce) {
  const lenis = new Lenis({ lerp: 0.1 });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((time) => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
}
```
- Sin GSAP: `new Lenis({ autoRaf: true })`. En React, el paquete `lenis/react` ofrece `ReactLenis`.
- Marca con `data-lenis-prevent` los contenedores con scroll interno (modales, listas, mapas).
- Destruye la instancia al desmontar (`lenis.destroy()`) y no la montes en vistas de aplicación.
- Anclas internas: `lenis.scrollTo(target)`.

## 5. Anime.js v4

```ts
import { animate, stagger, svg } from 'animejs';

animate('.grid-node', {
  scale: [0.85, 1],
  opacity: [0, 1],
  delay: stagger(45, { grid: [4, 3], from: 'center' }),
  ease: 'outExpo',
  duration: 600,
});

animate(svg.createDrawable('.hero-line'), {
  draw: ['0 0', '0 1'],
  ease: 'inOutQuad',
  duration: 1200,
  delay: stagger(120),
});
```
Pensado para SVG, retículas y vanilla ligero. En v4 la API es modular (`animate`, `createTimeline`, `stagger`, `svg`); confirma la versión instalada, porque v3 usaba `anime({...})`.

## 6. Texto y tipografía animada

- Revelado por líneas o palabras con `translateY` + `clip-path` o `overflow: hidden`, 400–700 ms, desfase 30–60 ms por línea.
- Contadores animados con `tabular-nums`, `Intl.NumberFormat` y un valor final accesible en el DOM desde el principio.
- Texto variable (peso, anchura) con `font-variation-settings` responde a hover o scroll sin cambiar el layout si reservas el ancho máximo.
- Evita animar titulares de más de ~40 caracteres letra a letra: se vuelve ilegible y lento.

## 7. SVG: línea, morph y trazado

- Dibujado de trazo: `stroke-dasharray` y `stroke-dashoffset` (CSS/WAAPI), o `DrawSVG`/`svg.createDrawable`.
- Morph entre iconos: mismas cuentas de puntos, o `MorphSVG`; para iconos con estados usa Rive o la técnica de celda superpuesta (`ui-recipes.md` §3).
- Mantén `viewBox`, `preserveAspectRatio` y `vector-effect: non-scaling-stroke` cuando el grosor deba ser constante.

## 8. Cuidados de rendimiento

- Una sola fuente de tiempo (el ticker de GSAP o `requestAnimationFrame`), no varios bucles compitiendo.
- No leas layout (`getBoundingClientRect`) en cada fotograma sin agrupar lecturas y escrituras.
- Imágenes de scroll con dimensiones fijas y `decoding="async"`.
- Prueba con CPU limitada (4× slowdown) y en móvil real o emulado; recorta efectos si baja de 50 fps.
