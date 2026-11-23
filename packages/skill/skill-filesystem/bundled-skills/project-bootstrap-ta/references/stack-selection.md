# Elegir la pila según el objetivo

> **Skill:** [`../SKILL.md`](../SKILL.md) · Tablas de decisión para proyectos nuevos. Son valores por defecto a finales de 2026: confirma versiones y estado de mantenimiento antes de fijar una dependencia (el ecosistema cambia). Si el usuario o su organización ya usan una pila, **esa gana**.

---

## 1. Criterios (en este orden)

1. Lo que el usuario ya domina o ya usa en otros proyectos.
2. Qué exige el despliegue (hosting disponible, coste, latencia, offline).
3. Madurez y mantenimiento activo (releases recientes, documentación, comunidad).
4. Menos piezas: cada servicio, librería o lenguaje extra es coste permanente.
5. Rendimiento y escalado **reales** previstos, no hipotéticos.

## 2. Por tipo de proyecto

| Objetivo | Opción por defecto | Alternativas y cuándo |
|---|---|---|
| **Landing, portafolio, sitio de contenido** | **Astro** (HTML primero, islas) o **Vite + TypeScript vanilla** con CSS propio | Next.js si habrá app detrás; Eleventy/Hugo si es solo contenido; WordPress/CMS si el cliente edita |
| **App web full-stack (SaaS, dashboard con login)** | **Next.js** (App Router) con TypeScript y Postgres | **React Router (modo framework)**, **Nuxt** (Vue), **SvelteKit**, **Remix**; Rails/Laravel/Django si el equipo los conoce y el producto es de CRUD |
| **SPA sin servidor propio** | **Vite + React/Vue/Svelte** + TypeScript | Con backend-as-a-service (Supabase, Firebase, Appwrite) si no se quiere API propia |
| **API / backend** | **TypeScript**: Hono o Fastify (ligeros), NestJS (estructura empresarial). **Python**: FastAPI + Pydantic | **Go** (`net/http` + `sqlc`) para servicios de alto rendimiento y binarios únicos; **Rust** (Axum) si el rendimiento y la seguridad de memoria son críticos; Django/Rails para back-office |
| **CLI / automatización** | **Node + TypeScript** (commander, citty) o **Python** (typer) | **Go** (cobra) o **Rust** (clap) para binarios autónomos |
| **App de escritorio** | **Tauri 2** (interfaz web + Rust, ligero) | **Electron** si necesitas Node completo o ecosistema maduro; Flutter o .NET MAUI para UI nativa; PWA si basta con instalar |
| **App móvil** | **Expo (React Native)** con TypeScript | **Flutter**, **Kotlin/Swift** nativos si necesitas APIs de plataforma o rendimiento extremo; PWA si no hace falta tienda |
| **Datos, análisis, ML** | **Python con uv**, pandas/Polars, Jupyter o marimo, scikit-learn/PyTorch | DuckDB para análisis local; R si el equipo lo usa; dbt para transformaciones SQL |
| **Bot / agente / integración** | **TypeScript o Python** con el SDK oficial del servicio | Frameworks de agentes solo si aportan estado, herramientas y trazas que no quieres construir |
| **Biblioteca / paquete** | **TypeScript** con `tsdown`/`tsup` o **Python** con `uv build` | Rust/Go según el ecosistema destino |
| **Videojuego / 3D interactivo** | **Three.js / React Three Fiber** (web), **Godot** o **Unity** | Bevy (Rust) si se busca ECS y código |

## 3. Lenguaje y runtime

- **TypeScript** para web, herramientas y servicios con equipo mixto. Usa la **LTS activa de Node** (a finales de 2026 la línea 26 entra en LTS; la 24 está en mantenimiento): confírmalo en nodejs.org. TypeScript 7 (compilador nativo) ya es estable, pero herramientas que usan la API del compilador (typescript-eslint, `vue-tsc`, `svelte-check`, Astro, generadores de documentación) pueden requerir seguir en TypeScript 6 hasta que su compatibilidad esté declarada: **comprueba la matriz de compatibilidad antes de subir**.
- **Python** (3.12+, preferible 3.13) para datos, IA, scripting y APIs; usa **uv** para entornos y dependencias.
- **Go** para servicios y CLI con despliegue sencillo; **Rust** cuando el rendimiento y la corrección lo justifiquen; **Java/Kotlin** y **C#/.NET** si el entorno es corporativo.
- Alternativas de runtime (Bun, Deno) solo si el usuario las pide o el proyecto las exige: respeta su compatibilidad con las dependencias elegidas.

