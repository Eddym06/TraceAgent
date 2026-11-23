# Programación segura por clase de vulnerabilidad

> **Skill:** [`../SKILL.md`](../SKILL.md) · Para cada clase: cómo ocurre, cómo se arregla y qué probar. Ejemplos en TypeScript y Python; los principios valen para cualquier lenguaje.

---

## 1. Control de acceso (A01)

**Problema típico:** el servidor confía en que el cliente "solo pide lo suyo" (`GET /pedidos/123`). Es la categoría más frecuente.

- **Autoriza en el servidor, en cada petición y para cada objeto**; no basta con ocultar botones.
- **Denegar por defecto**: una ruta sin política explícita no es accesible.
- **IDOR / BOLA:** al cargar un recurso por id, filtra también por propietario o permiso:
  ```ts
  // Mal: cualquier usuario autenticado lee cualquier pedido
  const pedido = await db.pedido.findUnique({ where: { id } })
  // Bien: el ámbito forma parte de la consulta
  const pedido = await db.pedido.findFirst({ where: { id, usuarioId: sesion.userId } })
  if (!pedido) return notFound()            // 404, no 403: no revela existencia
  ```
- **Nivel de función (BFLA):** las acciones administrativas se comprueban por rol/permiso, no por "ocultar la URL".
- **Nivel de propiedad:** no devuelvas ni aceptes campos que el usuario no debe ver o cambiar (`role`, `isAdmin`, `precio`). Usa DTO/esquemas con **lista de campos permitidos** (evita *mass assignment*).
- **Multi-inquilino:** `tenant_id` en toda consulta; refuerza con **Row-Level Security** de PostgreSQL; pruebas de acceso cruzado.
- Usa identificadores no secuenciales (UUIDv7/ULID) como defensa adicional, **nunca** como control.
- Políticas centralizadas (RBAC/ABAC/ReBAC): Casbin, Cedar, OpenFGA, CASL; una función `can(usuario, accion, recurso)` reutilizada.
- **Prueba:** para cada endpoint, un test con usuario sin permiso, con otro usuario y sin sesión.

## 2. Inyección SQL y NoSQL (A05)

- **Siempre consultas parametrizadas** o un constructor/ORM; jamás concatenes entradas:
  ```ts
  await db.query('SELECT * FROM usuarios WHERE email = $1', [email])     // bien
  // `SELECT * FROM usuarios WHERE email = '${email}'`                   // mal
  ```
  ```python
  cur.execute("SELECT * FROM usuarios WHERE email = %s", (email,))        # bien
  ```
- Nombres dinámicos (columnas, ordenación): **lista permitida** (`['fecha','importe'].includes(campo)`), nunca valores directos.
- ORMs: cuidado con `raw`, `$queryRawUnsafe`, `text()`, `extra()`; usa las variantes parametrizadas.
- NoSQL: valida tipos (un objeto `{ "$ne": null }` donde esperabas cadena); esquemas estrictos y `$where` deshabilitado.
- Principio de mínimo privilegio en el rol de base de datos de la aplicación (sin `DROP`, sin `SUPERUSER`).

## 3. Inyección de comandos, plantillas y XSS (A05)

**Comandos del sistema**
- Evita el shell. Usa APIs con **lista de argumentos**:
  ```ts
  import { execFile } from 'node:child_process'
  execFile('convert', [archivo, '-resize', '200x200', salida], cb)    // bien
  // exec(`convert ${archivo} ...`)                                    // mal
  ```
  ```python
  subprocess.run(["convert", archivo, "-resize", "200x200", salida], check=True)   # sin shell=True
  ```
- Si el argumento puede empezar por `-`, antepón `--`; valida con lista permitida o expresión estricta.

**Plantillas (SSTI):** nunca compiles plantillas con texto del usuario; usa entornos con *sandbox* y variables, no código.

**XSS**
- Los frameworks escapan por defecto: **no lo anules** (`dangerouslySetInnerHTML`, `v-html`, `{@html}`, `innerHTML`, `|safe`, `mark_safe`) salvo con HTML sanitizado (DOMPurify o la **Sanitizer API** nativa) y razón documentada.
- Contexto importa: HTML, atributo, URL (`javascript:`), JavaScript, CSS. Valida esquemas de URL (`https:`, `mailto:`) antes de poner un enlace del usuario en `href`.
- **CSP estricta** con *nonces* o *hashes* (sin `unsafe-inline`), **Trusted Types** donde se admitan; cookies `HttpOnly`.
- Markdown de usuario: renderiza con un sanitizador y desactiva HTML en bruto.

