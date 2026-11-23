# Auditoría UI TraceAgent — Parte 2 (hallazgos 1–30, paleta completa y wireframes agénticos)

Complementa `UI-TRACEAGENT-AUDITORIA.md` (parte 1). Solo análisis: no se tocó código. Etiquetas: **V** = verificado hoy (código con `tgrep`, DOM vivo o cálculo), **I** = inferido, **S** = suposición.

## 0. Cómo se verificó y qué cambia respecto a la parte 1

- **Servidor.** No había ningún servidor TraceAgent activo (puertos 3080/3085/3095 libres). Solo estaban `openproviders.mjs` en :4005 y un Vite de `traceagent-ui-prototipo` en :5175; no son de este repo y **no los toqué**. Levanté `pnpm traceagent web` con Node 24.21 (`C:\Users\eddym\tools\node-v24.21.0-win-x64` primero en `PATH`; el Node 22.17 por defecto está bajo el mínimo del repo). Quedó en `http://127.0.0.1:3080/`. Tema forzado oscuro por la app (la emulación `prefers-color-scheme: light` no lo cambió); **no cambié ajustes del usuario**, así que el claro y el alto contraste están calculados desde `traceagent-tokens.css`, no vistos en pantalla (I).
- **Rama.** Esta copia está en `feat/workspace-change-history`, no en `feat/premium-ui` (parte 1). Todo lo citado abajo se releyó en esta rama; lo que no pude releer se marca "(parte 1, no re-verificado)".
- **Visto en vivo (V):** pantalla vacía 1440×900 (`Every step, traced`, compositor con `Full access`, modelo `DeepSeek-V4.1-Flash High`), sesión real con `ReadBlock`, tarjeta de archivo, `Keep/Undo`, barra de stats y menú `Overview`; móvil `?view=mobile` 375×812 (sin workspace: compositor deshabilitado con borde discontinuo).
- **No visto:** streaming en vivo (sin `DEEPSEEK_API_KEY` en esta sesión), aprobaciones, subagentes, `Trajectory`, claro/alto contraste, móvil real. Emulando 375 px **sin recargar**, el layout siguió siendo de escritorio (el sidebar tapaba el menú `Overview`); la presentación móvil solo se activa con recarga/`?view=mobile` (I: se decide al cargar).

### Correcciones a la parte 1 y al prompt (importan)

| Afirmación previa | Resultado hoy |
| --- | --- |
| "No existe pausar" | **Falso en parte.** Existe pausa **de Goal**: `ui-goal/src/client/index.ts:112` (`goals.pause`), `locales.ts:10,16`. No existe pausa **del agente/turno** (V: ningún `pause` en `ui-conversation/src`). |
| "`line-4` ≥3:1" (tabla de color parte 1) | **Falso.** Mezclando en sRGB (como CSS): `line-4` claro α=.19 → **1.50:1**, oscuro α=.20 → **~1.8:1**. Los bordes de controles fallan WCAG 1.4.11 (3:1). Ver §1.4. |
| `SEARCH_THROTTLE_MS = 3000` en `TrajectoryView` | **No aparece** en esta rama (V: `tgrep` sin resultados). Descartar ese hallazgo aquí. |
| "No hay notificaciones" (prompt: móvil con notificaciones) | Existen `Notification` del navegador para jobs y fin de turno: `ui-jobs/src/client/index.ts:40,111,130,154`. No hay push ni service worker (V: sin `serviceWorker`). |
| `flush:'raf'` "sin uso en producción" | **Confirmado**: opción en `client/store/src/index.ts:104-117`; cero usos fuera de tests (V). |
| Acento claro `0.58` = 3.90:1 | Es 3.90 contra **blanco**; contra `--ta-canvas` es **3.73**, contra `--ta-surface-2` **3.61** (V). |

## 1. Paleta completa (OKLCH) con ratios calculados

Fórmula: WCAG 2.x sobre sRGB lineal derivada de OKLab (script en scratchpad, reproducible). Valores "actual" = `traceagent-tokens.css` (claro `:18-76`, oscuro `:87-128`, HC `:153-181`); "propuesto" = mi propuesta. Texto normal ≥4.5, texto grande/UI ≥3.

