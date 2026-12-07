/**
 * DSH Host half: new sessions default to "no workspace".
 *
 * A request that names neither a Workspace nor a cwd is served by one
 * auto-created Workspace (the "no workspace" group) and the new session's
 * effective working directory becomes `<base>/<yyyy-mm-dd>/<ddd>`. Sessions a
 * client explicitly starts in another Workspace keep that Workspace untouched.
 */
import { mkdir, realpath } from 'node:fs/promises'
import z from '@deepseek-ai/schemastery'
import {
  DEFAULT_BASE_DIRECTORY,
  DEFAULT_WORKSPACE_TITLE,
  expandHome,
  isScratchPath,
  nextScratchPath,
} from './allocate.js'

/** Services the takeover cannot work without. */
export const inject = ['sessionController', 'workspaceRegistry', 'workingDirectory', 'agents']

/** User-editable settings; both fields are live so the settings page edits them in place. */
export const Config = z.object({
  baseDirectory: z.string()
    .default(DEFAULT_BASE_DIRECTORY)
    .description('Scratch root. New sessions use <directory>/<yyyy-mm-dd>/<ddd>. `~` expands to the home directory.')
    .volatile(),
  workspaceTitle: z.string()
    .default(DEFAULT_WORKSPACE_TITLE)
    .description('Sidebar title of the Workspace that groups no-workspace sessions.')
    .volatile(),
})

/** Cordis' cross-copy symbol exposing the service object behind a context proxy. */
const ORIGINAL = Symbol.for('cordis.original')

/**
 * Read one setting, unwrapping schemastery's volatile reference.
 * @param value - parsed setting value or its stable reference.
 * @param fallback - value used for a blank or absent setting.
 * @returns the effective string.
 */
function settingString(value, fallback) {
  const raw = value !== null && typeof value === 'object' && typeof value.get === 'function'
    ? value.get()
    : value
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : fallback
}

/**
 * Start the no-workspace behavior for this plugin instance.
 * @param ctx - Host context carrying the Session, Workspace, and working-directory services.
 * @param config - resolved plugin config.
 */
