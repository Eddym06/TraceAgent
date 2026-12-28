/**
 * Session mailbox (`ctx.sessionMailbox`): delivers a message from the agent of one ordinary session to the agent of
 * another, opening the receiving session when needed.
 *
 * A message is stored before it is handed over and removed when the receiving session's log holds it. Closing the
 * app discards what an agent had not read yet, so what is still stored is handed over again at the next start.
 * @module @eddym06/traceagent-api-session-mailbox
 */

import type { Context } from '@eddym06/cordis'
import { Service } from '@eddym06/cordis'
import type { Agent } from '@eddym06/traceagent-agent'
import type {} from '@eddym06/traceagent-api-session-controller'
import { brandString } from '@eddym06/traceagent-brand'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { MessageId, UserMessage } from '@eddym06/traceagent-llm'
import type { SessionId } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-session-persistence'
import { defineDomain, domainTable } from '@eddym06/traceagent-storage-domain'
import type { Domain } from '@eddym06/traceagent-storage-domain'
import type {} from '@eddym06/traceagent-subagent'
import { z } from 'zod'

declare module '@eddym06/cordis' {
  interface Context {
    /** Durable delivery of messages between the agents of ordinary sessions. */
    sessionMailbox: SessionMailbox
  }
}

/** One message from an agent to the agent of another session. */
export interface SessionMail {
  /** Session whose agent wrote the message. */
  readonly from: SessionId
  /** Ordinary session that receives it. */
  readonly to: SessionId
  /** Title of the writing session, shown to the person who reads the receiving conversation. */
  readonly title: string
  /** What the receiving agent reads before the message: who writes and how to answer. */
  readonly introduction: string
  /** The message itself. */
  readonly text: string
}

const sessionId = z.string().transform(value => brandString<SessionId>(value))

const mailDomainSpec = defineDomain({
  name: 'session_mailbox',
  version: 1,
  tables: {
    pending: domainTable<MessageId, SessionMail>(z.object({
      from: sessionId, to: sessionId, title: z.string(), introduction: z.string(), text: z.string(),
    })),
  },
})

/** How long a discarded message waits before it counts as dropped by the user and not by a closing session. */
const DISPOSAL_GRACE_MS = 1000

/** The logged form of one message, without its identity. */
function letter({ from, title, introduction, text }: SessionMail) {
  return {
    content: [{ type: 'text' as const, text: introduction }, { type: 'text' as const, text }],
    source: { kind: 'agent-message' as const, form: 'relay' as const, senderSessionId: from, senderTitle: title },
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isPending(agent: Agent, id: MessageId): boolean {
  return [...agent.inbox.nextStep, ...agent.inbox.nextTurn].some(message => message.id === id)
}

/** Owner of the stored messages and of their delivery. */
export default class SessionMailbox extends Service {
  static inject = ['agents', 'sessionController', 'storageDomain']
  private domain!: Domain<typeof mailDomainSpec>

  constructor(ctx: Context) {
    super(ctx, 'sessionMailbox')
  }

  protected async [Service.init](): Promise<void> {
    const { ctx } = this
    this.domain = await ctx.storageDomain.open(mailDomainSpec)
    ctx.effect(() => () => this.domain.close(), 'session-mailbox: storage')
    const waiting = new Set<ReturnType<typeof setTimeout>>()
    ctx.effect(() => () => { for (const timer of waiting) clearTimeout(timer) }, 'session-mailbox: timers')

    ctx.on('session/event', (_session, event) => {
      if (event.type === 'user/message') this.settle(event.data.id)
    })
    ctx.on('agent/inbox/discarded', ({ agent, message }) => {
      if (this.pending.get(message.id) === undefined) return
      // A closing session discards its messages too, and those must be delivered later.
      const timer = setTimeout(() => {
        waiting.delete(timer)
        if (ctx.agents.get(agent.id) === agent && !isPending(agent, message.id)) this.settle(message.id)
      }, DISPOSAL_GRACE_MS)
      waiting.add(timer)
    })

    const stored = [...this.pending.entries()]
    if (stored.length === 0) return
    // Opening a session needs the complete composition, which includes this service.
    void Promise.resolve(ctx.get('loader')?.await()).then(async () => {
      for (const [id, mail] of stored) await this.redeliver(id, mail)
    }).catch((error: unknown) => { ctx.logger.warn(`session-mailbox: stored messages were not delivered: ${describe(error)}`) })
  }

  /**
   * Store one message and hand it to the receiving agent, which reads it at its next step or starts working on it.
   * @param mail - sender, receiver, and what the receiver reads.
   * @throws {Error} when the receiving session cannot be opened; nothing stays stored then.
   */
  async send(mail: SessionMail): Promise<void> {
    const message = createUserMessage(letter(mail))
    await this.pending.put(message.id, mail)
    try {
      const found = await this.ctx.sessionController.resolveAgent(mail.to)
      if ('error' in found) throw found.error
      this.hand(found.agent, message)
    } catch (error) {
      await this.pending.delete(message.id)
      throw error
    }
  }

  private get pending() {
    return this.domain.table('pending')
  }

  private hand(agent: Agent, message: UserMessage): void {
    // A crash can leave the message both stored here and waiting there.
    agent.inbox.remove(message.id)
    agent.steer(message)
  }

  private async redeliver(id: MessageId, mail: SessionMail): Promise<void> {
    const { to } = mail
    try {
      const found = await this.ctx.sessionController.resolveAgent(to)
      if ('error' in found) {
        // The user deleted the session. Any other failure may be gone at the next start.
        if (found.error.code === 'session/not-found') await this.pending.delete(id)
        throw found.error
      }
      const { events } = await this.ctx.sessionController.inspect(to)
      if (events.some(event => event.type === 'user/message' && event.data.id === id)) {
        await this.pending.delete(id)
        return
      }
      this.hand(found.agent, { id, role: 'user', ...letter(mail) })
    } catch (error) {
      this.ctx.logger.warn(`session-mailbox: a message for session "${to}" was not delivered: ${describe(error)}`)
    }
  }

  /** Forget a stored message once the receiving log that holds it is on disk. */
  private settle(id: MessageId): void {
    if (this.pending.get(id) === undefined) return
    void (async () => {
      await this.ctx.get('sessionPersistence')?.flush()
      await this.pending.delete(id)
    })().catch((error: unknown) => {
      this.ctx.logger.warn(`session-mailbox: a delivered message stays stored: ${describe(error)}`)
    })
  }
}