## 4. Gestor de paquetes y build

| Ecosistema | Por defecto | Notas |
|---|---|---|
| Node | **pnpm** (monorepos, disco, estrictez) o **npm** (simplicidad) | Fija `packageManager` en `package.json` y usa Corepack o la acción oficial de CI; respeta el lockfile existente |
| Python | **uv** (`uv init`, `uv add`, `uv sync --locked`, `uv run`) | Estructura `src/`, `pyproject.toml`, `uv.lock`, `.python-version` |
| Build web | **Vite** (empaquetado y dev server) | Para librerías: `tsdown` o `tsup` |
| Monorepo | **pnpm workspaces** (+ Turborepo o Nx si necesitas caché de tareas) | Solo si hay más de un paquete real con consumidores distintos |
| Rust / Go | `cargo` / `go` | Herramientas estándar del lenguaje |

## 5. Datos

| Necesidad | Por defecto |
|---|---|
| Prototipo, app local, herramienta de escritorio, bajo tráfico | **SQLite** (WAL activado, copias con `.backup`) |
| Producción multiusuario | **PostgreSQL** gestionado (Neon, Supabase, RDS, Cloud SQL, Fly/Railway) |
| Caché, colas ligeras, rate limiting | **Redis/Valkey**; para colas fiables, el broker que ya tengas (Postgres con `SKIP LOCKED`, SQS, RabbitMQ) |
| Búsqueda | Postgres FTS o `pg_trgm` primero; Meilisearch/Typesense/Elasticsearch cuando haga falta |
| Archivos | Almacenamiento de objetos (S3 compatible); no los guardes en la base |
| Series temporales / analítica | DuckDB, ClickHouse o extensiones de Postgres según volumen |
| ORM / acceso | TypeScript: **Drizzle** o **Prisma**; Python: **SQLAlchemy 2** (+ Alembic) o **SQLModel**; Go: `sqlc`/`pgx` |

Detalle de esquemas, migraciones e índices: skill `backend-data-ta`.

## 6. Autenticación

- **No inventes autenticación.** Usa una librería o un proveedor mantenido: Better Auth, Auth.js, Clerk, Supabase Auth, Keycloak/Zitadel (autoalojado), o el sistema de sesiones del framework (Django, Rails, Laravel). Verifica que el proyecto elegido siga mantenido.
- Prefiere **passkeys/WebAuthn** y SSO (OIDC) cuando el producto lo permita; contraseñas con **argon2id** o scrypt si las hay.
- Detalle y errores comunes: skill `security-ta`.

## 7. Despliegue

| Proyecto | Opciones habituales |
|---|---|
| Sitio estático / SPA | Cloudflare Pages, Netlify, Vercel, GitHub Pages, Firebase Hosting |
| App Next/Nuxt/SvelteKit | Vercel, Cloudflare, Netlify, Fly.io, Railway, o contenedor propio |
| API en contenedor | Fly.io, Railway, Render, Cloud Run, ECS/App Runner, VPS con Docker/Coolify |
| Cron y tareas | Cloud Scheduler, GitHub Actions programadas, colas del proveedor |
| Todo local / sin nube | Docker Compose en un VPS o en la máquina del usuario |

Elige según lo que el usuario ya tenga cuenta y presupuesto; no crees cuentas ni recursos de pago sin permiso. Detalle de despliegue y CI/CD: skill `delivery-ta`.

## 8. Cuando el usuario no dice nada

Con una petición vaga ("hazme una web de mi negocio", "una app para gestionar X"):

1. Deduce el tipo de proyecto y elige **la opción más simple que funcione** (p. ej. Astro para un sitio de negocio; Next + Postgres para una app con cuentas; SQLite + FastAPI para una herramienta interna).
2. Declara en una línea: "Uso X porque Y; si prefieres Z, cambio ahora".
3. Entrega un corte vertical que se ve y se ejecuta; las decisiones profundas (marca, autenticación, pagos) quedan como sugerencias, no como supuestos escondidos.
