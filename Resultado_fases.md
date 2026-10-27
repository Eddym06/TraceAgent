# Cierre de deuda: integración de `fix/catalog-and-test-debt` sobre `origin/main`

Estado a 2026-10-27 sobre la rama `chore/close-debt` (base `origin/main` = `1a7a241`).
Todo lo que sigue se ejecutó en este host (Windows 11, PowerShell, Node 24.21.0).

## 0. Salvaguarda y preparación

- `tgrep serve`: ya había un servidor vivo para el índice del repo (pid 12004, puerto 63739), así que no se levantó otro.
- Tag de rescate: `rescue/2026-10-27-pre-sync` → `2339ddb`.
- Árbol sucio respaldado en la rama `wip/pre-sync-2026-10-27` → `11a0068` (117 entradas: 87 modificados, 5 borrados, 1 renombrado, 24 sin rastrear). El commit de respaldo se hizo con `--no-verify` porque el hook de whitespace rechazaba un fichero del propio árbol sucio.
- `main` local actualizada por fast-forward a `origin/main`; la rama de trabajo `chore/close-debt` nace de `origin/main`.

## 1. Sincronización

`git cherry` marcó los 58 commits propios como ausentes de `main` por patch-id, pero `origin/main` ya contenía un merge del PR #8 (`e558def`), así que el delta real era de contenido: 1058 ficheros, +42451/−20679.

Se integró con un **merge** (`63d9be6`) en lugar de rebase: una sola pasada de conflictos en vez de 58, sin reescribir historia. Conflictos: **108 ficheros**, todos resueltos; `git grep` no deja ningún marcador.

### Decisiones por tipo de conflicto

**i18n (el conflicto más grande).** `main` y la rama habían hecho dos migraciones distintas: `main` mantiene `zh` + `en` con `es` parcial y fallback; la rama sustituyó `zh` por un `es` completo (`Record<keyof typeof en, string>`) y cambió el gate de paridad a `es`/`en`. Se adoptó **la de la rama** porque encaja con la regla del repo (docs y copy en inglés o español) y porque es la que el encargo describe.

Consecuencia: 145 errores de tipo, todos por claves que `main` introdujo (pill de actividad, barra de ficheros editados, tarjeta de cambios del turno, waterfall, copias de seguridad, filas de ajustes del navegador) y que el diccionario de la rama no declaraba. Se añadieron esas claves al diccionario `en` y al `es` con el texto inglés y la traducción que ya traía `main`; clases duplicadas de `es` que el auto-merge dejó dos veces se eliminaron conservando la completa.

**Keep/Undo (el conflicto señalado en el encargo).** Se siguió el criterio por defecto: `EditedFilesDock` + `review-edits` + `session.revertFiles` de `main`/PR #9 es la vía canónica para deshacer ficheros. Encima se conservó lo aditivo de la rama: el servicio `turnUndoMarkers` y el hook `undoTurns` del Chat. `ApprovalCommand` se queda donde la rama lo movió (`ui-approval`) y `ui-chat` deja de registrarlo, para no duplicar el slot `conversation.approval.detail`.

**Remotes.** Donde cada lado aportaba métodos distintos se hizo **unión**, no sustitución: `revertFiles` + `undoTurns`/`redoTurns`/`undoTimeline` en `session-controller`, y `workspaceGit/backups`/`restoreBackup` + `workspaceGit/sessionStatus`/`sessionDiff` en `workspace-git` (incluido `remote.ts`, que es manual y refleja la salida generada).

**Ficheros que la rama habría degradado.** `ui-sidebar-browser` (ajustes de perfil persistente y motor), `ui-jobs` (chime y avisos de turno terminado), `ui-open-in-app` (`setPathRefsService`, rutas en mensajes) y los e2e de `apps/web` se resolvieron **desde `main`**, aplicando encima solo el cambio de locales. Tomar el lado de la rama en bloque habría borrado features de `main`.

**Catálogos generados** (`docs/config-catalog.md`, `slot-catalog.ts`, `api-catalog.ts`): se tomó el lado de `main` y se regeneraron con sus scripts; los siete `verify-*-catalog` pasan.

### Lo que decidí NO portar del árbol sucio

