# Rendimiento: medir, perfilar y optimizar

> **Skill:** [`../SKILL.md`](../SKILL.md) · Método y herramientas para web, backend, base de datos y procesos. Regla única: **sin medición no hay optimización**.

---

## 1. Método

1. **Define la métrica y el presupuesto** que le importa al usuario: LCP/INP/CLS, p95 de una API, tiempo de build, memoria, coste por petición.
2. **Mide la línea base** en condiciones realistas: build de producción, datos de tamaño real, hardware parecido, varias ejecuciones. Guarda los números.
3. **Perfila para localizar** el cuello de botella verdadero (la Ley de Amdahl: optimizar lo que no domina el tiempo no cambia nada).
4. **Formula una hipótesis**, cambia **una cosa**, **vuelve a medir**. Conserva el cambio solo si la mejora es significativa y repetible.
5. **Protege el logro**: presupuesto en CI, prueba de rendimiento o alerta.
6. **Reporta antes/después** con las cifras y las condiciones de medición.

Estadística mínima: ejecuta varias veces, descarta el calentamiento, informa mediana y percentiles (p50/p95/p99), no el promedio; controla el ruido (otras tareas, red, caché).

## 2. Web (front-end)

**Métricas (Core Web Vitals, p75):** LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1.

**Herramientas:** Lighthouse (laboratorio), PageSpeed/CrUX y `web-vitals` (campo), panel **Performance** y **Network** de DevTools (con *throttling* de CPU 4× y red 4G), *React Profiler*, analizadores de *bundle* (`vite-bundle-visualizer`, `rollup-plugin-visualizer`, `source-map-explorer`, `@next/bundle-analyzer`), WebPageTest.

**Palancas, por impacto habitual:**
1. **Menos JavaScript:** elimina dependencias pesadas, división de código por ruta (`import()`/`lazy`), carga diferida de lo que no pinta el primer pantallazo, evita librerías de 100 KB para efectos triviales.
2. **Imágenes y vídeo:** AVIF/WebP, `srcset`/`sizes`, dimensiones o `aspect-ratio`, `fetchpriority="high"` en la imagen LCP, `loading="lazy"` en el resto, vídeo con `preload="metadata"` y póster.
3. **Fuentes:** WOFF2 con *subset*, `font-display: swap`, precarga solo la crítica, fuentes variables.
4. **CSS crítico pequeño**, sin `@import` encadenados, sin reglas de *layout thrashing* en JS.
5. **Renderizado:** SSR/SSG o streaming para el contenido principal; hidratación selectiva (islas); `content-visibility: auto` en secciones lejanas.
6. **Red y caché:** HTTP/2 o HTTP/3, compresión Brotli, cabeceras `Cache-Control` con *hash* en el nombre de archivo, CDN, `preconnect` a orígenes críticos.
7. **INP:** divide tareas largas (> 50 ms) (`scheduler.yield()`, `setTimeout` o *workers*), debouncing en entradas, listas virtualizadas, evita trabajo síncrono en manejadores de eventos.
8. **React:** estado local lo más cerca posible del uso, contextos pequeños, memoización donde el perfil lo justifique (o React Compiler si el proyecto lo usa), `useDeferredValue`/`useTransition` para entradas pesadas, claves estables.
9. **Animación:** solo propiedades del compositor (`transform`, `opacity`); pausa fuera de pantalla.

## 3. Backend

**Primero localiza dónde se va el tiempo:** CPU, E/S (base de datos, red, disco), esperas (bloqueos, pools), memoria/GC.

| Entorno | Herramientas |
|---|---|
| Node | `node --cpu-prof`, `--heap-prof`, `clinic.js` (doctor, flame), `0x`, `autocannon` (carga), DevTools profiler |
| Python | `cProfile` + `snakeviz`, `py-spy` (sin tocar el proceso), `scalene`, `pyinstrument`, `memray` (memoria) |
| Go | `pprof` (CPU, heap, goroutines, mutex), `go test -bench -benchmem`, `trace` |
| Rust | `cargo flamegraph`, `perf`, `criterion`, `samply` |
| Cualquiera | Trazas distribuidas (OpenTelemetry), `strace`/`dtrace` en último caso |

