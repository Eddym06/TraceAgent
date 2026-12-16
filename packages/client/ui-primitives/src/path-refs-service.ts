/**
 * What the page may ask the Host about paths it sees in a conversation: whether each is a file, a folder, or not
 * there, and to show one in the operating system's file manager. The owner (the open-in-app plugin, which talks to
 * the Host) installs the service; with none installed, paths in messages stay plain text.
 *
 * Answers are cached per path for the life of the service, and the questions asked in one tick travel as one
 * request, so a message with a dozen paths costs a single round trip.
 */
import { useEffect, useSyncExternalStore } from 'react'

/** What a path is on disk; `null` when it does not exist or cannot be read. */
export type PathKind = 'file' | 'directory' | null

/** The Host-facing half, installed by the plugin that can reach the Host. */
export interface PathRefsService {
  /** Whether each of up to 64 absolute paths is a file, a directory, or missing. */
  stat(paths: readonly string[]): Promise<Readonly<Record<string, PathKind>>>
  /** Show a path in the file manager; resolves `true` when it opened. */
  reveal(path: string): Promise<boolean>
}

/** The most paths one request may carry; the Host refuses more. */
const BATCH_LIMIT = 64

let service: PathRefsService | undefined
const kinds = new Map<string, PathKind>()
const asked = new Set<string>()
const listeners = new Set<() => void>()
let queue: string[] = []
let version = 0

function changed(): void {
  version += 1
  for (const listener of listeners) listener()
}

/**
 * Install (or with `undefined`, remove) the service. Everything learned from a previous service is forgotten.
 * @param next - the service, or `undefined` for none.
 * @returns a disposer that removes it again.
 */
export function setPathRefsService(next: PathRefsService | undefined): () => void {
  service = next
  kinds.clear()
  asked.clear()
  queue = []
  changed()
  return () => { if (service === next) setPathRefsService(undefined) }
}

async function flush(): Promise<void> {
  const current = service
  const batch = queue.splice(0)
  if (current === undefined || batch.length === 0) return
  for (let offset = 0; offset < batch.length; offset += BATCH_LIMIT) {
    const slice = batch.slice(offset, offset + BATCH_LIMIT)
    let answers: Readonly<Record<string, PathKind>> = {}
    try {
      answers = await current.stat(slice)
    } catch {
      // A failed read leaves each path unknown, which reads as missing: plain text, never a broken link.
    }
    if (service !== current) return
    for (const path of slice) kinds.set(path, answers[path] ?? null)
  }
  changed()
}

function request(path: string): void {
  if (asked.has(path)) return
  asked.add(path)
  if (queue.length === 0) queueMicrotask(() => { void flush() })
  queue.push(path)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * The installed service, re-read when one is installed or removed.
 * @returns the installed service, re-read when one is installed or removed.
 */
export function usePathRefsService(): PathRefsService | undefined {
  useSyncExternalStore(subscribe, () => version)
  return service
}

/**
 * What the Host says a path is, asking once per path.
 * @param path - an absolute path.
 * @returns `'pending'` until the Host has answered, then the kind or `null`.
 */
export function usePathKind(path: string): PathKind | 'pending' {
  const active = usePathRefsService() !== undefined
  useEffect(() => { if (active) request(path) }, [active, path])
  return useSyncExternalStore(subscribe, () => (kinds.has(path) ? kinds.get(path) as PathKind : 'pending'))
}