### 1.1 Superficies y tintas (actual, medido)

| Token | Claro | Ratio vs canvas | Oscuro | Ratio vs canvas | HC claro | HC oscuro |
| --- | --- | --- | --- | --- | --- | --- |
| `--ta-ink` | `.2 .025 265` | 17.36 | `.96 .006 265` | 17.16 | `.1` → 19.73 | `1 0 0` → 19.27 |
| `--ta-ink-2` | `.4 .02 265` | 8.83 | `.8 .01 265` | 10.31 | 16.59 | 15.68 |
| `--ta-ink-3` | `.5 .016 265` | 5.75 | `.68 .012 265` | 6.69 | 13.07 | 12.59 |
| `--ta-ink-4` | `.62 .012 265` | **3.49** | `.56 .012 265` | **4.14** | 9.60 | 8.97 |
| `--ta-accent` | `.58 .125 200` | **3.73** | `.78 .12 200` | 10.08 | 6.95 | 14.01 |
| `--ta-ok` | `.62 .15 152` | **3.26** | `.75 .16 152` | 9.23 | — | — |
| `--ta-warn-label` | `.55 .13 68` | 4.78 | `.82 .15 82` | 10.90 | — | — |
| `--ta-err` | `.56 .2 25` | 4.94 | `.7 .19 25` | 6.62 | — | — |

Problemas reales: `ink-4` falla texto en ambos temas normales (3.49 y 4.14); `ok` claro (3.26) y `accent` claro (3.73) fallan como texto/enlace; el resto cumple. `--ta-canvas`↔`--ta-surface-1` se separa solo 1.04 (claro) / 1.06 (oscuro): la jerarquía depende de bordes, y los bordes son débiles (§1.4).

### 1.2 Paleta propuesta — "Grafito + señal"

Cromática reservada: **teal = acción/en vivo**, **ámbar = espera humana**, **rojo = fallo**, **verde = verificado**, **índigo = referencia navegable**. Sin morados ni degradados de marca en superficies.

| Rol | Claro | vs canvas / s1 | Oscuro | vs canvas / s1 | HC claro | vs canvas | HC oscuro | vs canvas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| canvas | `.985 .004 262` | — | `.165 .012 265` | — | `.985 .004 262` | — | `.12 .01 265` | — |
| surface-1 | `1 0 0` | 1.04 | `.20 .014 265` | 1.06 | `1 0 0` | 1.04 | `.165 .012 265` | 1.05 |
| ink | `.20 .025 265` | 17.36 / 18.12 | `.96 .006 265` | 17.16 / 16.12 | `.10 .02 265` | 19.73 | `1 0 0` | 20.30 |
| ink-2 | `.40 .02 265` | 8.83 / 9.22 | `.80 .01 265` | 10.31 / 9.69 | `.22` | 16.59 | `.93 .004` | 16.52 |
| ink-3 (texto mínimo) | `.48 .016 265` | 6.27 / 6.54 | `.71 .012 265` | 7.49 / 7.03 | `.30` | 13.07 | `.86 .006` | 13.26 |
| accent (acción, en vivo) | `.52 .125 200` | 4.72 / 4.93 | `.78 .12 200` | 10.08 / 9.47 | `.42 .14 205` | 6.95 | `.88 .12 200` | 14.75 |
| texto sobre accent | blanco | 4.93 | `.165 .012 265` | 10.08 | blanco | 7.26 | `.12 .01 265` | 14.75 |
| link / referencia | `.50 .17 272` | 6.02 / 6.29 | `.80 .11 275` | 10.09 / 9.48 | `.38 .15 272` | 10.03 | `.88 .10 275` | 13.61 |
| ok (verificado) | `.50 .14 152` | 5.33 / 5.57 | `.75 .16 152` | 9.23 / 8.67 | `.38 .12 152` | 8.91 | `.86 .16 152` | 14.05 |
| warn (espera/permiso) | `.52 .14 72` | 5.40 / 5.64 | `.82 .15 82` | 10.90 / 10.24 | `.40 .10 68` | 9.01 | `.90 .14 85` | 14.60 |
| err (fallo) | `.53 .20 25` | 5.61 / 5.86 | `.70 .19 25` | 6.62 / 6.22 | `.40 .17 25` | 9.40 | `.80 .17 25` | 9.09 |

