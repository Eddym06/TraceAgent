# Plan de evolución del TracerAgent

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
- Añadir el presentador común de prompts interactivos sobre `inspectForeground()` y `inputWaiting`.
- Añadir política configurable de truncado y resumen para comandos que no usen la salida recolectada del subprocess seam.
- Añadir checkpoints Git persistentes cuando el usuario inicialice Git en el fork.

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
- Crear el mapa de outline con Tree-sitter y una caché invalidada por versión de archivo.
- Extender `impact` con el grafo de módulos, que hoy no consulta.
- Validar cada refactor multiarchivo con diagnostics y una transacción de fase 1.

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

El procedimiento, ejecutado sobre WSL Ubuntu: instalar Node 24 Linux; traer el repositorio mediante un `git bundle` y clonarlo dentro del sistema de archivos Linux (un clon directo desde `/mnt/c` es inviable: unos 50 KB/s); `pnpm install`; `pnpm run build`; y entonces `DSH_EXAMPLE_MODE=lib DSH_SNAPSHOT=refresh pnpm vitest run --config vitest.snapshot.config.ts`, seguido de una pasada de replay que comprueba que el corpus es un punto fijo. El refresco bajó los fallos de la suite de 109 a 3, y los 3 restantes son previos a este trabajo (dos de `minimal-preset` y el fallo conocido del perfil `sdk`).

## Fase 3: herramientas de modificación

- Entregado: `multi_file_edit` aplica reemplazos literales en archivos explícitos dentro de una
	transacción de fase 1 y restaura todo si una edición falla.
- Añadir reemplazo multiarchivo atómico basado en AST/LSP.
- Exponer previews, conteos de archivos, diff resumido y rollback antes de publicar cambios.
- Mantener el editor literal existente para cambios pequeños y explícitos.

## Fase 4: artefactos y diagnóstico dinámico

- Integrar MarkItDown para documentos compatibles.
- Crear inspectores especializados para SQLite, WASM, imágenes, PDF y binarios.
- Añadir tracer de ejecución para Node/V8, Python y procesos nativos cuando el depurador esté disponible.
- Añadir resolución controlada de conflictos de puertos con identificación de PID y aprobación.

## Fase 5: contexto y operación

- Añadir el pruner consciente de tokens para guardar salidas grandes y publicar únicamente resumen y ruta.
- Añadir interceptor de comandos interactivos que detecte prompts y sugiera flags no interactivas.
- Consolidar sesiones de terminal, jobs, PTY, salida y trazas en resultados estructurados.
- Medir coste de contexto, latencia, recuperación y tasa de rollback en benchmarks dedicados.

## Secuencia de validación

1. Typecheck del workspace y pruebas unitarias del nuevo servicio.
2. Pruebas de carga real del bundle base y de la ruta `dsh`.
3. Pruebas de cancelación y teardown con procesos descendientes.
4. Pruebas de recuperación ante escritura fallida y rutas fuera del workspace.
5. `doc-sync`, catálogos generados y snapshots cuando una salida modelo-visible cambie.

## Riesgos y límites

- Un checkpoint Git no debe ejecutar `reset --hard` sobre cambios que no pertenezcan a la operación del agente.
- Los snapshots de archivos no sustituyen la persistencia de sesiones ni deben seguir symlinks fuera del workspace.
- Un PTY puede detectar espera de entrada, pero no puede inferir de forma segura la respuesta correcta a todo prompt; la política debe pedir aprobación o usar flags explícitas.
- MarkItDown convierte formatos documentales; no es un decompilador universal.
- Las capacidades remotas deben implementar el mismo servicio detrás del seam, no acceder al disco del host.
