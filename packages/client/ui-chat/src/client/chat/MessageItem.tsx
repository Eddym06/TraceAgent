import { Fragment, memo, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { PendingSubmission } from '@eddym06/traceagent-api-session-controller/client'
import type { MessageImageSource } from '@eddym06/traceagent-client-ui-conversation/client'
import {
  fileExtension,
  fileSizeText,
  JsonBlock,
  MaterialFileIcon,
  projectUserText,
  splitPasted,
  StateDot,
} from '@eddym06/traceagent-client-ui-primitives'
import type { ChatNodeOwnerProps, ChatNodeViewProps, ChatViewSlotProps } from '../contract/slots.ts'
import type { ModelRetryNode, TurnErrorNode, UserMessageNode } from '../contract/snapshot.ts'
import { CompactionItem } from './CompactionItem.tsx'
import { readProviderFailure } from './provider-failure.ts'
import { ContextInjectionRow } from './ContextInjectionRow.tsx'
import { PeerMessage } from './PeerMessage.tsx'
import { peerSender } from '../conversation-nodes/event-projection.ts'
import { MessageIconActions } from './MessageIconActions.tsx'
import { UndoDialog, type UndoDialogProps } from './undo-dialog.tsx'
import { undoRowsOf } from './undo-rows.ts'
import { isUndone, markUndone, useUndoneRevision } from './undo-state.ts'
import css from './MessageItem.module.css'

type UserImage = Extract<UserMessageNode['content'][number], { type: 'image' }>
type UserFile = Extract<UserMessageNode['content'][number], { type: 'file' }>
type PresentedAttachment =
  | { readonly type: 'image'; readonly image: MessageImageSource }
  | { readonly type: 'file'; readonly file: UserFile['attachment'] }

function contentParts(content: readonly unknown[]): {
  text: string
  attachments: PresentedAttachment[]
  rest: unknown[]
} {
  const texts: string[] = []
  const attachments: PresentedAttachment[] = []
  const rest: unknown[] = []
  for (const block of content) {
    const b = block as { type?: string; text?: string; attachment?: unknown }
    if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text)
    else if (b.type === 'image' && b.attachment !== undefined) {
      attachments.push({ type: 'image', image: { attachment: (b as UserImage).attachment } })
    }
    else if (b.type === 'file' && b.attachment !== undefined) {
      attachments.push({ type: 'file', file: (b as UserFile).attachment })
    }
    else rest.push(block)
  }
  return { text: texts.join(''), attachments, rest }
}

function retrySeconds(milliseconds: number): number {
  return Math.max(1, Math.ceil(milliseconds / 1_000))
}

interface RetryCountdown {
  deadline: number
  seconds: number
}

function failureMessage(
  message: string,
  code: unknown,
  t: ChatViewSlotProps['t'],
): string {
  if (code === 'AUTH') return t('message.failure.auth')
  if (code === 'QUOTA') return t('message.failure.quota')
  if (code === 'CONTEXT_WINDOW_EXCEEDED') return t('message.failure.context')
  const provider = readProviderFailure(message)
  if (provider === undefined) return message
  const { status, detail } = provider
  if (status === 404) {
    const hint = t('message.failure.notFound')
    return detail === undefined || detail === 'Not Found' ? hint : `${hint} (${detail})`
  }
  return detail ?? t('message.failure.status', { status: status as number })
}

