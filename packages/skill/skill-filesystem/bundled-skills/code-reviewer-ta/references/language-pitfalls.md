# Trampas por lenguaje y tecnología

> **Skill:** [`../SKILL.md`](../SKILL.md) · Patrones que producen bugs reales en cada ecosistema. Úsalo como radar al leer código en ese lenguaje; confirma con la versión que usa el proyecto (algunas trampas se corrigieron en versiones recientes).

---

## 1. JavaScript

- **Igualdad y coerción:** `==` vs `===`, `"5" + 1`, `[] + {}`, `NaN !== NaN`, `typeof null === 'object'`, comparar fechas con `==`.
- **`||` vs `??`:** `value || default` trata `0`, `""`, `false` como ausentes; `?.` puede ocultar un `undefined` que debería ser un error.
- **Asincronía:** falta de `await`; `array.forEach(async …)` no espera; `await` dentro de bucles donde convenía `Promise.all`; `Promise.all` falla rápido (sin cancelar el resto); promesas sin `catch` (`unhandledRejection`); `async` en constructores y en manejadores de eventos que ignoran el error.
- **`this` y cierres:** `this` perdido al pasar métodos como callbacks; `var` en bucles con cierres; funciones flecha vs normales.
- **Colecciones:** `sort()` sin comparador ordena como texto (`[10, 2, 1]`); `sort`, `reverse`, `splice` **mutan**; `Object.keys` no garantiza el orden de claves numéricas; `for…in` recorre heredados; copias superficiales con `{...obj}` o `Array.from`.
- **Números:** `0.1 + 0.2`; `parseInt('08')`/sin base, `parseInt(0.0000005)`; `Number('')` es `0`; enteros seguros hasta 2^53; `BigInt` no se mezcla con `Number`.
- **Fechas:** `new Date('2026-01-01')` es UTC y `new Date('2026-01-01T00:00')` es local; meses 0-indexados; `Date` mutable; `toLocale*` según entorno.
- **JSON:** `JSON.parse` lanza; `undefined`, funciones y `Symbol` se pierden; `Date` pasa a cadena; referencias circulares; `BigInt` falla.
- **Expresiones regulares:** `lastIndex` con la bandera `g`; ReDoS; `.` no coincide con saltos de línea; Unicode sin `u`.
- **Prototipos:** contaminación de prototipos (`__proto__`, `constructor`) en fusiones profundas; `in` vs `hasOwn`.
- **Módulos:** ESM vs CommonJS (`require` de ESM, `__dirname`), importaciones circulares, efectos secundarios al importar.
- **Node:** `fs` síncrono en servidores, `process.exit` con trabajo pendiente, `EventEmitter` sin manejador de `error`, `Buffer` y codificaciones, `setTimeout` con valores enormes, variables de entorno siempre cadenas (`"false"` es verdadero).

## 2. TypeScript

- **Aserciones que mienten:** `as X`, `as unknown as X`, `!` (non-null), `any` implícito; JSON externo tipado sin validar.
- **Narrowing perdido** dentro de callbacks y tras mutaciones; comprobaciones `typeof`/`in` incompletas; uniones sin `assertNever`.
- **Tipado estructural:** objetos con campos extra, `Object.keys` devuelve `string[]`, `readonly` superficial.
- **`enum` numéricos** y valores inversos; `const enum` y compilación aislada.
- **Genéricos** que se ensanchan a `unknown`/`any`; tipos de retorno inferidos que cambian con el cuerpo.
- **Opciones del compilador:** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` desactivadas ocultan errores; `skipLibCheck` ocultando incompatibilidades.
- **`// @ts-ignore` / `@ts-expect-error`** sin justificación.

## 3. React (y similares)

- **Efectos:** dependencias incompletas o sobrantes, objetos/funciones nuevos en cada render como dependencia (bucles), efectos sin limpieza (suscripciones, temporizadores, `fetch` sin `AbortController`), efectos para derivar estado.
- **Estado:** mutar el estado directamente, estado derivado guardado (se desincroniza), actualizaciones basadas en valores antiguos (usa la forma funcional), estado en el componente equivocado.
- **Listas:** `key` por índice en listas que se reordenan, claves no únicas.
- **Condiciones de carrera** en peticiones al cambiar de parámetros (llega primero la respuesta antigua).
- **Hidratación:** diferencias servidor/cliente (fecha, `Math.random`, `window`).
- **StrictMode:** doble ejecución en desarrollo revela efectos impuros.
- **Contexto amplio** que re-renderiza todo; `useMemo`/`useCallback` sin efecto real o con dependencias erróneas.
- **Accesibilidad:** `div` clicables, botones sin nombre, foco perdido al cambiar vistas.
- **Next/RSC:** datos de usuario en componentes cacheados, secretos pasados a componentes cliente, acciones de servidor sin autorización ni validación.

