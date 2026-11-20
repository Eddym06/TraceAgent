# Encargo para agy: pendientes de TraceAgent (fases 1 y 2)

Trabajas en el repositorio `C:\Users\eddym\Downloads\deepseek-harness\deepseek-harness`, en la rama `ta/agy-pendientes` (ya creada desde `ta/fase2-visible`). Eres un agente autónomo: trabaja hasta terminar todos los ítems, sin pedir confirmación, y deja un informe.

## Contexto que debes leer primero
1. `AGENTS.md` (reglas del repo) y `packages/AGENTS.md`.
2. `docs/design/IDENTIDAD-TRACEAGENT.md`: sección 0 (identidad vigente y criterios de efectos), y secciones 10 a 14.
3. `docs/design/fase1/README.md` y `docs/design/fase2/README.md` (qué se hizo y con qué evidencia).

## Reglas obligatorias
- Node 24 primero en el PATH: `export PATH="/c/Users/eddym/tools/node-v24.21.0-win-x64:$PATH"`. El Node por defecto (22.17) está por debajo del mínimo del repo.
- Búsqueda de texto: usa `tgrep "término"` (en `~/.cargo/bin/tgrep.exe`), nunca `grep` ni `rg`.
- Un commit por ítem, con mensaje claro en inglés. Sin líneas de atribución en los mensajes. Sin push, sin merge, sin cambiar de rama.
- No instales dependencias nuevas. No renombres paquetes. No elimines la capa de compatibilidad `--dsw-*` / `--ds-*`.
- No toques `packages/core/agent-loop`, los SDK (TypeScript y Python), los contratos de eventos de sesión ni la API pública de plugins. Si un ítem lo exigiera, detente en ese ítem y descríbelo en el informe.
- No edites a mano `THIRD_PARTY_NOTICES.md`, `lib/` ni `dist/`. No escribas chino. Los `*.zh.md` y `*.i18n.yaml` están congelados.
- Documentación: un párrafo por línea física (`pnpm run verify-md-wrap`), prosa concreta, sin metáforas.
- Git: nunca `git reset --hard`, `git checkout -- .`, `git clean`, `git stash` sin `pop`, ni `git push`. Mira `git status` antes de cada commit y añade solo los archivos del ítem.
- No detengas ni reinicies procesos en los puertos 3080, 4005 ni 5175 (son del usuario). No toques archivos sin seguimiento que no sean tuyos (`UI-TRACEAGENT-AUDITORIA*.md`, `PROMPT-auditoria-ui-traceagent.md`).
- Comprueba cada afirmación sobre el estado actual en el código antes de actuar. Distingue lo verificado de lo inferido en el informe.
- Para cualquier cambio visual aplica los siete criterios de efectos de la sección 0.3 de la identidad: propósito, buen diseño, suavidad, rendimiento (solo `transform` y `opacity` animados), contraste AA, `prefers-reduced-motion` y uso de tokens.
- Si un ítem falla o excede el alcance de forma que no puedas arreglarlo localmente, no lo fuerces: déjalo, anótalo en el informe y sigue con el siguiente.

## Ítems (en este orden)

### 1. Notas de agente
`AGENTS.md` exige una Agent Note por cada cambio no trivial. Lee `.agents/notes/README.md` y escribe las notas necesarias (una por tema, en la carpeta que corresponda) para: (a) los cambios de la Fase 1 (tokens de contraste, `--ta-line-control`, anillo de foco unificado, hex a tokens, rail plegado, drawer `inert`, glifo solo en el turno vivo); (b) la Fase 2 (etiqueta de verificación, estimación de coste USD con `modelPricing`, tabla de atajos y paleta, deep link de sesión, digest entre sesiones, control del turno estable con franja viva). Valida con `pnpm run verify-agent-note-format`.

