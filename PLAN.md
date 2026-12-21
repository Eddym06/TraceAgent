# Plan de evolución del TraceAgent

Este fork incorporará capacidades para que el agente pueda inspeccionar, modificar, ejecutar y recuperar proyectos grandes con precisión. Las capacidades se montan como plugins Cordis y respetan las separaciones Service Definition, Provider y Consumer del proyecto.

## Principios de implementación

- Toda capacidad nueva se integra en un seam existente o define los tres roles necesarios.
- Las operaciones que escriben son cancelables, idempotentes cuando es posible y devuelven resultados estructurados.
- Las salidas grandes se conservan fuera del contexto y el resultado visible contiene un resumen, límites y la ruta del artefacto completo.
- Las herramientas estructurales validan AST, tipos o referencias antes de aplicar cambios; nunca sustituyen código arbitrariamente por regex.
- Los cambios modelo-visibles se registran en la sesión cuando su resultado debe sobrevivir a una recarga.
- La seguridad del workspace, la aprobación y el entorno de ejecución siguen siendo propiedad de los servicios existentes.

## Fase 1: recuperación y ejecución controlada

### Objetivo

Hacer que cada operación compleja de edición o ejecución pueda detenerse, inspeccionarse y recuperarse sin dejar procesos huérfanos ni archivos parcialmente restaurados.

### Entregado en esta fase

- `ctx.executionSafety`, servicio nativo de coordinación para transacciones de archivos y estado Git.
- Transacciones **sobre `ctx.fs`**: cada snapshot y cada restauración pasan por el seam, así que un
  backend local, uno sandbox y uno remoto restauran en su propio mundo de ejecución.
- Máquina de estados explícita (`active`, `committed`, `rolled_back`, `rollback_failed`) con
  `commit()` idempotente, `rollback()` memoizado y resultado estructurado con fallos por archivo.
- Límites configurables: `maxFiles`, `maxFileBytes`, `maxTotalBytes`, `abandonedAfterMs`.
- Operaciones nuevas en el seam `ctx.fs`: `writeBytes` (bytes crudos, atómica, con guarda de
  versión) y `remove` (solo archivos regulares, sin seguir enlaces), implementadas en `fs-local`,
  `fs-sandbox` y `fs-e2b`.
- Checkpoints Git informativos y consultas de diff mediante `ctx.subprocess`, con errores explícitos cuando el workspace no es un repositorio.
- Integración del servicio en el bundle base para que las composiciones oficiales lo monten de forma nativa.
- Reutilización de `ctx.subprocess` para ejecución gestionada, `terminate()` y `waitForExit()`; no se crea otro administrador de procesos.
- Reutilización de `ctx.subprocess`/`ctx.terminals` para PTY, salida acotada, `spillPath`, cancelación y limpieza hasta quiescencia.
- Pruebas de rollback, contenido binario, límites, commit, idempotencia, doble y concurrente
  rollback, limpieza al liberar el plugin y ausencia de repositorio.

### Trabajo posterior de fase 1