## 4. Python

- **Argumentos por defecto mutables:** `def f(x, acc=[])`.
- **Cierres tardíos en bucles** (`lambda: i`); variables de bucle que se filtran.
- **`is` vs `==`** (identidad vs igualdad), especialmente con enteros, cadenas y `None` (`is None`).
- **Excepciones:** `except:` desnudo o `except Exception: pass`; `raise` sin `from`; capturar `KeyboardInterrupt`; `assert` para validar entradas (se elimina con `-O`).
- **Fechas:** `datetime` ingenuo vs con zona, `utcnow()` (obsoleto), comparaciones entre ambos, `strftime` según localización.
- **Mutación y copias:** `list * n` con listas internas, `copy` vs `deepcopy`, modificar una colección mientras se itera.
- **Iteradores y generadores agotados** al recorrerlos dos veces.
- **Concurrencia:** llamadas bloqueantes dentro de `async`; el GIL no protege operaciones compuestas; `multiprocessing` y objetos no serializables; tareas `asyncio` creadas sin referencia (se recolectan).
- **Importaciones:** ciclos, efectos secundarios al importar, sombreado de módulos estándar (`random.py`).
- **Seguridad:** `pickle`, `yaml.load`, `eval`/`exec`, `subprocess(..., shell=True)`, `tempfile.mktemp`, `random` para secretos, `requests` sin `timeout`.
- **Decimales y números:** `float` para dinero (`Decimal`), división entera `//` con negativos, redondeo bancario (`round(2.5) == 2`).
- **Tipos:** `Optional` no comprobado, anotaciones que no se hacen cumplir en ejecución; validar con Pydantic en las fronteras.

## 5. Go

- **Mapas y nulos:** escribir en un mapa `nil` entra en pánico; interfaz con puntero `nil` ≠ interfaz `nil`.
- **Errores:** ignorar `err` (`_`), sombreado con `:=` dentro de bloques, errores devueltos pero no comprobados antes de usar el valor, comparar errores con `==` en lugar de `errors.Is/As`.
- **Goroutines:** fugas (sin salida ni cancelación), canales no cerrados o cerrados dos veces, `WaitGroup.Add` dentro de la goroutine, carreras de datos (usa `go test -race`), variable del bucle capturada (corregido en Go 1.22 con la semántica por iteración: confirma la versión del `go.mod`).
- **`defer`** dentro de bucles (acumula), argumentos evaluados al diferir, `defer` con `Close` sin comprobar el error de escritura.
- **Rebanadas:** alias de arrays subyacentes (`append` puede o no copiar), `copy` con tamaños distintos, rebanadas que retienen memoria grande.
- **Contexto:** no propagar `context.Context`, ignorar cancelación, `time.After` en bucles (fuga) vs `time.NewTimer`.
- **`http`:** cuerpos de respuesta sin cerrar, clientes sin `Timeout`, `http.DefaultClient` compartido.
- **Cadenas y `rune`/`byte`**, `len` en bytes.

## 6. Rust

- **Pánicos:** `unwrap`/`expect`, índices fuera de rango, división por cero, `RefCell` mal usado, desbordes (en *release* envuelven salvo `checked_*`/`overflow-checks`).
- **Conversiones `as`** que truncan o cambian el signo; usar `try_from`.
- **Bloqueos y `async`:** bloquear el *runtime* con E/S síncrona; mantener un `MutexGuard` a través de un `.await`; `Arc<Mutex<…>>` con posibles interbloqueos.
- **`unsafe`:** invariantes sin documentar, `transmute`, punteros colgantes.
- **Errores:** `?` que convierte y pierde contexto, `Box<dyn Error>` sin contexto, ignorar `Result`.
- **Clonaciones innecesarias** en rutas calientes; `String` vs `&str` y bytes vs UTF-8 (`from_utf8_lossy`).

## 7. SQL y bases de datos

