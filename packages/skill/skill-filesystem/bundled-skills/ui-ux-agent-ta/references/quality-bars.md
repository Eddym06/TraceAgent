# Barras de calidad: accesibilidad, rendimiento, i18n, formularios, SEO

> **Skill:** [`../SKILL.md`](../SKILL.md) · Mínimos que exige toda interfaz. Lo que el proyecto ya cumple se mantiene; lo que no cumple se corrige en lo que tocas y se sugiere para el resto.

---

## 1. Accesibilidad (WCAG 2.2 AA como piso)

- **Contraste:** 4.5:1 texto normal; 3:1 texto grande (≥ 24 px, o ≥ 18.5 px en negrita), iconos informativos, bordes de controles y anillos de foco. Compruébalo en claro y oscuro, y también en estados `hover`, `disabled` útil y placeholder.
- **Teclado:** todo operable con Tab, Shift+Tab, flechas donde corresponda, Enter/Espacio y Escape. Orden de foco igual al visual. Sin trampas de foco salvo en modales, que devuelven el foco al disparador al cerrar.
- **Foco visible:** `:focus-visible` con anillo de contraste ≥ 3:1 y separación del borde; nunca `outline: none` sin sustituto.
- **Semántica:** `<button>` para acciones, `<a href>` para navegación, `<label>` asociado a cada campo, landmarks (`header`, `nav`, `main`, `aside`, `footer`), jerarquía `h1`→`h2`→`h3` sin saltos. Un `div` clicable es un defecto.
- **Nombres accesibles:** botones de solo icono con `aria-label`; imágenes con `alt` útil o `alt=""` si son decorativas; gráficos con alternativa textual o tabla.
- **ARIA solo cuando HTML no basta.** Para tabs, combobox, menús, diálogos usa primitivas probadas (Radix, Base UI, React Aria, Ark, Headless UI) o el elemento nativo (`<dialog>`, `[popover]`, `<details>`).
- **Anuncios dinámicos:** toasts, errores de formulario y resultados de búsqueda con `role="status"` / `aria-live="polite"`; errores bloqueantes con `role="alert"`.
- **Objetivos táctiles:** 44×44 px en pantallas táctiles (WCAG 2.2 exige 24×24 como mínimo; 44 es el objetivo de buena práctica). Si el elemento visual es menor, amplía el área con padding o un pseudo-elemento.
- **Preferencias del sistema:** `prefers-reduced-motion`, `prefers-color-scheme`, `prefers-contrast`, `forced-colors` (los bordes importantes no deben desaparecer en modo de alto contraste), y `prefers-reduced-transparency` cuando uses blur o cristal.
- **Zoom y texto:** la interfaz soporta zoom 200 % y texto ampliado sin pérdida de contenido; usa `rem` y evita alturas fijas en contenedores con texto.

## 2. Rendimiento

Objetivos (percentil 75, móvil de gama media): **LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1.**

- **CLS:** dimensiones o `aspect-ratio` en imágenes, vídeo, iframes y embeds; reserva espacio para banners y fuentes web; `font-display: swap`; nada se inserta por encima de contenido ya visible sin acción del usuario.
- **LCP:** el elemento principal (imagen o titular) se descubre pronto: sin lazy-load en él, `fetchpriority="high"` en la imagen hero, fuentes críticas precargadas, CSS crítico pequeño.
- **INP:** trabajo pesado fuera del hilo principal o troceado; listas largas virtualizadas; `content-visibility: auto` en secciones lejanas del viewport; evita re-renders globales por cada tecla.
- **JavaScript:** carga diferida de lo que no pinta el primer pantallazo (3D, editores, gráficos, mapas) con `import()` o `lazy`; no añadas una librería de 100 KB para un efecto de 10 líneas de CSS.
- **Animación:** solo `transform`, `opacity`, `clip-path` y `filter` ligero en rutas calientes; `will-change` solo mientras dura el movimiento.
- **Imágenes y vídeo:** AVIF/WebP, `srcset`/`sizes`, vídeo con `preload="metadata"` y póster.
- Mide, no supongas: Lighthouse o el panel de rendimiento del navegador sobre la compilación de producción.

## 3. Internacionalización y direccionalidad

- Si el proyecto tiene i18n: todo texto visible pasa por él, incluidos `aria-label`, `title`, placeholders y mensajes de error. Fechas, números y monedas con `Intl`.
- Deja espacio para textos 30–40 % más largos (alemán, finés) y no cortes palabras con anchos fijos.
- **Propiedades lógicas** (`margin-inline`, `padding-block`, `inset-inline-start`, `text-align: start`) para que RTL funcione sin reescribir. Voltea iconos direccionales (flechas, "atrás") en RTL; no los de reproducción ni los logos.
- `lang` en `<html>` y `dir` cuando proceda.
- Si el proyecto no tiene i18n y parece que lo necesitará, sugiérelo; no lo introduzcas por tu cuenta.

## 4. Formularios

- Una etiqueta visible por campo; el `placeholder` no sustituye a la etiqueta.
- Tipos y `autocomplete` correctos (`email`, `tel`, `one-time-code`, `current-password`), `inputmode` en móvil.
- Valida al salir del campo o al enviar, no en la primera pulsación. Mensaje junto al campo, enlazado con `aria-describedby`, y resumen con foco en el primer error al enviar.
- Conserva lo escrito ante un error del servidor. Botón de envío con estado de carga y sin doble envío.
- Contadores, temporizadores y totales con `tabular-nums`.
- Contraseñas: permitir pegar y mostrar/ocultar; no impongas reglas de composición absurdas.

## 5. SEO y metadatos (páginas públicas)

- `<title>` único y descriptivo, `meta description`, `canonical`, Open Graph y Twitter card con imagen, favicon y `theme-color`.
- Un solo `h1`; datos estructurados (JSON-LD) cuando haya producto, artículo, FAQ u organización.
- Enlaces rastreables (`<a href>`), `sitemap.xml` y `robots.txt` si el framework no los genera.
- Contenido principal renderizado en servidor o estático, no dependiente de JS para existir.

## 6. Seguridad en la capa de interfaz

- Nunca `dangerouslySetInnerHTML`/`innerHTML` con contenido no confiable; si es inevitable, sanitiza (DOMPurify o `Sanitizer API`).
- Enlaces externos con `rel="noopener noreferrer"` cuando abran pestaña nueva.
- No incluyas secretos en el cliente; variables públicas con el prefijo que el framework exige y solo para valores no sensibles.
