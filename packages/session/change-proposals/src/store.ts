/** Keeps the content and the pictures of proposals under the harness home, outside every project. */

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FileChange } from './edits.ts'
import type { ProposalCapture, ProposalId, ProposalSide, ProposalViewName } from './types.ts'

/** What applying a proposal needs, beside what the session log says about it. */
export interface ProposalContent {
  /** Project folder the proposal was made for. */
  readonly root: string
  /** Exact content of every file before and after. */
  readonly files: ReadonlyMap<string, FileChange>
}

/** A picture to keep. */
export interface StoredPicture {
  readonly side: ProposalSide
  readonly view: ProposalViewName
  readonly mediaType: ProposalCapture['mediaType']
  readonly image: Uint8Array
}

const CONTENT_FILE = 'proposal.json'
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg' } as const

/** The proposals of every session on this machine. */
export class ProposalStore {
  /** @param root - folder that holds one folder per session. */
  constructor(private readonly root: string) {}

  /** A session id may hold characters a file name cannot. */
  private folder(sessionId: string, id?: ProposalId): string {
    const session = join(this.root, createHash('sha256').update(sessionId).digest('hex').slice(0, 32))
    return id === undefined ? session : join(session, id)
  }

  /**
   * Keep a finished proposal.
   * @param sessionId - session it belongs to.
   * @param id - the proposal.
   * @param content - its files.
   * @param pictures - its pictures.
   */
  async save(sessionId: string, id: ProposalId, content: ProposalContent, pictures: readonly StoredPicture[]): Promise<void> {
    const folder = this.folder(sessionId, id)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await Promise.all(pictures.map(({ side, view, mediaType, image }) =>
      writeFile(join(folder, `${side}-${view}.${EXTENSIONS[mediaType]}`), image, { mode: 0o600 })))
    // The content file comes last and at once: a proposal without it does not exist.
    const staged = join(folder, `${CONTENT_FILE}.tmp`)
    await writeFile(staged, JSON.stringify({ root: content.root, files: [...content.files] }), { mode: 0o600 })
    await rename(staged, join(folder, CONTENT_FILE))
  }

  /**
   * Read the files of a proposal.
   * @param sessionId - session it belongs to.
   * @param id - the proposal.
   * @returns its content, or undefined when it is not kept here.
   */
  async content(sessionId: string, id: ProposalId): Promise<ProposalContent | undefined> {
    const text = await readFile(join(this.folder(sessionId, id), CONTENT_FILE), 'utf8').catch(missing)
    if (text === undefined) return undefined
    const { root, files } = JSON.parse(text) as { root: string; files: [string, FileChange][] }
    return { root, files: new Map(files) }
  }

  /**
   * Read one picture.
   * @param sessionId - session of the proposal.
   * @param id - the proposal.
   * @param side - version of the app.
   * @param view - screen.
   * @returns the picture, or undefined when it is not kept here.
   */
  async picture(sessionId: string, id: ProposalId, side: ProposalSide, view: ProposalViewName): Promise<ProposalCapture | undefined> {
    for (const mediaType of ['image/png', 'image/jpeg'] as const) {
      const image = await readFile(join(this.folder(sessionId, id), `${side}-${view}.${EXTENSIONS[mediaType]}`)).catch(missing)
      if (image !== undefined) return { mediaType, data: image.toString('base64') }
    }
    return undefined
  }

  /**
   * Forget a proposal.
   * @param sessionId - session it belongs to.
   * @param id - the proposal.
   */
  async remove(sessionId: string, id: ProposalId): Promise<void> {
    await rm(this.folder(sessionId, id), { recursive: true, force: true })
  }

  /**
   * Forget the proposals nobody touched for a while.
   * @param before - time in milliseconds; older proposals go.
   */
  async removeOlderThan(before: number): Promise<void> {
    for (const session of await readdir(this.root).catch(() => [])) {
      const folder = join(this.root, session)
      const names = await readdir(folder)
      let left = names.length
      for (const name of names) {
        const proposal = join(folder, name)
        if ((await stat(proposal)).mtimeMs >= before) continue
        await rm(proposal, { recursive: true, force: true })
        left -= 1
      }
      if (left === 0) await rm(folder, { recursive: true, force: true })
    }
  }
}

function missing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== 'ENOENT') throw error
  return undefined
}
