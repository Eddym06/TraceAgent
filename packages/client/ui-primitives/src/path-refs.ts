/**
 * Finding file-system paths in prose. A path an agent writes into a message names something on the user's disk;
 * this module only recognizes the text, never decides what exists (the Host answers that, per path).
 *
 * Windows drive paths (`C:\Users\me\CV y portafolio\`) may contain spaces in folder names, which is why a folder
 * segment runs up to the next backslash. A last segment with spaces is taken only when it ends in a file
 * extension (`Mi archivo.pdf`), since otherwise the end of a name and the end of a sentence cannot be told apart.
 * POSIX paths are taken only under well-known roots, because `and/or` and `/help` are not places.
 */

/** One path found in a text. */
export interface PathMatch {
  /** Offset of the first character. */
  readonly start: number
  /** Offset just past the last character. */
  readonly end: number
  /** The path as written. */
  readonly path: string
}

const FORBIDDEN = String.raw`\\/:*?"<>|\r\n` + '`'
const FOLDER_SEGMENT = String.raw`[^${FORBIDDEN}]+\\`
const BARE_NAME = String.raw`[^${FORBIDDEN}\s]+`
const NAME_WITH_EXTENSION = String.raw`[^${FORBIDDEN}]+?\.[A-Za-z0-9]{1,8}(?![\w\\])`
const WINDOWS_PATH = String.raw`(?<![\w\\/])[A-Za-z]:\\(?:${FOLDER_SEGMENT})*(?:${NAME_WITH_EXTENSION}|${BARE_NAME})?`
// A network share: `\\server\share`, then folders and a last segment as on a drive.
const UNC_PATH = String.raw`(?<![\w\\/])\\\\[^${FORBIDDEN}\s]+\\[^${FORBIDDEN}\s]+(?:\\${FOLDER_SEGMENT})*(?:${NAME_WITH_EXTENSION}|${BARE_NAME})?`
const POSIX_ROOTS = 'home|Users|usr|var|etc|opt|tmp|mnt|Volumes|root|srv'
const POSIX_PATH = String.raw`(?<![\w/.:~-])(?:~|/(?:${POSIX_ROOTS}))(?:/[^\s/` + '`' + String.raw`'"<>|*?]+)+/?`
const PROSE_PATH = new RegExp(`${WINDOWS_PATH}|${UNC_PATH}|${POSIX_PATH}`, 'gu')

/** Punctuation that ends a sentence rather than a path. */
const TRAILING = /[.,;:!?)\]}'"]+$/u

/**
 * Every path in a prose text, in order.
 * @param text - plain text (no markdown syntax).
 * @returns the paths with their positions.
 */
export function findPaths(text: string): PathMatch[] {
  const found: PathMatch[] = []
  for (const match of text.matchAll(PROSE_PATH)) {
    let path = match[0]
    // A folder ends with its separator, which is part of it; anything else loses sentence punctuation.
    if (!path.endsWith('\\') && !path.endsWith('/')) path = path.replace(TRAILING, '')
    // `C:\` alone, or `~` alone, names a drive or a home but reads as noise in prose.
    if (path.length < 4 || path === '~') continue
    found.push({ start: match.index, end: match.index + path.length, path })
  }
  return found
}

/** Extensions common enough that a bare `name.ext` in prose is probably a file; anything else stays text. */
const FILE_EXTENSIONS = 'pdf|html?|docx?|xlsx?|pptx?|txt|md|csv|json|ya?ml|xml|png|jpe?g|gif|svg|webp|zip|rar|7z|mp[34]|wav|mov|py|ts|tsx|jsx?|css|sql|log|exe|msi|ino|cpp|c|h|java|go|rs|sh|ps1|bat|ipynb'
const BARE_FILE = new RegExp(String.raw`(?<![\w\\/.:@-])[\w][\w()\[\]-]*(?:[.\-][\w()\[\]-]+)*\.(?:${FILE_EXTENSIONS})(?![\w\\/@-])`, 'giu')

/**
 * File names written without a folder (`Curriculum.pdf`), for resolving against a folder named earlier. Only
 * names ending in a common file extension, with no spaces, are taken.
 * @param text - plain text.
 * @returns the names with their positions.
 */
export function findBareFileNames(text: string): PathMatch[] {
  return [...text.matchAll(BARE_FILE)].map(match => ({ start: match.index, end: match.index + match[0].length, path: match[0] }))
}

/**
 * Whether a whole inline-code value is a bare file name.
 * @param value - the code span's text.
 * @returns `true` for `name.ext` with a common extension and no folder.
 */
export function isBareFileName(value: string): boolean {
  return new RegExp(`^[^\\\\/:*?"<>|\\s]+\\.(?:${FILE_EXTENSIONS})$`, 'iu').test(value)
}

/**
 * A name inside a folder, in the folder's own separator spelling.
 * @param folder - an absolute folder path, with or without a trailing separator.
 * @param name - a file name.
 * @returns the joined path.
 */
export function joinPath(folder: string, name: string): string {
  if (/[\\/]$/u.test(folder)) return folder + name
  return folder + (folder.includes('\\') ? '\\' : '/') + name
}

/**
 * The folder a path lives in: the path itself when it reads as a folder, otherwise its parent.
 * @param path - an absolute path.
 * @returns a folder path.
 */
export function folderOf(path: string): string {
  if (guessPathKind(path) === 'directory') return path
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return cut <= 0 ? path : path.slice(0, cut + 1)
}

/**
 * Whether a whole inline-code value is one absolute path. Spaces are allowed here: the code span's own
 * delimiters say where the path ends.
 * @param value - the code span's text.
 * @returns `true` for a drive path, a home path, or a path under a well-known POSIX root.
 */
export function isWholePath(value: string): boolean {
  if (value.includes('\n') || value.trim() !== value || value.length < 3) return false
  if (/^[A-Za-z]:[\\/][^\\/:*?"<>|\r\n]/u.test(value) || /^[A-Za-z]:[\\/]$/u.test(value)) return !/[*?"<>|]/u.test(value.slice(2))
  if (/^\\\\[^\\/:*?"<>|\s]+\\[^\\/:*?"<>|]/u.test(value)) return !/[*?"<>|]/u.test(value.slice(2))
  if (/^~\/\S/u.test(value)) return true
  return new RegExp(`^/(?:${POSIX_ROOTS})(?:/|$)`, 'u').test(value) && value.length > 1 && !/[*?"<>|]/u.test(value)
}

/**
 * What a path most likely is before the Host has said: a trailing separator, or a last segment with no extension,
 * reads as a folder.
 * @param path - an absolute path.
 * @returns the guess.
 */
export function guessPathKind(path: string): 'file' | 'directory' {
  if (/[\\/]$/u.test(path)) return 'directory'
  return /\.[A-Za-z0-9]{1,8}$/u.test(baseName(path)) ? 'file' : 'directory'
}

/**
 * The last segment of a path, without a trailing separator.
 * @param path - an absolute path in either separator spelling.
 * @returns the final name.
 */
export function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, '')
  return trimmed.slice(Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/')) + 1) || path
}