`ink-4` deja de ser texto: solo `disabled` y decoración con texto adjunto. Daltonismo: ningún estado se codifica solo por color (cada uno lleva forma + etiqueta, ver §1.3). Distancia a DeepSeek: el azul `#4d6bfe`/`#3964fe` y `--dsw-static-deepseek-*` salen del producto; el teal ya está en `--ta-accent` (hue 200).

### 1.3 Tokens semánticos del dominio agéntico (propuestos)

| Estado | Token | Fuente de color | Forma obligatoria (no solo color) |
| --- | --- | --- | --- |
| `running` | `--ta-state-running` | accent | punto relleno + contador `1.2 s` |
| `waiting-approval` | `--ta-state-waiting` | warn | rombo hueco + "Espera tu decisión" |
| `blocked` | `--ta-state-blocked` | warn + borde `err` 1 px | cuadrado + motivo literal visible |
| `done` | `--ta-state-done` | ok | marca ✓ vectorial + evidencia ("12 tests") |
| `failed` | `--ta-state-failed` | err | aspa + primera línea del error |
| `reversible` | `--ta-state-reversible` | ink-2 + accent en acción | icono ↺ + "Deshacer" |

Riesgo: `low` = ink-3 (sin acento), `medium` = warn, `high` = err con confirmación en 2 pasos. Regla de confianza: el color de riesgo nunca puede ser menos intenso que el de la acción que lo causa.

### 1.4 Líneas y bordes (corrección)

Contraste del borde contra canvas por opacidad (mezcla sRGB, medido): claro α .19→1.50, .26→1.77, .50→3.41; oscuro α .20→~1.8, .26→2.27, .40→3.81. Propuesta: `--ta-line-1..3` siguen siendo divisores decorativos (sin requisito); se añade **`--ta-line-control`** para inputs, checkboxes, segmentados y foco en reposo: claro `oklch(0.2 0.03 265 / .48)` (≈3.2:1 por interpolación, I), oscuro `oklch(1 0 0 / .36)` (≈3.3:1, I). HC ya cumple (α .9 → 13.3:1; α .82 → 13.4:1).

## 2. Hallazgos por dimensión (1–30)

Formato: **ID · Severidad · Estado** — evidencia — impacto — recomendación. Ejemplo de código solo donde cambia la decisión; el resto sigue el patrón de los ejemplos 2.A–2.D.

### A. Identidad y percepción

- **H01 · Alta · V** — `BRAND_GUIDELINES.md:8` recomienda la abreviatura "DSH" (herencia) mientras el producto es TraceAgent y los prefijos son `--ta-*`, `--dsh-*` (`--dsh-content-font-size` sigue en `body`, V en DOM). Impacto: identidad doble; el logro "mejor que DeepSeek Harness" se pierde en el nombre. Recomendación: retirar "DSH" y fijar prefijo público único `--ta-*` con alias `--dsh-*` con fecha de retirada.
- **H02 · Media · V** — La pantalla vacía muestra `TraceGlyph` + "Every step, traced" + `PREVIEW` (captura 1440). `TraceGlyph.tsx:303-326` usa `#fff` duros y `FishLogo.tsx` coexiste en `ui-primitives/src`. Impacto: dos marcas. Recomendación: una marca vectorial (`currentColor`), sin raster; el hero muestra estado del workspace, no eslogan.
- **H03 · Media · V** — Voz mezclada EN/ES en una misma pantalla (sidebar "Show 16 more sessions", tarjeta en español, copy EN en controles; V en captura). Recomendación: glosario de parte 1 §9 + gate de locale por superficie.

### B. Fundamentos visuales

