import { describe, expect, it } from 'vitest'
import { releaseNotesFor } from '../src/release-notes.ts'

describe('release notes of an installed release', () => {
  it('stores the portal notes when they belong to the release', () => {
    expect(releaseNotesFor('0.2.1', { updateFile: 'UPDATEv0.2.1.md', updateVersion: '0.2.1', updateMarkdown: '# New' }))
      .toEqual({ file: 'UPDATEv0.2.1.md', version: '0.2.1', markdown: '# New' })
  })

  it.each([null, {}, { updateFile: 'UPDATEv0.1.9.md', updateVersion: '0.1.9', updateMarkdown: '# Old' }])(
    'never shows the notes of another release (%j)', (remote) => {
      expect(releaseNotesFor('0.2.0', remote))
        .toEqual({ file: 'UPDATEv0.2.0.md', version: '0.2.0', markdown: '# Novedades de TraceAgent v0.2.0\n' })
    })
})
