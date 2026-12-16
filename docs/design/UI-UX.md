# TraceAgent UI/UX: reglas de diseño para agentes

Usa este documento como contexto obligatorio cada vez que un agente o una IA audite, proponga o implemente cambios visuales, de ergonomía o de materiales en la interfaz web de TraceAgent (`packages/client/*`). Para animaciones, curvas, duraciones y microinteracciones, aplica también [UI-Motion-Design.md](./UI-Motion-Design.md); este documento solo resume esas reglas en la sección 4.

Cada hecho tiene un único documento propietario:

| Tema | Documento propietario |
|---|---|
| Valores de los tokens (`--ta-*`) y reglas de lint CSS | [TOKENS.md](./TOKENS.md) y [hilo.tokens.json](../../tokens/hilo.tokens.json) |
| Arquitectura de estilos (CSS Modules, `ui-theme`, capas) | [web-styling.md](../web-styling.md) |
| Movimiento, curvas y microinteracciones | [UI-Motion-Design.md](./UI-Motion-Design.md) |
| Dirección estética, materiales, geometría, legibilidad y ergonomía | Este documento |

---

## 1. Estándar objetivo

TraceAgent es una herramienta de desarrollo cuyo valor es poder ver y revertir cada paso del agente. La interfaz debe sentirse **precisa, rápida, legible y cuidada al píxel**: moderna y táctil, pero nunca decorativa a costa de la información. Ante la duda entre lucir y leer, gana leer.

Tres pruebas para cualquier cambio:

1. **¿Se lee mejor o igual?** Ningún efecto puede bajar el contraste del texto ni tapar contenido.
2. **¿Responde al instante?** El feedback de una acción aparece en ≤ 100 ms, y nada bloquea la siguiente acción mientras anima.
3. **¿Es coherente?** Usa los tokens y primitivas existentes; si necesita un valor nuevo, ese valor se convierte en token.

## 2. Color, contraste y tipografía

- **Paleta grafito.** Superficies y tinta son neutros grafito (`--ta-canvas`, `--ta-layer-*`, `--ta-surface-*`, `--ta-ink`…`--ta-ink-5`). El acento (`--ta-accent`) también es grafito. No introduzcas cian, turquesa, neones ni degradados de marca como acento. El color saturado solo comunica estado: `--ta-ok`, `--ta-warn`, `--ta-err` y los tokens de riesgo.
- **Señal plateada.** Foco de teclado, selección y actividad viva del agente usan `--ta-signal` (gris frío plateado: 5.5:1 en claro, 10:1 en oscuro) y `--ta-signal-soft` para rellenos. Nunca uses azul, índigo ni cian como señal; si algo necesita destacar más, sube el contraste de la tinta, no la saturación.
- **Enlaces en acero.** Enlaces y referencias a archivos usan `--ta-link`, un gris acero (6.7:1 en claro, 8.7:1 en oscuro), con subrayado punteado siempre visible que pasa a continuo al pasar el ratón o con el foco. Un enlace se distingue por matiz y subrayado, nunca por un color saturado. En alto contraste, el enlace usa el color del texto con un subrayado continuo de 2 px.
- **Contraste medido, no estimado.** El texto cumple ≥ 4.5:1 sobre su fondo real y los componentes de interfaz (bordes de control, iconos con significado), ≥ 3:1. Compruébalo con `node docs/design/scripts/contrast.mjs current`. Los cuatro escalones de texto miden sobre el fondo 16.5 · 9.9 · 7.1 · 5.2:1 en claro y 16.5 · 12.1 · 8.7 · 6.0:1 en oscuro, y `--ta-ink-4` mantiene 4.5:1 sobre todas las superficies; es el tono de texto más tenue permitido. `--ta-ink-5` es solo para decoración y separadores.
- **Nunca bajes la legibilidad con `opacity`.** Para dar jerarquía o hacer que algo pierda protagonismo, baja un escalón de tinta (`--ta-ink` → `--ta-ink-2` → `--ta-ink-3` → `--ta-ink-4`). `opacity` sobre texto multiplica la pérdida de contraste: un `--ta-ink-2` al 18 % queda por debajo de 1.5:1. La opacidad sirve para elementos que entran o salen, no para texto en reposo.
- **Tipografía: Geist y Geist Mono.** La interfaz usa Geist (`--dsw-font-family`) y el código, rutas, hashes y salidas de terminal usan Geist Mono (`--ds-font-family-code`), con Inter y JetBrains Mono como respaldo. Geist distingue `1`, `l` e `I`, lo que importa en una herramienta llena de rutas y código.
- **Escala tipográfica fija.** Usa `--ta-text-2xs` (11) · `xs` (12) · `sm` (13) · `md` (14) · `body` (15) · `lg` (17) · `xl` (22) y `--ta-text-display` para títulos fluidos. No escribas `font-size` en píxeles sueltos ni lo multipliques por la densidad.
- **Números tabulares.** Contadores, duraciones, timestamps, hashes, tokens y costes usan `font-feature-settings: var(--ta-font-numeric)` para que no bailen al actualizarse.

