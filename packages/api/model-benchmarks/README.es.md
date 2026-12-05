---
description: "Benchmarks de terceros en caché, enlazados por nombre con los modelos de cualquier proveedor, para el inspector de modelos de TraceAgent."
kind: "package-reference"
---

# @eddym06/traceagent-api-model-benchmarks

[English](README.md) | Español

## Resumen

El inspector de modelos de escritorio muestra cinco cifras por modelo: razonamiento, código, rapidez, economía y contexto. Este servicio las lee de Artificial Analysis, del catálogo público de OpenRouter y de BenchLM, los guarda en una caché local y los enlaza por nombre con los modelos de cualquier proveedor configurado, de modo que un modelo Qwen servido por otra ruta muestra las cifras publicadas de Qwen. Un modelo que ninguna fuente cubre no recibe cifras.

## Índice

- [Usar este paquete](#usar-este-paquete)
- [Entender la implementación](#entender-la-implementación)
- [Experiencia del modelo](#experiencia-del-modelo)
- [Limitaciones conocidas y trabajo pendiente](#limitaciones-conocidas-y-trabajo-pendiente)

-----

<a id="usar-este-paquete"></a>
## Usar este paquete

Monte el servicio `modelBenchmarks` en la composición del host (el bundle web-app ya lo hace) y llame a `ctx.remote.modelBenchmarks.lookup(models, refresh)`. Lo consume [`ui-model-selection`](../../client/ui-model-selection/README.md).

Defina la credencial `ARTIFICIAL_ANALYSIS_API_KEY` (entorno, `.env` o el campo de clave del inspector) para leer Artificial Analysis. Sin ella el servicio responde con OpenRouter, cuyo catálogo no pide clave y trae parte de las cifras de razonamiento y código.

| Eje | Fuente | Unidad publicada |
|---|---|---|
| Razonamiento | Índice de inteligencia de Artificial Analysis, por nivel de razonamiento cuando existe | puntos |
| Código | Design Arena `codecategories`, retransmitido por OpenRouter | Elo |
| Rapidez | Rendimiento de salida de Artificial Analysis | tokens por segundo |
| Economía | Precio de lista de OpenRouter, o de Artificial Analysis; tres tokens de entrada por uno de salida | USD por millón |
| Contexto | Longitud de contexto de OpenRouter | tokens |

Cuando Razonamiento o Código no tienen cifra de las fuentes anteriores, la completa la nota por categoría de BenchLM (0-100), marcada con su fuente. Los datos de BenchLM tienen licencia CC BY-NC 4.0: exigen el crédito «Data from BenchLM.ai» y el uso comercial requiere su permiso. Deje `benchLmUrl` vacío para excluirlo. BenchLM agrega resultados publicados, muchos de los propios fabricantes.

Campos de configuración: `ttlHours` (24), `retryMinutes` (15), `timeoutMs`, `maxPages`, `maxModels`, `credential`, `artificialAnalysisUrl`, `openRouterUrl`, `benchLmUrl`, `cacheFile` y `aliases`, que enlaza un id de modelo con un nombre del catálogo cuando el cruce por nombre no basta.

Artificial Analysis exige atribución y restringe la redistribución: muestre la fuente donde aparezcan sus cifras y no distribuya el archivo de caché.

<a id="entender-la-implementación"></a>
## Entender la implementación

| Archivo | Función |
|---|---|
| [`src/index.ts`](src/index.ts) | `ModelBenchmarks`: método Remote, caché, política de refresco y `Config` |
| [`src/sources.ts`](src/sources.ts) | Lectores validados de los catálogos |
| [`src/match.ts`](src/match.ts) | Claves de nombre, niveles de razonamiento y enlace |
| [`src/profiles.ts`](src/profiles.ts) | Puntuaciones de eje y perfiles por modelo |
| [`src/remote.ts`](src/remote.ts) | Contribución Remote en modo fuente |
| — | No se publica un invariante de ejecución; cada respuesta se deriva de las filas en caché. |

La caché es `cache/model-benchmarks/catalog.json` dentro del home de TraceAgent y conserva cada fila de Artificial Analysis tal cual. Una consulta responde de inmediato; un catálogo con más de `ttlHours` se vuelve a leer en segundo plano y una lectura fallida conserva las filas anteriores. Cada refresco de Artificial Analysis gasta una petición por página.

El enlace reduce cada nombre a una clave de tokens ordenados. Primero exige todos los tokens y después ignora las fechas de versión, indicando `undated`. Una clave compartida por dos creadores queda sin enlazar salvo que el proveedor o el id nombren uno. Cada puntuación es la fracción del catálogo que el modelo iguala o supera.

<a id="experiencia-del-modelo"></a>
## Experiencia del modelo

Ninguna. Las cifras llegan solo al navegador; nada entra en una petición al modelo.

#### Efecto en la caché KV

Ninguno.

<a id="limitaciones-conocidas-y-trabajo-pendiente"></a>
## Limitaciones conocidas y trabajo pendiente

- **El enlace por nombre puede fallar o elegir una versión hermana** — un enlace `undated` puede unir otra versión fechada; `aliases` lo corrige.
- **Precios de referencia** — un proveedor distinto de OpenRouter puede cobrar otra cosa.
- **Sin índice de código de Artificial Analysis** — su plan gratuito no lo publica; el eje de código depende de Design Arena.
- **Sin rendimiento en vivo por proveedor** — el de OpenRouter exige clave y una petición por modelo y no se lee.

**Invariante de ejecución:** no se publica.
