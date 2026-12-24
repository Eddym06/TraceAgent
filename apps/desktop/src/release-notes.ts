/** Release notes stored for the first launch of an installed Desktop release. */

/** Notes the updater portal currently serves. */
export interface RemoteReleaseNotes {
  readonly updateFile?: string
  readonly updateVersion?: string
  readonly updateMarkdown?: string
}

/** Notes for one exact release. */
export interface ReleaseNotes {
  readonly file: string
  readonly version: string
  readonly markdown: string
}

/**
 * Select the notes of the release being installed. The portal is updated after the Desktop
 * release is published, so it can still serve the notes of an older version.
 * @param version - version being installed.
 * @param remote - notes the portal serves, if it answered.
 * @returns the portal's notes when they belong to `version`, otherwise a heading for `version`.
 */
export function releaseNotesFor(version: string, remote: RemoteReleaseNotes | null): ReleaseNotes {
  if (remote?.updateVersion === version && remote.updateFile !== undefined && remote.updateMarkdown !== undefined) {
    return { file: remote.updateFile, version, markdown: remote.updateMarkdown }
  }
  return { file: `UPDATEv${version}.md`, version, markdown: `# Novedades de TraceAgent v${version}\n` }
}