## 3. Materiales y geometría

### Cristal (liquid glass): dónde sí y dónde no

El cristal es el material de lo que **flota sobre el contenido**. No es un acabado general.

| Sí | No |
|---|---|
| Menús, popovers y tooltips enriquecidos | Tarjetas, filas y bloques que forman parte del flujo del chat |
| Paleta de comandos, modales y hojas inferiores | Paneles laterales fijos y barras que no se superponen a nada |
| Controles flotantes (botón de ir al final, isla de actualización, compositor flotante) | Fondos de bloques de código, diffs y terminales: ahí manda la legibilidad |

- Usa los tokens del tema, no valores propios: `background: var(--ta-glass-bg)`, `backdrop-filter: var(--ta-glass-blur)` (con su prefijo `-webkit-`), `box-shadow: var(--ta-lg-rim), var(--ta-lg-lift)`.
- Como máximo, dos capas de cristal apiladas a la vez (por ejemplo, un menú sobre un modal). La tercera se vuelve sólida.
- La legibilidad la dan el desenfoque, la saturación y el contraste del texto, no subir la opacidad hasta que el panel parezca sólido.
- `traceagent-brand.css` ya sustituye el cristal por superficie sólida con `prefers-reduced-transparency: reduce` y `prefers-contrast: more`. No anules ese fallback en el componente.

### Radios y formas

- Usa los radios del tema, sobre una cuadrícula de 4 px: `--ta-radius-sm` (4), `--ta-radius-md` (8), `--ta-radius-lg` (12), `--ta-radius-xl` (16) y `--ta-radius-pill`. `pnpm run lint:css` rechaza `border-radius` en píxeles literales.
- Un estilo global aplica `corner-shape: superellipse(1.5)` a todo (`ui-theme/src/styles/corner-shape.css`). Un círculo o una píldora real debe declarar en su propio selector `border-radius: var(--ta-radius-pill); corner-shape: round;`. Si además es un círculo de tamaño fijo, añade `box-sizing: border-box; padding: 0;`.
- La elevación usa `--ta-elevation-0/1/2`. En oscuro, la profundidad sale de una capa más clara (`--ta-layer-2/3`), un borde superior luminoso y un filo fino, no de una sombra más pesada. Las filas y tarjetas del flujo no se elevan.

### Capas de tokens

- Los componentes consumen tokens semánticos `--ta-*`. Los `--dsw-*` y `--ds-*` son la capa heredada: no los uses en código nuevo y, si tocas un archivo que los usa, migra los que tengan equivalente `--ta-*` (`node docs/design/scripts/migrate-dsw-tokens.mjs --package <paquete>` muestra cuáles).
- Sin colores literales: `pnpm run lint:css` rechaza los hex fuera de las hojas de tokens, y `oklch()`/`rgb()` sueltos en componentes deben convertirse en tokens.

## 4. Movimiento (resumen)

Las reglas completas están en [UI-Motion-Design.md](./UI-Motion-Design.md). Lo imprescindible:

- **Sin rebote por defecto.** Entradas, salidas, hovers, pulsaciones y cambios de estado usan curvas que desaceleran sin pasarse (`--ta-ease-out`, `--ta-ease-enter`, `--ta-ease-exit`, `--ta-ease-standard`). La única curva con rebote es `--ta-ease-pop`, y solo para confirmar una acción completada. El lint rechaza `cubic-bezier` con rebote escrito a mano.
- **Duraciones de los tokens** (`--ta-dur-*`, `--ta-motion-*`): 100–180 ms para feedback y 180–280 ms para entradas. Nada que bloquee la interacción pasa de 420 ms.
- **Cero saltos de layout.** Para alternar estados, superpón ambos en la misma celda y haz un crossfade; nunca `display: none` en hover.
- **Solo `transform` y `opacity`** en animaciones (más `stroke-dash*` en SVG pequeños).

