/**
 * `sidebarFiles` namespace dictionaries, and the namespace's declaration.
 *
 * The failure lines name what the tree could not list, one code each, because a
 * directory that is gone, one outside the workspace, and a path that is not a
 * directory each suggest a different next step.
 *
 * The namespace merge lives with its key set so that any module naming
 * `TranslateNS<'sidebarFiles'>` or `PropsLocale<'sidebarFiles'>` needs only this
 * file, whichever entry a program loads first.
 */
import type {} from '@eddym06/traceagent-client-ui-slots'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** File-tree type name, guide entry, row states, and failure lines. */
    sidebarFiles: SidebarFilesKey
  }
}

/** Simplified Chinese dictionary and key-set source of truth. */
export const zh = {
  'type.label': '文件',
  'guide.title': '工作区文件',
  'guide.description': '浏览会话工作区的文件',
  loading: '正在读取…',
  empty: '空目录',
  truncated: '条目太多，只显示了一部分。',
  noWorkspace: '这个会话没有工作区目录。',
  reload: '重新读取',
  'entry.other': '这不是文件或目录，没法打开。',
  'error.notFound': '这个目录不在了。可能已被移动或删除。',
  'error.outsideWorkspace': '这个目录在工作区之外，侧栏不会读取它。',
  'error.notDirectory': '这不是一个目录。',
  'error.unavailable': '读取失败：{message}',
  // Git change-category labels. These are new strings with no Chinese
  // translation yet; the English text stands in here (the same value the `en`
  // dict carries) so the fallback serves it to every locale until translated.
  'git.added': 'Added',
  'git.modified': 'Modified',
  'git.deleted': 'Deleted',
  'git.untracked': 'Untracked',
  'git.renamed': 'Renamed',
  'git.conflicted': 'Conflicted',
  // Source Control (Git Tree) view. English placeholders, as above.
  'git.unavailable': 'This workspace is not a Git repository.',
  'git.title': 'Source Control',
  'git.guide.title': 'Source Control',
  'git.guide.description': 'Stage, commit, and sync this workspace\'s Git changes',
  'git.branch.detached': 'detached HEAD',
  'git.action.pull': 'Pull',
  'git.action.push': 'Push',
  'git.action.stage': 'Stage changes',
  'git.action.unstage': 'Unstage changes',
  'git.action.stageAll': 'Stage all changes',
  'git.action.unstageAll': 'Unstage all changes',
  'git.action.discard': 'Discard changes',
  'git.action.discardConfirm': 'Confirm discard',
  'git.action.discardCancel': 'Keep changes',
  'git.commit.placeholder': 'Message (Ctrl+Enter to commit)',
  'git.commit.button': 'Commit',
  'git.section.staged': 'Staged Changes',
  'git.section.changes': 'Changes',
  'git.changes.count': '{count} changed files',
  'git.changes.staged': '{count} staged',
  'git.changes.collapse': 'Collapse changes',
  'git.changes.expand': 'Show changes',
  'git.history.title': 'Commit graph',
  'git.history.empty': 'No commits yet. Stage your files and create the first commit.',
  'git.history.more': 'Load older commits',
  'git.history.close': 'Close commit details',
  'git.history.files': '{count} changed files in this commit',
  'git.clean': 'No changes.',
  'git.diff.binary': 'Binary file — no text diff.',
  'git.diff.empty': 'No changes to show.',
  'git.diff.failed': 'Could not load the diff.',
  'git.notice.committed': 'Committed {hash}',
  'git.notice.pushed': 'Pushed to upstream.',
  'git.notice.pulled': 'Pulled from upstream.',
  'git.notice.nothingToCommit': 'Nothing staged to commit.',
  'git.notice.failed': 'Git error: {message}',
} satisfies Record<string, string>

/** Files dictionary key union. */
export type SidebarFilesKey = keyof typeof zh

/** English dictionary, checked against the Chinese key set. */
export const en = {
  'type.label': 'Files',
  'guide.title': 'Workspace files',
  'guide.description': 'Browse files in this session\'s workspace',
  loading: 'Reading…',
  empty: 'Empty directory',
  truncated: 'Too many entries, showing only some of them.',
  noWorkspace: 'This session has no workspace directory.',
  reload: 'Reload',
  'entry.other': 'Not a file or a directory, so it cannot be opened.',
  'error.notFound': 'That directory is gone. It may have been moved or deleted.',
  'error.outsideWorkspace': 'That directory is outside the workspace, so the sidebar will not read it.',
  'error.notDirectory': 'That is not a directory.',
  'error.unavailable': 'Read failed: {message}',
  'git.added': 'Added',
  'git.modified': 'Modified',
  'git.deleted': 'Deleted',
  'git.untracked': 'Untracked',
  'git.renamed': 'Renamed',
  'git.conflicted': 'Conflicted',
  'git.unavailable': 'This workspace is not a Git repository.',
  'git.title': 'Source Control',
  'git.guide.title': 'Source Control',
  'git.guide.description': 'Stage, commit, and sync this workspace\'s Git changes',
  'git.branch.detached': 'detached HEAD',
  'git.action.pull': 'Pull',
  'git.action.push': 'Push',
  'git.action.stage': 'Stage changes',
  'git.action.unstage': 'Unstage changes',
  'git.action.stageAll': 'Stage all changes',
  'git.action.unstageAll': 'Unstage all changes',
  'git.action.discard': 'Discard changes',
  'git.action.discardConfirm': 'Confirm discard',
  'git.action.discardCancel': 'Keep changes',
  'git.commit.placeholder': 'Message (Ctrl+Enter to commit)',
  'git.commit.button': 'Commit',
  'git.section.staged': 'Staged Changes',
  'git.section.changes': 'Changes',
  'git.changes.count': '{count} changed files',
  'git.changes.staged': '{count} staged',
  'git.changes.collapse': 'Collapse changes',
  'git.changes.expand': 'Show changes',
  'git.history.title': 'Commit graph',
  'git.history.empty': 'No commits yet. Stage your files and create the first commit.',
  'git.history.more': 'Load older commits',
  'git.history.close': 'Close commit details',
  'git.history.files': '{count} changed files in this commit',
  'git.clean': 'No changes.',
  'git.diff.binary': 'Binary file — no text diff.',
  'git.diff.empty': 'No changes to show.',
  'git.diff.failed': 'Could not load the diff.',
  'git.notice.committed': 'Committed {hash}',
  'git.notice.pushed': 'Pushed to upstream.',
  'git.notice.pulled': 'Pulled from upstream.',
  'git.notice.nothingToCommit': 'Nothing staged to commit.',
  'git.notice.failed': 'Git error: {message}',
} satisfies Record<SidebarFilesKey, string>
