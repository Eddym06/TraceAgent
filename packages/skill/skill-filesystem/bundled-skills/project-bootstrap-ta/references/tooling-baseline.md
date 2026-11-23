# Tooling base: calidad, automatización y estructura

> **Skill:** [`../SKILL.md`](../SKILL.md) · Qué dejar configurado en un proyecto nuevo (o añadir a uno que no lo tenga). Las plantillas listas para copiar están en `../assets/templates/`. Adáptalas: no pegues archivos sin leer cada línea.

---

## 1. Estructura de carpetas

```
proyecto/
├─ src/                 # código de la aplicación o biblioteca
├─ tests/               # pruebas (o junto al código si el proyecto ya lo hace así)
├─ docs/                # decisiones (ADR), arquitectura, guías largas
├─ scripts/             # automatización del repositorio
├─ public/ o assets/    # estáticos
├─ .github/workflows/   # CI
├─ .editorconfig  .gitignore  .env.example  README.md  LICENSE (si procede)
└─ package.json | pyproject.toml | Cargo.toml | go.mod   (+ lockfile versionado)
```

- Estructura **plana primero**; extrae un paquete cuando haya un segundo consumidor real.
- Python: layout `src/<paquete>/` y `tests/`. Node: `src/`, `dist/` ignorado.
- Un `README` por paquete en un monorepo; el raíz explica cómo se relacionan.

## 2. TypeScript

- `strict: true` y, mejor, `noUncheckedIndexedAccess`, `noImplicitOverride`, `verbatimModuleSyntax`, `isolatedModules`.
- **Resolución de módulos:** aplicaciones empaquetadas con Vite/Next → `module: "ESNext"`, `moduleResolution: "Bundler"`. Bibliotecas y herramientas Node sin empaquetador → `module: "NodeNext"`.
- `"type": "module"` (ESM) salvo que haya un motivo concreto; exporta con `exports` en bibliotecas y publica tipos.
- Script `typecheck` aparte del build (`tsc --noEmit`, o `tsgo` con el compilador nativo si todas las herramientas son compatibles).
- Valida **en las fronteras** (entrada HTTP, variables de entorno, archivos, JSON externo) con Zod/Valibot/ArkType; confía en el tipado dentro del programa.
- Variables de entorno: un módulo `env.ts` que las valida al arrancar y falla con un mensaje claro.

## 3. Python

- **uv**: `uv init`, `uv add`, `uv sync --locked`, `uv run`; dependencias de desarrollo en `[dependency-groups]`.
- **ruff** para lint y formato (`ruff check`, `ruff format`); reglas mínimas `E,F,I,UP,B,SIM` y `S` (seguridad) en código de servicio.
- **pytest** (+ `pytest-cov`, `hypothesis` si hay lógica con muchas combinaciones); `testpaths = ["tests"]`.
- Tipos: `pyright` o `mypy` en modo estricto progresivo; Pydantic v2 para modelos y validación de configuración (`pydantic-settings`).
- Fija `requires-python` y `.python-version`.

## 4. Lint y formato

| Opción | Cuándo |
|---|---|
| **Biome** (un binario para lint+formato) | Proyectos nuevos de JS/TS que quieren simplicidad |
| **ESLint (configuración plana) + Prettier** | Ecosistemas con muchos plugins (React, Vue, Next, Testing Library, a11y) |
| **oxlint** (+ formateador) | Repositorios grandes donde la velocidad importa |
| **ruff** | Python |
| **gofmt/golangci-lint**, **rustfmt/clippy** | Go y Rust |

Una sola herramienta de formato; la CI ejecuta el modo "comprobar" (`--check`). Respeta la configuración existente.

## 5. Tests

| Capa | Herramienta por defecto |
|---|---|
| Unitarios y de integración (TS) | **Vitest** (con `@vitest/coverage-v8`) |
| Componentes | Testing Library + Vitest (modo navegador de Vitest para componentes que necesitan DOM real) |
| End-to-end | **Playwright** (trazas y capturas en fallo, proyectos por navegador) |
| API | Supertest/`fetch` contra la app en memoria; contratos con OpenAPI |
| Python | pytest, `httpx.AsyncClient` para FastAPI, `testcontainers` para dependencias reales |
| Regresión visual | Playwright (`toHaveScreenshot`) o el modo visual de Vitest |

Detalle de qué probar y cómo escribir tests: skill `debug-test-ta`.

## 6. Scripts estándar

Expón siempre los mismos nombres para humanos y CI:

