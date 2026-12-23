import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { viewerMute } from '../src/page/viewer-mute.ts'

class FakeMedia {
  muted: boolean
  private readonly attributes = new Map<string, string>()
  constructor(muted = false) { this.muted = muted }
  hasAttribute(name: string): boolean { return this.attributes.has(name) }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value) }
  removeAttribute(name: string): void { this.attributes.delete(name) }
}

interface FakeDocument {
  media: FakeMedia[]
  listeners: Map<string, (event: Event) => void>
  querySelectorAll(selector: string): FakeMedia[]
  addEventListener(type: string, listener: (event: Event) => void, capture: boolean): void
  removeEventListener(type: string, listener: (event: Event) => void, capture: boolean): void
}

let doc: FakeDocument
let win: Record<string, unknown>

beforeEach(() => {
  doc = {
    media: [],
    listeners: new Map(),
    querySelectorAll(selector) {
      expect(selector).toBe('audio, video')
      return this.media
    },
    addEventListener(type, listener, capture) {
      expect(capture).toBe(true)
      this.listeners.set(type, listener)
    },
    removeEventListener(type, listener, capture) {
      expect(capture).toBe(true)
      if (this.listeners.get(type) === listener) this.listeners.delete(type)
    },
  }
  win = {}
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', win)
  vi.stubGlobal('HTMLMediaElement', FakeMedia)
})

afterEach(() => { vi.unstubAllGlobals() })

describe('viewer mute page function', () => {
  it('mutes every element, remembers what the page had, and restores exactly that', () => {
    const playing = new FakeMedia(false)
    const pageMuted = new FakeMedia(true)
    doc.media.push(playing, pageMuted)

    viewerMute(true)
    expect(playing.muted).toBe(true)
    expect(pageMuted.muted).toBe(true)
    expect(playing.getAttribute('data-ta-prev-muted')).toBe('0')
    expect(pageMuted.getAttribute('data-ta-prev-muted')).toBe('1')

    // A second mute keeps the first remembered value.
    viewerMute(true)
    expect(playing.getAttribute('data-ta-prev-muted')).toBe('0')

    viewerMute(false)
    expect(playing.muted).toBe(false)
    expect(pageMuted.muted).toBe(true)
    expect(playing.hasAttribute('data-ta-prev-muted')).toBe(false)
    expect(pageMuted.hasAttribute('data-ta-prev-muted')).toBe(false)
  })

  it('leaves elements it never muted alone when restoring', () => {
    const untouched = new FakeMedia(true)
    doc.media.push(untouched)
    viewerMute(false)
    expect(untouched.muted).toBe(true)
    expect(doc.listeners.size).toBe(0)
  })

  it('mutes media that starts playing later while muted, once, and stops after unmuting', () => {
    viewerMute(true)
    const listener = doc.listeners.get('play')
    expect(listener).toBeTypeOf('function')
    viewerMute(true)
    expect(doc.listeners.get('play')).toBe(listener)

    const late = new FakeMedia(false)
    listener?.({ target: late } as unknown as Event)
    expect(late.muted).toBe(true)
    expect(late.getAttribute('data-ta-prev-muted')).toBe('0')
    listener?.({ target: {} } as unknown as Event)

    doc.media.push(late)
    viewerMute(false)
    expect(late.muted).toBe(false)
    expect(doc.listeners.has('play')).toBe(false)
    expect(win.__taMutePlay).toBeUndefined()
  })

  it('closes and reopens the audio tap speaker output, for sound that has no element', () => {
    const setMuted = vi.fn()
    win.__taAudio = { setMuted }
    viewerMute(true)
    viewerMute(false)
    expect(setMuted.mock.calls).toEqual([[true], [false]])
  })
})
