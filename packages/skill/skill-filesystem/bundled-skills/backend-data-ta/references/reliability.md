# Fiabilidad y operación de servicios

> **Skill:** [`../SKILL.md`](../SKILL.md) · Cómo hacer que un servicio falle bien, se recupere y se pueda operar. Aplica a la medida del proyecto: un servicio interno pequeño necesita timeouts, logs y copias de seguridad; no necesita malla de servicios.

---

## 1. Tiempos máximos, reintentos y límites

- **Timeout en todo lo que cruza una frontera:** llamadas HTTP, consultas, colas, bloqueos. Valor por defecto ilimitado = fallo en cascada. Define un **presupuesto de tiempo** de extremo a extremo y reparte el plazo (`AbortSignal.timeout(…)`, `httpx.Timeout`, `context.WithTimeout`, `statement_timeout`).
- **Reintentos solo en operaciones idempotentes** y en errores transitorios (red, `429`, `503`), con **backoff exponencial + jitter** y un máximo (p. ej. 3 intentos); respeta `Retry-After`; no reintentes errores de validación ni de autorización.
- **Idempotencia** para que un reintento no duplique el efecto (`api-design.md` §6).
- **Circuit breaker** hacia dependencias inestables (abre tras N fallos, prueba de media apertura) y **degradación elegante** (caché, respuesta parcial, función desactivada) en lugar de error total.
- **Bulkheads:** pools o colas separadas para cargas distintas (un informe pesado no debe agotar las conexiones del login).
- **Límites** de tamaño de cuerpo, de concurrencia por usuario, de profundidad de colas y de memoria.
- **Backpressure:** rechaza o retrasa trabajo cuando estás saturado (`429`/`503`) en lugar de acumular hasta caer.

## 2. Colas y trabajos en segundo plano

- Úsalos para: correo, informes, procesamiento de archivos, llamadas a terceros lentas, tareas programadas.
- **Entrega al menos una vez** (la norma) → **consumidores idempotentes** (clave de deduplicación, `INSERT … ON CONFLICT DO NOTHING`).
- **Cola de mensajes muertos (DLQ)** y alertas para trabajos que fallan repetidamente; reintentos con *backoff*.
- **Patrón *outbox*** para publicar eventos desde una transacción de base de datos sin pérdidas ni duplicados.
- Herramientas: **BullMQ** (Node + Redis), **Celery/Dramatiq/ARQ/RQ** (Python), **Sidekiq** (Ruby), **SQS/Pub/Sub/RabbitMQ/NATS**; colas en Postgres (`SKIP LOCKED`, `pg-boss`, `graphile-worker`) para empezar sin otro componente. **Flujos duraderos** (Temporal, Inngest, Trigger.dev, AWS Step Functions) cuando el proceso tenga pasos largos, esperas y compensaciones.
- **Tareas programadas (cron):** idempotentes, con bloqueo para que una sola instancia las ejecute (`pg_advisory_lock`, bloqueo en Redis, planificador gestionado), con registro de la última ejecución y alerta si no corre.
- **Sagas** (secuencia de pasos con compensaciones) para transacciones entre servicios; evita transacciones distribuidas de dos fases.

## 3. Caché

- Mide antes de cachear. Capas: cliente/CDN (`Cache-Control`), aplicación (memoria con LRU y tamaño máximo), compartida (Redis/Valkey).
- **Invalidación explícita** o TTL corto; claves versionadas; datos por usuario nunca en caché pública.
- **Estampida:** bloqueo de reconstrucción, TTL con *jitter*, *stale-while-revalidate*.
- Vigila la **tasa de aciertos** y el tamaño; una caché que no acierta solo añade latencia.

## 4. Arranque, apagado y salud