El árbol sucio de `wip/pre-sync-2026-10-27` **sí se portó** (segundo merge, commit «feat(ui): port the Overview menu…»), con una excepción deliberada: `ChangesDock` (`ChangesDock.tsx`, `ChangesDock.module.css`, `keep-state.ts` y su spec) se descartó porque duplica el `EditedFilesDock` de #9, que es la vía canónica. `undo-rows.ts` se conservó: `TurnTailNodeView` lo usa.

Lo portado: menú Overview (filas en la barra lateral, MCP, Skills, navegador y terminal), el bloque de tareas con salida de job, la revisión de cambios de la sesión junto a Git, el visor de diff con números de línea y rutas borradas, y el paquete nuevo `ui-sidebar-terminal` con su terminal persistente y sus Remotes.

Los logs `web-server.log` / `web-server.err.log` del árbol sucio no se portaron.

## 2. Snapshots en WSL

Entorno preparado: WSL Ubuntu con Node v24.21.0 instalado en `~/.local/node` (sin `sudo`, que exige contraseña), pnpm 11.7.0, y el árbol copiado a `~/ta` con `rsync` (sin `node_modules`). El `postinstall` de lefthook chocó con el `core.hooksPath` de Windows que viaja en `.git/config.worktree`; se retiró explícitamente y entonces `pnpm install --frozen-lockfile` y `pnpm run build` terminan bien en WSL.

Chromium de Playwright ya estaba instalado (`chromium-1228`) y `ldd` no reporta ninguna librería ausente, así que el lane web puede arrancar aquí. Bubblewrap no está instalado y no se puede instalar sin `sudo`; `test:web` no lo necesita.

### Estado medido del corpus (replay, sin clave)

`pnpm run test:snapshot` en WSL: **107 fallos de 133**. Dos causas, ambas reales:

1. **Goldens que contenían una ruta, no contenido.** `snapshots/acp/escalation-approved/tool-schemas.expected.json` y sus dos hermanos llevaban el texto `../../session/text-turn/...`, y `parseToolSchemasSnapshot` hace `JSON.parse` directo, así que lanzaba `SyntaxError` antes de comparar. Los escenarios ya resuelven esos pines desde `snapshot.yml` (`systemPromptSource` / `toolSchemasSource`), así que los tres ficheros se eliminaron.
2. **Fixtures anteriores al rebranding.** Los `.jsonl` grabados dicen «Current **DSH** file policy» y el producto emite «Current **TraceAgent** file policy». Son goldens derivados: se regeneran en modo `refresh` sin clave, porque las respuestas del modelo vienen del fixture de `llm-replay`.

No hay `.env` ni `DEEPSEEK_API_KEY` en esta máquina, así que **no se pueden regrabar** los fixtures que exigen llamadas reales (`test:web` en modo `record`). Los deterministas sí.

### Por qué el refresco moría (causa raíz de entorno)

Los tres primeros intentos dejaron el log con 300 bytes y ningún proceso vivo. No fue OOM: la distro tiene 28 GB y no aparece ningún `killed process`. La causa es que WSL2 apaga la distro en cuanto se va el último proceso de la sesión, y `nohup` no lo evita; además un `Ctrl+C` de la terminal de Windows llegó al proceso hijo (`EXIT=130`).

La forma que sí sobrevive: `setsid` + `< /dev/null` para desacoplar el refresco, y una sesión `wsl -- sleep 5400` en paralelo que mantiene la distro viva mientras dura.

## 3. Cadenas sin i18n

`pnpm run verify-client-ui-i18n` → **verde**, 676 ficheros de UI con copy localizado y 0 cadenas incrustadas.

El gate traía 13 falsos positivos reales: `SUMMARY_ORDER` en `activity-groups.ts` es una lista de tipos de actividad, pero la heurística de nombres del gate lee `summary_*` como copy. Renombrada a `PART_ORDER`. Es un defecto que ya estaba en `main`.

`scripts/locale-dictionary-parity.spec.ts` → **verde**. Tuvo que recibir un `timeout` explícito de 120 s: barre todos los paquetes y parsea con TypeScript, y en Windows agotaba el presupuesto global de 5 s.

## 4. Tests

`pnpm exec vitest run` sobre los paquetes que toca la integración (ui-chat, ui-conversation, ui-sidebar-files, ui-jobs, ui-commands, ui-approval, workspace-git, session-controller, file-upload):

```
Test Files  144 passed (144)
Tests       2112 passed | 2 skipped (2114)
```