## 4. CSRF y sesiones del navegador

- Cookies de sesión: `HttpOnly; Secure; SameSite=Lax` (o `Strict`), con prefijo `__Host-` cuando sea posible.
- Acciones que cambian estado: tokens CSRF por sesión (patrón de doble envío firmado o sincronizador) o comprobación de `Origin`/`Sec-Fetch-Site`; nunca cambios de estado con `GET`.
- APIs con autenticación por cabecera `Authorization` (no cookie) no sufren CSRF clásico, pero sí XSS al guardar el token en `localStorage`: evita almacenar tokens de larga vida allí.

## 5. Deserialización e integridad (A08)

- **Nunca deserialices datos no confiables con formatos que ejecutan código:** `pickle`, `yaml.load` sin `safe_load`, `marshal`, `ObjectInputStream` de Java, `unserialize` de PHP, `node-serialize`, `eval`.
- Usa JSON con esquema validado. Verifica **firmas** de actualizaciones, artefactos y *webhooks*.
- **Contaminación de prototipos (JS):** evita fusiones profundas con objetos del usuario (`__proto__`, `constructor`), usa `Object.create(null)`/`Map` o librerías con protección.
- Pipelines: el CI no ejecuta código de forks no confiables con secretos.

## 6. Archivos, rutas y subidas

- **Path traversal:** resuelve y comprueba que el resultado queda dentro de la base:
  ```ts
  import { resolve, sep } from 'node:path'
  const destino = resolve(BASE, nombre)
  if (!destino.startsWith(resolve(BASE) + sep)) throw new Error('ruta no permitida')
  ```
  ```python
  destino = (BASE / nombre).resolve()
  if not destino.is_relative_to(BASE.resolve()): raise ValueError("ruta no permitida")
  ```
- **Subidas:** límite de tamaño; tipo por **contenido** (firma mágica), no por extensión ni `Content-Type`; nombre aleatorio; almacenamiento fuera de la raíz web (o bucket privado con URL firmada); sin ejecución en el directorio de subidas; reprocesa imágenes (elimina metadatos y cargas incrustadas); antivirus si se comparten entre usuarios.
- **Descompresión (zip bomb / zip slip):** limita tamaño total y número de entradas; valida rutas de cada entrada.
- **XML:** desactiva entidades externas y DTD (XXE) en el analizador.

## 7. SSRF (parte de A01)

Cuando el servidor hace peticiones a una URL que aporta el usuario (webhooks, importar desde URL, vistas previas, avatares):

1. **Lista permitida de dominios/esquemas** siempre que sea posible.
2. Resuelve el DNS, **comprueba que la IP no es privada, de enlace local ni de metadatos** (`127.0.0.0/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254.169.254`, `::1`, `fc00::/7`) y conéctate a esa IP (evita *DNS rebinding*).
3. **No sigas redirecciones** a ciegas (o revalida en cada salto).
4. Tiempo de espera, límite de tamaño y sin credenciales internas en la petición.
5. En la nube: IMDSv2 obligatorio, y roles con mínimo privilegio para que un SSRF no escale.
6. Red: salida restringida por *egress* del servicio.

## 8. Abuso de recursos y disponibilidad

- **Límite de tasa** por IP, cuenta y ruta (login, recuperación, búsqueda, subidas); respuestas `429` con `Retry-After`.
- Límites de tamaño de cuerpo, de profundidad y número de campos JSON, de paginación (`limit` máximo), de tiempo por petición y de consultas costosas.
- **ReDoS:** evita expresiones regulares con repeticiones anidadas sobre entrada del usuario; usa motores lineales (RE2) o límites de longitud.
- Operaciones costosas (informes, exportaciones, IA): colas con cuotas por usuario.
- Condiciones de carrera (TOCTOU): operaciones atómicas, restricciones únicas en base de datos, transacciones con el nivel de aislamiento adecuado, idempotencia.

## 9. Configuración y cabeceras (A02)

