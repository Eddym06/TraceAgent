# Bases de datos: modelado, consultas y migraciones

> **Skill:** [`../SKILL.md`](../SKILL.md) · SQL relacional (PostgreSQL y SQLite) y su acceso desde aplicaciones. Respeta el motor, el ORM y las convenciones que el proyecto ya use. Antes de cambiar datos reales: copia de seguridad y prueba en una copia.

---

## 1. Modelado

- **Normaliza hasta la tercera forma** y desnormaliza solo con una medición que lo justifique.
- **Claves primarias** siempre; identificadores ordenables (UUIDv7/ULID) o enteros `GENERATED ... AS IDENTITY`. Claves naturales con `UNIQUE`.
- **Restricciones en la base:** `NOT NULL` por defecto, `UNIQUE`, `CHECK` (rangos, estados válidos), `FOREIGN KEY` con `ON DELETE` pensado (`RESTRICT`/`CASCADE`/`SET NULL`).
- **Tipos correctos:**
  - Fechas: `timestamptz` (UTC); evita `timestamp` sin zona.
  - Dinero: `integer` en centavos o `numeric(p,s)`; nunca `float`.
  - Textos: `text` (PostgreSQL no gana nada con `varchar(n)`), colaciones y normalización Unicode conscientes.
  - Booleanos reales, enumeraciones como `text` + `CHECK` o tipo `enum` (cuesta modificarlos).
  - JSON/JSONB para datos semiestructurados **secundarios**, no para el núcleo relacional; indexa con GIN si lo consultas.
- **Auditoría:** `creado_en`, `actualizado_en` (trigger o capa de aplicación), `creado_por` en tablas relevantes; tablas de historial o *temporal tables* para cambios críticos.
- **Borrado lógico** (`eliminado_en`) solo cuando haya un requisito de recuperación o auditoría; complica consultas, índices únicos (índices parciales `WHERE eliminado_en IS NULL`) y privacidad (borrado real bajo RGPD).
- **Multi-inquilino:** columna `tenant_id` en todas las tablas, parte de los índices e invariantes únicas, y **Row-Level Security** en PostgreSQL.
- Convenciones de nombres consistentes (`snake_case`, plural o singular, uno solo).

## 2. Índices

| Tipo | Cuándo |
|---|---|
| **B-tree** (por defecto) | Igualdad, rangos, ordenación |
| **Compuesto** | Consultas que filtran por varias columnas: orden = igualdades primero, luego rango/orden; sirve para prefijos |
| **Parcial** (`WHERE …`) | Subconjuntos frecuentes (`estado = 'pendiente'`, no eliminados) |
| **Cubriente** (`INCLUDE`) | Evitar acceder a la tabla en consultas calientes |
| **GIN** | `jsonb`, arrays, búsqueda de texto (`tsvector`), `pg_trgm` (búsqueda difusa) |
| **BRIN** | Tablas enormes con orden natural (series temporales) |
| **Expresión** | `lower(email)` cuando comparas sin distinguir mayúsculas |
| **pgvector (HNSW/IVFFlat)** | Búsqueda por similitud de embeddings |

- Indexa **claves foráneas** y las columnas de filtros y ordenaciones reales; no indexes todo (cada índice cuesta en escritura y espacio).
- En producción crea índices con `CREATE INDEX CONCURRENTLY` (sin bloquear escrituras).
- Elimina índices no usados (`pg_stat_user_indexes`).

## 3. Consultas y acceso

- **Siempre parametrizadas.** Nombres dinámicos de columna/tabla desde una lista permitida.
- **Evita N+1:** carga relaciones con `JOIN`, `IN (…)`, `include`/`selectinload`/`joinedload` o *dataloaders*; vigila las consultas por petición en desarrollo (log de consultas, `drizzle`/`prisma` en modo `log: ['query']`, `echo=True`).
- Selecciona solo las columnas necesarias; evita `SELECT *` en rutas calientes.
- **Paginación por cursor / *keyset*** (`WHERE (creado, id) < ($1, $2) ORDER BY creado DESC, id DESC LIMIT n`) en lugar de `OFFSET` grande.
- **Agregaciones y informes:** SQL directo o vistas (materializadas si son costosas y toleran retraso), no bucles en la aplicación.
- **ORM vs SQL:** el ORM aporta tipado y migraciones; para consultas complejas usa el constructor de SQL del propio ORM o SQL con tipos generados (`sqlc`, `kysely`, `Drizzle sql`).
  - **Drizzle** (ligero, SQL cercano, migraciones con Drizzle Kit), **Prisma** (DX y cliente tipado, esquema declarativo), **Kysely** (constructor tipado), **SQLAlchemy 2.0** (Python; estilo declarativo y `select()`; `asyncio` con `asyncpg`/`aiosqlite`), **SQLModel**, **sqlc** (Go/TS con SQL puro), **GORM/sqlx/pgx** (Go).