- Entregado: `write` y `edit` comparten el pipeline transaccional mediante `src/mutation.ts` (`runMutation`), que abre la transacción de `ctx.executionSafety`, ejecuta la mutación, corre los checks de `ctx.editValidation` y restaura el archivo cuando un check falla. La puerta es doblemente condicional: sin checks configurados o sin transacción capaz de revertir, degenera en la llamada directa al provider sin snapshot ni lectura extra.
- Entregado: la transferencia del pipeline de validación posterior antes del `commit()`.
- Entregado: cuando la validación está activa, la sección de prompt de `write` y `edit` nombra los checks configurados y declara que una escritura exitosa ya los superó, para que el modelo no los repita a mano.
- Entregado: el presentador común de prompts interactivos. `terminal-bash` marca con `inputOwner: 'program'` el `stdin_read` de un grupo de procesos en primer plano que no es la shell; `inputRequestOf` y `renderInputRequest` (en `@eddym06/traceagent-terminal`) dan una línea acotada. `terminal_send` muestra el aviso `[input requested]`; `bash` y `pwsh` persistentes, que no pueden responder, interrumpen el comando una vez con `SIGINT` y, si sigue esperando, reinician la shell.
- Entregado en su mayor parte: `spill-policy` es configurable (`maxInlineBytes`, `summarizeAboveBytes`, `summaryTailBytes`, `failureLinesBytes` y los pliegues `collapse*`) y pliega y resume pronto la salida de las herramientas de terminal (`bash`, `pwsh`, `job_output`, `terminal_send`, `terminal_read`). Entregado el primer spill temprano por herramienta mediante `ctx.spillStore`: `web-fetch-http` devuelve en `retainedBody` todo el texto decodificado cuando su tope de caracteres recorta el cuerpo, y `web_fetch` guarda ese texto (o el cuerpo que su propio tope de conversión recorta) y nombra el localizador en el aviso de truncado. Sigue diferido para los flujos de `bash` y `pwsh`, cuyo texto completo vive en el archivo de spill del runtime de subprocesos y no en el backend de la sesión, como recoge la Dev Note de `spill-policy`.
- Cubierto por otro camino: la reversión persistente ya existe fuera de Git. `workspace-checkpoint-store` guarda instantáneas del workspace en disco como blobs SHA-256 con manifiestos, `session-checkpoint-policy` las captura por turno, y `session-controller` las usa para rebobinar una sesión y para `revertFiles`. Además, `workspace-git` puede guardar copias periódicas como commits bajo `refs/traceagent/backup/` (`backupMinutes`, apagado por defecto) sin tocar el índice ni la rama. Persistir como Git los checkpoints en memoria de `executionSafety` no se hizo, y ningún caso lo pide mientras existan estos caminos.

## Fase 2: comprensión estructural

- Base existente: el bridge LSP ya ofrece definición, referencias, implementaciones, hover,
  cancelación, pooling por workspace, límites y teardown gestionado por `ctx.subprocess`.
- Entregado: `ast_search` usa el CLI oficial empaquetado de ast-grep para búsquedas AST de solo
  lectura. Valida cada path con `ctx.fs` (resolución, contención y existencia), devuelve coincidencias
  estructuradas con rutas relativas y coordenadas base 1, aplica `maxMatches`, y falla de forma
  explícita si la salida desborda el límite.
- Entregado: `lsp` gana `getDiagnostics` y `getFileOutline`, y con ello la costura pasa a seis
  operaciones sobre dos familias: las cuatro que responden sobre un cursor y las dos que responden
  sobre un documento completo. Las posiciones siguen siendo base 0 dentro de la costura y base 1
  para el modelo.
- Entregado: `impact` responde cuánto alcanza un cambio. Recorre las referencias hacia fuera desde un
  cursor y nombra cada símbolo alcanzado, del más cercano al más lejano, con su distancia en saltos.
  No añade una operación a la costura: alterna `findReferences` (dónde aparece un nombre) con
  `getFileOutline` (qué símbolo contiene esa posición), de modo que funciona contra cualquier servidor
  que ya sepa hacer ambas y no necesita call hierarchy. Al componerlas cubre además imports y usos
  solo de tipo, que un grafo de llamadas omitiría. El resultado declara su propia parcialidad:
  `truncated` cuando se alcanzó el tope de símbolos y `unread` con los documentos ilegibles.
- Entregado: `ast_replace` reescribe por estructura dentro de una transacción, con `preview` y rollback.
- Cerrado sin implementar: `lsp.getFileOutline` ya responde la estructura de un documento a través de la costura LSP, y el recorrido de `impact` compone `findReferences` con esa consulta. Un mapa Tree-sitter añadiría una segunda respuesta a la misma pregunta, con una gramática por lenguaje, sin cubrir los lenguajes que el servidor ya resuelve ni los que no tiene.
- Cerrado sin implementar: el recorrido de referencias ya informa de los imports y de los usos solo de tipo, que un grafo de llamadas omitiría; y `docs/module-graph.md` es un artefacto de documentación generado, no un servicio consultable.
- Entregado: `edit-validation` corre los checks configurados dentro de la transacción de `executionSafety` y restaura el árbol cuando uno falla. `write`, `edit`, `multi_file_edit` y `ast_replace` comparten ese camino.

### Estado del corpus de snapshots

