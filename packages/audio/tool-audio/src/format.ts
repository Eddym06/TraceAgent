/**
 * Plain-text renderings of audio results for the model, and their JSON-safe copies for result values.
 * @module @eddym06/traceagent-tool-audio/format
 */

import type { AudioEvent, AudioEvents, AudioInspection, AudioMetadata, AudioMetrics, Transcript } from '@eddym06/traceagent-audio'

/**
 * A duration in milliseconds as `250 ms` or `1.25 s`.
 * @param ms - milliseconds.
 * @returns the text.
 */
export function formatMs(ms: number): string {
  return ms < 1000 ? `${String(Math.round(ms))} ms` : `${Number((ms / 1000).toFixed(2)).toString()} s`
}

/**
 * A level in dBFS with one decimal, or `-∞ dBFS` for digital silence.
 * @param db - the level.
 * @returns the text.
 */
export function formatDb(db: number): string {
  return Number.isFinite(db) ? `${db.toFixed(1)} dBFS` : '-∞ dBFS'
}

const percent = (share: number): string => `${String(Math.round(share * 100))}%`

/**
 * The first line of a result: what was analysed.
 * @param name - the file or capture name.
 * @param metadata - the stream facts.
 * @returns the line.
 */
export function headline(name: string, metadata: AudioMetadata): string {
  const parts = [metadata.container, ...metadata.codec === undefined ? [] : [metadata.codec], `${String(metadata.sampleRate)} Hz`,
    metadata.channels === 1 ? 'mono' : `${String(metadata.channels)} channels`, formatMs(metadata.durationMs)]
  return `${name}: ${parts.join(', ')}`
}

/**
 * Note for a stream that was cut at `maxDurationMs`, or undefined.
 * @param metadata - the stream facts.
 * @returns the note.
 */
export function truncationNote(metadata: AudioMetadata): string | undefined {
  return metadata.truncated ? `Only the first ${formatMs(metadata.analysedMs)} of ${formatMs(metadata.durationMs)} were analysed (maxDurationMs).` : undefined
}

/**
 * The metric lines of an inspection.
 * @param metrics - the metrics.
 * @returns the lines.
 */
export function metricLines(metrics: AudioMetrics): string[] {
  const { clipping, bands } = metrics
  const clip = clipping.runs === 0 ? 'none'
    : `${String(clipping.runs)} run${clipping.runs === 1 ? '' : 's'} (${String(clipping.samples)} samples), first at ${clipping.spans.map(span => formatMs(span.startMs)).join(', ')}`
  return [
    `Level: RMS ${formatDb(metrics.rmsDb)}, peak ${formatDb(metrics.peakDb)}`,
    `Silence: ${formatMs(metrics.leadingSilenceMs)} at the start, ${formatMs(metrics.trailingSilenceMs)} at the end, ${percent(metrics.silentShare)} of the frames`,
    `Clipping: ${clip}`,
    `Dominant frequency: ${metrics.dominantHz === undefined ? 'none (silence)' : `${metrics.dominantHz.toFixed(1)} Hz`}`,
    `Bands: <250 Hz ${percent(bands.subBass)}, 250 Hz–2 kHz ${percent(bands.lowMid)}, 2–6 kHz ${percent(bands.highMid)}, >6 kHz ${percent(bands.high)}`,
  ]
}

/**
 * The text of `audio_inspect`.
 * @param name - the file name.
 * @param inspection - the result.
 * @returns the text.
 */
export function inspectionText(name: string, inspection: AudioInspection): string {
  const note = truncationNote(inspection.metadata)
  return [headline(name, inspection.metadata), ...metricLines(inspection.metrics), ...note === undefined ? [] : [note]].join('\n')
}

/**
 * One event as a line.
 * @param event - the segment.
 * @returns the line.
 */
export function eventLine(event: AudioEvent): string {
  const what = event.kind === 'tone' && event.frequencyHz !== undefined ? `tone ${event.frequencyHz.toFixed(1)} Hz` : event.kind
  const level = event.kind === 'silence' ? '' : `, ${formatDb(event.levelDb)}`
  return `${formatMs(event.startMs)}–${formatMs(event.endMs)} ${what}${level}${event.clipped ? ', clipped' : ''}`
}

/**
 * The event lines, with a count of the ones left out.
 * @param events - the result.
 * @returns the lines.
 */
export function eventLines(events: AudioEvents): string[] {
  const lines = events.events.map(eventLine)
  const left = events.total - events.events.length
  if (left > 0) lines.push(`… and ${String(left)} more segment${left === 1 ? '' : 's'} (maxEvents)`)
  return lines
}

/**
 * The text of `audio_events`.
 * @param name - the file name.
 * @param events - the result.
 * @returns the text.
 */
export function eventsText(name: string, events: AudioEvents): string {
  const note = truncationNote(events.metadata)
  return [headline(name, events.metadata), 'Segments:', ...eventLines(events), ...note === undefined ? [] : [note]].join('\n')
}

/**
 * The text of a transcript, one timed line per segment.
 * @param transcript - the result.
 * @returns the lines.
 */
export function transcriptLines(transcript: Transcript): string[] {
  const head = `Transcript (${transcript.provider}${transcript.language === undefined ? '' : `, ${transcript.language}`}):`
  if (transcript.segments.length === 0) return [head, '(no speech recognized)']
  const lines = transcript.segments.map(segment => `[${formatMs(segment.startMs)}–${formatMs(segment.endMs)}] ${segment.text}`)
  return [head, ...lines, ...transcript.truncated ? ['(cut at maxDurationMs or maxTranscriptChars)'] : []]
}

/**
 * A copy of a result with every non-finite number replaced by `null`, so it is valid JSON.
 * @param value - the result.
 * @returns the JSON-safe copy.
 */
export function jsonSafe(value: unknown): unknown {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (Array.isArray(value)) return value.map(jsonSafe)
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]))
  return value
}
