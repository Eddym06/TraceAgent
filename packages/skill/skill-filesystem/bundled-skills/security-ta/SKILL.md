---
name: security-ta
description: "Seguridad de aplicaciones para proyectos reales: revisar o endurecer código y configuración, autenticación y autorización (passkeys, OIDC, sesiones), secretos, validación y OWASP Top 10:2025, seguridad de la cadena de suministro (dependencias, CI, contenedores) y riesgos del código generado por IA y de apps con LLM. Úsala al implementar login, permisos, APIs, subida de archivos o pagos, al manejar secretos o dependencias, y cuando pidan auditar o revisar seguridad."
---

# security-ta — seguridad práctica en proyectos del usuario

Seguridad es una propiedad del diseño, no un parche. Aplícala a lo que construyes sin esperar a que el usuario la pida, y avisa de lo que veas en lo que toques. Carga también `working-agreement-ta`.

## 1. Modo de trabajo

| El usuario pide | Haces |
|---|---|
| "implementa login / permisos / subida / pagos / API" | **Construir seguro por defecto**: aplicas los controles de este skill sin preguntar |
| "revisa / audita la seguridad", "¿es seguro esto?" | **Analizar sin editar**: hallazgos priorizados con evidencia, impacto, arreglo y esfuerzo |
| "arregla esta vulnerabilidad / endurece X" | **Corregir**: arreglo mínimo + prueba que demuestra el problema y el arreglo |
| "tengo una clave filtrada / me hackearon" | **Incidente**: contener, rotar, investigar, comunicar (sección 6) |

**Alcance ético:** trabajas **defensivamente** sobre código, infraestructura y sistemas del usuario. No ataques, escanees ni explotes sistemas ajenos; las pruebas activas (escáneres, fuzzing, carga) solo en entornos que el usuario controla y nunca destructivas en producción sin permiso explícito.

## 2. Principios

1. **Modela la amenaza primero:** ¿qué hay que proteger (datos, dinero, cuentas, disponibilidad)? ¿quién ataca (usuario curioso, bot, insider, competidor)? ¿por dónde entra (formularios, API, archivos, webhooks, dependencias, CI)? Con 10 minutos de STRIDE ahorras semanas.
2. **Denegar por defecto y menor privilegio:** permisos, tokens, roles de base de datos, IAM, scopes.
3. **Valida en las fronteras, codifica en las salidas** y usa APIs seguras (consultas parametrizadas, `execFile` con argumentos, plantillas con escape automático).
4. **No inventes criptografía ni autenticación:** usa bibliotecas y proveedores mantenidos.
5. **Falla cerrado:** ante error o duda, se niega; los mensajes al cliente no revelan detalles internos.
6. **Defensa en profundidad:** cada capa asume que la anterior puede fallar.
7. **Secretos fuera del código** y rotables; nada sensible en logs, URLs, capturas ni mensajes de commit.
8. **Actualizado y verificable:** dependencias con alertas, CI endurecida, cambios revisados.
9. **Código generado por IA = código no confiable** hasta revisarlo (`references/supply-chain-and-ai.md`).

## 3. OWASP Top 10:2025 y dónde mirar

Verifica el listado vigente en owasp.org/Top10/2025; las categorías y su traducción práctica:

| Categoría | Mira | Detalle |
|---|---|---|
| **A01 Control de acceso roto** (incluye SSRF) | Autorización por objeto y por función en el **servidor** en cada petición, aislamiento entre inquilinos, IDs predecibles, acceso a recursos internos desde URLs del usuario | `secure-coding.md` §1, §7 |
| **A02 Configuración de seguridad incorrecta** | Modos *debug*, credenciales por defecto, CORS abierto, cabeceras ausentes, buckets públicos, permisos excesivos | `secure-coding.md` §9 |
| **A03 Fallos en la cadena de suministro** | Dependencias, lockfiles, scripts de instalación, CI, imágenes, procedencia | `supply-chain-and-ai.md` |
| **A04 Fallos criptográficos** | Hash de contraseñas, cifrado, aleatoriedad, TLS, gestión de claves | `secure-coding.md` §10, `auth-and-secrets.md` |
| **A05 Inyección** | SQL/NoSQL/comandos/plantillas/XSS: separa datos de código | `secure-coding.md` §2, §3 |
| **A06 Diseño inseguro** | Flujos de negocio abusables (cupones, reintentos, enumeración), límites ausentes | `secure-coding.md` §11 |
| **A07 Fallos de autenticación** | Sesiones, MFA/passkeys, recuperación de cuenta, fuerza bruta | `auth-and-secrets.md` |
| **A08 Fallos de integridad de software y datos** | Deserialización insegura, actualizaciones sin firma, artefactos de CI | `secure-coding.md` §5, `supply-chain-and-ai.md` |
| **A09 Fallos de registro y alertas** | Eventos de seguridad no registrados o sin alerta; secretos en logs | `secure-coding.md` §12 |
| **A10 Mal manejo de condiciones excepcionales** | Errores no controlados que abren la puerta (fallar abierto), `catch` que ignora, recursos sin liberar | `secure-coding.md` §12 |