La suite de sesiones registradas pasa **completa en un host POSIX con el backend de sandbox instalado**: 7 ficheros, 137 pruebas, 0 fallos, y el corpus commiteado es un punto fijo (repetir el replay no cambia ningún sidecar). Llegar ahí requirió arreglar tres defectos encadenados, todos previos al trabajo de este fork:

1. **Symlinks degradados.** El checkout Windows tiene `core.symlinks=false`, así que tres sidecars compartidos del corpus (`acp/escalation-approved` y `acp/image-compaction`) quedaron como archivos de texto cuyo contenido era la ruta destino. El suite los leía como JSON y fallaba con `Unexpected token '.'`. El índice de Git vuelve a registrarlos como symlinks; un checkout POSIX los materializa.
2. **Sidecars obsoletos.** Los del perfil `sdk`, `headless` y `acp` eran anteriores a que el bundle base montara `tool-ast-grep` y `tool-multi-file-edit`, así que omitían esas herramientas y su guía de prompt.
3. **Escenarios registrados sin backend de sandbox.** Es el defecto más traicionero: un escenario que pide `workspace-write` a través del sandbox de bash no falla sin backend, sino que **registra el aviso de rechazo como transcripción esperada**. El resultado es autoconsistente, así que un replay lo aprueba y la corrupción sobrevive a la revisión. Afectaba a `sdk/bash-tool` y al preset minimal de la Web. `scripts/prepare-ci-bubblewrap.sh` consigue el backend sin root, así que replicarlo basta; `missing-sandbox-runner` es el único escenario que espera ese aviso a propósito.

Un cuarto punto, de higiene: refrescar reescribe `writer*.expected.jsonl`, cuyo único cambio real son relojes de pared (`"time"`, `dt`) que la comparación ya pone a cero. `snapshots/AGENTS.md` dice que record y refresh no los reescriben; se restauraron a sus bytes commiteados.

### Nota de plataforma

Los binarios nativos del host (`ast-grep`, `ripgrep`, `git`) no pueden usar el Job runner de Windows
en este host: el canal IPC del runner se cierra antes de que el padre reciba el resultado, aunque el
comando termine con código 0. La sonda directa lo confirma:

```text
default  (managed) -> FAILED: Windows Job runner exited with exit code 0 before proving its managed range empty
fallback          -> exit=0 out="git version 2.50.0.windows.1"
```

Por eso `hostBinaryContainment()` en el seam `ctx.subprocess` selecciona contención directa en
Windows **solo** para comandos cuyo argv construye el propio harness, y el provider emite su aviso
de garantías reducidas. Los demás procesos conservan el rango administrado. Esto corrige también las
pruebas de `tool-fs-search`, que fallaban por el mismo motivo antes de este cambio.

El entorno actual ejecuta **Node 24.21.0**, que satisface el motor requerido. Antes ejecutaba Node 22.17.0, y como `import.meta.main` no existe por debajo de 22.18, todo script guardado por `if (import.meta.main)` era un **no-op silencioso con exit 0** — incluidas las puertas y `scripts/build.ts`. Un "gate verde" en Node 22 significaba "no se ejecutó".

Los fallos de `symlink` en Windows (`EPERM: operation not permitted`) requieren Developer Mode o elevación y son previos a este trabajo.

### Refresco de snapshots: WSL como entorno POSIX

Los sidecars de sesión registrada sólo se pueden regenerar en POSIX: el refresco en Windows sustituye la herramienta `bash` por `pwsh`, porque el conjunto depende de plataforma y el arnés no lo normaliza. Windows tampoco puede crear los symlinks del corpus (`core.symlinks=false`), lo que además degradó tres sidecars compartidos a archivos de texto cuyo contenido era la ruta destino; el suite los leía como JSON y fallaba con `Unexpected token '.'`.

El procedimiento, ejecutado sobre WSL Ubuntu: instalar Node 24 Linux; traer el repositorio mediante un `git bundle` y clonarlo dentro del sistema de archivos Linux (un clon directo desde `/mnt/c` es inviable: unos 50 KB/s); `pnpm install`; `pnpm run build`; y entonces `TA_EXAMPLE_MODE=lib TA_SNAPSHOT=refresh pnpm vitest run --config vitest.snapshot.config.ts`, seguido de una pasada de replay que comprueba que el corpus es un punto fijo. El refresco bajó los fallos de la suite de 109 a 3, y los 3 restantes son previos a este trabajo (dos de `minimal-preset` y el fallo conocido del perfil `sdk`).

