# Git, pull requests y releases

> **Skill:** [`../SKILL.md`](../SKILL.md) · Flujo de trabajo con Git sin perder trabajo. Respeta las convenciones del proyecto (ramas, formato de commits, fusión o *rebase*, plantillas de PR) por encima de estas preferencias.

---

## 1. Antes de tocar nada

```bash
git status                     # ¿hay cambios sin confirmar? ¿de quién?
git branch --show-current      # ¿en qué rama estás?
git log --oneline -10          # ¿cómo escriben los commits aquí?
git diff --stat                # tamaño de lo que hay
```
Si hay cambios ajenos sin confirmar, **no los mezcles ni los descartes**. Si trabajas en paralelo con otras personas o agentes, usa una rama o un *worktree* propio.

## 2. Ramas

- **Trunk-based con ramas cortas** (horas o pocos días) desde `main`; `feature/`, `fix/`, `chore/`, `docs/` + descripción (`fix/pedido-iva-doble`). *Feature flags* en lugar de ramas largas.
- Git Flow solo si el proyecto ya lo usa (versiones soportadas en paralelo).
- Mantén la rama actualizada con `main` (fusión o *rebase* según la política del proyecto) para evitar conflictos grandes.
- **`git worktree add ../proyecto-fix fix/x`** para trabajar en dos ramas sin cambiar de directorio.

## 3. Commits

**Atómicos:** un commit = un cambio lógico completo que compila y pasa los tests. Separa refactors de cambios de comportamiento, y el formato masivo de la lógica.

