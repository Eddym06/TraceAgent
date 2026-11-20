# Encargo 2 para agy: lo que falta tras las fases 1 y 2

Continúas en la rama `ta/agy-pendientes` (no cambies de rama). Las reglas del primer encargo (`docs/design/agy-encargo.md`) siguen vigentes sin excepción: Node 24 en el PATH, `tgrep` en lugar de `grep`/`rg`, un commit por ítem sin líneas de atribución, sin push ni merge, sin dependencias nuevas, sin tocar `agent-loop`, los SDK, los contratos de eventos ni la API pública de plugins, sin borrar la capa `--dsw-*`, sin comandos git destructivos, sin tocar los puertos 3080, 4005 ni 5175, y sin editar `THIRD_PARTY_NOTICES.md`, `lib/` ni `dist/`. Lee también `docs/design/agy-informe.md` (lo que hiciste) y `docs/design/IDENTIDAD-TRACEAGENT.md` secciones 0, 12 y 14.

Estás en una terminal interactiva con el usuario mirando. Si una acción te pide permiso, espera la respuesta; no intentes evitar los permisos.

## Ítems (en este orden)

### 1. Fallos de compuertas que ya existían y son mecánicos
Arregla solo lo que sea seguro y local; lo demás déjalo anotado en el informe.
- `pnpm run verify-md-wrap`: los cuatro README de `packages/session/session-checkpoint-policy` y `packages/session/workspace-change-journal` (inglés y español) tienen párrafos partidos en varias líneas físicas; une cada párrafo en una sola línea sin cambiar su texto.
- `pnpm run verify-agent-note-format`: la nota `.agents/notes/implemented/testing/2026-10-27-snapshot-scenario-run-ceiling.md` tiene finales de línea CRLF; normalízala a LF.
- `packages/client/ui-theme/tests/elevation-styles.client.spec.ts`: dos reglas móviles usan `width: 1px` (`ActivityGroupHeader.module.css` y `ChatView.module.css`, selector `html[data-presentation='mobile']`). Averigua con `git log -S` si el `1px` fue deliberado. Si no lo fue, usa `0.5px`; si lo fue, no cambies el CSS y documenta la excepción en el informe sin tocar el spec.
- No toques los errores de `oxlint` de otros paquetes (`packages/session/*`, `undo-dialog.tsx`, `scripts/dev-web.ts`): solo anótalos.

### 2. Una sola tarjeta de digest a la vez
Hoy pueden aparecer a la vez la tarjeta entre sesiones (`ui-conversation`, `AwayDigestCard`) y la de la sesión abierta (`ui-chat`, `SessionDigestCard`). Haz que, si la sesión abierta tiene digest, la tarjeta entre sesiones no se muestre encima ni repita información: muéstrala solo para otras sesiones, o intégrala como una línea secundaria dentro de la tarjeta de la sesión. No añadas dependencias entre paquetes que no existan; usa un servicio de contexto o una prop inyectada. Pruebas.

### 3. Fase 3 mecánica: migrar `--dsw-*` a `--ta-*`
La capa de compatibilidad ya redefine cada `--dsw-alias-*` desde un `--ta-*`, así que sustituir `var(--dsw-alias-X)` por el `--ta-Y` equivalente no cambia ningún píxel.
1. Convierte `docs/design/scripts/migrate-dsw-tokens.mjs` en un codemod con `--write` (sigue siendo solo Node, sin dependencias, y por defecto en simulación). Solo migra los alias que se resuelven de forma directa a un único `var(--ta-*)` en `traceagent-tokens.css`; no migres los que tengan fallback hexadecimal, `color-mix` o valores compuestos: lístalos.
2. Migra por paquete de `packages/client`, un commit por paquete, empezando por los que tienen menos usos. Tras cada paquete corre `pnpm exec vitest run packages/client/<paquete>` y `tsc --noEmit -p packages/client/<paquete>/tsconfig.json`. Si un test falla por esto, revierte solo ese paquete.
3. Añade el gate de trinquete: un spec (o script en `scripts/`) que cuente `var(--dsw-` en `packages/client` y falle si el número sube respecto a un valor registrado en un archivo versionado (`docs/design/dsw-baseline.json`). Actualiza el valor al terminar. Documenta en `docs/design/IDENTIDAD-TRACEAGENT.md` §14 el estado de la Fase 3 (recuento antes y después).
4. No renombres ni elimines `--dsw-*` de `design-platform.css` ni de `traceagent-tokens.css`.

### 4. Radios exactos a la escala
Sustituye por `var(--ta-radius-sm|md|lg|pill)` únicamente los `border-radius` que valgan exactamente `6px`, `10px`, `14px` y `999px` (render idéntico), en módulos CSS de `packages/client`. No toques ningún otro valor ni añadas escalones. Un commit. Mantén el `corner-shape: round` que acompañe a los redondeos completos.

### 5. Auditoría de efectos (solo informe, sin cambios de código)
Aplica los siete criterios de la sección 0.3 de la identidad. Mide y lista en el informe: cada `backdrop-filter` (archivo, selector, tamaño de la superficie), cada `@keyframes` con la propiedad que anima y si es `transform`/`opacity` o una propiedad costosa (`box-shadow`, `filter`, `background-position`, `height`, `width`), y qué animaciones infinitas existen y si respetan `prefers-reduced-motion`. Propón, sin aplicar, qué conservar, qué ajustar y qué quitar, con la razón.

### 6. Comprobación final e informe
Corre y reporta el resultado real: `pnpm run typecheck:contracts-ready`, `pnpm run verify:workspace`, `pnpm run verify-client-ui-i18n`, `pnpm run verify-translation-pairing`, `pnpm run verify-md-wrap`, `pnpm run verify-agent-note-format`, `vitest` de cada paquete que toques, `pnpm run build:lib:client` y `pnpm run build:web`. Si fallan los mismos de antes por motivos ajenos, dilo. Añade una sección "Encargo 2" a `docs/design/agy-informe.md` (por ítem: commit, archivos, pruebas, evidencia, lo no verificado) y haz un último commit. Termina con un resumen corto.

## Fuera de este encargo (no lo hagas)
La fase 4 (el hilo visual y el modo conversación), la fase 5 (dial de autonomía, límites y bandeja de decisiones) y la fase 6 (pausa del turno, preguntas no bloqueantes, push). Requieren diseño y decisión del usuario.
