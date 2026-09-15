# Plan de evolución del DeepSeek Harness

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

- Hacer que `write`, `edit` y `str_replace_editor` compartan el pipeline transaccional de `multi_file_edit`.
- Transferir el pipeline de validación posterior (diagnostics, typecheck, tests) antes del `commit()`.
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
- Integrar la reescritura ast-grep después de conectar preview, diagnostics y rollback posterior.
- Crear el mapa de outline con Tree-sitter y una caché invalidada por versión de archivo.
- Extender el bridge LSP con document symbols y diagnostics frescos por consulta.
- Construir `get_impact_radius()` a partir de referencias LSP y del grafo de módulos.
- Validar cada refactor multiarchivo con diagnostics y una transacción de fase 1.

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

El entorno actual ejecuta **Node 22.17.0**, por debajo del motor requerido (`^22.19.0`). Node no
ejecuta archivos `.ts` directamente en esa versión, por lo que las suites que arrancan fixtures
TypeScript (LSP `lsp-stdio`, `native-windows`, `process-exit`) fallan con
`ERR_UNKNOWN_FILE_EXTENSION` y timeouts. No es un fallo del código de este repositorio.

Los fallos de `symlink` en Windows (`EPERM: operation not permitted`) requieren Developer Mode o
elevación y son previos a este trabajo.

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