- **H04 · Media · V/I** — Layout: sidebar fijo ~280 px (captura) + centro; en sesión el menú `Overview` flota sobre el contenido a la derecha (captura 2) y tapa el borde. Medir en 27"/ultrawide queda pendiente (S). Recomendación: medida de lectura `74ch` y dock derecho que **reserva** columna, no flota.
- **H05 · Media · V** — Tipografía en DOM vivo de la sesión: tamaños `10px`×2, `11px`×6, `11.375px`×21, `12.25px`×31, `13px`×238, `14px`×62 (V). Fraccionarios (`11.375`, `12.25`) vienen de `--ta-text-*` × `--ta-density`: no es escala, es deriva. 7 declaraciones `font-size:8–10px` en CSS (V). Recomendación: escala discreta 11/12/13/14/15 y densidad que cambia **espaciado**, no tamaño de fuente.
- **H06 · Alta · V** — Color: `ink-4` 3.49/4.14, `ok` claro 3.26, `accent` claro 3.73, bordes de control 1.5–1.8 (§1). Cambios: `ink-4` fuera de texto; `accent` claro `.52 .125 200` (4.93 sobre blanco); `ok` claro `.50 .14 152` (5.57); `--ta-line-control`.
- **H07 · Media · V** — Superficies: radios en `*.module.css` (V): 8px×59, 6px×48, 12px×44, 10px×33, 999px×32, 16px×22, 4px×21, 14px×20, 20px×16, 1px×13, 18px×13, 28px×10 → **12+ valores**. `backdrop-filter`: `OverviewRail.module.css:36,68`, `ImageLightbox.module.css:17`, `DropOverlay.module.css:12` y 1 elemento activo en el DOM vivo (V). Recomendación: 5 radios (4/6/8/12/pill), blur solo en overlays portaleados.

### C. Componentes y estados

- **H08 · Media · V** — Primitivas en `ui-primitives/src` (Button, Menu, Modal, BottomSheet, Switch, Pill, Tag, Input, HoverCard, Tooltip, JsonTree…). No hay catálogo ni Storybook (V: sin `.storybook`; sin `playwright.config.*` en raíz). 11 controles visibles <24 px en la sesión viva (V: "Session actions" 16×16, copy 27×18, `Open archivo…` 143×19). Recomendación: matriz de estados por primitiva con tamaño mínimo 24 (28 deseado) y página de catálogo interna.
- **H09 · Media · V** — Componentes del harness: `Keep`/`Undo` blancos puros (captura) fuera de la familia de acento; barra de stats inferior (`4:16 · 7 turns 22 steps · 221 tok/s · No rewind · 473K tok · Cache hit 93%`) mezcla 6 métricas sin jerarquía y **sin coste USD**. Recomendación: 2 métricas por defecto (estado, coste), resto bajo demanda.

### D. Experiencia agéntica

- **H10 · Alta · V** — Streaming: `ChatNodeList` (`ChatView.tsx:210-214`) renderiza `order.map` sin virtualizar; está memoizado por nodo (`ChatNodeSeat key={nodeKey}`) lo que acota re-render, pero con 7 turnos/22 pasos el DOM ya tiene **2 717 nodos** y 59 MB de heap (V). `createSnapshotStore` soporta `flush:'raf'` (`store/src/index.ts:104-117`) pero ninguna ruta de producción lo usa (V). Recomendación: `content-visibility:auto` + `contain-intrinsic-size` en turnos cerrados (CSS, sin dependencias) y activar `raf` solo en el store de chunks `live-chunk`; medir antes con Profiler (S: no medí re-render por chunk).
- **H11 · Alta · V** — Razonamiento/progreso: `turn-process` salta a `Number.MAX_SAFE_INTEGER` mientras el turno no está cerrado (`chat-snapshot-builder.ts:379`); y `ActivityGroupHeader.tsx:18,68` oculta toda duración `<1000 ms` (`SHOW_TIME_FROM_MS = 1000`). Impacto: el bloque se teletransporta al cerrar y los pasos rápidos parecen no costar nada. Recomendación: ancla estable + tira viva sobre el compositor; mostrar `ms`.
- **H12 · Media · I** — Tool calls: agrupados con `ActivityGroupHeader`; `data-recency` baja `opacity` a `.18` (parte 1, no re-verificado; si es cierto, ratio <1.5:1). Recomendación: escalones de tinta ≥`ink-3`.
- **H13 · Media · V** — Diffs: `DiffBlock` en `ui-primitives`; la sesión muestra `ReadBlock` con `Copy` y `Keep/Undo` en dock, pero revisión por bloque/archivo con navegación no está visible (V en captura, I en resto). Recomendación: `DiffReview` con aceptar/rechazar por hunk y estado `reversible`.
- **H14 · Crítica · V** — Control agéntico: existe pausa de **Goal** (`ui-goal/src/client/index.ts:112`), pero la barra de composer solo ofrece `Full access`/modo/modelo; no hay pausa de turno, ni límites de tiempo/pasos/coste (V: ninguna cadena `budget`/`limit` en `ui-conversation`). `Full access` es el valor por defecto en pantalla (ámbar, captura 1): autonomía máxima sin dial intermedio. Recomendación: §3.1.
- **H15 · Alta · I** — Autonomía supervisable: no vi digest ni estado global; `ui-jobs` notifica fin de turno/jobs (`index.ts:130,154`) solo con permiso de `Notification` y pestaña abierta. Recomendación: §3.3 y §3.4.
- **H16 · Alta · V** — Costes: la barra inferior muestra tokens y `Cache hit 93%` pero ningún USD ni presupuesto. Recomendación: coste por turno/sesión en USD con tabla de precios por modelo configurable (`Config`, no `DEFAULT_*`).
- **H17 · Media · I** — Trayectoria: pestaña `Trajectory` junto a `Chat` (captura). Sin ver la vista, no puedo medir; contrato objetivo: pregunta "¿dónde falló?" respondida en ≤2 clics desde cualquier error.