function ModelRetryItem({ node, active, t }: {
  node: ModelRetryNode
  active: boolean
  t: ChatViewSlotProps['t']
}) {
  // Anchor the host-scheduled delay to this browser's first render of the
  // retry node. Host event time and Date.now() may belong to different clocks.
  const deadline = useMemo(() => Date.now() + node.delayMs, [node.delayMs, node.seq])
  const scheduledSeconds = retrySeconds(node.delayMs)
  const maximum = node.mode === 'normal' ? node.maxRetries : '∞'
  const [countdown, setCountdown] = useState<RetryCountdown>(() => ({
    deadline,
    seconds: retrySeconds(deadline - Date.now()),
  }))
  const remainingSeconds = countdown.deadline === deadline
    ? countdown.seconds
    : retrySeconds(deadline - Date.now())

  useEffect(() => {
    if (!active) return
    const updateCountdown = (): number => {
      const next = retrySeconds(deadline - Date.now())
      setCountdown(current => (
        current.deadline === deadline && current.seconds === next
          ? current
          : { deadline, seconds: next }
      ))
      return next
    }
    if (updateCountdown() === 1) return
    const timer = window.setInterval(() => {
      if (updateCountdown() === 1) window.clearInterval(timer)
    }, 250)
    return () => { window.clearInterval(timer) }
  }, [active, deadline])

  const label = active
    ? t('message.retry.active')
    : node.retryState === 'cancelled'
      ? t('message.retry.cancelled')
      : node.retryState === 'started'
        ? t('message.retry.started')
        : t('message.retry.scheduled')
  const seconds = active ? remainingSeconds : scheduledSeconds

  return (
    <details className={css.retryRow} data-active={active || undefined}>
      <summary className={css.retrySummary}>
        <span className={css.retryText} role="status">
          {t('message.retry.status', { label, retry: node.retry, maximum, seconds })}
        </span>
      </summary>
      <div className={css.retryDetails}>
        <div>
          <span className={css.retryDetailLabel}>{t('message.retry.delay')}</span>
          {t('duration.milliseconds', { milliseconds: Math.round(node.delayMs) })}
        </div>
        <div>
          <span className={css.retryDetailLabel}>{t('message.retry.failure')}</span>
          {failureMessage(node.failure.message, node.failure.code, t)}
        </div>
      </div>
    </details>
  )
}

/** Persistent, turn-positioned feedback for a terminal failure. */
function TurnErrorItem({ node, t }: {
  node: TurnErrorNode
  t: ChatViewSlotProps['t']
}) {
  return (
    <div className={css.turnErrorRow} role="status">
      <StateDot state="error" className={css.turnErrorDot} />
      <div className={css.turnErrorCopy}>
        <span className={css.turnErrorTitle}>{t('message.turnError')}</span>
        <span className={css.turnErrorMessage}>{failureMessage(node.message, node.code, t)}</span>
      </div>
      {node.code !== undefined && <code className={css.turnErrorCode}>{node.code}</code>}
    </div>
  )
}

/** Persistent, turn-positioned notice for a turn ended at the output-token cap. */
function TurnMaxTokensItem({ t }: {
  t: ChatViewSlotProps['t']
}) {
  return (
    <div className={css.turnErrorRow} role="status">
      <StateDot state="warning" className={css.turnErrorDot} />
      <div className={css.turnErrorCopy}>
        <span className={css.maxTokensTitle}>{t('message.maxTokens')}</span>
        <span className={css.turnErrorMessage}>{t('message.maxTokens.hint')}</span>
      </div>
    </div>
  )
}

