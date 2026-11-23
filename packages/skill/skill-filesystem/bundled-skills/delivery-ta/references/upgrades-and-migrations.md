# Actualizaciones y migraciones

> **Skill:** [`../SKILL.md`](../SKILL.md) · Cómo subir versiones y cambiar de tecnología sin romper el proyecto. Las versiones y fechas de soporte cambian: **consulta el calendario oficial y la guía de migración de la versión concreta** antes de empezar.

---

## 1. Principios

1. **Red de seguridad primero:** tests, tipos y CI funcionando en verde antes de actualizar. Sin pruebas, escribe las de caracterización de los flujos críticos.
2. **Una cosa por vez:** una versión mayor o una herramienta por PR; no mezcles actualización con refactors ni funciones nuevas.
3. **Incremental:** salta de mayor en mayor (no de la 4 a la 7 de golpe); en cada paso, el proyecto compila, pasa tests y es desplegable.
4. **Lee primero:** notas de versión, guía de migración y lista de cambios incompatibles; busca *codemods* oficiales.
5. **Reversible:** rama propia, commits pequeños, lockfile versionado, posibilidad de retroceder.
6. **Evidencia:** antes y después (tests, tamaño del *bundle*, tiempos, advertencias de consola).

## 2. Proceso para actualizar dependencias

1. **Inventario:** `pnpm outdated`/`npm outdated`, `uv pip list --outdated`, `cargo outdated`, `go list -u -m all`; separa **parches y menores** (bajo riesgo) de **mayores** (leer notas).
2. **Priorizar:** primero seguridad (alertas de Dependabot/`audit`), luego versiones fuera de soporte (EOL) y luego el resto.
3. **Parches y menores** en un PR agrupado (Dependabot/Renovate con *grouping* y periodo de espera de unos días para versiones recién publicadas).
4. **Mayores:** un PR por paquete o familia. Pasos: leer la guía → ejecutar el *codemod* → arreglar tipos y avisos → tests → probar manualmente los flujos afectados → revisar el tamaño del *bundle* y el rendimiento.
5. **Compatibilidad entre piezas:** matriz de versiones (React ↔ librerías de UI, TypeScript ↔ ESLint/herramientas, Node ↔ dependencias nativas, Python ↔ ruedas binarias). Si una dependencia clave no es compatible aún, **espera** o fija con un comentario y una fecha de revisión.
6. **Lockfile:** regénéralo con el gestor del proyecto (nunca a mano) y revisa el diff de versiones transitivas relevantes.
7. **Despliegue gradual** si el cambio afecta a producción (canary); monitoriza errores y latencias.
8. **Documenta** en el PR y el changelog los cambios de comportamiento y cómo retroceder.

## 3. Actualizar el runtime o el lenguaje

- **Node:** pasa a la **LTS activa** (los números pares pasan a LTS en octubre); mira el calendario de fin de vida; actualiza `.nvmrc`/`engines`, la imagen de Docker, la CI y los tipos (`@types/node`); prueba dependencias nativas. A finales de 2026 se ha anunciado un cambio del calendario de versiones futuras: comprueba en nodejs.org.
- **Python:** sube de una menor a la siguiente (3.12 → 3.13 → 3.14), actualiza `requires-python`, ruedas binarias, `ruff target-version`, y revisa advertencias de deprecación; `uv python pin`.
- **TypeScript:** de 5.x a 6 y a 7 (compilador nativo). Antes de subir a 7, comprueba que las herramientas que usan la API del compilador (typescript-eslint, `vue-tsc`, `svelte-check`, Astro, generadores de documentación, plugins de empaquetadores) declaran compatibilidad; si no, mantén `typescript@6` para ellas y usa el compilador nativo solo para `tsc --noEmit` donde funcione. Revisa los cambios de opciones por defecto (`strict`, `target`, `moduleResolution`, opciones retiradas).
- **Java/.NET/Go/Rust:** sigue las guías oficiales de cada lenguaje; `go fix`, `cargo fix --edition`.
- **Gestor de paquetes:** pnpm/npm/yarn: lee los cambios de valores por defecto (scripts de instalación, `minimumReleaseAge`, resolución de pares); cambia en un PR aislado.