### E. Entrada

- **H18 · Media · V** — Compositor: placeholder "Message or run a task, / commands, @ files or sessions"; chips `Full access`, `Agent`, dispositivo, modelo en una sola fila; en móvil sin workspace queda deshabilitado con borde discontinuo y sin CTA (captura 375).
- **H19 · Alta · V** — Teclado: el único atajo global localizado es `Ctrl/Cmd+K` (`ConversationRoot.tsx:161`; mapa en `CommandPalette.tsx:24`); no hay registro de atajos (V: sin `registerShortcut`/`hotkey`). Recomendación: registro declarativo en un slot, paleta como centro de acciones (§3.5).
- **H20 · Alta · V** — Navegación: una sola URL (`/`); título de pestaña cambia con la sesión ("Actualizar notas.txt… — TraceAgent") pero la URL no. Sin deep link a sesión/turno/archivo. Recomendación: `#/s/<id>/t/<n>` sin router pesado.
- **H21 · Media · V** — Onboarding: la pantalla vacía ya muestra chips de ejemplo (`Explore the project`, `Fix a failure`, `Add tests`, `Review my changes`) y selector de workspace; falta estado de API key visible y qué herramientas usará cada ejemplo (I).

### F. Movimiento y percepción

- **H22 · Media · V** — 72 `@keyframes` en `packages/client` (V), 79 menciones de `prefers-reduced-motion` (V). Tokens vivos: `--ta-dur-1 .1s`, `--ta-dur-2 .18s`. Plan en parte 1 §6; falta el inventario propiedad por propiedad (S: no clasifiqué los 72).
- **H23 · Baja · I** — Microinteracciones: tooltip de sesión flotante tapa la lista (captura 2). Recomendación: retardo + posición anclada.
- **H24 · Alta · V** — Rendimiento real: bundles `vendor` 724 KB, `index` 601 KB, `mermaid.core` 608 KB, `cynefin` 672 KB, `cytoscape` 433 KB; `apps/web/dist` 31 MB con sourcemaps (V). Carga inicial en vivo: solo 2 JS (`index` 241 KB, `vendor` 205 KB transferidos, V) → Mermaid/cynefin son perezosos (V, no están en carga inicial). DCL 204 ms en local (V).

### G. Sistema y calidad

