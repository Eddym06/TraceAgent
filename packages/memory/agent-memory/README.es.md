---
description: "Un cuaderno persistente y editable por el modelo, delimitado por workspace: memory_remember, memory_list y memory_forget, más la inyección de contexto en el primer turno, para usuarios y mantenedores que eligen, configuran o depuran el paquete."
kind: "package-reference"
---

# @eddym06/traceagent-agent-memory

[English](README.md) | Español

## Resumen

La memoria del agente permite que el modelo guarde pequeñas notas propias entre sesiones, delimitadas al workspace en el que se ejecuta. Pídele que recuerde una preferencia, una decisión y por qué se tomó, o un dato del proyecto que no sea obvio a partir del código — el modelo guarda la nota con `memory_remember`, y cada futura sesión abierta en el mismo workspace vuelve a verla automáticamente al inicio de la conversación, sin necesidad de preguntar. `memory_list` y `memory_forget` permiten que el modelo (o tú, pidiéndoselo) revise y limpie lo que ha guardado. Las entradas persisten como registros KV durables sobre el [storage domain form](../../../docs/subsystems/storage.md), independientes del log de eventos de cualquier sesión concreta, así que sobreviven a reinicios y a la sesión que las escribió.

## Índice

- [Usar este paquete](#usar-este-paquete)
- [Entender la implementación](#entender-la-implementación)
- [Limitaciones conocidas y trabajo pendiente](#limitaciones-conocidas-y-trabajo-pendiente)

-----

<a id="usar-este-paquete"></a>
## Usar este paquete

Monta el plugin `agent-memory` (ya activado por defecto en los cuatro modos incluidos — Ask, Plan, Agent, Creator) y simplemente pídele al modelo que recuerde algo: "recuerda que prefiero respuestas breves" o "anota que elegimos Postgres aquí por las herramientas de operaciones que ya teníamos". El propio modelo llama a `memory_remember`; no hay nada más que configurar.

### Qué se agrupa junto

Las entradas se delimitan por el directorio de trabajo crudo de la sesión que las creó (`header.cwd`); dos sesiones abiertas contra el mismo directorio comparten las mismas notas, y una sesión sin `cwd` registrado cae en un único ámbito compartido propio. Esto usa deliberadamente la misma noción de igualdad de cadenas para "mismo workspace" que ya emplea [`ta-session-reference`](../../context/session-reference/README.md) — no hay un paso adicional de canonicalización de rutas.

Cada ámbito guarda como máximo 40 entradas de hasta 2000 caracteres cada una. `memory_remember` sin `id` rechaza una entrada nueva por encima de ese límite con el código estable `capacity_exceeded` (pidiéndole al modelo que primero use `memory_forget`); pasar el `id` de una entrada existente siempre la sobrescribe en el sitio, sin importar el límite.

### Qué ve el modelo

Una sola vez por sesión — en el primer turno del modelo, no en cada paso — se inyecta como un mensaje cada entrada del ámbito correspondiente (si hay alguna), enmarcada explícitamente como notas propias del agente y no como nuevas instrucciones tuyas, y advertida como potencialmente desactualizada para cualquier cosa sensible al tiempo. Un workspace sin nada guardado todavía no inyecta nada.

<a id="entender-la-implementación"></a>
## Entender la implementación

- [`src/spec.ts`](src/spec.ts) — la especificación del storage domain `agent_memory`: una tabla `entries` indexada por un id generado opaco, cada registro con su cadena de ámbito, texto y timestamps.
- [`src/store.ts`](src/store.ts) — `AgentMemoryStore` (`ctx.agentMemory`), un pequeño servicio de Cordis sobre el data form de dominio: `list`/`remember`/`forget`, cada uno delimitado explícitamente por quien llama en vez de asumir un único workspace activo por proceso. Se publica desde `./store` (un punto de entrada separado del export principal del paquete) y se monta exactamente una vez, en la composición del host de nivel superior — nunca desde dentro de un preset de agente por sesión, o una segunda sesión que monte el mismo preset chocaría con `already-open` al intentar abrir el dominio por segunda vez.
- [`src/tools.ts`](src/tools.ts) — `memory_remember`, `memory_list`, `memory_forget`, registradas por cada agente raíz en vivo (nunca para subagentes) una vez que el plugin carga. Esquemas de argumentos y errores: [catálogo de herramientas](../../../docs/tool-catalog.md#eddym06traceagent-agent-memory).
- [`src/index.ts`](src/index.ts) — el export principal del paquete: registra las tres herramientas para cada futuro agente raíz y antepone un listener de `agent/pre-step` que inyecta las entradas guardadas una sola vez, en el turno 1 paso 1. Se carga por cada preset de agente (seguro de cargar desde varios presets o varias sesiones a la vez, a diferencia del store de arriba); lee el `ctx.agentMemory` ya montado en vez de montarlo.

Superficie completa de Cordis: [Cross-session agent notebook](../../../docs/subsystems/schedule.md#cross-session-agent-notebook) (documentada junto al subsistema relacionado pero independiente de recordatorios de Schedule, ya que ambos viven bajo el mismo paraguas de "revisar algo más tarde" en los modos incluidos).

<a id="limitaciones-conocidas-y-trabajo-pendiente"></a>
## Limitaciones conocidas y trabajo pendiente

- El ámbito se determina por igualdad exacta de cadenas sobre el `cwd` registrado, no por una ruta real canonicalizada — un symlink al mismo directorio, o el mismo directorio alcanzado por dos puntos de montaje distintos, se tratan como dos workspaces separados.
- No hay desalojo por tamaño dentro del límite de 40 entradas: una vez lleno, `memory_remember` rechaza una entrada nueva hasta que se olvide algo explícitamente, en vez de descartar silenciosamente la más antigua.
- Interfaz de configuración: `@eddym06/traceagent-client-ui-settings-memory` agrega una sección "Memory" a la Configuración web (justo debajo de Plugins), respaldada por `@eddym06/traceagent-host-agent-memory-manager`, así que ver, agregar, editar y borrar las notas de un workspace ya no requiere pedírselo al modelo. Su bundle de cliente actualmente se produce a mano (un pequeño script de esbuild que reproduce el wrapper `window.__ModuleLoader__`, no el `tsdown.config.ts` versionado) porque en este checkout `pnpm run build:lib:client` choca con un bug preexistente y no relacionado en la búsqueda `workspaceManifest()` de tsdown (también falla en paquetes no tocados como `@eddym06/traceagent-api-gateway`) — vuelve a correr el build canónico una vez que ese problema upstream esté resuelto.

### Nota para desarrollo

El almacén y las herramientas del agente son puntos de entrada separados: el host monta un único almacén y cada composición de agente raíz monta las herramientas que lo consultan.

## El perfil del usuario

Además de los dos cuadernos, el paquete guarda un perfil de la persona junto a la memoria global. Se incluye como la sección `user-profile` del prompt de sistema una vez por sesión. Después de cada turno con texto escrito, una petición pequeña (`purpose: 'user-profile'`, registrada como `memory/profile-llm-request`) actualiza los aspectos que cambiaron; el campo de configuración `learnProfile` (por defecto `true`) apaga esa petición. La herramienta `profile_update` anota una corrección explícita. La persona lee, edita, borra o desactiva el perfil en Ajustes, en «Tu perfil». Nunca se registran salud, religión, política, orientación sexual, origen étnico, finanzas ni secretos.

## Cuándo guarda el modelo

Hay dos cuadernos. El del workspace (por defecto) guarda decisiones del proyecto, restricciones, datos no obvios y propuestas o trabajo en curso, para que otras sesiones de ese workspace arranquen con el contexto. El global (`scope: "global"`) lo comparten todos los workspaces y guarda preferencias duraderas del usuario y datos de su entorno. Ambos se inyectan en el turno 1 paso 1, en bloques separados, y el modelo localiza una entrada por id en cualquiera de los dos.

La persona de cada modo incluido lleva una sección `Memory` (`memoryBlock` en `packages/preset/agent-presets/src/persona.ts`). Indica al modelo que juzgue por sí mismo qué necesitaría una sesión posterior, porque el trabajo es sobre todo autónomo, y nombra los disparadores: frases tipo "recuerda" o repeticiones del usuario, correcciones y enfoques confirmados, datos del proyecto o del entorno que el repositorio no muestra, propuestas del usuario y callejones sin salida descartados por el propio modelo. Un `memory_remember` correcto devuelve un segundo bloque de texto que pide al modelo decir en una línea qué guardó, en qué cuaderno, y que el usuario puede pedirle olvidarlo.

Un agente raíz que no ha guardado nada recibe un único aviso `[MEMORY REMINDER]` en el paso 1 del turno `reminderAfterTurns` (campo de configuración, 3 por defecto, `0` lo desactiva). Guardar una nota, o recibir el aviso, lo termina para ese agente. El aviso es un mensaje de plugin en el log de sesión y añade unas decenas de tokens una vez por sesión.
