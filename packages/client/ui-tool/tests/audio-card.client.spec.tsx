// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { RunningToolCall, ToolResultNode } from '@eddym06/traceagent-client-ui-chat/client'
import type { ToolCallOwnerProps } from '@eddym06/traceagent-client-ui-tool/client'
import { audioCardModel, isAudioTool } from '../src/client/tool/models/audio-card-model.ts'
import { AudioCard, formatHz, formatLevel, formatSeconds, percentOf } from '../src/client/tool/components/AudioCard.tsx'
import { AudioRow, audioToolview } from '../src/client/tool/toolviews/audio-row.tsx'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/en.ts'
import { en } from '@eddym06/traceagent-client-ui-conversation/src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en, commonEn)

const LISTEN_META = {
  source: 'http://127.0.0.1/tone',
  durationMs: 3000,
  levels: { rmsDb: -12, peakDb: -3, clippedSamples: 4, dominantHz: 440 },
  segments: {
    items: [
      { startMs: 0, endMs: 1000, kind: 'silence' },
      { startMs: 1000, endMs: 3000, kind: 'tone', frequencyHz: 440.4 },
    ],
    total: 5,
  },
  transcript: { items: [{ startMs: 0, endMs: 900, text: 'hola' }], truncated: true, language: 'es' },
}

const settled = (tool: string, meta: unknown, over?: Partial<ToolResultNode>): ToolResultNode => ({
  kind: 'tool-result', seq: 10, time: 2_000, callId: 'c1',
  call: { name: tool, argsRaw: '{"path":"a.wav"}' },
  callTime: 1_000,
  content: [{ type: 'text', text: 'audio text' }], isError: false,
  meta, subCalls: [], ...over,
})

const running = (tool: string): RunningToolCall => ({
  callId: 'c1', name: tool, argsRaw: '{"path":"a.wav"}', turn: 1, step: 1, time: 1_000, subCalls: [],
})

describe('audioCardModel', () => {
  it('reads every part of a listen result', () => {
    expect(audioCardModel('audio_browser_listen', settled('audio_browser_listen', LISTEN_META))).toEqual({
      ...LISTEN_META,
      segments: { ...LISTEN_META.segments, total: 5 },
    })
  })

  it('keeps silence levels and leaves out absent parts', () => {
    const meta = { durationMs: 10, levels: { rmsDb: null, peakDb: null, clippedSamples: 0 }, segments: null }
    expect(audioCardModel('audio_inspect', settled('audio_inspect', meta))).toEqual({
      durationMs: 10,
      levels: { rmsDb: null, peakDb: null, clippedSamples: 0 },
    })
    const transcript = { durationMs: 5, transcript: { items: [], truncated: false } }
    expect(audioCardModel('audio_transcribe', settled('audio_transcribe', transcript))).toEqual(transcript)
    const segments = { durationMs: 5, segments: { items: [{ startMs: 0, endMs: 5, kind: 'noise' }], total: 0 } }
    expect(audioCardModel('audio_events', settled('audio_events', segments))).toEqual({
      durationMs: 5,
      segments: { items: [{ startMs: 0, endMs: 5, kind: 'noise' }], total: 1 },
    })
  })

  it('falls back to the generic row for anything it does not trust', () => {
    const block = settled('audio_inspect', LISTEN_META)
    expect(audioCardModel('read', block)).toBeNull()
    expect(audioCardModel('audio_inspect', running('audio_inspect'))).toBeNull()
    expect(audioCardModel('audio_inspect', { ...block, isError: true })).toBeNull()
    expect(audioCardModel('audio_inspect', { ...block, parentCallId: 'p' })).toBeNull()
    const bad: unknown[] = [
      null,
      [],
      { durationMs: -1, levels: LISTEN_META.levels },
      { durationMs: Number.NaN, levels: LISTEN_META.levels },
      { durationMs: 1 },
      { durationMs: 1, source: 3, levels: LISTEN_META.levels },
      { durationMs: 1, levels: 'loud' },
      { durationMs: 1, levels: { rmsDb: 'x', peakDb: 0, clippedSamples: 0 } },
      { durationMs: 1, levels: { rmsDb: 0, peakDb: 'x', clippedSamples: 0 } },
      { durationMs: 1, levels: { rmsDb: 0, peakDb: 0 } },
      { durationMs: 1, levels: { rmsDb: 0, peakDb: 0, clippedSamples: 0, dominantHz: 'x' } },
      { durationMs: 1, segments: 'x' },
      { durationMs: 1, segments: { items: 'x', total: 0 } },
      { durationMs: 1, segments: { items: [], total: 'x' } },
      { durationMs: 1, segments: { items: ['x'], total: 1 } },
      { durationMs: 1, segments: { items: [{ startMs: 2, endMs: 1, kind: 'tone' }], total: 1 } },
      { durationMs: 1, segments: { items: [{ startMs: 'a', endMs: 1, kind: 'tone' }], total: 1 } },
      { durationMs: 1, segments: { items: [{ startMs: 0, endMs: 'b', kind: 'tone' }], total: 1 } },
      { durationMs: 1, segments: { items: [{ startMs: 0, endMs: 1, kind: 'music' }], total: 1 } },
      { durationMs: 1, segments: { items: [{ startMs: 0, endMs: 1, kind: 'tone', frequencyHz: 'x' }], total: 1 } },
      { durationMs: 1, transcript: null },
      { durationMs: 1, transcript: { items: [], truncated: 'no' } },
      { durationMs: 1, transcript: { items: 'x', truncated: false } },
      { durationMs: 1, transcript: { items: [], truncated: false, language: 1 } },
      { durationMs: 1, transcript: { items: [{ startMs: 0, endMs: 1 }], truncated: false } },
      { durationMs: 1, transcript: { items: [{ startMs: 1, endMs: 0, text: 'x' }], truncated: false } },
      { durationMs: 1, transcript: { items: [null], truncated: false } },
    ]
    for (const meta of bad) expect(audioCardModel('audio_inspect', settled('audio_inspect', meta))).toBeNull()
  })

  it('knows the four audio tools', () => {
    expect(isAudioTool('audio_events')).toBe(true)
    expect(isAudioTool('bash')).toBe(false)
  })
})

