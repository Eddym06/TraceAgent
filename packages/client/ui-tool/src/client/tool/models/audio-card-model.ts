/** Pure audio-card derivation from the audio tools' persisted presentation metadata. @module */
import type { ToolCallBlock } from './tool-call-model.ts'

/** The audio tools whose settled rows render the audio card. */
export const AUDIO_TOOLS = ['audio_inspect', 'audio_events', 'audio_transcribe', 'audio_browser_listen'] as const

/** One of {@link AUDIO_TOOLS}. */
export type AudioToolName = typeof AUDIO_TOOLS[number]

/** Segment kinds the audio tools label. */
export const AUDIO_SEGMENT_KINDS = ['silence', 'tone', 'speech', 'noise', 'sound'] as const

/** One of {@link AUDIO_SEGMENT_KINDS}. */
export type AudioSegmentKind = typeof AUDIO_SEGMENT_KINDS[number]

/** Loudness facts; a `null` level is digital silence. */
export interface AudioLevels {
  readonly rmsDb: number | null
  readonly peakDb: number | null
  readonly clippedSamples: number
  readonly dominantHz?: number
}

/** One stretch of the timeline. */
export interface AudioSegment {
  readonly startMs: number
  readonly endMs: number
  readonly kind: AudioSegmentKind
  readonly frequencyHz?: number
}

/** One timed line of a transcript. */
export interface AudioTranscriptLine {
  readonly startMs: number
  readonly endMs: number
  readonly text: string
}

/** What the audio card shows; every part but the duration is optional. */
export interface AudioCardModel {
  readonly durationMs: number
  readonly source?: string
  readonly levels?: AudioLevels
  readonly segments?: { readonly items: readonly AudioSegment[]; readonly total: number }
  readonly transcript?: { readonly items: readonly AudioTranscriptLine[]; readonly truncated: boolean; readonly language?: string }
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isLevel = (value: unknown): value is number | null => value === null || isFiniteNumber(value)

/**
 * Whether a tool name is one of the audio tools.
 * @param name - wire tool name.
 * @returns true for {@link AUDIO_TOOLS}.
 */
export function isAudioTool(name: string): name is AudioToolName {
  return (AUDIO_TOOLS as readonly string[]).includes(name)
}

function span(value: Json): { startMs: number; endMs: number } | null {
  return isFiniteNumber(value.startMs) && isFiniteNumber(value.endMs) && value.endMs >= value.startMs
    ? { startMs: value.startMs, endMs: value.endMs }
    : null
}

function levelsOf(value: unknown): AudioLevels | null | undefined {
  if (value === undefined || value === null) return undefined
  if (!isObject(value) || !isLevel(value.rmsDb) || !isLevel(value.peakDb) || !isFiniteNumber(value.clippedSamples)) return null
  if (value.dominantHz !== undefined && !isFiniteNumber(value.dominantHz)) return null
  return {
    rmsDb: value.rmsDb,
    peakDb: value.peakDb,
    clippedSamples: value.clippedSamples,
    ...value.dominantHz === undefined ? {} : { dominantHz: value.dominantHz },
  }
}

function segmentOf(value: unknown): AudioSegment | null {
  if (!isObject(value)) return null
  const times = span(value)
  const kind = (AUDIO_SEGMENT_KINDS as readonly unknown[]).includes(value.kind) ? value.kind as AudioSegmentKind : null
  if (times === null || kind === null) return null
  if (value.frequencyHz !== undefined && !isFiniteNumber(value.frequencyHz)) return null
  return { ...times, kind, ...value.frequencyHz === undefined ? {} : { frequencyHz: value.frequencyHz } }
}

function segmentsOf(value: unknown): AudioCardModel['segments'] | null {
  if (value === undefined || value === null) return undefined
  if (!isObject(value) || !Array.isArray(value.items) || !isFiniteNumber(value.total)) return null
  const items = value.items.map(segmentOf)
  if (items.some(item => item === null)) return null
  return { items: items as AudioSegment[], total: Math.max(value.total, items.length) }
}

function lineOf(value: unknown): AudioTranscriptLine | null {
  if (!isObject(value) || typeof value.text !== 'string') return null
  const times = span(value)
  return times === null ? null : { ...times, text: value.text }
}

function transcriptOf(value: unknown): AudioCardModel['transcript'] | null {
  if (value === undefined) return undefined
  if (!isObject(value) || !Array.isArray(value.items) || typeof value.truncated !== 'boolean') return null
  if (value.language !== undefined && typeof value.language !== 'string') return null
  const items = value.items.map(lineOf)
  if (items.some(item => item === null)) return null
  return {
    items: items as AudioTranscriptLine[],
    truncated: value.truncated,
    ...value.language === undefined ? {} : { language: value.language },
  }
}

/**
 * Derive the audio card of a settled root audio tool call from its persisted metadata.
 * @param toolName - wire tool name.
 * @param block - running or settled Tool block.
 * @returns the card, or null for the generic path (running, failed, nested, or metadata this model does not know).
 */
export function audioCardModel(toolName: string, block: ToolCallBlock): AudioCardModel | null {
  if (!isAudioTool(toolName) || block.parentCallId !== undefined || !('kind' in block) || block.isError) return null
  const meta = block.meta
  if (!isObject(meta) || !isFiniteNumber(meta.durationMs) || meta.durationMs < 0) return null
  if (meta.source !== undefined && typeof meta.source !== 'string') return null
  const levels = levelsOf(meta.levels)
  const segments = segmentsOf(meta.segments)
  const transcript = transcriptOf(meta.transcript)
  if (levels === null || segments === null || transcript === null) return null
  if (levels === undefined && segments === undefined && transcript === undefined) return null
  return {
    durationMs: meta.durationMs,
    ...meta.source === undefined ? {} : { source: meta.source },
    ...levels === undefined ? {} : { levels },
    ...segments === undefined ? {} : { segments },
    ...transcript === undefined ? {} : { transcript },
  }
}
