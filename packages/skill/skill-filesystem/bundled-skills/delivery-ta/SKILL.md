---
name: delivery-ta
description: "Entrega de software: flujo de Git y pull requests (commits atómicos, resolución de conflictos, recuperación), documentación útil (README, ADR, API, changelog, AGENTS.md), actualización de dependencias y migraciones de frameworks por etapas, y CI/CD y despliegue (entornos, estrategias de lanzamiento, retroceso, releases con SemVer). Úsala al preparar commits o PRs, documentar, actualizar versiones mayores, migrar tecnología, publicar o desplegar."
---

# delivery-ta — del cambio al producto en uso

Un cambio no termina cuando funciona en tu máquina: termina cuando está revisado, documentado, desplegable y reversible. Carga también `working-agreement-ta` (en especial su sección de seguridad operacional con Git).

## 1. Modo de trabajo

| El usuario pide | Haces |
|---|---|
| "haz commit", "sube esto", "abre un PR" | **Ejecutar**: commits atómicos con buen mensaje, rama y PR con descripción útil. Solo cuando lo pide |
| "documenta", "escribe el README / changelog / ADR" | **Escribir** documentación verificada contra el código |
| "actualiza X", "migra a Y" | **Plan por etapas** + ejecución incremental con tests en verde en cada paso |
| "despliega", "publica", "configura la CI" | **Preparar y, si lo piden, ejecutar**; confirma antes de acciones sobre producción o con coste (`working-agreement-ta` §6) |
| "¿cómo lo despliego / actualizo / ramifico?" | **Analizar**: recomendación con trade-offs y pasos; no ejecuta |

**Regla de oro de Git:** **no hagas commit, push, merge ni cambies de rama si el usuario no lo ha pedido**; no reescribas historia compartida; no uses `--force`, `reset --hard`, `clean -fd` ni `--no-verify` sin confirmación explícita.

## 2. Principios

1. **Cambios pequeños, aislados y reversibles.** Un tema por commit y por PR.
2. **Compila y pasa los tests en cada commit** del PR (facilita `bisect` y retrocesos).
3. **El mensaje explica el porqué**; el diff muestra el qué.
4. **Documentación como parte del cambio**, no una tarea posterior.
5. **Actualiza por etapas**, una versión mayor por vez, con tests y CI como red.
6. **Construye una vez, despliega muchas:** el mismo artefacto en todos los entornos; configuración por entorno fuera del artefacto.
7. **Cada despliegue tiene retroceso** probado y señales de salud observables.
8. **Sin secretos en repositorio, logs ni artefactos** (`security-ta`).

## 3. Qué leer

| Necesidad | Archivo |
|---|---|
| Commits, ramas, PRs, revisión, conflictos, recuperación, releases | `references/git-and-prs.md` |
| README, ADR, API, changelog, comentarios, AGENTS.md, diagramas | `references/docs.md` |
| Actualizar dependencias y versiones mayores, migrar frameworks, deuda técnica | `references/upgrades-and-migrations.md` |
| CI/CD, entornos, estrategias de despliegue, retroceso, IaC, publicación | `references/ci-cd-deploy.md` |
| Plantillas (PR, ADR, changelog, AGENTS.md) | `assets/templates/` |

## 4. Definición de terminado (un cambio)

- [ ] Tests, lint, tipos y build en verde (lo mismo que ejecuta la CI).
- [ ] Diff revisado por ti: sin restos de depuración, secretos, formato accidental ni archivos generados.
- [ ] Documentación y ejemplos actualizados; changelog si el proyecto lo lleva.
- [ ] Migraciones y cambios de configuración descritos, con plan de retroceso.
- [ ] Descripción del PR con qué, por qué, cómo se probó y riesgos.
- [ ] Informe al usuario con lo verificado y lo no verificado.

## 5. Informe

```
Hecho: <cambio, ramas/commits/PR si los hubo>
Verificado: <comandos ejecutados y resultado>
Pendiente / riesgos: <migraciones, despliegue, decisiones>
Siguiente paso sugerido: <una línea>
```
