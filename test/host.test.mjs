import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

const here = dirname(fileURLToPath(import.meta.url))
const bundleRoot = join(here, '..')

/**
 * Resolve `@deepseek-ai/schemastery` for the Host half: a local `npm install`
 * first, otherwise the running DSH profile named by `DSH_PROFILE_DIR`.
 * @returns the directory to link as the fixture's scoped package directory.
 */
function dependencyRoot() {
  const local = join(bundleRoot, 'node_modules', '@deepseek-ai')
  if (existsSync(local)) return local
  const profileDir = process.env.DSH_PROFILE_DIR
  if (profileDir === undefined) {
    throw new Error('run `npm install` first, or set DSH_PROFILE_DIR to the running DSH profile')
  }
  const profileModules = join(profileDir, 'node_modules', '@deepseek-ai')
  assert.ok(existsSync(profileModules), `no @deepseek-ai packages under ${profileDir}`)
  return profileModules
}

/**
 * Copy the Host half into a throwaway package whose dependency resolution
 * reaches a directory holding `@deepseek-ai/schemastery`, then import it.
 * @returns the module, the fixture root, and the cleanup function.
 */
async function loadHostModule() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-no-workspace-host-'))
  await copyFile(join(bundleRoot, 'index.js'), join(root, 'index.js'))
  await copyFile(join(bundleRoot, 'allocate.js'), join(root, 'allocate.js'))
  await copyFile(join(bundleRoot, 'package.json'), join(root, 'package.json'))
  await mkdir(join(root, 'node_modules'), { recursive: true })
  await symlink(dependencyRoot(), join(root, 'node_modules', '@deepseek-ai'), 'dir')
  const module = await import(pathToFileURL(join(root, 'index.js')).href)
  return { module, root, cleanup: () => rm(root, { recursive: true, force: true }) }
}

/** Let every pending microtask and promise-job settle. */
const settle = () => new Promise(resolve => setTimeout(resolve, 25))

/**
 * Build a Host context with the four services the plugin requires.
 * @param options - service overrides.
 * @returns the fake context, its records, and dispose helpers.
 */
function fakeHost(options = {}) {
  const state = {
    effects: [],
    events: new Map(),
    agents: new Map(),
    sessions: new Map(),
    workingDirectories: new Map(),
    createdRequests: [],
    counter: 0,
    listItems: [],
    disposed: [],
  }
  const workspaces = new Map()
  const registry = {
    archivedSessionIds: [],
    async create(path, title) {
      const canonical = await realpath(path)
      const existing = [...workspaces.values()].find(item => item.path === canonical)
      if (existing !== undefined) return existing
      const workspace = {
        id: `ws-${workspaces.size + 1}`,
        path: canonical,
        title: title ?? path,
        sessionIds: [],
      }
      workspaces.set(workspace.id, workspace)
      return workspace
    },
    get(id) { return workspaces.get(id) },
    list() { return [...workspaces.values()] },
  }
  const agents = {
    get(id) { return state.agents.get(id) },
  }
  const workingDirectory = {
    get(session) { return state.workingDirectories.get(session.id) ?? '/default-cwd' },
    async set(agent, path) {
      state.workingDirectories.set(agent.session.id, path)
      return path
    },
  }

  async function sessionCreate(request = {}) {
    state.createdRequests.push({ ...request })
    const workspace = request.workspaceId === undefined ? undefined : registry.get(request.workspaceId)
    const cwd = workspace?.path ?? request.cwd ?? '/default-cwd'
    let session = request.sessionId === undefined ? undefined : state.sessions.get(request.sessionId)
    if (session === undefined || session.header.cwd !== cwd) {
      state.counter += 1
      session = { id: `session-${state.counter}`, header: { cwd }, blank: true, effective: undefined }
      state.sessions.set(session.id, session)
      if (workspace !== undefined) workspace.sessionIds.push(session.id)
      state.agents.set(session.id, { session })
    }
    state.listItems = [...state.sessions.values()].map(item => ({
      sessionId: item.id,
      cwd: item.header.cwd,
      blank: item.blank,
    }))
    return { sessionId: session.id }
  }

  const controller = {
    create: sessionCreate,
    async list() {
      if (options.list === 'reject') throw new Error('list unavailable')
      return { items: state.listItems }
    },
  }

  const ctx = {
    logger: { info() {}, warn() {} },
    sessionController: controller,
    workspaceRegistry: registry,
    workingDirectory,
    agents,
    effect(callback, label) {
      const disposer = callback()
      state.effects.push({ label, disposer })
      return () => { disposer?.() }
    },
    on(name, listener) {
      state.events.set(name, listener)
      return () => { state.events.delete(name) }
    },
  }
  return { ctx, state, workspaces }
}

