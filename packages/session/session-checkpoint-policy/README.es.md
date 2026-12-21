---
description: "Puntos de control semánticos de durabilidad para sesiones persistidas, con diario de cambios y undo para sesiones que se ejecutan en el lugar."
kind: "package-reference"
---

# @eddym06/traceagent-session-checkpoint-policy

[English](README.md) | Español

## Resumen

Usa este paquete junto a un backend de persistencia de sesiones para hacer durable el trabajo antes de una petición al modelo, antes de que una herramienta de nivel superior pueda causar efectos externos y antes de que empiece el siguiente paso del agente. Los checkpoints de turno de workspace también registran el recuento de archivos regulares para Trajectory y limpian las vistas de rama cuyo dueño no está en la persistencia. El plugin además prepara la vista del workspace de cada sesión nueva mientras el usuario todavía escribe el primer mensaje, mantiene una copia en espera de los workspaces usados recientemente y la hashea, todo a un ritmo que fija un gobernador de recursos que lee CPU, retardo del bucle de eventos y memoria libre. Tras cada checkpoint, el trabajo se puede reanudar después de un fallo desde las peticiones, llamadas, respuestas y resultados almacenados, sin pérdida. Un fallo de checkpoint es fail-closed: el adaptador del modelo o el cuerpo de una herramienta de nivel superior no se ejecutan hasta que la escritura durable sucede. Una sesión que se ejecuta en el lugar — demasiado grande para aislarla en una copia — registra el estado previo de cada archivo que mutan sus herramientas, informa qué no pudo cubrir y restaura un sufijo de turnos cuando se le pide. El paquete no añade prompt ni esquema de herramienta.

## Índice