- **H25 · Alta · V** — Tokens: `var(--dsw-*)` en **2 507** líneas, `var(--ds-*)` en 96, `var(--ta-*)` en 308 (V). El 78 % del CSS sigue en capa heredada. Hex duros: `ModeSelect.module.css:30,85` (`#e5484d`), `BackgroundChip.module.css:60`, `InputBar.module.css:481`, `HeroShell.module.css:78`, `base.css:41`, `boot-page.module.css:4`, `gradient-shadow-text.css:2`.
- **H26 · Media · V** — CSS: 206 módulos `.module.css` y 455 `.tsx` (V); `style={{}}` en **28** archivos de producción (V, no 30). Sin stylelint que lo impida (I).
- **H27 · Alta · V** — Accesibilidad: DOM vivo sin `<main>` ni `<h1>` (V); **1** región live en toda la página; 11 controles <24 px; `traceagent-brand.css:127` fija `:focus-visible` para un conjunto fijo de selectores (confirma el pisado del anillo de HC, parte 1). Streaming sin `aria-live` dosificado (I).
- **H28 · Alta · V/I** — Móvil/PWA: vista móvil requiere `?view=mobile` o recarga; sin workspace queda sin camino (captura); notificaciones solo `Notification` (`ui-jobs`), sin push. "Aprobar en 3 toques" no es verificable sin una aprobación viva (S).
- **H29 · Media · I** — Extensibilidad: los plugins de terceros usan `--dsw-*` (2 507 usos); sin lista de tokens públicos ni pruebas visuales. Recomendación: §4.
- **H30 · Media · V** — Pruebas visuales: existen snapshots de sesión (`pnpm run test:snapshot`) pero ninguna regresión visual de píxeles (V: sin config Playwright en raíz). Recomendación: Playwright solo para 6 pantallas ancla × 3 temas.

### Ejemplos ilustrativos (documento; no tocan el repo)

**2.A — Contraste y anillo (H06/H27)**
```css
@layer ta.tokens {
  body { --ta-accent: oklch(0.52 0.125 200); --ta-line-control: oklch(0.2 0.03 265 / .48); }
  body[data-ds-dark-theme] { --ta-accent: oklch(0.78 0.12 200); --ta-line-control: oklch(1 0 0 / .36); }
}
:focus-visible { outline: var(--ta-ring-width) solid var(--ta-focus); outline-offset: 2px; }
```
**2.B — Ancla estable y tiempo exacto (H11)**
```ts
// presentationPosition(): sin salto de anchor al cerrar
return { anchor: node.anchorSeq, rank: 0 }
const label = ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
```
**2.C — Turnos cerrados baratos (H10)**
```css
.turn[data-closed='true'] { content-visibility: auto; contain-intrinsic-size: auto 240px; }
```
**2.D — Estado con forma (H14/§1.3)**
```tsx
<StateMark kind="waiting" /> {/* rombo hueco + --ta-state-waiting */}
<span className={css.label}>Espera tu decisión · 2 de 3</span>
```

## 3. Experiencia agéntica: wireframes y estados

Principio: **supervisión por excepción**. Calma por defecto; la UI solo se ensancha para decidir, bloquear o revisar. Nada de esto está implementado (propuesta).

### 3.1 Dial de autonomía (reemplaza `Full access` como único control)

```
Compositor ─ chip:  [ ◐ Autonomía: Guiada ▾ ]            Coste 0,42 $ / 5 $   ⏱ 12 min / 60
                         │
          ┌──────────────┴───────────────────────────────────────────┐
          │  ○ Paso a paso    Pregunta antes de cada escritura/shell │
          │  ● Guiada         Pregunta solo riesgo medio y alto      │
          │  ○ Autónoma       Solo se detiene ante riesgo alto       │
          │  ─────────────────────────────────────────────────────── │
          │  Límites (se detiene y avisa al alcanzarlos)             │
          │   Tiempo  [ 60 min ]  Pasos [ 200 ]  Coste [ 5,00 $ ]    │
          │  Excepciones por herramienta                      [ + ]  │
          │   shell · rm / git push   → siempre preguntar            │
          │  Los checkpoints se crean automáticamente     [reversible]│
          └──────────────────────────────────────────────────────────┘
```
Estados: cambiar el dial aplica al **siguiente paso**, no al ya aprobado. Riesgo alto (borrado, red, fuera del workspace) **siempre** pasa por `ApprovalGate`, también en Autónoma. Honestidad: si `Full access` está activo, el chip se pinta ámbar y dice "Sin confirmaciones" (hoy ya se ve ámbar en captura 1).

### 3.2 Barra de control del turno (pausar, redirigir, parar)