test('Host module exposes the documented settings schema', async () => {
  const { module, cleanup } = await loadHostModule()
  try {
    const schema = module.Config.toJSON()
    const root = schema.refs[schema.uid]
    assert.equal(root.type, 'object')
    const baseField = schema.refs[root.dict.baseDirectory]
    const titleField = schema.refs[root.dict.workspaceTitle]
    assert.equal(baseField.meta.default, '~/Documents/dsh-default-workspace')
    assert.equal(baseField.meta.volatile, true)
    assert.equal(titleField.meta.default, '无工作区')
    assert.equal(titleField.meta.volatile, true)
    assert.deepEqual(module.inject, ['sessionController', 'workspaceRegistry', 'workingDirectory', 'agents'])
  } finally {
    await cleanup()
  }
})

test('a location-less create allocates the first dated directory', async () => {
  const { module, cleanup } = await loadHostModule()
  const base = await mkdtemp(join(tmpdir(), 'dsh-no-workspace-base-'))
  try {
    const { ctx, state } = fakeHost()
    module.apply(ctx, { baseDirectory: base, workspaceTitle: '无工作区' })
    const result = await ctx.sessionController.create({})
    assert.equal(result.sessionId, 'session-1')
    const workspace = ctx.workspaceRegistry.list()[0]
    const canonicalBase = await realpath(base)
    assert.equal(workspace.title, '无工作区')
    assert.equal(workspace.path, canonicalBase)
    const dirs = await readdir(base)
    assert.equal(dirs.length, 1)
    const entries = await readdir(join(base, dirs[0]))
    assert.deepEqual(entries, ['001'])
    assert.equal(state.workingDirectories.get('session-1'), join(canonicalBase, dirs[0], '001'))
  } finally {
    await rm(base, { recursive: true, force: true })
    await cleanup()
  }
})

test('repeated new sessions reuse a blank and do not burn numbers', async () => {
  const { module, cleanup } = await loadHostModule()
  const base = await mkdtemp(join(tmpdir(), 'dsh-no-workspace-base-'))
  try {
    const { ctx } = fakeHost()
    module.apply(ctx, { baseDirectory: base })
    const first = await ctx.sessionController.create({})
    const second = await ctx.sessionController.create({})
    assert.equal(first.sessionId, second.sessionId)
    const day = (await readdir(base))[0]
    assert.deepEqual(await readdir(join(base, day)), ['001'])
  } finally {
    await rm(base, { recursive: true, force: true })
    await cleanup()
  }
})

test('concurrent creates receive distinct numbers', async () => {
  const { module, cleanup } = await loadHostModule()
  const base = await mkdtemp(join(tmpdir(), 'dsh-no-workspace-base-'))
  try {
    const { ctx } = fakeHost({ list: 'reject' })
    module.apply(ctx, { baseDirectory: base })
    const [a, b] = await Promise.all([
      ctx.sessionController.create({}),
      ctx.sessionController.create({}),
    ])
    assert.notEqual(a.sessionId, b.sessionId)
    const day = (await readdir(base))[0]
    assert.deepEqual((await readdir(join(base, day))).sort(), ['001', '002'])
  } finally {
    await rm(base, { recursive: true, force: true })
    await cleanup()
  }
})

