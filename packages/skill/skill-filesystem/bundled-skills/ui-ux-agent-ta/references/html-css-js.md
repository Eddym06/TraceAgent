# HTML, CSS y JavaScript modernos (sin depender de framework)

> **Skill:** [`../SKILL.md`](../SKILL.md) · Estándares web nativos, aplicables también dentro de cualquier framework. Comprueba el soporte de navegadores del proyecto (`browserslist`, política de compatibilidad) y usa mejora progresiva con `@supports` o detección de característica en lo que aún no es universal.

---

## 1. HTML semántico y elementos nativos

Deja que el navegador resuelva foco, capa superior y teclado antes de escribir JS.

- **`<dialog>`:** `dialog.showModal()` y `::backdrop` en vez de capas con `z-index: 9999`. Gestiona Escape, atrapa foco y vuelve inerte el fondo.
- **Popover API:** `<button popovertarget="menu">` + `<div id="menu" popover>` para menús, tooltips y paneles con cierre al hacer clic fuera, sin listeners. Para anclaje a otro elemento, usa CSS anchor positioning donde esté soportado (con respaldo de Floating UI) o Floating UI directamente.
- **`<details name>`:** acordeones exclusivos sin JS.
- **Landmarks y encabezados:** `header`, `nav`, `main`, `aside`, `footer`, y `h1`→`h2`→`h3` sin saltos. `<button type="button">` para acciones, `<a href>` para navegación.
- **Formularios nativos:** `required`, `pattern`, `:user-invalid`, `autocomplete`, `inputmode`; valida con la Constraint Validation API antes de escribir validación propia.

## 2. CSS moderno

### Cascada controlada
```css
@layer reset, tokens, base, components, utilities;
```
Si el proyecto ya usa `@layer`, respeta su orden.

### Color y tema
```css
:root {
  color-scheme: light dark;
  --surface-bg: light-dark(oklch(0.985 0.004 250), oklch(0.145 0.012 255));
  --surface-card: light-dark(oklch(1 0 0), oklch(0.19 0.014 255));
  --ink-primary: light-dark(oklch(0.18 0.015 255), oklch(0.95 0.006 250));
  --ink-muted: light-dark(oklch(0.46 0.012 255), oklch(0.68 0.012 250));
  --accent: light-dark(oklch(0.55 0.17 240), oklch(0.72 0.15 235));
}
```
Usa `color-mix(in oklch, var(--accent) 14%, transparent)` para tintes, lavados de hover y bordes tenues. Sustituye el matiz por el de la marca. Si el proyecto cambia el tema con un atributo o clase en lugar de `prefers-color-scheme`, fija `color-scheme` desde ese selector.

### Layout intrínseco
- **Container queries:** `container-type: inline-size` en el hueco y `@container (min-width: 30rem)` en el componente.
- **`subgrid`** para alinear títulos y pies entre tarjetas de una retícula.
- **`:has()`** para estilar el padre según el estado del hijo (`:has(:user-invalid)`, `:has(:focus-visible)`).
- **Unidades:** `dvh`/`svh` en móvil, `rem` para tipografía, `clamp()` para titulares fluidos, `min()`/`max()` para anchos.
- **Propiedades lógicas** (`margin-inline`, `padding-block`, `inset-inline`) para soportar RTL sin reescribir.
- **Anidamiento nativo** y `:where()` para bajar especificidad en bases.

### Entrada y salida sin JS (`@starting-style`)
```css
[popover] {
  opacity: 0;
  transform: translateY(6px) scale(0.97);
  transition:
    opacity 180ms ease-out,
    transform 220ms cubic-bezier(0.16, 1, 0.3, 1),
    display 180ms allow-discrete,
    overlay 180ms allow-discrete;
}
[popover]:popover-open { opacity: 1; transform: none; }
@starting-style {
  [popover]:popover-open { opacity: 0; transform: translateY(6px) scale(0.97); }
}
```
En navegadores sin soporte, el elemento aparece sin animación: es un degradado aceptable. Aplica también a `<dialog>` (`dialog[open]`).