- [Usar este paquete](#usar-este-paquete)
- [Entender la implementación](#entender-la-implementación)
- [Más exploración](#más-exploración)
- [Experiencia del modelo](#experiencia-del-modelo)
- [Limitaciones conocidas y trabajo pendiente](#limitaciones-conocidas-y-trabajo-pendiente)
- [Nota de desarrollo](#nota-de-desarrollo)

-----

<a id="usar-este-paquete"></a>
## Usar este paquete

Monta este plugin en cualquier composición que persista sesiones y deba sobrevivir a un fallo sin rehacer ni perder trabajo. Persistencia y planificación de checkpoints son plugins distintos: un backend guarda el log de eventos y esta política decide cuándo hay que vaciarlo.

### Cuándo elegirlo

Elígelo para toda sesión persistida que pueda interrumpirse: un fallo entre una llamada a herramienta registrada y su resultado, o entre una petición al modelo y su respuesta, es exactamente el fallo que esta política contiene.

### Configuración mínima

Todos los campos son opcionales; el plugin es una sola carga junto a un backend de persistencia:

```yaml
- id: session-persistence
  name: '@eddym06/traceagent-session-persistence-jsonl'

- id: session-checkpoints
  name: '@eddym06/traceagent-session-checkpoint-policy'
```

| Campo | Defecto | Significado |
|---|---|---|
| `storePath` / `viewsRoot` / `performanceLogPath` | bajo el home de datos | Ubicación del store de checkpoints, de las vistas de rama y del log de tiempos |
| `isolation.mode` / `isolation.maxBytes` / `isolation.maxFiles` | `never` / 256 MiB / 20.000 | `never` ejecuta en la carpeta original; `auto` aísla un workspace en una copia solo si cabe en ambos límites; `always` siempre lo aísla. Los turnos no aislados usan el diario para undo si está disponible |
| `warmNewSessions` | `true` | Construye la vista del workspace al crear la sesión, para que el primer turno la encuentre lista |
| `spares.enabled` / `spares.max` / `spares.maxBytes` / `spares.root` | `true` / `2` / 2 GiB / `viewsRoot/.spares` | Copias en espera: cuántas, el workspace más grande que cabe en una y dónde viven |
| `prewarmDelayMs` | `2000` | Espera tras el arranque antes de preparar copias en espera |
| `resources.maxConcurrency` / `resources.minConcurrency` | `16` / `4` | Máximo y mínimo de tareas de sistema de archivos simultáneas |
| `resources.busyCpu` / `resources.busyLoopLagMs` / `resources.lowMemoryFraction` | `0.85` / `80` / `0.1` | CPU, retardo del bucle en milisegundos y memoria libre a partir de los cuales la máquina cuenta como ocupada |
| `resources.sampleMs` / `resources.backgroundYieldMs` | `500` / `25` | Periodo de muestreo y pausa entre tareas de fondo en modo suave |
| `changeJournal.enabled` / `changeJournal.root` | `true` / `change-journal` bajo el home de datos | Registra los turnos en el lugar para poder deshacerlos; desactivarlo elimina el undo en este despliegue |
| `changeJournal.limits.maxFileBytes` / `.maxFilesPerTurn` / `.maxBytesPerSession` | 32 MiB / 2000 / 1 GiB | Topes de captura; lo que los supera sigue sin registrarse y el turno se informa como limitado |
| `changeJournal.exclusions.directories` / `.extensions` | directorios de dependencias / formatos de modelos | Sustituyen la lista predeterminada correspondiente; una mutación excluida no se lee ni guarda y el turno no admite undo completo |
| `changeJournal.externalSnapshot.enabled` / `.maxBytes` / `.maxFiles` / `.maxConcurrent` / `.maxListed` / `.tellModel` | `true` / 128 MiB / 2000 / 2 / 50 / `true` | Límites de las comparaciones temporales antes y después de herramientas síncronas `bash` y `pwsh`; también se aplica el límite por archivo del diario |
| `changeJournal.untracked` | clasificación incluida | Sustituye la clase de cobertura de una herramienta por nombre; ver [Cobertura de herramientas](#cobertura-de-herramientas) |

Los valores inválidos fallan al cargar el plugin, nombrando el campo.

### Qué se vuelve durable

Se checkpointan tres barreras. La petición al modelo se vacía antes de construir el stream del adaptador, así que un fallo antes de una respuesta no repite una petición no persistida. Una llamada a herramienta de nivel superior se vacía antes de ejecutar el cuerpo, así que una llamada registrada es durable antes de cualquier efecto externo. En cada frontera `agent/pre-step` se vacía todo lo que el paso anterior confirmó antes de derivar la siguiente petición.

### Diario de cambios y undo en el lugar

Una sesión cuyo workspace no está aislado no tiene copia a la que volver, así que sus turnos se registran. Cada turno en el lugar guarda los bytes y el hash de cada archivo que una herramienta muta inmediatamente antes de la mutación, y el hash de esas rutas al terminar el turno; el campo `undo` registrado en el turno dice si su cobertura es completa, parcial o no disponible. Después, `workspaceUndo.undo({ sessionId, fromTurn })` restaura ese turno y todos los posteriores desde esos bytes.

Por defecto, el diario excluye `node_modules`, `.venv`, `venv`, `__pycache__` y directorios de control de versiones, además de archivos `.pt`, `.pth`, `.safetensors`, `.gguf`, `.ckpt`, `.trama`, `.onnx`, `.npy`, `.npz`, `.pkl`, `.pickle` y `.parquet`, sin distinguir mayúsculas. Una mutación excluida registra un límite durable sin leer el archivo y esa entrada no se puede restaurar. Cada lista configurada sustituye a la predeterminada; una lista vacía incluye todos los nombres de esa categoría. Estas exclusiones solo se aplican al diario, no a las copias aisladas ni a los checkpoints.

Las vistas aisladas y los checkpoints usan sus propias exclusiones estándar. Si aparece un archivo excluido en una vista aislada, el turno informa `assets-excluded` en lugar de prometer una restauración completa.

| Conmutador | Defecto | Significado |
|---|---|---|
| `fromTurn` | obligatorio | Deshace este turno y todos los posteriores; los anteriores siguen aplicados |
| `dryRun` | `false` | Informa el plan sin escribir |
| `force` | `false` | Restaura sobre una ruta que el usuario cambió después del turno |
| `partial` | `false` | Restaura las rutas sin conflicto e informa el resto, en vez de dejar el workspace intacto |
| `allowLimited` | `false` | Selecciona turnos cuyo diario alcanzó un límite de cobertura |
| `retryConflicts` | `false` | Reintenta solo las rutas que un undo `partial` anterior dejó en conflicto, sobre los turnos que ya consumió |

Dos políticas mantienen honesto el resultado. Sin `partial` el undo es todo o nada: un conflicto hallado al planificar o al escribir revierte cada ruta aplicada y deja los turnos restaurables. Con `partial` se restauran las rutas sin conflicto y los turnos se consumen con `mode: 'partial'` y las rutas en conflicto registradas, así que un reintento informa `already-undone` en vez de redescubrirlas. `allowLimited` es otra pregunta — si un turno que no pudo capturarlo todo puede seleccionarse — y un turno cuyo estado posterior no se pudo leer se rechaza en cualquier caso.

`retryConflicts` es lo que el usuario usa tras un undo `partial`: selecciona turnos ya marcados `mode: 'partial'`, reconsidera solo las rutas que ese marcador lista, aplica las mismas reglas de plan, juicio y rollback, y reescribe el marcador como `mode: 'all'` cuando ninguna de esas rutas entra en conflicto. Seleccionar turnos que ningún undo parcial consumió falla con `not-partial`, y el reintento sigue siendo todo o nada salvo que el llamador pase también `partial`.

Un turno cuyo proceso murió antes de sellarlo no queda como `turn-open` para siempre: el arranque barre el diario una vez y registra el límite `interrupted` en cada turno sin sellar, así que un undo informa `turn-interrupted` y solo acepta el rango con `allowLimited`. Como un turno interrumpido no tiene estado posterior registrado, restaurarlo necesita además `force` o `partial`.

Una mutación que llega al sistema de ficheros sin un turno en el lugar abierto que la posea — el usuario guardando un archivo desde el editor, o cualquier escritor que el rastreador no pueda atribuir — marca todos los turnos abiertos con cobertura parcial y el motivo `unattributed-mutation`. Es deliberadamente conservador: la restauración puede ser incompleta, así que el estado lo dice en vez de prometer un undo completo.

### Vigilante de cambios externos

`changeJournal.externalWatch.enabled` (por defecto `false`) arranca un vigilante recursivo por sesión que trabaja en el sitio. Informa de cambios que ninguna herramienta de `ctx.fs` hizo: comandos de shell, otros procesos, un editor externo o el usuario. Corre en un hilo de trabajo para que una ráfaga de eventos (una instalación de paquetes) no bloquee el bucle de eventos. Cada ruta informada se compara con un índice en memoria (tamaño, mtime en nanosegundos, inodo y un SHA-256 cuando se leyó) y se añade a la línea de tiempo externa de la sesión, `<raíz del diario>/<sesión>/external/changes-v1.jsonl`, con el tipo de entrada, el hash anterior (si se conoce) y el posterior, y la fase del agente: `shell` mientras corría un comando, `tool` mientras corría otra herramienta, `idle` en otro caso. Nunca se identifica al escritor; `idle` no prueba que no hubiera un proceso iniciado por el agente.

Las escrituras del propio agente se absorben: `fs/before-mutate` marca la ruta en curso y `fs/after-mutate` y las restauraciones de Deshacer registran su nuevo estado en el índice, de modo que el eco no cuenta como cambio. Una escritura externa entre esos dos eventos también se absorbe.

La pérdida de eventos nunca es silenciosa. Un desbordamiento, un hilo que muere o deja de responder, una raíz borrada o movida y un índice por encima de `maxIndexFiles` añaden un registro `gap` e inician una verificación acotada (directorios excluidos omitidos, enlaces sin seguir, `maxWalkMs`). La verificación añade lo que encuentra con `source: "reconcile"` y luego otro `gap` con `reconciled: true`, o `reconciled: false` si no pudo cubrir el espacio de trabajo. Un vigilante muerto se reinicia con espera creciente hasta `maxRestarts`; después la cobertura es `failed`.

Un turno pasa a parcial con `external-change-detected` cuando el vigilante vio, fuera de un comando de shell, un cambio en una ruta que el turno registró, y con `external-coverage-incomplete` si la cobertura estaba degradada al final del turno o no pudo arrancar ningún vigilante. Ninguna razón impide restaurar el turno. Un conflicto de Deshacer (`content-changed`, `recreated`, `shell-origin-unknown`) lleva `external: { at, change, phase }` del último registro desde que empezó el turno, y el diálogo de revisión añade la fase a la razón. El servicio `workspaceExternalChanges` expone `{ timeline, watchers }`.

Los directorios excluidos (`node_modules`, `.venv` y las extensiones de activos de modelos) no se indexan ni se informan; una extensión excluida fuera de ellos se informa sin hash.

### Cobertura de herramientas

Los hooks de mutación directa cubren `ctx.fs`; cada herramienta se clasifica antes de ejecutarse y el turno guarda las que pueden escribir por otra vía. El nombre queda en el registro del turno (`untrackedTools`, como máximo 20) y en su estado `undo` registrado, y el informe del undo lo repite en `untracked`.

Para llamadas locales síncronas a `bash` y `pwsh`, una comparación acotada lee archivos elegibles antes y después y guarda los bytes previos solo de las rutas cambiadas. Las entradas llevan `origin: 'shell-comparison'`: no se puede distinguir el shell de otros escritores simultáneos, así que el turno sigue siendo parcial con `shell-not-tracked`. No se cubren de forma fiable las rutas excluidas, demasiado grandes, fuera del presupuesto, enlaces simbólicos o ilegibles, ni terminales persistentes, procesos en segundo plano, editores externos o escrituras fuera del workspace. Si falla una captura, el shell sigue ejecutándose y queda marcado sin cobertura completa. Las dos capturas en memoria pueden ocupar cada una hasta el límite configurado. La comparación no demuestra cobertura completa ni identifica al escritor.

La comparación también nombra lo que cada llamada creó, modificó o borró, en `changedFiles` de los metadatos de presentación del resultado, para que el chat lo muestre bajo el comando. Con `tellModel`, el resultado empieza además con una línea entre corchetes con las mismas rutas, para que el modelo pueda notar una sobrescritura. Los archivos que superan los límites de bytes o de cantidad se comparan por versión, así que se nombran aunque su contenido no se pueda restaurar. Se listan como máximo `maxListed` rutas y el resto se cuenta. Los directorios excluidos y la carpeta de datos, cuando está dentro del workspace, nunca se comparan.

`terminal_send` se compara igual, para lo que cambie antes de que la llamada retorne. Las tareas en segundo plano no.

Dentro de un turno, las comparaciones posteriores reutilizan bytes sin cambios mediante el token de versión del sistema de archivos; la caché se libera al terminar el turno o descargar el plugin. Las rutas capturadas del shell también emiten una observación para que la vista de archivos pueda actualizarse tras el comando. Cuando una herramienta de archivos registrada informa la versión resultante de una modificación, el sellado comprueba esa versión antes y después de la lectura. Si otro escritor cambió la ruta entretanto, el turno queda sin undo disponible en lugar de atribuir esa edición al agente. Esta comprobación requiere una observación de la modificación y no identifica al escritor externo. Como máximo se ejecutan `maxConcurrent` comparaciones y se conservan las bases de ese número de sesiones. Una llamada al shell que supere el límite se ejecuta sin comparación y queda marcada sin cobertura completa. Las llamadas al shell que se solapan en el mismo workspace invalidan sus comparaciones; si el solapamiento comienza mientras se guardan entradas, las anteriores pueden permanecer con la etiqueta de origen no verificado.

| Clasificación | Motivo registrado | Herramientas |
|---|---|---|
| `fs-tracked` | ninguno | `write`, `edit`, `replace_lines`, `delete`, `str_replace_editor`, `multi_file_edit`, `patch`, `ast_replace`, `lsp_rename`, `lsp_code_action` |
| `read-only` | ninguno | Lectores y estado de sesión: `read`, `glob`, `grep`, `lsp`, web, todo, objetivos, agendas, memoria, consultas de sesión |
| `shell-not-tracked` | `shell-not-tracked` | `bash`, `pwsh`, control de terminal, `job_kill` |
| `code-exec-not-tracked` | `code-exec-not-tracked` | `run_code`, ejecución `cordis_*`, todas las herramientas `browser_*` |
| `subagent-not-tracked` | `subagent-not-tracked` | `subagent`, `workflow`, `ralph`, mensajería de equipo |
| `mcp-not-tracked` | `mcp-not-tracked` | cualquier nombre `mcp__<servidor>__<herramienta>` |
| `tool-not-tracked` | `tool-not-tracked` | `trace_prepare`, `checkpoint_restore` y cualquier nombre que este despliegue no clasifique |

La tabla por defecto cubre todas las herramientas que registra este repositorio, y un test falla si alguna registrada falta en ella. `changeJournal.untracked` sustituye un nombre cuando el despliegue añade una herramienta que escribe por `ctx.fs`. Una herramienta no listada cuenta como `tool-not-tracked`, así que una herramienta propia nunca hace que un turno parezca deshacible por accidente.

### Cobertura de herramientas

Los hooks de mutación directa cubren `ctx.fs`; cada herramienta se clasifica antes de ejecutarse y el turno guarda las que pueden escribir por otra vía. El nombre queda en el registro del turno (`untrackedTools`, como máximo 20) y en su estado `undo` registrado, y el informe del undo lo repite en `untracked`.

| Clasificación | Motivo registrado | Herramientas |
|---|---|---|
| `fs-tracked` | ninguno | `write`, `edit`, `replace_lines`, `delete`, `str_replace_editor`, `multi_file_edit`, `patch`, `ast_replace`, `lsp_rename`, `lsp_code_action` |
| `read-only` | ninguno | Lectores y estado de sesión: `read`, `glob`, `grep`, `lsp`, web, todo, objetivos, agendas, memoria, consultas de sesión |
| `shell-not-tracked` | `shell-not-tracked` | `bash`, `pwsh`, control de terminal, `job_kill` |
| `code-exec-not-tracked` | `code-exec-not-tracked` | `run_code`, ejecución `cordis_*`, todas las herramientas `browser_*` |
| `subagent-not-tracked` | `subagent-not-tracked` | `subagent`, `workflow`, `ralph`, mensajería de equipo |
| `mcp-not-tracked` | `mcp-not-tracked` | cualquier nombre `mcp__<servidor>__<herramienta>` |
| `tool-not-tracked` | `tool-not-tracked` | `trace_prepare`, `checkpoint_restore` y cualquier nombre que este despliegue no clasifique |

La tabla por defecto cubre todas las herramientas que registra este repositorio, y un test falla si alguna registrada falta en ella. `changeJournal.untracked` sustituye un nombre cuando el despliegue añade una herramienta que escribe por `ctx.fs`. Una herramienta no listada cuenta como `tool-not-tracked`, así que una herramienta propia nunca hace que un turno parezca deshacible por accidente.

Una restauración escribe un plan de recuperación durable antes de su primera escritura (los bytes actuales de cada ruta que puede tocar), aplica cada ruta bajo una guarda de versión para que una edición concurrente se convierta en conflicto en vez de en sobrescritura, y borra el plan al terminar. Un proceso que muere a mitad de la restauración deja el plan; la recuperación de arranque lo termina restaurando las rutas que aún coinciden con el estado registrado e informando el resto como conflictos. Un undo y un turno que abre su diario se excluyen mediante un candado por sesión cuya propiedad se entrega al turno en espera dentro de la propia liberación del undo, así que ninguna restauración puede empezar entre la espera y el registro del turno.

-----

<a id="entender-la-implementación"></a>
## Entender la implementación

Esta sección explica cómo se une la política al bucle y a la costura de persistencia; el contrato observable está en [Usar este paquete](#usar-este-paquete).

### Concepto de diseño

La parte de durabilidad es solo de escucha y sin estado: envuelve `llm/stream` para que el stream de aguas abajo no se construya hasta que las peticiones almacenadas de la sesión viva sean durables, envuelve `tools/execute` después de la política previa y los guardas para que una herramienta de nivel superior se ejecute solo tras la durabilidad de su llamada registrada, y escucha `agent/pre-step` para persistir el lote de respuesta y resultados anterior antes de derivar la petición. El vaciado del store de sesión es la barrera de durabilidad común.

### Mapa de fuentes

| Archivo | Papel |
|---|---|
| [`src/index.ts`](src/index.ts) | Entrada del plugin: `apply` instala los tres listeners de checkpoint, el servicio de turnos de workspace y el preparador de fondo |
| [`src/change-journal.ts`](src/change-journal.ts) | Atribución de turnos en el lugar: asocia una ejecución de herramienta a su sesión, captura cada mutación y clasifica la cobertura parcial |
| [`src/undo.ts`](src/undo.ts) | Planificador y aplicador del undo: selección del sufijo de turnos, juicio de conflictos, plan de recuperación durable, rollback y candado por sesión |
| [`src/resource-governor.ts`](src/resource-governor.ts) | Muestreo de presión, presupuesto adaptativo de concurrencia y limitadores con prioridad |

-----

<a id="más-exploración"></a>
## Más exploración

Lee estas páginas cuando el contrato del paquete no baste.

- [Subsistema de persistencia](../../../docs/subsystems/persistence.md): el checkpoint de vaciado, la ventana de batching y la recuperación tras fallo que comparten todos los backends.
- [Mapa del paquete Session](../README.md): paquetes vecinos de persistencia, proyección, títulos y telemetría.
- [Costura de persistencia de sesión](../session-persistence/README.md): el servicio `ctx.sessionPersistence` a través del cual vacía esta política.
- [Diario de cambios del workspace](../workspace-change-journal/README.md): el formato por turno que sostiene el undo en el lugar.

<a id="experiencia-del-modelo"></a>
## Experiencia del modelo

### Llamadas interrumpidas

#### Qué ve el modelo

El plugin no añade prompt ni esquema de herramienta. Un fallo duro después del checkpoint de una herramienta pero antes de su resultado deja una llamada durable sin emparejar; la recuperación de sesión entrega el resultado `TOOL_OUTCOME_UNKNOWN` visible al modelo. El mensaje permite reintentar trabajo de solo lectura o idempotente y exige verificar el estado o confirmar con el usuario las llamadas que puedan tener efectos secundarios.

#### Efecto en tokens

Los checkpoints exitosos no añaden tokens y no cambian la petición. La recuperación añade un mensaje corto de resultado de herramienta para equilibrar la transcripción interrumpida.

#### Efecto en la caché KV

El resultado de reparación se añade después del prefijo reutilizable, así que no invalida entradas de caché anteriores.

## Limitaciones conocidas y trabajo pendiente

- El vigilante de cambios externos está desactivado por defecto y no ha corrido en una sesión de producción. No identifica al escritor (Windows no ofrece una identidad de escritor por archivo barata): \`phase\` solo dice qué hacía el agente; un cambio hasta 250 ms después de que termine una herramienta se atribuye a ella.
- Una escritura de otro proceso entre \`fs/before-mutate\` del agente y la absorción del resultado se absorbe como propia; una reescritura con el mismo tamaño, mtime en nanosegundos e inodo solo se ve si ya se conocía un hash de la ruta.
- Los enlaces, uniones y directorios fuera del espacio de trabajo no se vigilan ni se siguen; un enlace es una entrada del índice. Los nombres cortos 8.3, las tuberías y los dispositivos se indexan solo por metadatos.
- Los cambios hechos sin vigilante (antes de un reinicio, entre un cierre y el siguiente arranque) no se recuperan; el siguiente arranque añade un hueco \`watch-started\`. Tras \`maxRestarts\` fallos la sesión queda sin cobertura hasta reabrirla.
- La línea de tiempo no guarda bytes: una sobrescritura externa no puede restaurarse desde ella y la versión del agente del archivo sobrescrito no se guarda. Solo se conserva el hash.
- Ni la línea de tiempo ni las nuevas razones de turno llegan al modelo.
- El comportamiento de \`fs.watch\` ante pérdida de eventos en Linux y macOS no se midió; solo Windows.

<a id="known-limitations-and-deferred-work"></a>

Estos límites definen dónde termina la garantía de durabilidad de la política. Son restricciones actuales del paquete, no una lista de tareas.

- **Intención de ejecución durable, no efectos exactamente una vez** — la política registra que una llamada se despachó, no que su efecto externo terminó. Las herramientas con efectos secundarios deben reenviar `exec.callId` como clave de idempotencia cuando su proveedor lo soporte.
- **Sin checkpoint dentro de un intento activo del modelo** — un fallo duro puede perder tramas transitorias del asistente que aún no llegaron a su asentamiento durable.
- **Resultado desconocido, no reintento automático** — una llamada persistida sin resultado no puede probar si su efecto externo terminó, así que la recuperación registra un resultado desconocido.
- **El gobernador mide la máquina, no el disco** — la saturación del disco no se mide; un host con disco compartido lento debe bajar `resources.maxConcurrency`.
- **El diario cubre solo la costura del sistema de archivos** — los comandos de shell, los subprocesos, los servidores MCP externos y el trabajo de subagente no pasan por ella, así que sus mutaciones no se registran; un turno con una de ellas informa cobertura parcial y su undo lo rechaza salvo que se ponga `allowLimited`.
- **Solo se registran archivos regulares** — la creación de directorios y el borrado recursivo quedan fuera del formato, y un archivo por encima de `changeJournal.limits.maxFileBytes` sigue sin registrarse.
- **Los bits de permisos se registran pero no se restauran** — la costura del sistema de archivos no expone ningún cambio de permisos, así que el informe siempre dice `modeRestored: false`.
- **Un undo consume los turnos que restaura** — el rango queda marcado como deshecho, y un `fromTurn` posterior que mezcle turnos deshechos y restaurables se rechaza en vez de aplicarse a medias.

<a id="nota-de-desarrollo"></a>
## Nota de desarrollo

Los checkpoints se prueban con backends y directorios privados: montar el plugin sobre el home de datos real del desarrollador haría que la exploración de vistas huérfanas tratase cada vista como abandonada cuando la persistencia de prueba no lista sesiones.
