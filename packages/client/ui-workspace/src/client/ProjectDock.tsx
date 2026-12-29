/**
 * Card above the composer of a finished quick-start conversation: it offers a
 * folder of its own and, in a dialog, names it and shows what goes there.
 */
import { memo, useRef, useState } from 'react'
import type { ISessions, SessionProjectError } from '@eddym06/traceagent-api-session-controller/client'
import { Button, IconCloseOutline16, IconFolderOpenOutline16, Modal } from '@eddym06/traceagent-client-ui-primitives'
import type { ProjectDockProps } from './contract/slots.ts'
import type { WorkspaceKey } from './locales.ts'
import css from './ProjectDock.module.css'

type Plan = Awaited<ReturnType<ISessions['projectPlan']>>

/** Longest name suggested from a title; the user can type a longer one. */
const SUGGESTED_NAME_LENGTH = 40

/** Copy for the refusals a user can act on; any other failure shows its own message. */
const ERROR_COPY: Readonly<Partial<Record<string, WorkspaceKey>>> = {
  'session/project-exists': 'project.error.exists',
  'session/project-name-invalid': 'project.error.name',
  'session/project-unavailable': 'project.error.isolated',
  'session/agent-busy': 'project.error.busy',
}

/**
 * Suggest a folder name from a conversation title.
 * @param title - durable title, absent until one exists.
 * @returns a name every supported platform accepts, or an empty string.
 */
export function suggestedProjectName(title: string | undefined): string {
  const words = (title ?? '').replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ').split(/\s+/).filter(word => word !== '')
  let name = ''
  for (const word of words) {
    const next = name === '' ? word : `${name} ${word}`
    if (next.length > SUGGESTED_NAME_LENGTH) break
    name = next
  }
  return (name === '' ? (words[0] ?? '').slice(0, SUGGESTED_NAME_LENGTH) : name).replace(/[.\s]+$/, '')
}

/** Read the Host code by shape: a Client bundle cannot import another plugin's error class. */
function failureCode(reason: unknown): string | undefined {
  return (reason as Partial<SessionProjectError> | undefined)?.rpcError?.code
}

/** Join a folder name to a Host directory in that Host's own spelling. */
function childPath(parent: string, name: string): string {
  const separator = parent.includes('\\') ? '\\' : '/'
  return `${parent.endsWith(separator) ? parent : parent + separator}${name}`
}

/**
 * Dock entry: the card and its dialog.
 * @param props - slot runtime, the injected Host actions, and the locale seat.
 * @returns the card, or null outside a finished quick-start conversation or once hidden.
 */
export const ProjectDock = memo(function ProjectDock({
  sessionId, useSession, useSessions, useWorkspaces, plan, create, isDismissed, dismiss, t,
}: ProjectDockProps) {
  const running = useSession(session => session.running)
  const summary = useSessions(state => state.byId[sessionId])
  const quickStartPath = useWorkspaces(state => state.quickStartPath)
  const [hidden, setHidden] = useState(isDismissed)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [contents, setContents] = useState<Plan | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [creating, setCreating] = useState(false)
  const composing = useRef(false)

  if (summary === undefined || quickStartPath === undefined || summary.cwd !== quickStartPath
    || summary.blank || summary.origin === 'subagent') return null
  // An open dialog stays: it reports that the agent has to finish.
  if (!open && (hidden || running)) return null

  const explain = (reason: unknown): string => {
    const key = ERROR_COPY[failureCode(reason) ?? '']
    return key === undefined ? String(reason) : t(key)
  }
  const show = (): void => {
    setOpen(true)
    setName(suggestedProjectName(summary.title))
    setContents(undefined)
    setError(undefined)
    void plan().then(setContents, (reason: unknown) => { setError(explain(reason)) })
  }
  const close = (): void => { if (!creating) setOpen(false) }
  const trimmed = name.trim()
  const blocked = creating || contents === undefined || trimmed === ''
  const confirm = (): void => {
    if (blocked) return
    setCreating(true)
    setError(undefined)
    void create(trimmed).then(
      () => { setOpen(false) },
      (reason: unknown) => { setError(explain(reason)) },
    ).finally(() => { setCreating(false) })
  }

  return (
    <>
      <div className={css.root} data-project-card>
        <IconFolderOpenOutline16 className={css.icon} />
        <span className={css.hint}>{t('project.hint')}</span>
        <Button size="sm" variant="outline" onClick={show}>{t('project.open')}</Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('project.dismiss')}
          title={t('project.dismiss')}
          icon={<IconCloseOutline16 />}
          onClick={() => { dismiss(); setHidden(true) }}
        />
      </div>
      <Modal
        open={open}
        onClose={close}
        closeLabel={t('close')}
        title={t('project.title')}
        description={t('project.desc')}
        footer={(
          <>
            <Button variant="outline" disabled={creating} onClick={close}>{t('cancel')}</Button>
            <Button variant="primary" disabled={blocked} onClick={confirm}>
              {t(creating ? 'project.creating' : 'project.create')}
            </Button>
          </>
        )}
      >
        <input
          className={css.input}
          value={name}
          aria-label={t('project.name')}
          placeholder={t('project.name')}
          autoFocus
          disabled={creating}
          onFocus={(event) => { event.target.select() }}
          onChange={(event) => {
            setName(event.target.value)
            // The refusal was about the previous name; without a plan it still explains the disabled button.
            if (contents !== undefined) setError(undefined)
          }}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || composing.current) return
            event.preventDefault()
            confirm()
          }}
        />
        <div className={css.details}>
          {contents === undefined && error === undefined && <span role="status">{t('project.loading')}</span>}
          {contents !== undefined && <PlanDetails contents={contents} name={trimmed} t={t} />}
          {error !== undefined && <span className={css.error} role="alert">{error}</span>}
        </div>
      </Modal>
    </>
  )
})

function PlanDetails({ contents, name, t }: { contents: Plan; name: string; t: ProjectDockProps['t'] }) {
  const { parent, own, shared, incomplete } = contents
  return (
    <>
      <span className={css.path}>{t('project.location', { path: childPath(parent, name) })}</span>
      {own.length === 0 && shared.length === 0 && <span>{t('project.noFiles')}</span>}
      {own.length > 0 && (
        <>
          <span>{t(own.length === 1 ? 'project.moves.one' : 'project.moves.other', { n: own.length })}</span>
          <ul className={css.files}>{own.map(path => <li key={path}>{path}</li>)}</ul>
        </>
      )}
      {shared.length > 0 && (
        <>
          <span>{t(shared.length === 1 ? 'project.copies.one' : 'project.copies.other', { n: shared.length })}</span>
          <ul className={css.files}>{shared.map(path => <li key={path}>{path}</li>)}</ul>
        </>
      )}
      {incomplete && <span>{t('project.incomplete')}</span>}
    </>
  )
}
