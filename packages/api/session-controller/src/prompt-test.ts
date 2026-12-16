import type { SessionEvent, SessionId } from '@eddym06/traceagent-session'
import { RemoteError } from '@eddym06/traceagent-typert-protocol'
import type { SessionRequestId, SessionPromptTestValue } from './types.ts'

/** Correlates one accepted user prompt with the exact completed Agent turn. */
export class SessionPromptTurnWaiter {
  /** Resolves with the turn's reply once the prompt test finishes. */
  readonly result: Promise<SessionPromptTestValue>
  private activeTurn: number | undefined
  private activeRewindable = false
  private activeManifestId: string | undefined
  private targetTurn: number | undefined
  private readonly response: string[] = []
  private timer: ReturnType<typeof setTimeout>
  private resolveResult!: (value: SessionPromptTestValue) => void
  private rejectResult!: (error: unknown) => void
  private settled = false

  /** @param sessionId - session expected to produce the prompt events.
   * @param requestId - durable rpcId assigned to the user prompt.
   * @param timeoutMs - maximum wait for the matching turn/end event.
   */
  constructor(
    private readonly sessionId: SessionId,
    private readonly requestId: SessionRequestId,
    timeoutMs: number,
  ) {
    this.result = new Promise((resolve, reject) => {
      this.resolveResult = resolve
      this.rejectResult = reject
    })
    this.timer = setTimeout(() => {
      this.finish({ error: new RemoteError(
        'session/prompt-timeout',
        `session prompt did not finish within ${String(timeoutMs)} ms`,
        { sessionId, timeoutMs },
      ) })
    }, timeoutMs)
  }

  /**
   * Consume one event, resolving only after the matching user message's turn ends.
   * @param sessionId - session the call is about.
   * @param event - session event to consume.
   */
  observe(sessionId: SessionId, event: SessionEvent): void {
    if (this.settled || sessionId !== this.sessionId) return
    if (event.type === 'turn/start') {
      this.activeTurn = event.data.turn
      this.activeRewindable = event.data.rewindable === true
      this.activeManifestId = event.data.checkpointManifestId
      return
    }
    if (event.type === 'user/message') {
      const source = event.data.source
      if (source.kind === 'user' && 'rpcId' in source && source.rpcId === this.requestId) {
        this.targetTurn = this.activeTurn
        this.response.length = 0
      }
      return
    }
    if (this.targetTurn === undefined) return
    if (event.type === 'assistant/message' && event.data.turn === this.targetTurn) {
      for (const block of event.data.message.content) {
        if (block.type === 'text' && block.text !== '') this.response.push(block.text)
      }
      return
    }
    if (event.type === 'turn/end' && event.data.turn === this.targetTurn) {
      this.finish({ value: {
        turn: this.targetTurn,
        response: this.response.join('\n'),
        rewindable: this.activeRewindable,
        ...(this.activeManifestId === undefined ? {} : { manifestId: this.activeManifestId }),
      } })
    }
  }

  /**
   * Release the timer after prompt admission fails.
   * @param error - failure that ended the work.
   */
  dispose(error: unknown = new Error('session prompt waiter was disposed')): void {
    this.finish({ error })
  }

  private finish(result: { readonly value: SessionPromptTestValue } | { readonly error: unknown }): void {
    if (this.settled) return
    this.settled = true
    clearTimeout(this.timer)
    if ('error' in result) this.rejectResult(result.error)
    else this.resolveResult(result.value)
  }
}