- **`NULL`:** `= NULL` nunca es verdadero (usa `IS NULL`); `NOT IN` con `NULL` devuelve vacío; `COUNT(columna)` ignora nulos; sumas con nulos.
- **Cambios masivos:** `UPDATE`/`DELETE` sin `WHERE` o con un `WHERE` demasiado amplio; sin transacción ni copia de seguridad.
- **Uniones:** `LEFT JOIN` convertido en interno por un filtro en `WHERE`; duplicados por uniones uno-a-muchos (agregaciones infladas).
- **`GROUP BY`:** columnas no agregadas; `DISTINCT` que oculta un join erróneo.
- **Tipos:** conversiones implícitas que impiden el uso de índices, comparaciones texto/número, zona horaria en `timestamp` sin zona, dinero en `float`.
- **Concurrencia:** lecturas-modificaciones-escrituras sin bloqueo ni restricción única, nivel de aislamiento insuficiente, interbloqueos por orden de bloqueo.
- **Rendimiento:** N+1, falta de índice, `OFFSET` grande, funciones sobre columnas indexadas, `LIKE '%x'`.
- **Inyección:** concatenación de cadenas en consultas; nombres dinámicos de columna/tabla sin lista permitida.
- **Migraciones:** `NOT NULL` sin valor por defecto, cambios de tipo que reescriben tablas, índices sin `CONCURRENTLY`, eliminar columnas aún en uso.
- **ORM:** consultas lazas en bucles (N+1), `save()` que sobrescribe campos no cambiados, transacciones implícitas.

## 8. Shell (bash y PowerShell)

- **Bash:** variables sin comillas (`$f` con espacios), `rm -rf "$DIR/"` con `DIR` vacío, falta de `set -euo pipefail` (o su uso sin entender las excepciones), `cd` sin comprobar, `[ ]` vs `[[ ]]`, globbing inesperado, `read` sin `-r`, parsing de `ls`, `eval`, `$(…)` que recorta saltos finales, compatibilidad `sh` vs `bash`.
- **PowerShell:** diferencias de comillas y escape, `&&` no existe en Windows PowerShell 5.1, salida a `Out-File`/`>` con codificación (BOM), `-ErrorAction` y errores no terminantes, `Remove-Item -Recurse -Force` sin `-WhatIf`, rutas con espacios, objetos vs texto.
- **Ambos:** `curl | sh`, `chmod 777`, `sudo` innecesario, secretos en la línea de comandos (visibles en procesos e historial), `trap`/limpieza.

## 9. Java, Kotlin y C#

- **Java/Kotlin:** `equals` sin `hashCode`; `==` en cadenas y enteros en caché (`Integer`); `Optional.get()` sin comprobar; `NullPointerException` por plataforma en Kotlin (`!!`); `SimpleDateFormat` no seguro entre hilos; colecciones modificadas durante la iteración; recursos sin `try-with-resources`; `synchronized` inconsistente; `BigDecimal` creado desde `double`.
- **C#:** `async void`, `.Result`/`.Wait()` (interbloqueos), `IDisposable` sin `using`, `DateTime` sin tipo (`Kind`), `string` en comparaciones sensibles a cultura, `ConfigureAwait`, captura de variables en bucles, `LINQ` con ejecución diferida repetida.
- **Ambos:** excepciones genéricas tragadas, inyección de dependencias con ciclo de vida equivocado (singleton con estado de petición), serialización que expone campos internos.

## 10. HTML, CSS y front-end general

- **HTML:** `div` en lugar de `button`/`a`, falta de `label`, `alt` ausente, `id` duplicados, encabezados desordenados, formularios sin `type`/`autocomplete`.
- **CSS:** especificidad y `!important`, contexto de apilamiento (`z-index` que no funciona), `position: fixed` atrapado por `transform`/`contain`, `min-width: auto` en flex/grid que desborda, `100vh` en móvil (usa `dvh`), `transition: all`, animación de propiedades que provocan layout, falta de `:focus-visible` (`ui-ux-agent-ta`).
- **JS en el navegador:** `innerHTML` con datos de usuario, `localStorage` con secretos, listeners sin limpiar, `fetch` sin comprobar `response.ok`, CORS mal entendido, `target="_blank"` sin `rel`.
- **Rendimiento:** recursos que bloquean el render, imágenes sin dimensiones, cambios de layout por fuentes.

## 11. Trampas transversales

- **Dinero y decimales** en coma flotante; **redondeo** inconsistente.
- **Zonas horarias, horario de verano y calendarios** (meses/semanas ISO).
- **Unicode:** normalización, longitud, mayúsculas/minúsculas localizadas, ordenación localizada.
- **Aleatoriedad:** no criptográfica para seguridad; semillas fijas en producción.
- **Comparación de secretos** no constante; **expresiones regulares** vulnerables.
- **Concurrencia:** estado compartido, carreras, interbloqueos, idempotencia.
- **Entornos:** `localhost` dentro de contenedores, variables de entorno distintas, rutas y fin de línea por sistema, mayúsculas del sistema de archivos.
- **Serialización:** campos opcionales, valores por defecto, versiones antiguas, formatos que pierden información (`undefined`, `NaN`, fechas).
