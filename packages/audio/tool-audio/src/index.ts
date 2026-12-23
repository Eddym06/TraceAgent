/**
 * Model-facing audio tools over `ctx.audio`: `audio_inspect` (metadata and signal metrics of a file),
 * `audio_events` (labelled segments), `audio_transcribe` (timed transcript), and `audio_browser_listen` (a bounded
 * recording of what the agent browser's page plays, analysed in the same call). The tools read files through
 * `ctx.fs` and hand the bytes to the seam; raw audio never enters the model context.
 * @module @eddym06/traceagent-tool-audio
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { encodeWav16 } from '@eddym06/traceagent-audio'
import type { AudioAnalysisSpec, AudioSource, TranscriptionSpec } from '@eddym06/traceagent-audio'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-fs'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-system-prompt'
import type {} from '@eddym06/traceagent-tool-browser'
import { sessionWorkspacePath } from '@eddym06/traceagent-workspace-branch-view'
import { eventLines, eventsText, formatDb, formatMs, inspectionText, jsonSafe, metricLines, transcriptLines } from './format.ts'
import { audioCardMeta } from './card.ts'
import { capturePage } from './listen.ts'
import type { AudioPage, PageCapture } from './listen.ts'

export { eventLine, eventLines, eventsText, formatDb, formatMs, headline, inspectionText, jsonSafe, metricLines, transcriptLines, truncationNote } from './format.ts'
export { audioCardMeta } from './card.ts'
export type { JsonValue } from './card.ts'
export { capturePage, decodeFloat32 } from './listen.ts'
export type { AudioPage, PageCapture } from './listen.ts'

export const name = 'tool-audio'
export const inject = ['tools', 'systemPrompt', 'fs', 'audio']

/** Configuration for the audio tools. Every limit the tools apply is here. */
export interface Config {
  /** Largest audio file read, in bytes. */
  maxFileBytes?: number
  /** Audio after this many milliseconds is not analysed or transcribed. */
  maxDurationMs?: number
  /** RMS level in dBFS under which a frame counts as silence. */
  silenceThresholdDb?: number
  /** Linear level (0–1) at which a sample counts as clipped. */
  clipLevel?: number
  /** Analysis frame length in milliseconds. */
  frameMs?: number
  /** Most event segments or clipping runs listed. */
  maxEvents?: number
  /** Most characters of transcript text returned. */
  maxTranscriptChars?: number
  /** Recording length of `audio_browser_listen` when the call gives none, in milliseconds. */
  defaultListenMs?: number
  /** Longest recording one `audio_browser_listen` call may ask for, in milliseconds. */
  maxListenMs?: number
  /** Time the page has beyond the recording length to return it, in milliseconds. */
  listenGraceMs?: number
  /** Browser clips kept as WAV files for the session; older ones are deleted. */
  maxSavedClips?: number
}

export const Config: z<Config> = z.object({
  maxFileBytes: z.natural().min(1).default(100_000_000),
  maxDurationMs: z.natural().min(100).default(600_000),
  silenceThresholdDb: z.number().max(0).default(-60),
  clipLevel: z.number().min(0.5).max(1).default(0.999),
  frameMs: z.natural().min(5).max(1000).default(50),
  maxEvents: z.natural().min(1).default(40),
  maxTranscriptChars: z.natural().min(100).default(20_000),
  defaultListenMs: z.natural().min(100).default(3000),
  maxListenMs: z.natural().min(100).default(15_000),
  listenGraceMs: z.natural().min(100).default(10_000),
  maxSavedClips: z.natural().min(1).default(10),
})

/** Resolved settings. */
export type Settings = Required<Config>

/** The system prompt section that tells the model when to use the audio tools. */
export const SECTION = `## Audio tools\n${[
  'To check sound, use the audio tools instead of guessing from code:',
  'audio_inspect gives a file\'s format, duration, loudness (RMS and peak in dBFS), silence at the start and end, clipping, dominant frequency, and energy per band;',
  'audio_events splits a file into timed segments labelled silence, tone (with its frequency), speech, noise, or sound;',
  'audio_transcribe returns timed text when a transcription provider is configured;',
  'audio_browser_listen records what the page open in the agent browser plays for durationMs and analyses it in the same call, so you can confirm that a game, player, or alert really makes sound and is not distorted.',
  'A page can only play sound after a click or key press reaches it (autoplay policy): interact with the page first, then listen.',
].join(' ')}`

/** Arguments of the file tools. */
export interface FileArgs {
  readonly path: string
}

/** Arguments of `audio_transcribe`. */
export interface TranscribeArgs extends FileArgs {
  readonly language?: string
}