/** Right-aligned bubble shared by user and steering rows. */
function UserStyleBubble({
  content, renderMessageImages, actions, pending = false, echo = false, processing = false, referenceLabels = [], skillNames = [],
  previewAttachments, references, t,
}: {
  content: readonly unknown[]
  renderMessageImages: ChatNodeOwnerProps['renderMessageImages']
  /** Optional IconActions (or similar) below the bubble; receives the joined text. */
  actions?: (text: string) => ReactNode
  /** Whether this is the Host-authoritative pre-admission steering projection. */
  pending?: boolean
  /** Whether this is a local submission echo (invisible marker; the echo renders exactly like its durable replacement). */
  echo?: boolean
  /** Whether the agent is working on this message's Turn; the bubble's border then flows. */
  processing?: boolean
  /** Exact session mention labels associated by the adjacent recall node. */
  referenceLabels?: readonly string[]
  /** Skill names the step's `skill-invocation` injections loaded for this message. */
  skillNames?: readonly string[]
  /** Local submission-echo attachments replacing the content-derived attachment sequence. */
  previewAttachments?: readonly PresentedAttachment[]
  references?: Pick<ChatNodeOwnerProps, 'openFile' | 'openSkill'>
  t: ChatViewSlotProps['t']
}): ReactNode {
  const { text, attachments: contentAttachments, rest } = contentParts(content)
  const attachments = previewAttachments ?? contentAttachments
  const compactImages = attachments.length > 1
  const truncated = (total: number): string => t('json.truncated', { total })
  const showBubble = text !== '' || rest.length > 0
  return (
    <div
      className={css.userRow}
      data-pending-steering={pending || undefined}
      data-submission-echo={echo || undefined}
    >
      <div className={css.userStack}>
        {attachments.length > 0 && (
          <div className={css.attachmentRow} data-message-attachments>
            {attachments.map((attachment, index) => attachment.type === 'image'
              ? (
                <Fragment key={`image:${index}`}>
                  {renderMessageImages({
                    images: [attachment.image],
                    align: 'end',
                    compact: compactImages,
                  })}
                </Fragment>
              )
              : (
                <span key={`file:${index}`} className={css.fileCard} title={attachment.file.name}>
                  <MaterialFileIcon name={attachment.file.name} size={28} className={css.fileIcon} />
                  <span className={css.fileContent}>
                    <span className={css.fileName}>{attachment.file.name}</span>
                    <span className={css.fileMeta}>
                      {[fileExtension(attachment.file.name).toUpperCase().slice(0, 8), fileSizeText(attachment.file.bytes)]
                        .filter(Boolean).join(' ')}
                    </span>
                  </span>
                </span>
              ))}
          </div>
        )}
        {showBubble && <div className={css.bubble} data-ta-glass="frost" data-processing={processing || undefined}>
          {splitPasted(text).map((segment, i) => segment.pasted
            ? (
              <details key={`paste:${i}`} className={css.pasted}>
                <summary>{t('message.pasted', { lines: segment.text.split('\n').length })}</summary>
                <pre>{segment.text}</pre>
              </details>
            )
            : <Fragment key={`typed:${i}`}>{projectUserText(segment.text, referenceLabels, skillNames, 'skill', references)}</Fragment>)}
          {rest.map((block, i) => <JsonBlock key={i} label={t('message.extraBlock')} payload={block} truncatedLabel={truncated} />)}
        </div>}
        {referenceLabels.length > 0 && (
          <div className={css.referenceSummary}>
            {t('message.referenceSummary', { labels: referenceLabels.join(t('message.referenceSeparator')) })}
          </div>
        )}
      </div>
      {actions?.(text)}
    </div>
  )
}

/**
 * Render one Host-authoritative pending steering item with the same visual
 * language as its eventual durable transcript node.
 * @param props - Pending message content and conversation translator.
 * @returns the pending steering bubble.
 */
export function PendingSteeringBubble({ content, renderMessageImages, t }: {
  content: readonly unknown[]
  renderMessageImages: ChatNodeOwnerProps['renderMessageImages']
  t: ChatViewSlotProps['t']
}): ReactNode {
  return (
    <UserStyleBubble
      content={content}
      renderMessageImages={renderMessageImages}
      pending
      t={t}
      actions={text => (
        <MessageIconActions
          text={text}
          clock="start"
          className={css.actions}
          t={t}
        />
      )}
    />
  )
}

/**
 * Render one local transcript or steering submission echo with the same
 * visual language and surface marker as the Host occurrence that replaces
 * it: draft text plus object-URL previews, visible from the submit click
 * until the durable `user/message` or steering occurrence renders.
 * @param props - the session snapshot's pending submission and render seats.
 * @returns the echoed user bubble.
 */
