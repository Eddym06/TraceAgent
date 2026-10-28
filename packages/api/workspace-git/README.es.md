---
description: "Estado de Git, operaciones de control de versiones e historial paginado de commits para TraceAgent, delimitados al workspace."
kind: "package-reference"
---

# @eddym06/traceagent-api-workspace-git

[English](README.md) | Español

## Resumen

Workspace Git alimenta los colores de archivos y el panel Source Control de TraceAgent. Lee estado, diffs, ramas e historial de commits, y ejecuta solicitudes explícitas de preparar, quitar del staging, descartar, crear commits, pull y push. Todas las operaciones usan el workspace de la sesión resuelto por workspaceFileScope y ejecutan Git mediante el servicio de subprocess del Host. Consultar el historial y los detalles de commits no modifica el repositorio.

## Índice

- [Usar este paquete](#usar-este-paquete)
- [Entender la implementación](#entender-la-implementación)
- [Experiencia del modelo](#experiencia-del-modelo)
- [Limitaciones conocidas y trabajo pendiente](#limitaciones-conocidas-y-trabajo-pendiente)

-----

<a id="usar-este-paquete"></a>
## Usar este paquete

Monta el servicio `workspaceGit` en la composición del host (el bundle de la web-app lo hace) y accede a él desde el navegador a través del [ensamblado de Remotes](../remotes/README.md) como `ctx.remote.workspaceGit`. Las pestañas Files y Source Control ([`@eddym06/traceagent-client-ui-sidebar-files`](../../client/ui-sidebar-files/README.md)) son sus consumidoras: Files muestra el estado de Git junto a las rutas, y Source Control lee el historial y ofrece staging, confirmación de descarte, commit, pull y push.

- `status(session)` → `{ available, root?, entries, truncated }`, cada entrada `{ path, kind, staged, index, worktree, from? }` con `path` relativo al workspace y unido con `/`.
- `diff(session, path)` → `{ available, path, kind, patch, added, removed, truncated }`, donde `kind` es `text`, `binary`, `added` (sin seguimiento o nuevo) o `unchanged`.

Los topes de despliegue (`maxEntries`, `maxStatusBytes`, `maxDiffBytes`, `historyPageSize`, `maxDiscoveryDirectories`, `graceMs`) acotan el estado, los detalles de commits, las páginas de historial, la búsqueda de directorios y los diffs.

### Copias de seguridad del trabajo sin commitear

Desactivadas por defecto. Con `backupMinutes` por encima de 0, cada tantos minutos el servicio guarda una copia de cada repositorio que ha resuelto para un espacio de trabajo, cuando el árbol de trabajo tiene cambios que no existen en ningún otro sitio. Deshacer los cambios del agente no depende de esto: usa el almacén de checkpoints. La copia es un commit bajo `refs/traceagent/backup/<hora UTC>`, construido con un índice temporal: tu índice, tu rama y tus archivos no se tocan, y los archivos ignorados no se incluyen. Se conservan las últimas `backupsKept` (20 por defecto), y el historial que muestra la app no las incluye. Para recuperar trabajo basta Git normal: `git diff <ref>` para comparar, o `git restore --source=<ref> -- <ruta>`.

<a id="entender-la-implementación"></a>
## Entender la implementación

### Mapa de fuentes

| Archivo | Rol |
|---|---|
| [`src/index.ts`](src/index.ts) | `WorkspaceGit`: el servicio y namespace Remote `workspaceGit`, `Config`, `status`, `diff`, el parser de porcelain y el ejecutor de git sobre `ctx.subprocess` |
| [`src/types.ts`](src/types.ts) | Tipos de wire y los códigos `RemoteErrorDetailsMap`, publicados como `./types` para paquetes de cliente |
| [`src/remote.ts`](src/remote.ts) | Contribución Remote de cliente escrita a mano (la forma del generador), publicada como `./remote`; regenerar cuando se arregle el build de tsdown |
| — | No runtime invariant companion is published; cada respuesta se deriva en el momento de la llamada de una observación fresca de `git` sobre el workspace, sin estado durable propio del paquete. |

### Cómo lee un repositorio

`resolveRepo` comprueba si la carpeta de la sesión está dentro de un repositorio con `git rev-parse --show-toplevel`. Si no encuentra uno, busca un único repositorio en sus subdirectorios dentro del límite configurado; varios candidatos producen un error para que el usuario abra el repositorio correcto. `status` luego parsea `git status --porcelain=v1 -z --untracked-files=all`, tratando los registros de dos tokens que `git` emite para renombrados y copias. `diff` ejecuta `git diff --no-color HEAD -- <path>`; una ruta sin seguimiento (que `git diff` ignora) se muestra como una adición de archivo completo vía `git diff --no-index`, y un repositorio sin commit aún recae en esa misma comprobación de sin-seguimiento.

-----

<a id="experiencia-del-modelo"></a>
## Experiencia del modelo

Ninguna, ya que este paquete no registra herramientas, no aporta sección de prompt ni añade eventos de sesión.

#### Efecto en la caché KV

Ninguno; este paquete ni ensambla ni envía una petición al proveedor.

## Limitaciones conocidas y trabajo pendiente

- **Solo git ejecutado por el Host** — el estado refleja lo que ve el `git` del propio Host; un workspace en sandbox remoto que el Host no puede leer reporta `available: false` en vez de proxear `git` a ese mundo.
- **Estado delimitado al workspace** — `status` ejecuta `git status` sobre el workspace seleccionado por llamada; el refresco con debounce agrupa ráfagas, pero no hay consulta de estado por directorio.
- **El ámbito es igualdad exacta de cadenas** — el `cwd` de la sesión se compara con el toplevel de `git` mediante el lookup compartido `workspaceFileScope`, sin un paso aparte de canonicalización de rutas; una raíz con symlink es otro ámbito.
- **El diff es contra `HEAD`** — `diff` muestra el árbol de trabajo (staged y unstaged) contra el último commit; no expone diffs solo-staged ni contra revisiones arbitrarias.
- **Remote generado** — el build publicado genera la contribución desde los métodos decorados; src/remote.ts conserva la contribución para las pruebas en modo fuente.