/** Arguments of `audio_browser_listen`. */
export interface ListenArgs {
  readonly durationMs?: number
  readonly transcribe?: boolean
  readonly saveClip?: boolean
}

/** The value every audio tool returns: the text the model reads and the structured result as JSON text, for presenters. */
export interface AudioToolValue {
  readonly text: string
  readonly json: string
}

const VALUE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string', required: true },
    json: { type: 'string', required: true },
  },
} as const

/**
 * Validate a file path argument.
 * @param args - the arguments.
 */
export function validateFileArgs(args: FileArgs): void {
  if (typeof args.path !== 'string' || args.path.trim().length === 0) throw new Error('path must name an audio file')
}

/**
 * Validate the arguments of `audio_transcribe`.
 * @param args - the arguments.
 */
export function validateTranscribeArgs(args: TranscribeArgs): void {
  validateFileArgs(args)
  if (args.language !== undefined && (typeof args.language !== 'string' || !/^[a-z]{2,3}$/i.test(args.language))) {
    throw new Error('language must be a two or three letter language code such as en or es')
  }
}

/**
 * Validate the arguments of `audio_browser_listen` and resolve the recording length.
 * @param args - the arguments.
 * @param settings - the tool settings.
 * @returns the recording length in milliseconds.
 */
export function resolveListenMs(args: ListenArgs, settings: Settings): number {
  const ms = args.durationMs ?? settings.defaultListenMs
  if (!Number.isInteger(ms) || ms < 100 || ms > settings.maxListenMs) {
    throw new Error(`durationMs must be a whole number of milliseconds from 100 to ${String(settings.maxListenMs)} (maxListenMs)`)
  }
  for (const key of ['transcribe', 'saveClip'] as const) {
    if (args[key] !== undefined && typeof args[key] !== 'boolean') throw new Error(`${key} must be true or false`)
  }
  return ms
}

/**
 * The analysis spec the settings give.
 * @param settings - the tool settings.
 * @param maxDurationMs - the duration cap for this call.
 * @returns the spec.
 */
export function analysisSpec(settings: Settings, maxDurationMs = settings.maxDurationMs): AudioAnalysisSpec {
  return {
    maxDurationMs,
    silenceThresholdDb: settings.silenceThresholdDb,
    clipLevel: settings.clipLevel,
    frameMs: settings.frameMs,
    maxEvents: settings.maxEvents,
  }
}

/** What turns transcription on; without it the agent can only repeat that a provider is missing. */
const TRANSCRIPTION_SETUP = 'no transcription provider is configured. Tell the user the two ways to turn it on: '
  + 'install whisper.cpp and set `whisperModel` of the audio-local plugin to a model file, '
  + 'or enable the audio-remote plugin with an API key of a transcription service.'

/**
 * The transcription spec the settings give.
 * @param settings - the tool settings.
 * @param language - the language code, if any.
 * @returns the spec.
 */
export function transcriptionSpec(settings: Settings, language: string | undefined): TranscriptionSpec {
  return {
    maxDurationMs: settings.maxDurationMs,
    maxTranscriptChars: settings.maxTranscriptChars,
    ...language === undefined ? {} : { language: language.toLowerCase() },
  }
}

/**
 * Read an audio file from the session's workspace into a source, within `maxFileBytes`.
 * @param ctx - the plugin context.
 * @param exec - the tool execution.
 * @param path - the path the model gave.
 * @param settings - the tool settings.
 * @returns the source.
 */
export async function readAudioFile(ctx: Context, exec: ToolExecution, path: string, settings: Settings): Promise<AudioSource> {
  const where = await sessionWorkspacePath(ctx.get('workspaceBranchViews'), exec.agent?.session)
  const root = await ctx.fs.resolve(where, { signal: exec.signal })
  const target = await ctx.fs.resolve(path, { cwd: ctx.fs.processPath(root), signal: exec.signal })
  const info = await ctx.fs.stat(target, exec.signal)
  if (info === undefined) throw new Error(`${path} does not exist.`)
  if (info.type !== 'file') throw new Error(`${path} is a ${info.type}, not a file.`)
  const size = info.size ?? 0
  if (size > settings.maxFileBytes) {
    throw new Error(`${path} is ${String(size)} bytes, over the ${String(settings.maxFileBytes)}-byte limit (maxFileBytes).`)
  }
  return { kind: 'bytes', bytes: await ctx.fs.readBytes(target, exec.signal, settings.maxFileBytes), name: path }
}

