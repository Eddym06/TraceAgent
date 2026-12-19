// @vitest-environment jsdom
/** Video Blob ownership, media types, native playback, and failure states. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { VideoBody, videoMediaType, type VideoBodyProps } from '../src/client/video/VideoBody.tsx'
import { en } from '../src/client/video/locales.ts'

const translations: ReadonlyMap<string, string> = new Map(Object.entries(en))
let createDescriptor: PropertyDescriptor | undefined
let revokeDescriptor: PropertyDescriptor | undefined
const create = vi.fn<(blob: Blob) => string>()
const revoke = vi.fn<(url: string) => void>()

beforeEach(() => {
  createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
  revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
  create.mockReset().mockImplementation(() => `blob:https://preview.invalid/${create.mock.calls.length}`)
  revoke.mockReset()
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
})

afterEach(() => {
  try { cleanup() } finally {
    if (createDescriptor === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
    else Object.defineProperty(URL, 'createObjectURL', createDescriptor)
    if (revokeDescriptor === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
    else Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor)
  }
})

function props(path = 'clip.mp4', data: Uint8Array<ArrayBuffer> = new Uint8Array([1, 2, 3])): VideoBodyProps {
  return {
    resourceAddress: `ta-resource://file/session/video/${path}`,
    content: { kind: 'bytes', data },
    wrap: false,
    sessionId: 'video' as SessionId,
    useTabInfo: () => ({ tab: { signal: new AbortController().signal } }),
    useResource: () => ({ value: undefined }),
    t: (key, params) => {
      const value = translations.get(key) ?? key
      return params === undefined ? value : value.replace('{name}', String(params.name))
    },
  } as VideoBodyProps
}

/** The player element, which has no implicit ARIA role. */
function player(): HTMLVideoElement {
  const element = document.querySelector('video')
  if (element === null) throw new Error('no video element')
  return element
}

describe('VideoBody', () => {
  it.each([
    ['mp4', 'video/mp4'],
    ['m4v', 'video/mp4'],
    ['webm', 'video/webm'],
    ['ogv', 'video/ogg'],
    ['mov', 'video/quicktime'],
  ] as const)('assigns .%s bytes the %s Blob media type', async (extension, mediaType) => {
    const view = render(<VideoBody {...props(`clip.${extension}`)} />)
    await screen.findByLabelText(`Video preview: clip.${extension}`)
    expect(create.mock.calls[0]?.[0].type).toBe(mediaType)
    expect(player().getAttribute('src')).toBe('blob:https://preview.invalid/1')
    view.unmount()
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:https://preview.invalid/1')
  })

  it('shows native controls once the metadata is read', async () => {
    render(<VideoBody {...props('demo.webm')} />)
    await screen.findByLabelText('Video preview: demo.webm')
    const video = player()
    expect(video.hasAttribute('controls')).toBe(true)
    expect(video.getAttribute('preload')).toBe('metadata')
    expect(video.hasAttribute('hidden')).toBe(true)
    expect(screen.getByRole('status')).toBeTruthy()
    fireEvent.loadedMetadata(video)
    expect(video.hasAttribute('hidden')).toBe(false)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('revokes replaced bytes and reports playback and Blob creation failures', async () => {
    const view = render(<VideoBody {...props()} />)
    await screen.findByLabelText('Video preview: clip.mp4')
    fireEvent.error(player())
    expect(screen.getByRole('alert').textContent).toBe(en.failed)
    view.rerender(<VideoBody {...props('clip.mp4', new Uint8Array([4, 5, 6]))} />)
    await screen.findByLabelText('Video preview: clip.mp4')
    expect(revoke).toHaveBeenCalledWith('blob:https://preview.invalid/1')
    create.mockImplementationOnce(() => { throw new Error('Blob unavailable') })
    view.rerender(<VideoBody {...props('changed.mp4', new Uint8Array([7]))} />)
    expect((await screen.findByRole('alert')).textContent).toBe(en.failed)
    view.unmount()
    expect(revoke).toHaveBeenCalledWith('blob:https://preview.invalid/2')
  })

  it('rejects text delivery and an unregistered suffix without creating a Blob', () => {
    const view = render(<VideoBody {...props()} content={{ kind: 'text', text: 'plain', pages: [], eof: true }} />)
    expect(screen.getByRole('alert').textContent).toBe(en.unsupported)
    view.rerender(<VideoBody {...props('clip.unknown')} />)
    expect(screen.getByRole('alert').textContent).toBe(en.unsupported)
    expect(create).not.toHaveBeenCalled()
  })

  it('matches media types case-insensitively on decoded path suffixes', () => {
    expect(videoMediaType('folder/CLIP.MOV')).toBe('video/quicktime')
    expect(videoMediaType('folder/no-extension')).toBeUndefined()
    expect(videoMediaType('folder/clip.avi')).toBeUndefined()
  })
})
