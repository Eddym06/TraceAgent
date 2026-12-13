/**
 * Session undo command: every rejection and the request fields it forwards to
 * the workspace undo service.
 */

import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@eddym06/cordis'
import { SessionQueryError, type SessionObservation } from '@eddym06/traceagent-session-query'
import type { SessionEvent, SessionId } from '@eddym06/traceagent-session'
import {
  UndoApplyError, UndoUnavailableError,
} from '@eddym06/traceagent-workspace-change-journal'
import type {
  UndoTurnsReport, WorkspaceUndoTimeline,
} from '@eddym06/traceagent-workspace-change-journal'
import { SessionCommandController } from '../src/commands.ts'
import type { ApiSessionAgentController } from '../src/agent.ts'

const sessionId = 's1' as SessionId

const report: UndoTurnsReport = {
  applied: [{ path: 'a.txt', action: 'restored' }],
  conflicts: [],
  skipped: 0,
  modeRestored: false,
  dryRun: false,
}

function observation(inPlace: boolean): SessionObservation {
  return {
    events: inPlace
      ? [{ type: 'turn/start', data: { undo: { state: 'tracking' } } } as unknown as SessionEvent]
      : [],
    [Symbol.dispose]() {},
  } as unknown as SessionObservation
}

function controller(options: {
  readonly undo?: {
    readonly undo: (request: unknown) => Promise<UndoTurnsReport>
    readonly redo?: (sessionId: string) => Promise<UndoTurnsReport>
    readonly timeline?: (sessionId: string) => Promise<WorkspaceUndoTimeline>
  }
  readonly observe?: () => Promise<SessionObservation>
} = {}) {
  const ctx = {
    get: (name: string) => name === 'workspaceUndo' ? options.undo : undefined,
    sessionQuery: { observeSession: options.observe ?? (async () => observation(true)) },
  } as unknown as Context
  return new SessionCommandController(ctx, {} as ApiSessionAgentController, '/workspace')
}

