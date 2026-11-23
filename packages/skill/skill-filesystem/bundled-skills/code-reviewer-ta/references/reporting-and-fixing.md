# Redacción de hallazgos, auditorías y corrección

> **Skill:** [`../SKILL.md`](../SKILL.md) · Cómo comunicar una revisión con precisión, cómo revisar cambios grandes o repositorios enteros y cómo corregir lo confirmado.

---

## 1. Anatomía de un buen hallazgo

Un hallazgo útil responde cinco preguntas: **dónde**, **qué**, **cuándo ocurre**, **por qué importa** y **qué hacer**.

**Bueno**
```
[Alta] La paginación omite una fila en cada página — src/api/pedidos.ts:48  (confianza: alta)
Problema: la consulta ordena por `creado` y usa `WHERE creado > $cursor`; los pedidos con la misma marca de tiempo quedan fuera.
Escenario: dos pedidos creados en el mismo milisegundo, el primero es el último de la página 1 → el segundo nunca aparece en la página 2.
Evidencia: el test `paginacion con timestamps iguales` (añadido en la rama de revisión) devuelve 49 de 50 filas.
Arreglo sugerido: ordenar por `(creado, id)` y comparar con la tupla `WHERE (creado, id) > ($c, $i)`.
```

**Malo (evita):**
- "Esto parece raro." (sin ubicación ni escenario)
- "Deberías usar otro patrón." (preferencia sin defecto demostrable)
- "Podría fallar en algunos casos." (¿cuáles?)
- "Falta manejo de errores." (¿dónde y qué ocurre sin él?)
- Un hallazgo que el linter o el formateador ya detecta.

## 2. Tono

- Habla del **código**, no de la persona: "esta función no comprueba…" en lugar de "no comprobaste…".
- **Pregunta** cuando dependa de la intención ("¿es intencional que…? Si lo es, falta un comentario; si no, este caso rompe X").
- **Propón** el arreglo, con código si es corto.
- Distingue **bloqueantes** de **sugerencias**; no inflas la severidad para que te hagan caso.
- Reconoce lo bien resuelto cuando aporte (una línea basta); sin elogios vacíos.
- Sé breve: lo que el autor necesita para actuar.

## 3. Cómo evitar falsos positivos

Antes de reportar un hallazgo, comprueba:
1. **¿Lo leí en su contexto?** (la función entera, el llamador, la configuración, la prueba).
2. **¿Hay algo que ya lo previene?** (validación previa, restricción de base de datos, tipo, middleware, el linter, un invariante documentado).
3. **¿Puedo construir la entrada concreta que lo dispara?** Si no, es una sospecha: preséntala como pregunta con confianza baja.
4. **¿Lo reproduje o lo tracé con valores?** Una prueba que falla o un recorrido paso a paso es la mejor evidencia.
5. **¿Es del cambio o preexistente?** (`git blame`, `git diff`).
6. **¿Es un defecto o una decisión de diseño** que el proyecto ya tomó? (busca patrones equivalentes en el código y en los ADR).

## 4. Revisar cambios grandes

1. **No revises línea a línea desde el principio.** Empieza por `git diff --stat` y `git log --oneline` del PR; entiende la estructura y las intenciones.
2. **Clasifica los archivos** por riesgo: lógica de negocio, seguridad, datos y migraciones, concurrencia, API pública > pruebas > UI > configuración > generados/formato.
3. **Dedica el tiempo en proporción al riesgo;** muestrea lo repetitivo (por ejemplo, 20 archivos con el mismo cambio mecánico: revisa 2-3 a fondo y comprueba el patrón con búsqueda).
4. **Busca el cambio "oculto":** `git diff --stat | sort`, archivos eliminados, renombrados con modificaciones, lockfiles, scripts de CI, permisos.
5. **Ejecuta** los tests y el build; revisa los tests nuevos y modificados con más cuidado que el código.
6. **Si es demasiado grande** para revisar con calidad: dilo y propón dividirlo; revisa lo de mayor riesgo y declara lo no revisado.

Comandos útiles:
```bash
git diff --stat main...HEAD            # tamaño y archivos
git diff main...HEAD -- <ruta>         # un área concreta
git log --oneline main..HEAD           # intención de cada commit
git blame -L 40,70 archivo             # ¿quién y por qué tocó estas líneas?
git log -S'identificador' --oneline    # cuándo apareció o desapareció algo
git diff --name-status main...HEAD     # añadidos, modificados, borrados, renombrados
git grep -n "funcionCambiada("         # llamadores (o el buscador del proyecto)
```

## 5. Revisión de seguridad dentro de una revisión

Incluye siempre una pasada breve (`security-ta`): autorización por objeto, entradas hacia sumideros, secretos, dependencias nuevas y configuración. Para una auditoría de seguridad completa, usa esa skill como guía principal y este documento para el formato.

## 6. Auditoría de un módulo o repositorio

**Objetivo:** mapa de riesgos y plan, no una lista infinita de nimiedades.