```
● Trabajando · Editando src/auth.ts · 2:14          [ ⏸ Pausar ] [ ↳ Redirigir ] [ ■ Parar ]
  ━━━━━━━━━━━━░░░░░░░░  paso 7 de ~12 (estimado)       Coste 0,18 $
```
`Pausar` termina la herramienta en curso, guarda el estado y deja el borrador editable; `Reanudar` continúa sin perder contexto. `Redirigir` inyecta una instrucción que se registra como evento de sesión (regla "model-visible ⟺ logged" de `AGENTS.md`). Estados: `running → pausing → paused → running`. Con `prefers-reduced-motion` la barra no se anima, solo cambia el contador.

### 3.3 Bandeja de decisiones (acumula en vez de interrumpir)

```
┌ Decisiones pendientes (3) ────────────────────────────────── [ Decidir todas ] ┐
│ ◇ 1  ¿Migro `users.age` a integer?        Recomendado: Sí (reversible)         │
│       ( Sí )  ( No )  ( Preguntar luego )                    riesgo: medio     │
│ ◇ 2  Instalar `zod@3` (+ 1 dependencia)   Recomendado: Sí       riesgo: bajo   │
│ ◇ 3  Borrar `legacy/` (14 archivos)       Sin recomendación     riesgo: alto   │
│       [ Ver archivos ]  ( Borrar con checkpoint )  ( Mantener )                │
└─ El agente sigue con lo no bloqueado · 2 tareas esperan tu respuesta ──────────┘
```
Reglas: el agente solo bloquea la rama que depende de la decisión; las demás avanzan. Cada tarjeta muestra la acción exacta (ruta, comando, argumentos), recomendación y reversibilidad. Aprobar por lote solo se ofrece para riesgo bajo.

### 3.4 Digest "qué pasó mientras no mirabas" (al volver tras 30+ min)

```
┌ Mientras no estabas · 47 min ────────────────────────────────────────────┐
│ ✓ Hecho      Refactor de auth · 9 archivos · +212 −88                    │
│ ✓ Verificado  tests 142/142 · lint ok · build ok          [ ver salida ] │
│ ◇ Esperan    2 decisiones                            [ abrir bandeja ]   │
│ ✕ Falló      1 intento (npm install, reintentado ok)       [ ver traza ] │
│ ↺ Reversible  checkpoints: 6        Coste 1,94 $ de 5 $                  │
│ [ Revisar cambios ]  [ Continuar ]  [ Deshacer todo ]                    │
└──────────────────────────────────────────────────────────────────────────┘
```
Regla de la traza: el digest es el **nivel 0** (calma). Nivel 1 (un clic): lista de pasos con duración. Nivel 2: entradas/salidas completas. Nivel 3: `Trajectory`/exportación. Solo suben solos los niveles ante **anomalía** (fallo, límite alcanzado, edición fuera del workspace).

### 3.5 Móvil: aprobar en 3 toques

```
┌──────────────────────────┐
│ ◇ Espera tu decisión (1) │  ← toque 1: notificación/abrir
│ Ejecutar:                │
│  npm run migrate         │
│ en api/ · riesgo medio   │
│ Reversible ✓ checkpoint  │
│ [ Rechazar ] [ Permitir ]│  ← toque 2: Permitir (≥44 px)
│ ¿Siempre en esta sesión? │  ← toque 3 solo si quiere recordarlo
└──────────────────────────┘
```
Necesita Web Push + service worker (hoy no existen, V). Mientras tanto, solo con pestaña abierta (`ui-jobs`).

### 3.5b Paleta como centro de control (H19)

Acciones primero, búsqueda después: `Pausar turno`, `Cambiar autonomía a…`, `Abrir bandeja`, `Restaurar punto…`, `Bifurcar desde aquí`, `Ir a sesión…`, `Mostrar atajos`. Cada acción muestra su atajo y su riesgo.

### 3.6 Priorización de capacidades candidatas

