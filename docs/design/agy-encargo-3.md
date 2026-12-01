# Encargo 3 para agy: resto de la Fase 3, efectos y trabajo transversal

Continúas en la rama `ta/agy-pendientes` (no cambies de rama). Las reglas de los encargos 1 y 2 siguen vigentes (`docs/design/agy-encargo.md` y `agy-encargo-2.md`): Node 24 en el PATH, `tgrep` en lugar de `grep`/`rg`, un commit por ítem sin líneas de atribución, sin push ni merge, sin tocar `agent-loop`, los SDK, los contratos de eventos ni la API pública de plugins, sin borrar la capa `--dsw-*` de `design-platform.css` ni de `traceagent-tokens.css`, sin comandos git destructivos, y sin editar `THIRD_PARTY_NOTICES.md`, `lib/` ni `dist/`.

Excepciones de este encargo:
- **Dependencias aprobadas por el dueño:** `axe-core` (ya instalado, commit `cc1a228`), `stylelint` y, si no existen ya en `node_modules`, `pixelmatch` y `pngjs`. Playwright ya está en el repositorio: úsalo si te sirve (comprueba antes con `ls node_modules/.pnpm | grep playwright`). Ninguna otra dependencia nueva. Style Dictionary NO está aprobada: para DTCG escribe un generador propio sin dependencias.
- **Servidor:** no uses ni detengas los puertos 3080, 4005 ni 5175. Cuando necesites la app, levanta tu propia instancia en otro puerto con `pnpm traceagent web --no-open --port 3190` (en segundo plano) y detén solo esa. Comparte el directorio de datos `~/.ta` con el servidor del dueño: no cambies ajustes persistentes (tema, contraste, idioma). Para probar tema oscuro o alto contraste cambia atributos del DOM (`data-ds-dark-theme`, `data-ta-contrast`) en la página, sin pasar por Ajustes. No guardes contenido de sesiones reales en capturas ni en archivos del repositorio.

## Visión que guía el trabajo (léela antes de empezar)
Lee `docs/design/IDENTIDAD-TRACEAGENT.md` secciones 0, 12 y 14. Resumen: TraceAgent es moderno, suave y elegante, con estética profunda y calidad premium. Los efectos y las animaciones SÍ se quieren (dan profundidad y rasgo propio) si son modernos, bien diseñados y nada exagerados, y cumplen los siete criterios de la sección 0.3. No quites un efecto solo porque exista: quita lo que sea gratuito, caro o incoherente, y rediséñalo con buen gusto cuando el efecto tenga sentido. Evita el morado y el neón gratuitos; el acento de marca es el teal (`--ta-accent`).

## Ítems (en este orden, un commit por ítem o por paquete cuando se indique)

### 1. Efectos: aplicar la auditoría, guiada
Parte de `docs/design/agy-informe.md`, sección del Encargo 2, ítem 5. Aplica así:
1. **Barridos de fila** (`dsh-command-row-sweep`, `dsh-reasoning-row-sweep`, `dsh-skill-row-sweep`, `dsh-tool-row-sweep`, `dsh-bash-row-sweep`): pasa de animar `left` a `transform: translateX(...)` con el mismo aspecto y duración. Añade `animation: none` bajo `prefers-reduced-motion` en `ToolRow` y `bash-sample`.
2. **`RemoteAccessAction`:** el borde degradado animado morado-azul (`@keyframes flow`, `#38bdf8, #818cf8, #c084fc`) se REDISEÑA, no se elimina: un destello suave derivado de `--ta-accent` (teal), por ejemplo un brillo que recorre el borde con `transform`/`opacity` o un degradado cónico estático con un highlight lento, elegante y discreto, con alternativa estática en reduced-motion. Quita `filter: blur(6px)` del `@keyframes enter` (solo `opacity` y `transform`) y cambia el `box-shadow` del `@keyframes pulse` por `opacity` o un pseudoelemento con `transform: scale()`.
3. **Reduced-motion local** en `boot-page.module.css`, `MenuView.module.css`, `StateDot.module.css`, `ToolRow.module.css` y `bash-sample.module.css`.
4. **Desenfoques:** añade `--ta-mask-blur: 2px` (alias de lo que hoy es `--dsw-mask-blur`) y sustituye los `blur()` literales de 2 px por el token. `DropOverlay` (10 px, pantalla completa), `dockkit .dockScrim` (6 px) y `BottomSheet .scrim` (4 px) pasan a `var(--ta-mask-blur)`. `AppFrame .mobileScrim` NO se quita: reduce su blur a `var(--ta-mask-blur)` y conserva el velo. `.mobileBar` en móvil usa una superficie opaca (`--ta-surface-2`) en lugar de `blur(14px)`.
5. Un commit por subpunto. Pruebas de los paquetes tocados. Si un spec de estilos (`ui-theme/tests/*-styles.client.spec.ts`) rechaza algo, ajusta tu CSS, no el spec.