- Lecturas costosas contra **réplica de lectura** solo si toleras retraso.

## 4. Diagnóstico de consultas lentas

1. **Identifica** las consultas caras: `pg_stat_statements` (PostgreSQL), registro de consultas lentas (`log_min_duration_statement`), trazas de la aplicación.
2. **Plan de ejecución:** `EXPLAIN (ANALYZE, BUFFERS)`; busca `Seq Scan` sobre tablas grandes, estimaciones muy distintas de las reales (estadísticas obsoletas: `ANALYZE`), `Sort` en disco, bucles anidados con muchas iteraciones.
3. **Arregla** con índice adecuado, reescritura (evita funciones sobre columnas indexadas, `OR` que impiden índices, `LIKE '%x'`), límite de resultados, o precálculo.
4. **Verifica** con el plan nuevo y con una medición de latencia real; mantén la consulta cubierta por una prueba de rendimiento si es crítica.
5. SQLite: `EXPLAIN QUERY PLAN`, `PRAGMA optimize`, índices; `ANALYZE`.

## 5. Transacciones y concurrencia

- **Aislamiento por defecto** `READ COMMITTED` (PostgreSQL). Usa `REPEATABLE READ` o `SERIALIZABLE` (con reintentos ante `40001`) cuando una invariante dependa de varias filas.
- Transacciones **cortas**: sin llamadas de red ni esperas de usuario dentro.
- **Evita condiciones de carrera** con operaciones atómicas (`UPDATE … SET stock = stock - 1 WHERE stock > 0`), `INSERT … ON CONFLICT`, `SELECT … FOR UPDATE`, restricciones `UNIQUE`, o bloqueo optimista (`version`).
- **Colas en base de datos:** `SELECT … FOR UPDATE SKIP LOCKED` permite varios trabajadores sin pisarse.
- **Interbloqueos:** orden consistente de adquisición de bloqueos, transacciones cortas, reintento ante `40P01`.
- **Patrón *outbox*:** guarda el evento en la misma transacción que el cambio y publícalo después con un proceso aparte (evita la doble escritura base de datos + broker).

## 6. Migraciones

**Herramientas:** Drizzle Kit, Prisma Migrate, Alembic (SQLAlchemy), Flyway/Liquibase, Atlas, goose, `golang-migrate`, Rails/Django/Laravel integradas. Usa la del proyecto; las migraciones se versionan, son inmutables una vez aplicadas y se ejecutan en CI.

**Reglas**
1. **Una migración = un cambio pequeño y revisable**, con *up* y, si es posible, *down* o plan de retroceso.
2. **Compatibilidad hacia atrás:** el código antiguo debe funcionar con el esquema nuevo durante el despliegue (y el nuevo con el antiguo si hay retroceso).
3. **Prueba** desde cero **y** sobre una copia de producción (o datos representativos), con tiempos medidos.
4. **Copia de seguridad** antes de cambios destructivos; `lock_timeout` y `statement_timeout` en la sesión de migración para no bloquear la aplicación.

**Patrón expandir → migrar → contraer (sin parada)**
| Fase | Pasos |
|---|---|
| **Expandir** | Añade columna/tabla/índice **nullable o con valor por defecto**, sin cambiar el comportamiento |
| **Desplegar** | El código escribe en ambos lados (o lee con *fallback*) |
| **Migrar datos** | *Backfill* por lotes (miles de filas por vez, con pausas), idempotente y reanudable |
| **Cambiar** | El código lee del nuevo esquema |
| **Contraer** | En un despliegue posterior: elimina columnas/tablas antiguas, añade `NOT NULL`/restricciones |