**Palancas habituales:**
1. **Base de datos** (casi siempre el primer sospechoso): `EXPLAIN (ANALYZE, BUFFERS)`, índices adecuados (compuestos, parciales), eliminar **N+1** (joins, `IN (...)`, *dataloaders*), paginación por cursor, evitar `SELECT *`, mover agregados pesados a vistas materializadas o precálculo.
2. **Caché** con estrategia de invalidación clara (TTL, claves versionadas), cabeceras HTTP, caché de resultados costosos; mide la tasa de aciertos.
3. **Concurrencia:** pools de conexión dimensionados (no más conexiones que núcleos de la base), operaciones independientes en paralelo (`Promise.all`, `asyncio.gather`), límites y *backpressure*.
4. **E/S:** *streaming* en vez de cargar todo en memoria, compresión, lotes (*batching*) para llamadas repetidas.
5. **Trabajo fuera de la ruta caliente:** colas y trabajadores para correo, informes, imágenes; respuestas rápidas con tareas asíncronas.
6. **Serialización:** esquemas ligeros, evitar JSON gigantes; protobuf/msgpack solo si se mide el beneficio.
7. **Arranque en frío** (serverless): menos dependencias, inicialización perezosa, regiones y concurrencia reservada.

## 4. Memoria

- Patrón de fuga: la memoria sube con cada operación y no baja tras el GC. Compara *heap snapshots* (DevTools, `v8.writeHeapSnapshot`, `memray`, `pprof -heap`).
- Causas: cachés sin límite, listeners o timers sin limpiar, closures que retienen datos grandes, colas sin *backpressure*, objetos globales que crecen.
- Mitigación: límites y expulsión (LRU con tamaño máximo), `WeakMap`/`WeakRef` cuando corresponda, *streams*, procesamiento por lotes.

## 5. Benchmarks y carga

- **Microbenchmarks:** `tinybench`/`mitata` (JS), `pytest-benchmark`, `criterion` (Rust), `go test -bench`, `hyperfine` (procesos/CLI). Calienta, repite, compara contra la línea base; ten cuidado con la optimización del compilador que elimina el código medido.
- **Carga:** `k6` (scripts en JS), `Locust` (Python), `autocannon`, `wrk`, `vegeta`. Define el perfil real de usuarios (mezcla de endpoints, concurrencia, *think time*), mide **latencia p95/p99**, tasa de errores y saturación (CPU, conexiones, colas); aumenta la carga por escalones hasta el punto de saturación.
- No pruebes carga contra producción ni contra servicios de terceros sin permiso explícito.
- Entorno de pruebas parecido al real en datos y recursos; si no, los resultados engañan.

## 6. Build y herramientas del desarrollador

- Tiempo de instalación, de compilación y de pruebas: caché del gestor y del compilador, TypeScript incremental (`tsBuildInfo`), `vitest --changed`, ejecución paralela, evitar *barrel files* gigantes, empaquetadores modernos (Vite/Rolldown, esbuild, SWC), compilador nativo de TypeScript si todo el ecosistema del proyecto es compatible.
- CI: caché de dependencias y artefactos, *sharding*, ejecución condicional por rutas modificadas.

## 7. Presupuestos y vigilancia

- Presupuestos en CI: tamaño de *bundle* (`size-limit`, `bundlesize`), Lighthouse CI con umbrales, pruebas de carga ligeras, `hyperfine` sobre comandos críticos.
- Monitoriza en producción: Web Vitals de campo, latencias por endpoint, tasa de errores, saturación; alertas sobre percentiles, no promedios.

## 8. Qué no hacer

- Optimizar sin perfil ni línea base.
- Cambiar varias cosas a la vez y atribuir la mejora a una.
- Sacrificar legibilidad y corrección por una ganancia no medible.
- Medir en desarrollo con *hot reload* y datos de juguete y extrapolar a producción.
- Esconder lentitud con spinners o *timeouts* más largos.
