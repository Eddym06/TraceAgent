# Novedades de TraceAgent v1.4

Actualización publicada desde **Actualizador de TraceAgent** en Vercel.

## Mejoras incluidas

- **Detección en instalador `.exe` sin `.git`**: el cliente empaquetado ahora detecta nuevas versiones desde `/api/version.json` comparando con `lastSeenUpdateFile`.
- **Botón azul `Restart to Update`**: aparece junto a **Resumen / Overview** al detectar `UPDATEv1.4.md` y abre la Isla de Novedades centrada sobre fondo sólido.
- **Chequeo ligero cada 30 minutos**: comprueba actualizaciones en segundo plano sin interrumpir tu sesión.
