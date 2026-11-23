# Técnicas de depuración

> **Skill:** [`../SKILL.md`](../SKILL.md) · Caja de herramientas por tipo de problema. Elige la técnica más barata que produzca evidencia.

---

## 1. Leer bien el error

- Empieza por la **causa original**: `Caused by:`, `Traceback … During handling of the above exception`, la primera excepción de una cadena (`AggregateError`, `ExceptionGroup`), no el último `catch` que la reenvía.
- El **primer frame propio** de la traza (tu código, no `node_modules` ni librería estándar) suele ser donde mirar; el frame de la librería dice cómo se usó mal.
- Copia mensajes exactos para buscar; busca el código de error (`ECONNRESET`, `ENOENT`, `SQLSTATE 23505`, `TS2345`).
- Con mapas de fuente (`--enable-source-maps` en Node, `sourcemap` en build) las trazas apuntan al TypeScript original.
- Un error que "no tiene sentido" suele ser un entorno distinto (versión, variable, ruta, caché) o un artefacto desactualizado (`dist/`, `.next/`, `node_modules`, `__pycache__`).

## 2. Reproducción y minimización

1. Reproduce en la máquina del usuario con sus comandos y datos; luego reduce.
2. **Bisección de entrada:** divide a la mitad los datos o pasos que fallan, repite.
3. **Bisección de código:** desactiva mitades (por rutas, módulos o `git stash` de tus cambios) hasta localizar la zona.
4. **Caso mínimo autónomo:** un script o test que falla sin el resto de la aplicación. Si no puedes reducirlo, tu comprensión del sistema aún es incompleta.
5. Fija la **aleatoriedad** (semilla), el **tiempo** (reloj falso o `TZ=UTC`), el **orden** y la **red** (grabaciones o servidores locales) para obtener determinismo.

## 3. Bisección en el historial

Cuando "antes funcionaba":

```bash
git bisect start
git bisect bad                  # versión actual fallida
git bisect good <commit-bueno>  # última versión conocida buena
git bisect run <comando>        # automatiza: el comando devuelve 0 si está bien, 1-127 (salvo 125) si falla
# al terminar:
git bisect reset
```
Usa un script que instale dependencias si cambian y que ejecute el test mínimo. Con cambios en el lockfile, compara también versiones de dependencias (`git diff <bueno> <malo> -- pnpm-lock.yaml`).

## 4. Depuradores e instrumentación

| Entorno | Herramienta |
|---|---|
| Node | `node --inspect-brk archivo.js` + DevTools o el depurador del editor; `--enable-source-maps`; `NODE_OPTIONS=--trace-warnings`, `--trace-uncaught`, `--trace-deprecation` |
| TypeScript con tsx/Vitest | Configura el depurador del editor con el script; `vitest --inspect-brk --no-file-parallelism` para un test concreto |
| Navegador | DevTools: pestañas Sources (puntos de interrupción condicionales, *logpoints*), Network, Performance, Application (almacenamiento, service workers) |
| Python | `breakpoint()` (pdb), `python -X dev`, `-X faulthandler`, `pytest --pdb -x`, `debugpy` en el editor, `rich.traceback`/`better-exceptions` |
| Go | `delve` (`dlv test`, `dlv debug`), `go test -race`, `GOTRACEBACK=all` |
| Rust | `RUST_BACKTRACE=1`/`full`, `rust-lldb`/`rust-gdb`, `cargo test -- --nocapture` |
| Contenedores | `docker logs -f`, `docker exec -it … sh`, `docker compose config` para ver la configuración final |
| Red | `curl -v`, `--trace-ascii`, DevTools Network, `mitmproxy`/Charles, `tcpdump`/Wireshark en último caso |

- **Logs temporales** son válidos: marca con un prefijo único y retíralos al terminar. Prefiere *logpoints* de DevTools para no tocar el código.
- Registra **identificadores de correlación** (id de petición, de usuario, de pedido) para seguir una operación entre servicios.

## 5. Diferencias de entorno ("en mi máquina sí")

Comprueba, en este orden:

