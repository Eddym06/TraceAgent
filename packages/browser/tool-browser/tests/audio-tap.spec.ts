import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { AUDIO_TAP_SCRIPT } from '../src/index.ts'

/**
 * A minimal Web Audio stand-in: each node has a constant output `level`, `connect` records edges, and `pump()`
 * feeds every script processor one block whose samples are the summed levels of the nodes feeding its input gain.
 */
function webAudio(sampleRate = 48000) {
  class AudioNode {
    readonly edges = new Set<AudioNode>()
    level = 0
    constructor(readonly context: AudioContext) {}
    connect(destination: AudioNode): AudioNode {
      this.edges.add(destination)
      return destination
    }
    disconnect(destination?: AudioNode | number): void {
      if (destination === undefined || typeof destination === 'number') this.edges.clear()
      else if (!this.edges.delete(destination)) throw new Error('not connected')
    }
  }
  class AudioDestinationNode extends AudioNode {}
  class ScriptProcessorNode extends AudioNode {
    onaudioprocess: ((event: unknown) => void) | null = null
  }
  const nodes: AudioNode[] = []
  const processors: ScriptProcessorNode[] = []
  class AudioContext {
    state = 'running'
    readonly sampleRate: number
    readonly destination: AudioDestinationNode
    constructor(rate?: number) {
      this.sampleRate = rate ?? sampleRate
      this.destination = new AudioDestinationNode(this)
    }
    private node(level = 0): AudioNode {
      const node = new AudioNode(this)
      node.level = level
      nodes.push(node)
      return node
    }
    createGain(): AudioNode & { gain: { value: number } } {
      return Object.assign(this.node(), { gain: { value: 1 } })
    }
    createScriptProcessor(): ScriptProcessorNode {
      const processor = new ScriptProcessorNode(this)
      processors.push(processor)
      nodes.push(processor)
      return processor
    }
    createOscillator(level: number): AudioNode {
      return this.node(level)
    }
    createMediaElementSource(_element: unknown): AudioNode {
      return this.node(0.1)
    }
    createMediaStreamSource(): AudioNode {
      return this.node(0.25)
    }
    resume(): Promise<void> {
      return Promise.resolve()
    }
    close(): Promise<void> {
      return Promise.resolve()
    }
  }
  const pump = (blocks: number): void => {
    for (let block = 0; block < blocks; block++) {
      for (const processor of processors) {
        if (processor.context.state !== 'running') continue
        const input = nodes.find(node => node.edges.has(processor))
        const level = nodes.filter(node => input !== undefined && node.edges.has(input)).reduce((sum, node) => sum + node.level, 0)
        const data = new Float32Array(4096).fill(level)
        processor.onaudioprocess?.({ inputBuffer: { length: 4096, numberOfChannels: 2, getChannelData: () => data } })
      }
    }
  }
  return { AudioNode, AudioDestinationNode, AudioContext, pump }
}

interface Capture {
  sampleRate: number
  data: string
  contexts: number
  running: number
  suspended: number
  media: number
}

function page(media: unknown[] = [], sampleRate = 48000) {
  const audio = webAudio(sampleRate)
  const window: Record<string, unknown> = {
    AudioNode: audio.AudioNode,
    AudioDestinationNode: audio.AudioDestinationNode,
    AudioContext: audio.AudioContext,
    document: { querySelectorAll: () => media },
    btoa: (text: string) => Buffer.from(text, 'latin1').toString('base64'),
    setTimeout,
  }
  window.window = window
  runInNewContext(AUDIO_TAP_SCRIPT, window)
  const tap = window.__taAudio as { capture(ms: number): Promise<Capture> } | undefined
  return { window, tap, ...audio }
}

function samples(capture: Capture): Float32Array {
  const bytes = Buffer.from(capture.data, 'base64')
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
}