**Operaciones peligrosas en PostgreSQL y cómo evitarlas**
- `ADD COLUMN` con valor por defecto constante es instantáneo (PG 11+); con valor volátil reescribe la tabla.
- `CREATE INDEX CONCURRENTLY`; para restricciones: `ADD CONSTRAINT … NOT VALID` y luego `VALIDATE CONSTRAINT`.
- Cambiar el tipo de una columna reescribe la tabla: crea columna nueva y migra.
- **No renombres ni elimines** columnas en el mismo despliegue en que el código aún las usa.
- `ALTER TABLE` toma bloqueos: ejecútalo en horas valle con `lock_timeout` bajo y reintentos.

**SQLite:** muchas alteraciones requieren recrear la tabla (`ALTER TABLE` limitado); las herramientas lo automatizan. Haz copia del archivo antes (`.backup`).

## 7. SQLite en serio

- Activa `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, `PRAGMA busy_timeout = 5000`, `PRAGMA synchronous = NORMAL` (con WAL), y tablas `STRICT` cuando quieras tipos estrictos.
- **Un solo escritor a la vez:** transacciones cortas; para concurrencia alta de escritura considera PostgreSQL.
- Una conexión de escritura serializada y varias de lectura; cuidado con procesos múltiples sobre el mismo archivo en volúmenes de red (no soportado de forma fiable).
- Copias consistentes con `sqlite3 db ".backup 'copia.db'"` o `VACUUM INTO`; replicación continua con **Litestream** o LiteFS.

## 8. PostgreSQL en producción

- **Pooling de conexiones:** pool de la aplicación dimensionado (no más conexiones totales que las que la base soporta) o **PgBouncer**/pooler gestionado; en modo *transaction pooling* ten en cuenta las sentencias preparadas y el estado de sesión.
- `statement_timeout`, `idle_in_transaction_session_timeout` y `lock_timeout` configurados.
- **Autovacuum** vigilado; evita transacciones largas que lo bloqueen; monitoriza el tamaño (*bloat*) y los índices.
- **Particionado** (por fecha/tenant) cuando las tablas superen cientos de millones de filas o necesites expirar datos rápido.
- **Extensiones útiles:** `pg_stat_statements`, `pg_trgm`, `pgvector`, `pgcrypto`, `citext`, `postgis`, `timescaledb` (series temporales).
- **Roles:** uno de migraciones (con DDL) y otro de aplicación (solo DML) con mínimo privilegio; sin superusuario.
- **Copias y recuperación:** copias automáticas + **PITR** (recuperación a un instante); **probar la restauración** de forma periódica; objetivos RPO/RTO definidos.
- Alta disponibilidad y réplicas: gestionadas por el proveedor salvo que haya una razón para operar tú.

## 9. Redis/Valkey y caché

- Úsalo para caché, límites de tasa, sesiones efímeras y colas ligeras, **no** como única fuente de verdad.
- **Caché-aside**: leer de caché, si falla leer de la base y guardar con **TTL**; invalidación explícita al cambiar el dato; claves versionadas (`usuario:42:v3`).
- Protege contra **estampida** (muchos fallos simultáneos): bloqueo de reconstrucción, TTL con *jitter*, caché "stale-while-revalidate".
- Dimensiona memoria y política de expulsión (`allkeys-lru`); no guardes datos sensibles sin cifrar ni sin TTL.

## 10. Búsqueda y vectores

- **Texto:** empieza con `tsvector` + GIN o `pg_trgm` de PostgreSQL; salta a Meilisearch, Typesense o Elasticsearch/OpenSearch cuando necesites relevancia avanzada, facetas o escala.
- **Vectores/embeddings:** `pgvector` (HNSW) hasta millones de vectores; filtros por metadatos en la misma consulta; normaliza permisos en la recuperación; guarda la versión del modelo de embeddings.

## 11. Datos de prueba y semillas

- Semillas **sintéticas** y deterministas para desarrollo; nunca copias de producción con datos reales.
- Fábricas de datos en tests; base aislada por *worker*; migraciones aplicadas desde cero en CI.

## 12. Lista de comprobación de un cambio de esquema

- [ ] Restricciones e índices para las consultas reales.
- [ ] Migración pequeña, compatible hacia atrás, probada en copia con datos representativos y con tiempos medidos.
- [ ] Plan de retroceso y copia de seguridad previa si es destructiva.
- [ ] Sin bloqueos largos (`CONCURRENTLY`, `NOT VALID`, `lock_timeout`).
- [ ] Código desplegable antes y después de la migración.
- [ ] Documentación y tipos/ORM regenerados.
