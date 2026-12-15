# Novedades de TraceAgent v0.1.9

## Terminal más ligera para el agente

- **Salidas que se repiten se plegan**: una línea impresa muchas veces queda como `línea (4x)`, un contador como `Limpiando (1..40)/40`, una barra de progreso redibujada deja solo su último estado, y las líneas que solo cambian en sus números quedan como una con el rango (`temp 84–85`).
- **Listas de rutas más cortas**: en salidas como `git status`, la primera y la última ruta salen completas y las del medio acortan los directorios que comparten.
- **Resumen de salidas enormes que sí funciona**: el modelo recibe un resumen cuyo tamaño crece con la salida, todas las líneas de error tal cual con su número de línea, la ruta del archivo completo y las últimas líneas.

## Comandos largos, con control

- **Pasan solos a segundo plano** a los 2 minutos, y el agente sabe cuándo se detendrán.
- **Tiempo límite propio**: el agente fija su `timeoutMs`; si no lo hace, rige una seguridad de 10 minutos.
- **Servidores y procesos que deben seguir vivos**: se lanzan como servicio, sin tiempo límite ni recordatorios, hasta que se detengan o termine la sesión.
- **Aviso si un proceso hijo sigue vivo** después de que el comando terminó y su salida ya no se captura.
- Al terminar el turno, si no queda nada más que hacer mientras corre un trabajo, el agente cierra el turno y se le despierta cuando acaba, en lugar de quedarse bloqueado esperando.

## Chat

- El encabezado del turno (glifo de TraceAgent y fecha) aparece solo cuando el turno termina, y al abrirlo se despliegan los pasos hacia abajo.
- Desaparece la fila «Prompt del sistema» de arriba del mensaje; sigue en el registro y en la vista Trayectoria.
- Un solo Deshacer, en la barra de archivos editados, que también funciona en turnos que se ejecutaron en el sitio.
- El plan terminado se retira, y ya no aparece un falso «Pensó durante un rato».

## Agentes externos

- Nueva tarjeta en Ajustes para delegar en Claude Code, Codex, OpenCode, Cursor, Goose y Antigravity, con el modo de acceso y el modelo de cada uno.

## Otros

- `run_tests` lee correctamente los mensajes de error de TAP.
- Los errores de PowerShell ya no citan el preámbulo interno y la herramienta `pwsh` le indica al agente que no anide `powershell -Command`.
- El tooltip del botón de parar ya no queda tapado.
- Nueva skill `web-to-desktop-ta` para convertir una web en app de escritorio.

## Actualizaciones

- En Ajustes → Actualizaciones ahora se ve la versión en la que estás (por ejemplo `Versión v0.1.9`), y la versión que se ofrece cuando hay una actualización.
- npm, el instalador de escritorio y estas novedades usan el mismo número de versión.
