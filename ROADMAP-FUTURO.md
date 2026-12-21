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
