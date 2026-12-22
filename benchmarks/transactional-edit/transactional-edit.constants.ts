/** Fixed shape of the synthetic workspace the transactional-edit benchmark edits. */

/** Small and large edits; the large one touches four times the files. */
export const SMALL_FILES = 16
export const LARGE_FILES = 64
/** Lines in each synthetic source file; one line per file is edited. */
export const LINES_PER_FILE = 120
/** Failed edits per worker, each rolled back; the median is the measured rollback time. */
export const FAULT_ROUNDS = 5