1. Versiones: runtime (`node -v`, `python --version`), gestor, dependencias del lockfile vs instaladas, sistema operativo.
2. Variables de entorno y archivos `.env` (carga, prioridad, comillas, espacios finales).
3. Directorio de trabajo y rutas relativas; sensibilidad a mayúsculas del sistema de archivos (macOS/Windows insensibles, Linux sensible); separadores `\` vs `/`; longitud máxima de ruta en Windows.
4. Zona horaria, idioma y formato numérico (`TZ`, `LANG`), fin de línea (CRLF/LF), codificación.
5. Cachés: build (`dist`, `.next`, `.vite`), navegador, CDN, Docker (`--no-cache`), gestor de paquetes.
6. Recursos: memoria, descriptores abiertos, puertos ocupados, permisos.
7. Contenedor vs host: redes (`localhost` dentro de un contenedor no es el host), volúmenes, usuario no root.

## 6. Concurrencia y asincronía

- **Condiciones de carrera:** busca estado compartido mutable, `await` entre una lectura y su escritura, "comprobar y luego actuar", cachés sin invalidación. Arregla con operaciones atómicas, transacciones, bloqueos o idempotencia, no con `sleep`.
- **Promesas:** una promesa sin `await` ni `catch` es un error silencioso o un `unhandledRejection`; `Promise.all` falla rápido, `Promise.allSettled` no; `forEach(async …)` no espera.
- **Bucles de eventos bloqueados:** operaciones síncronas pesadas, JSON enorme, regex catastróficas (ReDoS).
- **Interbloqueos y agotamiento de pools:** conexiones de base de datos no devueltas, hilos esperando entre sí.
- **Heisenbugs:** cambian al observarlos; usa registros no intrusivos, colas de eventos con orden registrado y semillas deterministas.
- Herramientas: `go test -race`, `tsan`, trazas distribuidas, `asyncio` en modo depuración (`PYTHONASYNCIODEBUG=1`).

## 7. Problemas frecuentes por área

**Front-end (React y similares)**
- *Hydration mismatch:* datos de servidor y cliente difieren (fechas, `Math.random`, `window`, extensiones del navegador). Genera el mismo marcado o renderiza en cliente con `useEffect`.
- *StrictMode doble ejecución* en desarrollo: efectos que no limpian (suscripciones, `fetch` sin `AbortController`).
- *Cierres obsoletos (stale closures)* y dependencias de efectos incompletas; bucles de efectos por objetos o funciones recreadas en cada render.
- *Claves de lista inestables* que reinician el estado; estado derivado guardado en `useState`.
- *CSS/maquetación:* apilamiento y `position: fixed` atrapado por `transform`/`contain` (ver `ui-ux-agent-ta`), desbordes por `min-width: auto` en flex/grid, alturas con `vh` en móvil (`dvh`).
- *Rendimiento:* re-renders globales por contexto o store amplio, listas sin virtualizar.

**Back-end**
- *N+1 de consultas*, falta de índices, transacciones largas, conexiones agotadas, tiempos de espera ausentes en llamadas externas, reintentos sin límite que amplifican fallos, errores tragados en `catch`.
- *Zonas horarias y redondeo:* guarda UTC; usa tipos decimales para dinero.
- *Serialización:* campos `undefined` perdidos en JSON, `BigInt`, fechas como cadenas, `NaN`.

**Build y dependencias**
- *Duplicados y versiones cruzadas:* `pnpm why <paquete>`, `npm ls`, `uv pip tree`; dependencias *peer* sin satisfacer.
- *ESM vs CommonJS:* `ERR_REQUIRE_ESM`, `"type": "module"`, extensiones en importaciones relativas, `exports` del paquete.
- *Lockfile inconsistente:* regénéralo con el gestor del proyecto; no lo edites a mano.
- *TypeScript:* compara la versión del compilador con la de las herramientas que usan su API; revisa `paths` y `moduleResolution`.

**Pruebas intermitentes en CI**
- Diferencias de recursos (CPU limitada), orden y paralelismo, dependencia de hora o de red, datos compartidos, puertos fijos, animaciones o carga asíncrona sin esperar condiciones. Detalle en `testing.md`.

## 8. Memoria y fugas

1. Confirma el patrón: la memoria sube tras cada operación y no baja tras el GC.
2. **Node:** `--heapsnapshot-signal=SIGUSR2` o `v8.writeHeapSnapshot()`, compara dos *snapshots* en DevTools (Memory); `--heap-prof` para muestreo.
3. **Navegador:** Memory → comparación de *heap snapshots*; busca *detached DOM nodes*, listeners no retirados, cachés sin límite, closures retenidos.
4. **Python:** `tracemalloc`, `objgraph`, `memray`.
5. Causas típicas: cachés y mapas sin límite, listeners/timers sin limpiar, referencias en closures, colas que crecen sin *backpressure*.

## 9. Observabilidad para depurar en producción

- Logs estructurados con nivel, id de petición y contexto; nunca secretos ni datos personales.
- Trazas distribuidas con **OpenTelemetry**; métricas RED (tasa, errores, duración).
- Banderas de característica y *rollback* rápido; reproducir con los datos anonimizados.
- Un error en producción sin reproducción: añade la telemetría que falta **antes** de adivinar.

## 10. Antipatrones

- Cambiar varias cosas a la vez.
- "Arreglar" ampliando timeouts, añadiendo `sleep`, reintentando a ciegas o capturando y registrando sin tratar.
- Silenciar tipos (`any`, `@ts-ignore`) o tests (`skip`, `xit`) para que pase.
- Corregir el síntoma en la capa de presentación cuando el dato incorrecto viene de otra capa.
- Declarar éxito sin repetir la reproducción original.
- Dejar logs, bloqueos o puntos de interrupción en el código.