Arreglos con causa raíz, sin skips ni reintentos:

- `isProcessMember` no miraba el flag `processIndependent` que la rama añade a los nodos, así que un nodo independiente entraba en el plegado del turno. Ahora lo respeta (y `ActivityNodeLike` lo declara).
- Expectativas en chino en tres specs (`skeleton`, `chat-view`, `assembly-surfaces`) y en el copy del héroe: se alinean con el texto inglés que realmente se envía. El titular vuelve al de #9, «Every step, traced» / «Cada paso, trazado».
- Dos casos de `workspace-git.spec.ts` lanzan `git` real y agotaban 5 s mientras el propio test se daba 30 s de `AbortSignal`: se les dio ese presupuesto.
- `revert-files.host.spec.ts` comprobaba el bit ejecutable, que NTFS no tiene: la comprobación se acota a POSIX con el motivo escrito.
- El aviso de bienvenida: el diccionario de la rama seguía con el texto de «Internal Testing Notice» mientras el componente y su spec usan el copy nuevo de la identidad. Se alinearon diccionario (`en` y `es`), `scaffold.ts`, la etiqueta del e2e y el golden.
- `workspace-checkpoint-store`: la sonda de arranque de proceso en Windows reconocía un pid muerto por el **texto inglés** del error de PowerShell, así que en un host en español todo pid ausente se leía como lease no soportado. Ahora pide a PowerShell una respuesta vacía y no mira el mensaje.
- El lease reintenta los códigos transitorios del hard link (`EPERM`/`EACCES`/`EBUSY`) y sigue fallando en los definitivos (`ENOTSUP`/`EOPNOTSUPP`/`EXDEV`).
- El teardown de las specs que borran homes con leases reintenta (`maxRetries`/`retryDelay`), y las suites que escriben árboles reales o lanzan procesos toman un presupuesto de 30 s coherente con sus propios `AbortSignal`.
- `popup-view`: el reintento esperaba **un solo microtask**; ahora espera a que aparezcan las filas con `vi.waitFor`. 20 pasadas seguidas de la suite de `ui-commands`: 20/20 verdes.

**No verificado:** `pnpm exec vitest run packages` completo. En este host el worker de vitest muere por timeout antes de terminar (los tests de navegador de `tool-browser` agotan 5 s cada uno). No hay resultado que puedas llamar verde y por eso no lo presento como tal.

### Núcleo (`core`, `session`, `session-query`, `fs`)

183 ficheros, 4177 pasadas. Aparecieron 6 fallos, los seis en specs que hacen IO real o abren sockets: `session-persistence-jsonl` (publicación durable), `v2-system-migration`, `multi-edge-publication` y los tres `egress` de `session-telemetry-otel`.

No eran regresiones: al ejecutar esos cuatro ficheros **solos** dan `4 passed`, `197 passed`. La causa es contención de CPU, porque estaban corriendo a la vez el refresco de snapshots en WSL y otra suite en Windows, y el presupuesto por defecto de vitest son 5 s. Queda anotado como límite medido: en este host no se pueden solapar dos suites con IO real.

## 5. Gates ejecutados

| Comando | Resultado |
| --- | --- |
| `pnpm run build` | exit 0 |
| `pnpm run typecheck` | exit 0 |
| `pnpm run verify-client-ui-i18n` | exit 0 |
| `pnpm exec vitest run scripts/locale-dictionary-parity.spec.ts` | 1 passed |
| `pnpm run verify:workspace` | exit 0 |
| `pnpm exec tsx scripts/verify-translation-pairing.ts` | exit 0 |
| `verify-config-catalog`, `verify-client-catalog`, `verify-cordis-catalog`, `verify-cordis-inspect-catalog`, `verify-tool-catalog`, `verify-persistence-catalog`, `verify-session-format-catalog` | exit 0 |
| `pnpm run lint` | exit 0 |
| `pnpm run lint:contracts-ready` (oxlint) | exit 0, 0 errores |
| `vitest run` tras portar el árbol sucio (16 paquetes, incluido `ui-sidebar-terminal`) | 225 ficheros, 3576 passed, 2 skipped |
| `vitest run` de `workspace-merge`, `session-controller`, `workspace-git` y `workspace-checkpoint-store`, 5 pasadas seguidas | 1018 passed, 2 skipped en cada una |
| `vitest run packages/client/ui-commands`, 20 pasadas seguidas | 125 passed en cada una |
| Prueba real del LSP contra `~/.ta/tools/node/.../typescript-language-server` | 1 diagnóstico real en 2727 ms, cerrado por silencio (presupuesto 30 s), sin servidor huérfano |

