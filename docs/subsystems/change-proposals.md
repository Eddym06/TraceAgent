# Change proposals

The change proposal seam of [ta-change-proposals](../../packages/session/change-proposals): an agent hands over the edits of a visual change, and the user sees their own app Before and After and decides. Nothing is written into the project until they apply it. The [package README](../../packages/session/change-proposals/README.md) owns configuration, what the copies hold, and the limits.

Source: [`packages/session/change-proposals/src/index.ts`](../../packages/session/change-proposals/src/index.ts)

## From an edit to a decision

1. The model calls `preview_change` with edits, a command, and a page. The edits are applied in memory, so a wrong one is refused before anything is copied.
2. `ctx.changeProposals.propose()` copies the project twice through [the workspace copy](workspace.md), gives both copies their dependencies, and writes the changed text into one.
3. Both versions start through [`ctx.shell`](shell.md) on free ports. The [agent browser](web.md) opens the same page of both in a clean context, on a desktop and a phone screen, and compares the pictures.
4. The servers stop and the copies are deleted. The texts and the pictures stay in the harness home, and the proposal is `ready`.
5. The user applies, discards, or asks for a change. A notice in the agent's next step says which. Asking for a change is an ordinary message; the agent answers with a proposal that names the earlier one in `basedOn`.

Applying compares every file with the text the comparison started from and the text it showed. A file that holds anything else makes the proposal `stale` and nothing is written.

## Proposal

`ProposalInfo` is what the session log records and the client shows. It holds no file text and no pictures.

```ts type-equiv
/** One proposal as the session log records it and the client shows it. */
interface ProposalInfo {
  readonly id: ProposalId
  /** Earlier proposal this one adjusts. */
  readonly basedOn?: ProposalId
  /** Short name of the change. */
  readonly title: string
  /** One sentence on what changes on screen. */
  readonly summary: string
  readonly state: ProposalState
  readonly stage?: ProposalStage
  /** Path and query of the captured page. */
  readonly page: string
  /** Whether the copies held the project's `.env` files, so the app used its real services. */
  readonly realData: boolean
  readonly files: readonly ProposalFile[]
  /** Captured screens; empty until the proposal is ready. */
  readonly views: readonly ProposalView[]
  readonly failure?: ProposalFailure
  /** Files that no longer have the content the comparison was made with. */
  readonly changedFiles?: readonly string[]
}
```

`ProposalState` is where it stands.

```ts type-equiv
/**
 * Where a proposal stands. `ready`, `conflict`, and `undone` can be applied;
 * `failed`, `stale`, and `discarded` are final.
 */
type ProposalState =
  /** The project is being copied and the edits are written into one of the copies. */
  | 'preparing'
  /** The current and the changed version are being started and captured. */
  | 'building'
  /** Before and After can be compared. The project is unchanged. */
  | 'ready'
  /** The edits are being written into the project. */
  | 'applying'
  /** The edits are in the project. */
  | 'applied'
  /** The user took an applied proposal back. */
  | 'undone'
  /** Before and After could not be shown. */
  | 'failed'
  /** The user turned the proposal down. */
  | 'discarded'
  /** A file of the proposal changed in the project after the comparison was made. */
  | 'stale'
  /** The project could not be written; every file is as it was. */
  | 'conflict'
```

A reopened session settles what a closed app left behind: an unfinished comparison becomes `failed`, and an interrupted write becomes `conflict`, which can be applied again.

## Log and projection

Each transition appends one ignorable `proposal/state` event with a `ProposalStateRecord`, so a build without this feature still opens the session. The `changeProposals` projection folds them into `ProposalList`, the last twenty proposals of the session with their newest state.

```ts type-equiv
/** The proposal after one transition, as the session log records it. */
interface ProposalStateRecord {
  readonly proposal: ProposalInfo
}
```

## Reading what was compared

The `changeProposals` Remote namespace serves the user's side: `apply`, `undo`, and `discard` answer with the proposal afterwards, `capture` with one picture, and `files` with the text of every file. A client asks for pictures and texts when it shows them.

```ts type-equiv
/** One captured page. */
interface ProposalCapture {
  readonly mediaType: 'image/png' | 'image/jpeg'
  /** Image bytes in Base64. */
  readonly data: string
}
```

```ts type-equiv
/** Both versions of one text file of a proposal. */
interface ProposalFileDiff extends ProposalFile {
  /** Content the project had; `null` for an added file. */
  readonly before: string | null
  /** Content the proposal writes; `null` for a deleted file. */
  readonly after: string | null
}
```

The calls fail with `change-proposal/not-found` when the proposal is unknown or its files are no longer kept, and with `change-proposal/wrong-state` when its state does not allow the action.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxchangeproposals--changeproposalservice"></a>

### `ctx.changeProposals` — `ChangeProposalService`

The proposals service.

```ts cordis-catalog
/**
 * Compare the project with and without some edits, and offer them to the user.
 * @param request - the edits, the app, and the page to show.
 * @returns the proposal once Before and After can be compared. The project is unchanged.
 * @throws {ProposalEditError} when the request cannot be carried out as written; nothing was recorded.
 * @throws {ProposalBuildError} when the comparison failed; the proposal says why.
 */
async propose(request: ProposalRequest): Promise<ProposalOutcome>

/**
 * Write a proposal into the project.
 * @param agent - agent of the session.
 * @param id - the proposal.
 * @returns the proposal afterwards: `applied`, `stale` when a file changed since the comparison, or `conflict` when
 *   the project could not be written. In the last two cases the project is as it was.
 */
@Remote('apply') async apply(agent: Agent, id: string): Promise<ProposalInfo>

/**
 * Take an applied proposal back out of the project.
 * @param agent - agent of the session.
 * @param id - the proposal.
 * @returns the proposal afterwards: `undone`, or still `applied` with the files somebody changed since.
 */
@Remote('undo') async undo(agent: Agent, id: string): Promise<ProposalInfo>

/**
 * Turn a proposal down, or call off one that is still being prepared.
 * @param agent - agent of the session.
 * @param id - the proposal.
 * @returns the proposal afterwards.
 */
@Remote('discard') async discard(agent: Agent, id: string): Promise<ProposalInfo>

/**
 * Read one captured page.
 * @param agent - agent of the session.
 * @param id - the proposal.
 * @param side - version of the app.
 * @param view - screen.
 * @returns the picture.
 */
@Remote('capture') async capture(agent: Agent, id: string, side: ProposalSide, view: ProposalViewName): Promise<ProposalCapture>

/**
 * Read both versions of every file of a proposal.
 * @param agent - agent of the session.
 * @param id - the proposal.
 * @returns the files by path.
 */
@Remote('files') async files(agent: Agent, id: string): Promise<ProposalFileDiff[]>
```

Types: [Agent](core.md)

Source: [`packages/session/change-proposals/src/index.ts`](../../packages/session/change-proposals/src/index.ts)
<!-- END GENERATED cordis-surface -->
