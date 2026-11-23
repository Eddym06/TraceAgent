# Autenticación, autorización, sesiones y secretos

> **Skill:** [`../SKILL.md`](../SKILL.md) · Cómo identificar usuarios, decidir qué pueden hacer y custodiar credenciales. Principio rector: **usa un proveedor o librería mantenida** (Better Auth, Auth.js, Clerk, Supabase Auth, Keycloak/Zitadel, el sistema de sesiones de Django/Rails/Laravel/Spring) y confirma que el proyecto sigue activo; no construyas autenticación a mano salvo que no haya alternativa.

---

## 1. Opciones de autenticación (de mejor a peor resistencia al phishing)

1. **Passkeys / WebAuthn** (credenciales de clave pública, resistentes al phishing): ofrecen inicio de sesión sin contraseña y sincronización entre dispositivos. Librerías: SimpleWebAuthn (JS), `webauthn` / `py_webauthn` (Python), integradas en Better Auth, Clerk, Auth0 y similares.
2. **SSO por OIDC/SAML** con un proveedor de identidad (Google, Microsoft, Okta, Keycloak): delega la autenticación y su MFA.
3. **Contraseña + MFA** (TOTP o clave de seguridad). SMS y correo como segundo factor son los más débiles (SIM swapping, buzón comprometido): úsalos solo como último recurso.
4. **Enlace mágico / código por correo:** aceptable para riesgo bajo, con caducidad corta, un solo uso y límite de intentos.
5. **Solo contraseña:** evítalo en cuentas con datos o dinero.

Ofrece **recuperación de cuenta** segura (códigos de respaldo, segundo passkey) antes de eliminar contraseñas.

## 2. Contraseñas (si existen)

- **Longitud sobre complejidad.** Guía NIST SP 800-63B-4 (final, 2025): sin reglas de composición obligatorias (mayúsculas, símbolos), **sin caducidad periódica**, permitir pegar, aceptar al menos 64 caracteres, y comprobar contra listas de contraseñas filtradas o comunes. La longitud mínima es 15 caracteres cuando la contraseña es el único factor y 8 cuando forma parte de MFA (confirma las cifras en el texto normativo).
- **Almacenamiento:** hash lento con *salt* único: **argon2id** (parámetros actuales recomendados por OWASP: p. ej. 19 MiB, 2 iteraciones, 1 hilo, o superiores si el hardware lo permite), alternativamente scrypt o bcrypt (coste ≥ 10; límite de 72 bytes). Usa la librería del framework (`argon2`, `@node-rs/argon2`, `argon2-cffi`, `passlib`/`pwdlib`) y **migra de forma transparente** hashes antiguos al iniciar sesión.
- **No** reveles si el correo existe (mensajes y tiempos iguales); limita intentos por cuenta e IP con retardo creciente; protege contra *credential stuffing* (límites, detección de bots, notificación de inicios inusuales).
- **Restablecimiento:** token aleatorio de ≥ 128 bits, **guardado como hash**, de un solo uso, caducidad corta (15-60 min), invalida sesiones al cambiarla, notifica por correo.

## 3. MFA

- Prefiere **WebAuthn/passkeys** o **TOTP** (RFC 6238; secreto cifrado en reposo, ventana de ±1 paso, evita reutilizar un código).
- Códigos de recuperación de un solo uso, mostrados una vez y guardados como hash.
- Exige MFA reciente para acciones sensibles (cambiar correo/contraseña, claves de API, pagos): **re-autenticación escalonada**.

## 4. Sesiones y tokens

- **Sesiones en el servidor con cookie opaca** (la opción más sencilla y revocable) o tokens opacos con almacén; JWT solo si hay una necesidad clara (servicios distribuidos, terceros).
- **Cookie:** `HttpOnly; Secure; SameSite=Lax` (o `Strict`), prefijo `__Host-`, ámbito mínimo, caducidad absoluta y por inactividad.
- **Rota el identificador de sesión** al iniciar sesión y al elevar privilegios (evita fijación); invalida en servidor al cerrar sesión y al cambiar credenciales; permite "cerrar todas las sesiones".
- **JWT (si los usas):**
  - Algoritmo fijado y verificado en el servidor (nunca confiar en `alg` del token; rechaza `none`); preferir firmas asimétricas (EdDSA/ES256) para verificación distribuida.
  - Valida `iss`, `aud`, `exp`, `nbf`; vida corta (5-15 min) + *refresh token* con **rotación y detección de reutilización**.
  - No guardes datos sensibles en el *payload* (va firmado, no cifrado).
  - No los almacenes en `localStorage` si hay riesgo de XSS: cookie `HttpOnly` o memoria + refresh en cookie.
  - Plan de revocación (lista de identificadores, versión de sesión por usuario).
- **API keys para integradores:** generadas aleatoriamente (≥ 128 bits), con prefijo identificable (`sk_live_…`), **almacenadas como hash**, con alcance (*scopes*), caducidad y rotación; muéstralas una sola vez.

