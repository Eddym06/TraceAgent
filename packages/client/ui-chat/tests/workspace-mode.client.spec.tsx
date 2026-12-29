// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/en.ts'
import { WorkspacePill, type StatsPillsProps } from '../src/client/chat/StatsPills.tsx'
import { latestWorkspaceEntry, latestWorkspaceMode, workspaceModeOf } from '../src/client/chat/workspace-mode.ts'
import { en } from '../src/client/locale.ts'

const t: StatsPillsProps['t'] = makeTranslate(en, commonEn)

afterEach(cleanup)

type Start = Parameters<typeof workspaceModeOf>[0]['start']
type End = Parameters<typeof workspaceModeOf>[0]['end']

const start = (data: Record<string, unknown> | undefined): Start => ({ type: 'turn/start', data } as unknown as Start)
const end = (reasons?: string[]): End => ({ type: 'turn/end', data: { nonRewindableReasons: reasons } } as unknown as End)

describe('workspaceModeOf', () => {
  it('reads an isolated, rewindable turn', () => {
    expect(workspaceModeOf({ start: start({ turn: 1, rewindable: true, checkpointManifestId: 'm' }), end: undefined })).toEqual({ kind: 'isolated' })
  })

  it.each(['workspace-too-large', 'isolation-disabled'] as const)('reads a turn run in place because of %s', (reason) => {
    expect(workspaceModeOf({ start: start({ turn: 1, rewindable: false, nonRewindableReasons: [reason] }), end: undefined }))
      .toEqual({ kind: 'in-place', reason })
  })

  it('reads a copy whose checkpoint is incomplete, from the start or from the end of the turn', () => {
    expect(workspaceModeOf({ start: start({ turn: 1, rewindable: false, nonRewindableReasons: ['capture-failed'] }), end: undefined }))
      .toEqual({ kind: 'limited', reason: 'capture-failed' })
    expect(workspaceModeOf({ start: start({ turn: 1, rewindable: true, checkpointManifestId: 'm' }), end: end(['node-modules-excluded']) }))
      .toEqual({ kind: 'limited', reason: 'node-modules-excluded' })
    expect(workspaceModeOf({ start: start({ turn: 1, rewindable: false }), end: undefined })).toEqual({ kind: 'limited', reason: 'unknown' })
  })

  it('says nothing for an in-place turn copied from another session, but keeps an isolated one', () => {
    const inPlace = start({ turn: 1, rewindable: false, nonRewindableReasons: ['isolation-disabled'], undo: { journalTurn: 1, state: 'tracking' } })
    expect(workspaceModeOf({ start: inPlace, end: undefined, inherited: true })).toBeNull()
    expect(workspaceModeOf({ start: start({ turn: 1, rewindable: true, checkpointManifestId: 'm' }), end: undefined, inherited: true }))
      .toEqual({ kind: 'isolated' })
  })

  it('says nothing for a session without a workspace or a log that carries no workspace facts', () => {
    expect(workspaceModeOf({ start: start({ turn: 1, rewindable: false, nonRewindableReasons: ['workspace-not-configured'] }), end: undefined })).toBeNull()
    expect(workspaceModeOf({ start: start({ turn: 1 }), end: undefined })).toBeNull()
    expect(workspaceModeOf({ start: start(undefined), end: undefined })).toBeNull()
    expect(workspaceModeOf({ start: undefined, end: undefined })).toBeNull()
  })
})

describe('latestWorkspaceMode', () => {
  const turns = new Map<number, { start: Start; end: End }>([
    [1, { start: start({ turn: 1, rewindable: true, checkpointManifestId: 'a' }), end: undefined }],
    [2, { start: start({ turn: 2, rewindable: false, nonRewindableReasons: ['workspace-too-large'] }), end: undefined }],
    [3, { start: start({ turn: 3, rewindable: false, nonRewindableReasons: ['workspace-not-configured'] }), end: undefined }],
  ])

  it('takes the newest turn that states a mode, skipping turns that state none', () => {
    expect(latestWorkspaceMode([1, 2, 3], turns)).toEqual({ kind: 'in-place', reason: 'workspace-too-large' })
    expect(latestWorkspaceMode([1], turns)).toEqual({ kind: 'isolated' })
  })

  it('returns null for an empty timeline or turns that are not indexed', () => {
    expect(latestWorkspaceMode([], turns)).toBeNull()
    expect(latestWorkspaceMode([9], turns)).toBeNull()
  })

  it('names the turn the mode came from, so an undo of that turn is observable', () => {
    expect(latestWorkspaceEntry([1, 2, 3], turns)).toEqual({
      turn: 2,
      mode: { kind: 'in-place', reason: 'workspace-too-large' },
    })
    expect(latestWorkspaceEntry([], turns)).toBeNull()
  })
})

describe('WorkspacePill', () => {
  it.each([
    [{ kind: 'isolated' }, 'Isolated copy', 'can be rewound'],
    [{ kind: 'in-place', reason: 'workspace-too-large' }, 'In place', 'edited the workspace directly'],
    [{ kind: 'limited', reason: 'capture-failed' }, 'No rewind', 'checkpoint is incomplete'],
  ] as const)('states %o with its reason for assistive technology', (mode, label, hint) => {
    const view = render(<WorkspacePill mode={mode} t={t} />)
    const pill = view.container.querySelector('[data-workspace-mode]') as HTMLElement
    expect(pill.dataset.workspaceMode).toBe(mode.kind)
    expect(pill.textContent).toBe(label)
    expect(pill.getAttribute('aria-label')).toContain(hint)
    expect(pill.getAttribute('title')).toContain(hint)
  })

  it('replaces the undoable reading once this tab undid the turn', () => {
    const view = render(<WorkspacePill mode={{ kind: 'in-place', reason: 'workspace-too-large' }} undone t={t} />)
    const pill = view.container.querySelector('[data-workspace-mode]') as HTMLElement
    expect(pill.textContent).toBe('In place · undone')
    expect(pill.getAttribute('aria-label')).toContain('changes were undone')
  })
})