- **Configuración validada** al arrancar; falla rápido con un mensaje claro.
- **Apagado limpio:** al recibir `SIGTERM`, deja de aceptar conexiones, termina las peticiones en curso (con tope), cierra pools y colas y sale; tiempo de gracia del orquestador mayor que el tuyo.
- **Sondas:** *liveness* (el proceso responde, sin comprobar dependencias), *readiness* (puede atender: base de datos, migraciones), *startup* para arranques lentos. `/healthz` y `/readyz` sin datos sensibles.
- **Estado fuera del proceso:** sesiones, archivos y colas no viven en memoria local si hay varias instancias.
- Procesos sin estado → escalado horizontal; `PORT` y configuración desde el entorno (12-factor).

## 5. Observabilidad

**Los tres pilares con un identificador común**
1. **Logs estructurados** (JSON) con nivel, marca de tiempo UTC, `servicio`, `entorno`, `traceId`/`requestId`, `usuarioId` (si procede, sin datos personales innecesarios). Nunca secretos ni cuerpos completos de petición. Muestreo de logs verbosos.
2. **Métricas** (Prometheus/OpenTelemetry): método RED por servicio (*Rate, Errors, Duration*), método USE por recurso (*Utilization, Saturation, Errors*), latencias en percentiles (p50/p95/p99), tamaño de colas, uso de pool.
3. **Trazas distribuidas** con **OpenTelemetry** (SDK + exportador OTLP a Grafana Tempo, Jaeger, Honeycomb, Datadog, etc.): propaga el contexto (`traceparent`) entre servicios, colas y trabajos; incluye consultas de base de datos y llamadas HTTP como *spans*.

**Prácticas:** un panel por servicio (RED + dependencias), **SLOs** (p. ej. 99.9 % de peticiones < 300 ms) con presupuesto de error, alertas por **síntomas** del usuario (tasa de errores, latencia, saturación), no por causas (CPU 80 %), con *runbook* enlazado. Errores a un colector (Sentry, Rollbar, GlitchTip) con agrupación y *release tracking*.

## 6. Datos y consistencia

- **Fuente de verdad única** por dato; copias derivadas (caché, índices de búsqueda) reconstruibles.
- **Consistencia eventual** aceptada de forma explícita donde se use (búsquedas, contadores); indícalo en la interfaz.
- **Copias de seguridad:** automáticas, cifradas, en otra ubicación, con **restauración probada** y objetivos RPO/RTO definidos.
- **Retención y borrado** conforme a la política de privacidad.

## 7. Despliegue seguro de servicios

- **Compatibilidad entre versiones** durante el despliegue progresivo (código antiguo y nuevo conviven con el mismo esquema: patrón *expandir-contraer*, `databases.md` §6).
- Estrategias: **rolling**, **blue-green**, **canary** (porcentaje de tráfico con métricas automáticas de retroceso); *feature flags* para separar despliegue de lanzamiento.
- **Retroceso rápido** probado; migraciones destructivas separadas y posteriores.
- Humo posterior al despliegue (*smoke tests*) y observación de métricas durante los primeros minutos.

## 8. Capacidad y coste

- Pruebas de carga con el perfil real (`performance.md` en `debug-test-ta`); identifica el primer recurso saturado.
- Autoescalado con límites mínimos y máximos; cuotas por cliente.
- Presupuestos y alertas de coste en la nube; apaga entornos ocultos y datos obsoletos.

## 9. Respuesta a incidentes

1. **Detecta** (alerta) → **declara** y asigna responsable → **mitiga primero** (retroceso, desactivar función, escalar) y diagnostica después.
2. Comunicación clara y periódica a los afectados.
3. **Postmortem sin culpables:** línea de tiempo, causa raíz, qué funcionó, qué no, acciones con responsable y fecha.
4. Convierte las lecciones en pruebas, alertas, límites o automatización.

## 10. Lista de comprobación de un servicio

- [ ] Timeouts, límites y reintentos con *backoff* e idempotencia.
- [ ] Manejo global de errores con formato único y sin filtrar detalles.
- [ ] Logs estructurados, métricas RED y trazas con id de correlación.
- [ ] Sondas de salud, apagado limpio y configuración validada.
- [ ] Copias de seguridad con restauración probada.
- [ ] Despliegue compatible hacia atrás y retroceso probado.
- [ ] Alertas por síntomas con *runbook*.