describe('AudioCard', () => {
  it('formats times, levels and positions', () => {
    expect(formatSeconds(1500, t)).toBe('1.5 s')
    expect(formatLevel(-12, t)).toBe('-12.0 dBFS')
    expect(formatLevel(null, t)).toBe('-∞ dBFS')
    expect(formatHz(440.4, t)).toBe('440 Hz')
    expect(percentOf(500, 1000)).toBe(50)
    expect(percentOf(2000, 1000)).toBe(100)
    expect(percentOf(-5, 1000)).toBe(0)
    expect(percentOf(5, 0)).toBe(0)
  })

  it('shows levels, the timeline, the segment list and the transcript', () => {
    const card = audioCardModel('audio_browser_listen', settled('audio_browser_listen', LISTEN_META))!
    const view = render(<AudioCard card={card} t={t} />)
    expect(view.getByText('3.0 s')).toBeTruthy()
    expect(view.getByText('-12.0 dBFS')).toBeTruthy()
    expect(view.getByText('-3.0 dBFS')).toBeTruthy()
    expect(view.getByText('4').closest('[data-alert]')).not.toBeNull()
    expect(view.getAllByText('440 Hz')).toHaveLength(1)
    expect(view.getByText('Tone 440 Hz')).toBeTruthy()
    expect(view.getByText('Silence')).toBeTruthy()
    expect(view.getByText('3 more segments')).toBeTruthy()
    const spans = view.container.querySelectorAll('[data-kind]')
    expect(Array.from(spans, span => (span as HTMLElement).style.left)).toEqual(['0%', '33.33333333333333%'])
    expect(Array.from(spans, span => (span as HTMLElement).style.width)).toEqual(['33.33333333333333%', '66.66666666666666%'])
    expect(view.getByText('hola')).toBeTruthy()
    expect(view.container.querySelector('ol')?.getAttribute('lang')).toBe('es')
    expect(view.getByText('Transcript truncated')).toBeTruthy()
  })

  it('leaves out what a result does not have', () => {
    const empty = {
      durationMs: 0,
      levels: { rmsDb: null, peakDb: null, clippedSamples: 0 },
      segments: { items: [], total: 0 },
      transcript: { items: [], truncated: false },
    }
    const view = render(<AudioCard card={empty} t={t} />)
    expect(view.getAllByText('-∞ dBFS')).toHaveLength(2)
    expect(view.getByText('0').closest('[data-alert]')).toBeNull()
    expect(view.queryByText('Frequency')).toBeNull()
    expect(view.queryByText('Segments')).toBeNull()
    expect(view.queryByText('Transcript')).toBeNull()
    cleanup()
    const plain = render(<AudioCard card={{ durationMs: 2000, transcript: { items: [{ startMs: 0, endMs: 1, text: 'x' }], truncated: false } }} t={t} />)
    expect(plain.queryByText('Level')).toBeNull()
    expect(plain.queryByText('Transcript truncated')).toBeNull()
    expect(plain.container.querySelector('ol')?.hasAttribute('lang')).toBe(false)
  })
})

