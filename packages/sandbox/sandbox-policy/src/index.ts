/**
 * The sandbox POLICY home (`ctx.sandboxPolicy`): the single owner of the
 * deployment's sandbox fallbacks plus per-session resolution: the file-effect
 * {@link SandboxMode}, the `workspace-write` root, and the override kit (the
 * `sandbox/mode` event, its fold, and its write path; the fold is the
 * `sandboxMode` session-projection unit registered here, while the event and
 * write path come from `./session-mode.ts`).
 * Before each agent request, the owner also contributes the resolved policy to
 * the cache-safe runtime-context snapshot. The agent loop logs that snapshot as
 * model history, so replay reconstructs the same mode and root the enforcing
 * consumers resolve without rewriting the stable system prompt.
 *
 * Enforcing filesystem, one-shot bash, and terminal backends read the SAME
 * resolved policy here. The context describes that policy without inventorying
 * capabilities, while each backend retains its own enforcement dialect and each
 * tool owns its operation-specific denial and escalation guidance. The service
 * reads session state once at each operation boundary; executors and providers
 * remain session-free.
 *
 * @module @eddym06/traceagent-sandbox-policy
 */

import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve as resolvePath, sep } from 'node:path'
import { Context, Service } from '@eddym06/cordis'
import { z as zod } from 'zod'
import z from '@eddym06/schemastery'
import type {} from '@eddym06/traceagent-agent'
import {
  approveEscalation, canonicalPath,
  type EscalationApproval, type SandboxExecutionPolicy, type SandboxMode,
} from '@eddym06/traceagent-sandbox'
import type { Session } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-session/types'
import type {} from '@eddym06/traceagent-session-projection'
import type {} from '@eddym06/traceagent-system-prompt'

export { SANDBOX_MODES, setSandboxMode } from './session-mode.ts'

/** Resolve filesystem identity before lexical normalization can erase symlink-sensitive components. */
function resolveWorkspaceRoot(path: string): string {
  return resolvePath(canonicalPath(path))
}

/**
 * Canonicalize a path that may not exist yet through its nearest existing ancestor,
 * so it compares like the canonical roots: a new file under the temp dir must not
 * look outside it just because Windows spells the temp dir by its 8.3 short name.
 */
function canonicalTarget(path: string): string {
  const parent = dirname(path)
  if (parent === path || existsSync(path)) return canonicalPath(path)
  return join(canonicalTarget(parent), basename(path))
}

/** Whether `target` is `root` itself or lies beneath it (both already canonical). */
function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/** Render the policy without claiming which capabilities are mounted. */
function renderPolicyContext(policy: SandboxExecutionPolicy): string {
  switch (policy.mode) {
    case 'read-only':
      return 'Current TraceAgent file policy: read-only. Any available operation enforced by the TraceAgent file sandbox cannot modify files in the standing mode. Do not refuse a required modification from this policy alone: try an available tool normally and follow any denial and escalation guidance it returns.'
    case 'workspace-write':
      return `Current TraceAgent file policy: workspace-write. Any available operation enforced by the TraceAgent file sandbox may modify files under the session workspace: ${JSON.stringify(policy.workspaceRoot)}. Some platform temporary areas may also be writable.`
    case 'danger-full-access':
      return 'Current TraceAgent file policy: danger-full-access. The TraceAgent file sandbox does not restrict file modifications by available operations.'
    /* v8 ignore next 4 -- SandboxMode is a typed same-process closed union; this branch is only the static exhaustiveness guard. */
    default: {
      const mode: never = policy.mode
      throw new Error(`unreachable sandbox mode: ${String(mode)}`)
    }
  }
}

declare module '@eddym06/cordis' {
  interface Context {
    sandboxPolicy: SandboxPolicyService
  }
}

/**
 * Plugin config: the deployment's sandbox default. All optional — `Config`
 * supplies the defaults (`mode: 'read-only'` is the fail-safe default; a
 * deployment that wants a workspace-writable agent opts in explicitly). The
 * runner choice is NOT here (it is the `ctx.sandbox` provider's config), nor
 * is any per-family knob: this is the one shared policy home.
 */
export interface Config {
  /** File-sandbox mode a session starts from (default: `read-only`). */
  mode?: SandboxMode
  /**
   * Fallback root for agentless calls and sessions without a cwd (default:
   * `process.cwd()`). Normal agent calls use their session cwd instead.
   */
  workspaceRoot?: string
}

/** Inputs that select the sandbox policy for one capability call. */
export interface SandboxPolicyRequest {
  /** Calling session; its immutable cwd becomes the workspace boundary. */
  session?: Session
  /** Explicit approved mode override, which outranks session policy. */
  mode?: SandboxMode
}