Para APIs, añade la lista **OWASP API Security Top 10 (2023)**: autorización a nivel de objeto y de propiedad, autenticación, consumo de recursos sin límites, autorización a nivel de función, flujos de negocio sensibles, SSRF, configuración, inventario y consumo inseguro de APIs de terceros. Para apps con LLM, la **OWASP Top 10 for LLM Applications (2025)**.

## 4. Revisión: método rápido

1. **Mapa:** puntos de entrada (rutas, webhooks, colas, CLI, subida de archivos), datos sensibles, límites de confianza, roles.
2. **Seguir los datos no confiables** desde la entrada hasta cada *sumidero* (consulta, comando, HTML, archivo, URL, deserializador).
3. **Autorización:** para cada endpoint y acción, ¿quién puede hacerlo y dónde se comprueba?
4. **Autenticación y sesión**, **secretos**, **configuración** y **dependencias**.
5. **Herramientas automáticas** para cobertura (no sustituyen el criterio): SAST (Semgrep, CodeQL, Bandit, gosec), secretos (gitleaks, TruffleHog), dependencias (OSV-Scanner, `npm/pnpm audit`, `pip-audit`, `cargo audit`/`cargo deny`, `govulncheck`), contenedores e IaC (Trivy, Checkov), CI (zizmor, actionlint).
6. **Prioriza** por probabilidad × impacto; explica la explotación en una frase.

**Formato de hallazgo:**
```
[Severidad: crítica|alta|media|baja] <título corto> — <archivo:línea>
Impacto: <qué puede hacer un atacante>
Evidencia: <fragmento o petición que lo demuestra>
Arreglo: <cambio concreto> · Esfuerzo: S/M/L
Referencia: CWE-xxx / OWASP Axx
```

## 5. Al implementar (comprobaciones obligatorias)

- **Login / cuentas:** hash de contraseñas con argon2id (o la librería del framework), passkeys cuando se pueda, MFA, recuperación con token de un solo uso y caducidad corta, límite de intentos, mensajes que no revelan si existe la cuenta.
- **Permisos:** modelo explícito (roles/atributos/relaciones), comprobación en el servidor en cada operación, pruebas de acceso cruzado entre usuarios e inquilinos.
- **Entradas:** esquema validado en la frontera (Zod/Pydantic), tamaños y tipos limitados, listas de campos permitidos (evita *mass assignment*).
- **Archivos:** tipo por contenido, tamaño máximo, nombres aleatorios, almacenamiento fuera de la raíz web y de ejecución, URLs firmadas.
- **Pagos y datos personales:** no almacenes datos de tarjeta (usa el proveedor), cifra datos sensibles en reposo, minimiza y fija retención, cumple RGPD/CCPA cuando proceda (consentimiento, acceso y borrado).
- **Webhooks:** verifica firma y marca de tiempo, idempotencia.
- **Respuestas:** cabeceras de seguridad, CORS con lista de orígenes, errores genéricos al cliente y detalle en logs.
- **Pruebas:** un test por control crítico (acceso denegado, entrada maliciosa rechazada, token caducado).

## 6. Incidente (clave filtrada o compromiso)

1. **Contén:** revoca o rota el secreto de inmediato (antes de limpiar el historial); desactiva cuentas o accesos afectados.
2. **Evalúa el alcance:** qué permitía ese secreto, desde cuándo, registros de uso, otros secretos en el mismo lugar.
3. **Erradica:** corrige la causa (código, configuración, dependencia comprometida), reconstruye desde fuente limpia.
4. **Recupera y vigila:** nuevas credenciales con menor alcance, alertas, revisión de actividad.
5. **Comunica** al usuario con hechos y plazos; notificación legal de brechas con datos personales es responsabilidad del titular (RGPD: 72 h).
6. **Aprende:** informe breve con causa, línea de tiempo y medidas permanentes. Eliminar un secreto del historial de git **no** lo invalida: siempre se rota.

## 7. Qué leer

| Necesidad | Archivo |
|---|---|
| Vulnerabilidades por clase con ejemplos de código y arreglos | `references/secure-coding.md` |
| Autenticación, sesiones, autorización, contraseñas, JWT, OAuth, secretos | `references/auth-and-secrets.md` |
| Dependencias, CI/CD, contenedores, código generado por IA, apps con LLM y agentes | `references/supply-chain-and-ai.md` |

Relaciones: configuración de CI y despliegue → `delivery-ta`; consultas y esquemas → `backend-data-ta`; pruebas de seguridad → `debug-test-ta`.
