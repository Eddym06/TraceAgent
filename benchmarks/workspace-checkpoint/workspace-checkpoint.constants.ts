/** Fixed shape of the synthetic workspace captured by the checkpoint benchmark. */

/**
 * Files per directory. Every file of a size lives in one directory because a scan queues one task per
 * directory entry at once, so the length of the waiting line equals the directory size.
 */
export const FILES_PER_DIRECTORY = 50_000
/** Captures after the first with nothing changed; the median is the measured value. */
export const WARM_CAPTURES = 3
/** Files rewritten before the last capture. */
export const EDITED_FILES = 20
/** Small and large workspaces; the large one has four times the files. */
export const SMALL_FILES = 10_000
export const LARGE_FILES = 40_000