/** Saved browser clips of one plugin scope: written to one temporary folder that is removed with the scope. */
export class ClipStore {
  private dir: string | undefined
  private readonly files: string[] = []
  private count = 0

  /** @param keep - most clips kept; older ones are deleted. */
  constructor(private readonly keep: number) {}

  /**
   * Write one clip as a 16-bit WAV file.
   * @param capture - the capture.
   * @returns the file path.
   */
  async save(capture: PageCapture): Promise<string> {
    this.dir ??= await mkdtemp(join(tmpdir(), 'ta-audio-clips-'))
    const file = join(this.dir, `listen-${String(++this.count)}.wav`)
    await writeFile(file, encodeWav16(capture.pcm))
    this.files.push(file)
    while (this.files.length > this.keep) await rm(this.files.shift() as string, { force: true })
    return file
  }

  /** Remove the folder and every clip in it. */
  async dispose(): Promise<void> {
    if (this.dir !== undefined) await rm(this.dir, { recursive: true, force: true })
    this.dir = undefined
    this.files.length = 0
  }
}

/**
 * The text of `audio_browser_listen`.
 * @param url - the page address.
 * @param ms - the recording length.
 * @param capture - what the page returned.
 * @param inspection - its metrics, events, and threshold.
 * @param inspection.metrics - the metric lines' source.
 * @param inspection.events - the event lines' source.
 * @param inspection.silenceThresholdDb - the silence threshold.
 * @param extra - transcript and clip lines.
 * @returns the text.
 */
export function listenText(
  url: string,
  ms: number,
  capture: PageCapture,
  inspection: { metrics: Parameters<typeof metricLines>[0]; events: Parameters<typeof eventLines>[0]; silenceThresholdDb: number },
  extra: readonly string[],
): string {
  const sources = `${String(capture.contexts)} audio context${capture.contexts === 1 ? '' : 's'}, ${String(capture.media)} playing media element${capture.media === 1 ? '' : 's'}`
  const { metrics } = inspection
  const heard = metrics.silentShare < 1
  const lines = [
    `Listened to ${url} for ${formatMs(ms)} (${sources}).`,
    heard
      ? `Sound: yes, RMS ${formatDb(metrics.rmsDb)}, peak ${formatDb(metrics.peakDb)}, from ${formatMs(metrics.leadingSilenceMs)} to ${formatMs(ms - metrics.trailingSilenceMs)}.`
      : `Sound: none; every frame stayed under ${String(inspection.silenceThresholdDb)} dBFS.`,
  ]
  if (heard) lines.push(...metricLines(metrics), 'Segments:', ...eventLines(inspection.events))
  if (capture.suspended > 0) {
    lines.push(`${String(capture.suspended)} audio context${capture.suspended === 1 ? ' is' : 's are'} suspended (autoplay policy): the page has not resumed it, usually because no click or key press has reached the page. Interact with the page, then listen again.`)
  }
  if (capture.contexts === 0 && capture.media === 0) lines.push('The page has not connected any Web Audio node to its output and has no playing media element.')
  return [...lines, ...extra].join('\n')
}

