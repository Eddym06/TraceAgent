---
description: "Las herramientas read, read_image, write, edit, replace_lines y delete que ve el modelo, para quien compone o depura el acceso de los agentes al sistema de archivos."
kind: "package-reference"
---

# @eddym06/traceagent-tool-fs

[English](README.md) | Español

## Resumen

Usa `ta-tool-fs` para que un modelo lea archivos UTF-8 con números de línea, lea imágenes admitidas, cree o reemplace archivos de forma atómica, aplique ediciones literales, reemplace o borre rangos de líneas y borre archivos. Los resultados tienen tope, y los fallos traen códigos de error estables e instrucciones de recuperación. Añade `ta-fs-observation-policy` cuando las mutaciones deban seguir a una lectura correcta; sin ella siguen siendo atómicas pero incondicionales. La lectura de imágenes exige almacenamiento durable de adjuntos y un modelo enrutado con soporte de imagen. Elige el paquete hermano de descubrimiento para búsquedas con glob o grep.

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

Monta las herramientas después de un backend `ctx.fs` y, para el comportamiento de leer antes de mutar, del plugin de política. El modelo recibe entonces lecturas con números de línea, escrituras atómicas, ediciones, reemplazos de rangos de líneas, borrado de archivos y, con un almacén de adjuntos montado, lectura de imágenes; todo resultado tiene tope, y los fallos llevan códigos estables con instrucciones de recuperación.

### Composición mínima

Un backend, el plugin de política y después las herramientas; el almacén de adjuntos es opcional y habilita `read_image`.

```yaml
- name: '@eddym06/traceagent-fs-local'
- name: '@eddym06/traceagent-fs-observation-policy'
- name: '@eddym06/traceagent-tool-fs'
```

El plugin de política es opcional: sin él las herramientas funcionan contra el proveedor desnudo (escritura, sobrescritura, edición, reemplazo de líneas y borrado incondicionales, sin estado observado). Se espera que un despliegue que carga estas herramientas cargue también el plugin, de modo que el comportamiento sea leer antes de mutar. `read_image` se registra solo mientras haya un servicio durable `ctx.attachments` montado; además, la ejecución se niega en una ruta cuyo modelo exacto no declare entrada de imagen, así que el historial durable de una ruta de texto queda libre de bloques de imagen.

### Las herramientas

| Herramienta | Argumentos | Comportamiento |
|---|---|---|
| `read` | `file_path`, `offset?`, `limit?`, `symbol?`, `fresh?` | Contenido UTF-8 con números de línea y pie de paginación; `offset` empieza en 1 y `limit` tiene por defecto y como máximo el `readLimit` configurado. `symbol` lee una sola declaración mediante el esquema del servicio opcional `lsp`; repetir la lectura de una ventana sin cambios devuelve una nota corta salvo que `fresh` sea true |
| `read_image` | `file_path` | Lee y persiste una fuente PNG/JPEG/WebP/GIF; una ruta sin extensión (incluidas las rutas normalizadas de objetos adjuntos) se identifica por la firma del archivo; la normalización puede reducirla antes de la siguiente petición al modelo, así que el modelo no necesita crear una miniatura |
| `write` | `file_path`, `content` | Crea o reemplaza por completo un archivo; con el plugin de política, sobrescribir exige un `read` previo de la versión sin cambios, crear no |
| `edit` | `file_path`, `old_string`, `new_string`, `replace_all?` | Reemplazo literal que exige una coincidencia única salvo que `replace_all` sea true; con el plugin de política, exige un `read` previo y un archivo sin cambios |
| `replace_lines` | `file_path`, `start_line`, `end_line`, `new_text?`, `expected_text?` | Reemplaza el rango inclusivo de líneas (base 1, como las numera `read`); un `new_text` omitido o vacío borra las líneas, y borrar todas deja un archivo vacío. Un `expected_text` dado debe ser igual a las líneas actuales; si no, no se escribe nada y se devuelven las líneas reales numeradas. Con el plugin de política exige un `read` previo y un archivo sin cambios |
| `delete` | `file_path` | Borra un archivo regular; con el plugin de política, exige un `read` previo y un archivo sin cambios. Se rechazan los directorios y los enlaces simbólicos |

