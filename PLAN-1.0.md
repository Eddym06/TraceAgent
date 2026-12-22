# Plan de la versión estable

Trabajo en `ta-wt-v1`, rama `release/v1`, desde `origin/main` (`4b94343`, 0.1.10). El dueño dio autorización completa el 2026-12-22.

## Bucle de trabajo

Para cada punto, en orden: entender en el código → escribir la fila del cruce (qué vive la persona, qué pasa si falla) → construir → tests → probar en la app real o con el agente real → commit y push → anotar aquí. Al volver tras un resumen de contexto: leer este archivo, `git log`, y seguir por el primer punto sin marcar.

Reglas: nada se da por hecho sin verlo correr; no borrar trabajo ajeno ni tags `rescue/*`, `safe-before-*`, ramas `recovery/*`, `rebrand/*`; el gasto de créditos del agente real se limita a pruebas con un propósito.

## Puntos

- [x] Guardar el trabajo sin confirmar de `refactor/remove-dsw-layer` (`ed17849`)
- [ ] Instalar y compilar `release/v1`
- [ ] Probar el agente real y registrar cómo habla hoy (línea base)
- [ ] Voz del agente: hablar claro, sin suponer que la persona es técnica
- [ ] Perfil del usuario: se crea desde el primer mensaje, mejora solo, se inyecta al iniciar cada conversación, visible y editable en Ajustes
- [ ] Distinguir texto pegado (de otra IA o programa) de lo que escribe la persona
- [ ] Empezar bien: paso guiado de clave, errores claros, titular "¿Qué vas a hacer realidad?", Ajustes opacos, "3 meses", aviso de acceso completo
- [ ] PRs 49–52: arreglar y fusionar, o cerrar con motivo
- [ ] Vista de propuestas V1 (antes/después), tras probar dos copias a la vez
- [ ] Estabilizar: typecheck, lint, tests, snapshots, prueba en app real
- [ ] Versión, `UPDATE*.md`, release

## Decisiones

- El perfil vive en `~/.ta`, la persona lo ve, edita, borra o apaga. No infiere salud, religión, política, orientación sexual ni datos parecidos: es un producto para público general.
- Número de versión: por decidir al final. Los releases van por `v0.1.10`; el dueño pidió "1.0.10".

## Registro

- Visto en `main`, sin arreglar: `session-controller event feed subscriber failed: conversation Definition "assistant-step" withdrew materialized target "chat"` durante un turno con reintento.
- La clave del `.env` del repo ya no es válida; las pruebas usan el almacén de credenciales de la app vía `cordis.patch.yml` en un home temporal.