/** One read-only access to a path the confined policy may not cover, judged by {@link SandboxPolicyService.approveRead}. */
export interface ReadAccessRequest<A = object, C = string> {
  /** Calling session; its approvals are remembered for the rest of that session. */
  session?: Session
  /** Absolute path the tool is about to read, list or search. */
  path: string
  /** Whether `path` is a directory root (searched or listed) rather than one file. */
  directory: boolean
  /** Workspace root that replaces the session's, e.g. an isolated branch view. */
  workspaceRoot?: string
  /** The approval ingredients the calling tool holds. */
  approval: EscalationApproval<A, C>
}

/** The sandbox-mode projection's state schema (state equals the public shape). */
const sandboxModeStateSchema = zod.union([
  zod.literal('read-only'),
  zod.literal('workspace-write'),
  zod.literal('danger-full-access'),
]).nullable()

type SandboxModeState = zod.infer<typeof sandboxModeStateSchema>

declare module '@eddym06/traceagent-session/types' {
  interface SessionEventMap {
    /**
     * The complete set of directories whose reads the user approved in this
     * session — log-only (like `approval/*`): durable, replayable, and never in
     * the model transcript. Every change records the whole post-change list.
     */
    'sandbox/read-grants': {
      /** Canonical directories outside the workspace that reads may enter freely. */
      directories: string[]
    }
  }
}

declare module '@eddym06/traceagent-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Last logged sandbox-mode override, or null before one (deployment default applies at resolve time). */
    sandboxMode: SandboxModeState
    /** Directories approved for reads outside the workspace, in approval order. */
    sandboxReadGrants: string[]
  }

  interface SessionProjectionMap {
    /** Directories approved for reads outside the workspace, in approval order. */
    sandboxReadGrants: string[]
  }
}

/** The sandbox read-grant projection's state schema (state equals the public shape). */
const sandboxReadGrantsSchema = zod.array(zod.string())

/**
 * The sandbox-policy service (`ctx.sandboxPolicy`). Owns the deployment
 * default mode, fallback workspace root, and current request-time policy
 * section. Tool layers call {@link resolve} for each execution so a session's
 * mode log and immutable cwd travel together to every enforcing capability.
 */
export class SandboxPolicyService extends Service {
  // Inline schema call: the config catalog walks `static Config` statically.
  static Config: z<Config> = z.object({
    mode: z.union(['read-only', 'workspace-write', 'danger-full-access'] as const).default('read-only'),
    // No schema default: process.cwd() is resolved in the constructor so the
    // stored root is always absolute regardless of how it was supplied.
    workspaceRoot: z.string(),
  })

  static inject = ['sessionProjections']

  /** The deployment default mode — the fallback beneath a session override. */
  readonly defaultMode: SandboxMode
  /** The absolute `workspace-write` fallback root for calls without a session cwd. */
  readonly workspaceRoot: string
  /** Product-owned directories read without asking; a path repeats once per owner. */
  private readonly trustedReadRoots: string[] = []

  constructor(ctx: Context, config: Config) {
    super(ctx, 'sandboxPolicy')
    // schemastery (static Config) already filled `mode`; the cast records that
    // runtime fact. `workspaceRoot` has NO schema default, so its fallback to
    // the process cwd is real branching, resolved absolute either way.
    this.defaultMode = config.mode as SandboxMode
    this.workspaceRoot = resolveWorkspaceRoot(config.workspaceRoot ?? process.cwd())

    ctx.sessionProjections.register({
      key: 'sandboxMode',
      stateVersion: 1,
      stateSchema: sandboxModeStateSchema,
      init: () => null,
      apply: (state, event) => (event.type === 'sandbox/mode' ? event.data.mode : state),
    })
    ctx.sessionProjections.register({
      key: 'sandboxReadGrants',
      stateVersion: 1,
      stateSchema: sandboxReadGrantsSchema,
      init: () => [],
      apply: (state, event) => (event.type === 'sandbox/read-grants' ? event.data.directories : state),
      wire: { viewSchema: sandboxReadGrantsSchema, view: state => state },
    })

    ctx.inject(['systemPrompt'], (scope: Context) => {
      scope.systemPrompt.context({
        name: 'sandbox:policy',
        order: scope.systemPrompt.getContextOrder('SANDBOX_POLICY'),
        text: (context) => {
          const session = context.agent?.session
          return session === undefined
            ? ''
            : renderPolicyContext(this.resolve({ session }))
        },
      })
    })
  }