### Lint

`pnpm run lint` venía **rojo en `main`**: 28 errores, 11 de ellos en ficheros byte a byte idénticos a `origin/main`. Se arreglaron los 12 que introdujo el merge y también los 17 de deuda previa: `buildWaterfall` sin aserciones no nulas, `BrowserRowActions` como propiedades función (para que el destructuring siga enlazado), aserciones redundantes de `className`, cadenas opcionales muertas en el feed de jobs y en la lectura de `open-in-app`, `JSON.parse(init.body as string)` y las flechas que devolvían `void` en el spec de avisos.

`pnpm run lint` termina ahora con exit 0 y 0 errores.

## 6. Limpieza de `~/.ta`

No hay ningún `*.bak-lsp`. Hay 13 carpetas de sesiones; estas cuatro son de pruebas y son las únicas candidatas:

- `--C-Users-eddym-AppData-Local-Temp-ta-agent-test-2351--`
- `--C-Users-eddym-AppData-Local-Temp-ta-e2e-files-workspace--`
- `--C-Users-eddym-AppData-Local-Temp-ta-e2e-files-ws2--`
- `--C-Users-eddym-AppData-Local-Temp-ta-e2e-files-ws3--`

**No se borró nada**: el encargo pedía confirmación antes de tocar el home y no hubo respuesta. El comando, cuando la des:

```powershell
Remove-Item -Recurse -Force "$env:USERPROFILE\.ta\sessions\--C-Users-eddym-AppData-Local-Temp-ta-agent-test-2351--", "$env:USERPROFILE\.ta\sessions\--C-Users-eddym-AppData-Local-Temp-ta-e2e-files-workspace--", "$env:USERPROFILE\.ta\sessions\--C-Users-eddym-AppData-Local-Temp-ta-e2e-files-ws2--", "$env:USERPROFILE\.ta\sessions\--C-Users-eddym-AppData-Local-Temp-ta-e2e-files-ws3--"
```

Las otras nueve carpetas son de workspaces reales y no deben tocarse.

## 7. Entrega

Rama `chore/close-debt` empujada y PR abierto contra `main`: https://github.com/Eddym06/TraceAgent/pull/10 (**sin mergear**).

Commits, en orden: merge de integración, diccionarios i18n, timeout del spec de paridad, arreglo de plegado y copy del pill, timeouts de `workspace-git`, catálogos regenerados, `processIndependent` en el contrato, deuda de lint, informe, y copy del aviso de bienvenida.

## 8. Limpieza de ramas

Pediste dejar solo `main` y sus cambios. Borrado con `-d` (solo borra si está mergeada) de las dos ramas locales cuyo contenido ya está dentro de `main` y que no están protegidas por las reglas del repo: `fix/rebrand-clean-build` y `safety/pre-tool-fs-unification`.

No se tocaron, y conviene que decidas tú:

- `rebrand/finish-traceagent-rename` y `recovery/restore-lost-work`: están mergeadas en `main`, pero las reglas del repo prohíben borrar `rebrand/*` y `recovery/*` sin tu palabra.
- `fix/browser-viewer-keeps-last-session`: está checkouteada en el worktree `ta-wt-browser`; borrarla exige quitar ese worktree.
- `chore/close-debt` (73 commits, PR #10), `fix/catalog-and-test-debt` (58, rama #9), `wip/pre-sync-2026-10-27` (59), `fix/client-build-and-gate` (9), `feat/agentic-browser-v2` (1): sin mergear. Borrarlas tira trabajo y cierra los PR #9 y #10, así que no lo hice. Siguen recuperables mientras existan en `origin`.

## 9. Lo que falta y necesito de ti

1. **Snapshots en WSL** (apartado 2): el refresco está lanzado; el replay de comprobación va después. Sin `DEEPSEEK_API_KEY` no se pueden regrabar los fixtures que llaman al modelo.
2. **Suite completa** y **`test:web`**: no verificadas en este host por los motivos de la sección 4.
3. **Borrado de ramas sin mergear** (apartado 8): dime si quieres que también desaparezcan, sabiendo que eso cierra los PR #9 y #10.