## Fase 3: herramientas de modificación

- Entregado: `multi_file_edit` aplica reemplazos literales en archivos explícitos dentro de una
	transacción de fase 1 y restaura todo si una edición falla.
- Entregado: el reemplazo multiarchivo atómico tiene dos caminos. `ast_replace` cubre el basado en AST, y `lsp_rename` (#29) aplica un renombrado calculado por el servidor de lenguaje: el servidor solo calcula las ediciones, y cada byte pasa por `ctx.fs` con guarda de versión dentro de una transacción de `ctx.executionSafety`, con `preview`, `editValidation` y reversión. `lsp_code_action` publica además las acciones de código del servidor (correcciones rápidas, refactorizaciones y acciones de fuente): las lista en un cursor y aplica la elegida por su título por el mismo camino transaccional, con `preview`, validación y reversión, resolviendo su edición con `codeAction/resolve` cuando el servidor la calcula tarde. Los comandos del servidor no se ejecutan.
- Entregado: `multi_file_edit` y `ast_replace` aceptan `preview` y publican el conteo de archivos y de reemplazos. El preview incluye además un diff unificado de cada archivo (un cambio neto por archivo, rutas relativas a la raíz), acotado a 200 líneas enteras con una nota de las líneas omitidas; un archivo demasiado grande para comparar se nombra en vez de recortarse a ciegas. El escritor vive en `@eddym06/traceagent-util-unified-patch`, compartido con `ta-api-workspace-git`.
- Mantener el editor literal existente para cambios pequeños y explícitos: hecho, y sigue siendo el camino para un texto conocido byte a byte.

## Fase 4: artefactos y diagnóstico dinámico

- Entregado: `read_document` (`tool-extras`) convierte PDF, Word, Excel, PowerPoint, HTML, CSV, JSON, imágenes, audio y ZIP a Markdown con markitdown. Usa el ejecutable que el instalador deja en un entorno virtual privado bajo el home del harness, después `markitdown` del `PATH` y por último `python -m markitdown`; sin ninguno, falla con la instrucción de instalación. La salida se acota con `max_chars` (60.000 caracteres por defecto) y cada conversión tiene 120 segundos.
- Entregado: `read_image` cubre las imágenes a través del almacén de adjuntos, `read_document` cubre PDF y documentos de oficina, y `data_peek` (#29) muestra la estructura de archivos grandes JSON, JSON Lines, YAML, CSV y SQLite sin cargarlos en el contexto. `data_peek` describe además un módulo WebAssembly (secciones, imports y exports con sus firmas, memorias, tablas y función de inicio) y cualquier otro binario (formato por su firma, cabecera ELF, PE o Mach-O, entropía, cadenas imprimibles y volcado hexadecimal desde un offset), leyendo por rangos de bytes y con límites de `Config`.
- Entregado para Node y Python: `trace_prepare` devuelve un comando instrumentado que el modelo ejecuta con su propia herramienta de shell, así que el sandbox y las aprobaciones se aplican, y `trace_report` lee qué funciones del código propio corrieron, cuántas veces, en qué orden (solo Python) y cómo terminó la ejecución. Node reporta conteos, no orden. Entregado también el trazador de procesos nativos: cualquier otro programa se ejecuta bajo `strace` en Linux mediante un runner de shell, y `trace_report` resume los procesos que lanzó y cómo terminó cada uno, los archivos que abrió o no pudo abrir, las direcciones de red, las señales y el conteo de llamadas al sistema. Aparte, `trace_resolve` (#29) traduce un stack trace a código fuente a través de source maps.
- Entregado: `ports` lista los puertos TCP en escucha con su proceso, PID y si otras máquinas los alcanzan, sugiere puertos libres, e investiga puertos concretos (dueño, línea de comandos, PID padre, hora de inicio y conexiones). `action: "free"` detiene al proceso dueño y nunca al propio harness ni a su padre. Antes de detenerlo, la llamada de un agente pide aprobación por `tools/pre-execute` («Stop the process listening on port N»); el preset de permisos de la sesión decide si la pregunta llega al usuario, así que Semi Access y Full Access pueden concederla sin preguntar.

## Fase 5: contexto y operación

- Entregado: `spill-local` y `spill-policy` se montan en el bundle base y aplican exactamente esto — un resultado de texto por encima de `maxInlineBytes` se publica como vista previa acotada con su localizador, y el texto completo queda recuperable por el backend de spill.
- Entregado: la mitad visible para el modelo, sin herramienta nueva: el resultado de envío lleva `inputOwner`, y `terminal_send`, `bash` y `pwsh` persistentes presentan el prompt pendiente (ver Fase 1).
- Cerrado sin cambio: las costuras de subproceso, de terminal y de jobs ya devuelven resultados estructurados (`SubprocessOutcome`, `SubprocessTerminalForeground`, registros de job). No se demostró un defecto concreto que esta consolidación resolviera.
- Diferido: los arneses existentes (`session-open`, `agent-continuation`, `conversation-fold`, `active-stream-reconnect`, `long-session-browser`) miden mecánica de sesión. Medir coste de contexto, latencia, recuperación y tasa de rollback de las capacidades nuevas exige un arnés propio con una medición estable.

## Secuencia de validación

1. Typecheck del workspace y pruebas unitarias del nuevo servicio.
2. Pruebas de carga real del bundle base y de la ruta `ta`.
3. Pruebas de cancelación y teardown con procesos descendientes.
4. Pruebas de recuperación ante escritura fallida y rutas fuera del workspace.
5. `doc-sync`, catálogos generados y snapshots cuando una salida modelo-visible cambie.

## Riesgos y límites

- Un checkpoint Git no debe ejecutar `reset --hard` sobre cambios que no pertenezcan a la operación del agente.
- Los snapshots de archivos no sustituyen la persistencia de sesiones ni deben seguir symlinks fuera del workspace.
- Un PTY puede detectar espera de entrada, pero no puede inferir de forma segura la respuesta correcta a todo prompt; la política debe pedir aprobación o usar flags explícitas.
- MarkItDown convierte formatos documentales; no es un decompilador universal.
- Las capacidades remotas deben implementar el mismo servicio detrás del seam, no acceder al disco del host.

## Pendiente al pausar (2026-12-18)

Trabajo detenido a petición de Niko para cuidar su cuota. Estado de la rama
`fix/web-e2e-drift` (PR #35, borrador, sin fusionar):

### Pruebas web (Playwright) que siguen en rojo
- Ya corregidas en la rama, sin confirmar aún en CI: panel derecho
  (`sidebar-right`), ronda PTC (`ptc-round`, golden restaurado), historial con
  carga automática (`chat-scroll-contract`), espacio de la respuesta bajo un
  Turn plegado (`turn-tail-actions`, `seeded-history`) y cierre del diálogo de
  Settings antes de reabrirlo (`settings-chrome`, `steering`, `models-settings`,
  `agent-preset-selection`, `onboarding-deepseek-config`).
- Sin revisar todavía: `lifecycle-chrome` (posición del menú de barra, opción
  Plan, observeTurn), `queue-actions` (botón Edit queued message, todo-panel),
  `seeded-history` (botones Context injection), `skill-tool-row`,
  `workflow-run`, `steering`, `startup-auto-selection`, `skill-user-invoke`,
  `schedule-after`, `replay-round-trip`, `present`, `plugin-config`,
  `onboarding-*`, `models-settings-recovery`, `markdown-wide-table` (el panel
  Overview abierto estrecha la columna a 1100px), `chat-long-interactions`,
  `background-job-list`, `preview-boot`, `message-actions`.
- `produced-files.e2e.ts` prueba una función retirada: decidir si se borra la
  prueba o se recupera la función, sin saltarla en silencio.
- Antes de fusionar: borrar `.github/workflows/tmp-web-refresh.yml` y aplicar
  solo la parte útil de los parches de refresco de goldens.

### Pulido de la UI (rama pausada)
- Probar los 8 arreglos ya hechos, revisar el resto de la interfaz y abrir su PR
  cuando el #35 quede en verde.

### Benchmark
- Los checks de benchmark siguen fallando; falta investigar la causa (ver el
  comentario en el PR #35).
