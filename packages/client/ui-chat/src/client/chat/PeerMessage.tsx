/** A message from the agent of another conversation, shown where the user's own messages are. */
import { ReferenceIcon } from '@eddym06/traceagent-client-ui-primitives'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ContextMessageNode } from '../contract/snapshot.ts'
import css from './PeerMessage.module.css'

/** Props of one message from another conversation. */
export interface PeerMessageProps {
  /** Logged content; its last text block is what the other agent wrote. */
  content: ContextMessageNode['content']
  /** The conversation it came from. */
  sender: { readonly sessionId: string; readonly title: string }
  /** The owning view's locale seat, passed down as a plain prop. */
  t: ChatViewSlotProps['t']
}

/**
 * Render who wrote, what they wrote, and a link to their conversation.
 * @param props - Durable content, its sender, and the locale seat.
 * @returns The message card.
 */
export function PeerMessage({ content, sender, t }: PeerMessageProps) {
  const from = t('message.peer.from', { title: sender.title })
  const written = content.findLast(block => block.type === 'text')
  return (
    <section className={css.card} aria-label={from} data-peer-message>
      <header className={css.head}>
        <ReferenceIcon kind="session" />
        <span className={css.from}>{from}</span>
        <a className={css.open} href={`#/s/${encodeURIComponent(sender.sessionId)}`}>{t('message.peer.open')}</a>
      </header>
      <p className={css.text}>{written?.text}</p>
    </section>
  )
}