| Capacidad | Valor | Riesgo | Complejidad | Dónde encaja |
| --- | --- | --- | --- | --- |
| Pausar/reanudar turno | Muy alto | Medio (herramientas a medias) | Media | Barra §3.2, `agent-loop` (requiere nota en `docs/architecture.md`) |
| Dial + límites (tiempo/pasos/USD) | Muy alto | Bajo | Media | Chip del compositor, `guard` |
| Bandeja de decisiones | Alto | Medio (modelo debe agrupar) | Alta | Encima del compositor |
| Digest | Alto | Bajo | Media | Cabecera de sesión al volver |
| Coste USD | Alto | Bajo | Baja | Barra de stats |
| Autoverificación visible | Alto | Bajo | Media | Cierre de turno (`done` con evidencia) |
| Push móvil | Alto | Medio | Alta | PWA + backend |
| Memoria visible/editable | Medio | Bajo | Baja (ya hay "agent memory") | Ajustes/overview |
| Mapa de subagentes | Medio | Bajo | Media | `SubagentHeaderLineage` |
| "Agentes leen tokens de diseño" | Medio | Bajo | Baja | Skill + tokens públicos |

Descarto por ahora "modo misión" completo: se resuelve con Goal + límites; crear un tercer concepto (Goal, Plan, Misión) agravaría la colisión de vocabulario ya detectada ("Plan" ×3, parte 1).

## 4. Sistema de diseño y contrato de plugins (resumen)

Nombre propuesto: **Ta Instrument**. Tres capas: `ref` (valores) → `sys` (semánticos, públicos para plugins) → `comp` (privados). Fuente DTCG `tokens/*.json` → Style Dictionary → `traceagent-tokens.css` (`@layer ta.tokens`); coste: una dependencia de build y un gate que compare salida con CSS vigente (I). Migración: `--dsw-*`→`--ta-*` por paquete usando un mapa JSON y un gate que impida **nuevos** `--dsw-*`; hoy 2 507 usos. Deprecación: alias activos 2 versiones menores con aviso en consola. Gobernanza: stylelint (`color-no-hex`, `declaration-property-value-disallowed-list` para `border-radius` fuera de tokens, regla propia contra `style={{` en colores), tipado de CSS Modules, y el gate `verify-client-ui-i18n` ya existente. Catálogo: una ruta interna `?catalog` generada desde las primitivas (sin Storybook), porque el sistema de slots Cordis no encaja con su runtime (S).

## 5. Roadmap por fases (cada una ejecutable por separado)

1. **Quick wins (<1 día):** acento claro `.52`, `ink-4` fuera de texto, `--ta-line-control`, `ok` claro, anillo HC (`traceagent-brand.css:127`), hex de `ModeSelect`/`InputBar`/`BackgroundChip`, `flex-wrap` de pie de turno, mostrar `ms`. *Aceptación:* script de contraste sin pares <objetivo; snapshot de UI actualizado.
2. **Medio (1–3 días):** ancla estable de `turn-process` (`chat-snapshot-builder.ts:379`), `content-visibility` en turnos cerrados, coste USD, registro de atajos + paleta de acciones, deep links.
3. **Estructural (semanas):** pausa de turno + límites (toca `agent-loop`), dial, bandeja de decisiones, digest, DTCG + migración `--dsw`, Web Push, regresión visual.

## 6. Verificación recomendada

axe sobre 6 pantallas × 3 temas; Lighthouse móvil; React Profiler con sesión de 5 000+ eventos (aún sin medir aquí); script de contraste de este documento como gate; Playwright con `reducedMotion: 'reduce'`; prueba en móvil real de `?view=mobile`.

## 7. Preguntas abiertas (con suposición por defecto)

1. ¿`Full access` seguirá siendo el valor por defecto? *Supongo que no: por defecto `Guiada`.*
2. ¿Coste USD con tabla de precios local editable? *Supongo que sí, por modelo en `Config`.*
3. ¿Web Push viable con el despliegue actual? *Supongo que solo con HTTPS/Electron; en local queda `Notification`.*
4. ¿Se acepta pausar entre herramientas (no dentro)? *Supongo que sí.*
5. ¿"Modo misión" como Goal ampliado? *Supongo que sí, sin concepto nuevo.*
6. ¿Retiro `--dsw-*` en una versión mayor? *Supongo 2 versiones menores de alias.*
7. ¿Prioridad real: Desktop/Web sobre móvil? *Supongo Desktop primero, móvil solo supervisar/aprobar.*
