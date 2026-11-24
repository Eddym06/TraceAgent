---
name: backend-data-ta
description: "Diseño e implementación de backends y datos: APIs REST (contrato, códigos, errores Problem Details, paginación, idempotencia, webhooks), esquemas SQL, índices, transacciones, migraciones sin tiempo de inactividad, SQLite/PostgreSQL, ORMs, colas, caché y fiabilidad (timeouts, reintentos, observabilidad con OpenTelemetry). Úsala al crear o cambiar endpoints, modelos, consultas, migraciones, trabajos en segundo plano o integraciones, y al diagnosticar consultas lentas."
---

# backend-data-ta — APIs, datos y servicios fiables

Un backend se juzga por su contrato, por sus datos y por cómo falla. Diseña los tres a propósito. Carga también `working-agreement-ta`; para seguridad de endpoints y consultas, `security-ta`.

## 1. Modo de trabajo

| El usuario pide | Haces |
|---|---|
| "crea la API / el endpoint / el modelo / la migración" | **Construir**: contrato primero, validación en la frontera, pruebas y migración segura |
| "va lento", "consulta lenta", "se cae con carga" | **Medir y arreglar** (`debug-test-ta`, `references/databases.md` §4, `reliability.md`) |
| "¿cómo diseñarías…?", "revisa mi esquema/API" | **Analizar sin editar**: hallazgos por impacto con evidencia y alternativas |
| "migra la base / cambia el esquema" | **Migración segura**: expandir → migrar → contraer, con copia de seguridad y prueba previa (`databases.md` §5) |

## 2. Principios

1. **Contrato primero:** define recursos, entradas, salidas y errores (OpenAPI o tipos compartidos) antes del código; el contrato es lo que el cliente ve.
2. **Valida en la frontera, confía dentro:** esquema (Zod/Valibot, Pydantic) a la entrada; tipos y restricciones de base de datos como segunda barrera.
3. **La base de datos garantiza la integridad:** claves, `NOT NULL`, `UNIQUE`, `CHECK`, claves foráneas; no dependas solo del código de aplicación.
4. **Idempotencia y reintentos seguros** en operaciones que cambian estado, en especial pagos, webhooks y colas.
5. **Todo tiene un tiempo máximo** (red, base de datos, tareas) y un límite (tamaño, página, tasa).
6. **Errores consistentes y legibles** para máquinas y personas, sin filtrar detalles internos.
7. **Observable desde el día uno:** logs estructurados, métricas y trazas; id de correlación.
8. **Evolucionable:** cambios aditivos y compatibles hacia atrás; esquema migrable sin parar el servicio.
9. **Lo simple primero:** un monolito modular con PostgreSQL (o SQLite) resuelve la mayoría; no añadas colas, caché ni servicios hasta que una medición lo pida.

## 3. Flujo para un endpoint o funcionalidad

1. Modela el **recurso y las reglas de negocio**; identifica invariantes (qué nunca debe pasar).
2. Define **ruta, método, entradas, salidas, errores y autorización** (`api-design.md`).
3. Diseña los **datos**: tablas, restricciones, índices para las consultas reales (`databases.md`).
4. Implementa por capas finas: manejador (HTTP) → servicio (reglas) → repositorio (consultas); sin lógica de negocio en el manejador ni SQL en el servicio si el proyecto separa capas; respeta la estructura existente.
5. **Autorización explícita** en cada operación y filtros por propietario/inquilino en las consultas.
6. **Pruebas:** casos felices, validación, errores, autorización, concurrencia/idempotencia y la migración (`debug-test-ta`).
7. **Documenta** el contrato (OpenAPI actualizado o comentarios de tipo) y los cambios de comportamiento.
8. Revisa el plan de consultas de las rutas calientes y los límites de paginación.

## 4. Decisiones frecuentes (resumen)

| Pregunta | Respuesta por defecto |
|---|---|
| ¿Base de datos? | **PostgreSQL** en producción multiusuario; **SQLite** (WAL) para apps locales, herramientas y bajo tráfico |
| ¿REST, GraphQL, tRPC, gRPC? | **REST + OpenAPI** como regla; tRPC si cliente y servidor son TypeScript del mismo repositorio; GraphQL con clientes muy variados; gRPC entre servicios internos |
| ¿ORM o SQL? | ORM/constructor tipado para CRUD (**Drizzle**, **Prisma**, **SQLAlchemy 2**), SQL directo para informes y consultas complejas; siempre parametrizado |
| ¿Identificadores? | **UUIDv7** o ULID (ordenables) o enteros; nunca expongas secuencias si el orden o el recuento son sensibles |
| ¿Dinero? | Entero en la unidad mínima (centavos) o `NUMERIC`; nunca `float` |
| ¿Fechas? | `timestamptz` en UTC; zona horaria al presentar |
| ¿Tareas lentas? | Cola + trabajador (`202 Accepted` + recurso de estado); colas en Postgres (`SKIP LOCKED`) antes que otro broker |
| ¿Caché? | Después de medir; con TTL e invalidación claras |
| ¿Tiempo real? | **SSE** para flujo servidor→cliente; WebSockets si es bidireccional |
| ¿Archivos? | Almacenamiento de objetos con URLs firmadas; en la base solo metadatos |

## 5. Qué leer

| Necesidad | Archivo |
|---|---|
| Diseño de API: rutas, códigos, errores, paginación, idempotencia, versionado, webhooks | `references/api-design.md` |
| Esquema, índices, transacciones, migraciones, SQLite/PostgreSQL, ORMs | `references/databases.md` |
| Timeouts, reintentos, colas, caché, observabilidad, despliegue seguro | `references/reliability.md` |

## 6. Informe

```
Contrato: <rutas o funciones nuevas/cambiadas; compatibilidad>
Datos: <tablas, restricciones, índices; migración y su reversibilidad>
Pruebas: <qué se cubre y resultado>
Riesgos / suposiciones: <carga esperada, decisiones, lo no verificado>
Sugerencias: <con propose_next_actions disponible, omite esta línea y ofrécelas en la tarjeta; sin la herramienta, hasta 5 como qué · por qué · esfuerzo>
```
