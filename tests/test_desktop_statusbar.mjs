import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const ROOT = new URL('../', import.meta.url)
const PROFILE_ID = 'b'.repeat(64)
const weeklyWindow = id => ({
  id: id === 'antigravity-subscription-directsdk' ? 'gemini-weekly' : 'seven_day',
  group: id === 'openai-codex' ? 'Codex' : id === 'antigravity-subscription-directsdk' ? 'Gemini Models' : 'Claude',
  unit_code: id === 'zai' ? 'token' : 'percent',
  period_seconds: 604800,
  used_percent: 25
})
const provider = (id, name, windows = []) => ({ id, name, status: 'ok', windows, facts: [] })
const quota = {
  schema_version: 3, profile: 'angel', profile_identity: { name: 'angel', id: PROFILE_ID },
  providers: [
    provider('zai', 'GLM / Z.ai', [weeklyWindow('zai')]),
    provider('openai-codex', 'Codex', [weeklyWindow('openai-codex')]),
    provider('anthropic', 'Claude', [weeklyWindow('anthropic')]),
    provider('antigravity-subscription-directsdk', 'Gemini · Antigravity', [weeklyWindow('antigravity-subscription-directsdk')]),
    { ...provider('google-ai-ultra', 'Google AI Ultra'), status: 'unavailable',
      problem: { code: 'provider.noQuotaApi', params: {}, retryable: false } }
  ]
}

function translate(bundles, locale, key, ...args) {
  const resolve = bundle => key.split('.').reduce((value, segment) => value?.[segment], bundle)
  const value = resolve(bundles?.[locale]) ?? resolve(bundles?.en)
  return typeof value === 'function' ? value(...args) : typeof value === 'string' ? value : key
}

async function loadPlugin(statusBarEnabled = true, queryResult = { data: quota, error: null, isPending: false, isFetching: false, refetch() {} }, options = {}) {
  const { locale = 'en', localize = false, systemTimeZone = null, activeProvider = 'anthropic', baseUrl = null, activeModel = null, navigated = [] } = options
  const source = await fs.readFile(new URL('desktop/plugin.js', ROOT), 'utf8')
  const state = { contributions: [], queries: [], restCalls: 0, bundles: null, dateTimeOptions: [], storageWrites: [] }
  const DateTimeFormat = systemTimeZone ? class extends Intl.DateTimeFormat {
    constructor(activeLocale, formatOptions = {}) {
      state.dateTimeOptions.push(formatOptions)
      super(activeLocale, { ...formatOptions, timeZone: formatOptions.timeZone ?? systemTimeZone })
    }
  } : Intl.DateTimeFormat
  const contextIntl = systemTimeZone ? { NumberFormat: Intl.NumberFormat, DateTimeFormat } : Intl
  const context = vm.createContext({ console, URL, URLSearchParams, Intl: contextIntl, Date, Math, Map, Set, Number, String, Object, Array, Promise, Error, RegExp, JSON, encodeURIComponent, setTimeout, clearTimeout })
  const module = new vm.SourceTextModule(source, { context })
  const synthetic = (id, values) => new vm.SyntheticModule(Object.keys(values), function () {
    for (const [name, value] of Object.entries(values)) this.setExport(name, value)
  }, { context, identifier: id })
  const atom = initial => { let value = initial; return { get: () => value, set: next => { value = next } } }
  const sdkComponent = name => { const component = () => null; component.sdkName = name; return component }
  const jsx = (type, props = {}, key) => {
    if (typeof type === 'function') {
      if (type.sdkName) return { type: type.sdkName, props, key }
      return type(props)
    }
    return { type, props, key }
  }
  const host = { state: { profile: {}, connectionId: {} }, navigate(path) { navigated.push(path) } }
  const components = Object.fromEntries(['Button', 'Switch', 'Input', 'Codicon', 'Select', 'SelectContent', 'SelectItem', 'SelectTrigger', 'SelectValue', 'Tabs', 'TabsList', 'TabsTrigger', 'Popover', 'PopoverTrigger', 'PopoverContent'].map(name => [name, sdkComponent(name)]))
  const sdk = {
    ...components, atom, host,
    useValue: store => typeof store.get === 'function' ? store.get() : store === host.state.profile ? 'angel' : 'local',
    useQuery: options => { state.queries.push(options); return options.queryKey?.[0] === 'provider-limits-history' ? { isPending: true } : queryResult },
    useQueryClient: () => ({ invalidateQueries() {}, getQueryData() { return null }, getQueryCache() { return { subscribe: () => () => {} } } }),
    usePluginI18n: () => (key, ...args) => localize ? translate(state.bundles, locale, key, ...args) : key,
    useI18n: () => ({ locale }),
    ROUTES_AREA: 'routes', SIDEBAR_NAV_AREA: 'sidebar', PALETTE_AREA: 'palette', STATUSBAR_AREAS: { right: 'status-right' }
  }
  await module.link(specifier => {
    if (specifier === 'react/jsx-runtime') return synthetic(specifier, { jsx, jsxs: jsx })
    if (specifier === 'react') return synthetic(specifier, { useState: value => [value==='overview' && options.customize ? 'customize' : value, () => {}], useEffect: () => {}, useMemo: fn => fn() })
    return synthetic(specifier, sdk)
  })
  await module.evaluate()
  const scope = JSON.stringify(['local', 'angel'])
  const disposers = []
  const ctx = {
    onDispose: fn => disposers.push(fn),
    i18n: { register(value) { state.bundles = value }, t: key => key },
    registerMany(items) { state.contributions.push(...items) },
    storage: { get: () => ({ version: 2, scopes: { [scope]: { enabled: statusBarEnabled } } }), set(...args) { state.storageWrites.push(args) } },
    rest: async () => { state.restCalls += 1; return quota }
  }
  module.namespace.default.register(ctx)
  if (activeProvider !== undefined) {
    module.namespace.activeChatProviderAtom.set(
      activeProvider === null ? null : { provider: activeProvider, baseUrl, model: activeModel }
    )
  }
  return { mod: module.namespace, state, ctx, dispose: () => disposers.forEach(fn => fn()) }
}

function walk(value, output = []) {
  if (Array.isArray(value)) { for (const item of value) walk(item, output); return output }
  if (!value || typeof value !== 'object') return output
  if (value.type) output.push(value)
  walk(value.props?.children, output)
  return output
}