Los nombres de campo van en snake_case para coincidir con Claude Code y con los esquemas de herramientas existentes del harness. Los éxitos devuelven sobres compactos — una ventana de lectura, una referencia de imagen, una confirmación `Created file`/`Updated file`/`Deleted file` o una frase que nombra las líneas reemplazadas — y `write`/`edit`/`replace_lines` derivan metadatos reproducibles de tarjeta de diff para la presentación en la interfaz. Estas tres persisten además los contadores de líneas añadidas y quitadas por archivo para la píldora de resumen del chat.

### Configuración

Todas las claves son opcionales; los valores por defecto son los topes de lectura que se distribuyen.

| Clave | Por defecto | Significado |
|---|---|---|
| `readLimit` | `2000` | Líneas por defecto y máximas que devuelve una llamada a `read` |
| `readMaxLineLength` | `2000` | Caracteres que se conservan por línea antes de truncar |
| `readMaxBytes` | `51200` | Tope en bytes de las líneas seleccionadas por una llamada a `read`; el desborde cierra la ventana con un pie de tope |
| `readStreamMinSize` | `10485760` | Los archivos de este tamaño o mayores (o de tamaño desconocido) se leen en flujo en lugar de cargarse enteros en memoria |
| `readCache` | `true` | Responde a un `read` repetido de una ventana sin cambios con una nota corta en lugar del texto otra vez; `false` también quita el argumento `fresh` |
| `readSharedCacheBytes` | `33554432` | Presupuesto en bytes de los textos completos de archivo que una sesión comparte con sus subagentes: un archivo que uno de ellos ya leyó en la misma versión no se vuelve a leer del backend. `0` desactiva el uso compartido. La nota de ventana sin cambios sigue siendo por sesión |