## 4. Migraciones de framework o de librería (recetas)

| Migración | Enfoque |
|---|---|
| **React 18 → 19** | `npx codemod@latest react/19/migration-recipe`; `forwardRef` → `ref` como prop, `useFormState` → `useActionState`, revisar `propTypes` y `defaultProps` en funciones; pruebas con StrictMode |
| **Next.js (Pages → App Router)** | Incremental: ambas convivían; migra ruta a ruta; `params`/`searchParams`/`cookies()` son asíncronos desde 15; revisa el comportamiento de caché; codemod `@next/codemod` |
| **Tailwind v3 → v4** | `npx @tailwindcss/upgrade`; tema a `@theme` en CSS; utilidades renombradas (`shadow-sm` → `shadow-xs`, `outline-none` → `outline-hidden`); plugin de Vite en lugar de PostCSS; verifica el soporte de navegadores objetivo |
| **ESLint a configuración plana** | `npx @eslint/migrate-config`; plugins y *parsers* compatibles; o migra a Biome/oxlint en un PR separado |
| **Vue 2 → 3 / Nuxt 2 → 3+** | Build de migración, `@vue/compat`, ruta por ruta; librerías de terceros compatibles primero |
| **Angular** | `ng update` de una mayor a la siguiente; migraciones a componentes *standalone*, control flow y señales con los esquemáticos oficiales |
| **Webpack/CRA → Vite** | Mueve a Vite con el mismo conjunto de pruebas; variables `VITE_`, importaciones y alias; elimina CRA (descontinuado) |
| **JS → TypeScript** | `allowJs` + `checkJs` gradual; archivo por archivo (empieza por los límites y utilidades), `strict` por directorio; sin `any` nuevo |
| **CommonJS → ESM** | `"type": "module"`, extensiones en imports relativos, `exports`, sustituye `__dirname` (`import.meta.dirname`), revisa dependencias solo CJS |
| **Jest → Vitest** | API casi compatible (`vi.fn`, `vi.mock`); migra config, entorno (`jsdom`/`happy-dom`) y *mocks* de módulos |
| **ORM / base de datos** | Estrategia *expandir-contraer* (`backend-data-ta` §6); doble escritura y verificación antes de cambiar la lectura |
| **Monolito → servicios** | Primero modulariza dentro del monolito; extrae un servicio cuando haya un motivo (escala, equipo, ciclo de vida) con el patrón *strangler fig* |

## 5. Patrones de migración grande

- **Strangler fig:** nuevo y antiguo conviven detrás de la misma interfaz; el tráfico se mueve pieza a pieza hasta retirar lo antiguo.
- **Rama por abstracción:** introduce una interfaz, implementa la nueva detrás, conmuta con una *feature flag*.
- **Ejecución en paralelo ("shadow")** y comparación de resultados antes de conmutar (datos y cálculos críticos).
- **Migración de datos:** por lotes, idempotente, reanudable, con verificación (recuentos, sumas de control) y plan de retroceso.
- **Calendario y comunicación:** avisos de obsolescencia, fecha de retirada, guía para usuarios internos o externos.

## 6. Cuando la actualización falla

1. Lee el error completo; consulta la guía de migración y las incidencias de la librería (a menudo hay una solución conocida).
2. **Aísla:** revierte a la última versión que funcionaba y avanza en el paso más pequeño posible.
3. `pnpm why`/`npm ls` para versiones duplicadas o *peers* sin satisfacer; limpia cachés y reinstala desde el lockfile.
4. Si una dependencia bloquea: busca alternativa mantenida, parche temporal (`patch-package`, `pnpm patch`) con enlace a la incidencia, o pospón con una fecha de revisión.
5. **Nunca** silencies errores de tipos ni de pruebas para "terminar": documenta lo pendiente.

## 7. Deuda técnica: triage

Clasifica por **riesgo** (seguridad, fin de vida, cuellos de botella), **coste de no hacerlo** y **esfuerzo**. Propón al usuario un orden y un presupuesto de tiempo (por ejemplo una pequeña parte de cada iteración); ofrece los pasos como sugerencias, no como cambios no pedidos.