function flattenText(value) {
  if (value == null || value === false) return []
  if (typeof value === 'string' || typeof value === 'number') return [String(value)]
  if (Array.isArray(value)) return value.flatMap(flattenText)
  if (typeof value !== 'object') return []
  return flattenText(value.props?.children)
}

const text = node => flattenText(node).join(' ')

test('registers exactly one right status-bar contribution', async () => {
  const { state } = await loadPlugin()
  const status = state.contributions.filter(item => item.area === 'status-right')
  assert.equal(status.length, 1)
  assert.equal(status[0].id, 'status-gauges')
  assert.equal(status[0].order, 90)
})

test('host context disposal releases the module storage reference', async () => {
  const { mod, state, dispose } = await loadPlugin()
  mod.setStatusBarPreference('local', 'angel', false)
  assert.equal(state.storageWrites.length, 1)

  // The supported runtime calls only ctx.onDispose registrations, not a
  // default-export dispose method (Hermes 0.21.3 runtime-loader.ts).
  dispose()
  mod.setStatusBarPreference('local', 'angel', true)
  assert.equal(state.storageWrites.length, 1)
})

test('late disposal of an old registration cannot detach the replacement using the same storage', async () => {
  const { mod, state, ctx, dispose: disposeOld } = await loadPlugin()
  const nextDisposers = []
  // Re-enabling can reuse both the ESM module and the host storage adapter.
  mod.default.register({ ...ctx, onDispose: fn => nextDisposers.push(fn) })
  disposeOld()
  mod.setStatusBarPreference('local', 'angel', false)
  assert.equal(state.storageWrites.length, 1, 'new registration still owns storage')
  nextDisposers.forEach(fn => fn())
  mod.setStatusBarPreference('local', 'angel', true)
  assert.equal(state.storageWrites.length, 1, 'replacement also cleans up through its host context')
})

test('disabled status bar renders null with one disabled shared query', async () => {
  const { state } = await loadPlugin(false)
  const status = state.contributions.find(item => item.area === 'status-right')
  assert.equal(status.render(), null)
  assert.equal(state.queries.length, 1)
  assert.equal(state.queries[0].enabled, false)
  assert.deepEqual(Array.from(state.queries[0].queryKey), ['provider-limits', 3, 'local', 'angel'])
  assert.equal(state.restCalls, 0)
})

test('unsupported, unresolved, or no-quota-API chat provider renders null with zero quota queries', async () => {
  for (const activeProvider of [null, 'local-model', 'ollama', 'gemini', 'google', 'google-ai-ultra', 'google_ai_ultra']) {
    const { state } = await loadPlugin(true, undefined, { activeProvider })
    const status = state.contributions.find(item => item.area === 'status-right')
    assert.equal(status.render(), null)
    assert.equal(state.queries.length, 1)
    assert.equal(state.queries[0].enabled, false)
    assert.equal(state.restCalls, 0)
  }
})

test('status bar renders ONLY the active chat provider chip, never all configured providers', async () => {
  for (const [activeProvider, expectedChip] of [
    ['anthropic', 'anthropic'],
    ['claude', 'anthropic'],
    ['openai-codex', 'openai-codex'],
    ['zai', 'zai'],
    ['glm', 'zai'],
    ['antigravity-subscription-directsdk', 'antigravity-subscription-directsdk'],
    ['antigravity', 'antigravity-subscription-directsdk'],
    ['agy', 'antigravity-subscription-directsdk']
  ]) {
    const { state } = await loadPlugin(true, undefined, { activeProvider })
    const root = state.contributions.find(item => item.area === 'status-right').render()
    assert.equal(state.queries.length, 1)
    assert.equal(state.queries[0].enabled, true)
    const chips = walk(root).filter(node => node.props?.['data-provider-chip'])
    assert.deepEqual(chips.map(node => node.props['data-provider-chip']), [expectedChip])
  }
})