export function PendingSubmissionBubble({ submission, renderMessageImages, t }: {
  submission: PendingSubmission
  renderMessageImages: ChatNodeOwnerProps['renderMessageImages']
  t: ChatViewSlotProps['t']
}): ReactNode {
  const content = useMemo(
    () => (submission.text === '' ? [] : [{ type: 'text', text: submission.text }]),
    [submission.text],
  )
  const previewAttachments = useMemo<readonly PresentedAttachment[]>(
    () => submission.attachments.map(attachment => attachment.type === 'image'
      ? {
        type: 'image',
        image: {
          preview: {
            url: attachment.value.previewUrl,
            ...(attachment.value.name === undefined ? {} : { name: attachment.value.name }),
            ...(attachment.value.width === undefined ? {} : { width: attachment.value.width }),
            ...(attachment.value.height === undefined ? {} : { height: attachment.value.height }),
          },
        },
      }
      : { type: 'file', file: attachment.value }),
    [submission.attachments],
  )
  return (
    <UserStyleBubble
      content={content}
      previewAttachments={previewAttachments}
      renderMessageImages={renderMessageImages}
      pending={submission.placement === 'steering'}
      echo
      processing
      t={t}
      actions={text => (
        <MessageIconActions
          text={text}
          time={submission.time}
          clock="start"
          className={css.actions}
          t={t}
        />
      )}
    />
  )
}

/** The undo dialog over every journaled turn from `fromTurn` on, opened before an in-place turn is edited or resent. */
function ResendUndoDialog({
  sessionId, fromTurn, useChat, undoTurns, t, onClose, onUndone, resend,
}: Pick<UndoDialogProps, 'sessionId' | 'undoTurns' | 't' | 'onClose' | 'onUndone' | 'resend'> & {
  fromTurn: number
  useChat: ChatNodeViewProps['useChat']
}) {
  const rows = useChat(undoRowsOf)
  return (
    <UndoDialog
      sessionId={sessionId}
      turns={rows.filter(row => row.turn >= fromTurn)}
      busy={false}
      undoTurns={undoTurns}
      autoEmpty
      t={t}
      onClose={onClose}
      {...onUndone === undefined ? {} : { onUndone }}
      {...resend === undefined ? {} : { resend }}
    />
  )
}