1. **Alcance y criterios:** qué se audita (todo, un servicio, una carpeta), con qué prioridades (seguridad, fiabilidad, mantenibilidad, rendimiento), hasta cuándo.
2. **Mapa:** estructura, puntos de entrada (rutas, trabajos, CLI, webhooks), flujos críticos (dinero, autenticación, datos personales), dependencias externas, despliegue.
3. **Puntos calientes con datos:**
   ```bash
   # Archivos que más cambian (riesgo de defectos)
   git log --since=12.months --format=format: --name-only | sort | uniq -c | sort -rn | head -20
   # Autores y propiedad del conocimiento
   git shortlog -sn --since=12.months
   # Archivos grandes y complejos
   git ls-files | xargs wc -l | sort -rn | head -20
   # Marcadores de deuda
   git grep -n -E "TODO|FIXME|HACK|XXX"
   ```
   Cruza **cambio frecuente × complejidad × falta de pruebas**: ahí se concentran los bugs.
4. **Pasadas** (`review-checklist.md`) sobre los flujos críticos y los puntos calientes; no intentes leerlo todo.
5. **Herramientas:** tests y cobertura, tipos, linters, SAST (Semgrep, CodeQL, Bandit…), auditoría de dependencias (`osv-scanner`, `npm audit`, `pip-audit`, `cargo audit`), secretos (`gitleaks`), complejidad (`radon`, `lizard`, `eslint complexity`), código muerto (`knip`, `vulture`, `ts-prune`). Verifica sus resultados antes de reportarlos.
6. **Hallazgos priorizados** por severidad × probabilidad × esfuerzo de arreglo.
7. **Informe:**

```
Resumen ejecutivo: <estado general en 5 líneas: lo bueno, los riesgos mayores, recomendación>
Alcance y método: <qué se revisó, qué no, herramientas>
Mapa de riesgos: <área · riesgo (alto/medio/bajo) · motivo>
Hallazgos: <formato de §1, agrupados por severidad>
Deuda técnica: <resumen con coste de no actuar>
Hoja de ruta: <1) esta semana · 2) este mes · 3) más adelante, con esfuerzo S/M/L>
Lo que está bien: <prácticas que conviene conservar>
Limitaciones: <lo no verificado y por qué>
```

## 7. Revisar código generado por IA

Trátalo como el PR de alguien que no conoce el proyecto y es muy rápido:
- **APIs, flags o paquetes inexistentes** o de otra versión: verifica cada importación y cada llamada nueva en la documentación o el código instalado.
- **Camino feliz sin errores ni bordes:** falta de validación, de autorización y de manejo de fallos.
- **Pruebas que no prueban:** aserciones triviales, *mocks* que reproducen el código, pruebas que pasan con el código roto (ejecuta con un fallo introducido a propósito).
- **Cambios no pedidos:** refactors, renombrados, formato, eliminación de comprobaciones o de pruebas "para que pase".
- **Código duplicado o reinventado** en lugar de usar lo que el proyecto ya tiene.
- **Sobreingeniería:** capas, abstracciones y configuración innecesarias.
- **Valores por defecto inseguros** (CORS abierto, `verify=False`, `debug`) y secretos de ejemplo.
- **Comentarios que describen lo obvio** y documentación que contradice el código.
- **Silenciar errores** (`try/catch` vacíos, `@ts-ignore`, `skip`) para que compile o pase.

## 8. Modo corregir (cuando lo piden)

1. Parte de los hallazgos **confirmados**; no "arregles" sospechas.
2. Orden: crítica → alta → media; las sugerencias solo si el usuario lo pide.
3. **Una prueba por defecto** que falle antes y pase después; si no se puede probar, explica por qué.
4. Cambio **mínimo**; sin refactors ni formato ajeno; respeta el estilo del proyecto.
5. Tras cada grupo, ejecuta tests, tipos y linter; si algo empeora, revierte ese cambio (solo el tuyo).
6. Informe final por hallazgo:

```
1. <título> — corregido en <archivo:línea> · prueba: <nombre> · verificado: <comando y resultado>
2. <título> — no aplicado: <motivo (decisión del usuario, requiere cambio mayor, falso positivo)>
3. <título> — no requiere cambio: <explicación>
```
7. Sin commit ni push salvo petición explícita.

## 9. Re-revisión

- Comprueba que cada hallazgo anterior está resuelto **y** que el arreglo no introdujo otro problema.
- Revisa solo lo cambiado desde la revisión anterior (`git diff <sha-anterior>..HEAD`) más sus llamadores.
- No reabras temas ya resueltos ni añadas exigencias nuevas sin motivo.

## 10. Desacuerdos

- Si el autor explica una razón que invalida el hallazgo, **retíralo** y aprende el contexto.
- Si discrepáis en una preferencia, deja el criterio al proyecto (guía de estilo, ADR, dueño del código) y no bloquees por gusto.
- Si el riesgo es real y no se está de acuerdo, **explica el escenario** con una prueba o un ejemplo y deja la decisión explícita (aceptar el riesgo queda registrado).
