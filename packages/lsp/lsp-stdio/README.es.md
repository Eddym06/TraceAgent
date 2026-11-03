---
description: "El proveedor stdio de servidores de lenguaje para ctx.lsp: comandos de servidor configurados, asignación de extensiones y consultas acotadas con apertura transitoria, para quien compone navegación de código local."
kind: "package-reference"
---

# @eddym06/traceagent-lsp-stdio

[English](README.md) | Español

## Resumen

Usa `dsh-lsp-stdio` para dar a los agentes definiciones, referencias, implementaciones, hover, esquemas de archivo y diagnósticos desde servidores de lenguaje locales configurados explícitamente. Asigna extensiones de archivo a identificadores de lenguaje, inicia un servidor por espacio de trabajo bajo demanda y lee cada archivo consultado de nuevo, sin conservar estado de documentos entre consultas. Los procesos de los servidores y las lecturas de código fuente comparten el entorno de sistema de archivos y subprocesos montado. El paquete no instala servidores ni aporta un sandbox: cada despliegue provee los comandos, las asignaciones y cualquier confinamiento necesario. Las consultas se serializan por servidor y espacio de trabajo, mientras que espacios de trabajo distintos pueden ejecutarse en paralelo.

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

Monta este proveedor cuando un despliegue tenga servidores de lenguaje locales, por ejemplo `typescript-language-server`, y quiera que el arnés navegue el código a través de ellos. Necesita proveedores de sistema de archivos y de subprocesos para el mismo mundo de ejecución, además de la costura `dsh-lsp` y, para el acceso del modelo, `dsh-tool-lsp`.

### Configuración mínima

El registro `servers` asigna cada id de proveedor estable a un comando de servidor. El proveedor resuelve cada ejecutable al cargar, después de depurar credenciales, así que una entrada incorrecta impide registrar cualquier proveedor; los procesos se lanzan de forma perezosa en la primera consulta que coincida.

```yaml
- name: '@eddym06/traceagent-fs-local'
- name: '@eddym06/traceagent-subprocess-local'
- name: '@eddym06/traceagent-lsp'
- name: '@eddym06/traceagent-lsp-stdio'
  config:
    servers:
      typescript:
        command: typescript-language-server
        args: ['--stdio']
        extensionToLanguage:
          '.ts': typescript
- name: '@eddym06/traceagent-tool-lsp'
```

| Campo | Valor por defecto | Significado |
|---|---|---|
| `command` | obligatorio | Ejecutable que se lanza: ruta absoluta, o resuelto en el PATH del hijo al cargar; se lanza sin shell |
| `extensionToLanguage` | obligatorio | Extensión en minúsculas con punto inicial → id de lenguaje LSP (p. ej. `{ '.ts': 'typescript' }`) |
| `args` | `[]` | Argumentos pasados al ejecutable |
| `env` | `{}` | Variables de entorno extra mezcladas sobre el entorno ambiente depurado de credenciales; las variables que coinciden con `KEY`/`PASSWORD`/`SECRET`/`TOKEN` y todos los nombres `DSH_*` no se reenvían |
| `initializationOptions` | `null` | Opciones estáticas de `initialize` reenviadas al servidor |
| `configuration` | `null` | Respuesta estática a cada elemento de `workspace/configuration` |
| `maxMessageBytes` | `16000000` | Mayor mensaje enmarcado individual aceptado del servidor |
| `maxStderrBytes` | `1000000` | Mayor cola de stderr conservada para diagnóstico |
| `maxDocumentBytes` | `4000000` | Mayor archivo de código que este host abre |
| `shutdownTimeoutMs` | `5000` | Presupuesto del `shutdown`/`exit` ordenado antes de escalar |
| `killGraceMs` | `2000` | Gracia de cancelación de petición y de escalado SIGTERM→SIGKILL |
| `pushDiagnosticsQuietMs` | `500` | `getDiagnostics` en un servidor sin diagnósticos pull: silencio tras el último `textDocument/publishDiagnostics` del archivo que termina la espera |
| `pushDiagnosticsTimeoutMs` | `5000` | `getDiagnostics` en un servidor sin diagnósticos pull: espera total máxima de una publicación; si no llega ninguna a tiempo, el resultado es una lista vacía |