describe('AudioRow', () => {
  const ownerProps = (block: RunningToolCall | ToolResultNode, toolName: string): ToolCallOwnerProps => ({
    callId: block.callId, toolName, block, openFile: vi.fn(), loadImage: vi.fn(() => Promise.reject(new Error('not used'))),
  })
  const rowProps = (block: RunningToolCall | ToolResultNode, toolName: string): Parameters<typeof AudioRow>[0] =>
    ({ ...ownerProps(block, toolName), t } as unknown as Parameters<typeof AudioRow>[0])

  it('expands a settled audio call to its card', () => {
    const view = render(<AudioRow {...rowProps(settled('audio_browser_listen', LISTEN_META), 'audio_browser_listen')} />)
    expect(view.getByText('Listen')).toBeTruthy()
    expect(view.queryByText('-12.0 dBFS')).toBeNull()
    fireEvent.click(view.container.querySelector('[data-expandable]')!)
    expect(view.getByText('-12.0 dBFS')).toBeTruthy()
    expect(view.queryByText('audio text')).toBeNull()
  })

  it('titles each audio tool and keeps the plain output when there is no card', () => {
    expect(render(<AudioRow {...rowProps(running('audio_inspect'), 'audio_inspect')} />).getByText('Inspect audio')).toBeTruthy()
    expect(render(<AudioRow {...rowProps(running('audio_events'), 'audio_events')} />).getByText('Audio segments')).toBeTruthy()
    const view = render(<AudioRow {...rowProps(settled('audio_transcribe', undefined), 'audio_transcribe')} />)
    expect(view.getByText('Transcribe')).toBeTruthy()
    fireEvent.click(view.container.querySelector('[data-expandable]')!)
    expect(view.getByText('audio text')).toBeTruthy()
  })

  it('falls back to the generic title for a tool it does not name', () => {
    const view = render(<AudioRow {...rowProps(settled('custom_audio', LISTEN_META), 'custom_audio')} />)
    expect(view.queryByText('Listen')).toBeNull()
    expect(view.container.querySelector('[data-expandable]')).not.toBeNull()
  })

  it('registers one AudioRow under each audio tool', () => {
    const registered: { key: string; locale: unknown; component: unknown }[] = []
    const ctx = {
      slots: {
        inject: (_name: string, callback: () => Iterable<() => void>) => {
          for (const _dispose of callback()) { /* exhaust transactional setup */ }
          return () => undefined
        },
        register: (options: { name: string; key: string; locale?: string }, component: unknown) => {
          registered.push({ key: options.key, locale: options.locale, component })
          return () => {}
        },
      },
    } as unknown as import('@eddym06/cordis').Context
    audioToolview.apply(ctx)
    expect(registered.map(entry => entry.key)).toEqual(['audio_inspect', 'audio_events', 'audio_transcribe', 'audio_browser_listen'])
    expect(new Set(registered.map(entry => entry.locale))).toEqual(new Set(['conversation']))
    expect(new Set(registered.map(entry => entry.component))).toEqual(new Set([AudioRow]))
    expect(audioToolview.inject).toEqual(['slots'])
  })
})
