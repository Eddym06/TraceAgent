// Keep in step with packages/boot/app-boot/src/updater.ts, which orders the
// same release files on the client side.

/** Matches root release notes such as `UPDATE.md` or `UPDATEv0.1.10.md`. */
export const UPDATE_FILE_RE = /^UPDATE(?:v?(.+))?\.md$/i

const RELEASE_VERSION_RE = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

/**
 * Read the release version that an `UPDATE*.md` filename carries.
 *
 * @param {string} file - Release filename such as `UPDATEv0.1.10.md`.
 * @returns {string | null} The version text, or `null` for `UPDATE.md`.
 */
export function updateFileVersion(file) {
  const version = UPDATE_FILE_RE.exec(file.trim())?.[1]?.trim()
  return version === undefined || version === '' ? null : version
}

function comparePrereleaseIdentifiers(a, b) {
  const left = a.split('.')
  const right = b.split('.')
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const x = left[index]
    const y = right[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const xNumeric = /^\d+$/.test(x)
    const yNumeric = /^\d+$/.test(y)
    if (xNumeric && yNumeric) {
      const difference = Number(x) - Number(y)
      if (difference !== 0) return difference
    } else if (xNumeric !== yNumeric) {
      return xNumeric ? -1 : 1
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

/**
 * Order two release versions the way semver does (`0.1.10` is newer than `0.1.9`,
 * and `1.0-rc.1` is older than `1.0`).
 *
 * @param {string} a - First version.
 * @param {string} b - Second version.
 * @returns {number | null} Negative, zero or positive, or `null` when either is not a version.
 */
export function compareReleaseVersions(a, b) {
  const left = RELEASE_VERSION_RE.exec(a.trim())
  const right = RELEASE_VERSION_RE.exec(b.trim())
  if (!left || !right) return null
  const leftParts = left[1].split('.').map(Number)
  const rightParts = right[1].split('.').map(Number)
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0)
    if (difference !== 0) return difference
  }
  const leftPre = left[2]
  const rightPre = right[2]
  if (leftPre === undefined || rightPre === undefined) {
    return leftPre === rightPre ? 0 : (leftPre === undefined ? 1 : -1)
  }
  return comparePrereleaseIdentifiers(leftPre, rightPre)
}

/**
 * Pick the newest release file among `UPDATE*.md` names. Versioned names win over an
 * unversioned `UPDATE.md`; names whose versions cannot be ordered fall back to text order.
 *
 * @param {readonly string[]} files - Candidate release filenames.
 * @returns {string | undefined} The newest filename.
 */
export function newestUpdateFile(files) {
  return [...files].sort((a, b) => {
    const order = compareReleaseVersions(updateFileVersion(a) ?? '', updateFileVersion(b) ?? '')
    if (order !== null) return order
    const aVersioned = updateFileVersion(a) !== null
    const bVersioned = updateFileVersion(b) !== null
    if (aVersioned !== bVersioned) return aVersioned ? 1 : -1
    return a < b ? -1 : (a > b ? 1 : 0)
  }).at(-1)
}