  /**
   * Resolve the complete policy for one capability call. An approved explicit
   * mode outranks the session's last `sandbox/mode` event, which outranks the
   * deployment default. A session cwd is its workspace-write boundary; the
   * configured root is the fallback for agentless calls and sessions without a
   * cwd.
   * @param request - optional session and approved mode override.
   * @returns the fully resolved per-call mode and absolute workspace root.
   */
  resolve(request: SandboxPolicyRequest = {}): SandboxExecutionPolicy {
    const { session } = request
    return {
      mode: request.mode ?? (session === undefined ? undefined : this.overrideOf(session)) ?? this.defaultMode,
      workspaceRoot: resolveWorkspaceRoot(session?.header.cwd ?? this.workspaceRoot),
      ...session === undefined ? {} : { sessionId: session.id },
    }
  }

  /**
   * Let the read tools enter a directory without asking, for content the
   * deployment or the person installed for the agent, such as skill folders.
   * @param directory - directory outside any workspace.
   * @returns the disposer that withdraws this owner's trust.
   */
  trustReadRoot(directory: string): () => void {
    const root = canonicalPath(directory)
    this.trustedReadRoots.push(root)
    return () => {
      const at = this.trustedReadRoots.indexOf(root)
      if (at >= 0) this.trustedReadRoots.splice(at, 1)
    }
  }

  /**
   * Gate a read, listing or search of a path outside the session's workspace.
   * Under `danger-full-access` nothing is asked. Under a confined mode the
   * workspace, the platform temp areas and every directory the user already
   * approved in this session are read freely; anything else asks the user
   * through the approval channel before the tool touches the disk, and an
   * approval covers that directory (or the searched root) for the rest of the
   * session. This governs the model-facing read tools only: a shell command is
   * confined by its own sandbox backend.
   * @param request - the path, its kind, the session and the approval ingredients.
   * @throws when the user rejects or cancels, or no approval channel can answer.
   */
  async approveRead<A, C>(request: ReadAccessRequest<A, C>): Promise<void> {
    const { session } = request
    const policy = this.resolve(session === undefined ? {} : { session })
    if (policy.mode === 'danger-full-access') return
    const target = canonicalTarget(resolvePath(request.path))
    const granted = session === undefined ? [] : this.readGrantsOf(session)
    const free = [request.workspaceRoot ?? policy.workspaceRoot, '/tmp', tmpdir()].map(canonicalPath)
    if ([...free, ...this.trustedReadRoots, ...granted].some(root => isInside(root, target))) return
    const directory = request.directory ? target : dirname(target)
    await approveEscalation(
      {
        requestedMode: 'danger-full-access',
        justification: `read ${target}`,
        effectiveMode: policy.mode,
        subject: 'read',
        reason: `read files outside the workspace in ${directory} (allowed for the rest of this session)`,
      },
      request.approval,
    )
    if (session === undefined) return
    this.appendReadGrants(session, [...granted, directory])
  }

  /**
   * List the directories whose reads this session may enter freely without
   * asking again. The value is folded from the session log, so it survives
   * restart and matches the `sandboxReadGrants` client projection.
   * @param session - session whose approvals are read.
   * @returns the approved directories in approval order.
   */
  readGrants(session: Session): readonly string[] {
    return this.readGrantsOf(session)
  }

  /**
   * Revoke one directory approved for reads outside the workspace. The next
   * read inside it asks again. The event records the complete remaining list,
   * so replay and the client projection see the same revocation.
   * @param session - session whose approval is revoked.
   * @param directory - directory to revoke, as listed in the `sandboxReadGrants` projection.
   * @returns whether the directory held a grant and was removed.
   */
  revokeRead(session: Session, directory: string): boolean {
    const target = canonicalPath(resolvePath(directory))
    const granted = this.readGrantsOf(session)
    if (!granted.includes(target)) return false
    this.appendReadGrants(session, granted.filter(grant => grant !== target))
    return true
  }

  /**
   * Read the session override without applying the deployment default.
   * @param session - session whose log supplies the override.
   * @returns the last logged mode, or `undefined` without one.
   */
  overrideOf(session: Session): SandboxMode | undefined {
    return this.ctx.sessionProjections.stateOf(session, 'sandboxMode') ?? undefined
  }

  /** The session's approved read directories, folded from its log. */
  private readGrantsOf(session: Session): string[] {
    const grants = this.ctx.sessionProjections.stateOf(session, 'sandboxReadGrants')
    /* v8 ignore next 3 -- the constructor registers this key on the service fiber; it cannot disappear while this service is alive. */
    if (grants === undefined) {
      throw new Error('sandboxPolicy requires the sandboxReadGrants projection it registers')
    }
    return grants
  }

  /** Record the complete post-change grant list on the session log. */
  private appendReadGrants(session: Session, directories: string[]): void {
    session.append('sandbox/read-grants', { directories })
  }
}

export default SandboxPolicyService
