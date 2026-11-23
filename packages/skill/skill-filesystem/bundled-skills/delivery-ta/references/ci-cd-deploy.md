# CI/CD y despliegue

> **Skill:** [`../SKILL.md`](../SKILL.md) · De un commit a producción de forma repetible y reversible. **Antes de ejecutar acciones sobre producción, con coste o que publiquen algo, pide confirmación** (`working-agreement-ta` §6). Configurar archivos de CI/CD es trabajo normal; ejecutar un despliegue real requiere permiso.

---

## 1. Canalización (pipeline)

Etapas, ordenadas por coste y probabilidad de fallo:

1. **Calidad rápida:** formato, lint, tipos (segundos).
2. **Pruebas:** unitarias e integración (minutos), en paralelo o por *sharding*.
3. **Construcción del artefacto** (imagen de contenedor, paquete, *bundle*) **una sola vez**.
4. **Seguridad:** auditoría de dependencias, escaneo de secretos, SAST, escaneo de imagen (`security-ta`).
5. **Pruebas e2e / humo** contra un entorno efímero o de pruebas.
6. **Despliegue a staging**, verificación, y **a producción** con aprobación o automático según el riesgo.
7. **Verificación posterior** (humo y métricas) y retroceso automático si fallan.

Principios: **construye una vez, despliega muchas** (el mismo artefacto en todos los entornos, configuración por entorno inyectada); versiones inmutables (etiquetas por SHA o versión, no `latest`); pipelines **como código** en el repositorio; rápida (objetivo < 10 min hasta el primer feedback).

## 2. Entornos

| Entorno | Propósito |
|---|---|
| **Local** | Desarrollo; Docker Compose con servicios auxiliares |
| **Preview (efímero por PR)** | Revisión visual y pruebas e2e; se destruye al cerrar el PR (Vercel/Netlify/Cloudflare, o contenedores por rama) |
| **Staging** | Réplica de producción para validar integraciones, migraciones y carga |
| **Producción** | Usuarios reales; acceso restringido, aprobaciones y auditoría |

Datos de prueba **sintéticos**; nunca copias de producción con datos personales fuera de producción. Secretos y variables **por entorno**; credenciales distintas por entorno.

## 3. Estrategias de despliegue

| Estrategia | Cómo | Cuándo |
|---|---|---|
| **Rolling** | Sustituye instancias por lotes | Por defecto en orquestadores |
| **Blue-green** | Dos entornos completos; conmutas el tráfico | Retroceso instantáneo, mayor coste |
| **Canary** | Un pequeño porcentaje de tráfico a la versión nueva, con métricas automáticas | Cambios de riesgo, servicios con mucho tráfico |
| **Feature flags** | Código desplegado pero apagado; se activa por usuario/porcentaje | Separar despliegue de lanzamiento; trunk-based |
| **Recreate** | Para y arranca | Solo si hay parada aceptable |

**Reglas de oro:** el código nuevo y el antiguo **conviven** durante el despliegue (esquema compatible: *expandir → migrar → contraer*, `backend-data-ta`); las migraciones destructivas van en un despliegue **posterior**; **retroceso probado** y documentado (un comando o un clic); migraciones de datos largas fuera de la ruta de despliegue.

## 4. Dónde desplegar (a elección según el proyecto)

| Tipo | Opciones |
|---|---|
| Sitio estático / SPA | Cloudflare Pages, Netlify, Vercel, GitHub Pages, Firebase Hosting |
| Frameworks full-stack (Next, Nuxt, SvelteKit, Astro SSR) | Vercel, Cloudflare Workers/Pages, Netlify, Fly.io, Railway, Render |
| Contenedores / APIs | Fly.io, Railway, Render, Google Cloud Run, AWS App Runner/ECS Fargate, Azure Container Apps, VPS con Docker (Coolify, Dokploy, Kamal) |
| Kubernetes | Solo si ya existe la plataforma o hay una necesidad clara; gestionado (GKE/EKS/AKS) |
| Funciones / eventos | AWS Lambda, Cloud Functions, Cloudflare Workers |
| Bases de datos gestionadas | Neon, Supabase, PlanetScale, RDS, Cloud SQL, Turso (SQLite) |
| Móvil | EAS (Expo), Fastlane, App Store Connect / Play Console |