### 2. Fase 3: capa de referencia y tipografía
1. **`--ta-ref-*`**: añade la capa de valores (paleta de teal, grafito, ámbar, rojo, verde y neutros; no dupliques lo que sea un valor suelto). Haz que los tokens semánticos existentes apunten a la capa de referencia SOLO donde el valor sea idéntico. Añade un spec que resuelva ambos y compruebe igualdad exacta de todos los `--ta-*` semánticos antes y después (usa el parser OKLCH del spec existente).
2. **Escala tipográfica:** añade `--ta-text-2xs|xs|sm|md|body|lg|xl` (11, 12, 13, 14, 15, 17, 22 px). Sustituye por el token los `font-size` literales que valgan exactamente un escalón (render idéntico). Investiga de dónde salen `11.375px` y `12.25px` (probablemente `--ta-density` multiplicando tamaños de fuente), documéntalo en el informe y NO cambies ese comportamiento sin decirlo.
3. **Tokens de componente:** solo para los componentes que ya existen y repiten valores (`Modal`, `Menu`, `Toast`, `Switch`, `Input`). No inventes componentes nuevos.

### 3. Fase 3: migración manual de los `--dsw-*` restantes
Quedan unos 1 004 usos (`docs/design/dsw-baseline.json`). Resuélvelos a mano por paquete, un commit por paquete, con los criterios siguientes:
- Alias definido y con mapeo único: ya migrado.
- Alias con valor de reserva (`var(--dsw-alias-X, #hex)`) donde el alias SÍ está definido: elimina la reserva y migra.
- Alias NO definido en ninguna hoja (por ejemplo `--dsw-alias-label-danger`, `--dsw-alias-surface-overlay`, `--dsw-alias-state-warning-primary`): sustitúyelo por el `--ta-*` semántico que corresponda (`--ta-err`, `--ta-surface-1`, `--ta-warn`) y anótalo en el informe como cambio visible.
- `color-mix` y valores compuestos: migra los `--dsw-*` internos al `--ta-*` equivalente manteniendo la fórmula.

Tras cada paquete corre sus pruebas y `tsc --noEmit`. Actualiza `docs/design/dsw-baseline.json` y el estado de la Fase 3 en `IDENTIDAD-TRACEAGENT.md` §14. No toques `design-platform.css` ni el bloque de compatibilidad de `traceagent-tokens.css`.

### 4. Documentación de tokens y DTCG (sin dependencias)
1. `docs/design/scripts/gen-tokens-doc.mjs` genera `docs/design/TOKENS.md` (máximo 250 líneas, un párrafo por línea) desde `traceagent-tokens.css`: tokens semánticos públicos agrupados por rol, valores en claro, oscuro y alto contraste, y los ratios de `contrast.mjs`. Con `--check` falla si el archivo está desactualizado; añade ese check a un spec o a `docs/design`'s gate.
2. `docs/design/scripts/export-dtcg.mjs` exporta los tokens a formato DTCG (`$value`, `$type`, alias) en `tokens/hilo.tokens.json`. El CSS sigue siendo la fuente de verdad por ahora; un spec comprueba que regenerar da el mismo JSON. Documenta en §12.5 de la identidad la decisión de pasar a JSON como fuente más adelante.
3. Skill del repositorio `.agents/skills/traceagent-ui-tokens/SKILL.md` (sigue el formato de las skills existentes en `.agents/skills`) que ordena leer `docs/design/TOKENS.md` antes de escribir CSS.

### 5. Catálogo de componentes (`?catalog`)
En `apps/web` añade una ruta interna activada por `?catalog` (carga perezosa, sin cambiar el arranque normal) que muestre cada primitiva de `@eddym06/traceagent-client-ui-primitives` con todos sus estados (default, hover, focus-visible, active, disabled, loading, error, empty, selected, según corresponda) y un selector de paleta (claro, oscuro, alto contraste claro y oscuro) que cambie los atributos del DOM sin persistir nada. Texto con el sistema de locale. Pruebas básicas.

