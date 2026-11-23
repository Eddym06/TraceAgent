# Documentación útil

> **Skill:** [`../SKILL.md`](../SKILL.md) · Qué documentar, dónde y cómo mantenerlo verdadero. La documentación incorrecta es peor que ninguna: **verifica cada afirmación contra el código** (ejecuta los comandos que escribes).

---

## 1. Qué tipo de documento es (Diátaxis)

| Tipo | Responde | Forma |
|---|---|---|
| **Tutorial** | "Quiero aprender" | Camino guiado de principio a fin con un resultado concreto |
| **Guía práctica (how-to)** | "Quiero lograr X" | Pasos para un objetivo concreto, asumiendo conocimientos básicos |
| **Referencia** | "¿Qué hace exactamente X?" | Descripción completa y precisa (API, configuración, CLI), generada cuando se pueda |
| **Explicación** | "¿Por qué es así?" | Contexto, decisiones, arquitectura, alternativas |

No mezcles tipos en un mismo documento; enlázalos entre sí.

## 2. README (puerta de entrada)

Orden recomendado: **qué es** (una frase) → **por qué importa / para quién** → **requisitos** → **instalación y primer uso** (comandos que funcionan) → **comandos habituales** → **configuración (variables de entorno)** → **estructura** → **pruebas** → **despliegue** → **contribuir** → **licencia**. Plantilla en `../../project-bootstrap-ta/assets/templates/README.template.md`.
- Un nuevo desarrollador debe llegar a "funciona en mi máquina" copiando comandos, sin preguntar.
- Evita la historia del proyecto y la prosa promocional; capturas o un GIF para productos visuales.
- Insignias solo si informan (estado de CI, versión).

## 3. Decisiones: ADR

Un **Architecture Decision Record** breve por decisión importante, en `docs/adr/NNNN-titulo.md` (plantilla en `../assets/templates/ADR.template.md`): **contexto**, **decisión**, **alternativas consideradas**, **consecuencias**, **estado** (propuesta, aceptada, reemplazada). Inmutables: una decisión nueva reemplaza a la anterior y la enlaza. Documenta el *porqué*; el código dice el *qué*.

## 4. Documentación de API

- **REST:** OpenAPI 3.1/3.2 como fuente de verdad; documentación navegable con Scalar, Redoc o Swagger UI; ejemplos reales de petición/respuesta, códigos de error y autenticación; guía de inicio rápido.
- **Bibliotecas:** TSDoc/JSDoc, docstrings (Google/NumPy/Sphinx), rustdoc, godoc; generadores (TypeDoc, Sphinx/MkDocs, `cargo doc`).
- **CLI:** `--help` completo y una página de referencia con ejemplos.
- **Eventos y webhooks:** catálogo de eventos con esquema, ejemplo y política de reintentos.

## 5. Comentarios en el código

- Explica **el porqué**, las restricciones no evidentes, los *workarounds* con enlace a la incidencia, las invariantes y los efectos secundarios. No repitas lo que el código ya dice.
- Documenta el **contrato público**: qué hace, parámetros, valores devueltos, errores, efectos y ejemplos mínimos.
- `TODO(nombre o #issue):` con motivo; no dejes código comentado (para eso está Git).
- Mantén el comentario junto a lo que describe y actualízalo en el mismo cambio.

## 6. Changelog y notas de versión

- **Keep a Changelog:** secciones *Añadido, Cambiado, Obsoleto, Eliminado, Corregido, Seguridad* por versión y fecha, más una sección `Sin publicar`.
- Escribe para **quien actualiza**: qué cambia en su uso, qué debe migrar y desde qué versión.
- Automatizable con Conventional Commits (`release-please`, `semantic-release`) o `changesets`.

## 7. Documentos operativos

- **Runbooks:** síntoma → cómo diagnosticar → cómo mitigar → a quién escalar; enlazados desde las alertas.
- **Despliegue y retroceso**, **recuperación de desastres** (copias, restauración, RPO/RTO), **gestión de secretos**, **incorporación de personas** (accesos, entorno, primeros tickets).
- **Postmortems** sin culpables (línea de tiempo, causa raíz, acciones).

## 8. Diagramas

- **Diagramas como código** en el repositorio: **Mermaid** (renderiza en GitHub y la mayoría de visores), PlantUML o D2. Versionados junto al código.
- Niveles del **modelo C4**: contexto → contenedores → componentes; un diagrama por pregunta, con leyenda y sin cajas decorativas.
- Diagramas de secuencia para flujos entre servicios; ER para datos.

## 9. Documentación para agentes de IA (AGENTS.md)

Un `AGENTS.md` (convención multi-herramienta) en la raíz (y en subcarpetas con reglas propias) ahorra errores a personas y agentes. Plantilla en `../assets/templates/AGENTS.template.md`. Debe contener:
- **Comandos exactos** de instalación, desarrollo, pruebas, lint, tipos y build; cómo ejecutar **una** prueba.
- **Estructura** del repositorio y qué hay en cada carpeta.
- **Convenciones** de código (nombres, errores, tests), de commits y de PR.
- **Qué no tocar** (generados, vendorizados, migraciones aplicadas) y **trampas conocidas** (versiones de Node, puertos, variables).
- **Seguridad:** dónde van los secretos, qué datos no se versionan.
- Corto, concreto y verificable; sin duplicar el README, enlazando a él.

## 10. Estilo

- **Lenguaje claro y directo:** frases cortas, voz activa, términos coherentes (un concepto, un nombre), definiciones al primer uso.
- Ejemplos **ejecutables** y probados; bloques de código con el lenguaje indicado y salida esperada.
- Estructura escaneable: títulos descriptivos, listas y tablas para comparar; un párrafo, una idea.
- Sin metáforas, relleno ni adjetivos de marketing.
- Idioma del proyecto (el existente); si el equipo es multilingüe, README en el idioma principal y enlaces a traducciones.

## 11. Mantener la documentación viva

- **Cambio de comportamiento ⇒ cambio de documentación** en el mismo PR (puede ser un criterio de la revisión y de la plantilla del PR).
- **Probar los ejemplos** (doctests, pruebas que extraen bloques de código, `typecheck` de snippets).
- **Enlaces:** comprobador en CI (`lychee`, `markdown-link-check`).
- **Generar** lo que se pueda (referencia de API, variables de entorno, CLI) desde el código para que no se desincronice.
- Fecha o versión visible en documentos que caducan; elimina lo obsoleto.
