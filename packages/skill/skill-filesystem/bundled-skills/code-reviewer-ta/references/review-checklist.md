# Listas de comprobación por categoría

> **Skill:** [`../SKILL.md`](../SKILL.md) · Patrones de defecto concretos para buscar en cada pasada. No los recorras todos en cada revisión: elige los que aplican al cambio y empieza por los de mayor riesgo.

---

## 1. Lógica y casos límite

- **Condiciones:** `<` vs `<=`, `&&` vs `||`, negaciones (De Morgan), orden de evaluación, comparaciones de tipos distintos, operadores de coalescencia que tratan `0`/`""`/`false` como ausentes (`||` vs `??`).
- **Bordes:** colección vacía, un solo elemento, primer y último, el máximo y el máximo + 1, valores negativos y cero, `NaN`/`Infinity`, cadenas vacías o solo espacios, cadenas muy largas.
- **Errores de uno (off-by-one):** índices, límites de bucle, rebanadas, paginación (`offset`/`limit`), intervalos abiertos/cerrados, rangos de fechas inclusivos.
- **Números:** desbordes, redondeo, coma flotante para dinero, división entera vs real, división por cero, conversiones con pérdida, unidades mezcladas.
- **Tiempo y fechas:** zonas horarias, horario de verano, fin de mes y años bisiestos, comparaciones de fechas como cadenas, `Date` mutable, reloj monótono vs reloj de pared, formato local.
- **Texto y Unicode:** normalización, mayúsculas/minúsculas con localización (`tr`, `ß`), longitud en bytes vs caracteres vs grafemas, comparaciones sin distinguir acentos, codificaciones.
- **Rutas y archivos:** separadores, rutas relativas vs absolutas, mayúsculas del sistema de archivos, rutas con espacios, enlaces simbólicos, fin de línea.
- **Estado inicial y por defecto:** valores por defecto que cambian el comportamiento, parámetros opcionales mal tratados, objetos mutables compartidos.
- **Máquinas de estado:** transiciones no válidas permitidas, estados sin salida, estados que no se reinician tras un error.
- **Invariantes:** ¿lo que antes siempre era cierto lo sigue siendo tras este cambio? (suma de partes, unicidad, orden, no negatividad).
- **Código muerto o inalcanzable** y ramas que nunca se ejecutan.
- **Copia y pegado:** bloques casi idénticos con una variable sin cambiar.

## 2. Manejo de errores y fallos parciales

- **Errores tragados:** `catch` vacío, `except: pass`, `_ = err`, `.catch(() => {})`, registrar y continuar como si nada.
- **Capturar demasiado** (`Exception`/`catch (e)`) ocultando errores de programación.
- **Fallar abierto:** si una comprobación de permisos, firma o validación falla o lanza error, ¿el flujo continúa?
- **Errores sin contexto** o que filtran detalles internos al cliente.
- **Reintentos** sin límite, sin *backoff*, de operaciones no idempotentes, o que amplifican el fallo.
- **Fallos parciales:** una operación de varios pasos que falla a mitad (¿queda a medias? ¿hay transacción, compensación o limpieza?).
- **Valores centinela** (`-1`, `null`, `""`) confundidos con valores válidos; resultados de funciones que pueden fallar sin comprobar.
- **Tiempos de espera ausentes** en red, base de datos, bloqueos o procesos hijos.
- **Limpieza en rutas de error:** archivos, conexiones, bloqueos, transacciones, procesos temporales (`finally`/`defer`/`using`/`with`).
- **Código que asume éxito** tras `await`/llamada sin comprobar el estado HTTP o el código de salida.

## 3. Estado, concurrencia y orden

