/** One Blob URL per set of document bytes, shared by the image and video bodies. */
import { useEffect, useState } from 'react'

/** A Blob URL made from document bytes, or the failure to make one, tagged with the bytes and type it came from. */
type BlobSource =
  | {
    readonly kind: 'ready'
    readonly data: Uint8Array<ArrayBuffer>
    readonly mediaType: string
    readonly url: string
  }
  | { readonly kind: 'failed'; readonly data: Uint8Array<ArrayBuffer>; readonly mediaType: string }

/** What a body shows for its bytes: a status, or the Blob URL to play or draw. */
export type BlobState =
  | { readonly kind: 'unsupported' | 'loading' | 'failed' }
  | { readonly kind: 'ready'; readonly url: string }

/**
 * Make a Blob URL for document bytes and revoke it when the bytes or the type change or the body unmounts.
 * @param data - the document bytes, or undefined when the document is not bytes.
 * @param mediaType - the type the Blob gets, or undefined for an unsupported file.
 * @returns `unsupported` without bytes or a type, `loading` until the URL for these bytes exists,
 * `failed` when the browser could not make it, else the URL.
 */
export function useBlobUrl(
  data: Uint8Array<ArrayBuffer> | undefined,
  mediaType: string | undefined,
): BlobState {
  const [source, setSource] = useState<BlobSource>()
  useEffect(() => {
    if (data === undefined || mediaType === undefined) return
    let url: string | undefined
    try {
      url = URL.createObjectURL(new Blob([data], { type: mediaType }))
      setSource({ kind: 'ready', data, mediaType, url })
    } catch {
      setSource({ kind: 'failed', data, mediaType })
    }
    return () => {
      if (url !== undefined) URL.revokeObjectURL(url)
    }
  }, [data, mediaType])
  if (data === undefined || mediaType === undefined) return { kind: 'unsupported' }
  if (source?.data !== data || source.mediaType !== mediaType) return { kind: 'loading' }
  return source.kind === 'failed' ? { kind: 'failed' } : { kind: 'ready', url: source.url }
}
