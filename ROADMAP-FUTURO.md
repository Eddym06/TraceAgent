# Roadmap Futuro de TraceAgent (`0.1.10+`)

Documento de referencia con las funcionalidades grandes (P1/P2/P3) propuestas tras el cierre de la ronda `0.1.10` (`#32`, `#36`–`#43`, carga diferida en `ctx.tools` y los 4 fixes P0 de UI/UX). Ningún punto de este documento modifica `UPDATE*.md` ni altera el flujo actual hasta implementarse en su propio PR.

---

## 1. Estabilidad de CI y snapshots

- **Por qué los snapshots siguen en rojo:** GitHub Actions **verifica** los snapshots (`node 24 / snapshots and artifacts`), pero nunca los regenera ni hace commit a `main`.
- **Pendiente en macOS/Linux:** ejecutar un PR limpio de refresco para:
  - `snapshots/session/*/tool-schemas.expected.json` (por la activación de `defer` en #40 y `6355c90`).
  - `snapshots/web/*/session.v3.jsonl` y sus tests `apps/web/tests/*.e2e.ts` (deriva preexistente desde #20).

---

## 2. Motor de análisis de audio para el agente (`ctx.audio`)

Objetivo: que el agente pueda **escuchar, transcribir y reconocer qué ocurre en el audio**, tanto en **archivos locales** (`.wav`, `.mp3`, `.m4a`, `.ogg`, `.flac`, `.webm`) como en **aplicaciones que prueba en el navegador** (juegos en Canvas/WebAudio, reproductores, alarmas, voz, síntesis).

### Arquitectura alineada con TraceAgent (capability seam)

Siguiendo `docs/architecture.md`, no se añade lógica al `agent-loop`; se construye como un seam completo y diferible vía `enable_tools`:

1. **Service Definition — `@eddym06/traceagent-audio` (`packages/audio/audio`)**
   - `inspect(source, spec)`: metadatos y métricas acústicas acotadas (duración, `sampleRate`, canales, codec, RMS, pico en dBFS, silencio inicial/final, tramos de clipping, porcentaje de silencio, energía por bandas de frecuencia).
   - `transcribe(source, spec)`: transcripción de voz a texto con marcas de tiempo (segmentos `{ startMs, endMs, text, confidence? }`) y detección de idioma.
   - `detectEvents(source, spec)`: clasificación de eventos/patrones (habla, silencio, tono puro/frecuencia dominante, ruido, saturación, inicio/fin de sonido).
   - `captureBrowser(sessionId, spec)`: captura una ventana acotada de audio producido por la pestaña activa del navegador del agente.

2. **Providers**
   - **`audio-local`** (sin API key): lectura de metadatos y señal (FFT/energía/RMS/silencio/clipping/picos), más transcripción local opcional (p. ej. `whisper.cpp` / ONNX o CLI instalada).
   - **`audio-remote`** (opcional): proveedor de transcripción/análisis multimodal por API cuando el usuario configure credenciales.

3. **Consumer — `@eddym06/traceagent-tool-audio` (`packages/audio/tool-audio`)**
   - Herramientas **diferidas por defecto** en `Config.defer` (cero costo fijo por turno hasta que el agente las active con `enable_tools`):
     - `audio_inspect`: inspecciona un archivo de audio y devuelve resumen estructurado + métricas de calidad.
     - `audio_transcribe`: transcribe un archivo con timestamps acotados.
     - `audio_browser_listen`: graba durante `durationMs` (con tope en `Config`) el audio emitido por la app web en `tool-browser`, lo analiza (¿sonó algo?, volumen, frecuencias, clipping, transcripción si hay voz) y guarda el clip temporal en `ctx.attachments` / `ctx.spillStore`.
   - Presentación UI: tarjeta compacta con forma de onda/duración, métricas clave y transcripción plegable.

4. **Integración con `tool-browser`**
   - Captura acotada del audio de la pestaña controlada (Web Audio / `MediaRecorder` o captura de pestaña en Chromium/Electron) sin bloquear la vista en vivo (`rrweb`).
   - Casos de uso reales:
     - Verificar que un juego creado por el agente realmente reproduce efectos de sonido y música sin distorsión.
     - Confirmar que un botón de "reproducir audio" en una web app no queda mudo.
     - Transcribir una nota de voz, video local o reunión y actuar sobre su contenido.

5. **Seguridad, privacidad y contrato**
   - `Model-visible ⟺ logged`: el resumen, las métricas y la transcripción que ve el modelo se registran en el log de sesión; los bytes crudos **nunca** entran al contexto.
   - Sin grabación continua oculta: cada escucha del navegador requiere una llamada explícita con `durationMs` acotado y configurable desde `cordis.yml`.
   - Respeto de permisos (`tools/pre-execute`) y limpieza automática de clips temporales al cerrar la sesión.
   - Sin valores fijos ocultos: límites (`maxFileBytes`, `maxDurationMs`, `maxTranscriptChars`, `silenceThresholdDb`) declarados en `Config`.

6. **Fases de implementación sugeridas**
   - **Fase A:** seam `ctx.audio` + `audio-local` (métricas de señal: duración, RMS, pico, silencio, clipping, frecuencia dominante) + `audio_inspect`.
   - **Fase B:** `audio_browser_listen` integrado con `tool-browser` (captura de pestaña con ventana acotada + verificación de que una web app emite sonido).
   - **Fase C:** transcripción con timestamps (`audio_transcribe`) con proveedor local opcional y proveedor remoto por API.
   - **Fase D:** detección de eventos/clasificación de sonido + tarjeta UI con waveform y transcripción.

### Criterios de verificación
- Tests unitarios con WAV sintéticos generados en memoria (silencio, seno 440 Hz, señal con clipping) verificando métricas exactas.
- Test de integración con `tool-browser`: abrir una página HTML local que toca un `OscillatorNode` y confirmar que `audio_browser_listen` detecta sonido activo (y detecta silencio cuando está muteada).
- Test de límites: archivos mayores que `maxFileBytes` y duraciones mayores que `maxDurationMs` fallan con error claro o se acotan vía `Config`.

---

## 3. UI/UX de producto y rendimiento (P1)

1. **`EmptyHero` con estado real del workspace** (`packages/client/ui-conversation/src/client/skeleton/EmptyHero.tsx`)
   - Mostrar antes del primer mensaje: rama Git actual, cambios sin commitear, modelo/proveedor activo y si falta API key o algún runtime (Chrome/Node/Python).
2. **Limpieza CSS/GPU en `packages/client/ui-theme`**
   - Reducir o acotar los selectores universales `body, body *` (`traceagent-tokens.css:645-657`, `gradient-shadow-text.css:32-41`).
   - Revisar el coste de `*, *::before, *::after { corner-shape }` (`corner-shape.css:21-25`) y de `glass-lens.ts` (SVG `feDisplacementMap`) en Chromium.
   - Migrar gradualmente el alias heredado con errata `--dsw-alias-brand-primary-new-colorprimary-new-color`.
3. **Estados de error explícitos en el actualizador** (`UpdateIsland.tsx`, `UpdaterRow.tsx`)
   - Mostrar estado degradado discreto y botón de reintentar cuando falle un chequeo de red manual o de polling.

---

## 4. Escala y diferenciadores (P2)

1. **Virtualización de turnos cerrados en `ChatView`** (`packages/client/ui-chat/src/client/chat/ChatView.tsx`)
   - Igual que `TrajectoryTable`, mantener acotado el DOM y el scroll fluido en sesiones de 100–200+ turnos con diffs y salidas extensas.
2. **Timeline visual unificada de sesión**
   - Conectar `workspace-checkpoint-store` + diffs + `rrweb` (browser live replay) en una sola vista por turno: *"clic en el turno N → ves código, archivos cambiados y cómo se veía la app en ese instante"*.
3. **Modo "Review / Verificador" nativo**
   - Segundo subagente ligero de solo lectura que audita el diff completo, detecta bugs o tests faltantes y propone correcciones antes de commitear.
4. **Telemetría visible de coste, caché y latencia por turno**
   - Mostrar en `OverviewRail` / inspector cuánto se ahorró con prompt caching y `enable_tools`, tokens de entrada/salida y latencia por herramienta.
5. **Búsqueda semántica / por categoría en `enable_tools`**
   - Escalar `enable_tools` cuando el usuario tenga decenas de plugins o servidores MCP sin inflar el índice de descripciones.
6. **Skills guiadas de flujo de trabajo (no herramientas)**
   - Skills curadas de fábrica (`debug-ci`, `refactor-safe`, `ui-qa`, `migrate-deps`) que indiquen en qué orden activar y encadenar herramientas diferidas.
7. **Arnés de métricas y evals agénticas (Fase 5 de `PLAN.md`)**
   - Suite pequeña de tareas reproducibles para medir por versión: tasa de éxito, tokens por turno, latencia y tasa de rollback.

---

## 5. Guía de ejecución para agente en la nube (Claude Code Duet)

Esta sección resume todo lo necesario para ejecutar el roadmap desde un entorno Linux en la nube **sin depender de contexto previo ni romper CI**.

### Reglas y seguridad
- Leer `AGENTS.md`, `docs/architecture.md` y `docs/defensive-patterns.md` antes de editar `packages/`.
- Trabajar en un **PR / rama independiente por bloque** (nunca un PR gigante mezclando audio, UI y snapshots).
- **No tocar** `UPDATE*.md` ni ramas/tags protegidos (`rescue/*`, `safe-before-*`, `recovery/*`, `rebrand/*`).
- No usar comandos destructivos (`git reset --hard`, `git checkout -- .`, `git restore .`, `git clean -fd`).
- **Idioma:** código/JSDoc/PR en inglés; copias de UI en `en` y `es` (`verify-client-ui-i18n`); **nunca** crear ni editar chino (`*.zh.md`, `*.i18n.yaml`).

### Generadores obligatorios según lo que cambies
- Cambios en `ToolRuntime`, servicios o `Config` → `pnpm exec tsx scripts/gen-cordis-catalog.ts` y `pnpm exec tsx scripts/gen-config-catalog.ts`.
- Cambios en `SessionEventMap` → `pnpm exec tsx scripts/gen-persistence-catalog.ts`.
- Cambios en eventos emitidos/escuchados → `pnpm exec tsx scripts/gen-doc-graphs.ts`.
- Cambios en `packages/client/ui-theme/src/styles/traceagent-tokens.css` → `node docs/design/scripts/gen-tokens-doc.mjs` y `node docs/design/scripts/export-dtcg.mjs`.
- Cambios en paquetes/dependencias → `pnpm install && pnpm run typecheck && pnpm run verify:workspace`.

### Ventaja del entorno Linux en la nube (Paso 0)
Los **76 snapshots de sesión** y la suite e2e web (`node 24 / snapshots and artifacts`) **sí corren en Linux**. Ejecutar **Paso 0 primero** deja CI en verde real antes de abrir los PRs de features:
1. Refrescar `snapshots/session/*/tool-schemas.expected.json` tras `#40` y `6355c90` (`defer` de las 14 herramientas de `#29` y las 11 avanzadas de `tool-browser`).
2. Refrescar los goldens de e2e web (`snapshots/web/*/session.v3.jsonl` y `apps/web/tests/*.e2e.ts`) desfasados desde `#20`, revisando que cada diff sea un cambio intencional y no un bug oculto.

### Orden de ejecución y carriles paralelos

| Paso | Bloque | Depende de | PR sugerido |
| --- | --- | --- | --- |
| **0** | Refresh de snapshots de sesión (`#40`, `6355c90`) y e2e web (`#20`) | Ninguno | `test(snapshots): refresh session schemas and web e2e goldens` |
| **1A** | `ctx.audio` Fase A (`packages/audio/audio`, `audio-local`, `audio_inspect`) | Paso 0 | `feat(audio): add ctx.audio seam and local signal analyzer` |
| **1B** | `EmptyHero` con estado real del workspace + estados de error en updater | Paso 0 | `feat(ui): show workspace readiness in EmptyHero and updater errors` |
| **1C** | Limpieza CSS/GPU P1 (`body, body *`, `corner-shape`, `glass-lens.ts`) | Paso 0 | `perf(ui-theme): scope universal selectors and trim glass-lens overhead` |
| **1D** | Virtualización de turnos cerrados en `ChatView` | Paso 0 | `perf(ui-chat): virtualize closed turns in long sessions` |
| **2A** | `ctx.audio` Fase B (`audio_browser_listen` integrado con `tool-browser`) | 1A | `feat(audio,browser): capture bounded browser tab audio` |
| **2B** | `ctx.audio` Fase C (`audio_transcribe` local opcional + remoto) | 1A | `feat(audio): add timestamped transcription providers` |
| **3** | Timeline unificada (`workspace-checkpoint-store` + diffs + `rrweb`) | 1D | `feat(ui): unify checkpoints, diffs, and browser replay per turn` |
| **4** | Modo Review/Verificador, búsqueda en `enable_tools`, skills de flujo y evals Fase 5 | Paso 0 | Un PR por ítem |

### Qué NO hacer (decisiones ya tomadas)
- **No mover herramientas ejecutables a skills:** las skills son solo guías de flujo de trabajo; las herramientas con contrato tipado y permisos viven en `ctx.tools`.
- **No modificar `agent-loop` para audio:** usar el seam `ctx.audio` y registrar `tool-audio` como diferido en `Config.defer`.
- **No añadir dependencias nativas pesadas al core:** `audio-local` base (métricas WAV/PCM, RMS, silencio, clipping, pico, frecuencia dominante) debe funcionar sin API key ni binarios externos; Whisper/remoto son opcionales.
- **No habilitar grabación continua oculta en el navegador:** toda captura usa `durationMs` acotado y explícito, limpia temporales y respeta `tools/pre-execute`.
- **No subir código con menos de 100% de cobertura por archivo:** CI exige 100% Stmts/Branch/Funcs/Lines en `packages/*/*/src` (evitar ramas muertas o documentar con `/* v8 ignore next -- razón */`).

### Checklist de PR antes de pedir merge
- [ ] Tests focalizados en verde + `--coverage` **100%** en cada archivo nuevo o modificado.
- [ ] Catálogos/grafos/token docs regenerados si aplica.
- [ ] `pnpm run typecheck:contracts-ready && pnpm run verify:workspace` en verde.
- [ ] `oxlint` limpio en los archivos tocados (`0` errores).
- [ ] Agent Note en `.agents/notes/implemented/` si es un cambio no trivial (sin secciones faltantes: `Problem`, `Decision`, `Alternatives considered`, `Consequences`).
- [ ] Si cambia UI visible en web/Electron, adjuntar captura o GIF real.

---

## 6. Propuestas experimentales / I+D (NO implementar todavía)

> **Estado:** *Propuestas exploratorias fuera del alcance actual.* Un agente ejecutor (incluido Claude Code Duet) **no debe implementar** ningún punto de esta sección hasta recibir aprobación explícita por ítem. Se documentan como horizonte futuro dividido entre lo que experimenta el usuario y lo que gestiona el agente por dentro.

### A. Lo que ve el usuario e interactúa (UX / Producto experimental)

1. **Modo "Co-piloto de pantalla" en Browser Live View:** señalar o dibujar sobre cualquier elemento de la app viva (clic + nota corta o clip de 5 s) para entregar al agente selector DOM, captura, consola/red y audio de ese instante en un solo paquete.
2. **Mapa vivo de ejecución:** panel lateral compacto que muestra la fase actual (*Explorando → Editando → Probando → Escuchando audio → Listo*) con tiempos reales y controles para pausar, corregir rumbo o revertir solo ese paso sin cancelar toda la sesión.
3. **Comparador "Antes / Después" con evidencia:** card unificado al terminar una tarea con captura/clip antes-después, diff resumido, veredicto rápido (`Tests`, `Consola`, `Audio`, `Contraste`) y acciones **Aceptar / Ajustar / Deshacer**.
4. **Rebobinar visual (*Scrubber* de sesión):** barra de tiempo que sincroniza el código exacto, los archivos tocados y la vista `rrweb` del browser por turno, con acción *"Volver aquí"*.
5. **Reglas del proyecto en lenguaje humano:** panel de Ajustes donde el usuario escribe reglas simples (sin `any`, i18n `en`/`es`, confirmaciones, tope de costo por tarea) que el harness traduce a guardas activas con avisos claros cuando se disparan.
6. **Aprobaciones inteligentes agrupadas:** agrupar acciones similares de un mismo lote en una sola solicitud con impacto claro (**Una vez / Esta sesión / Siempre en este repo**) para evitar fatiga de popups.
7. **Reanudación con "Resumen en 10 segundos":** al reabrir una sesión antigua, mostrar qué se logró, qué quedó pendiente, qué cambió fuera del harness y botón **Continuar**.
8. **Botón "Explicar mi cambio":** sobre cualquier diff, mostrar el motivo de la edición, la alternativa descartada y el test que la respalda.

### B. Lo que maneja el agente internamente (Motor invisible experimental)

1. **Enrutamiento adaptativo de modelo y herramientas:** usar modelos rápidos/baratos para exploración y clasificación, escalar al modelo fuerte para diseño/depuración compleja/auditoría y cargar solo las herramientas relevantes vía `enable_tools`.
2. **Compresión sin pérdida de memoria de trabajo:** al compactar sesiones largas, preservar decisiones, errores resueltos, rutas y restricciones en una ficha estructurada compacta y mover el ruido a `ctx.spillStore`.
3. **Reintento inteligente con diagnóstico:** cortar bucles cuando un comando o edición falla dos veces por la misma causa, analizar evidencia real (`source maps`, puertos, procesos, diff) y cambiar de estrategia.
4. **Validación silenciosa en segundo plano:** ejecutar automáticamente solo los tests/typechecks impactados tras cada edición multiarchivo y hacer rollback (`ctx.executionSafety`) o autocorregir antes de mostrar el resultado.
5. **Memoria anti-errores por repositorio:** recordar localmente peculiaridades del entorno (ej. `bash` vs `pwsh` en Windows) y generadores obligatorios (`gen-cordis-catalog`, `gen-persistence-catalog`, `gen-tokens-doc`) para ejecutarlos proactivamente antes de CI.
6. **Sentidos automáticos de depuración (`ctx.audio` + `ctx.video` + DOM):** validar silenciosamente al probar una app que no haya errores de consola, 404, animaciones congeladas, cortes de layout ni audio mudo/saturado.
7. **Control automático de deriva (*Drift Guard*):** detectar vía file watcher cuando el usuario edita archivos o cambia de rama mientras el agente trabaja, y re-sincronizar el plan interno antes de sobrescribir nada.
8. **Ejecución paralela especulativa en sandbox:** ante bugs difíciles, probar 2 hipótesis en sandboxes/checkpoints aislados en paralelo, descartar la que falla y presentar solo la solución ganadora verificada.
