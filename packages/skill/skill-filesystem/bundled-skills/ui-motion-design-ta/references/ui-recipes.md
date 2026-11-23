# Recetas de microinteracción y transición de UI

> **Skill:** [`../SKILL.md`](../SKILL.md) · Patrones listos para adaptar. Sustituye los nombres de tokens y clases por los del proyecto; mantén el tipado estricto y los atributos de accesibilidad.

---

## 1. Tabs o segmentado con indicador deslizante (Motion)

Reutiliza las primitivas accesibles del proyecto (Radix/Base UI/React Aria Tabs) y solo añade el indicador animado. Si no existe ninguna, esta versión implementa teclado y ARIA mínimos.

```tsx
import { useId, useRef } from 'react';
import { motion } from 'motion/react'; // o 'framer-motion'

interface TabItem { id: string; label: string }
interface SegmentedTabsProps {
  items: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  label: string;
}

export function SegmentedTabs({ items, activeId, onChange, label }: SegmentedTabsProps) {
  const groupId = useId();
  const refs = useRef(new Map<string, HTMLButtonElement>());

  function onKeyDown(event: React.KeyboardEvent, index: number) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = items[(index + step + items.length) % items.length];
    onChange(next.id);
    refs.current.get(next.id)?.focus();
  }

  return (
    <div role="tablist" aria-label={label} className="relative inline-flex rounded-full bg-surface-elevated p-1">
      {items.map((item, index) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            ref={(node) => { if (node) refs.current.set(item.id, node); }}
            id={`${groupId}-${item.id}`}
            role="tab"
            type="button"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className="relative px-3.5 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent"
          >
            {active && (
              <motion.span
                layoutId={`${groupId}-pill`}
                transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.8 }}
                className="absolute inset-0 rounded-full bg-surface shadow-xs"
              />
            )}
            <span className="relative z-10">{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
```
Cada tab enlaza con su panel mediante `aria-controls` y `role="tabpanel"` en el contenido. Envuelve la app una vez en `<MotionConfig reducedMotion="user">`.

## 2. Presencia: entrada y salida de elementos (Motion)

```tsx
import { AnimatePresence, motion } from 'motion/react';

<AnimatePresence initial={false} mode="popLayout">
  {open && (
    <motion.div
      key="panel"
      initial={{ opacity: 0, y: 6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.12 } }}
      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
    />
  )}
</AnimatePresence>
```
Los resortes de Motion son interrumpibles: cambiar `open` a mitad de camino redirige desde la posición actual. Salida más corta que la entrada.

## 3. Morph de iconos o botones sin saltos (CSS)

Estados que alternan (enviar ⇄ detener, copiar ⇄ hecho, reproducir ⇄ pausa). Ambos iconos montados en la misma celda de grid:

```css
.morph-slot { display: grid; place-items: center; }
.morph-slot > * {
  grid-area: 1 / 1;
  transition:
    transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1),
    opacity 160ms ease-out;
}
.morph-slot[data-state="idle"] > .icon-active,
.morph-slot[data-state="active"] > .icon-idle {
  opacity: 0;
  transform: scale(0.55) rotate(-25deg);
  pointer-events: none;
}
```
Con `aria-label` actualizado según el estado del botón (no solo el icono). Un cambio de estado con hover (live ⇄ cancelar) usa la misma celda y `min-width` fijo para no mover a los vecinos.

## 4. Feedback táctil y foco

```css
.btn { transition: transform 100ms cubic-bezier(0.16, 1, 0.3, 1), background-color 150ms; }
.btn:active:not(:disabled) { transform: scale(0.96); }   /* 0.92 en botones circulares pequeños */
.btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
```
Los hovers solo bajo `@media (hover: hover)` para no dejar estados pegados en táctil.

## 5. Escalonado de listas y tarjetas

```css
.stagger-item {
  animation: item-enter 240ms cubic-bezier(0.16, 1, 0.3, 1) both;
  animation-delay: calc(min(var(--i, 0), 8) * 35ms);
}
@keyframes item-enter { from { opacity: 0; transform: translateY(8px) scale(0.985); } }
@media (prefers-reduced-motion: reduce) { .stagger-item { animation: none; } }
```
`style="--i: n"` por elemento. Solo la primera carga o una acción explícita escalona; los refrescos de datos no.

## 6. Listas que se reordenan, añaden o quitan

- React: `AutoAnimate` (`const [parent] = useAutoAnimate()`) para una línea, o `layout` + `AnimatePresence` de Motion cuando necesites control.
- Vanilla: `autoAnimate(el)` o la técnica FLIP con `element.animate`.
- Para listas con arrastre y reordenado: `Reorder` de Motion, `dnd-kit` o el patrón nativo; con alternativa por teclado.

## 7. View Transitions

```ts
export function transitionView(update: () => void | Promise<void>): void {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!('startViewTransition' in document) || reduce) {
    void update();
    return;
  }
  document.startViewTransition(update);
}
```
- Con React usa `flushSync` dentro del callback para que el DOM esté listo: `document.startViewTransition(() => flushSync(() => setState(next)))`; Next y React Router ya tienen integración propia.
- Elementos compartidos entre vistas: `view-transition-name` único y estable.
- Sitios multipágina: `@view-transition { navigation: auto; }`.
- Personaliza con `::view-transition-old(root)` y `::view-transition-new(root)`; duraciones de 200–300 ms.

## 8. Toasts, drawers y paletas

- **Sonner** para toasts (apilado, pausa al pasar el cursor, arrastrar para descartar). Un `<Toaster />` en la raíz y `toast()` donde haga falta; región `aria-live` incluida.
- **Vaul** para drawers y hojas táctiles con arrastre; en escritorio los mismos contenidos pueden ser diálogo o panel lateral.
- **cmdk** para paletas de comandos con búsqueda difusa y teclado completo.
- Con cualquiera: respeta `prefers-reduced-motion`, atrapa y devuelve el foco, y evita contenedores con `transform` que rompan la posición `fixed`.

## 9. Estados de carga con continuidad

- Skeleton con la geometría exacta del contenido y un barrido sutil (`background-position` o `transform` sobre un pseudo-elemento) con 1.2–1.6 s de ciclo.
- Al llegar los datos, fundido corto del contenido (≤ 150 ms) sobre el esqueleto, sin desplazar el layout.
- Streaming de texto o procesos largos: indicador discreto en el borde del elemento activo (respiración suave, no parpadeo de toda la tarjeta).
