# Playbook de tareas: planificar, buscar, avanzar y no atascarse

> **Skill:** [`../SKILL.md`](../SKILL.md) · Cómo abordar una tarea de principio a fin con eficiencia.

---

## 1. Reconocimiento (primeros minutos)

1. **Estado de git:** rama, cambios sin confirmar (`git status`, `git diff --stat`), últimos commits. Si hay cambios ajenos sin confirmar, no los mezcles con los tuyos ni los descartes.
2. **Manifiestos y scripts:** `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `Makefile`, `justfile`, `docker-compose.yml`. Identifica gestor de paquetes (por el lockfile), versión de runtime (`.nvmrc`, `engines`, `.python-version`), scripts de test, lint y build.
3. **Documentos del proyecto:** `README`, `CONTRIBUTING`, `AGENTS.md`/`CLAUDE.md`, `docs/`. Si existen instrucciones para agentes, **son parte del encargo**.
4. **Convenciones:** abre 2-3 archivos representativos de lo que vas a tocar y copia su estilo (nombres, estructura, manejo de errores, pruebas).
5. **Línea base:** ejecuta los tests y el build **antes** de cambiar nada, para saber qué falla ya. Anota los fallos previos para no atribuírtelos ni tapar su causa.

## 2. Búsqueda eficiente

- Busca por símbolo o cadena concreta antes de leer archivos enteros; lee por rangos (`offset`/`limit`) cuando el archivo es grande.
- Sigue el flujo de datos: punto de entrada → llamada → dependencia; no explores por carpeta.
- Si el proyecto declara un buscador o una herramienta obligatoria en sus instrucciones, úsala.
- Confirma que un archivo existe y es el correcto antes de editarlo (rutas relativas vs absolutas, copias en `dist/`, `build/`, `node_modules/`).
- **No inventes APIs.** Si dudas de una función, un flag o una versión, léela en el código instalado (`node_modules`, `site-packages`), en `--help` o en la documentación de la versión que usa el proyecto.

## 3. Plan

Para tareas de más de ~3 pasos escribe un plan de 3-8 líneas, cada una **verificable**:

```
1. Reproducir el fallo con un test que falle         → el test falla por la razón correcta
2. Corregir la validación en <módulo>                → el test pasa
3. Revisar llamadas afectadas y ejecutar la suite    → sin regresiones
4. Actualizar documentación del comportamiento       → README/CHANGELOG coherentes
```

Actualiza el plan si el terreno cambia; un plan obsoleto es peor que ninguno. Para tareas enormes (migraciones, reescrituras), divide en incrementos que **dejen el proyecto funcionando** tras cada uno.

## 4. Avanzar

- **Incrementos pequeños y verificados.** Cambia → ejecuta → lee la salida → sigue.
- **Un cambio a la vez** cuando algo falla: si cambias cinco cosas y se rompe, no sabes cuál lo causó.
- **Preserva el comportamiento** en refactors: tests antes y después; si no hay tests, escribe uno de caracterización del comportamiento actual.
- **No dejes restos:** archivos temporales, logs de depuración, código comentado, servidores en marcha, `console.log`.
- **Comandos largos** (servidores, compilaciones, suites grandes): en segundo plano, con salida a archivo, y consulta el resultado cuando acabe; no bloquees esperando.
- **Cambios en cascada:** al renombrar o mover algo, busca todos los usos (código, configuración, docs, scripts, CI) antes de darlo por terminado.

## 5. Cuando algo falla

1. Lee el error **completo** (primera línea y causa raíz, no solo la última).
2. Formula una hipótesis, pruébala con un cambio mínimo, observa.
3. **Tres intentos sin progreso → cambia de enfoque**: relee el contexto, busca el caso mínimo, revisa suposiciones (versión, entorno, caché, variables de entorno, ruta equivocada).
4. No repitas el mismo comando esperando otro resultado; no silencies errores con `try/catch` vacíos, `--no-verify`, `// @ts-ignore` ni `skip` en tests para "pasar".
5. Si estás bloqueado por algo ajeno (permiso, red, credencial, servicio caído), repórtalo con lo que probaste y lo que falta; no inventes sustitutos silenciosos.

## 6. Cierre

1. Ejecuta lo mismo que ejecutaría la CI del proyecto (tests, lint, tipos, build) sobre lo que tocaste.
2. Revisa tu propio diff (`git diff`) buscando: restos de depuración, secretos, cambios accidentales de formato, archivos que no debían entrar.
3. Actualiza documentación y ejemplos que el cambio deje obsoletos.
4. Escribe el informe (formato en `SKILL.md` §7).
5. **No hagas commit ni push** si el usuario no lo pidió; si lo pide, mensaje claro, un tema por commit, sin secretos, respetando los hooks.

## 7. Entornos limitados

| Limitación | Qué hacer |
|---|---|
| Sin red | Usa lo que está instalado; di qué no pudiste comprobar (versiones, documentación remota) |
| Sin navegador | Verifica por código, pruebas y capturas si hay herramienta; marca "no verificado visualmente" |
| Sin permisos de escritura/ejecución | Entrega el cambio como parche o instrucciones exactas; no intentes sortear la protección |
| Windows | Respeta el shell del proyecto (PowerShell o Git Bash); cuidado con rutas, fin de línea (CRLF) y procesos que no se cierran |
| Monorepo | Trabaja desde el paquete afectado, usa sus scripts (`pnpm --filter`, `turbo`, `nx`) y ejecuta solo lo relevante, más lo que dependa de ello |