test('status root carries its gauge and popover styles when the route is unmounted', async () => {
  const { state } = await loadPlugin(true)
  const root = state.contributions.find(item => item.area === 'status-right').render()
  const styles = walk(root).filter(node => node.type === 'style')

  assert.equal(styles.length, 1)
  assert.match(styles[0].props.children, /\.pl-status-gauges\{/)
  assert.match(styles[0].props.children, /\.pl-status-popover\{/)
  assert.doesNotMatch(styles[0].props.children, /\.pl-page\{/)
})

test('canonical selectors reject missing and ambiguous weekly windows', async () => {
  const { mod } = await loadPlugin()
  const { selectProviderWindows } = mod
  const weekly = { id: 'seven_day', group: 'Claude', period_seconds: 604800, used_percent: 20 }
  const five = { id: 'five_hour', group: 'Claude', period_seconds: 18000, used_percent: 10 }
  const fable = { id: 'weekly_scoped_fable', label: 'Fable · 7 d', group: 'Claude', period_seconds: 604800, used_percent: 0 }
  let selected = selectProviderWindows({ id: 'anthropic', windows: [five, weekly, fable] })
  assert.equal(selected.weekly.used_percent, 20)
  assert.deepEqual(JSON.parse(JSON.stringify(selected.relevant.map(item => item.id))), ['five_hour', 'seven_day', 'weekly_scoped_fable'])
  assert.equal(selectProviderWindows({ id: 'anthropic', windows: [weekly, { ...weekly }] }).weekly, null)
  assert.equal(selectProviderWindows({ id: 'anthropic', windows: [five] }).weekly, null)

  selected = selectProviderWindows({ id: 'openai-codex', windows: [
    { group: 'Code review', period_seconds: 604800 },
    { group: 'Codex', period_seconds: 604800, used_percent: 30 }
  ] })
  assert.equal(selected.weekly.used_percent, 30)
  assert.equal(selectProviderWindows({ id: 'openai-codex', windows: [
    { group: 'Codex', period_seconds: 604800 }, { group: 'Codex', period_seconds: 604800 }
  ] }).weekly, null)

  selected = selectProviderWindows({ id: 'zai', windows: [
    { unit_code: 'credit', period_seconds: 604800 },
    { unit_code: 'token', period_seconds: 604800, used_percent: 40 }
  ] })
  assert.equal(selected.weekly.used_percent, 40)

  const agyWindows = [
    { id: 'gemini-5h', group: 'Gemini Models', period_seconds: 18000, used_percent: 8 },
    { id: 'gemini-weekly', group: 'Gemini Models', period_seconds: 604800, used_percent: 2 },
    { id: '3p-5h', group: 'Claude and GPT models', period_seconds: 18000, used_percent: 15 },
    { id: '3p-weekly', group: 'Claude and GPT models', period_seconds: 604800, used_percent: 12 },
    { id: 'gemini-argon-wtu-weekly', group: 'Gemini 4 Argon', period_seconds: 604800, used_percent: 25 }
  ]
  selected = selectProviderWindows({ id: 'antigravity-subscription-directsdk', windows: agyWindows })
  assert.equal(selected.weekly.id, 'gemini-weekly')
  assert.deepEqual(JSON.parse(JSON.stringify(selected.relevant.map(item => item.id))),
    ['gemini-5h', 'gemini-weekly', 'gemini-argon-wtu-weekly'])

  selected = selectProviderWindows({ id: 'antigravity-subscription-directsdk', windows: agyWindows }, 'gemini-4-argon')
  assert.equal(selected.weekly.id, 'gemini-argon-wtu-weekly')
  assert.deepEqual(JSON.parse(JSON.stringify(selected.relevant.map(item => item.id))),
    ['gemini-5h', 'gemini-argon-wtu-weekly', 'gemini-weekly'])

  selected = selectProviderWindows({ id: 'antigravity-subscription-directsdk', windows: agyWindows }, 'anthropic/claude-opus-5-5')
  assert.equal(selected.weekly.id, '3p-weekly')
  assert.deepEqual(JSON.parse(JSON.stringify(selected.relevant.map(item => item.id))), ['3p-5h', '3p-weekly'])

  assert.equal(selectProviderWindows({
    id: 'antigravity-subscription-directsdk',
    windows: [
      { id: 'gemini-weekly', group: 'Gemini Models', period_seconds: 604800, used_percent: 2 },
      { id: 'gemini-weekly-2', group: 'Gemini Models', period_seconds: 604800, used_percent: 5 }
    ]
  }).weekly, null)
})

test('pace math honors the start threshold, stale and rolling suppression, and uncapped projection', async () => {
  const { mod } = await loadPlugin()
  const { quotaPaceState, paceSegments } = mod
  const now = Date.parse('2026-09-20T00:00:00Z')
  const make = (used, elapsed, extra = {}) => ({
    used_percent: used,
    period_seconds: 100000,
    reset_at: new Date(now + (1 - elapsed) * 100000 * 1000).toISOString(),
    ...extra
  })
  assert.equal(quotaPaceState(make(1, 0), 'ok', now).allowance, null)
  assert.equal(quotaPaceState(make(1, 0.02), 'ok', now).allowance, null)
  const over = quotaPaceState(make(60, 0.4), 'ok', now)
  assert.equal(over.allowance, 40)
  assert.equal(over.projection, 150)
  assert.equal(over.level, 'critical')
  assert.equal(quotaPaceState(make(20, 0.4, { rolling: true }), 'ok', now).allowance, null)
  assert.equal(quotaPaceState(make(20, 0.4), 'stale', now).allowance, null)
  assert.deepEqual(JSON.parse(JSON.stringify(paceSegments(60, 40))), { used: 40, paceRoom: 0, overPace: 20, remaining: 40 })
  assert.deepEqual(JSON.parse(JSON.stringify(paceSegments(20, 40))), { used: 20, paceRoom: 20, overPace: 0, remaining: 60 })
})

test('provider chips are semantic buttons inside native popovers with a native title, not hover tooltips', async () => {
  const reset = new Date(Date.now() + 4 * 86400000).toISOString()
  const providers = quota.providers.map(item => ({ ...item, windows: item.id === 'anthropic'
    ? [
        { id: 'five_hour', group: 'Claude', period_seconds: 18000, used_percent: 5, reset_at: reset },
        { id: 'seven_day', group: 'Claude', period_seconds: 604800, used_percent: 20, reset_at: reset },
        { id: 'weekly_scoped_fable', label: 'Fable · 7 d', group: 'Claude', period_seconds: 604800, used_percent: 0, reset_at: reset,
          display: { label: { kind: 'message', code: 'window.modelPeriod', args: ['Fable', 7, 'day'] } } }
      ]
    : item.id === 'openai-codex'
      ? [{ id: 'weekly', group: 'Codex', period_seconds: 604800, used_percent: 30, reset_at: reset }]
      : item.id === 'antigravity-subscription-directsdk'
        ? [
            { id: 'gemini-5h', group: 'Gemini Models', period_seconds: 18000, used_percent: 8, reset_at: reset },
            { id: 'gemini-weekly', group: 'Gemini Models', period_seconds: 604800, used_percent: 2, reset_at: reset },
            { id: '3p-weekly', group: 'Claude and GPT models', period_seconds: 604800, used_percent: 12, reset_at: reset }
          ]
      : [{ id: 'weekly', unit_code: 'token', period_seconds: 604800, used_percent: 40, reset_at: reset }]
  }))
  const result = { data: { ...quota, providers }, error: null, isPending: false, isFetching: false, refetch() {} }
  for (const [id, expectedTitle, extraMatch] of [
    ['anthropic', 'Claude usage · Weekly window: 20% used, 43% pace allowance', /Fable/],
    ['openai-codex', 'GPT usage · Weekly window: 30% used, 43% pace allowance', null],
    ['antigravity-subscription-directsdk', 'Gemini usage · Weekly window: 2% used, 43% pace allowance', /5-hour window/],
    ['zai', 'GLM / Z.ai usage · Weekly window: 40% used, 43% pace allowance', null]
  ]) {
    const { state } = await loadPlugin(true, result, { localize: true, activeProvider: id })
    const root = state.contributions.find(item => item.area === 'status-right').render()
    const nodes = walk(root)
    assert.equal(nodes.filter(node => node.type === 'Popover').length, 1)
    const triggers = nodes.filter(node => node.type === 'PopoverTrigger')
    assert.equal(triggers.length, 1)
    assert.equal(triggers[0].props.asChild, true)
    const buttons = nodes.filter(node => node.type === 'button' && node.props['data-provider-chip'])
    assert.deepEqual(buttons.map(node => node.props['data-provider-chip']), [id])
    assert.equal(buttons[0].props.type, 'button')
    // The one-line chip moves its window label into the native title.
    assert.equal(buttons[0].props.title, expectedTitle)
    assert.ok(!text(buttons[0]).includes('7d'))
    assert.match(buttons[0].props.className, /chrome-action-hover/)
    assert.equal(nodes.filter(node => node.type === 'Tip').length, 0)
    const contents = nodes.filter(node => node.type === 'PopoverContent')
    assert.equal(contents.length, 1)
    assert.equal(contents[0].props.side, 'top')
    assert.equal(contents[0].props.align, 'end')
    if (extraMatch) assert.match(text(contents[0]), extraMatch)
  }
})

test('Claude and GPT show one read-only reset fact below quotas; Z.ai never does', async () => {
  for (const count of [2, 0, undefined, null, -1, 0.5, true, '2']) {
    const providers = quota.providers.map(item => ({ ...item,
      windows: [{ id: 'seven_day', group: item.id === 'openai-codex' ? 'Codex' : 'Claude',
        unit_code: item.id === 'zai' ? 'token' : 'percent',
        period_seconds: 604800, used_percent: 22 }],
      facts: count === undefined ? [] : [{ value: count,
        display: { label: { kind: 'message', code: 'fact.availableResets' } } }]
    }))
    for (const id of ['anthropic', 'openai-codex']) {
      const { state } = await loadPlugin(true, {
        data: { ...quota, providers }, error: null, isPending: false, isFetching: false, refetch() {}
      }, { localize: true, activeProvider: id })
      const root = state.contributions.find(item => item.area === 'status-right').render()
      const content = walk(root).find(node => node.type === 'PopoverContent')
      const rows = walk(content).filter(node => node.type === 'dl')
      assert.equal(rows.length, 1)
      assert.equal(text(rows[0]), `Available resets ${[2, 0].includes(count) ? count : 'Not reported'}`)
      assert.ok(text(content).indexOf('Available resets') > text(content).indexOf('Weekly window'))
      assert.ok(text(content).indexOf('Available resets') < text(content).indexOf('Fresh'))
      assert.equal(walk(rows[0]).filter(node => ['button', 'Button'].includes(node.type)).length, 0)
      assert.equal(state.queries.length, 1)
      assert.equal(state.restCalls, 0)
    }
    const { state: zaiState } = await loadPlugin(true, {
      data: { ...quota, providers }, error: null, isPending: false, isFetching: false, refetch() {}
    }, { localize: true, activeProvider: 'zai' })
    const zaiContent = walk(zaiState.contributions.find(item => item.area === 'status-right').render()).find(node => node.type === 'PopoverContent')
    assert.doesNotMatch(text(zaiContent), /Available resets/)
  }
})

test('provider without any unambiguous window hides the active footer bar', async () => {
  for (const windows of [[], [
    { id: 'seven_day', group: 'Claude', period_seconds: 604800, used_percent: 20 },
    { id: 'seven_day', group: 'Claude', period_seconds: 604800, used_percent: 30 }
  ]]) {
    const { state } = await loadPlugin(true, {
      data: { ...quota, providers: [{ ...provider('anthropic', 'Claude'), windows }] },
      error: null, isPending: false, isFetching: false, refetch() {}
    })
    const root = state.contributions.find(item => item.area === 'status-right').render()
    assert.equal(root, null)
  }
})

test('status chip colors usage by pace severity and keeps allowance dim', async () => {
  const reset = new Date(Date.now() + 4 * 86400000).toISOString()
  const coloredQuota = {
    ...quota,
    providers: [{
      ...provider('anthropic', 'Claude'),
      windows: [{ id: 'seven_day', group: 'Claude', period_seconds: 604800, used_percent: 60, reset_at: reset }]
    }]
  }
  const result = { data: coloredQuota, error: null, isPending: false, isFetching: false, refetch() {} }
  const { state } = await loadPlugin(true, result)
  const root = state.contributions.find(item => item.area === 'status-right').render()
  const nodes = walk(root)
  const value = nodes.find(node => node.props?.className === 'tabular-nums pl-status-chip-value')
  const pace = nodes.find(node => node.props?.className === 'pl-status-chip-pace')
  const styles = nodes.find(node => node.type === 'style').props.children

  assert.equal(value.props['data-level'], 'warning')
  assert.match(text(value), /60%/)
  assert.match(text(pace), /\[/)
  assert.match(styles, /\.pl-status-chip-value\[data-level=warning\]\{color:var\(--ui-orange\)\}/)
  assert.match(styles, /\.pl-status-chip-pace\{color:var\(--ui-text-quaternary\)/)
  assert.doesNotMatch(styles, /\.pl-status-chip-pace\{[^}]*margin-left/)
  assert.match(styles, /\.pl-pace-track/)
})

test('backend 404 hides the footer bar and stops polling', async () => {
  const result = { data: undefined, error: new Error('404 not found'), isPending: false, isFetching: false, refetch() {} }
  const { state } = await loadPlugin(true, result)
  const root = state.contributions.find(item => item.area === 'status-right').render()
  assert.equal(root, null)
})

test('backend discovery problem hides the footer bar', async () => {
  const result = { data: { ...quota, providers: [], problem: { code: 'credentials.unreadable' } },
    error: null, isPending: false, isFetching: false, refetch() {} }
  const { state } = await loadPlugin(true, result, { localize: true })
  const root = state.contributions.find(item => item.area === 'status-right').render()
  assert.equal(root, null)
})

test('initial transport or schema failure hides the footer bar while transport errors remain retryable', async () => {
  const error = new Error('connection refused')
  const result = { data: undefined, error, isPending: false, isFetching: false, refetch() {} }
  const { state } = await loadPlugin(true, result)
  const root = state.contributions.find(item => item.area === 'status-right').render()
  const options = state.queries[0]

  assert.equal(root, null)
  assert.equal(options.refetchInterval({ state: { error } }), 60_000)
  assert.equal(options.retry(0, error), true)
  assert.equal(options.retry(1, error), true)
  assert.equal(options.retry(2, error), false)
  const notFound = new Error('404 not found')
  assert.equal(options.refetchInterval({ state: { error: notFound } }), false)
  assert.equal(options.retry(0, notFound), false)

  const staleSchema = { data: undefined, error: new Error('INVALID_RESPONSE'), isPending: false, isFetching: false, refetch() {} }
  const { state: schemaState } = await loadPlugin(true, staleSchema)
  assert.equal(schemaState.contributions.find(item => item.area === 'status-right').render(), null)
})

test('transport failure hides the footer bar even when cached quota data exists', async () => {
  const reset = new Date(Date.now() + 4 * 86400000).toISOString()
  const cached = {
    ...quota,
    providers: [{
      ...provider('anthropic', 'Claude'),
      age_seconds: 75,
      windows: [{ id: 'seven_day', period_seconds: 604800, used_percent: 20, reset_at: reset }]
    }]
  }
  const result = { data: cached, error: new Error('connection refused'), isPending: false, isFetching: false, refetch() {} }
  const { state } = await loadPlugin(true, result)
  const root = state.contributions.find(item => item.area === 'status-right').render()
  assert.equal(root, null)
})

test('backend-served stale quota within the 900-second ceiling still renders in the footer', async () => {
  const reset = new Date(Date.now() + 4 * 86400000).toISOString()
  const stale = {
    ...quota,
    providers: [{
      ...provider('anthropic', 'Claude'),
      status: 'stale',
      age_seconds: 75,
      windows: [{ id: 'seven_day', period_seconds: 604800, used_percent: 20, reset_at: reset }]
    }]
  }
  const result = { data: stale, error: null, isPending: false, isFetching: false, refetch() {} }
  const { state } = await loadPlugin(true, result)
  const root = state.contributions.find(item => item.area === 'status-right').render()
  const rendered = text(root)
  assert.equal(walk(root).filter(node => node.props?.['data-provider-chip']).length, 1)
  assert.match(rendered, /statusBar\.freshness\.stale/)
  assert.doesNotMatch(rendered, /statusBar\.freshness\.fresh/)
})

test('cached transport failures age from fetched_at instead of freezing server age', async () => {
  const { mod } = await loadPlugin()
  const now = Date.parse('2026-09-20T05:30:00Z')
  const fetchedAt = new Date(now - 10 * 60_000).toISOString()

  assert.equal(mod.effectiveProviderAge({ age_seconds: 0, fetched_at: fetchedAt }, now), 600)
  assert.equal(mod.effectiveProviderAge({ age_seconds: 75, fetched_at: fetchedAt }, now), 600)
  assert.equal(mod.effectiveProviderAge({ age_seconds: 75, fetched_at: null }, now), 75)
})

test('expired quota older than the 900-second ceiling hides the footer bar', async () => {
  const cached = {
    ...provider('anthropic', 'Claude'),
    age_seconds: 0,
    fetched_at: new Date(Date.now() - 901_000).toISOString(),
    windows: [{ id: 'seven_day', period_seconds: 604800, used_percent: 27,
      reset_at: new Date(Date.now() + 86400000).toISOString() }]
  }
  const { state } = await loadPlugin(true, {
    data: { ...quota, providers: [cached] }, error: null,
    isPending: false, isFetching: false, refetch() {}
  }, { localize: true })
  const root = state.contributions.find(item => item.area === 'status-right').render()
  assert.equal(root, null)
})

test('unavailable provider hard-auth state hides the footer bar', async () => {
  for (const [id, name, code] of [
    ['anthropic', 'Claude', 'auth.rejected'],
    ['antigravity-subscription-directsdk', 'Gemini · Antigravity', 'credentials.missing']
  ]) {
    const hardAuth = {
      ...provider(id, name),
      status: 'unavailable',
      problem: { code, params: {}, retryable: false },
      age_seconds: null,
      facts: [{ value: 2, display: { label: { kind: 'message', code: 'fact.availableResets' } } }]
    }
    const result = {
      data: { ...quota, providers: [hardAuth] },
      error: null,
      isPending: false,
      isFetching: false,
      refetch() {}
    }
    const { state } = await loadPlugin(true, result, { localize: true, activeProvider: id })
    const root = state.contributions.find(item => item.area === 'status-right').render()
    assert.equal(root, null)
  }
})

test('Arabic status gauges localize percentages and use the system time zone', async () => {
  const reset = '2026-09-24T01:00:00.000Z'
  const localizedQuota = {
    ...quota,
    providers: [{
      ...provider('anthropic', 'Claude'),
      age_seconds: 30,
      facts: [{ value: 1234, display: { label: { kind: 'message', code: 'fact.availableResets' } } }],
      windows: [{
        id: 'seven_day', period_seconds: 604800, used_percent: 42,
        reset_at: reset, rolling: true
      }]
    }]
  }
  const result = { data: localizedQuota, error: null, isPending: false, isFetching: false, refetch() {} }
  const { state } = await loadPlugin(true, result, {
    locale: 'ar', localize: true, systemTimeZone: 'UTC'
  })
  const root = state.contributions.find(item => item.area === 'status-right').render()
  const rendered = text(root)
  const percent = new Intl.NumberFormat('ar', { style: 'percent', maximumFractionDigits: 1 }).format(0.42)
  const expectedDate = new Intl.DateTimeFormat('ar', {
    dateStyle: 'medium', timeStyle: 'long', timeZone: 'UTC'
  }).format(new Date(reset))
  const pace = walk(root).find(node => node.props?.className === 'pl-pace-track')
  const time = walk(root).find(node => node.type === 'time')

  assert.ok(rendered.includes(percent), `expected ${percent} in ${rendered}`)
  assert.doesNotMatch(rendered, /42%/)
  assert.ok(rendered.includes(`Available resets ${new Intl.NumberFormat('ar').format(1234)}`))
  assert.ok(pace.props['aria-label'].includes(percent), pace.props['aria-label'])
  assert.equal(time.props.children, expectedDate)
  assert.ok(state.dateTimeOptions.every(options => !Object.hasOwn(options, 'timeZone')))
})

// The Claude Code login's usage reply hides the reset grants (cedar_ember
// ineligible_reason "surface"); the backend then sends this fact instead of a count.
const RESET_LINK_FACT = {
  label: 'Reposições disponíveis', value: null, url: 'https://claude.ai/settings/usage',
  display: { label: { kind: 'message', code: 'fact.availableResets' }, value: { kind: 'message', code: 'value.seeClaudeAi' } }
}

async function claudePopover(fact, { os } = {}) {
  const providers = [{ ...provider('anthropic', 'Claude'),
    windows: [{ id: 'seven_day', group: 'Claude', period_seconds: 604800, used_percent: 22 }], facts: [fact] }]
  const { state, ctx } = await loadPlugin(true, {
    data: { ...quota, providers }, error: null, isPending: false, isFetching: false, refetch() {}
  }, { localize: true })
  if (os) ctx.os = os
  const root = state.contributions.find(item => item.area === 'status-right').render()
  return walk(root).find(node => node.type === 'PopoverContent')
}

test('Claude popover shows "Resets: see claude.ai" as a host link when the API hides the grants', async () => {
  const opened = []
  const content = await claudePopover(RESET_LINK_FACT, { os: { openExternal: url => { opened.push(url); return Promise.resolve(true) } } })
  const row = walk(content).find(node => node.props?.className === 'pl-status-resets')
  assert.equal(text(row), 'Resets: see claude.ai')
  const links = walk(row).filter(node => node.type === 'Button')
  assert.equal(links.length, 1)
  assert.equal(links[0].props.variant, 'link')
  links[0].props.onClick()
  assert.deepEqual(opened, ['https://claude.ai/settings/usage'])
  assert.doesNotMatch(text(content), /Not reported|Available resets/)
  assert.ok(text(content).indexOf('Resets: see claude.ai') > text(content).indexOf('Weekly window'))
  assert.ok(text(content).indexOf('Resets: see claude.ai') < text(content).indexOf('Fresh'))
})

test('reset link without a host openExternal stays plain text; a foreign URL is never linked', async () => {
  const legacy = await claudePopover(RESET_LINK_FACT)
  const legacyRow = walk(legacy).find(node => node.props?.className === 'pl-status-resets')
  assert.equal(text(legacyRow), 'Resets: see claude.ai')
  assert.equal(walk(legacyRow).filter(node => ['button', 'Button'].includes(node.type)).length, 0)

  const opened = []
  const foreign = await claudePopover({ ...RESET_LINK_FACT, url: 'https://evil.example/claude.ai' },
    { os: { openExternal: url => { opened.push(url) } } })
  const row = walk(foreign).find(node => node.props?.className === 'pl-status-resets')
  assert.equal(text(row), 'Available resets Not reported')
  assert.equal(walk(row).filter(node => ['button', 'Button'].includes(node.type)).length, 0)
  assert.deepEqual(opened, [])
})

test('watchActiveChatProvider follows focus switches, model changes, draft cache picks, and gateway events with sequence fencing', async () => {
  const { mod } = await loadPlugin()
  const makeAtom = initial => {
    let value = initial
    const listeners = new Set()
    return {
      get: () => value,
      set: next => { value = next; for (const fn of listeners) fn(value) },
      listen: fn => { listeners.add(fn); return () => listeners.delete(fn) }
    }
  }
  const focusAtom = makeAtom('sess-a')
  const modelAtom = makeAtom('claude-opus-5-5')
  const pending = new Map()
  const hostApi = {
    state: { focusedSessionId: focusAtom, model: modelAtom },
    request: (method, params) => {
      assert.equal(method, 'model.options')
      return new Promise(resolve => { pending.set(params.session_id || 'draft', resolve) })
    }
  }
  const eventListeners = new Map()
  const ctx = {
    onEvent: (type, fn) => {
      if (!eventListeners.has(type)) eventListeners.set(type, new Set())
      eventListeners.get(type).add(fn)
      return () => eventListeners.get(type).delete(fn)
    }
  }
  const emit = event => { for (const fn of eventListeners.get(event.type) || []) fn(event) }
  const cacheData = new Map()
  const cacheListeners = new Set()
  const queryClient = {
    getQueryData: key => cacheData.get(JSON.stringify(key)),
    getQueryCache: () => ({ subscribe: fn => { cacheListeners.add(fn); return () => cacheListeners.delete(fn) } })
  }
  const setCache = (key, data) => {
    cacheData.set(JSON.stringify(key), data)
    for (const fn of cacheListeners) fn({ query: { queryKey: key } })
  }

  const seen = []
  const stop = mod.watchActiveChatProvider({
    hostApi, ctx, queryClient, profile: 'angel', connection: 'local',
    onChange: next => seen.push(next?.provider ?? null)
  })

  // Switch to sess-b before sess-a's RPC resolves: late sess-a reply must be fenced out.
  focusAtom.set('sess-b')
  pending.get('sess-b')({ provider: 'openai-codex', model: 'gpt-6.2-sol' })
  await new Promise(resolve => setTimeout(resolve, 0))
  pending.get('sess-a')({ provider: 'anthropic', model: 'claude-opus-5-5' })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(seen.at(-1), 'openai-codex')

  // Gateway session.info for a different session or different profile is ignored.
  emit({ type: 'session.info', session_id: 'sess-other', profile: 'angel', payload: { provider: 'zai' } })
  emit({ type: 'session.info', session_id: 'sess-b', profile: 'other-profile', payload: { provider: 'zai' } })
  assert.equal(seen.at(-1), 'openai-codex')

  // Gateway session.updated model switch on the focused session updates immediately.
  emit({ type: 'session.updated', session_id: 'sess-b', profile: 'angel', payload: { operation: 'model', provider: 'google-ai-ultra' } })
  assert.equal(seen.at(-1), 'google-ai-ultra')

  // Draft chat pick written into Desktop's model-options cache wins over profile default.
  focusAtom.set(null)
  setCache(['model-options', 'angel', 'global', 'owner', 'local'], { provider: 'anthropic', model: 'claude-sonnet-5-5' })
  modelAtom.set('claude-sonnet-5-5')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(seen.at(-1), 'anthropic')

  // Normalizer handles aliases, custom routes, and refuses plain gemini API keys.
  assert.equal(mod.normalizeSessionProvider('google-ai-ultra'), 'google-ai-ultra')
  assert.equal(mod.normalizeSessionProvider('antigravity-subscription-directsdk'), 'antigravity-subscription-directsdk')
  assert.equal(mod.normalizeSessionProvider('agy'), 'antigravity-subscription-directsdk')
  assert.equal(mod.normalizeSessionProvider('custom', [], 'agy://local'), 'antigravity-subscription-directsdk')
  assert.equal(mod.normalizeSessionProvider('custom', [], 'http://local/v1'), null)
  assert.equal(mod.normalizeSessionProvider('gemini'), null)
  assert.equal(mod.normalizeSessionProvider('custom:ds-pro', [{ id: 'deepseekv4pro', route: 'ds-pro' }]), 'deepseekv4pro')
  assert.equal(mod.normalizeSessionProvider('custom', [], 'https://api.deepseekv4pro.com/v1'), 'deepseekv4pro')

  stop()
  emit({ type: 'session.info', session_id: 'sess-b', profile: 'angel', payload: { provider: 'zai' } })
  assert.equal(seen.at(-1), 'anthropic')
})

test('Codex chips abbreviate thousands but preserve whole credits on hover and in details', async () => {
  for (const [value, text, compact] of [
    ['37525.99','37,525','37.5K Credits'], ['42368.7921725000','42,368','42.4K Credits'],
    ['999.99','999','999 Credits'], ['0.001','<1','<1 Credits'], [0,'0','0 Credits'], [1,'1','1 Credit'],
    ['9999999999999999.99','9,999,999,999,999,999','10,000T Credits']
  ]) {
    const row = { ...quota.providers[1], limit_reached: true, facts: [{ unit_code:'codex_credit', value, display:{label:{kind:'message',code:'fact.additionalCredits'}} }] }
    const { state } = await loadPlugin(true, {data:{...quota, providers:[row]}}, {activeProvider:row.id, localize:true})
    const tree = state.contributions.find(item => item.area === 'status-right').render()
    const chip = walk(tree).find(n=>n.props?.['data-provider-chip'])
    assert.deepEqual([...flattenText(chip)],['GPT',compact])
    assert.ok(chip.props.title.includes('Codex credits remaining: '+text))
    assert.equal(chip.props['aria-label'],chip.props.title)
    assert.equal(walk(chip).find(n=>n.props?.className==='pl-credit-count')?.props.children,compact)
    assert.ok(flattenText(walk(tree).find(n=>n.type==='PopoverContent')).includes(text))
    assert.equal(walk(chip).some(n=>n.type==='svg'),false)
    assert.ok(flattenText(tree).includes('Codex credits remaining'))
    assert.ok(flattenText(state.contributions.find(item=>item.id==='page').render()).includes(text))
  }
})

test('selected gauges use a single observer, stable picks and independent ring/bar polarity', async()=>{
  const {mod,state}=await loadPlugin(true, undefined,{activeProvider:null,localize:true})
  const render=state.contributions.find(item=>item.area==='status-right').render
  const set=delta=>mod.setGaugeSettings('local','angel',delta)
  set({mode:'selected',selected:['anthropic','zai','venice'],style:'rings'})
  const chips=()=>walk(render()).filter(n=>n.props?.['data-provider-chip'])
  const rows=chips()
  assert.deepEqual(rows.map(n=>n.props['data-provider-chip']),['anthropic','zai'])
  assert.equal(state.queries.length,1)
  assert.equal(state.queries[0].enabled,true)
  assert.deepEqual([...mod.gaugeSettings(mod.statusBarPreferenceAtom.get(),'local','angel').selected],['anthropic','zai','venice'])
  assert.match(text(rows[0]),/75%/)
  assert.doesNotMatch(text(rows[0]),/left/)
  assert.match(rows[0].props.title,/remaining/)
  assert.equal(walk(rows[0]).find(n=>n.type==='circle' && n.props.pathLength)?.props.strokeDasharray,'75 100')
  mod.activeChatProviderAtom.set({provider:'openai-codex'})
  set({style:'bars'})
  assert.match(text(chips()[0]),/25%/)
  set({bars:'remaining',rings:'used'})
  assert.match(text(chips()[0]),/75%/)
  set({style:'rings'})
  assert.match(text(chips()[0]),/25%/)
  set({mode:'active'})
  assert.deepEqual(chips().map(n=>n.props['data-provider-chip']),['openai-codex'])
})

test('account aliases, grouped default, hidden active and separate gauges never pool balances', async()=>{
  const id='openai-codex'
  const accounts=['aa','bb'].map((account_key,i)=>({...quota.providers[1],account_key,limit_reached:!i,
    facts:[{unit_code:'codex_credit',value:i?'11':'123.99'}],windows:[{...weeklyWindow(id),used_percent:i?20:95}]}))
  const row={...accounts[0],accounts}
  const {state,mod}=await loadPlugin(true,{data:{...quota,providers:[row]}},{activeProvider:id,localize:true})
  const render=state.contributions.find(item=>item.area==='status-right').render
  const settings=delta=>mod.setGaugeSettings('local','angel',{accounts:{[id]:{aliases:{aa:'Main',bb:'Work'},fallback:'bb',...delta}}})
  const chips=()=>walk(render()).filter(n=>n.props?.['data-provider-chip']).map(text)
  settings({})
  assert.equal(chips().length,1)
  assert.match(chips()[0],/Default.*20%/)
  assert.match(text(render()),/Main/)
  assert.match(text(render()),/Work/)
  row.active_account_key='aa'
  assert.match(chips()[0],/\b123\b/)
  settings({hidden:['aa']})
  assert.match(chips()[0],/Default.*20%/)
  assert.doesNotMatch(text(render()),/\b123\b/)
  settings({mode:'separate'})
  assert.equal(chips().length,2)
  assert.match(chips()[0],/Main.*123 Credits$/)
  assert.match(chips()[1],/Work.*20%/)
  accounts[1].age_seconds=901
  assert.equal(chips().length,1)
  assert.match(chips()[0],/\b123\b/)
})

test('Usage controls update independent account, display, and style preferences', async()=>{
  const p=quota.providers[1], accounts=['alice','bob'].map(account_key=>({...p,account_key}))
  const {mod,state}=await loadPlugin(true,{data:{...quota,providers:[{...p,accounts}]}},{localize:true,activeProvider:p.id,customize:true})
  const render=state.contributions.find(item=>item.id==='page').render
  const control=id=>walk(render()).find(n=>n.props?.['data-gauge-control']===id)
  const config=()=>mod.gaugeSettings(mod.statusBarPreferenceAtom.get(),'local','angel')
  control('mode.selected').props.onClick()
  control('provider.openai-codex').props.onCheckedChange(true)
  control('style.rings').props.onClick()
  control('rings.used').props.onClick()
  control('openai-codex.separate').props.onClick()
  control('alias.bob').props.onChange({target:{value:'Work'}})
  control('fallback.bob').props.onClick()
  control('visible.alice').props.onCheckedChange(false)
  const opts=config().accounts[p.id]
  assert.equal(opts.mode,'separate')
  assert.equal(opts.aliases.bob,'Work')
  assert.equal(opts.fallback,'bob')
  assert.equal(opts.hidden[0],'alice')
  assert.equal(config().rings,'used')
  assert.equal(config().selected[0],p.id)
  assert.match(text(render()),/Work/)
})

test('balances are not percentages, and monthly Copilot works without a weekly bucket',async()=>{
  for(const [id,windows,facts,reading] of [
    ['venice',[],[{value:2.25,unit:'DIEM',headline:true}],/2.25 DIEM/],
    ['openrouter',[],[{value:74.75,unit:'USD',headline:true}],/74.75 USD/],
    ['copilot',[{id:'premium_interactions',used_percent:70,label:'Premium requests'}],[],/70%/]
  ]){
    const data={...quota, providers:[{...provider(id,id),windows,facts}]}
    const {state}=await loadPlugin(true,{data},{activeProvider:id,localize:true})
    const chip=walk(state.contributions.find(item=>item.area==='status-right').render()).find(n=>n.props?.['data-provider-chip'])
    assert.match(text(chip),reading)
    if(!windows.length)assert.doesNotMatch(text(chip),/%/)
  }
})

test('malformed or cross-provider child records are rejected before display', async()=>{
  const {mod}=await loadPlugin(true)
  const a={...quota.providers[1],account_key:'a'.repeat(64)}
  for(const accounts of ['bad',[a,a],[{...a,id:'anthropic'}],[{...a,account_key:null}]]){
    const data={...quota,providers:[{...quota.providers[1],accounts}]}
    assert.throws(()=>mod.validateQuotaResponse(data,'angel'),/INVALID_RESPONSE/)
  }
})

test('compact OpenRouter key caps are clearly labeled',async()=>{
  const row={...provider('openrouter','OpenRouter'),windows:[],facts:[{headline:true,unit:'USD',scope:'key',value:1.5}]}
  const {state}=await loadPlugin(true,{data:{...quota,providers:[row]}},{activeProvider:row.id,localize:true})
  const chip=walk(state.contributions.find(item=>item.area==='status-right').render()).find(n=>n.props?.['data-provider-chip'])
  assert.match(text(chip),/Key.*1.5 USD/)
})

test('active chat accepts an unambiguous short window without a weekly reading',async()=>{
  const row={...provider('anthropic','Claude'),windows:[{id:'five_hour',group:'Claude',period_seconds:18000,used_percent:10}]}
  const {state}=await loadPlugin(true,{data:{...quota,providers:[row]}},{localize:true})
  const chip=walk(state.contributions.find(item=>item.area==='status-right').render()).find(n=>n.props?.['data-provider-chip'])
  assert.match(text(chip),/10%/)
})

test('MiniMax: active and pinned gauges share both readings with every popup', async () => {
  const short = { id:'five_hour', period_seconds:18000, group:'MiniMax', used_percent:8, exhausted:false }
  const week = { ...weeklyWindow('minimax'), group:'MiniMax', used_percent:19, exhausted:false }
  const row = provider('minimax', 'MiniMax', [short, week])
  const {mod,state} = await loadPlugin(true, {data:{...quota,providers:[row]}}, {localize:true,activeProvider:'minimax'})
  const render = state.contributions.find(item=>item.area==='status-right').render
  const set = delta=>mod.setGaugeSettings('local','angel',delta)
  assert.equal(mod.normalizeSessionProvider('minimax'), 'minimax')
  assert.equal(mod.normalizeSessionProvider('minimax-oauth',[], 'https://api.minimax.io/anthropic'), null)
  assert.equal(mod.normalizeSessionProvider('minimax-cn'), null)
  assert.ok(mod.SUPPORTED_PROVIDER_IDS.includes('minimax'))
  const chip = tree=>walk(tree).find(n=>n.props?.['data-provider-chip']==='minimax')
  assert.match(text(chip(render())), /19%/)
  assert.equal(state.queries[0].enabled,true)
  assert.equal(mod.gaugeSettings(mod.statusBarPreferenceAtom.get(),'local','angel').selected.length,0)
  for (const popup of ['ledger','rails','orbit']) for (const style of ['bars','rings']) {
    set({mode:'selected',selected:['minimax'],style,popup})
    const tree = render()
    assert.match(text(chip(tree)),style==='bars'?/19%/:/81%/)
    const menu = walk(tree).find(n=>n.props?.['data-popup']===popup)
    assert.deepEqual(walk(menu).filter(n=>n.props?.className==='pl-reading-value').map(text),
      style==='bars'?['8%','19%']:['92%','81%'])
  }
  row.windows = [week]
  assert.match(text(chip(render())), /81%/)
  row.status = 'unavailable'
  assert.equal(chip(render()),undefined)
})

test('MiniMax: only confirmed applicable limits take precedence over weekly room', async () => {
  const short = { id:'five_hour', period_seconds:18000, group:'MiniMax', used_percent:100, exhausted:false }
  const week = { ...weeklyWindow('minimax'), group:'MiniMax', exhausted:false }
  const row = provider('minimax','MiniMax',[short,week])
  const {mod,state} = await loadPlugin(true,{data:{...quota,providers:[row]}},{localize:true,activeProvider:'minimax'})
  const render = state.contributions.find(item=>item.area==='status-right').render
  const title = ()=>walk(render()).find(n=>n.props?.['data-provider-chip']==='minimax')?.props.title
  assert.match(title(), /25%/)
  short.exhausted = true
  assert.match(title(), /Limit reached.*100%/)
  const page = state.contributions.find(item=>item.id==='page').render()
  assert.match(text(walk(page).find(n=>n.props?.['data-open-provider']==='minimax')), /Limit reached/)
  assert.match(text(walk(render()).find(n=>n.type==='PopoverContent')), /Limit reached/)
  mod.activeChatProviderAtom.set({provider:'minimax',model:'DeepSeek-V4.1-Flash'})
  assert.match(title(), /25%/)
  mod.activeChatProviderAtom.set({provider:'minimax',model:'MiniMax-M4'})
  assert.match(title(), /25%/)
  assert.doesNotMatch(title(), /Limit reached/)
  assert.match(text(walk(render()).find(n=>n.type==='PopoverContent')), /100%/)
  week.exhausted = true
  week.used_percent = 100
  assert.match(title(), /Limit reached/)
})
