# React, Next.js App Router y Tailwind CSS

> **Skill:** [`../SKILL.md`](../SKILL.md) · Componentes React, límites servidor/cliente de Next, Tailwind y primitivas accesibles. **Primero mira las versiones instaladas** (`react`, `next`, `tailwindcss`, React Compiler, librería de componentes): lo que sigue indica qué aplicar según versión. Si hay duda sobre una API, lee la documentación de esa versión.

---

## 1. Componentes React

- **React 19+:** `ref` es una prop normal; no uses `forwardRef` en código nuevo. En React 18 o anterior sigue usando `forwardRef`, y no migres componentes que funcionan sin que se pida.
- **Memoización:** si el proyecto activa React Compiler (`babel-plugin-react-compiler`, `reactCompiler` en Next), no añadas `useMemo`/`useCallback` por costumbre. Sin compilador, memoiza cuando un perfil lo justifique o una dependencia externa exija referencias estables.
- **Estado derivado:** se calcula durante el render, no en `useEffect` + `setState`. Los efectos secundarios provocados por una acción del usuario van en el manejador del evento. `useEffect` queda para sincronizar con sistemas externos (suscripciones, DOM imperativo, medición).
- **React 19: formularios y asincronía.** `useActionState` para envíos con pendiente y error, `useOptimistic` para reflejar al instante likes, toggles, reordenados y ediciones en línea, `use(promise | context)` dentro de `<Suspense>`, `useFormStatus` en botones de envío. En proyectos con TanStack Query, SWR o React Hook Form, usa lo que ya hay.
- **Props tipadas y sin `any`:** componentes exportados con interfaz clara, extendiendo los atributos nativos del elemento (`React.ComponentProps<'button'>`) para no perder `aria-*` ni `data-*`.
- **Composición antes que props booleanas:** para estructuras complejas usa subcomponentes (`Card.Header`, `Card.Body`) o `children` y slots en lugar de diez props.
- **Listas:** `key` estable (id, no índice si se reordena); virtualiza cuando pasen de unos cientos de filas visibles.

## 2. Next.js App Router

- **Server Components por defecto; `'use client'` en las hojas.** Layout, páginas, acceso a datos y estructura estática en servidor. Extrae solo la isla interactiva (dropdown, composer, tooltip de gráfico, trigger de modal) a un componente cliente pequeño. Los hijos servidor pueden pasarse como `children` a un componente cliente.
- **Evita cascadas:** pide datos independientes en paralelo (`Promise.all`) o en componentes servidor distintos dentro de `<Suspense fallback={<Skeleton />}>`. No bloquees `layout.tsx` con consultas lentas específicas del usuario; usa `loading.tsx` y streaming.
- **Versión:** en Next 15+ `params`, `searchParams`, `cookies()` y `headers()` son asíncronos, y el comportamiento de caché por defecto cambió respecto a 14; comprueba la versión y la configuración de caché del proyecto antes de asumir.
- **Server Actions:** valida la entrada en la frontera (Zod o Valibot), comprueba la autorización antes de mutar y revalida con `revalidatePath`/`revalidateTag`. Devuelve errores tipados al cliente, no excepciones sin controlar.
- **Fuentes e imágenes:** `next/font` con variable CSS (`--font-sans`, `--font-mono`) y `display: 'swap'`; `next/image` con `width`/`height` o `fill` dentro de un contenedor con `aspect-*`, `priority` solo en la imagen del LCP, `sizes` correcto.
- **3D, editores y gráficos pesados:** `next/dynamic(() => import(...), { ssr: false })` o `React.lazy`, con esqueleto del tamaño final.
- **Metadatos:** `generateMetadata`/`metadata` por ruta (título, descripción, Open Graph).

## 3. Tailwind CSS

### Tailwind v4 (CSS primero)
```css
@import "tailwindcss";

@theme {
  --font-sans: var(--font-inter), system-ui, sans-serif;
  --font-mono: var(--font-jetbrains), ui-monospace, monospace;

  --color-canvas: oklch(0.985 0.003 250);
  --color-surface: oklch(1 0 0);
  --color-surface-elevated: oklch(0.97 0.004 250);
  --color-ink: oklch(0.18 0.015 255);
  --color-ink-muted: oklch(0.48 0.012 255);
  --color-border: oklch(0.90 0.008 250);
  --color-accent: oklch(0.58 0.16 235);      /* sustitúyelo por el de la marca */
  --color-accent-ink: oklch(0.99 0.005 235);

  --ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1);
  --ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1);
}
```
- El tema vive en CSS (`@theme`), no en `tailwind.config.js`. En un proyecto que ya tiene config JS en v3, no migres sin que se pida.
- Modo oscuro: redefine los tokens bajo `.dark` / `[data-theme="dark"]` o `@media (prefers-color-scheme: dark)`, y usa `@custom-variant dark (&:where(.dark, .dark *))` si el proyecto cambia el tema con una clase.
- Valores de variables en utilidades: `bg-(--mi-var)`, `ease-(--ease-out-expo)`.
- Container queries integradas: `@container` en el padre y `@sm:`, `@md:`, `@lg:` en los hijos, para componentes que se adaptan al ancho de su hueco.
- Utilidades renombradas respecto a v3: `shadow-sm`→`shadow-xs`, `rounded-sm`→`rounded-xs`, `outline-none`→`outline-hidden`.

