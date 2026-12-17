import { useEffect, useState } from 'react'
import { IconFolderOpenOutline16, IconTrashOutline16, Menu } from '@eddym06/traceagent-client-ui-primitives'
import type { MenuEntry } from '@eddym06/traceagent-client-ui-primitives'
import type { ComposerBarProps } from '../contract/slots.ts'
import css from './ReadGrants.module.css'

export interface ReadGrantsProps {
  /** Directories this session may read outside the workspace without asking. */
  grants: readonly string[]
  locked: boolean
  command: (line: string) => Promise<boolean>
  /** The owning bar's locale seat, passed down as a plain prop. */
  t: ComposerBarProps['t']
}

/**
 * The approved-folders chip: how many directories outside the workspace this
 * session may read, with a menu that revokes each one. It renders nothing
 * until a folder is approved. The session's access level itself is picked in
 * the mode menu, beside each mode.
 */
export function ReadGrants({ grants, locked, command, t }: ReadGrantsProps) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (locked) setOpen(false)
  }, [locked])

  if (grants.length === 0) return null

  const items: MenuEntry[] = [
    { type: 'label', id: 'approved-folders', text: t('access.grants.title') },
    ...grants.map(directory => ({
      id: directory,
      danger: true,
      icon: <IconTrashOutline16 />,
      label: (
        <span className={css.grantRow}>
          <span className={css.grantPath}>{directory}</span>
          <span className={css.grantRevoke}>{t('access.grants.revoke')}</span>
        </span>
      ),
    })),
  ]

  const revoke = (directory: string): void => {
    setOpen(false)
    void command(`/sandbox revoke ${directory}`).catch(() => false)
  }

  return (
    <Menu
      open={open}
      items={items}
      onSelect={revoke}
      onClose={() => { setOpen(false) }}
      side="top"
      portal
      anchor={
        <button
          type="button"
          className={css.grants}
          aria-label={t('access.grants.open', { count: grants.length })}
          title={t('access.grants.open', { count: grants.length })}
          disabled={locked}
          onClick={() => { setOpen(!open) }}
        >
          <span className={css.grantsIcon} aria-hidden>
            <IconFolderOpenOutline16 />
          </span>
          <span className={css.grantsCount}>{grants.length}</span>
        </button>
      }
    />
  )
}