describe('audio tap script', () => {
  it('hears a node connected to the destination and nothing else', async () => {
    const { tap, AudioContext, pump } = page()
    const ctx = new AudioContext()
    const loud = ctx.createOscillator(0.5)
    loud.connect(ctx.destination)
    ctx.createOscillator(0.9).connect(ctx.createGain())
    const pending = (tap as NonNullable<typeof tap>).capture(100)
    pump(2)
    const capture = await pending
    expect(capture).toMatchObject({ sampleRate: 48000, contexts: 1, running: 1, suspended: 0, media: 0 })
    const heard = samples(capture)
    expect(heard).toHaveLength(4800)
    expect(heard[0]).toBe(0.5)
    expect(heard[4799]).toBe(0.5)
  })

  it('is silent behind a page gain at zero and after a disconnect', async () => {
    const { tap, AudioContext, pump } = page()
    const ctx = new AudioContext()
    const master = ctx.createGain()
    master.connect(ctx.destination)
    ctx.createOscillator(0.5).connect(master)
    const direct = ctx.createOscillator(0.3)
    direct.connect(ctx.destination)
    direct.disconnect(ctx.destination)
    const other = ctx.createOscillator(0.2)
    other.connect(ctx.destination)
    other.disconnect()
    const third = ctx.createOscillator(0.4)
    third.connect(ctx.destination)
    third.disconnect(0)
    ctx.createOscillator(0.6).disconnect()
    const pending = (tap as NonNullable<typeof tap>).capture(50)
    pump(1)
    expect(Math.max(...samples(await pending))).toBe(0)
  })

  it('counts suspended contexts, mixes rates, and returns silence with no source', async () => {
    const { tap, AudioContext, pump } = page()
    const fast = new AudioContext(48000)
    fast.createOscillator(0.25).connect(fast.destination)
    const slow = new AudioContext(24000)
    slow.createOscillator(0.25).connect(slow.destination)
    const sleeping = new AudioContext()
    sleeping.state = 'suspended'
    sleeping.createOscillator(1).connect(sleeping.destination)
    const pending = (tap as NonNullable<typeof tap>).capture(20)
    pump(1)
    const capture = await pending
    expect(capture).toMatchObject({ sampleRate: 48000, contexts: 3, running: 2, suspended: 1 })
    expect(samples(capture)[10]).toBeCloseTo(0.5)
    expect(samples(capture)[959]).toBeCloseTo(0.5)

    const empty = page()
    const quiet = await (empty.tap as NonNullable<typeof tap>).capture(10)
    expect(quiet.sampleRate).toBe(48000)
    expect(Math.max(...samples(quiet))).toBe(0)
  })

  it('records playing media elements the page did not route into Web Audio', async () => {
    const element = (over: Record<string, unknown> = {}) => ({ paused: false, muted: false, volume: 1, captureStream: () => ({}), ...over })
    const routedElement = element()
    const media = [
      element(), element({ paused: true }), element({ muted: true }), element({ volume: 0 }),
      routedElement, element({ captureStream: undefined }),
    ]
    const { tap, AudioContext, pump } = page(media)
    new AudioContext().createMediaElementSource(routedElement)
    const pending = (tap as NonNullable<typeof tap>).capture(20)
    pump(1)
    const capture = await pending
    expect(capture).toMatchObject({ contexts: 0, media: 1 })
    expect(samples(capture)[0]).toBe(0.25)
  })

  it('still hears an element that only the viewer muted, but not one the page muted itself', async () => {
    const element = (prev: string | null) => ({
      paused: false, muted: true, volume: 1, captureStream: () => ({}),
      getAttribute: (name: string) => (name === 'data-ta-prev-muted' ? prev : null),
    })
    const { tap, pump } = page([element('0'), element('1'), element(null)])
    const pending = (tap as NonNullable<typeof tap>).capture(20)
    pump(1)
    expect(await pending).toMatchObject({ contexts: 0, media: 1 })
  })

  it('silences the speakers for the viewer while the capture keeps hearing the page', async () => {
    const { window, tap, AudioContext, pump } = page()
    const controls = window.__taAudio as { setMuted(muted: boolean): void }
    const ctx = new AudioContext()
    const note = ctx.createOscillator(0.5)
    note.connect(ctx.destination)
    // The node reaches the speakers only through the tap's output gain.
    expect([...note.edges]).not.toContain(ctx.destination)
    const speaker = [...note.edges].find(node => [...node.edges].includes(ctx.destination)) as unknown as { gain: { value: number } }
    expect(speaker.gain.value).toBe(1)
    controls.setMuted(true)
    expect(speaker.gain.value).toBe(0)
    const pending = (tap as NonNullable<typeof tap>).capture(20)
    pump(1)
    expect(samples(await pending)[0]).toBe(0.5)
    const later = new AudioContext()
    const second = later.createOscillator(0.1)
    second.connect(later.destination)
    const gains = [...second.edges] as unknown as Array<{ gain?: { value: number } }>
    expect(gains.some(node => node.gain?.value === 0)).toBe(true)
    controls.setMuted(false)
    expect(speaker.gain.value).toBe(1)
  })

  it('installs once and does nothing without Web Audio', () => {
    const first = page()
    runInNewContext(AUDIO_TAP_SCRIPT, first.window)
    expect(first.window.__taAudio).toBe(first.tap)
    const bare: Record<string, unknown> = {}
    bare.window = bare
    runInNewContext(AUDIO_TAP_SCRIPT, bare)
    expect(bare.__taAudio).toBeUndefined()
  })
})
