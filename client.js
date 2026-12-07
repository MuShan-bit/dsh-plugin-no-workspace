/**
 * DSH Client half: no-workspace new sessions and the plugin's settings page.
 *
 * - Takes over the unscoped New Session action (sidebar "+", Cmd/Ctrl+N and
 *   the EmptyHero prompt): the Host is asked for a session with no Workspace
 *   and resolves the dated scratch directory itself.
 * - Adds the plugin's settings page to the Plugins page, editing the Host
 *   Config's live fields (`baseDirectory`, `workspaceTitle`).
 *
 * Explicit Workspace picks (a Workspace row's "+", the hero picker) are left
 * to the shipped flow.
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-no-workspace',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'no-workspace'
    const PACKAGE = 'dsh-plugin-no-workspace'
    const ROW_ID = 'no-workspace'
    const ORIGINAL = Symbol.for('cordis.original')

    const zh = {
      summary: '新建会话不再需要选择工作区，自动使用「基础目录/日期/编号」作为工作目录。',
      'field.base.label': '基础目录',
      'field.base.hint': '新会话使用 <基础目录>/<年-月-日>/<编号>（如 `001`）。支持 `~`，留空则使用默认值。',
      'field.title.label': '工作区名称',
      'field.title.hint': '侧栏中承载这些会话的分组名称；仅在首次创建该分组时生效，之后可在侧栏直接重命名。',
      'layout.title': '目录规则',
      'layout.example': '~/Documents/dsh-default-workspace/2026-12-07/001',
      'action.save': '保存',
      'action.reset': '恢复默认',
      'status.loading': '正在读取配置…',
      'status.unavailable': '当前连接无法读取插件配置。',
      'status.noform': '该插件条目暂不可配置（配置表单不可用）。',
      'status.saved': '已保存。',
      'status.rejected': '保存被拒绝，请刷新后重试。',
      'status.failed': '保存失败：{message}',
      'status.empty': '值不能为空。',
    }

    const en = {
      summary: 'New sessions no longer ask for a Workspace; each one runs in <base>/<date>/<number>.',
      'field.base.label': 'Base directory',
      'field.base.hint': 'New sessions use <base>/<yyyy-mm-dd>/<number> (for example `001`). `~` expands to your home directory; leave blank for the default.',
      'field.title.label': 'Workspace title',
      'field.title.hint': 'Sidebar title of the group that holds these sessions; it applies when the group is first created, and the sidebar rename takes over afterwards.',
      'layout.title': 'Directory rule',
      'layout.example': '~/Documents/dsh-default-workspace/2026-12-07/001',
      'action.save': 'Save',
      'action.reset': 'Restore defaults',
      'status.loading': 'Reading configuration…',
      'status.unavailable': 'This connection cannot read the plugin configuration.',
      'status.noform': 'This plugin entry is not configurable right now (no config form available).',
      'status.saved': 'Saved.',
      'status.rejected': 'The save was refused; refresh and try again.',
      'status.failed': 'Save failed: {message}',
      'status.empty': 'This value cannot be empty.',
    }

    const styles = {
      page: {
        display: 'grid',
        gap: '18px',
        maxWidth: '560px',
        padding: '2px 0 10px',
        font: 'inherit',
        color: 'var(--dsw-alias-label-primary)',
      },
      field: { display: 'grid', gap: '6px' },
      label: { fontSize: '13px', fontWeight: '500', color: 'var(--dsw-alias-label-primary)' },
      input: {
        boxSizing: 'border-box',
        width: '100%',
        padding: '8px 10px',
        borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        fontSize: '13px',
      },
      hint: { margin: 0, fontSize: '12px', lineHeight: '1.55', color: 'var(--dsw-alias-label-secondary)' },
      rule: {
        display: 'grid',
        gap: '6px',
        padding: '12px 14px',
        borderRadius: '10px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      ruleTitle: { fontSize: '12px', fontWeight: '600', color: 'var(--dsw-alias-label-secondary)' },
      code: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: '12px',
        color: 'var(--dsw-alias-label-primary)',
        wordBreak: 'break-all',
      },
      actions: { display: 'flex', gap: '8px', alignItems: 'center' },
      status: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
      error: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' },
    }

    /**
     * Component-local button styles. The primary pair is the host's own
     * `button-primary-fill` / `label-primary-foreground` combination, so the
     * label stays readable in both themes: the fill is ink in light mode and
     * near-white in dark mode, and the foreground follows it.
     */
    const buttonStyles = `
      .nows-btn { font: inherit; font-size: 13px; line-height: 1.2; padding: 7px 14px; border-radius: 8px; cursor: pointer; }
      .nows-btn:disabled { cursor: default; opacity: 0.55; }
      .nows-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .nows-primary { border: 1px solid var(--dsw-alias-button-primary-fill); background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); }
      .nows-secondary { border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); }
      @media (hover: hover) {
        .nows-primary:hover:not(:disabled) { border-color: var(--dsw-alias-button-primary-hover); background: var(--dsw-alias-button-primary-hover); }
        .nows-secondary:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
      }
    `

    /**
     * Read both editable values from the Host-owned form snapshot.
     * @param snapshot - settings form snapshot supplied by the Plugins page.
     * @returns current strings for the two fields.
     */
    function currentValues(snapshot) {
      const value = snapshot?.value ?? {}
      return {
        base: typeof value.baseDirectory === 'string' ? value.baseDirectory : '',
        title: typeof value.workspaceTitle === 'string' ? value.workspaceTitle : '',
      }
    }

    /**
     * The plugin's configuration page (and its row description fallback).
     * @param props - owner view/form values plus the injected translator.
     * @returns the summary line, or the editable form.
     */
    function ConfigPage(props) {
      const t = props.t ?? ((key) => key)
      const form = props.form
      const snapshot = form?.state
      const { base: currentBase, title: currentTitle } = currentValues(snapshot)
      const [base, setBase] = React.useState(currentBase)
      const [title, setTitle] = React.useState(currentTitle)
      const [busy, setBusy] = React.useState(false)
      const [message, setMessage] = React.useState(null)
      const [failed, setFailed] = React.useState(false)

      React.useEffect(() => { setBase(currentBase) }, [currentBase])
      React.useEffect(() => { setTitle(currentTitle) }, [currentTitle])

      if (props.view === 'summary') return t('summary')
      if (form === undefined) return h('p', { style: styles.status }, t('status.noform'))
      if (snapshot === undefined || snapshot.status === 'loading') return h('p', { style: styles.status }, t('status.loading'))
      if (snapshot.status === 'unavailable') return h('p', { style: styles.status }, t('status.unavailable'))

      const writable = snapshot.writable !== false
      const disabled = busy || !writable
      const nextBase = base.trim()
      const nextTitle = title.trim()
      const dirty = (nextBase !== '' && nextBase !== currentBase)
        || (nextTitle !== '' && nextTitle !== currentTitle)
      const emptyField = (nextBase !== currentBase && nextBase === '')
        || (nextTitle !== currentTitle && nextTitle === '')

      /**
       * Submit changed fields with the revision the page read.
       */
      const save = async () => {
        if (form === undefined || !writable) return
        const ops = []
        if (nextBase !== '' && nextBase !== currentBase) ops.push({ op: 'set', path: ['baseDirectory'], value: nextBase })
        if (nextTitle !== '' && nextTitle !== currentTitle) ops.push({ op: 'set', path: ['workspaceTitle'], value: nextTitle })
        if (ops.length === 0) return
        setBusy(true)
        setFailed(false)
        setMessage(null)
        try {
          const accepted = await form.mutate(ops, snapshot.revision)
          setFailed(!accepted)
          setMessage(accepted ? t('status.saved') : t('status.rejected'))
        } catch (error) {
          setFailed(true)
          setMessage(t('status.failed').replace('{message}', error instanceof Error ? error.message : String(error)))
        } finally {
          setBusy(false)
        }
      }

      /**
       * Drop both overrides so the shipped defaults apply again.
       */
      const reset = async () => {
        if (form === undefined || !writable) return
        setBusy(true)
        setFailed(false)
        setMessage(null)
        try {
          const accepted = await form.mutate([
            { op: 'unset', path: ['baseDirectory'] },
            { op: 'unset', path: ['workspaceTitle'] },
          ], snapshot.revision)
          setFailed(!accepted)
          setMessage(accepted ? t('status.saved') : t('status.rejected'))
        } catch (error) {
          setFailed(true)
          setMessage(t('status.failed').replace('{message}', error instanceof Error ? error.message : String(error)))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { style: styles.page },
        h('style', { key: 'no-workspace-button-styles' }, buttonStyles),
        h('label', { style: styles.field, htmlFor: 'no-workspace-base' },
          h('span', { style: styles.label }, t('field.base.label')),
          h('input', {
            id: 'no-workspace-base',
            style: styles.input,
            type: 'text',
            value: base,
            spellCheck: false,
            autoComplete: 'off',
            disabled,
            placeholder: '~/Documents/dsh-default-workspace',
            onChange: (event) => { setBase(event.target.value); setMessage(null) },
          }),
          h('p', { style: styles.hint }, t('field.base.hint')),
        ),
        h('label', { style: styles.field, htmlFor: 'no-workspace-title' },
          h('span', { style: styles.label }, t('field.title.label')),
          h('input', {
            id: 'no-workspace-title',
            style: styles.input,
            type: 'text',
            value: title,
            spellCheck: false,
            autoComplete: 'off',
            disabled,
            onChange: (event) => { setTitle(event.target.value); setMessage(null) },
          }),
          h('p', { style: styles.hint }, t('field.title.hint')),
        ),
        h('div', { style: styles.rule },
          h('span', { style: styles.ruleTitle }, t('layout.title')),
          h('code', { style: styles.code }, t('layout.example')),
        ),
        h('div', { style: styles.actions },
          h('button', {
            type: 'button',
            className: 'nows-btn nows-primary',
            disabled: disabled || !dirty || emptyField,
            onClick: () => { void save() },
          }, t('action.save')),
          h('button', {
            type: 'button',
            className: 'nows-btn nows-secondary',
            disabled,
            onClick: () => { void reset() },
          }, t('action.reset')),
        ),
        failed
          ? h('p', { style: styles.error }, message ?? '')
          : message === null ? null : h('p', { style: styles.status }, message),
      )
    }

    /**
     * Seed the new session's composer with the options the caller passed.
     * @param ctx - client context.
     * @param sessionId - created session.
     * @param draft - initialization options without the agent preset.
     */
    function initializeDraft(ctx, sessionId, draft) {
      const initialize = draft.prompt !== undefined
        || (draft.whenDraftExists ?? (draft.clearPreviousDraft === true ? 'replace' : 'keep')) === 'replace'
      if (!initialize) return
      try {
        const binding = ctx.sessions.binding(sessionId)
        if (binding === undefined) return
        const conversation = ctx.get('conversation')
        conversation?.input?.requestDraftInitialization(binding, draft)
      } catch (error) {
        console.warn('[no-workspace] could not seed the new session draft:', error)
      }
    }

    /**
     * Create a no-workspace session through the Host and open it.
     * @param ctx - client context.
     * @param options - the caller's StartSessionOptions.
     */
    async function launch(ctx, options) {
      const { agentPreset, ...draft } = options ?? {}
      let sessionId
      try {
        sessionId = await ctx.sessions.create(agentPreset === undefined ? {} : { agentPreset })
      } catch (error) {
        console.error('[no-workspace] could not create a no-workspace session:', error)
        return
      }
      if (options !== undefined) initializeDraft(ctx, sessionId, draft)
      ctx.uiWorkspace.openSession(sessionId)
    }

    /**
     * Replace the unscoped `startSession` action; explicit Workspaces keep the shipped flow.
     * @param ctx - client context.
     * @returns disposer restoring the original action.
     */
    function installSessionTakeover(ctx) {
      const ui = ctx.uiWorkspace
      if (ui === undefined) return undefined
      const raw = ui[ORIGINAL] ?? ui
      if (typeof raw.startSession !== 'function') return undefined
      const hadOwn = Object.hasOwn(raw, 'startSession')
      const original = raw.startSession
      raw.startSession = function startSession(workspaceId, options) {
        if (workspaceId !== undefined) return original.call(this, workspaceId, options)
        void launch(ctx, options)
        return undefined
      }
      return () => {
        if (hadOwn) raw.startSession = original
        else delete raw.startSession
      }
    }

    return {
      inject: ['slots', 'sessions', 'uiWorkspace', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'no-workspace: dictionaries')
        ctx.effect(() => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: `${PACKAGE}#${ROW_ID}`,
          locale: NS,
          inject: () => ({ t: ctx.locale.bind(NS) }),
        }, ConfigPage)), 'no-workspace: settings page')
        ctx.effect(() => {
          const dispose = installSessionTakeover(ctx)
          return () => { dispose?.() }
        }, 'no-workspace: new session takeover')
      },
    }
  },
})