- **Producción:** `debug` desactivado, trazas ocultas al cliente, sin credenciales por defecto, puertos y paneles de administración no públicos, `.git`, `.env` y copias de seguridad fuera de la raíz pública.
- **CORS:** lista explícita de orígenes; nunca `*` con credenciales; sin reflejar `Origin` a ciegas.
- **Cabeceras:**
  - `Content-Security-Policy` estricta; `frame-ancestors 'none'` (o los orígenes permitidos) en lugar de `X-Frame-Options`.
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` (con *preload* solo tras comprobar).
  - `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` mínima, `Cross-Origin-Opener-Policy` / `-Resource-Policy` según necesidad.
  - Librerías: `helmet` (Node), `secure` (Python) o la configuración del framework/proxy.
- **TLS:** 1.2+ (1.3 preferido), certificados automáticos (ACME), HTTP redirige a HTTPS. Sin `verify=False` ni `NODE_TLS_REJECT_UNAUTHORIZED=0`, ni siquiera "temporalmente".
- **Infra:** buckets privados por defecto, IAM de mínimo privilegio, puertos de base de datos no expuestos, contenedores sin root, secretos en gestor.

## 10. Criptografía (A04)

- **No implementes primitivas.** Usa bibliotecas de alto nivel (libsodium/`tweetnacl`, `cryptography`, la API Web Crypto, Tink).
- **Aleatoriedad de seguridad** solo de un CSPRNG: `crypto.randomBytes`/`crypto.randomUUID`, `secrets` (Python); nunca `Math.random` o `random`.
- **Cifrado simétrico:** AES-256-GCM o ChaCha20-Poly1305 (con nonce único); nunca ECB; no reutilices nonces; claves de un KMS/gestor.
- **Contraseñas:** argon2id (o scrypt, bcrypt con coste ≥ 10) con *salt* único; **no** SHA-256 ni MD5 directos.
- **Hash y firma:** SHA-256/512 o BLAKE3 para integridad; HMAC para autenticar mensajes; Ed25519 o ECDSA/RSA ≥ 2048 para firmas; MD5 y SHA-1 no para seguridad.
- **Comparaciones de secretos** en tiempo constante (`crypto.timingSafeEqual`, `hmac.compare_digest`).
- **TLS** para datos en tránsito; cifrado en reposo en base de datos y almacenamiento (gestionado por el proveedor) y cifrado a nivel de campo para datos muy sensibles.
- **Gestión de claves:** separadas por entorno, rotación, acceso auditado, nunca en el repositorio.
- Criptografía poscuántica: mantén bibliotecas y TLS actualizados (los intercambios de claves híbridos ya llegan por defecto en navegadores y servidores modernos); no necesitas implementar nada propio.

## 11. Diseño inseguro y flujos de negocio (A06)

- **Abuse cases** junto a los casos de uso: ¿qué pasa si alguien repite, automatiza o abusa este flujo? (cupones, referidos, reintentos de pago, reservas, "olvidé mi contraseña", enumeración de usuarios).
- Límites de negocio en el servidor (cantidad, frecuencia, importe), validaciones de estado (no pasar de "pagado" a "pendiente"), idempotencia en pagos, confirmación para operaciones de alto riesgo.
- Separación de funciones y aprobación doble en acciones críticas.
- Registros de auditoría de acciones sensibles.

## 12. Errores, registro y alertas (A09 y A10)

- **Falla cerrado:** si la comprobación de permisos o la verificación de firma falla o lanza error, se **deniega**; un `catch` que ignora y continúa puede abrir la puerta.
- Un manejador global de errores con respuesta genérica (con id de correlación) y el detalle solo en logs.
- No dejes recursos abiertos ni estados a medias tras un error (transacciones, bloqueos, archivos temporales); usa `finally`/`using`/contextos.
- **Qué registrar:** inicios de sesión (éxito/fallo), cambios de permisos y de credenciales, accesos denegados, acciones administrativas, errores de validación repetidos. **Qué no:** contraseñas, tokens, claves, números de tarjeta, datos personales innecesarios; protege los logs contra inyección (saneo de saltos de línea).
- **Alertas** sobre patrones (fuerza bruta, picos de 403/401, uso inusual de claves) con un canal que alguien lea.

## 13. Datos personales y privacidad

- Minimiza: recoge solo lo necesario y define cuánto tiempo se conserva.
- Cifra en tránsito y en reposo; separa identificadores de datos sensibles cuando sea posible.
- Derechos de acceso, exportación y borrado implementados, no solo documentados.
- Datos de prueba **sintéticos**; nunca copias de producción con datos reales en desarrollo.
- Terceros (analítica, soporte, IA): contrato, minimización y consentimiento cuando proceda.