## 5. Ergonomía y densidad

- **Densidad útil.** Elimina espacio vertical muerto en listas, árboles, historiales, tarjetas de herramientas y paneles. Los espacios usan `--ta-space-*` y `--ta-row-height`, que escalan con `--ta-density`. La densidad cambia el espaciado, nunca el tamaño de letra.
- **Objetivos táctiles.** Todo control mide al menos 24 × 24 px de área pulsable (28 px recomendado). Si el icono visible es más pequeño, amplía el área con padding o un pseudo-elemento, no el icono.
- **Foco visible siempre.** Usa `--ta-ring-width` y `--ta-focus`; `pnpm run lint:css` rechaza `outline` con ancho fijo. Las acciones que aparecen en hover también aparecen con `:focus-within`.
- **Acciones en contexto.** Copiar IDs o salidas, abrir un archivo, reintentar: junto a lo que el usuario mira, con confirmación visible (icono → check). Los iconos direccionales (pull/push, expandir/contraer) no pueden ser ambiguos.
- **Menos es más.** Antes de añadir un control, comprueba si sustituye a otro. Quita botones, etiquetas y métricas redundantes; la información secundaria va bajo demanda (hover, expandir), no siempre visible.
- **Texto localizado.** Todo texto visible, nombre accesible, tooltip y placeholder vive en los diccionarios de idioma y llega por `t`; `pnpm run verify-client-ui-i18n` rechaza cadenas sueltas. Las cadenas pueden ser hasta un 40 % más largas en español: no diseñes al límite del texto en inglés.

## 6. Cómo proponer, implementar y verificar

1. **Prioriza el impacto visible:** compositor, chat y tarjetas de herramientas, barras laterales, modales y controles flotantes, por ese orden.
2. **Lee el `.tsx` antes de tocar posicionamiento.** No apliques `position: absolute`, `grid-area` ni `inset: 0` deduciendo el árbol DOM solo por el CSS: confirma en el componente quién es el padre y quiénes los hermanos.
3. **Si hay varias direcciones visuales posibles,** describe primero 3–5 propuestas concretas, con archivos y selectores, o móntalas en el catálogo (`apps/web/?catalog`) para compararlas antes de elegir. Una preferencia legítima del usuario puede convertirse en opción de **Ajustes → Personalización**; una indecisión de diseño, no.
4. **Comprueba antes de entregar** (requiere Node ≥ 22.19: con versiones anteriores, `lint-css.mjs`, `export-dtcg.mjs`, `visual-regression.mjs`, `axe-audit.mjs` y `gen-tokens-doc.mjs` terminan sin error y sin hacer nada, porque dependen de `import.meta.main`):
   - `pnpm run lint:css`: sin infracciones nuevas respecto a `docs/design/stylelint-baseline.json`.
   - `node docs/design/scripts/contrast.mjs current` si tocaste colores o tintas.
   - `node docs/design/scripts/export-dtcg.mjs` si tocaste `traceagent-tokens.css` o `traceagent-brand.css`, para regenerar `tokens/hilo.tokens.json`.
   - `pnpm run test:gui` y, si cambia lo que se ve, `TA_SNAPSHOT=replay pnpm run test:web`.
   - `node docs/design/scripts/visual-regression.mjs` para comparar con las capturas de `docs/design/visual-baseline/`; actualízalas con `--update` solo si el cambio es intencionado.
   - Revisa a mano el estado normal, `:hover`, el foco por teclado, claro, oscuro y alto contraste, a 1440 px y a 390 px. Si tienes navegador, adjunta captura.

---

## Plantilla de invocación

```text
Lee y aplica docs/design/UI-UX.md y docs/design/UI-Motion-Design.md.
Audita [componente / vista / packages/client/...] y propón [N] mejoras concretas de estética, legibilidad, movimiento y ergonomía, citando archivos y selectores exactos. No edites código hasta que elija cuáles aplicar.
```
