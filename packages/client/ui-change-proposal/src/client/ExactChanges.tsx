/** The exact text a proposal writes, folded: most people decide by what they see. */
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { ProposalFileDiff } from '@eddym06/traceagent-change-proposals/types'
import { DiffBlock, IconChevronDownOutline14, IconChevronRightOutline14 } from '@eddym06/traceagent-client-ui-primitives'
import type { ProposalBodyProps } from './ProposalBody.tsx'
import css from './ExactChanges.module.css'

/**
 * Render the disclosure and, once it was opened, the changes.
 * @param props.load - reads the files of the proposal; asked when the user first opens the disclosure.
 * @param props.t - the package's translator.
 * @returns the disclosure.
 */
export function ExactChanges({ load, t }: {
  readonly load: () => Promise<readonly ProposalFileDiff[]>
  readonly t: ProposalBodyProps['t']
}): ReactNode {
  const [open, setOpen] = useState(false)
  const [files, setFiles] = useState<readonly ProposalFileDiff[] | 'failed' | undefined>(undefined)
  const toggle = (): void => {
    setOpen(!open)
    if (files === undefined) load().then(setFiles, () => { setFiles('failed') })
  }
  return (
    <div className={css.changes}>
      <button type="button" className={css.toggle} aria-expanded={open} onClick={toggle}>
        {open ? <IconChevronDownOutline14 size={12} /> : <IconChevronRightOutline14 size={12} />}
        {t('diff.show')}
      </button>
      {!open || files === undefined ? null : files === 'failed' ? <p className={css.failed}>{t('diff.failed')}</p> : (
        <DiffBlock
          className={css.diff}
          diffs={files.map(({ path, before, after }) => ({ path, oldText: before, newText: after ?? '' }))}
          labels={{
            copy: t('diff.copy'),
            copied: t('diff.copied'),
            collapse: t('diff.collapse'),
            collapseAria: t('diff.collapse'),
            expand: hidden => t('diff.expand', { hidden }),
            expandAria: hidden => t('diff.expand', { hidden }),
            files: count => count === 1 ? t('diff.file') : t('diff.files', { count }),
          }}
        />
      )}
    </div>
  )
}