- **Carreras:** "comprobar y luego actuar" sin atomicidad (existe → crear, leer → modificar → escribir), contadores sin sincronizar, cachés que se rellenan dos veces.
- **Estado compartido mutable** entre peticiones, hilos, tareas o *tests* (singletons, variables globales, módulos con estado).
- **Orden de ejecución asumido:** eventos o promesas que pueden llegar desordenados; respuestas antiguas que pisan a las nuevas (búsquedas en la interfaz).
- **Asincronía:** `await` olvidado (promesa sin esperar), promesas sin `catch`, `forEach(async …)`, `Promise.all` con efectos que no se cancelan, bucles secuenciales donde convenía paralelismo, ejecución en paralelo donde el orden importa.
- **Bloqueos:** orden de adquisición inconsistente (interbloqueo), bloqueos mantenidos durante E/S, transacciones largas, falta de tiempo de espera.
- **Idempotencia:** ¿qué ocurre si la operación, el evento o el *webhook* se ejecuta dos veces o se reintenta?
- **Transacciones:** nivel de aislamiento, lecturas fuera de la transacción, efectos externos (correo, pagos) dentro de una transacción que luego se revierte.
- **Cancelación y cierre:** tareas que siguen después de cancelar, *listeners* o temporizadores sin limpiar, apagado que pierde trabajo.
- **Hilo/bucle principal bloqueado** por trabajo síncrono pesado.

## 4. Recursos

- Archivos, sockets, conexiones, cursores, procesos y temporizadores **sin cerrar** en todas las rutas (incluidas las de error).
- **Fugas de memoria:** cachés y mapas sin límite, *listeners* que se acumulan, referencias retenidas en cierres, colas sin *backpressure*.
- **Límites ausentes:** tamaño de cuerpo/archivo, número de elementos, profundidad de recursión, paginación, concurrencia.
- **Crecimiento sin cota** de logs, tablas, archivos temporales.
- **Descriptores y conexiones** agotados por no reutilizar clientes o pools.

## 5. Seguridad (resumen; detalle en `security-ta`)

- **Autorización** en cada operación y por objeto; filtros por propietario/inquilino; campos que el usuario no debe poder modificar (*mass assignment*).
- **Autenticación y sesiones:** comparaciones de secretos no constantes, tokens predecibles, caducidad, invalidación.
- **Entradas hacia sumideros:** SQL/NoSQL, comandos, rutas, plantillas, HTML, URLs (SSRF, redirecciones), deserialización, expresiones regulares (ReDoS).
- **Secretos** en código, logs, errores, URLs, capturas.
- **Criptografía propia**, MD5/SHA-1, `Math.random`/`random` para tokens, TLS desactivado, CORS abierto, cabeceras ausentes.
- **Dependencias nuevas:** existencia real, mantenimiento, scripts de instalación; cambios de lockfile.
- **Subidas de archivos y descompresión.**
- **Registro y errores:** datos personales o secretos en logs; mensajes que revelan la estructura interna.

## 6. Rendimiento y escalabilidad

- **N+1** (consulta por elemento), consultas dentro de bucles, `SELECT *`, falta de índices para el nuevo filtro u orden, paginación ausente o con `OFFSET` grande.
- **Complejidad algorítmica:** bucles anidados sobre colecciones grandes, búsquedas lineales repetidas (usa mapas/conjuntos), ordenaciones redundantes, concatenación de cadenas en bucles.
- **E/S en la ruta caliente:** llamadas de red/archivos repetidas, sin caché ni lote.
- **Carga en memoria** de todo el conjunto en lugar de *streaming*.
- **Front-end:** re-renders innecesarios, listas sin virtualizar, *bundle* mayor por una dependencia nueva, imágenes sin dimensiones ni carga diferida, trabajo síncrono largo en manejadores.
- **Efectos de escala:** ¿sigue funcionando con 100× los datos o usuarios? ¿Qué pasa con tablas grandes y con colas largas?
- **Micro-optimizaciones sin medir** (señálalas solo si dañan la claridad).

## 7. Contratos, compatibilidad y migraciones

- **API pública:** campos eliminados o cambiados de tipo/significado, nuevos campos obligatorios, códigos de estado, formato de errores, orden de respuestas, paginación.
- **Firmas internas:** llamadores no actualizados, valores por defecto cambiados, excepciones nuevas que los llamadores no capturan.
- **Versiones y dependencias:** cambios incompatibles, tipos de TypeScript más estrictos, `peerDependencies`.
- **Persistencia:** migraciones irreversibles o con bloqueos largos, columnas `NOT NULL` sin valor por defecto, índices no concurrentes, desplegar código y esquema en el orden correcto (`backend-data-ta`).
- **Formatos de archivo y mensajes** (eventos, colas, caché): ¿versiones antiguas aún en circulación?
- **Configuración y variables de entorno nuevas:** documentadas, con valor por defecto seguro, validadas al arrancar.
- **Retroceso:** ¿se puede volver a la versión anterior sin pérdida?

