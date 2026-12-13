import type { TranslateNS } from '@eddym06/traceagent-client-ui-slots'
import type { ChangedFiles } from '../models/changed-files-model.ts'
import css from './ChangedFileList.module.css'

/**
 * The files a terminal command created, changed, or deleted, shown under its
 * row so nothing is overwritten unseen.
 * @param props - the list, the copy resolver, and the file opener.
 */
export function ChangedFileList({ changes, onOpenFile, t }: {
  readonly changes: ChangedFiles
  readonly onOpenFile: (path: string) => void
  readonly t: TranslateNS<'conversation'>
}) {
  return (
    <ul className={css.list} aria-label={t('row.changedFiles')}>
      {changes.files.map(file => (
        <li key={file.path} className={css.item} data-change={file.change}>
          <span className={css.kind}>{t(`row.changed.${file.change}`)}</span>
          {file.change === 'deleted'
            ? <span className={css.path} title={file.path}>{file.path}</span>
            : (
              <button type="button" className={css.path} title={file.path} onClick={() => { onOpenFile(file.path) }}>
                {file.path}
              </button>
            )}
        </li>
      ))}
      {changes.omitted > 0 && <li className={css.more}>{t('row.changed.more', { count: changes.omitted })}</li>}
    </ul>
  )
}
