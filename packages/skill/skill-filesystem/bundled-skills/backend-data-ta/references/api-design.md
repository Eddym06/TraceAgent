# Diseño de APIs

> **Skill:** [`../SKILL.md`](../SKILL.md) · Contrato, semántica HTTP, errores, paginación, idempotencia, evolución y webhooks. Si el proyecto ya tiene convenciones de API, **síguelas** aunque difieran de esto.

---

## 1. Recursos y rutas

- **Sustantivos en plural** para recursos: `/pedidos`, `/pedidos/{id}`, `/pedidos/{id}/lineas`. Acciones que no encajan como CRUD: subrecurso o verbo explícito (`POST /pedidos/{id}/cancelar`).
- Anidamiento de un solo nivel; más, mediante parámetros o recursos propios.
- Nombres coherentes (un único estilo: `snake_case` o `camelCase` en JSON, no ambos), fechas ISO 8601 en UTC (`2026-11-23T18:30:00Z`), dinero como entero + moneda (`{ "importe": 1990, "moneda": "EUR" }`), enumeraciones en cadena estable, ids como cadenas.
- Campos nuevos son **aditivos**; los clientes ignoran campos desconocidos.

## 2. Métodos y códigos

| Método | Uso | Éxito | Notas |
|---|---|---|---|
| `GET` | Leer | `200` | Seguro e idempotente; nunca cambia estado |
| `POST` | Crear o acción | `201` + `Location`, o `202` si es asíncrono | No idempotente salvo con clave de idempotencia |
| `PUT` | Reemplazar | `200`/`204` | Idempotente |
| `PATCH` | Cambios parciales | `200`/`204` | Define el formato (JSON Merge Patch o JSON Patch) |
| `DELETE` | Borrar | `204` | Idempotente; segunda llamada: `204` o `404`, decide y documenta |

Códigos de error más útiles: `400` entrada mal formada · `401` sin autenticar · `403` sin permiso · `404` no existe (o no visible) · `405` método no permitido · `409` conflicto de estado · `412` precondición (ETag) fallida · `413` cuerpo demasiado grande · `415` tipo no soportado · `422` validación semántica · `429` límite de tasa (+ `Retry-After`) · `500` fallo inesperado · `503` no disponible (+ `Retry-After`). Un `200` con `{ "error": … }` es un defecto.

## 3. Errores: Problem Details (RFC 9457)

Formato único para todos los errores (`Content-Type: application/problem+json`):

```json
{
  "type": "https://api.ejemplo.com/errores/stock-insuficiente",
  "title": "Stock insuficiente",
  "status": 409,
  "detail": "Quedan 2 unidades de SKU-123 y se pidieron 5.",
  "instance": "/pedidos/8f3c",
  "code": "STOCK_INSUFICIENTE",
  "errors": [{ "campo": "lineas[0].cantidad", "mensaje": "Máximo 2" }],
  "traceId": "01HZX…"
}
```
- `code` estable y documentado para que el cliente decida; `title` y `detail` para personas.
- Errores de validación: lista por campo con ruta.
- **Nunca** trazas de pila, SQL ni rutas internas en la respuesta; el detalle va a los logs con `traceId`.
- Manejador global que convierte excepciones en este formato y asigna `500` genérico a lo inesperado.

## 4. Validación y contrato

- **Esquema en la frontera:** Zod/Valibot/ArkType (TypeScript), Pydantic v2 (Python), `validator` (Go). Rechaza campos desconocidos o ignóralos de forma explícita; límites de longitud, rango y tamaño del cuerpo.
- **OpenAPI 3.1 (o 3.2)** como fuente de verdad del contrato: generado desde los esquemas del código (FastAPI, `@hono/zod-openapi`, `fastify-type-provider-zod`, `tsoa`) o escrito primero y de él se generan tipos y clientes (`openapi-typescript`, `orval`, `openapi-generator`). Valida en CI que la especificación y la implementación coinciden.
- Ejemplos reales en la especificación; documentación navegable (Scalar, Redoc, Swagger UI).

## 5. Paginación, filtros y orden

- **Paginación por cursor** (`?limite=50&cursor=…`) para colecciones grandes o que cambian; `offset/limit` solo para conjuntos pequeños y estables. Respuesta: `{ "datos": [...], "siguiente": "cursor|null" }`.
- Límite máximo de página en el servidor (p. ej. 100).
- Orden: lista permitida de campos (`?orden=-creado`); filtros con nombres claros (`?estado=pagado&desde=2026-01-01`); nunca construyas SQL con estos valores.
- Totales exactos solo si son baratos; si no, `tieneMas` o recuento aproximado.

## 6. Idempotencia y concurrencia

- **Operaciones que cambian estado y pueden reintentarse** (pagos, creación de pedidos): cabecera **`Idempotency-Key`** (UUID del cliente). El servidor guarda `(clave, huella de la petición, respuesta)` con TTL (≥ 24 h) y devuelve la misma respuesta ante repetición; `422`/`409` si la clave se reusa con otro cuerpo; reserva la clave en la misma transacción que el efecto.
- **Restricciones `UNIQUE`** en base de datos como red de seguridad contra duplicados.
- **Concurrencia optimista:** `ETag` en lecturas e `If-Match` en `PUT`/`PATCH`/`DELETE` → `412` si cambió; o columna `version`.
- Evita "leer, decidir y escribir" sin bloqueo: usa una sola sentencia atómica, transacción con el aislamiento adecuado o bloqueo de fila (`SELECT … FOR UPDATE`).

