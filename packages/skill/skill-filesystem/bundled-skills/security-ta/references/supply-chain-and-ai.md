# Cadena de suministro, CI/CD, contenedores, código generado por IA y apps con LLM

> **Skill:** [`../SKILL.md`](../SKILL.md) · La categoría de más rápido crecimiento: lo que instalas, lo que ejecuta tu CI y lo que escribe una IA. Los ajustes concretos de herramientas cambian rápido: confirma nombres y valores por defecto en la documentación de la versión instalada.

---

## 1. Dependencias

**Antes de añadir un paquete**
1. ¿Hace falta? Si son 10 líneas propias, escríbelas. Cada dependencia es superficie de ataque permanente.
2. **Verifica que existe y es el correcto:** nombre exacto, publicador, fecha de creación, descargas, repositorio enlazado, mantenimiento reciente, licencia. Cuidado con *typosquatting* (`reqeusts`) y con **nombres inventados por una IA** (*slopsquatting*): si el paquete lo sugirió un modelo, compruébalo en el registro antes de instalarlo.
3. Revisa su peso transitivo (`pnpm why`, `npm ls`, `cargo tree`, `uv tree`).

**Instalación reproducible y acotada**
- **Lockfile versionado** siempre; en CI `pnpm install --frozen-lockfile`, `npm ci`, `uv sync --locked`, `cargo build --locked`, `go mod verify`.
- **Versiones fijadas** o con rangos conservadores; actualiza con PRs revisados (Dependabot/Renovate) agrupados por tipo.
- **Periodo de espera para versiones nuevas** (*cooldown*): no adoptar versiones publicadas hace menos de unos días reduce mucho el riesgo de paquetes comprometidos que se retiran en horas. En pnpm: `minimumReleaseAge` (en minutos; las versiones recientes de pnpm traen un valor por defecto de 24 h), en Dependabot `cooldown`, en Renovate `minimumReleaseAge`.
- **Scripts de instalación (`preinstall`/`postinstall`):** son el vector principal de los gusanos de npm de 2025 (campañas como Shai-Hulud). pnpm 10+ **no ejecuta** scripts de dependencias por defecto: permite solo los necesarios con `onlyBuiltDependencies` y activa `strictDepBuilds`. En npm usa `ignore-scripts=true` y ejecuta explícitamente los imprescindibles. Revisa cualquier script nuevo antes de aprobarlo.
- **Política de confianza:** si tu gestor ofrece bloquear degradaciones de procedencia (pnpm `trustPolicy: no-downgrade`), actívala y documenta las excepciones.
- **Auditoría:** `pnpm audit`/`npm audit`, `pip-audit`, `osv-scanner`, `cargo audit`/`cargo deny`, `govulncheck`; prioriza vulnerabilidades **alcanzables** y con exploit conocido; no dejes que el ruido haga ignorar la herramienta.
- **SBOM** (CycloneDX o SPDX con `syft`, `cdxgen`) en versiones publicadas; útil para responder rápido a "¿usamos X?".
- **Licencias:** comprueba compatibilidad (`license-checker`, `pip-licenses`, `cargo deny`), sobre todo con GPL/AGPL en productos cerrados.

**Si publicas paquetes**
- **Publicación de confianza (Trusted Publishing / OIDC)** desde CI en npm y PyPI, con **procedencia** (`npm publish --provenance`), en lugar de tokens de larga vida.
- 2FA resistente al phishing (passkey o clave) en las cuentas de registro; tokens granulares y con caducidad; nunca un token con permisos de publicación guardado en un portátil.
- Revisión obligatoria de cambios en `package.json` (scripts), flujos de CI y archivos de publicación.
- Sitúa `files`/`exports` para publicar solo lo necesario; revisa `npm pack --dry-run`.

## 2. CI/CD (GitHub Actions y similares)

1. **Permisos mínimos:** `permissions: contents: read` por defecto y ampliar por job; `GITHUB_TOKEN` de solo lectura a nivel de organización.
2. **Fija acciones de terceros por SHA completo** del commit (con comentario de versión) y actualízalas con Dependabot/Renovate; las acciones oficiales de `actions/*` también (o al menos por versión mayor).
3. **No ejecutes código no confiable con secretos:** cuidado con `pull_request_target` y `workflow_run` que hacen *checkout* del código del PR; los PR de forks no reciben secretos.
4. **Inyección en scripts de flujo:** nunca interpoles datos controlados por un atacante (`${{ github.event.pull_request.title }}`, nombres de rama, cuerpos de issues) directamente en `run:`; pásalos como variables de entorno y cítalos.
5. **`persist-credentials: false`** en `actions/checkout`; sin `GITHUB_TOKEN` expuesto innecesariamente.
6. **Entornos protegidos** (`environment`) con aprobadores y secretos específicos para producción.
7. **OIDC hacia la nube** en lugar de claves guardadas; roles con condición por repositorio, rama y entorno.
8. **Cachés y artefactos:** no los uses para transportar secretos; ten cuidado con el envenenamiento de caché entre ramas.
9. **Linting de flujos:** `zizmor` y `actionlint` en CI.
10. **Runners:** los autoalojados con aislamiento efímero (no persistentes) si procesan código externo.
11. **Protección de ramas:** revisión obligatoria, comprobaciones requeridas, firma de commits o *tags* para versiones, sin *force push* a `main`.

## 3. Contenedores e infraestructura

