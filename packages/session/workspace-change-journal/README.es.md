---
description: "Registra el estado previo de cada archivo que un turno modifica en un workspace en el lugar e informa qué turnos no se pueden deshacer."
kind: "package-reference"
---

# @eddym06/traceagent-workspace-change-journal

[English](README.md) | Español

## Resumen

Una sesión en el lugar no tiene copia aislada desde la que bifurcar, así que restaurar un turno significa restaurar el workspace real. Este paquete registra los bytes, el modo y el hash de cada archivo justo antes de que una herramienta del sistema de archivos lo mute, y guarda el hash posterior cuando el turno termina. Los bytes previos se direccionan por contenido y se comparten dentro de una sesión; un archivo JSON por turno describe las rutas tocadas. Capturar cuesta una lectura y como mucho una escritura de blob por archivo distinto, nunca un recorrido del workspace. Los límites vuelven un turno explícitamente no deshacible sin impedir que la mutación se realice.

## Índice

- [Uso](#uso)
- [Registros de turno](#registros-de-turno)
- [Límites](#límites)
- [Peticiones de undo](#peticiones-de-undo)
- [Limitaciones conocidas y trabajo pendiente](#limitaciones-conocidas-y-trabajo-pendiente)
- [Nota de desarrollo](#nota-de-desarrollo)

## Uso

Crea un diario con `createChangeJournal({ root })`, donde `root` es un directorio privado dentro del home de datos de TraceAgent. Para cada turno llama a `begin(sessionId, turn, logicalRoot)`. El handle devuelto expone `capture(path, prior)`: pasa el estado previo como valor o como lector diferido. El lector solo se ejecuta cuando la ruta aún no está registrada, así que el llamador puede leer el archivo mientras esta ruta ocupa su hueco de captura. La primera captura gana; una captura repetida o en paralelo devuelve `recorded: false` y no vuelve a leer el archivo.

Al terminar el turno llama a `seal({ read })`. El lector devuelve el estado actual de una ruta registrada; el diario guarda su SHA-256 como `afterHash`. Ese hash es el detector de conflictos de un undo posterior. Sellar es idempotente, y cada registro de captura se publica de forma atómica con un archivo temporal más un rename.

## Registros de turno

`turns/<n>.json` contiene `{ version, sessionId, root, turn, startedAt, sealedAt?, sealed, limits, entries }`. Cada entrada es `{ path, existedBefore, beforeHash?, mode?, afterHash?, size }`, con separadores `/` relativos a `root`. Los blobs viven en `blobs/<sha256>` y se reutilizan cuando dos turnos guardan el mismo contenido previo. `list` y `read` devuelven un registro sintético con `limits: ["change-journal-corrupt"]` para un archivo de turno malformado o ilegible en vez de lanzar. Un turno abierto (`sealed: false`) nunca se puede deshacer.

Una entrada puede llevar `origin: 'shell-comparison'` cuando se detectó mediante una comparación alrededor de una llamada al shell. La etiqueta no identifica al escritor; los cambios externos simultáneos también pueden aparecer en la comparación. Undo trata como `shell-origin-unknown` cualquier cambio observado por primera vez en esa comparación, salvo que se fuerce: otro escritor pudo modificarlo durante el comando y una ruta nueva podría haberse movido desde una ubicación excluida o externa.

## Línea de tiempo de cambios externos

`createExternalTimeline({ root, maxRecordsPerSession })` mantiene `<raíz>/<sesión>/external/changes-v1.jsonl`, un archivo JSON-lines de solo añadir con los cambios que no hizo ninguna herramienta de archivos; `removeSession` lo borra con la sesión. Nunca modifica un registro de turno, así que no afecta a si un turno se puede deshacer. Cada línea es `{ v: 1, at, kind, source, phase, path?, entry?, beforeHash?, afterHash?, size?, hashSkipped?, turn?, tools?, gap?, reconciled? }`; `kind` es `created`, `modified`, `changed` (existe ahora, estado anterior desconocido), `deleted`, `type-changed` o `gap`. Cada lote empieza en una línea nueva, por lo que una línea truncada por un proceso terminado se omite y se cuenta en `malformed`. En el límite, el último hueco es un `gap` `timeline-full` y se rechazan los siguientes añadidos. `UndoConflict.external` lleva el último registro de una ruta en conflicto.

## Límites

`maxFileBytes` (32 MiB por defecto), `maxFilesPerTurn` (2000) y `maxBytesPerSession` (1 GiB) acotan el diario. Un archivo por encima de los topes de bytes, o un turno que pasa su tope de archivos o de sesión, registra `change-journal-limit` y deja la mutación en su sitio. La asimetría es deliberada: el usuario ya eligió trabajar en un workspace grande, así que una mutación que no se puede capturar debe realizarse igualmente, pero el turno informa que no se puede restaurar por completo. La raíz del diario consume hasta `maxBytesPerSession` por sesión; baja los topes o borra `change-journal/<sessionId>` para recuperar espacio.

## Peticiones de undo

`UndoTurnsRequest` selecciona un sufijo de turnos y decide qué hacer cuando el workspace ya no coincide con ellos:

| Campo | Defecto | Significado |
|---|---|---|
| `fromTurn` | obligatorio | Turno más bajo a deshacer; ese y todos los posteriores registrados se deshacen |
| `dryRun` | `false` | Informa el plan sin escribir nada |
| `force` | `false` | Restaura sobre una ruta que el usuario cambió después del turno |
| `partial` | `false` | Restaura las rutas sin conflicto e informa el resto, en vez de dejar el workspace intacto |
| `allowLimited` | `false` | Selecciona turnos cuyo diario alcanzó un límite de cobertura, restaurando las entradas que conservó |

`partial` y `allowLimited` responden preguntas distintas. `allowLimited` decide si un turno limitado puede seleccionarse; un turno cuyo estado posterior no se pudo leer se rechaza en cualquier caso. `partial` decide cuánto cuesta un conflicto: sin él, cualquier ruta en conflicto deja el workspace intacto y los turnos sin marca de deshecho, así que la petición se puede reintentar; con él, las demás rutas se restauran y los turnos quedan consumidos con `mode: 'partial'` y las rutas en conflicto registradas, así que un reintento informa `already-undone`.

`UndoTurnsReport` devuelve `applied` (rutas restauradas y eliminadas), `conflicts` (cada una con un motivo de este paquete), `skipped` (rutas sin nada que restaurar), `modeRestored` (siempre `false`: la costura del sistema de archivos no expone cambio de permisos), `dryRun`, y `recovered` cuando un plan de recuperación pendiente se ejecutó en lugar de la petición.

## Limitaciones conocidas y trabajo pendiente

<a id="known-limitations-and-deferred-work"></a>

- El diario solo guarda bytes previos para los llamadores que invocan `capture`; los comandos de shell, los subprocesos, los servidores MCP externos y las herramientas de subagente no pasan por la costura del sistema de archivos y no se capturan.
- Solo se registran archivos regulares. La creación de directorios y el borrado recursivo quedan fuera de este formato.
- Una captura registra el modo previo, pero un undo posterior debe respetar igualmente las reglas de permisos de la plataforma al restaurarlo.
- Los blobs direccionados por contenido se deduplican solo por sesión; dos sesiones que toquen el mismo contenido original guardan dos copias.
- La recolección de basura más allá de `removeSession` queda pendiente; los directorios de sesión abandonados no se purgan automáticamente.

<a id="nota-de-desarrollo"></a>
## Nota de desarrollo

`normalizeJournalPath` rechaza rutas absolutas, letras de unidad, componentes vacíos y `..` antes de que una ruta forme parte de un registro. El parseo aplica la misma regla, así que un archivo de turno manipulado se convierte en `change-journal-corrupt` en vez de en un destino de restauración fuera de la raíz lógica.