/** User and admitted-steering keyed Chat renderer. */
export const UserMessageNodeView = memo(function UserMessageNodeView({
  node, sessionId, undoTurns, resubmit, renderMessageImages, openFile, openSkill, useChat, t,
}: ChatNodeViewProps<'user' | 'steering'>) {
  const data = node.data
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  // The original files stay untouched until the edited message is submitted.
  const [afterUndo, setAfterUndo] = useState<{ readonly text: string } | undefined>(undefined)
  // Why the last attempt to run this turn again was refused.
  const [rerunError, setRerunError] = useState<string | undefined>(undefined)
  useUndoneRevision()
  // A user turn can be run again, edited or unchanged. Steering messages and
  // non-turn-anchored nodes cannot.
  const location = node.location
  const turn = location.kind === 'turn' || location.kind === 'step' ? location.turn.turn : undefined
  const start = location.kind === 'turn' || location.kind === 'step' ? location.turn.start : undefined
  const end = location.kind === 'turn' || location.kind === 'step' ? location.turn.end : undefined
  // Older projected snapshots may provide a start marker without its payload.
  const startData = (start as Partial<NonNullable<typeof start>> | undefined)?.data
  const endReasons = end?.type === 'turn/end' ? end.data.nonRewindableReasons : undefined
  const reasons = endReasons?.length ? endReasons : start?.type === 'turn/start' ? startData?.nonRewindableReasons : undefined
  const firstReason = reasons?.[0]
  const resubmitUnavailable = start?.type === 'turn/start'
    && startData?.rewindable === true && startData.checkpointManifestId !== undefined
    && !endReasons?.length
    ? undefined
    : firstReason === 'workspace-not-configured' && end?.type === 'turn/end' ? undefined
      : firstReason === 'workspace-not-configured' ? t('rewind.reason.workspaceNotConfigured')
        : firstReason === 'workspace-unstable' ? t('rewind.reason.workspaceUnstable')
          : firstReason === 'lease-unavailable' ? t('rewind.reason.leaseUnavailable')
            : firstReason === 'node-modules-excluded' ? t('rewind.reason.nodeModulesExcluded')
              : firstReason === 'assets-excluded' ? t('rewind.reason.assetsExcluded')
                : firstReason === 'workspace-symlink-outside-root' ? t('rewind.reason.symlinkOutsideRoot')
                  : firstReason === 'capture-failed' ? t('rewind.reason.captureFailed')
                    : firstReason === 'workspace-too-large' ? t('rewind.reason.workspaceTooLarge')
                      : firstReason === 'isolation-disabled' ? t('rewind.reason.isolationDisabled')
                        : t('rewind.notAvailable')
  // A turn of the Session this one continues has no changes to undo here; only later turns may.
  const inherited = (location.kind === 'turn' || location.kind === 'step') && location.turn.inherited === true
  // An in-place turn has no copy to branch from, but its file changes are journaled: editing or resending it
  // first offers to undo them, then branches the conversation from there.
  const inPlaceReason = firstReason === 'isolation-disabled' || firstReason === 'workspace-too-large'
  const optionalSessionId = sessionId as string | undefined
  // A string, so a re-render that changes nothing here is not a new value to the store hook.
  const journalKey = useChat(snapshot => turn === undefined
    ? ''
    : undoRowsOf(snapshot).filter(row => row.turn >= turn).map(row => `${String(row.turn)}:${row.state}`).join(','))
  const journal = journalKey === '' ? [] : journalKey.split(',').map((entry) => {
    const [number = '0', state = ''] = entry.split(':')
    return { turn: Number(number), state }
  })
  const canResendInPlace = resubmitUnavailable !== undefined && inPlaceReason
    && undoTurns !== undefined && optionalSessionId !== undefined
    && (inherited || journal.some(row => row.turn === turn))
    && journal.every(row => row.state !== 'unavailable')
  const needsUndo = canResendInPlace && journal.some(row => !isUndone(optionalSessionId, row.turn))
  const startEdit = (text: string): void => { setDraft(text); setEditing(true) }
  const isolated = start?.type === 'turn/start' && startData?.rewindable === true
  const runAgain = (from: number, text: string, keepFiles = false): void => {
    if (resubmit === undefined) return
    setRerunError(undefined)
    const options = { ...keepFiles ? { keepFiles } : {}, ...isolated ? { branch: true } : {} }
    void Promise.resolve(keepFiles || isolated ? resubmit(from, text, options) : resubmit(from, text))
      .catch((error: unknown) => { setRerunError(error instanceof Error ? error.message : String(error)) })
  }
  // The agent is still working on this message's Turn: the bubble shows it.
  const processing = useChat(snapshot => node.kind === 'user' && turn !== undefined
    && snapshot.timeline.turns.get(turn)?.status === 'open')

  if (editing && resubmit !== undefined && turn !== undefined) {
    const send = (): void => {
      if (draft.trim() === '') return
      if (needsUndo) setAfterUndo({ text: draft })
      else runAgain(turn, draft)
      setEditing(false)
    }
    return (
      <div className={css.userRow}>
        <div className={css.userStack} data-editing="true">
          <textarea
            className={css.editBox}
            value={draft}
            rows={Math.min(12, Math.max(3, draft.split('\n').length))}
            autoFocus
            aria-label={t('message.editPlaceholder')}
            onChange={(event) => { setDraft(event.currentTarget.value) }}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); send() }
              else if (event.key === 'Escape') setEditing(false)
            }}
          />
          <div className={css.editActions}>
            <button type="button" className={css.editCancel} onClick={() => { setEditing(false) }}>{t('message.editCancel')}</button>
            <button type="button" className={css.editSave} disabled={draft.trim() === ''} onClick={send}>{t('message.editSave')}</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <>
      {afterUndo !== undefined && undoTurns !== undefined && optionalSessionId !== undefined && turn !== undefined && (
        <ResendUndoDialog
          sessionId={optionalSessionId}
          fromTurn={turn}
          useChat={useChat}
          undoTurns={undoTurns}
          t={t}
          onClose={() => { setAfterUndo(undefined) }}
          resend={{
            onKeepFiles: () => {
              const next = afterUndo
              setAfterUndo(undefined)
              runAgain(turn, next.text, true)
            },
          }}
          onUndone={(range) => {
            markUndone(optionalSessionId, range)
            const next = afterUndo
            setAfterUndo(undefined)
            runAgain(turn, next.text)
          }}
        />
      )}
      <UserStyleBubble
        content={data.content}
        references={{ openFile, openSkill }}
        renderMessageImages={renderMessageImages}
        processing={processing}
        {...data.referenceLabels === undefined ? {} : { referenceLabels: data.referenceLabels }}
        {...data.skillNames === undefined ? {} : { skillNames: data.skillNames }}
        t={t}
        actions={text => (
          <MessageIconActions
            text={text}
            time={data.time}
            clock="start"
            className={css.actions}
            {...resubmit !== undefined && turn !== undefined && node.kind === 'user'
              ? {
                onEdit: () => { startEdit(text) },
                onRetry: () => { if (needsUndo) setAfterUndo({ text }); else runAgain(turn, text) },
                resubmitUnavailable: canResendInPlace ? undefined : resubmitUnavailable,
              }
              : {}}
            t={t}
          />
        )}
      />
      {rerunError !== undefined && <p className={css.rerunError} role="alert">{t('resend.failed', { message: rerunError })}</p>}
    </>
  )
})

