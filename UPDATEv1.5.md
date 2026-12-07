# Novedades de TraceAgent v1.5

Actualización publicada desde **Actualizador de TraceAgent** en Vercel.

## Mejoras incluidas

- **Botón `Restart to Update` en New Session**: ahora aparece también en la esquina superior derecha de la pantalla de inicio cuando hay una actualización pendiente, sin necesidad de abrir una conversación.
- **Detección en instalador `.exe` sin `.git`**: el cliente empaquetado detecta nuevas versiones desde `/api/version.json` comparando con `lastSeenUpdateFile`.
- **Isla de Novedades sólida**: al reiniciar tras actualizar, muestra las notas de la versión centradas sobre fondo sólido.