| Script | Hace |
|---|---|
| `dev` | Servidor de desarrollo con recarga |
| `build` | Compilación de producción |
| `test` | Suite completa de tests rápidos |
| `lint` | Lint y comprobación de formato |
| `typecheck` | Verificación de tipos |
| `format` | Formatea en sitio |
| `check` | `lint` + `typecheck` + `test` (lo que ejecutan los hooks y la CI) |

En Python, equivalentes con `uv run` en `pyproject.toml` (`[tool.poe]`), `justfile` o `Makefile`.

## 7. Hooks de Git

- **lefthook** (binario único, rápido), **husky + lint-staged** o **pre-commit** (Python): ejecutan formato y lint solo sobre archivos modificados al hacer commit, y tests rápidos al hacer push.
- No saltes hooks (`--no-verify`) para "pasar"; arregla la causa.
- Mantén los hooks por debajo de ~10 s; lo lento va a la CI.

## 8. CI en GitHub Actions

Reglas de una CI sana (plantillas en `../assets/templates/`):

1. **Permisos mínimos:** `permissions: contents: read` a nivel de flujo; amplía solo en el job que lo necesite.
2. **`concurrency`** con `cancel-in-progress` para no acumular ejecuciones.
3. **`timeout-minutes`** en cada job.
4. **Instalación reproducible:** `pnpm install --frozen-lockfile`, `npm ci`, `uv sync --locked`.
5. **Caché** del gestor de paquetes (acciones oficiales de setup lo traen).
6. **Acciones de terceros fijadas por SHA de commit** (con comentario de versión) y actualizadas por Dependabot/Renovate; evita `pull_request_target` con código no confiable; nunca imprimas secretos.
7. **`persist-credentials: false`** en `actions/checkout` si no vas a hacer push.
8. **Matrix** de versiones de runtime solo si es biblioteca; una versión LTS basta para aplicaciones.
9. Orden: lint → tipos → tests → build. El job de despliegue depende de todos y usa un `environment` con aprobaciones si es producción.
10. Para publicar paquetes: **publicación de confianza (OIDC)** y procedencia en vez de tokens de larga duración (`security-ta`).

## 9. Dependencias

- Dependabot o Renovate semanal, agrupando actualizaciones menores y de parche, con **periodo de espera** para versiones recién publicadas (reduce el riesgo de paquetes comprometidos; `security-ta`).
- Bloquea scripts de instalación de terceros por defecto (pnpm: lista `onlyBuiltDependencies`; npm: `ignore-scripts` y permitir los necesarios).
- Auditoría en CI (`pnpm audit`, `npm audit`, `pip-audit`/`uv audit`, `cargo audit`) con umbral razonable, sin romper la CI por avisos sin solución.

## 10. Variables de entorno y configuración

- `.env` fuera de git, `.env.example` con **todas** las claves y valores ficticios o vacíos, con comentario de qué hace cada una.
- Configuración tipada y validada al arrancar; falla rápido con un mensaje legible.
- Separa configuración (entorno) de secretos (gestor de secretos del hosting o de la CI).
- Nunca valores de producción en el repositorio.

## 11. Docker (si el proyecto se despliega en contenedor)

- **Multi-stage**: dependencias → build → runtime mínimo (`-slim`, `distroless` o `alpine` según compatibilidad).
- **Usuario no root**, `HEALTHCHECK` o sonda del orquestador, `EXPOSE` informativo, sin secretos en capas.
- `.dockerignore` con `node_modules`, `.git`, `.env`, `dist`, tests.
- Fija la imagen base por versión (y por digest en producción); reconstruye periódicamente para parches.
- Compose para desarrollo local con la base de datos y servicios auxiliares; `docker compose up` debe bastar.

## 12. Documentación mínima

`README.md` con: qué es, requisitos, instalación, comandos, variables de entorno, estructura, cómo probar, cómo desplegar y cómo contribuir. Plantilla en `../assets/templates/README.template.md`. Decisiones importantes en `docs/adr/NNNN-titulo.md` (contexto, decisión, alternativas, consecuencias).

## 13. Observabilidad básica

- Logs **estructurados** (JSON en producción) con nivel, id de petición y sin datos personales ni secretos.
- Endpoint o comando de salud (`/healthz`); métricas y trazas con **OpenTelemetry** cuando el servicio sea de producción.
- Manejo global de errores con respuesta consistente (para APIs, formato Problem Details; `backend-data-ta`).