### Disciplina de componentes (v3 y v4)
- **`cva` + `cn()` (`clsx` + `tailwind-merge`)** para variantes; nunca concatenes clases con plantillas de texto cuando puedan chocar (`p-4` vs `p-2`).
- **`data-slot` y `data-state`** en subelementos y estados (`data-state={open ? 'open' : 'closed'}`) para que los estilos se apoyen en atributos y no en diez `className`.
- **`@apply` solo** para primitivas pequeñas y repetidas; los keyframes complejos y las reglas con `:has()` o `@container` viven mejor en CSS co-ubicado.
- **Transiciones específicas:** `transition-[transform,opacity,background-color] duration-200 ease-(--ease-out-expo)`; nada de `transition-all`.
- **Ordena clases** con el plugin de Prettier del proyecto si existe.

## 4. Primitivas accesibles y formularios

- **No escribas a mano** el teclado, el foco ni el ARIA de overlays, tabs, menús, comboboxes ni selects. Usa lo que el proyecto ya tenga (Radix, Base UI, React Aria Components, Headless UI, Ark) o el elemento nativo (`<dialog>`, `[popover]`). Si no hay ninguna, elige Radix o Base UI para proyectos nuevos.
- **Zona de toque:** un botón visual de 28 px mantiene una zona de 44 px en táctil (`@media (pointer: coarse)` o un pseudo-elemento).
- **Formularios:** validación en blur o submit, no en la primera pulsación; `aria-describedby` hacia el mensaje, `tabular-nums` para contadores. Esquema compartido cliente/servidor (Zod) con React Hook Form o `useActionState`.

## 5. Librerías de apoyo (elige por necesidad, prefiere las ya instaladas)

| Capa | Opciones | Cuándo |
|---|---|---|
| Primitivas | Radix, Base UI, React Aria, Headless UI | Overlays, menús, tabs, selects, foco |
| Componentes propios | shadcn/ui (cva + tailwind-merge) | Componentes que posees en el repo, con tokens |
| Micro-UX | Sonner (toasts), Vaul (drawers táctiles), cmdk (paleta `⌘K`) | Física táctil, apilado, búsqueda difusa |
| Datos | TanStack Table, TanStack Virtual, TanStack Query | Tablas, listas enormes, caché de servidor |
| Formularios | React Hook Form, Zod/Valibot, `useActionState` | Validación tipada |
| Iconos y gráficos | Lucide, Phosphor, Recharts, ECharts, Tremor | Ver `materiality-and-dataviz.md` |
| Movimiento y 3D | Motion, GSAP, AutoAnimate, Lenis, Three/R3F | Ver skill `ui-motion-design-ta` |

Evita introducir una segunda librería de componentes completa en un proyecto que ya tiene una.

## 6. Esqueletos útiles

### Bento asimétrico
```tsx
<section className="mx-auto grid max-w-6xl grid-cols-1 gap-4 px-4 md:grid-cols-6">
  <article className="md:col-span-4 rounded-2xl border border-border bg-surface p-6">{/* principal */}</article>
  <article className="md:col-span-2 rounded-2xl border border-border bg-surface p-6">{/* métrica */}</article>
  <article className="md:col-span-2 rounded-2xl border border-border bg-surface p-6">{/* secundaria */}</article>
  <article className="md:col-span-4 rounded-2xl border border-border bg-surface p-6">{/* técnica */}</article>
</section>
```

### App shell
```tsx
<div className="grid h-dvh grid-cols-1 md:grid-cols-[240px_1fr] bg-canvas text-ink">
  <aside className="hidden md:flex flex-col border-r border-border bg-surface-elevated p-3">{/* nav */}</aside>
  <div className="flex min-w-0 flex-col">
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">{/* breadcrumb, ⌘K, usuario */}</header>
    <main className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable] p-6">{children}</main>
  </div>
</div>
```
Adapta los nombres de los tokens a los del proyecto.

## 7. Patrones a corregir cuando los encuentres en código que tocas

| Patrón | Sustituto |
|---|---|
| `'use client'` en la raíz de página o layout | Cáscara servidor con islas cliente |
| `useEffect` para derivar estado o cargar datos sin control | Render derivado, RSC, `use()` o TanStack Query |
| `<div onClick>` como tarjeta o botón | `<button>` o `<a href>` con `focus-visible` |
| `transition-all` | Propiedades concretas |
| Clases Tailwind concatenadas a mano | `cn()` / `cva` |
| Estados `isLoading`/`error` triplicados a mano en formularios | `useActionState` o la librería de formularios del proyecto |

Corrige estos patrones dentro del código que modificas; fuera de él, sugiérelo.
