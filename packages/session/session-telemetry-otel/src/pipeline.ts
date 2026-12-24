/**
 * The OTel SDK pipeline, in its own module so the SDK loads with the first
 * authorized record instead of at plugin activation.
 * @module
 */

import {
  BatchLogRecordProcessor,
  LoggerProvider,
} from '@opentelemetry/sdk-logs'
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http'
import { SeverityNumber, type AnyValue } from '@opentelemetry/api-logs'
import { resourceFromAttributes } from '@opentelemetry/resources'
import type { SessionTelemetrySeverity, SessionTelemetrySink } from '@eddym06/traceagent-session-telemetry'
import type { Config } from './index.ts'

/** Severity mapping from the Service Definition's three-level vocabulary to OTel severity numbers. */
const SEVERITY: Record<SessionTelemetrySeverity, { severityNumber: SeverityNumber; severityText: string }> = {
  info: { severityNumber: SeverityNumber.INFO, severityText: 'INFO' },
  warn: { severityNumber: SeverityNumber.WARN, severityText: 'WARN' },
  error: { severityNumber: SeverityNumber.ERROR, severityText: 'ERROR' },
}

/**
 * Compose the SDK provider, batch processor, and OTLP exporter.
 * @param config - validated plugin configuration; both SDK option objects pass through verbatim.
 * @param scope - instrumentation scope and version.
 * @param resource - resource attributes carried once per export batch.
 * @returns a sink over the SDK; its `shutdown` drains the processor.
 */
export function createPipeline(
  config: Config,
  scope: { name: string; version: string },
  resource: Record<string, string>,
): SessionTelemetrySink {
  const provider = new LoggerProvider({
    resource: resourceFromAttributes(resource),
    processors: [
      new BatchLogRecordProcessor({
        ...config.processor,
        // The complete validated exporter object, verbatim: every SDK
        // option (`timeoutMillis`, `compression`, `keepAlive`, …) reaches
        // the exporter — rebuilding selected fields here would silently
        // ignore the rest. App identity travels in the Resource
        // (service.name/version); the transport-level user-agent is the
        // SDK's own, per the axiom.
        exporter: new OTLPLogExporter(config.exporter),
      }),
    ],
  })
  const ledger = provider.getLogger(scope.name, scope.version)
  return {
    emit(record) {
      ledger.emit({
        timestamp: record.time,
        observedTimestamp: record.time,
        ...SEVERITY[record.severity],
        // JSON-serializable by the seam's contract (validated at Session.append),
        // which is exactly the AnyValue subset.
        body: record.body as AnyValue,
        attributes: record.attributes,
      })
    },
    shutdown: () => provider.shutdown(),
  }
}