test('explicit workspaces stay untouched', async () => {
  const { module, cleanup } = await loadHostModule()
  const base = await mkdtemp(join(tmpdir(), 'dsh-no-workspace-base-'))
  const other = await mkdtemp(join(tmpdir(), 'dsh-no-workspace-other-'))
  try {
    const { ctx, state } = fakeHost()
    module.apply(ctx, { baseDirectory: base })
    const workspace = await ctx.workspaceRegistry.create(other, 'Project')
    const result = await ctx.sessionController.create({ workspaceId: workspace.id })
    assert.equal(result.sessionId, 'session-1')
    assert.equal(state.workingDirectories.get('session-1'), undefined)
    assert.deepEqual(await readdir(other), [])
  } finally {
    await rm(base, { recursive: true, force: true })
    await rm(other, { recursive: true, force: true })
    await cleanup()
  }
})

test('agent creation assigns a directory, skipping subagents', async () => {
  const { module, cleanup } = await loadHostModule()
  const base = await mkdtemp(join(tmpdir(), 'dsh-no-workspace-base-'))
  try {
    const { ctx, state } = fakeHost()
    module.apply(ctx, { baseDirectory: base })
    await ctx.sessionController.create({})
    const workspace = ctx.workspaceRegistry.list()[0]
    const listener = state.events.get('agent/created')

    const resumed = { id: 'session-resumed', header: { cwd: workspace.path } }
    state.agents.set(resumed.id, { session: resumed })
    listener({ agent: state.agents.get(resumed.id) })
    await settle()
    const day = (await readdir(base))[0]
    assert.equal(state.workingDirectories.get('session-resumed'), join(await realpath(base), day, '002'))

    const subagent = { id: 'session-sub', header: { cwd: workspace.path, origin: 'subagent' } }
    state.agents.set(subagent.id, { session: subagent })
    listener({ agent: state.agents.get(subagent.id) })
    await settle()
    assert.equal(state.workingDirectories.get('session-sub'), undefined)
  } finally {
    await rm(base, { recursive: true, force: true })
    await cleanup()
  }
})

test('unloading restores the original create method', async () => {
  const { module, cleanup } = await loadHostModule()
  const base = await mkdtemp(join(tmpdir(), 'dsh-no-workspace-base-'))
  try {
    const { ctx, state } = fakeHost()
    module.apply(ctx, { baseDirectory: base })
    const patched = ctx.sessionController.create
    for (const effect of state.effects) effect.disposer?.()
    assert.notEqual(ctx.sessionController.create, patched)
    const result = await ctx.sessionController.create({})
    assert.equal(result.sessionId, 'session-1')
    assert.equal((await readdir(base)).length, 0)
  } finally {
    await rm(base, { recursive: true, force: true })
    await cleanup()
  }
})

test('a named Session from another directory is not turned into a cwd conflict', async () => {
  const { module, cleanup } = await loadHostModule()
  const base = await mkdtemp(join(tmpdir(), 'dsh-no-workspace-base-'))
  const other = await mkdtemp(join(tmpdir(), 'dsh-no-workspace-other-'))
  try {
    const { ctx } = fakeHost()
    module.apply(ctx, { baseDirectory: base })
    const project = await ctx.workspaceRegistry.create(other, 'Project')
    const elsewhere = await ctx.sessionController.create({ workspaceId: project.id })
    const result = await ctx.sessionController.create({ sessionId: elsewhere.sessionId })
    assert.notEqual(result.sessionId, elsewhere.sessionId)
    const canonicalBase = await realpath(base)
    const workspace = ctx.workspaceRegistry.list().find(item => item.path === canonicalBase)
    assert.ok(workspace.sessionIds.includes(result.sessionId))
  } finally {
    await rm(base, { recursive: true, force: true })
    await rm(other, { recursive: true, force: true })
    await cleanup()
  }
})
