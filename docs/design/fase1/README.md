# Evidencia de la Fase 1

Medido en la app en ejecución (`http://127.0.0.1:3080/`, Node 24.21, sesión real "Actualizar notas.txt y crear otro.txt", tema oscuro) antes y después de reconstruir `build:lib:client` y `build:web`. El tema claro y el alto contraste no se pueden cambiar sin tocar los ajustes del usuario: sus ratios salen del script ([contraste-final.md](contraste-final.md)).

| Ítem | Antes | Después |
| --- | --- | --- |
| 1. `--ta-link` en oscuro + alto contraste | Token `oklch(36% .17 272)` en la app (1.67:1 sobre canvas) | `oklch(0.88 0.1 275)` (12.92:1) |
| 2. `--ta-line-control` | No existía; `--ta-line-4` 1.50 (claro) y 1.81 (oscuro) | `oklch(100% 0 0/.36)` en la app, 3.30 (oscuro); claro 3.41 |
| 3. Anillo de foco | `--ta-focus-ring` = señal al 60 % de opacidad y `outline: 2px` fijo | `--ta-focus-ring` = `oklch(82% .12 200)` en la app (11.65:1) |
| 5. Rail del Overview plegado | 224 px (abierto 224 px) | 143 px (abierto 224 px); un primer intento con `width: auto` dio 237 px |
| 6. Barra de acciones del mensaje a 390 px | Sin solapamiento (`overlap = 0`, `scrollWidth = clientWidth`, `flex-wrap: wrap`) | Sin cambio: no se reprodujo el fallo |
| 7. Drawer móvil cerrado | 0 de 31 botones bajo `inert`; botones con `left` negativo en el orden de tabulación | `inert` presente; 31 botones bajo `inert` |
| 8. Glifo en turnos cerrados | Un `TraceGlyph` en cada fila "Worked" (por código; no se midió antes) | 0 glifos en las 6 filas de turno; quedan 1 (marca) |

Capturas: `antes-escritorio-sesion.jpg`, `despues-escritorio-sesion.jpg`, `antes-movil-390.jpg`, `despues-movil-390.jpg`. La captura móvil "después" sale recortada por la herramienta de captura (el documento mide 390 px: `scrollWidth = 390`).