### Animar altura de forma nativa
`interpolate-size: allow-keywords` (en `:root`) permite transicionar `height: auto`; `::details-content` permite animar `<details>`. Ambas son mejora progresiva (Chromium); sin soporte, el contenido cambia sin animación. No animes `height` con JS midiendo en bucles.

### Scroll y transiciones de vista
- `animation-timeline: scroll()` y `view()` con `animation-range` para progreso de lectura y revelados sin `IntersectionObserver`; envuélvelos en `@supports (animation-timeline: view())` y deja el contenido visible por defecto.
- **View Transitions:** en SPA `document.startViewTransition(() => updateDOM())` (con `flushSync` si el DOM lo actualiza un framework de renderizado diferido); en sitios multipágina `@view-transition { navigation: auto; }`. Nombres compartidos con `view-transition-name` único.
- Más movimiento y coreografías: skill `ui-motion-design-ta`.

## 3. JavaScript limpio (ES2023+)

- **Delegación de eventos:** un listener en el contenedor con `event.target.closest('[data-action]')`.
- **Actualizaciones sin thrashing:** lee todo, luego escribe; `replaceChildren()` o `DocumentFragment` para listas; el estado visual en `data-state="…"` en vez de mutar `style.*`.
- **Ciclo de vida:** `AbortController` para `fetch` y para quitar listeners en bloque (`{ signal }`); `IntersectionObserver` y `ResizeObserver` desconectados al desmontar.
- **Web Components** para widgets portables: `HTMLElement`, `ShadowRoot`, `adoptedStyleSheets`, `ElementInternals` para formularios y accesibilidad; o Lit/Shoelace/Web Awesome si ahorran código.
- **Módulos y carga:** `type="module"`, `defer`, `import()` para lo que no pinta el primer pantallazo.
- **Sin dependencias para lo trivial:** `structuredClone`, `Array.prototype.toSorted`, `Intl`, `URL`, `fetch`, `crypto.randomUUID` cubren lo que antes pedía lodash, moment o uuid.

## 4. Librerías opcionales para web sin framework

| Necesidad | Opciones | Nota |
|---|---|---|
| Posicionamiento flotante | Floating UI (`@floating-ui/dom`) | `flip`, `shift`, flecha; o CSS anchor positioning donde esté soportado |
| Movimiento | WAAPI, Motion (`motion`), GSAP, Anime.js | Ver `ui-motion-design-ta` |
| 3D | Three.js, Spline viewer | Carga diferida y pausa fuera de pantalla |
| Scroll suave | Lenis | Solo en experiencias editoriales; desactívalo con reduced-motion |
| Transiciones de página | View Transitions, Swup, Barba | Preferir nativo |
| Listas animadas | AutoAnimate | Cero configuración |
| Iconos y gráficos | Lucide, Phosphor, Chart.js, ECharts | Un solo set de iconos |
| Componentes portables | Shoelace / Web Awesome, Lit | Shadow DOM accesible |
| Interactividad ligera | Alpine.js, htmx, Stimulus | Cuando JS a medida sería excesivo |

## 5. Trampas de layout y geometría

- **`transform`, `filter`, `perspective`, `contain: layout/paint`** en un ancestro lo convierten en bloque contenedor de los `position: fixed` descendientes. No coloques modales ni overlays dentro de ellos: usa `<dialog>`, `[popover]` o un portal.
- **Saltos por scrollbar:** `scrollbar-gutter: stable` en contenedores con scroll.
- **Botones de icono con cambio de estado:** no alternes `display`; apila ambos iconos en una misma celda de grid (`grid-area: 1 / 1`) y cambia `opacity` y `transform`.
- **Círculos reales:** `aspect-ratio: 1`, `border-radius: 999px`, `box-sizing: border-box`, `overflow: hidden` si el contenido puede desbordar.
- **Texto:** `max-width: 65ch` en prosa, `text-wrap: balance` en titulares y `pretty` en párrafos cuando haya soporte.
- **Imágenes y vídeo:** `aspect-ratio` o dimensiones explícitas, `object-fit`.