describe('session undoTurns command', () => {
  it('rejects a turn that is not a positive safe integer', async () => {
    const commands = controller()
    await expect(commands.undoTurns({ sessionId, fromTurn: 0 }))
      .rejects.toMatchObject({ code: 'gateway/bad-request' })
    await expect(commands.undoTurns({ sessionId, fromTurn: 1.5 }))
      .rejects.toMatchObject({ code: 'gateway/bad-request' })
  })

  it('rejects when the deployment mounts no undo service', async () => {
    const commands = controller()
    await expect(commands.undoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({
        code: 'session/undo-unavailable',
        details: { sessionId: 's1', reason: 'not-in-place' },
      })
  })

  it('maps a missing session and an unrelated observation failure', async () => {
    const missing = controller({
      undo: { undo: async () => report },
      observe: async () => { throw new SessionQueryError('gone', 'SESSION_QUERY_SESSION_NOT_FOUND') },
    })
    await expect(missing.undoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/not-found', details: { sessionId: 's1' } })

    const broken = controller({
      undo: { undo: async () => report },
      observe: async () => { throw new Error('disk offline') },
    })
    await expect(broken.undoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({ code: 'gateway/internal' })
  })

  it('rejects a session that never ran a turn in place', async () => {
    const commands = controller({
      undo: { undo: async () => report },
      observe: async () => observation(false),
    })
    await expect(commands.undoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({
        code: 'session/undo-unavailable',
        details: { sessionId: 's1', reason: 'not-in-place' },
      })
  })

  it('forwards the whole selection and omits absent switches', async () => {
    const undo = vi.fn(async () => report)
    const commands = controller({ undo: { undo } })

    await commands.undoTurns({
      sessionId,
      fromTurn: 2,
      paths: ['a.txt'],
      dryRun: true,
      force: true,
      partial: true,
      allowLimited: true,
      retryConflicts: true,
    })
    expect(undo).toHaveBeenLastCalledWith({
      sessionId: 's1',
      fromTurn: 2,
      paths: ['a.txt'],
      dryRun: true,
      force: true,
      partial: true,
      allowLimited: true,
      retryConflicts: true,
    })

    await commands.undoTurns({ sessionId, fromTurn: 1 })
    expect(undo).toHaveBeenLastCalledWith({ sessionId: 's1', fromTurn: 1 })
  })

  it('maps an unavailable turn, a failed restore, and an unexpected failure', async () => {
    const unavailable = controller({
      undo: { undo: async () => { throw new UndoUnavailableError('s1', 'turn-not-recorded') } },
    })
    await expect(unavailable.undoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({
        code: 'session/undo-unavailable',
        details: { sessionId: 's1', reason: 'turn-not-recorded' },
      })

    const failed = controller({
      undo: { undo: async () => { throw new UndoApplyError('s1', ['a.txt'], [], new Error('denied')) } },
    })
    await expect(failed.undoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({
        code: 'session/undo-failed',
        details: { sessionId: 's1', failed: ['a.txt'] },
      })

    const broken = controller({
      undo: { undo: async () => { throw new Error('backend down') } },
    })
    await expect(broken.undoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({ code: 'gateway/internal' })
  })
})

describe('session redo and timeline commands', () => {
  it('reapplies the newest undone turn', async () => {
    const redo = vi.fn(async () => report)
    const commands = controller({ undo: { undo: vi.fn(async () => report), redo } })
    await expect(commands.redoTurns({ sessionId, fromTurn: 1 })).resolves.toBe(report)
    expect(redo).toHaveBeenCalledWith('s1')
  })

  it('reads the restoration timeline', async () => {
    const timeline = vi.fn(async () => ({ turns: [], restorations: [] }))
    const commands = controller({ undo: { undo: vi.fn(async () => report), timeline } })
    await expect(commands.undoTimeline({ sessionId, fromTurn: 1 }))
      .resolves.toEqual({ turns: [], restorations: [] })
    expect(timeline).toHaveBeenCalledWith('s1')
  })

  it('shares the in-place guard with the undo command', async () => {
    const redo = vi.fn(async () => report)
    const timeline = vi.fn(async () => ({ turns: [], restorations: [] }))
    const unmounted = controller()
    await expect(unmounted.redoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/undo-unavailable', details: { reason: 'not-in-place' } })
    await expect(unmounted.undoTimeline({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/undo-unavailable', details: { reason: 'not-in-place' } })

    const notInPlace = controller({
      undo: { undo: vi.fn(async () => report), redo, timeline },
      observe: async () => observation(false),
    })
    await expect(notInPlace.redoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/undo-unavailable', details: { reason: 'not-in-place' } })
    await expect(notInPlace.undoTimeline({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/undo-unavailable', details: { reason: 'not-in-place' } })
    expect(redo).not.toHaveBeenCalled()
    expect(timeline).not.toHaveBeenCalled()

    const missing = controller({
      undo: { undo: vi.fn(async () => report), redo, timeline },
      observe: async () => { throw new SessionQueryError('gone', 'SESSION_QUERY_SESSION_NOT_FOUND') },
    })
    await expect(missing.redoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/not-found' })
    await expect(missing.undoTimeline({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/not-found' })
  })

  it('maps every redo and timeline rejection', async () => {
    const unavailable = controller({
      undo: {
        undo: vi.fn(async () => report),
        redo: async () => { throw new UndoUnavailableError('s1', 'nothing-to-redo') },
        timeline: async () => { throw new UndoUnavailableError('s1', 'nothing-to-redo') },
      },
    })
    await expect(unavailable.redoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({
        code: 'session/undo-unavailable',
        details: { sessionId: 's1', reason: 'nothing-to-redo' },
      })
    await expect(unavailable.undoTimeline({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({
        code: 'session/undo-unavailable',
        details: { sessionId: 's1', reason: 'nothing-to-redo' },
      })

    const failed = controller({
      undo: {
        undo: vi.fn(async () => report),
        redo: async () => { throw new UndoApplyError('s1', ['a.txt'], [], new Error('denied')) },
        timeline: async () => { throw new UndoApplyError('s1', ['a.txt'], [], new Error('denied')) },
      },
    })
    await expect(failed.redoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/undo-failed', details: { failed: ['a.txt'] } })
    await expect(failed.undoTimeline({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/undo-failed', details: { failed: ['a.txt'] } })

    const redoBroken = controller({
      undo: {
        undo: vi.fn(async () => report),
        redo: async () => { throw new Error('backend down') },
      },
    })
    await expect(redoBroken.redoTurns({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({
        code: 'gateway/internal',
        message: 'redo failed for session "s1": Error: backend down',
      })

    const timelineBroken = controller({
      undo: {
        undo: vi.fn(async () => report),
        timeline: async () => { throw new Error('backend down') },
      },
    })
    await expect(timelineBroken.undoTimeline({ sessionId, fromTurn: 1 }))
      .rejects.toMatchObject({
        code: 'gateway/internal',
        message: 'timeline failed for session "s1": Error: backend down',
      })
  })
})

describe('session fork rewinding to an in-place turn', () => {
  const inPlaceTurn = (undo: Record<string, unknown>): SessionObservation => ({
    events: [{ seq: 0, type: 'turn/start', data: { turn: 1, rewindable: false, undo } } as unknown as SessionEvent],
    [Symbol.dispose]() {},
  }) as unknown as SessionObservation

  const timelineOf = (...turns: Array<{ turn: number; undone?: boolean }>): WorkspaceUndoTimeline => ({
    turns: turns.map(entry => entry.undone === true
      ? { turn: entry.turn, undone: {} as never }
      : { turn: entry.turn }),
    restorations: [],
  })

  it('refuses while a journaled turn from there on still has its file changes applied', async () => {
    const commands = controller({
      undo: { undo: vi.fn(async () => report), timeline: async () => timelineOf({ turn: 2, undone: true }, { turn: 3 }) },
      observe: async () => inPlaceTurn({ state: 'tracking', journalTurn: 2 }),
    })
    await expect(commands.fork({ sessionId, rewindTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/fork-unavailable', message: 'undo the file changes of this turn and the turns after it before rewinding the conversation' })
  })

  it('refuses a conversation rewind after an undo left unresolved file conflicts', async () => {
    const commands = controller({
      undo: {
        undo: vi.fn(async () => report),
        timeline: async () => ({ turns: [{ turn: 1, undone: { at: 1, mode: 'partial', conflicts: ['file.txt'] } }], restorations: [] }),
      },
      observe: async () => inPlaceTurn({ state: 'tracking', journalTurn: 1 }),
    })
    await expect(commands.fork({ sessionId, rewindTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/fork-unavailable' })
  })

  it('counts from the first journal turn when the turn names none', async () => {
    const commands = controller({
      undo: { undo: vi.fn(async () => report), timeline: async () => timelineOf({ turn: 1 }) },
      observe: async () => inPlaceTurn({ state: 'tracking' }),
    })
    await expect(commands.fork({ sessionId, rewindTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/fork-unavailable', message: 'undo the file changes of this turn and the turns after it before rewinding the conversation' })
  })

  /** Drive the check a rewinding prompt runs, over a bare idle Agent whose log holds `events`. */
  const rewindable = (commands: unknown, events: unknown[], turn: number, keepFiles = false, status = 'idle') => {
    const host = commands as {
      ctx: { sessionQuery: { observeSession: unknown } }
      assertRewindable: (agent: unknown, turn: number, keepFiles: boolean) => Promise<number>
    }
    host.ctx.sessionQuery.observeSession = async () => ({ events, [Symbol.dispose]() {} })
    return host.assertRewindable({ status, inbox: { nextTurn: [], nextStep: [] }, session: { id: sessionId } }, turn, keepFiles)
  }
  const turnStart = (seq: number, turn: number, data: Record<string, unknown> = {}) => ({ seq, type: 'turn/start', data: { turn, rewindable: false, ...data } })
  const prompt = (seq: number) => ({ seq, type: 'user/message', data: {}, surfaceOp: 'append' })

  it('runs a turn again once its files are undone, or at once when the user keeps them', async () => {
    const events = [turnStart(0, 1, { undo: { state: 'tracking', journalTurn: 1 } }), prompt(1)]
    const applied = controller({ undo: { undo: vi.fn(async () => report), timeline: async () => timelineOf({ turn: 1 }) } })
    await expect(rewindable(applied, events, 1)).rejects.toMatchObject({ code: 'session/fork-unavailable' })
    await expect(rewindable(applied, events, 1, true)).resolves.toBe(1)
    const undone = controller({ undo: { undo: vi.fn(async () => report), timeline: async () => timelineOf({ turn: 1, undone: true }) } })
    await expect(rewindable(undone, [turnStart(0, 1), prompt(1)], 1)).resolves.toBe(1)
  })

  it('refuses to run again while busy, for an unknown turn, past a summary, or on an isolated copy', async () => {
    const commands = controller({})
    await expect(rewindable(commands, [turnStart(0, 1)], 1, false, 'running')).rejects.toMatchObject({ code: 'session/agent-busy' })
    await expect(rewindable(commands, [turnStart(0, 1)], 4)).rejects.toMatchObject({ message: 'that turn does not exist' })
    const summary = { seq: 5, type: 'user/message', data: {}, surfaceOp: { op: 'replace', startSeq: 1, endSeq: 4 } }
    await expect(rewindable(commands, [turnStart(3, 2), summary], 2)).rejects.toMatchObject({ code: 'session/fork-unavailable' })
    await expect(rewindable(commands, [turnStart(0, 1, { rewindable: true })], 1)).rejects.toMatchObject({ code: 'session/fork-unavailable' })
  })

  it('refuses when the deployment journals nothing', async () => {
    const commands = controller({ observe: async () => inPlaceTurn({ state: 'tracking', journalTurn: 1 }) })
    await expect(commands.fork({ sessionId, rewindTurn: 1 }))
      .rejects.toMatchObject({ code: 'session/fork-unavailable', message: 'this deployment journals no in-place turn' })
  })
})
