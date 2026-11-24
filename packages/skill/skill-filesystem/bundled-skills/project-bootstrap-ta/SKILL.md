---
name: project-bootstrap-ta
description: "Crear un proyecto nuevo desde cero con buenas bases: elegir pila según el objetivo (web, app full-stack, API, CLI, escritorio, móvil, datos), usar los generadores oficiales, dejar el tooling proporcional al encargo (mínimo en prototipos, juegos y demos; completo en productos y proyectos de equipo: TypeScript estricto o Python con uv/ruff/pytest, lint, tests, CI, Docker, README) y un primer corte vertical que ejecuta. Úsala cuando el usuario pida empezar, crear, montar o inicializar un proyecto o añadir tooling base a uno sin él."
---

# project-bootstrap-ta — empezar bien un proyecto

Un proyecto nuevo se define en la primera hora: el tooling, la estructura y los hábitos que dejes ahí los heredará todo lo que venga. Carga también `working-agreement-ta`.

## 1. Cómo operar

- **Orden directa ("crea", "monta", "empieza un proyecto de…"):** decide la pila y créala sin cuestionario. Declara en una línea qué elegiste y por qué; el usuario corrige si quiere.
- **"Recomiéndame la pila / ¿qué uso para…?":** modo análisis: 2-3 opciones con trade-offs y tu recomendación; no crees nada.
- **Proyecto ya existente sin tooling:** añade lo que falte respetando lo que hay (`references/tooling-baseline.md`); no migres de pila.

## 2. Flujo

**Escala el tooling al encargo antes de empezar.** Un prototipo, juego, demo, landing, script o experimento ("crea una app/juego/página…") recibe el **nivel mínimo**: generador oficial, `.gitignore`, TypeScript estricto con `typecheck` y `build` en verde, y un README corto. Sin formateador, linter, vitest, CI, Dependabot, Docker ni hooks salvo que el usuario los pida; ofrécelos al final como sugerencia. Un producto, servicio, API, librería o proyecto de equipo (el usuario habla de producción, publicar, mantener, colaborar o de una API) recibe el **nivel completo** de abajo. Ante la duda, nivel mínimo: añadir tooling después es barato y quitar lo no pedido molesta. Nunca instales un formateador que reescriba archivos a mitad de la tarea: invalida lo que ya leíste y provoca ediciones rechazadas.

1. **Entiende el objetivo** en una frase: qué construye, quién lo usa, dónde se ejecuta, cuánto durará. Deduce lo que no te digan con las reglas de `references/stack-selection.md` y declara suposiciones.
2. **Elige la pila** con la tabla de decisión. Prioriza: lo que el usuario ya conoce o ya tiene en otros proyectos, ecosistema maduro, mantenimiento activo, y simplicidad (menos piezas).
3. **Crea el esqueleto con el generador oficial** (`npm create vite@latest`, `create-next-app`, `npm create astro@latest`, `uv init`, `cargo new`, `go mod init`, `npm create tauri-app`, `npx create-expo-app`), no escribiendo a mano lo que el generador produce.
4. **Nivel completo: añade el tooling base** (`references/tooling-baseline.md`) y las plantillas de `assets/templates/` que falten: `.gitignore`, `.editorconfig`, `.env.example`, CI, `dependabot.yml`, README. En nivel mínimo, solo `.gitignore` y README.
5. **Corte vertical mínimo que funciona de punta a punta:** una pantalla o endpoint real, un test que lo cubre y la CI en verde. Mejor un esqueleto pequeño que ejecuta que una arquitectura grande que no.
6. **Verifica:** en nivel completo, desde una carpeta limpia: instala con el lockfile y ejecuta `dev`, `test`, `lint`, `typecheck` y `build`; si no funciona en limpio, no está terminado. En nivel mínimo basta `typecheck` + `build` y abrirlo una vez.
7. **Documenta** en el README cómo instalar, ejecutar, probar y desplegar, y qué decisiones tomaste.

## 3. Reglas de decisión

- **Versiones actuales y estables:** runtime LTS activa (Node, Python 3.12+), dependencias en su última versión estable compatible entre sí. Confirma las versiones reales con el gestor (`npm view`, `uv add`, `cargo add`), no de memoria. Si algo es muy reciente (versión mayor de semanas), valora la anterior salvo que aporte lo que necesitas.
- **Lockfile siempre** y versionado; instalaciones reproducibles (`--frozen-lockfile`, `uv sync --locked`).
- **Tipado estricto desde el día uno** (`strict` en TypeScript; type hints y verificador en Python).
- **Un solo gestor de paquetes y un solo formateador.** Fíjalos (`packageManager`, `.python-version`, `engines`).
- **Sin sobreingeniería:** no añadas monorepo, microservicios, colas, caché ni Kubernetes sin un motivo presente. Estructura plana primero; extrae paquetes cuando haya un segundo consumidor.
- **Seguridad por defecto:** `.env` fuera de git y `.env.example` sin valores, validación de configuración al arrancar, dependencias con alertas automáticas, CI con permisos mínimos (`references/tooling-baseline.md`; detalle en la skill `security-ta`).
- **Licencia:** si no la indican, no inventes; pregunta una vez o deja el campo sin definir y márcalo como pendiente. No copies una licencia sin saber a quién pertenece el código.
- **Nombre del proyecto:** usa el que el usuario dé o deriva uno neutro y en minúsculas; no uses marcas ajenas.

## 4. Definición de terminado

En nivel mínimo: `typecheck` y `build` en verde, `.gitignore` y README corto, y el informe. Lo siguiente es el nivel completo.

- [ ] Instalación limpia con lockfile y los cinco comandos (`dev`, `test`, `lint`, `typecheck`, `build`) en verde.
- [ ] Al menos un test que ejecuta código real, y la CI lo ejecuta.
- [ ] `.gitignore`, `.editorconfig`, `.env.example`, README, y el archivo de versión del runtime.
- [ ] Sin secretos ni archivos generados versionados.
- [ ] Estructura de carpetas explicada en el README en pocas líneas.
- [ ] Informe con pila elegida, comandos y sugerencias (hasta 5).

## 5. Qué leer

| Necesidad | Archivo |
|---|---|
| Elegir lenguaje, framework, base de datos, despliegue | `references/stack-selection.md` |
| Lint, formato, tipos, tests, hooks, CI, Docker, estructura | `references/tooling-baseline.md` |
| Plantillas listas para copiar y adaptar | `assets/templates/` |

Para interfaces: `ui-ux-agent-ta` (sus `assets/` traen tokens, escala tipográfica y componentes base para copiar). Para API y datos: `backend-data-ta`. Para seguridad: `security-ta`. Para Git, documentación y despliegue: `delivery-ta`.