/**
 * Register the audio tools and their system prompt section.
 * @param ctx - the plugin context.
 * @param config - the plugin config.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Settings
  const clips = new ClipStore(settings.maxSavedClips)
  ctx.effect(() => () => clips.dispose(), 'tool-audio: clips')

  ctx.systemPrompt.section({ name: 'tool:audio', order: ctx.systemPrompt.getSectionOrder('TOOL_AUDIO'), text: SECTION })

  const output = {
    schema: VALUE_SCHEMA,
    render: (_args: unknown, value: AudioToolValue) => [{ type: 'text' as const, text: value.text }],
    presentationMeta: (_args: unknown, value: AudioToolValue) => audioCardMeta(value.json),
  }
  const fileParameters = { path: { type: 'string', required: true, description: 'The audio file (.wav, .mp3, .m4a, .ogg, .flac, .webm).' } } as const
  const fileCall = (tool: string) => (args: unknown) => ({ card: 'generic' as const, title: `${tool}: ${(args as FileArgs).path}`, kind: 'read' as const })

  ctx.tools.register(defineTool({
    name: 'audio_inspect',
    description: 'Format, duration, loudness (RMS and peak dBFS), silence, clipping, dominant frequency, and band energy of an audio file.',
    parameters: fileParameters,
    output,
    presentCall: fileCall('audio_inspect'),
    async execute(args: FileArgs, exec) {
      validateFileArgs(args)
      const inspection = await ctx.audio.inspect(await readAudioFile(ctx, exec, args.path, settings), analysisSpec(settings), exec.signal)
      return { text: inspectionText(args.path, inspection), json: toJson(inspection) }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'audio_events',
    description: 'Timed segments of an audio file labelled silence, tone (with frequency), speech, noise, or sound, with level and clipping.',
    parameters: fileParameters,
    output,
    presentCall: fileCall('audio_events'),
    async execute(args: FileArgs, exec) {
      validateFileArgs(args)
      const events = await ctx.audio.detectEvents(await readAudioFile(ctx, exec, args.path, settings), analysisSpec(settings), exec.signal)
      return { text: eventsText(args.path, events), json: toJson(events) }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'audio_transcribe',
    description: 'Timed transcript of the speech in an audio file, from the configured transcription provider.',
    parameters: {
      ...fileParameters,
      language: { type: 'string', description: 'Language code such as en or es; omit to detect it.' },
    },
    output,
    presentCall: fileCall('audio_transcribe'),
    async execute(args: TranscribeArgs, exec) {
      validateTranscribeArgs(args)
      const source = await readAudioFile(ctx, exec, args.path, settings)
      const spec = transcriptionSpec(settings, args.language)
      const transcript = await ctx.audio.transcribe(source, spec, exec.signal).catch((error: unknown) => {
        // Every other selection error already names the provider at fault.
        throw (error as { code?: unknown }).code === 'AUDIO_PROVIDER_UNAVAILABLE' ? new Error(`audio_transcribe: ${TRANSCRIPTION_SETUP}`, { cause: error }) : error
      })
      return { text: [args.path, ...transcriptLines(transcript)].join('\n'), json: toJson(transcript) }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'audio_browser_listen',
    description: 'Record what the page open in the agent browser plays for durationMs, then report whether it made sound, its level, clipping, and segments.',
    parameters: {
      durationMs: { type: 'integer', description: `Recording length in milliseconds (default ${String(settings.defaultListenMs)}, at most ${String(settings.maxListenMs)}).` },
      transcribe: { type: 'boolean', description: 'Also transcribe speech in the recording.' },
      saveClip: { type: 'boolean', description: 'Keep the recording as a WAV file for the other audio tools.' },
    },
    output,
    presentCall: (args: unknown) => ({
      card: 'generic',
      title: `audio_browser_listen: ${formatMs(resolveListenMsSafe(args as ListenArgs, settings))}`,
      kind: 'read',
    }),
    async execute(args: ListenArgs, exec) {
      const ms = resolveListenMs(args, settings)
      const browser = ctx.get('browser')
      if (browser === undefined) throw new Error('audio_browser_listen needs the agent browser, which this setup does not load.')
      const page = browser.manager.peek(exec.agent?.session.id ?? 'default')?.active?.page as AudioPage | undefined
      if (page === undefined || page.isClosed()) throw new Error('No page is open in the agent browser. Open one with browser_navigate, then listen.')
      const capture = await capturePage(page, ms, settings.listenGraceMs)
      const source: AudioSource = { kind: 'pcm', pcm: capture.pcm, label: page.url() }
      const spec = analysisSpec(settings, settings.maxListenMs)
      const inspection = await ctx.audio.inspect(source, spec, exec.signal)
      const events = await ctx.audio.detectEvents(source, spec, exec.signal)
      const extra: string[] = []
      let transcript: unknown
      if (args.transcribe === true) {
        if (ctx.audio.canTranscribe()) {
          const result = await ctx.audio.transcribe(source, transcriptionSpec(settings, undefined), exec.signal)
          transcript = result
          extra.push(...transcriptLines(result))
        } else {
          extra.push(`Transcript: ${TRANSCRIPTION_SETUP}`)
        }
      }
      let clip: string | undefined
      if (args.saveClip === true) {
        clip = await clips.save(capture)
        extra.push(`Saved the recording to ${clip}`)
      }
      const facts = { metrics: inspection.metrics, events, silenceThresholdDb: settings.silenceThresholdDb }
      const text = listenText(page.url(), ms, capture, facts, extra)
      return {
        text,
        json: toJson({
          url: page.url(),
          durationMs: ms,
          contexts: capture.contexts,
          running: capture.running,
          suspended: capture.suspended,
          media: capture.media,
          inspection,
          events,
          ...transcript === undefined ? {} : { transcript },
          ...clip === undefined ? {} : { clip },
        }),
      }
    },
  }))
}

const toJson = (value: unknown): string => JSON.stringify(jsonSafe(value))

function resolveListenMsSafe(args: ListenArgs, settings: Settings): number {
  return typeof args.durationMs === 'number' ? args.durationMs : settings.defaultListenMs
}