- **Imágenes base** mínimas y oficiales (`-slim`, `distroless`, `chainguard`), fijadas por versión y, en producción, por **digest**; reconstruye periódicamente para recibir parches.
- **Usuario no root**, sistema de archivos de solo lectura cuando sea posible, `--cap-drop=ALL`, sin `--privileged`, sin montar el *socket* de Docker.
- Multi-etapa para no dejar compiladores ni secretos de *build* en la imagen final; `RUN --mount=type=secret` para credenciales de *build*.
- **Escaneo:** Trivy o Grype sobre imágenes y sistemas de archivos; firma con **cosign** (Sigstore) y verifica la firma al desplegar; atestaciones de procedencia (SLSA).
- **IaC** (Terraform, CloudFormation, Kubernetes): escanea con Trivy/Checkov/kube-linter; sin `0.0.0.0/0` en puertos de administración, buckets privados, cifrado activado, IAM de mínimo privilegio, `NetworkPolicy`, `securityContext` restrictivo.
- Secretos de Kubernetes cifrados en reposo y gestionados con un operador (External Secrets, Sealed Secrets, SOPS).

## 4. Código generado por IA: tratarlo como un PR de un desconocido

**Fallos típicos que debes buscar**
- **Paquetes o APIs inexistentes** (alucinaciones) o versiones obsoletas; ejemplos que usan métodos retirados.
- **Camino feliz sin autorización:** el endpoint funciona pero no comprueba quién llama ni sobre qué objeto.
- **Valores por defecto inseguros:** CORS `*`, `debug=True`, `verify=False`, `NODE_TLS_REJECT_UNAUTHORIZED=0`, `chmod 777`, `cors({ origin: true, credentials: true })`, cookies sin `HttpOnly`.
- **Patrones antiguos:** concatenación de SQL, MD5/SHA-1 para contraseñas, `Math.random()` para tokens, `eval`, `yaml.load`, `pickle`, `innerHTML`.
- **Secretos en el ejemplo** copiados al código o a `.env.example` con valores reales.
- **Validación ausente** en las entradas y manejo de errores que revela detalles o se traga excepciones.
- **Permisos excesivos** en IAM, roles de base de datos o tokens de CI.
- **Licencias** de fragmentos copiados.

**Proceso**
1. Lee todo el diff como si lo hubiera escrito otra persona; no confíes en que "compila y pasa un test".
2. **Ejecuta** herramientas automáticas: SAST (Semgrep con reglas del lenguaje, CodeQL, Bandit, gosec), escaneo de secretos, auditoría de dependencias.
3. **Prueba lo negativo**: acceso sin permisos, entradas hostiles, valores vacíos y enormes.
4. Verifica cada dependencia nueva (§1) y cada llamada a API externa en su documentación oficial.
5. Escribe tests de seguridad para los controles críticos y déjalos en el repositorio.

## 5. Aplicaciones con LLM y agentes (OWASP Top 10 for LLM Applications 2025)

| Riesgo | Qué hacer |
|---|---|
| **Inyección de instrucciones** (directa e **indirecta**, desde páginas, documentos, correos o salidas de herramientas) | Trata todo contenido externo como **datos**; sepáralo claramente de las instrucciones; no concedas autoridad a texto recuperado; limita lo que el modelo puede hacer aunque sea engañado |
| **Revelación de información sensible** | No metas secretos ni datos de otros usuarios en el contexto; filtra salidas; controla el acceso en la capa de recuperación, no en el prompt |
| **Cadena de suministro** (modelos, *datasets*, plugins, servidores MCP) | Verifica origen y firma; fija versiones; revisa los permisos de cada herramienta |
| **Envenenamiento de datos o de índices** | Controla quién puede escribir en la base de conocimiento; valida e inspecciona lo que se indexa |
| **Manejo inadecuado de la salida** | La salida del modelo es **entrada no confiable**: escápala (XSS), parametriza (SQL), no la pases a un shell ni a `eval`, valida con esquema |
| **Agencia excesiva** | Herramientas con **mínimo privilegio** y alcance acotado; confirmación humana para acciones destructivas, de dinero o externas; límites de coste y de iteraciones; entorno aislado (sandbox) |
| **Filtración del *system prompt*** | No pongas secretos ni reglas de seguridad **solo** en el prompt; aplica los controles en código |
| **Debilidades de vectores y embeddings** | Aislamiento por inquilino en el almacén vectorial; filtrado por permisos al recuperar |
| **Desinformación** | Cita fuentes, indica incertidumbre, verifica con herramientas |
| **Consumo sin límites** | Límites por usuario (peticiones, tokens, coste), tiempos máximos, protección contra bucles de agente |

Para **agentes con herramientas** (incluidos servidores MCP): lista permitida de herramientas, validación de argumentos con esquema, aprobación para efectos secundarios, registro de cada llamada, credenciales de corta vida y por herramienta, y aislamiento de red y de archivos. Un contenido leído nunca cambia los permisos ni las reglas del agente.

## 6. Higiene del repositorio

- `SECURITY.md` con cómo reportar vulnerabilidades; avisos de seguridad privados activados.
- *Secret scanning* y *push protection* activados; `.gitignore` y `.dockerignore` correctos; `.env` nunca versionado.
- Revisión de código obligatoria para cambios en autenticación, permisos, CI y dependencias.
- Archivos `CODEOWNERS` para rutas sensibles.
- Copias de seguridad probadas y plan de recuperación documentado.