/** Injected-context keyed Chat renderer. */
export const ContextMessageNodeView = memo(function ContextMessageNodeView({ node, t }: ChatNodeViewProps<'context'>) {
  const data = node.data
  const sender = peerSender(data.source)
  if (sender !== null) return <PeerMessage content={data.content} sender={sender} t={t} />
  return (
    <ContextInjectionRow
      content={data.content}
      source={data.source}
      provenance={data.provenance}
      form={data.form}
      t={t}
    />
  )
})

/** Automatic compaction keyed Chat renderer. */
export const CompactionNodeView = memo(function CompactionNodeView({ node, t }: ChatNodeViewProps<'compaction'>) {
  return <CompactionItem node={node.data} t={t} />
})

/** Correlated retry-chain keyed Chat renderer. */
export const RetryNodeView = memo(function RetryNodeView({ node, t }: ChatNodeViewProps<'model-retry'>) {
  const data = node.data
  return <ModelRetryItem node={data.current} active={data.current.retryState === 'scheduled'} t={t} />
})

/** Terminal turn-error keyed Chat renderer. */
export const TurnErrorNodeView = memo(function TurnErrorNodeView({ node, t }: ChatNodeViewProps<'turn-error'>) {
  return <TurnErrorItem node={node.data} t={t} />
})

/** Max-tokens turn-end notice keyed Chat renderer. */
export const TurnMaxTokensNodeView = memo(function TurnMaxTokensNodeView({ t }: ChatNodeViewProps<'turn-max-tokens'>) {
  return <TurnMaxTokensItem t={t} />
})

/** Explicit unknown-surface keyed Chat renderer. */
export const UnknownNodeView = memo(function UnknownNodeView({ node, t }: ChatNodeViewProps<'unknown'>) {
  const data = node.data
  return (
    <div className={css.contextRow}>
      <JsonBlock
        label={t('message.unknownSurface', { type: data.type })}
        payload={data.data}
        truncatedLabel={total => t('json.truncated', { total })}
      />
    </div>
  )
})
