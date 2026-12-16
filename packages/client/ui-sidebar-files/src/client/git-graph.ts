import type { WorkspaceGitHistoryEntry } from '@eddym06/traceagent-api-workspace-git/types'

/** A topological row: real commit node and lane segments joining adjacent rows. */
export interface GraphRow {
  readonly commit: WorkspaceGitHistoryEntry
  readonly lane: number
  readonly width: number
  readonly paths: readonly { lane: number; d: string }[]
}

/**
 * Keep each pending parent in a stable lane; merges join existing parent lanes.
 * @param entries - entries to process.
 * @returns one graph row per history entry, in order.
 */
export function layoutHistory(entries: readonly WorkspaceGitHistoryEntry[]): GraphRow[] {
  const lanes: (string | null)[] = []
  const x = (lane: number): number => 12 + lane * 16
  return entries.map((commit) => {
    const before = [...lanes]
    let lane = lanes.indexOf(commit.hash)
    if (lane < 0) {
      lane = lanes.indexOf(null)
      if (lane < 0) lane = lanes.length
      lanes[lane] = commit.hash
    }
    lanes[lane] = null
    const paths: { lane: number; d: string }[] = []
    if (before[lane] === commit.hash) paths.push({ lane, d: `M ${x(lane)} 0 V 27` })
    commit.parents.forEach((parent) => {
      let target = lanes.indexOf(parent)
      if (target < 0) {
        target = lanes.indexOf(null)
        if (target < 0) target = lanes.length
        lanes[target] = parent
      }
      paths.push({ lane: target, d: target === lane
        ? `M ${x(lane)} 27 V 54`
        : `M ${x(lane)} 27 C ${x(lane)} 43 ${x(target)} 38 ${x(target)} 54` })
    })
    before.forEach((hash, other) => {
      if (hash !== null && other !== lane && lanes[other] === hash) {
        paths.push({ lane: other, d: `M ${x(other)} 0 V 54` })
      }
    })
    const width = Math.max(lanes.length, before.length, lane + 1) * 16 + 8
    while (lanes.length > 0 && lanes.at(-1) === null) lanes.pop()
    return { commit, lane, width, paths }
  })
}
