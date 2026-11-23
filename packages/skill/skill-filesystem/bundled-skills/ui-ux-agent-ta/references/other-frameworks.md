# Otros frameworks, librerías de componentes y entornos de escritorio

> **Skill:** [`../SKILL.md`](../SKILL.md) · Cuando el proyecto no es React/Next con Tailwind v4 ni HTML puro. Los principios de diseño, accesibilidad y verificación son los mismos; cambia cómo se expresan. Para APIs concretas consulta la documentación de la versión instalada.

---

## 1. Regla general

El framework y la librería de componentes del proyecto **no se cambian**. Aprende su mecanismo de tema (variables CSS, props de tema, tokens) y exprésate a través de él. No mezcles un segundo sistema de estilos salvo que el proyecto ya lo haga.

## 2. Frameworks

| Framework | Pautas |
|---|---|
| **Vue 3 / Nuxt** | Composition API con `<script setup lang="ts">`; estilos `<style scoped>` o CSS Modules, y variables CSS para temas. Transiciones con `<Transition>`/`<TransitionGroup>` (estado entrar/salir sin `display`), `v-model` tipado con `defineModel`. Primitivas accesibles: Reka UI (antes Radix Vue), Headless UI, PrimeVue, Nuxt UI. Animación: `@vueuse/motion`, GSAP o Motion One. Nuxt: `useAsyncData`/`useFetch`, `<NuxtImg>`, `<ClientOnly>` para 3D |
| **Svelte 5 / SvelteKit** | Runes (`$state`, `$derived`, `$props`), estilos con ámbito del componente, `transition:`/`animate:` integradas, `use:` actions para foco y gestos. Primitivas: Bits UI, Melt UI, shadcn-svelte. Carga de datos en `+page.ts`/`+page.server.ts`; formularios con progressive enhancement (`use:enhance`) |
| **Astro** | HTML primero, islas con `client:visible`/`client:idle` solo donde hay interacción; View Transitions integradas (`<ClientRouter />`), `astro:assets` para imágenes. Mantén el JS mínimo; Tailwind, CSS global o componentes del framework de la isla |
| **Angular (17+)** | Componentes standalone, señales (`signal`, `computed`), control flow `@if/@for`, `OnPush`. Angular CDK (overlay, a11y, drag-drop) y Angular Material/PrimeNG; animaciones con `@angular/animations` o CSS. SSR e hidratación incrementales cuando el proyecto las use |
| **Solid / Qwik / Lit** | Respeta su modelo de reactividad; Web Components con Lit o Shoelace/Web Awesome cuando se necesite portabilidad entre frameworks |
| **HTMX / Rails / Laravel / Django (plantillas)** | Progressive enhancement: HTML semántico y CSS primero; JS en parciales pequeños (Alpine.js, Stimulus). Componentes de plantilla reutilizables en vez de HTML duplicado |
| **React sin Next (Vite, CRA heredado, Remix, React Router)** | Mismas reglas de React; sin RSC. Carga diferida con `lazy`, rutas con el router del proyecto |
| **WordPress / CMS** | Respeta el tema (`theme.json`, hijos de tema), bloques del editor y estilos del plugin; evita CSS global agresivo |

## 3. Librerías de componentes ya instaladas

Personaliza por el sistema de temas de cada una; no sobrescribas con `!important` ni selectores internos frágiles.

| Librería | Cómo personalizar |
|---|---|
| **MUI** | `createTheme` (paleta, tipografía, `shape`, `components.*.styleOverrides` y `variants`), `sx` para casos puntuales; no mezclar con otra librería de estilos si hay alternativa |
| **Chakra UI** | `extendTheme` / `defineStyleConfig`, tokens semánticos, modo de color; v3 usa tokens y recetas (`defineRecipe`) |
| **Mantine** | `MantineProvider` con `theme`, variables CSS `--mantine-*`, `classNames`/`styles` por componente |
| **Ant Design** | `ConfigProvider` con `theme.token` y `components`; algoritmos claro/oscuro/compacto |
| **Bootstrap** | Variables Sass o CSS (`--bs-*`), utilidades; evitar reglas que dupliquen las de Bootstrap |
| **shadcn/ui, Radix Themes, Park UI** | Los componentes son tuyos: edítalos en el repositorio y mantén tokens y `data-slot`/variantes con `cva` |
| **Material Web / Fluent / Carbon / Spectrum** | Tokens oficiales y reglas de la guía de diseño del sistema; no los mezcles con estilos ajenos |

Si la tarea es "que parezca otra cosa", propón primero ajustar el tema; solo si el sistema no da para el diseño pedido, plantea una capa propia de componentes y menciónalo en el reporte.

## 4. Estilos

- **Tailwind v3:** `tailwind.config.js` es la fuente del tema; `@apply` solo para primitivas pequeñas. Si el proyecto está en v3, no migres a v4 salvo que se pida; menciónalo como sugerencia. Diferencias a recordar de v4: tema CSS con `@theme`, `@import "tailwindcss"`, variantes de container query integradas, algunas utilidades renombradas (`shadow-sm`→`shadow-xs`, `outline-none`→`outline-hidden`).
- **CSS Modules / Sass / Less:** variables CSS para tokens y propiedades lógicas; anida con moderación. CSS nativo con anidamiento y `@layer` cubre casi todo lo que Sass aportaba.
- **CSS-in-JS (styled-components, Emotion):** valores del tema vía `ThemeProvider`; evita estilos dinámicos por prop en rutas calientes. Para proyectos nuevos con RSC prefiere CSS estático (CSS Modules, vanilla-extract, Panda CSS, StyleX).
- **Utility-first propio / design tokens (Style Dictionary, Tokens Studio):** edita el token fuente, no los archivos generados.

## 5. Apps de escritorio (Electron, Tauri, WebView)

- **Sensación nativa:** `user-select: none` en la interfaz de control (no en contenido), cursor `default` en botones, scrollbars discretas y `scrollbar-gutter`, sin rebote de overscroll (`overscroll-behavior: none` en el contenedor de la app).
- **Barra de título personalizada:** zona arrastrable con `-webkit-app-region: drag` (Electron) o `data-tauri-drag-region` (Tauri); los controles dentro de ella con `no-drag`. Respeta los botones de ventana del sistema (esquina izquierda en macOS, derecha en Windows/Linux) y los insets seguros.
- **Atajos y menús:** documenta los atajos y usa el menú nativo del sistema cuando exista; el menú contextual de la web debe imitar al nativo.
- **Tema del sistema:** `prefers-color-scheme` y el acento del sistema cuando la integración lo permita (`AccentColor`).
- **Rendimiento:** sin animaciones de capas enormes; `backdrop-filter` con cuidado en ventanas transparentes; imágenes y fuentes locales (sin depender de CDN).
- **Seguridad:** no cargues contenido remoto con permisos de Node; revisa `contextIsolation` y la CSP.

## 6. Móvil híbrido y PWA

- `viewport-fit=cover` y `env(safe-area-inset-*)` para notch y barras.
- Alturas con `dvh`/`svh`, no `vh`, para evitar saltos con la barra del navegador móvil.
- Gestos y área táctil de 44 px; `touch-action` correcto para scroll horizontal; `:hover` solo bajo `@media (hover: hover)`.
- Manifest, iconos maskable y modo `standalone` si el proyecto es instalable.