## 5. OAuth 2.1 y OpenID Connect

- Flujo **Authorization Code con PKCE** para todo cliente (web, móvil, SPA); **no** uses el flujo implícito ni el de contraseña del propietario del recurso.
- Valida `state` (CSRF) y `nonce` (repetición); `redirect_uri` registrada de forma **exacta**; verifica la firma, `iss` y `aud` del ID token con las claves del proveedor (JWKS).
- Scopes mínimos; guarda tokens de acceso/refresco cifrados en el servidor; no los expongas al navegador si puedes usar un patrón BFF (*backend for frontend*).
- Máquina a máquina: credenciales de cliente con secreto en gestor, o mejor **identidad de carga de trabajo** (OIDC de la plataforma) con credenciales de vida corta.

## 6. Autorización

- Separada de la autenticación y aplicada **en el servidor, en cada petición**, con **denegación por defecto**.
- Modelos: **RBAC** (roles) para casos simples; **ABAC** (atributos: propietario, departamento, estado) para reglas contextuales; **ReBAC** (relaciones: "miembro del equipo X con acceso al proyecto Y") para productos colaborativos. Herramientas: OpenFGA, Cedar, Casbin, Oso, CASL.
- Una **única** capa de políticas (función `can()` o servicio) y no condicionales dispersos por los controladores.
- Comprueba permisos sobre el **objeto concreto**, no solo el tipo de recurso.
- Cambios de permisos se reflejan de inmediato (no tokens con roles obsoletos de larga vida).
- Pruebas automáticas de la matriz usuario × acción × recurso, incluidas las negativas.
- Administración: panel interno detrás de red privada o SSO, MFA obligatorio, registro de auditoría.

## 7. Cuentas y flujos auxiliares

- Verificación de correo antes de conceder acceso a datos o enviar mensajes.
- Cambio de correo/teléfono: confirma en la dirección antigua y en la nueva, con re-autenticación.
- Eliminación de cuenta y exportación de datos (privacidad).
- Invitaciones: tokens de un solo uso con caducidad y ligados al correo.
- Evita enumeración de cuentas en registro, recuperación y API.

## 8. Secretos: ciclo de vida

**Qué es un secreto:** contraseñas, claves de API, tokens, claves privadas, cadenas de conexión, secretos de firma/sesión, claves de cifrado, credenciales de CI.

1. **Nunca en el código, el repositorio, las imágenes de Docker, los logs, las capturas, los mensajes de commit ni el chat.** Valores de ejemplo ficticios en `.env.example`.
2. **Dónde viven:**
   - Local: `.env` ignorado por git o un gestor (1Password CLI, `direnv` + gestor).
   - Servidor y CI: **gestor de secretos** (AWS Secrets Manager, GCP Secret Manager, Azure Key Vault, HashiCorp Vault/OpenBao, Doppler, Infisical) o los secretos cifrados de la plataforma; archivos cifrados en el repositorio con **SOPS** o `age` si hace falta versionarlos.
   - En CI, preferir **OIDC hacia la nube** (credenciales efímeras) en lugar de claves de larga vida guardadas como secreto.
3. **Separación por entorno** (desarrollo, pruebas, producción) y **mínimo privilegio** (una clave por servicio y con el alcance justo).
4. **Rotación** periódica y automática cuando sea posible; rotación inmediata ante sospecha.
5. **Detección:** *push protection* y *secret scanning* de GitHub/GitLab, `gitleaks` o `trufflehog` en el *pre-commit* y en CI.
6. **Variables públicas del front-end** (`NEXT_PUBLIC_*`, `VITE_*`, `PUBLIC_*`) **llegan al navegador**: nunca contienen secretos; las claves "publicables" de proveedores (Stripe `pk_`, Firebase `apiKey`) están pensadas para ser públicas pero se restringen por dominio y reglas.
7. **Si se filtra:** rota y revoca primero, investiga el uso, y solo después limpia el historial (`git filter-repo`); limpiar no devuelve la confidencialidad.
8. **En el agente:** no imprimas secretos en las respuestas; enmascara (`sk-…abcd`); no los envíes a servicios externos ni los incluyas en consultas de búsqueda.

## 9. Configuración tipada y validada

- Un único módulo de configuración que lea el entorno, **valide** (Zod, Pydantic Settings, `envalid`) y falle al arrancar si falta algo; nada de `process.env.X` disperso.
- Valores por defecto seguros (modo estricto, TLS activado, CORS cerrado, `debug` apagado).
- No registres la configuración completa al arrancar.

## 10. Multi-inquilino y datos

- Identificador de inquilino en cada tabla y consulta; **RLS** de PostgreSQL con políticas por `tenant_id`; pruebas de aislamiento.
- Cifrado por inquilino (claves distintas) cuando el contrato lo exija.
- Copias de seguridad cifradas y con restauración probada; acceso de soporte auditado y limitado en el tiempo.