### 6. Lint de CSS con ratchet
Añade `stylelint` (dependencia aprobada) con configuración mínima que impida en CÓDIGO NUEVO: colores hexadecimales fuera de los archivos de tokens y de arte (`code-file-icon-artwork.ts`, `TraceGlyph`), `border-radius` en px que no sea un token, y `outline` con ancho fijo. Como el código existente incumple, registra las violaciones actuales en un archivo base versionado (`docs/design/stylelint-baseline.json`) y haz que el comando `pnpm run lint:css` falle solo si aparecen violaciones nuevas. Documenta en `docs/AGENTS.md` o en el README de `ui-theme` cómo usarlo. No cambies reglas de `oxlint`.

### 7. Regresión visual
Usa el catálogo (`?catalog`) como pantalla determinista. Script `docs/design/scripts/visual-regression.mjs` que levanta tu propia instancia, captura 6 pantallas ancla del catálogo en 4 paletas y 2 anchos (1440 y 390) con Playwright, y compara con las líneas base de `docs/design/visual-baseline/` mediante `pixelmatch` con tolerancia. Modo `--update` para regenerar las líneas base. Genera las líneas base. Documenta cómo correrlo. No incluyas datos reales de sesiones.

### 8. Auditoría de accesibilidad con axe
Script `docs/design/scripts/axe-audit.mjs` (usa `axe-core` y Playwright o el navegador disponible) que abre tu instancia y el catálogo, inyecta `axe-core` y ejecuta el análisis en 1440 px y 390 px, en claro, oscuro y alto contraste claro y oscuro. Pantallas: hero vacío, Ajustes → General, paleta de comandos, y el catálogo. Guarda el informe en `docs/design/axe/antes.json` y un resumen en markdown. Luego arregla las violaciones críticas y serias que sean mecánicas y seguras (etiquetas accesibles, roles, atributos ARIA, `<main>` y encabezados, nombres de controles, contraste de tokens si hay un par que falle), con pruebas, y guarda `despues.json`. Las que no sean seguras de arreglar quedan listadas con su causa. Reporta violaciones antes y después por pantalla y paleta.

### 9. Pendientes transversales
- `pnpm exec vitest run packages/client/ui-primitives`: `icons.client.spec.tsx` espera 81 iconos y hay 82. Averigua con `git log -S` qué icono se añadió y si el spec debe actualizarse o el icono sobra; arregla lo correcto y explícalo.
- Los 12 errores de `oxlint` (`packages/session/workspace-checkpoint-store/src/store.ts`, `session-checkpoint-policy/src/{change-journal,external-snapshot,index}.ts`, `workspace-change-journal/src/journal.ts`, `ui-chat/.../undo-dialog.tsx`, `scripts/dev-web.ts`): corrige solo los que sean puramente de tipos o estilo sin cambiar comportamiento, con los tests del paquete en verde antes y después. Si un arreglo pudiera cambiar el comportamiento en tiempo de ejecución, no lo hagas y anótalo.
- `pnpm run test:snapshot`: documenta con precisión por qué falla en Windows (fixtures con herramienta `bash`) y qué haría falta; no refresques snapshots grabados.

### 10. Comprobación final e informe
Corre y reporta el resultado real: `pnpm run typecheck:contracts-ready`, `pnpm run lint` (cuántos errores quedan y si son los mismos de antes), `pnpm run lint:css`, `pnpm run verify:workspace`, `pnpm run verify-client-ui-i18n`, `pnpm run verify-translation-pairing`, `pnpm run verify-md-wrap`, `pnpm run verify-agent-note-format`, `vitest` de `packages/client` completo, `pnpm run build:lib:client` y `pnpm run build:web`. Escribe las notas de agente que correspondan a los cambios de este encargo. Añade la sección "Encargo 3" a `docs/design/agy-informe.md` (por ítem: commit, archivos, pruebas, evidencia, lo no verificado) y haz un último commit. Termina con un resumen corto.

## Fuera de este encargo
Fase 4 (el hilo visual y el modo conversación), Fase 5 (dial, límites y bandeja de decisiones) y Fase 6 (pausa del turno, preguntas no bloqueantes, push). Tampoco apliques el texto de reemplazo de "DSH" en `BRAND_GUIDELINES.md`.