**Mensaje:**
```
<tipo>(<ámbito>): resumen en imperativo, ≤ 72 caracteres

Por qué se hace (problema, decisión), no qué líneas cambian.
Menciona alternativas descartadas o efectos secundarios relevantes.

Refs: #123
```
- Tipos de **Conventional Commits** (`feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `perf`, `build`, `ci`) si el proyecto los usa (habilitan changelogs y versiones automáticos); `BREAKING CHANGE:` o `!` para incompatibilidades.
- Sin secretos, sin archivos generados, sin `console.log` ni código comentado, sin cambios de formato ajenos.
- Respeta los hooks (`pre-commit`, `commit-msg`); si fallan, arregla la causa, no uses `--no-verify`.
- **Añadir selectivamente:** `git add -p` para separar cambios en un archivo; revisa con `git diff --cached` antes de confirmar.
- Corregir el último commit **si aún no se ha publicado**: `git commit --amend`. Publicado: commit nuevo.

## 4. Fusionar, rebasar y conflictos

| Situación | Recomendación |
|---|---|
| Actualizar tu rama con `main` | `git merge main` (seguro, conserva historia) o `git rebase main` si el proyecto lo prefiere y la rama es **solo tuya** |
| Integrar el PR | La que defina el proyecto: *squash*, *merge commit* o *rebase and merge* |
| Rama compartida con otros | **No reescribas historia** (rebase/amend/force) |
| Reescritura necesaria en tu rama ya publicada | `git push --force-with-lease` (y solo con permiso explícito), nunca `--force` |

**Resolver un conflicto**
1. `git status` y abre cada archivo en conflicto; entiende **ambos lados** (`git log -p --merge -- archivo`).
2. Conserva la intención de las dos modificaciones; no elijas "el mío" ni "el suyo" en bloque.
3. Elimina los marcadores, ejecuta formato, compila y corre los tests.
4. `git add` y continúa (`git merge --continue` / `git rebase --continue`). Si te pierdes: `git merge --abort` / `git rebase --abort` vuelve al estado previo.
- Activa `git config rerere.enabled true` para reutilizar resoluciones repetidas.

## 5. Deshacer y recuperar (de menos a más peligroso)

| Quieres | Comando | Riesgo |
|---|---|---|
| Ver qué cambió | `git diff`, `git diff --cached`, `git log -p` | Ninguno |
| Quitar un archivo del área de preparación | `git restore --staged archivo` | Bajo |
| Descartar cambios de **un** archivo | `git restore archivo` (pierde esos cambios) | **Confirma antes** |
| Deshacer un commit **publicado** | `git revert <sha>` (crea un commit inverso) | Bajo |
| Deshacer el último commit local manteniendo los cambios | `git reset --soft HEAD~1` | Bajo |
| Guardar trabajo temporalmente | `git stash push -m "nota"` y **`git stash pop` enseguida** | Medio (olvidarlo pierde contexto) |
| Descartar todo el árbol | `git reset --hard`, `git clean -fd`, `git checkout -- .` | **Prohibido sin confirmación** |
| Recuperar algo "perdido" | `git reflog` → `git switch -c rescate <sha>` | Bajo (reflog guarda ~90 días) |

Antes de operaciones destructivas: `git status`, `git diff --stat` y una rama de respaldo (`git branch respaldo-$(date +%F)`).

## 6. Pull requests

**Tamaño:** pequeño y de un solo tema (idealmente < 400 líneas relevantes); si es grande, divide en PRs apilados o en commits revisables por separado.

**Descripción** (plantilla en `../assets/templates/PULL_REQUEST_TEMPLATE.md`):
- **Qué** cambia y **por qué** (problema, enlace al issue).
- **Cómo se probó** (comandos, capturas para cambios visuales, casos límite).
- **Riesgos y retroceso** (migraciones, configuración, compatibilidad).
- **Fuera de alcance** (para que la revisión no lo busque).

**Como autor:** revisa tu propio diff antes de pedir revisión; CI en verde; responde a cada comentario (corrige o razona); no mezcles cambios nuevos no relacionados.

**Como revisor** (cuando te pidan revisar): ¿resuelve el problema? ¿casos límite y errores? ¿autorización y entradas? ¿pruebas significativas? ¿compatibilidad y migraciones? ¿legibilidad y naming? Distingue bloqueantes de sugerencias; comenta con evidencia (línea, ejemplo). Revisa primero el diseño y los riesgos, luego el estilo (lo automatiza el formateador).

**Con `gh` (GitHub CLI):** `gh pr create --fill`, `gh pr view --comments`, `gh pr checks`, `gh pr diff`. No hagas merge ni cierres PRs si no te lo piden.

## 7. Versiones y releases

- **SemVer** (`MAJOR.MINOR.PATCH`): incompatibilidad → mayor; función nueva compatible → menor; corrección → parche. Antes de 1.0, comunica las rupturas.
- **Etiquetas** anotadas y firmadas si el proyecto lo exige (`git tag -a v1.4.0 -m "…"`); no muevas ni borres etiquetas publicadas.
- **Changelog:** formato *Keep a Changelog* (Añadido, Cambiado, Obsoleto, Eliminado, Corregido, Seguridad) o generado desde Conventional Commits (`release-please`, `semantic-release`, `changesets` en monorepos). Plantilla en `../assets/templates/CHANGELOG.template.md`.
- **Notas de versión** orientadas a quien actualiza: qué cambia para ellos, migración, avisos de obsolescencia.
- **Publicación** de paquetes mediante CI con OIDC y procedencia (`security-ta`), no desde un portátil.

## 8. Higiene del repositorio

- `.gitignore` y `.gitattributes` (`* text=auto eol=lf`, binarios y bloqueos de generados marcados con `-diff`/`linguist-generated`); **Git LFS** para binarios grandes.
- **Sin archivos grandes ni secretos** en el historial; `gitleaks` en el *pre-commit*.
- Protección de la rama principal: revisión obligatoria, CI requerida, historial lineal opcional, sin *force push*.
- `CODEOWNERS` para rutas sensibles (autenticación, CI, migraciones).
- Ramas fusionadas se borran; etiquetas de rescate o de seguridad del proyecto **no se tocan**.