`servers` debe contener al menos una entrada con ids no vacíos; los presupuestos de tiempo (incluidas las dos ventanas de diagnósticos push) deben ser enteros positivos dentro del rango de temporizadores de Node, y los límites de bytes deben ser positivos. El [catálogo de configuración](../../../docs/config-catalog.md#eddym06traceagent-lsp-stdio) generado es la fuente exhaustiva de todos los campos aceptados.

### Qué hace una consulta

En la primera consulta de un espacio de trabajo, el proveedor lanza un proceso de servidor para ese espacio y lo mantiene en el grupo. Cada consulta lee el código actual mediante `ctx.fs`, lo abre en el servidor (`textDocument/didOpen`), ejecuta la operación pedida y lo cierra, de modo que el servidor siempre ve el texto actual y no persiste estado de documentos entre llamadas. Las consultas a un servidor y espacio de trabajo se ejecutan una a una; los espacios distintos corren en paralelo. Si el proceso del grupo falla antes o durante una consulta de solo lectura, el proveedor la reintenta una vez en un proceso nuevo.

### Diagnósticos de servidores que solo empujan

`getDiagnostics` usa la petición pull `textDocument/diagnostic` cuando el servidor anuncia `diagnosticProvider`. Los servidores que no lo hacen, como `typescript-language-server`, solo envían notificaciones `textDocument/publishDiagnostics` después de `didOpen`; para ellos el proveedor escucha las notificaciones del archivo abierto y devuelve la última, con el mismo formato de resultado que el camino pull. Empieza a escuchar antes de `didOpen`, considera definitiva una publicación cuando el servidor guarda silencio durante `pushDiagnosticsQuietMs` (los servidores suelen publicar primero los errores sintácticos y después los semánticos) y se detiene tras `pushDiagnosticsTimeoutMs` en total. Si no se publica nada antes de que termine el presupuesto total, el resultado es una lista de diagnósticos vacía, no un error, así que la solución ante una primera carga lenta del proyecto es subir el presupuesto. Las notificaciones de otros archivos se ignoran, y un servidor que falla o una consulta abortada terminan la espera con el fallo o el aborto. Solo son visibles las publicaciones que el servidor decide enviar: `typescript-language-server` informa de declaraciones de nivel superior sin usar únicamente en archivos que son módulos (contienen un `import` o un `export`).

### Éxito y fallos observables

Una navegación correcta devuelve ubicaciones normalizadas, y hover devuelve texto normalizado o un aviso de que no hay hover; los resultados vacíos son respuestas correctas sin resultado. La consulta falla cuando el servidor no admite la operación (`getDiagnostics` es la excepción: recurre a diagnósticos push) o la sincronización transitoria de apertura/cierre (`LSP_UNSUPPORTED_OPERATION`), cuando el código fuente falta, no es un archivo regular, no es UTF-8, es demasiado grande o queda fuera del espacio de trabajo canónico (se rechaza antes de iniciar el servidor), o cuando el servidor devuelve una carga mal formada (`LSP_MALFORMED_RESPONSE`). Un arnés terminado a la fuerza deja los servidores en ejecución hasta que terminen por sí solos: el apagado ordenado solo ocurre al liberar el servicio.

### Límite de seguridad

Este proveedor confía en el servidor configurado y no añade confinamiento de sandbox; el servidor recibe la autoridad de sistema de archivos y procesos del mundo de ejecución montado. Rechaza antes de iniciar el servidor los códigos fuente de consulta que faltan, no son archivos regulares, no son UTF-8, son demasiado grandes o quedan canónicamente fuera del espacio de trabajo. Las ubicaciones del resultado pueden apuntar fuera del espacio de trabajo, pero una ruta externa nunca puede convertirse en código fuente de consulta. Monta proveedores de sistema de archivos y de subprocesos para el mismo mundo de ejecución: una composición con mundos separados no es válida.

-----

<a id="entender-la-implementación"></a>
## Entender la implementación

<details>
<summary>Detalles de la implementación: haz clic para expandir</summary>

Esta sección explica las decisiones de diseño del proveedor y dónde las realiza el código; el comportamiento observable está en [Usar este paquete](#usar-este-paquete).

### Filosofía de diseño

- **Host genérico, no un catálogo.** Los despliegues configuran comandos y asignaciones de forma explícita; los preajustes pertenecen a las superposiciones de `cordis.yml`, no a este paquete.
- **Apertura transitoria por compatibilidad.** Cada consulta ejecuta `didOpen` (versión 1, texto completo) → petición → `didClose`, así que el servidor siempre ve los bytes actuales y la primera versión no necesita `didChange`, caché de contenido ni LRU de documentos.
- **Leer antes de lanzar.** El código fuente se resuelve, se contiene y se acota en bytes dentro de la cola del espacio de trabajo antes de crear ningún proceso, de modo que una consulta en cola ve los bytes actuales cuando le llega el turno y un código inválido no puede dejar un proceso inactivo en el grupo.
- **Un proceso agrupado por espacio de trabajo canónico.** Las instancias se unifican por `(id de servidor, destino canónico del espacio de trabajo)`; un fallo de transporte reintenta la consulta de solo lectura una vez en un proceso nuevo tras esperar la liberación.
- **Serialización por espacio de trabajo.** Una cola abortable por espacio de trabajo serializa los ciclos lectura de código/apertura/consulta/cierre; los espacios distintos corren en paralelo, y una cancelación que no logra detener un servidor termina solo esa instancia.
- **Apagado acotado.** El `shutdown`/`exit` ordenado escala mediante el procedimiento de terminación de rango gestionado del proveedor de subprocesos; la quiescencia se confirma esperando todo ese rango, no el resultado de la petición de terminación.
- **Emparejamiento con el mundo de ejecución.** Los servidores se lanzan mediante `ctx.subprocess` con `processId: null` (otra máquina o espacio de PIDs no debe vigilar al arnés), el código se lee mediante `ctx.fs` y no se emite ningún evento `fs/observed`: solo el resultado LSP es visible para el modelo.
- **Los diagnósticos push se acotan por consulta.** El recolector se suscribe a la conexión antes de `didOpen`, vive solo mientras dura la consulta y se libera en el bloque `finally`, así que ningún temporizador ni oyente sobrevive a la consulta.

### Mapa del código fuente

| Archivo | Función |
|---|---|
| [`src/index.ts`](src/index.ts) | Entrada del plugin: esquema de configuración, resolución de ejecutables, registro de proveedores, agrupación de procesos |
| [`src/host.ts`](src/host.ts) | Canonicalización del espacio de trabajo y lecturas acotadas de código mediante `ctx.fs` |
| [`src/instance.ts`](src/instance.ts) | Un proceso de servidor: negociación de inicialización, consultas transitorias serializadas, apagado acotado |
| [`src/connection.ts`](src/connection.ts) | Punto JSON-RPC: correlación de ids, peticiones salientes, peticiones entrantes del servidor, suscripciones a notificaciones y fallos, límite de stderr |
| [`src/push-diagnostics.ts`](src/push-diagnostics.ts) | Alternativa de diagnósticos push: recolector por consulta de `publishDiagnostics` con ventana de silencio y presupuesto total |
| [`src/framing.ts`](src/framing.ts) | Enmarcado `Content-Length` y un decodificador acotado |
| [`src/protocol.ts`](src/protocol.ts) | Subconjunto de tipos del protocolo: capacidades, ubicaciones, hover, sincronización de documentos |
| [`src/translate.ts`](src/translate.ts) | Comprobaciones de capacidades, negociación UTF-16, normalización de `Location`/`LocationLink`/hover |
| [`src/abort.ts`](src/abort.ts) | Utilidades de cancelación que fusionan las señales del llamante y de la liberación |
| — | No se publica ningún complemento de invariantes en tiempo de ejecución; los grupos de procesos y las colas por espacio de trabajo son estado privado de la implementación, y este proveedor no publica ningún flujo de eventos de ciclo de vida independiente ni instantánea enumerable. |

### Comportamiento del protocolo

La inicialización anuncia posiciones UTF-16, carpetas de trabajo y configuración, hover en markdown/texto plano y soporte de enlaces para definición e implementación, sin registro dinámico; las capacidades devueltas por el servidor son la autoridad. Un `positionEncoding` omitido por el servidor equivale a `utf-16`; cualquier otro valor hace fallar la consulta. El cliente responde `workspace/configuration` desde la configuración estática, acepta las peticiones de gestión del ciclo de vida y rechaza `workspace/applyEdit`: nunca aplica ediciones ni ejecuta comandos. La navegación asigna `Location` directamente y `LocationLink` desde `targetUri` más `targetSelectionRange`; la normalización de hover acepta las formas `MarkupContent` y `MarkedString`, conserva los valores de cadena, muestra los valores con lenguaje como código delimitado y une las listas con una línea en blanco. Los resultados ausentes, los rangos o posiciones mal formados y las codificaciones de hover mal formadas fallan como errores estructurados `LSP_MALFORMED_RESPONSE`. El cliente también anuncia soporte de `textDocument.publishDiagnostics`, sin el cual `typescript-language-server` no publica nada; el recolector de diagnósticos push compara los URI publicados con el archivo abierto ignorando la codificación porcentual y la capitalización de la letra de unidad, porque ese servidor los recodifica (`file:///c%3A/...`).

</details>

-----

<a id="más-exploración"></a>
## Más exploración

Lee estas páginas cuando el contrato a nivel de paquete no baste. Van del modelo de navegación compartido a la costura y a la herramienta.

- [Subsistema de navegación LSP](../../../docs/subsystems/lsp.md): operaciones, coordenadas, peticiones y resultados, y códigos de `LspError`.
- [dsh-lsp](../lsp/README.md): la costura contra la que se registra este proveedor.
- [dsh-tool-lsp](../tool-lsp/README.md): la herramienta para el modelo sobre la costura.
- [Mapa del grupo lsp](../README.md): la familia de tres paquetes y su documentación relacionada.

-----

<a id="experiencia-del-modelo"></a>
## Experiencia del modelo

De forma indirecta, mediante `dsh-tool-lsp`, que expone los resultados normalizados de este proveedor mientras este host no aporta indicaciones ni esquema propios.

#### Efecto en la caché KV

Sin invalidación directa; `dsh-tool-lsp` es responsable de los cambios en el prefijo de la petición.

<a id="limitaciones-conocidas-y-trabajo-pendiente"></a>
## Limitaciones conocidas y trabajo pendiente

Estos límites definen cuándo el proveedor encaja mal o requiere cuidado operativo especial. Son restricciones actuales del paquete, no una lista de tareas.

- **Sin política de confinamiento**: este paquete confía en el servidor configurado y no aísla su proceso; un despliegue restringido debe aportar proveedores de procesos y de sistema de archivos adecuados o un envoltorio de sandbox del mismo mundo.
- **Suelo de compatibilidad de apertura transitoria**: los servidores cuya sincronización omite abrir/cerrar (o anuncia `None`) no se admiten aunque las consultas con documentos cerrados funcionarían; el e2e fijado de TypeScript establece un suelo de compatibilidad, no una afirmación válida para todos los lenguajes.
- **Los diagnósticos push dependen del momento de publicación**: un servidor que publica sus diagnósticos semánticos más de `pushDiagnosticsQuietMs` después de los sintácticos, o más de `pushDiagnosticsTimeoutMs` en total, produce una lista incompleta o vacía en lugar de un error; ajusta ambos valores por servidor.
- **Latencia de serialización por servidor y por espacio de trabajo**: los agentes paralelos que comparten un servidor y un espacio de trabajo hacen cola tras un único proceso; los procesos de espacio de trabajo de larga vida consumen memoria hasta su liberación.
- **Un arnés terminado a la fuerza deja servidores huérfanos**: `initialize.processId: null` elimina la vigilancia del PID del cliente en el servidor, de modo que los servidores solo se limpian con la liberación ordenada del servicio; un arnés terminado con SIGKILL los deja en ejecución hasta que terminen por sí solos.

<a id="nota-de-desarrollo"></a>
### Nota de desarrollo

<details>
<summary>Contexto de trabajo para mantenedores: haz clic para expandir</summary>

Ninguna.

</details>