### 2. Fila de Ajustes para `modelPricing`
Hoy el campo `modelPricing` del namespace `ui-chat` (`packages/client/ui-chat/src/chat-settings.ts`) solo se edita en el documento de ajustes. Añade una fila en Ajustes → General que permita ver y editar la tabla de precios (modelo `provider/model`, USD por millón de tokens de entrada y salida, y opcionalmente caché de lectura y escritura), con validación, textos en inglés y español (`locale.ts`), pruebas y el estilo del sistema. Sigue el patrón de `TranscriptViewRow`. Respeta `verify-client-ui-i18n`.

### 3. Deep link de turno
Extiende `packages/client/ui-conversation/src/client/skeleton/session-deep-link.ts` para que `#/s/<id>/t/<n>` abra la sesión y desplace la vista al turno `n` usando el cargador de saltos existente de `ChatView` (`loadThrough`, el mismo mecanismo que `TurnNavigator`). Escribe el hash del turno visible solo cuando el usuario navega a un turno (no en cada scroll). Pruebas para el parseo y para el salto. Si el salto exige cambiar contratos públicos, hazlo en el límite de `ui-chat` sin tocar el contrato de plugins; si no es posible, documenta el bloqueo.

### 4. Digest por sesión
Hoy hay un digest entre sesiones (`away-digest.ts`). Añade el digest de la sesión abierta al volver tras 5 minutos: qué turnos terminaron desde que el usuario se fue, archivos cambiados (suma de `linesAdded`/`linesRemoved`), estado de verificación (`summarizeVerification`), fallos, y coste estimado si hay tabla `modelPricing`. Proyección pura sobre datos que el cliente ya tiene, con pruebas; presentación en la misma tarjeta o una hermana, elegante y calmada (criterios de la sección 0.3). Sin eventos nuevos.

### 5. Fundamentos aditivos del sistema Hilo (solo añadir, no migrar)
En `packages/client/ui-theme/src/styles/traceagent-tokens.css` añade, sin cambiar ningún valor existente: (a) tokens semánticos de estado del dominio agéntico `--ta-state-running|waiting|blocked|done|failed|reversible` y de riesgo `--ta-risk-low|medium|high`, con valores para claro, oscuro y alto contraste (ver la sección 3 y 12 de la identidad; ámbar y carmín como relleno y como texto por separado); (b) tokens de movimiento unificados (`--ta-motion-*` duraciones y `--ta-ease-*` curvas) sin tocar los `--ta-dur-*` existentes; (c) escala de radios `--ta-radius-*` y de elevación `--ta-elevation-*`. Cada par de texto debe cumplir 4.5:1 y cada borde o punto 3:1: extiende `docs/design/scripts/contrast.mjs` y el spec `packages/client/ui-theme/tests/traceagent-tokens.client.spec.ts` para comprobarlos. Crea `docs/design/scripts/migrate-dsw-tokens.mjs` como codemod en modo simulación (solo informa cuántos `var(--dsw-*)` tiene un mapeo único a `--ta-*`, leyendo el bloque `--dsw-alias-*` de `traceagent-tokens.css`; no escribe archivos). No migres usos.

### 6. Comprobación final y informe
Ejecuta y reporta el resultado real de cada comando (si falla, di si ya fallaba antes de tus cambios): `pnpm run typecheck:contracts-ready`, `pnpm run verify:workspace`, `pnpm run verify-client-ui-i18n`, `pnpm run verify-translation-pairing`, `pnpm run verify-md-wrap`, `pnpm run verify-agent-note-format`, los `vitest` de cada paquete que toques (`pnpm exec vitest run packages/client/<paquete>`), y `pnpm run build:lib:client` y `pnpm run build:web` si cambiaste UI. Intenta `pnpm run test:snapshot` y reporta (no refresques snapshots grabados sin clave de API).

Escribe `docs/design/agy-informe.md` con, por ítem: commit, archivos, pruebas añadidas, evidencia (mediciones o salida de comandos), y lo que no pudiste verificar o decidiste no hacer, con la razón. Haz un último commit con el informe. Termina con un resumen corto de lo hecho y lo pendiente.
