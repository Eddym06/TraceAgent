# Evidencia de la Fase 2

Rama `ta/fase2-visible`, creada desde `ta/fase1-fundamentos`. Medido en la app en ejecución (`http://127.0.0.1:3080/`, reconstruida con `build:lib:client` y `build:web`) con la sesión real "Actualizar notas.txt y crear otro.txt".

| Elemento | Estado | Evidencia |
| --- | --- | --- |
| Etiqueta de verificación | Hecho | Última fila de turno de esa sesión: `Worked 1m 39s · read 1 file · created 1 file · 1 question · 2 tool calls · unverified`. Las otras 5 filas no editaron archivos y no cambian. |
| Coste USD estimado | Hecho, inactivo por defecto | Sin tabla `modelPricing` no se muestra nada. No hay fila en Ajustes para editarla. No se comprobó en la app con una tabla cargada (solo pruebas unitarias). |
| Atajos y paleta | Hecho | `?` abre la paleta con la sección Acciones (`+ New session in this workspace`, `Alt+N`); `Esc` la cierra. `Alt+N` no se pulsó para no crear una sesión en blanco en el espacio del usuario. |
| Deep link de sesión | Hecho (solo sesión) | Abrir la sesión escribe `#/s/session-3722a8be-…` sin añadir historial. Carga nueva (`navigationType = navigate`) de `/?fresh=1#/s/session-3722a8be-…` abre esa sesión en 1.0 s y conserva `?fresh=1`. |
| Digest | Hecho (entre sesiones) | Solo pruebas unitarias; no se forzó en la app un ausente de más de 5 minutos. |
| Línea L0 con ancla estable | Hecho (probado en jsdom, no en vivo) | El control del turno conserva su lugar bajo el mensaje del usuario durante todo el turno y al cerrarlo; una franja viva al final del flujo (`[data-live-activity]`) muestra la acción en curso. La prueba de `ChatView` confirma que al cerrar el turno no cambia ninguna fila, que el pill es el mismo elemento y que la franja desaparece. En la app reconstruida, la sesión real carga con 6 pills y sin franja (todos los turnos están cerrados). No hay clave de modelo, así que no se vio un turno en streaming. |

## Pruebas y compuertas

- `vitest` de `ui-chat` y `ui-conversation`: 81 archivos, 994 pruebas, todas en verde.
- `tsc -b tsconfig.client.json` (incluye los archivos de prueba): verde.
- `verify-client-ui-i18n`, `verify-translation-pairing`, `verify:workspace`: verdes.
- `pnpm run lint` y `pnpm run verify-md-wrap` siguen fallando por archivos que esta fase no toca (paquetes `session/*`, `undo-dialog.tsx`, `scripts/dev-web.ts` y cuatro README de `session-checkpoint-policy` y `workspace-change-journal`); en `ui-chat` y `ui-conversation` el lint de los archivos nuevos queda limpio.