## 8. Pruebas

- ¿Hay pruebas para el comportamiento **nuevo** y para el **error** y los **bordes**?
- ¿Las pruebas fallan si el código está mal? (aserciones vacías, solo "no lanza", *mocks* que reproducen la implementación, pruebas que no ejecutan el código real).
- **Pruebas eliminadas, debilitadas o marcadas `skip`/`xfail`** junto con el cambio.
- Dependencias del orden, del reloj, de la red o de datos compartidos (*flaky*).
- Datos de prueba reales o secretos en el repositorio.
- Cobertura de la rama de **fallo** (red caída, permiso denegado, entrada inválida).
- Pruebas de regresión para el bug que se corrige.

## 9. Legibilidad, diseño y mantenibilidad

- **Nombres** que mienten o ocultan la intención; funciones que hacen varias cosas; parámetros booleanos ambiguos; funciones demasiado largas o con demasiados niveles de anidamiento.
- **Duplicación** que causará divergencia; abstracciones prematuras o innecesarias (una interfaz con una sola implementación sin motivo).
- **Acoplamiento:** el módulo conoce detalles internos de otro; dependencias circulares; lógica de negocio en la capa de presentación o de datos.
- **Comentarios** que repiten el código o están obsoletos; **TODO** sin responsable.
- **Constantes mágicas** y configuración incrustada.
- **Consistencia** con el estilo y los patrones del proyecto.
- **Código generado** o vendorizado editado a mano.
- **Complejidad accidental:** la solución es más compleja que el problema.

## 10. Configuración, observabilidad y documentación

- **Logs:** nivel adecuado, contexto suficiente, sin secretos ni datos personales, sin ruido en bucles calientes.
- **Métricas y trazas** en las rutas nuevas importantes.
- **Documentación** (README, comentarios de contrato, OpenAPI, changelog) actualizada con el cambio.
- **Valores por defecto** seguros y explícitos; indicadores de característica (*feature flags*) con plan de retirada.

## 11. Interfaz de usuario (si el cambio la toca)

- **Accesibilidad:** etiquetas, nombres de botones de solo icono, foco visible y orden, teclado, contraste, `prefers-reduced-motion`, roles ARIA correctos (`ui-ux-agent-ta`).
- **Estados:** carga, vacío, error, parcial, desconectado; contenido muy largo o muy corto.
- **Responsive:** 375 px sin desbordes; objetivos táctiles de 44 px.
- **Texto:** pasa por i18n; longitud variable; RTL.
- **React/Vue/Svelte:** dependencias de efectos, claves de lista, estado derivado guardado, suscripciones sin limpiar, carreras de peticiones al cambiar de ruta o parámetro.

## 12. Por tipo de cambio

| Cambio | Mira especialmente |
|---|---|
| **Refactor "sin cambios de comportamiento"** | Que de verdad no cambia: pruebas antes/después, orden de efectos, valores por defecto, errores lanzados |
| **Migración de datos / esquema** | Reversibilidad, bloqueos, datos existentes que violan la nueva restricción, orden de despliegue, tiempo en tablas grandes |
| **Nueva dependencia** | Necesidad, existencia, licencia, mantenimiento, scripts de instalación, peso, alternativa estándar |
| **Cambio de configuración / CI / infraestructura** | Permisos, secretos, alcance, entornos, retroceso, efectos en producción |
| **Endpoint nuevo** | Autorización por objeto, validación, límites, idempotencia, errores, pruebas, contrato |
| **Optimización** | Medición antes/después, corrección preservada, legibilidad, caché con invalidación |
| **Código generado por IA** | Ver `reporting-and-fixing.md` §7 |
| **Corrección de un bug** | Que ataca la causa raíz, no el síntoma; prueba de regresión; otros sitios con el mismo patrón |