export function apply(ctx, config) {
  const baseDirectory = () => expandHome(settingString(config?.baseDirectory, DEFAULT_BASE_DIRECTORY))
    ?? expandHome(DEFAULT_BASE_DIRECTORY)
  const workspaceTitle = () => settingString(config?.workspaceTitle, DEFAULT_WORKSPACE_TITLE)
  const warn = (message) => ctx.logger?.warn?.(`no-workspace: ${message}`)

  /** Canonical scratch root for the current setting; refreshed when the setting changes. */
  let canonicalBase

  /** Serialize directory allocation so concurrent creates never share a number. */
  let allocationQueue = Promise.resolve()

  /**
   * Run one allocation task after every earlier one settled.
   * @param task - allocation job.
   * @returns the job result.
   */
  const serialized = (task) => {
    const run = allocationQueue.then(task, task)
    allocationQueue = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * Resolve the canonical scratch root without creating anything.
   * @returns the `realpath` of the configured root, or `undefined` when it does not exist yet.
   */
  async function canonicalBasePath() {
    const requested = baseDirectory()
    if (canonicalBase?.requested === requested) return canonicalBase.path
    try {
      const path = await realpath(requested)
      canonicalBase = { requested, path }
      return path
    } catch {
      return undefined
    }
  }

  /**
   * Ensure the configured root and its Workspace registration.
   * @returns the durable Workspace that groups no-workspace sessions.
   */
  async function ensureAutoWorkspace() {
    const requested = baseDirectory()
    await mkdir(requested, { recursive: true })
    const path = await realpath(requested)
    canonicalBase = { requested, path }
    return await ctx.workspaceRegistry.create(requested, workspaceTitle())
  }

  /**
   * Allocate the next scratch directory for a Session and make it that
   * Session's effective working directory. Idempotent: a Session that already
   * works inside a scratch directory, or that belongs to another Workspace, is
   * left untouched.
   * @param agent - live Agent to steer.
   * @param workspace - the auto-created Workspace.
   */
  async function assignScratchDirectory(agent, workspace) {
    const session = agent.session
    if (session.header.origin === 'subagent') return
    if (session.header.cwd !== workspace.path) return
    if (isScratchPath(workspace.path, ctx.workingDirectory.get(session))) return
    await serialized(async () => {
      const live = ctx.agents.get(session.id)
      if (live === undefined) return
      if (isScratchPath(workspace.path, ctx.workingDirectory.get(live.session))) return
      const directory = await nextScratchPath(workspace.path)
      await ctx.workingDirectory.set(live, directory)
      ctx.logger?.info?.(`no-workspace: ${session.id} now works in ${directory}`)
    })
  }

  /**
   * Assign a scratch directory, containing every failure so creation still succeeds.
   * @param sessionId - created Session.
   * @param workspace - the auto-created Workspace.
   */
  async function safeAssign(sessionId, workspace) {
    const agent = ctx.agents.get(sessionId)
    if (agent === undefined) return
    try {
      await assignScratchDirectory(agent, workspace)
    } catch (error) {
      warn(`could not assign a scratch directory to ${sessionId}: ${String(error)}`)
    }
  }

  /**
   * List blank Sessions the Host may reuse, so repeated "New Session" presses
   * do not allocate directories for sessions nobody opens. Failures only skip
   * reuse.
   * @param workspace - the auto-created Workspace.
   * @returns reusable blank Session ids, newest activity first.
   */
  async function reusableBlankIds(workspace) {
    const control = new AbortController()
    const timer = setTimeout(() => control.abort(), 3000)
    try {
      const list = await ctx.sessionController.list({}, control.signal)
      const archived = new Set(ctx.workspaceRegistry.archivedSessionIds)
      return list.items
        .filter(item => item.blank
          && item.cwd === workspace.path
          && workspace.sessionIds.includes(item.sessionId)
          && !archived.has(item.sessionId))
        .map(item => item.sessionId)
    } catch (error) {
      warn(`reusable blank lookup failed: ${String(error)}`)
      return []
    } finally {
      clearTimeout(timer)
    }
  }

  const rawController = ctx.sessionController[ORIGINAL] ?? ctx.sessionController
  const hadOwnCreate = Object.hasOwn(rawController, 'create')
  const originalCreate = rawController.create

  /**
   * Create a Session; location-less requests are routed through the auto Workspace.
   * @param request - the Session Controller's create request.
   * @returns the created or reused Session.
   */
  async function patchedCreate(request = {}) {
    // `this` is the caller-bound Service view through the Typert gateway; fall
    // back to the raw instance for callers that invoke the function directly.
    const receiver = this ?? rawController
    const workspaceId = request.workspaceId
    if (workspaceId === undefined && request.cwd === undefined) {
      const workspace = await ensureAutoWorkspace()
      const blanks = await reusableBlankIds(workspace)
      // A caller-named blank is adopted only when it is reusable here; naming a
      // Session from another directory must not turn into a cwd conflict.
      const reusable = request.sessionId === undefined
        ? blanks[0]
        : blanks.find(id => id === request.sessionId)
      const next = { ...request, workspaceId: workspace.id }
      if (reusable === undefined) delete next.sessionId
      else next.sessionId = reusable
      const result = await originalCreate.call(receiver, next)
      await safeAssign(result.sessionId, workspace)
      return result
    }

    const result = await originalCreate.call(receiver, request)
    if (workspaceId !== undefined) {
      const base = await canonicalBasePath()
      const workspace = ctx.workspaceRegistry.get(workspaceId)
      if (base !== undefined && workspace !== undefined && workspace.path === base) {
        await safeAssign(result.sessionId, workspace)
      }
    }
    return result
  }

  const offAgentCreated = ctx.on('agent/created', ({ agent }) => {
    const requested = baseDirectory()
    const headerCwd = agent.session.header.cwd
    if (headerCwd === undefined) return
    if (canonicalBase?.requested === requested && headerCwd !== canonicalBase.path) return
    void (async () => {
      const base = canonicalBase?.requested === requested ? canonicalBase.path : await canonicalBasePath()
      if (base === undefined || headerCwd !== base) return
      const workspace = ctx.workspaceRegistry.list().find(item => item.path === base)
      if (workspace === undefined) return
      await safeAssign(agent.session.id, workspace)
    })().catch((error) => { warn(`directory assignment on agent creation failed: ${String(error)}`) })
  })

  ctx.effect(() => {
    rawController.create = patchedCreate
    return () => {
      if (hadOwnCreate) rawController.create = originalCreate
      else delete rawController.create
      offAgentCreated()
    }
  }, 'no-workspace: session creation takeover')
}