## 7. Operaciones largas y asíncronas

- `POST /informes` → `202 Accepted` + `Location: /informes/{id}`; el cliente consulta `GET /informes/{id}` (estado `pendiente|en_curso|completado|fallido`, resultado o error) o recibe un *webhook*/SSE.
- Cancelación y reintento explícitos; los trabajos son idempotentes (`reliability.md`).
- Subidas grandes: **URLs prefirmadas** al almacenamiento de objetos, y el servidor registra los metadatos y valida al terminar.

## 8. Caché y condicionales

- `Cache-Control` explícito (`private, max-age=…` para datos de usuario; `public, max-age=…, immutable` para estáticos con hash); `ETag` + `If-None-Match` → `304`.
- Respuestas con datos del usuario nunca `public`.
- `Vary` correcto (`Accept-Encoding`, `Authorization` si procede).

## 9. Límite de tasa y cuotas

- Por cliente/clave/IP y por ruta; algoritmos *token bucket* o *sliding window* (Redis, `rate-limiter-flexible`, `slowapi`, el *gateway*).
- Respuesta `429` con `Retry-After` y, si las expones, cabeceras `RateLimit-*` (borrador IETF); límites más estrictos para login, recuperación de contraseña y rutas costosas.

## 10. Versionado y evolución

- Prefiere **evolución compatible** (añadir campos y endpoints, no cambiar significado ni eliminar).
- Cambios incompatibles: nueva versión (`/v2/…` o cabecera), periodo de convivencia, avisos con las cabeceras `Deprecation` y `Sunset`, y registro de qué clientes usan lo antiguo.
- Nunca cambies el tipo o el significado de un campo existente.
- Mantén un **registro de cambios** de la API y pruebas de contrato.

## 11. Webhooks (salientes y entrantes)

**Salientes (tu API envía eventos):**
- Carga útil con `id` de evento, `tipo`, `creado`, `datos`; firma HMAC (`X-Firma: t=…,v1=…`) con marca de tiempo para evitar repetición; reintentos con *backoff* exponencial y *jitter*; panel o API para reenviar y ver entregas; entrega **al menos una vez**, así que el receptor debe ser idempotente.
**Entrantes (recibes eventos de terceros):**
- **Verifica firma y marca de tiempo** sobre el cuerpo **crudo**; responde `2xx` rápido y procesa en segundo plano; guarda el `id` del evento para deduplicar; tolera desorden; no confíes en el contenido sin verificarlo.

## 12. Alternativas a REST

- **GraphQL:** clientes con necesidades muy distintas y gráficos de datos profundos; cuidado con N+1 (dataloaders), costes de consulta (límite de profundidad y complejidad) y autorización por campo.
- **tRPC:** cliente y servidor TypeScript en el mismo repositorio; contrato por tipos, sin documento OpenAPI público.
- **gRPC / Connect:** entre servicios internos, contratos Protobuf, *streaming*; `buf` para gestionar esquemas.
- **SSE y WebSockets:** SSE para eventos servidor→cliente (reconexión automática, simple); WebSockets para bidireccional (autenticación al conectar, *heartbeat*, límites de mensajes, *backpressure*).

## 13. Plantilla (Hono + Zod / FastAPI)

```ts
// Hono: validación, autorización y error Problem Details
app.post('/pedidos', zValidator('json', crearPedido), async (c) => {
  const usuario = c.get('usuario')                         // autenticado por middleware
  if (!puede(usuario, 'crear', 'pedido')) return problema(c, 403, 'SIN_PERMISO')
  const clave = c.req.header('Idempotency-Key')
  const pedido = await pedidos.crear(usuario.id, c.req.valid('json'), clave)
  return c.json(pedido, 201, { Location: `/pedidos/${pedido.id}` })
})
```
```python
# FastAPI: Pydantic valida; Depends inyecta usuario; excepciones -> Problem Details en un manejador global
@router.post("/pedidos", status_code=201, response_model=PedidoOut)
async def crear_pedido(datos: PedidoIn, usuario: Usuario = Depends(usuario_actual),
                       idempotency_key: str | None = Header(default=None)):
    if not puede(usuario, "crear", "pedido"):
        raise Problema(403, "SIN_PERMISO")
    return await servicio.crear(usuario.id, datos, idempotency_key)
```

## 14. Lista de comprobación de un endpoint

- [ ] Ruta, método y códigos documentados; errores en formato único.
- [ ] Entrada validada con esquema y límites; salida con esquema (sin campos internos).
- [ ] Autenticación y **autorización por objeto**; filtros por propietario/inquilino.
- [ ] Idempotencia o restricción única si es una creación o un pago.
- [ ] Paginación con límite máximo; orden y filtros con lista permitida.
- [ ] Tiempos de espera y límites de tamaño/tasa.
- [ ] Pruebas: feliz, validación, 401/403/404/409, concurrencia.
- [ ] Contrato (OpenAPI) y documentación actualizados.