El [catálogo de configuración](../../../docs/config-catalog.md#eddym06traceagent-tool-fs) generado es la fuente exhaustiva de cada campo aceptado y de su JSDoc.

### Comportamiento de política y sandbox

La autorización de rutas para `read` y `read_image` pertenece por completo a `ctx.fs`; las declaraciones de tipo de medio y las firmas de archivo solo deciden si `read_image` acepta los bytes que devuelve ese backend.

Con el plugin de política montado, las cuatro herramientas que mutan obtienen su guarda de las ranuras de intención `fs/*` — `write` y `replace_lines` de `fs/write-intent`, `edit` y `delete` de `fs/edit-intent` — así que un destino sin leer o una observación obsoleta fallan con `FS_NOT_OBSERVED` o `FS_STALE_VERSION` y una instrucción de recuperación. `replace_lines` nunca crea un archivo: la intención para un archivo sin leer se informa como `FS_NOT_OBSERVED`, y un archivo inexistente como `FS_NOT_FOUND`. Sin plugin de política, `replace_lines` protege su ciclo leer-empalmar-escribir con la versión que acaba de observar, así que un cambio hecho entremedias falla como `FS_STALE_VERSION` en lugar de perderse. Bajo un backend que confina (`fs-sandbox`), las cuatro herramientas que mutan anuncian además `sandbox_permissions` y `justification`; una mutación denegada devuelve el marcador `[sandbox: file access denied under <mode> mode]` con la pista de escalada en el mismo turno, y un reintento aprobado puede aplicar un modo estrictamente más amplio a esa única llamada.

### Mutaciones validadas

Cuando el despliegue configura comprobaciones de [edit-validation](../../guard/edit-validation/README.md) — y [execution-safety](../../guard/execution-safety/README.md) está montado para deshacerlas — `write`, `edit`, `replace_lines` y `delete` ejecutan las comprobaciones después de que cambie el archivo y antes de informar el resultado. Una comprobación que falla restaura el contenido previo del archivo (o el archivo borrado) y la llamada falla con el nombre, el código de salida y la salida de la comprobación; un `write` que creó el archivo lo elimina, de modo que nada de lo que se rechazó sobrevive.

Es la misma ruta que recorren `multi_file_edit` y `ast_replace`, así que un cambio de un solo archivo recibe la misma garantía que uno de varios: un cambio validado se publica entero o no se publica.

Ambos servicios se leen con `ctx.get()`, así que una composición que no monta ninguno conserva el comportamiento simple e incondicional — una llamada al proveedor, sin instantánea, sin lectura extra. La validación necesita ambos, porque una comprobación que falla sin transacción solo podría informar de una rotura que nadie puede deshacer.

### Fallos y recuperación

Los fallos se normalizan como `Error: <message>` con un código estructurado conservado para quien llama. Los mensajes estables incluyen `file_path must be a non-empty string`, `limit must be less than or equal to <max>`, `cannot read "<path>": not found`, `cannot read "<path>": not a regular file` y la negativa de ruta de imagen `cannot read "<path>" as an image: model "<model>" does not declare image input; switch to an image-capable model to read images`. `FS_NOT_OBSERVED` se normaliza a `cannot modify "<path>": file has not been read — read the file, then retry`, con independencia de si lo rechazó la política o el proveedor; `FS_STALE_VERSION` conserva el motivo del proveedor y añade `— re-read the file, then retry`. Cuando la relectura confirma la ausencia, `edit`, `replace_lines` y `delete` informan `FS_NOT_FOUND` en lugar de repetir un remedio obsoleto, mientras que `write` usa creación protegida. `replace_lines` añade `start_line must be a positive integer`, `end_line must be an integer greater than or equal to start_line`, `start_line <n> is beyond the end of the file (<total> lines)`, `end_line <n> is beyond the end of the file (<total> lines)` y `expected_text does not match line(s) <range>; the current lines are:` seguido de esas líneas como `<number>: <text>`. `delete` deja pasar `cannot remove "<path>": file no longer exists` y `cannot remove "<path>": not a regular file` del proveedor.

-----

<a id="entender-la-implementación"></a>
## Entender la implementación

<details>
<summary>Detalles de implementación — haz clic para expandir</summary>

Esta sección explica las decisiones de diseño de la suite de herramientas y señala el código que las realiza; el comportamiento observable está cubierto por completo en [Usar este paquete](#usar-este-paquete).

### Concepto de diseño

Las herramientas son el ejecutor; la política es una puerta de eventos. Las herramientas no inyectan ningún servicio de política ni inspeccionan ninguna caché: cada mutación pide su guarda a la ranura única de intención mediante `ctx.waterfall`, y cada operación emite `fs/observed` solo después de tener éxito. Las lecturas hacen exactamente un `stat` al proveedor (enrutado por tipo y tamaño más la versión observada); `write`, `edit` y `delete` no hacen ninguno, porque la guarda viene de la ranura de intención y el proveedor la vuelve a comprobar bajo su cerrojo. `replace_lines` es la excepción: debe leer el archivo para empalmarlo, así que paga además un `stat` y un `readText`, y la versión del `stat` pasa a ser su guarda cuando ninguna política la aporta.

`replace_lines` conserva el terminador propio de cada línea. Las líneas nuevas toman el terminador dominante del archivo (CRLF solo cuando más líneas acaban en CRLF que en LF), la última línea nueva hereda el terminador de la última línea reemplazada, y borrar una última línea sin terminador quita también el terminador de la línea anterior. Un archivo sin salto de línea final se queda sin él, y en un archivo con terminadores mezclados solo cambian las líneas del rango.

### Mapa de fuentes

| Archivo | Función |
|---|---|
| [`src/index.ts`](src/index.ts) | Entrada del plugin: `Config`, composición de herramientas, puerta de adjuntos de `read_image` |
| [`src/read.ts`](src/read.ts) | Ejecutor de `read`: un stat, ventana por símbolo, respuesta de ventana sin cambios, decisión de flujo, construcción de ventana, observación |
| [`src/read-cache.ts`](src/read-cache.ts) | Memoria por sesión de las ventanas leídas que confirma el registro de la sesión; se olvida al compactar o podar |
| [`src/read-shared.ts`](src/read-shared.ts) | Textos de archivo compartidos por un árbol de sesiones (una sesión raíz y sus subagentes), por destino y versión, con límite de bytes y desalojo del menos usado |
| [`src/read-symbol.ts`](src/read-symbol.ts) | Del nombre de una declaración a su ventana de líneas mediante el esquema opcional de `lsp` |
| [`src/read-image.ts`](src/read-image.ts) | Ejecutor de `read_image`: puertas de ruta y tipo de medio, bytes acotados, guardado del adjunto |
| [`src/write.ts`](src/write.ts) | Ejecutor de `write`: cascada de intención, escritura atómica, observación |
| [`src/edit.ts`](src/edit.ts) | Ejecutor de `edit`: cascada de intención, edición literal, observación |
| [`src/replace-lines.ts`](src/replace-lines.ts) | Ejecutor de `replace_lines` y empalme puro de líneas: terminadores, comprobaciones de rango y de `expected_text` |
| [`src/delete.ts`](src/delete.ts) | Ejecutor de `delete`: cascada de intención de edición, borrado de un solo archivo, observación de ausencia |
| [`src/mutation.ts`](src/mutation.ts) | La ruta de mutación validada que comparten las cuatro herramientas que mutan: puerta opcional de comprobaciones y reversión |
| [`src/read-render.ts`](src/read-render.ts) | Ventanas y formato de sobres sin dependencia de Cordis |
| [`src/sandbox.ts`](src/sandbox.ts) | API de escalada compartida por las herramientas que mutan: resolución de política y mapeo del marcador de denegación |
| [`src/error.ts`](src/error.ts) | Diagnósticos estables, para el modelo, de los fallos de mutación protegida |

### Flujo por herramienta

Las seis herramientas comparten una misma forma de flujo: resolver la ruta con el cwd de la sesión que llama, ejecutar la puerta aplicable, realizar una mutación o lectura del proveedor y emitir `fs/observed` solo tras el éxito (`delete` registra `absent`). `read` y `read_image` pagan un `stat` para enrutar por tipo y tamaño; `write`, `edit` y `delete` no pagan ninguno porque su guarda viene de la ranura de intención, y los fallos del proveedor salen como resultados `FsError` tipados. Los ejecutores de cada herramienta viven en `src/read.ts`, `src/read-image.ts`, `src/write.ts`, `src/edit.ts`, `src/replace-lines.ts` y `src/delete.ts`.

Las cuatro herramientas que mutan encaminan su llamada al proveedor por `runMutation`, que añade la puerta de validación cuando el despliegue configuró una. Con la validación inactiva es un paso directo, así que el flujo anterior no cambia; con ella activa, la llamada ocurre dentro de una transacción y las comprobaciones deciden si se confirma.

### Observación y concurrencia

`fs/observed` se dispara tras el éxito de la operación mediante un `ctx.emit` simple; por contrato un oyente es un registrador síncrono y solo con efectos secundarios, así que la observación asíncrona o falible no tiene cabida en este evento. `read` opta por la planificación concurrente porque su única mutación es el registrador síncrono de versión; las carreras del registrador fallan cerradas cuando una mutación posterior vuelve a comprobar la versión bajo el cerrojo de su destino, y toda herramienta que muta sigue siendo exclusiva.

El diario que respalda el undo de las sesiones que se ejecutan en el lugar escucha `fs/before-mutate`, que el proveedor emite antes de cada `writeText`, `editText` y `remove`. `replace_lines` y `delete` no necesitan por tanto código propio para el diario; la política de checkpoints clasifica ambas como `fs-tracked`.

</details>

-----

<a id="más-exploración"></a>
## Más exploración

Lee estas páginas cuando el contrato a nivel de paquete no baste. Van de las herramientas al contrato, los backends y la política con los que se componen.

- [Subsistema de sistema de archivos](../../../docs/subsystems/filesystem.md) — contrato exhaustivo del proveedor, eventos de política y taxonomía de errores.
- [ta-fs](../fs/README.md) — el contrato de `ctx.fs` que consumen estas herramientas.
- [fs-local](../fs-local/README.md) — el backend del sistema de archivos del host contra el que corren estas herramientas.
- [fs-sandbox](../fs-sandbox/README.md) — el backend que aplica el sandbox y añade los campos de escalada.
- [fs-observation-policy](../fs-observation-policy/README.md) — el plugin de política que protege las mutaciones mediante los eventos `fs/*`.
- [Catálogo de herramientas generado](../../../docs/tool-catalog.md#eddym06traceagent-tool-fs) — los esquemas exhaustivos que registra este paquete.

-----

<a id="experiencia-del-modelo"></a>
## Experiencia del modelo

### Prompt de sistema

#### Qué ve el modelo

Al ensamblar, cada sección de guía comprueba `ctx.tools.get(name, scope)` y se muestra solo mientras su herramienta es visible para ese agente. Los párrafos de write y replace_lines recomiendan edit solo mientras edit es visible. El texto de abajo no cambia cuando las cinco herramientas están disponibles; las restricciones, su retirada y los cambios de registro surten efecto en el siguiente ensamblado. La misma comprobación sirve para las restricciones directas del agente y para el `toolFilter` de subagentes, incluidas las capacidades PTC detrás de `run_code`. Las frases de leer antes de mutar en write/edit describen la política de observación, no la obligación de invocar la herramienta llamada `read`. Permanecen cuando `read` está oculta: la política sigue protegiendo las mutaciones, y otra operación que observe, como `str_replace_editor` con `command: view`, puede establecer la misma observación del archivo. La visibilidad de las herramientas no desactiva esa precondición. Cuando hay comprobaciones de validación configuradas, los párrafos de write, edit, replace_lines y delete añaden cada uno una frase que nombra las comprobaciones y declara que un éxito informado ya las superó. La última frase de la guía de read solo aparece mientras `readCache` está activo.

##### Guía de read

```markdown
Use the read tool — not shell commands like cat — to inspect text files. Results include line numbers. Use offset and limit to continue reading large files, or symbol to read one function, class, or method by name. Reading the same lines again while the file is unchanged returns a short note instead of the text, because the earlier result is still in the conversation.
```

##### Guía de write

```markdown
Use the write tool to create files or completely replace file contents. Existing files are overwritten, so read an existing file first (the default fs-observation-policy requires it) and prefer edit for targeted changes.
```

##### Guía de edit

```markdown
Use the edit tool for targeted changes to existing UTF-8 text files. It replaces literal old_string with new_string; by default old_string must appear exactly once. If old_string appears multiple times, provide a more specific old_string or set replace_all to true. Read the file first (the default fs-observation-policy requires it), unless you just created or edited it in this session.
```

##### Guía de replace_lines

```markdown
Use the replace_lines tool to replace or delete whole lines of an existing UTF-8 text file when you already know their 1-based line numbers, both ends inclusive, as read shows them. An empty new_text deletes the lines. Pass expected_text with the current lines so a wrong range fails instead of overwriting other code. Line numbers move after every change, so read again before the next call. Read the file first (the default fs-observation-policy requires it), unless you just created or edited it in this session. Prefer edit when the change is easier to locate by its text.
```

##### Guía de delete

```markdown
Use the delete tool to remove one whole file instead of a shell command such as rm. It never deletes directories or symbolic links. Read the file first (the default fs-observation-policy requires it), unless you just created or edited it in this session.
```

#### Efecto en tokens

El coste de la guía sigue a las herramientas visibles y a sus recomendaciones cruzadas aplicables.

#### Efecto en la caché KV

Estable en el prefijo mientras no cambien el conjunto de herramientas visibles, el alcance del plugin ni el texto de la guía. Las restricciones o los cambios de ciclo de vida de los plugins pueden invalidar la reutilización desde la primera sección cambiada.

### Esquemas de herramientas

#### Qué ve el modelo

El modelo ve los [esquemas de `read`, `read_image`, `write`, `edit`, `replace_lines` y `delete`](../../../docs/tool-catalog.md#eddym06traceagent-tool-fs) generados, con argumentos en snake_case. La herramienta de imagen aparece solo mientras haya un almacén durable de adjuntos montado; su esquema no depende de la ruta, y la puerta estricta rechaza en la ejecución. Las restricciones con alcance pueden retirar cualquier definición para un agente.

#### Efecto en tokens

Coste fijo de esquema en cada petición de esa vista de herramientas.

#### Efecto en la caché KV

Estable en el prefijo mientras no cambien las definiciones visibles ni su orden. El ciclo de vida del registro o las restricciones con alcance pueden invalidar la reutilización desde el primer token de esquema cambiado.

### Resultado de lectura

#### Qué ve el modelo

Una lectura correcta es exactamente `<path><displayPath></path>`, salto de línea, `<type>file</type>`, salto de línea, `<content>`, las líneas numeradas como `<lineNumber>: <text>`, una línea en blanco, un pie y `</content>`. El pie es exactamente `(Output capped. Showing lines <start>-<end>. Use offset=<next> to continue.)`, `(Showing lines <start>-<end> of <total>. Use offset=<next> to continue.)` o `(End of file - total <total> lines)`. Una línea larga termina exactamente en `... (line truncated to <max> chars)`. Cuando `symbol` nombra una declaración que también existe en otra parte del archivo, una línea tras el pie indica dónde empiezan las demás. Repetir la lectura de una ventana que el modelo ya vio, con la misma versión del archivo y en la misma sesión, devuelve exactamente `<path><displayPath></path>`, salto de línea, `<type>file</type>`, salto de línea, `<unchanged>`, salto de línea, una frase que dice qué líneas no cambiaron y que `fresh: true` las vuelve a mostrar, salto de línea, `</unchanged>`. Una ventana cuenta como vista solo cuando su resultado queda registrado con exactamente el texto que produjo la lectura, y cualquier compactación o poda olvida la sesión; las lecturas hechas dentro de `run_code` ni usan ni alimentan esta memoria. Los subagentes no comparten esta memoria, porque nunca vieron los resultados del padre; solo comparten los textos de archivo de `readSharedCacheBytes`, que cambian cuántas veces se lee el backend, no lo que ve el modelo. Una lectura de un archivo inexistente sigue devolviendo `FS_NOT_FOUND`, pero registra la ausencia confirmada para la sesión que llama; tras releer un archivo borrado desde fuera, un `write` reintentado puede recrearlo de forma segura mediante la guarda de no reemplazo del proveedor.

#### Efecto en tokens

La salida de lectura está acotada por `readLimit`, `readMaxLineLength` y `readMaxBytes`; la llamada y el resultado retenidos se reenvían hasta la compactación.

#### Efecto en la caché KV

Solo añade al final; el contenido recién visible va después del prefijo reutilizable de la petición y no invalida entradas existentes de la caché KV.

### Resultado de lectura de imagen

#### Qué ve el modelo

Un `read_image` correcto devuelve `<path><displayPath></path>`, `<type>image</type>` y un sobre `<content>` que nombra el tipo de medio, las dimensiones normalizadas y el tamaño en bytes, seguido de la propia imagen como bloque de imagen nativo. El resultado se registra con su referencia durable antes de la siguiente petición al modelo.

#### Efecto en tokens

La imagen se factura en cada petición posterior hasta la compactación. Cada llamada está acotada de forma independiente por `maxImageBytes`/`maxImagePixels`/`maxImageDimension` del almacén de adjuntos; las llamadas correctas repetidas acumulan historial, y el direccionamiento por contenido solo deduplica los bytes almacenados, no el coste en tokens por petición.

#### Efecto en la caché KV

Solo añade al final; el contenido recién visible va después del prefijo reutilizable de la petición y no invalida entradas existentes de la caché KV.

### Resultados de write, edit, replace_lines y delete

#### Qué ve el modelo

Write devuelve el sobre exacto de cinco líneas `<path><displayPath></path>`, `<type>file</type>`, `<content>`, `Created file` o `Updated file`, y `</content>`; delete devuelve el mismo sobre con `Deleted file`. Edit devuelve exactamente `The file <displayPath> has been updated successfully.` o, con `replace_all`, `The file <displayPath> has been updated. All occurrences were successfully replaced.` Replace_lines devuelve `The file <displayPath> has been updated: replaced line(s) <range> with <n> line(s).` o `... deleted line(s) <range>.`, seguido de `Line numbers after line <end> moved by <±delta>.` solo cuando cambió la cantidad de líneas. El texto completo de la escritura o del reemplazo permanece en los argumentos de la llamada a la herramienta del asistente.

#### Efecto en tokens

El texto de éxito es pequeño, pero los argumentos de mutación grandes y cualquier resultado se reenvían hasta la compactación.

#### Efecto en la caché KV

Solo añade al final; el contenido recién visible va después del prefijo reutilizable de la petición y no invalida entradas existentes de la caché KV.

### Errores de herramienta

#### Qué ve el modelo

Los fallos se normalizan como `Error: <message>`. Los mensajes estables de validación y lectura de este paquete son `file_path must be a non-empty string`, `limit must be less than or equal to <max>`, `old_string must be a non-empty string`, `old_string and new_string must differ`, `cannot read "<path>": not found`, `cannot read "<path>": not a regular file`, `offset <offset> is out of range for "<path>" (<total> lines)`, `cannot read "<path>": the <ext> extension does not declare a supported image format; read_image accepts PNG/JPEG/WebP/GIF files, including extension-less files in those formats`, `cannot read "<path>": the file content is not a supported image format; read_image accepts PNG/JPEG/WebP/GIF`, `cannot read "<path>": the bytes do not decode as a supported PNG/JPEG/WebP/GIF image; the file may be truncated or corrupt`, `cannot read "<path>" as an image: model "<model>" does not declare image input; switch to an image-capable model to read images` y el remedio de discrepancia `cannot read "<path>": the <ext> extension declares <type>, but the bytes use a different image format; rename the file to match its actual format if it is PNG/JPEG/WebP/GIF, or convert it to one of those formats` (una discrepancia sin extensión informa `cannot read "<path>": the file signature claims <type>, but the bytes decode as a different image format; the file may be corrupt`). Una conversión fallida de 16 bits informa `cannot read "<path>": the 16-bit PNG could not be converted to the normalized 8-bit sRGB form; convert it to an 8-bit PNG/JPEG/WebP and retry`. Las plantillas de proveedor y de política se citan en sus README. El envoltorio de errores para el modelo normaliza toda fuente de `FS_NOT_OBSERVED` a `cannot modify "<path>": file has not been read — read the file, then retry`; `FS_STALE_VERSION` conserva el motivo del proveedor y añade `— re-read the file, then retry`. Ambos conservan el código de error estructurado y la causa original. Cuando esa relectura confirma la ausencia, `edit`, `replace_lines` y `delete` informan `FS_NOT_FOUND` en lugar de repetir un remedio obsoleto, mientras que `write` usa creación protegida. Replace_lines añade `start_line must be a positive integer`, `end_line must be an integer greater than or equal to start_line`, `start_line <n> is beyond the end of the file (<total> lines)`, `end_line <n> is beyond the end of the file (<total> lines)` y `expected_text does not match line(s) <range>; the current lines are:` seguido de las líneas reales como `<number>: <text>`. Delete deja pasar `cannot remove "<path>": file no longer exists` y `cannot remove "<path>": not a regular file` del proveedor.

#### Efecto en tokens

Solo una llamada que falla añade estos tokens retenidos.

#### Efecto en la caché KV

Solo añade al final; el contenido recién visible va después del prefijo reutilizable de la petición y no invalida entradas existentes de la caché KV.

## Limitaciones conocidas y trabajo pendiente

<a id="limitaciones-conocidas-y-trabajo-pendiente"></a>

Estos límites definen cuándo la suite de herramientas encaja mal o necesita cuidado operativo especial. Son restricciones actuales del paquete, no una comparación general de sistemas de archivos ni una lista de tareas.

- **No se distribuye ningún listado de directorios para el modelo** — `ctx.fs.listDir` sirve a código de proveedor como el descubrimiento de skills, mientras que el paquete hermano `ta-tool-fs-search` aporta `glob` y `grep` basados en ripgrep en lugar de ampliar la costura del sistema de archivos.
- **`read` maneja solo archivos de texto UTF-8** — las imágenes usan la herramienta aparte `read_image`; PDF, audio y vídeo siguen pendientes. Un destino que sea directorio es `FS_NOT_REGULAR_FILE`.
- **Tipo de medio declarado por la extensión** — la extensión selecciona el tipo declarado y la validación por bytes mágicos del almacén de adjuntos sigue siendo la autoridad; una imagen bien formada con extensión errónea se rechaza con el remedio de renombrar en lugar de detectarse por contenido. Solo una ruta sin extensión se identifica por la firma del archivo.
- **Las rutas de objeto vuelven a pasar por la admisión de fuentes** — `read_image` sobre un objeto adjunto normalizado readmite sus bytes como una fuente nueva, así que un despliegue cuyos `maxImageBytes`/`maxMessageImageBytes` queden por debajo del presupuesto de bytes de imagen normalizada puede rechazar una ruta de objeto que `ctx.attachments.readImage` aún sirve; los valores por defecto mantienen el presupuesto normalizado (4 MiB) muy por debajo de los topes de la fuente (20 MiB).
- **La vista previa de imagen en línea depende de la composición de la interfaz** — la tarjeta del resultado de herramienta dibuja la imagen mediante la ranura `tool.call.images` del navegador, que rellena el plugin de presentación de adjuntos; una interfaz sin ese plugin muestra en su lugar el texto del sobre del resultado.
- **No hay herramienta de región de adjunto** — un agente puede recortar una imagen con otra herramienta disponible cuando tiene una ruta de archivo; una imagen pegada o arrastrada sin ruta no puede releerse a mayor resolución.
- **`delete` solo borra archivos** — no hay borrado recursivo ni de directorios, y un enlace simbólico, vivo o colgante, se rechaza como tal sin tocar el enlace ni el archivo al que apunta; borra ese archivo por su propia ruta. El sandbox acota la ruta ya resuelta.
- **`replace_lines` direcciona líneas, no texto** — los números cambian tras cada modificación, un número obsoleto sobrescribe lo que haya ahora en esa posición salvo que se aporte `expected_text`, y el archivo entero se lee en memoria para el empalme.
- **Sin superficie de timeout** — `read`/`write`/`edit`/`replace_lines`/`delete` no aceptan argumento de timeout ni declaran presupuesto de tiempo; la cancelación viaja solo por `exec.signal` ([motivación del proveedor](../README.md)).

<a id="nota-de-desarrollo"></a>
### Nota de desarrollo

<details>
<summary>Contexto de trabajo para mantenedores — haz clic para expandir</summary>

Ninguna.

</details>

**Invariante de ejecución:** no se publica ningún compañero. Este adaptador para el modelo no tiene un flujo de ciclo de vida independiente; las relaciones de ejecución pertenecen a la costura de capacidad a la que llama.