Usa el proveedor donde el usuario **ya** tenga cuenta y presupuesto; no crees cuentas ni recursos de pago sin permiso. Documenta cómo reproducir el despliegue.

## 5. Infraestructura como código

- **Terraform/OpenTofu**, **Pulumi**, **AWS CDK**, **SST** o los archivos declarativos del proveedor (`fly.toml`, `render.yaml`, `wrangler.toml`) en el repositorio.
- Estado remoto cifrado y con bloqueo; revisión con `plan` en el PR; despliegue automático solo desde la rama principal con aprobación.
- Módulos pequeños, variables tipadas, sin secretos en el código ni en el estado en claro; escaneo (Trivy, Checkov).
- **Mínimo privilegio** en roles de CI (OIDC con condiciones por repositorio y rama).

## 6. Contenedores y artefactos

- Dockerfile multi-etapa, usuario no root, imagen mínima (`project-bootstrap-ta/assets/templates/Dockerfile.node`); etiqueta por SHA y versión, no `latest`.
- Registro privado (GHCR, ECR, Artifact Registry); política de retención; escaneo y **firma** de imágenes (cosign).
- **SBOM** y **procedencia** (SLSA) en releases públicos.
- Reconstrucción periódica para parches del sistema base.

## 7. Releases y publicación de paquetes

1. Versión según **SemVer** y changelog actualizado (`git-and-prs.md` §7).
2. **Etiqueta** `vX.Y.Z` en el commit liberado; la CI construye y publica desde la etiqueta.
3. Publicación a npm/PyPI/crates/GHCR con **Trusted Publishing (OIDC)** y procedencia; sin tokens de larga vida.
4. **Notas de versión** para usuarios (cambios, migración, avisos).
5. Verifica la instalación desde el registro en un entorno limpio.
6. Si algo sale mal: *yank*/deprecar la versión y publicar un parche; nunca reescribas una versión publicada.

## 8. Operación tras el despliegue

- **Humo automático** (salud, rutas críticas) y **observación** de errores, latencia y saturación durante los primeros minutos (`backend-data-ta` `reliability.md` §5).
- **Alertas** que llegan a una persona; *runbooks* enlazados.
- **Métricas de entrega (DORA):** frecuencia de despliegue, plazo de cambios, tasa de fallos de cambio y tiempo de recuperación; úsalas para mejorar, no para vigilar personas.
- **Costes:** presupuestos y alertas; apaga entornos efímeros y recursos huérfanos.
- **Dominios y TLS:** DNS documentado, certificados automáticos (ACME), caducidades vigiladas; cabeceras de seguridad (`security-ta`).
- **Copias de seguridad** y restauración probada.

## 9. Lista de comprobación antes de desplegar

- [ ] CI en verde sobre el commit exacto que se despliega.
- [ ] Migraciones compatibles hacia atrás; copia de seguridad previa si hay cambios destructivos.
- [ ] Variables de entorno y secretos presentes en el destino (sin valores en el repositorio).
- [ ] Retroceso definido y probado; ventana y responsable acordados.
- [ ] Observabilidad y alertas activas; humo preparado.
- [ ] Comunicación a los afectados si hay cambios visibles o parada.

## 10. Plantilla mínima de despliegue desde GitHub Actions (OIDC, entorno protegido)

```yaml
name: deploy
on:
  push:
    tags: ['v*']
permissions:
  contents: read
  id-token: write           # OIDC hacia la nube
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: production  # aprobadores y secretos del entorno
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v4
        with: { persist-credentials: false }
      # - uses: <acción oficial del proveedor para OIDC>   (rol con mínimo privilegio, condición por repo y etiqueta)
      # - run: <comando de despliegue del proveedor con la imagen/artefacto construido en el job de CI>
      # - run: ./scripts/smoke.sh "$PRODUCTION_URL"
```
Adáptala al proveedor; fija las acciones por SHA en endurecimiento (`security-ta`).
