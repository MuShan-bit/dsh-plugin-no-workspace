import assert from 'node:assert/strict'
import test from 'node:test'

/** Minimal React stand-in; the module test never renders a component. */
const React = {
  createElement: (...args) => ({ args }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
}

/**
 * Load client.js with a captured module-loader definition.
 * @returns the loaded definition plus the disposal log.
 */
async function loadClientModule() {
  const captured = []
  globalThis.window = { __ModuleLoader__: { load: (definition) => { captured.push(definition) } } }
  await import(`../client.js?test=${Date.now()}`)
  assert.equal(captured.length, 1)
  return captured[0]
}

/**
 * Build a fake browser context recording effects and slot registrations.
 * @param sessions - overrides for the sessions service.
 * @returns the context plus its recording buckets.
 */
function fakeContext({ sessions = {} } = {}) {
  const effects = []
  const registrations = []
  const localeCalls = []
  const prototypeUi = {
    startSession(workspaceId, options) {
      prototypeUi.calls.push({ workspaceId, options })
    },
  }
  prototypeUi.calls = []
  const ui = Object.create(prototypeUi)
  ui.openSession = (id) => { ui.opened = id }
  const ctx = {
    effect(callback, label) {
      const disposer = callback()
      effects.push({ label, disposer })
      return () => { disposer?.() }
    },
    locale: {
      register(ns, dicts) {
        localeCalls.push({ ns, dicts })
        return () => {}
      },
      bind: () => (key, vars) => {
        const dict = localeCalls[0]?.dicts?.zh ?? {}
        const value = dict[key] ?? key
        return vars === undefined ? value : value.replaceAll(`{${vars.key}}`, vars.value)
      },
    },
    slots: {
      inject(name, callback) {
        registrations.push({ name, options: callback() })
        return () => {}
      },
      register(options, component) {
        registrations.push({ name: options.name, options, component })
        return () => {}
      },
    },
    sessions: {
      create: async (options) => {
        sessions.creates?.push(options)
        return 'session-test'
      },
      binding: () => undefined,
      ...sessions,
    },
    uiWorkspace: ui,
    get: (name) => (name === 'conversation' ? undefined : undefined),
  }
  return { ctx, effects, registrations, localeCalls, ui }
}

test('client module registers the settings page and takes over unscoped new sessions', async () => {
  const definition = await loadClientModule()
  assert.equal(definition.id, 'dsh-plugin-no-workspace')
  const plugin = definition.factory((name) => {
    assert.equal(name, 'react')
    return React
  })
  assert.deepEqual(plugin.inject, ['slots', 'sessions', 'uiWorkspace', 'locale'])

  const { ctx, effects, registrations, localeCalls, ui } = fakeContext()
  plugin.apply(ctx)

  // Locale + settings page are registered.
  assert.equal(localeCalls[0].ns, 'no-workspace')
  assert.ok(localeCalls[0].dicts.zh.summary.includes('新建会话'))
  const page = registrations.find(entry => entry.name === 'plugins.row.config')
  assert.equal(page.options.key, 'dsh-plugin-no-workspace#no-workspace')
  assert.equal(typeof page.component, 'function')
  assert.equal(page.component({ view: 'summary', t: ctx.locale.bind('no-workspace') }), localeCalls[0].dicts.zh.summary)

  // The unscoped action creates through the Host and opens the created session.
  ui.startSession()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(ui.calls, [])
  assert.equal(ui.opened, 'session-test')

  // An explicit Workspace still goes to the shipped action.
  ui.startSession('ws-1', { agentPreset: 'standard' })
  assert.deepEqual(ui.calls, [{ workspaceId: 'ws-1', options: { agentPreset: 'standard' } }])

  // Unloading restores the original service method.
  for (const effect of effects) effect.disposer?.()
  assert.equal(Object.hasOwn(ui, 'startSession'), false)
  ui.startSession('ws-2')
  assert.deepEqual(ui.calls.at(-1), { workspaceId: 'ws-2', options: undefined })
})

test('client module forwards the agent preset to the Host session create call', async () => {
  const definition = await loadClientModule()
  const plugin = definition.factory(() => React)
  const creates = []
  const { ctx, ui } = fakeContext({ sessions: { create: async (options) => { creates.push(options); return 's2' } } })
  plugin.apply(ctx)
  ui.startSession(undefined, { agentPreset: 'ptc' })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(creates, [{ agentPreset: 'ptc' }])
  assert.equal(ui.opened, 's2')
})

test('settings page uses the host primary-fill/foreground pair in both themes', async () => {
  const definition = await loadClientModule()
  const plugin = definition.factory(() => React)
  const { ctx, registrations } = fakeContext()
  plugin.apply(ctx)
  const page = registrations.find(entry => entry.name === 'plugins.row.config')

  const tree = page.component({
    view: 'page',
    t: ctx.locale.bind('no-workspace'),
    form: {
      state: {
        status: 'ready',
        value: { baseDirectory: '~/Documents/dsh-default-workspace', workspaceTitle: '无工作区' },
        revision: 1,
        writable: true,
      },
      mutate: async () => true,
    },
  })

  /** Collect every rendered element of one type. */
  const collect = (node, type, found = []) => {
    if (node === null || typeof node !== 'object' || !Array.isArray(node.args)) return found
    const [elementType, , ...children] = node.args
    if (elementType === type) found.push(node)
    for (const child of children) {
      if (Array.isArray(child)) child.forEach(grandchild => collect(grandchild, type, found))
      else collect(child, type, found)
    }
    return found
  }

  const styles = collect(tree, 'style')
  assert.equal(styles.length, 1)
  const css = styles[0].args[2]
  assert.match(css, /\.nows-primary \{[^}]*background: var\(--dsw-alias-button-primary-fill\)/)
  assert.match(css, /\.nows-primary \{[^}]*color: var\(--dsw-alias-label-primary-foreground\)/)
  assert.doesNotMatch(css, /#fff/i)

  const buttons = collect(tree, 'button')
  assert.equal(buttons.length, 2)
  assert.equal(buttons[0].args[1].className, 'nows-btn nows-primary')
  assert.equal(buttons[1].args[1].className, 'nows-btn nows-secondary')
})
