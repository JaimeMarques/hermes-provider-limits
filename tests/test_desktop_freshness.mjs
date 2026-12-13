import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const ROOT = fileURLToPath(new URL('../', import.meta.url))

// Real React effects, React Query observers and browser timers. Only the host's
// UI primitives, profile atoms, storage and REST boundary are fixtures.
const sdk = `
import React from 'react'
export { useQuery, useQueryClient } from '@tanstack/react-query'
export const atom = initial => {
  let value = initial
  const listeners = new Set()
  return { get: () => value, set: next => { value = next; listeners.forEach(fn => fn()) },
    listen: fn => { listeners.add(fn); return () => listeners.delete(fn) },
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) } }
}
export const useValue = store => React.useSyncExternalStore(store.subscribe, store.get)
const eventListeners = new Map()
export const emitHostEvent = event => {
  for (const fn of eventListeners.get(event.type) || []) fn(event)
}
export const host = {
  state: {
    profile: atom('angel'),
    connectionId: atom('local'),
    focusedSessionId: atom('session-1'),
    model: atom(window.fixtureOptions?.model ?? 'claude-opus-5-5')
  },
  request: async (method, params) => {
    if (method === 'model.options') {
      const active = window.__activeChatModelOptions || {
        provider: window.fixtureOptions?.activeProvider ?? window.fixtureOptions?.providerId ?? 'anthropic',
        model: host.state.model.get()
      }
      return active
    }
    return null
  },
  onEvent: (type, fn) => {
    if (!eventListeners.has(type)) eventListeners.set(type, new Set())
    eventListeners.get(type).add(fn)
    return () => eventListeners.get(type).delete(fn)
  },
  navigate(path) { window.navigatedTo = path }
}
export const ROUTES_AREA = 'routes', SIDEBAR_NAV_AREA = 'sidebar', PALETTE_AREA = 'palette'
export const STATUSBAR_AREAS = { right: 'status-right' }
export const bundles = {}
export const usePluginI18n = () => (key, ...args) => {
  const value = key.split('.').reduce((v, k) => v?.[k], bundles.en)
  return typeof value === 'function' ? value(...args) : value ?? key
}
export const useI18n = () => ({ locale: 'en' })
const primitive = tag => ({ children, className, role, id, disabled, onClick, ...props }) =>
  React.createElement(tag, { className, role, id, disabled, onClick,
    ...Object.fromEntries(Object.entries(props).filter(([k]) => /^(aria-|data-)/.test(k))) }, children)
export const Button = primitive('button'), Switch = primitive('button'), Input = primitive('input')
export const Codicon = primitive('span'), Select = primitive('div'), SelectContent = primitive('div')
export const SelectItem = primitive('div'), SelectTrigger = primitive('button'), SelectValue = primitive('span')
export const Tabs = primitive('div'), TabsList = primitive('div'), TabsTrigger = primitive('button')
// Tagged so the host-bar fixture can flatten them the way Radix does: Popover
// renders no element, PopoverTrigger asChild is the chip itself, and the
// content is portalled out of the status bar.
const slotted = (tag, slot) => props => primitive(tag)({ ...props, 'data-fixture': slot })
export const Popover = slotted('div', 'popover'), PopoverTrigger = slotted('div', 'popover-trigger')
export const PopoverContent = slotted('div', 'popover-content')
`
const entry = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import plugin, { quotaQueryOptions } from './desktop/plugin.js'
import { bundles, host, emitHostEvent } from '@hermes/plugin-sdk'
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const registrations = [], disposers = []
let calls = 0, age = window.fixtureOptions?.initialAge ?? 895
let restError = window.fixtureOptions?.restError ?? null
const initialActiveProvider = window.fixtureOptions?.activeProvider ?? window.fixtureOptions?.providerId ?? 'anthropic'
window.__activeChatModelOptions = { provider: initialActiveProvider, model: host.state.model.get() }
if (window.fixtureOptions?.seedModelOptionsCache !== false) {
  client.setQueryData(['model-options', 'angel', 'session-1', 'owner', 'local'], window.__activeChatModelOptions)
}
const ctx = {
  i18n: { register: values => Object.assign(bundles, values), t: key => key },
  registerMany: values => registrations.push(...values),
  onDispose: fn => disposers.push(fn),
  onEvent: host.onEvent,
  storage: { get: () => ({ version: 2, scopes: { '["local","angel"]': { enabled: window.fixtureOptions?.enabled !== false, gauges: window.fixtureOptions?.gauges } } }), set() {} },
  rest: async url => {
    if (!url.startsWith('/quota?')) return window.fixtureOptions.history ?? { sessions: [], models: [], total_sessions: 0, totals: { total_tokens: 0 } }
    calls++
    if (restError) throw new Error(restError)
    if (window.fixtureOptions.rows) return {schema_version:3,profile:'angel',profile_identity:{name:'angel',id:'b'.repeat(64)},providers:window.fixtureOptions.rows}
    const ids = window.fixtureOptions?.providerIds ?? [window.fixtureOptions?.providerId ?? 'anthropic']
    return { schema_version: 3, profile: 'angel', profile_identity: { name: 'angel', id: 'b'.repeat(64) },
      refresh_seconds: 60, providers: ids.map(id => {
        if (window.fixtureOptions.accounts && id === 'openai-codex') {
          const accounts = ['a','b'].map((key,i) => ({id, name:'Codex', account_key:key.repeat(64),
            age_seconds:0, status:'ok', limit_reached:!i,
            facts:[{unit_code:'codex_credit',value:i?'22.99':'42368.79'}],
            windows:[{group:'Codex',id:'weekly',period_seconds:604800,used_percent:i?12:47}]}))
          return {...accounts[0],accounts}
        }
        if (id === 'google-ai-ultra') {
          return { id, name: 'Google AI Ultra', status: 'unavailable', url: 'https://ai.dev/ultra',
            fetched_at: null, age_seconds: null, facts: [], windows: [],
            problem: { code: 'provider.noQuotaApi', params: {}, retryable: false } }
        }
        if (id === 'antigravity-subscription-directsdk') {
          const resetAt = new Date(Date.now() + (window.fixtureOptions?.usage?.[id]?.resetHours ?? 150) * 3600000).toISOString()
          return { id, name: 'Gemini · Antigravity', status: 'ok', url: 'https://antigravity.google',
            fetched_at: window.fixtureOptions?.noFetchedAt ? null : new Date(Date.now() - age * 1000).toISOString(), age_seconds: age,
            facts: [], windows: [
              { id: 'gemini-5h', group: 'Gemini Models', unit_code: 'percent', label: '5 h', period_seconds: 18000,
                used_percent: 8, reset_at: new Date(Date.now() + 3 * 3600000).toISOString() },
              { id: 'gemini-weekly', group: 'Gemini Models', unit_code: 'percent', label: '7 d', period_seconds: 604800,
                used_percent: window.fixtureOptions?.usage?.[id]?.used ?? 12, reset_at: resetAt },
              { id: '3p-weekly', group: 'Claude and GPT models', unit_code: 'percent', label: '7 d', period_seconds: 604800,
                used_percent: window.fixtureOptions?.usage?.[id]?.thirdPartyUsed ?? 34, reset_at: resetAt }
            ] }
        }
        return { id, name: 'Fixture', status: 'ok',
          fetched_at: window.fixtureOptions?.noFetchedAt ? null : new Date(Date.now() - age * 1000).toISOString(), age_seconds: age,
          facts: [{ value: 2, display: { label: { kind: 'message', code: 'fact.availableResets' } } }],
          windows: [{ id: 'seven_day', group: id === 'openai-codex' ? 'Codex' : 'Claude',
            unit_code: id === 'zai' ? 'token' : 'percent', label: 'Weekly', period_seconds: 604800,
            used_percent: window.fixtureOptions?.usage?.[id]?.used ?? 27,
            reset_at: new Date(Date.now() + (window.fixtureOptions?.usage?.[id]?.resetHours ?? 24) * 3600000).toISOString() }] }
      }) }
  }
}
plugin.register(ctx)
// The host's own context gauge (apps/desktop/src/app/shell/hooks/use-statusbar-items.tsx
// 'context-usage': label usageContextLabel(), detail contextBarLabel() from
// lib/statusbar.tsx), rendered with the same element and class shape as
// StatusbarItemView's menu variant in statusbar-controls.tsx.
const contextGauge = () => React.createElement('button', { key: 'context-usage', type: 'button',
  className: 'host-action', 'data-host-replica': 'context-usage' },
  React.createElement('span', { className: 'truncate' }, '~137.5k/1M'),
  React.createElement('span', { className: 'truncate host-detail' }, '[█░░░░░░░░░] ~14%'))
const root = createRoot(document.getElementById('root'))
root.render(React.createElement(QueryClientProvider, { client },
  ...(window.fixtureOptions?.surfaces ?? ['page', 'status-gauges']).map(id => React.createElement('div', { key: id, id },
    React.createElement(registrations.find(item => item.id === id).render),
    id === 'status-gauges' && window.fixtureOptions?.contextGauge ? contextGauge() : null))))
const key = quotaQueryOptions(ctx, 'local', 'angel').queryKey
window.fixture = {
  state: () => {
    const query = client.getQueryCache().find({ queryKey: key })
    return { fetchStatus: query.state.fetchStatus, error: query.state.error, calls,
      observers: query.getObserversCount(), fetchedAt: query.state.data?.providers?.[0]?.fetched_at, cachedStatus: query.state.data?.providers?.[0]?.status,
      cachedWindows: query.state.data?.providers?.[0]?.windows?.length ?? 0 }
  },
  setRestError: msg => { restError = msg },
  refetch: () => client.refetchQueries({ queryKey: key }),
  switchModel: (provider, model, sessionId = host.state.focusedSessionId.get()) => {
    window.__activeChatModelOptions = { provider, model }
    const scope = sessionId || 'global'
    client.setQueryData(['model-options', 'angel', scope, 'owner', 'local'], { provider, model })
    host.state.model.set(model)
    if (sessionId) {
      emitHostEvent({ type: 'session.updated', session_id: sessionId, profile: 'angel', payload: { operation: 'model', provider, model } })
    }
  },
  switchSession: (sessionId, provider, model) => {
    window.__activeChatModelOptions = { provider, model }
    host.state.focusedSessionId.set(sessionId)
    host.state.model.set(model)
  },
  pause: () => { onlineManager.setOnline(false); void client.refetchQueries({ queryKey: key }) },
  resume: () => { age = 0; onlineManager.setOnline(true) },
  unmount: () => { root.unmount(); disposers.forEach(fn => fn()); client.clear() }
}
`

// Host environment for the hostBar fixture, taken from the Desktop source
// (hermes-agent apps/desktop/src): styles.css base layer and dark tokens, the
// statusbar footer/cluster classes and STATUSBAR_ACTION_CLASS
// (app/shell/statusbar-controls.tsx:30-31, :104, :114, :119, :239-240).
const HOST_CSS = [
  ':root{--ui-base:#e4e4e6;--ui-text-primary:color-mix(in srgb,var(--ui-base) 94%,transparent);',
  '--ui-text-secondary:color-mix(in srgb,var(--ui-base) 74%,transparent);--ui-text-tertiary:color-mix(in srgb,var(--ui-base) 54%,transparent);',
  '--ui-text-quaternary:color-mix(in srgb,var(--ui-base) 36%,transparent);--ui-red:#e75e78;--ui-orange:#db704b;--ui-yellow:#c08532;',
  '--ui-stroke-secondary:color-mix(in srgb,var(--ui-base) 12%,transparent);--chrome-action-hover:color-mix(in srgb,var(--ui-base) 4%,transparent);',
  '--dt-foreground:var(--ui-text-primary);--dt-muted-foreground:var(--ui-text-tertiary);--dt-base-size:1rem;--dt-line-height:1.5;',
  "--dt-font-sans:'Segoe WPC','Segoe UI',-apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif,'Apple Color Emoji','Segoe UI Emoji','Segoe UI Symbol','Noto Color Emoji',emoji;",
  '--ui-sidebar-surface-background:#121214}',
  '*,::before,::after{box-sizing:border-box;margin:0;padding:0;border:0 solid}',
  'html{font-size:var(--dt-base-size,0.875rem)}',
  'body{margin:0;background:#0d0d0e;color:var(--dt-foreground);font-family:var(--dt-font-sans);font-size:0.8125rem;line-height:var(--dt-line-height,1.55);-webkit-font-smoothing:antialiased}',
  'button{font:inherit;color:inherit;background-color:transparent;border-radius:0;cursor:pointer}',
  '#bar{display:flex;height:1.25rem;flex-shrink:0;align-items:stretch;justify-content:space-between;gap:0.5rem;padding:0 0.25rem;background:var(--ui-sidebar-surface-background);color:var(--ui-text-tertiary)}',
  '#bar>div,#status-gauges{display:flex;min-width:0;align-items:stretch;gap:0.125rem;overflow-x:clip}',
  '#left-items>span{display:inline-flex;align-items:center;padding:0 0.375rem;font-size:0.6875rem}',
  '.host-action{display:inline-flex;height:100%;align-items:center;gap:0.25rem;border-radius:0;padding:0 0.375rem;font-size:0.6875rem;color:var(--ui-text-tertiary);transition:color .15s,background-color .15s}',
  '.host-action:hover{background-color:var(--chrome-action-hover);color:var(--dt-foreground)}',
  '.truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.host-detail{color:color-mix(in srgb,var(--dt-muted-foreground) 80%,transparent)}',
  // Radix: Popover renders nothing, PopoverTrigger asChild is the chip, content is portalled.
  '[data-fixture=popover],[data-fixture=popover-trigger]{display:contents}[data-fixture=popover-content]{display:none}',
  // The Tailwind utilities the plugin's chip markup names exist in the host's
  // compiled CSS (the host uses the same STATUSBAR_ACTION_CLASS), inside
  // `@layer utilities`, so unlayered plugin CSS wins over them as in the host.
  '@layer utilities{.inline-flex{display:inline-flex}.h-full{height:100%}.items-center{align-items:center}.gap-1{gap:0.25rem}',
  '.rounded-none{border-radius:0}.px-1\\.5{padding-inline:0.375rem}.text-\\[0\\.6875rem\\]{font-size:0.6875rem}',
  '.text-\\(--ui-text-tertiary\\){color:var(--ui-text-tertiary)}.text-\\(--ui-text-quaternary\\){color:var(--ui-text-quaternary)}',
  '.tabular-nums{font-variant-numeric:tabular-nums}.transition-colors{transition-property:color,background-color;transition-duration:.15s}',
  '.hover\\:bg-\\(--chrome-action-hover\\):hover{background-color:var(--chrome-action-hover)}.hover\\:text-foreground:hover{color:var(--dt-foreground)}}'
].join('')

async function browserFixture(t, options = {}) {
  const bundle = await build({
    stdin: { contents: entry, resolveDir: ROOT }, bundle: true, write: false,
    format: 'iife', platform: 'browser', plugins: [{ name: 'sdk-fixture', setup(builder) {
      builder.onResolve({ filter: /^@hermes\/plugin-sdk$/ }, () => ({ path: 'sdk', namespace: 'fixture' }))
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: sdk, resolveDir: ROOT }))
    } }]
  })
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: options.viewportWidth ?? (options.narrow ? 420 : 1100), height: options.viewportHeight ?? 720 },
    deviceScaleFactor: options.deviceScaleFactor ?? 1 })
  page.setDefaultTimeout(3500)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: new Date('2026-09-20T12:00:00Z') })
  await page.clock.pauseAt(new Date('2026-09-20T12:00:00Z'))
  await page.setContent(options.hostBar
    // Mirrors the Desktop host (apps/desktop/src/app/shell/statusbar-controls.tsx):
    // a `flex h-5 items-stretch justify-between gap-2 px-1` footer whose clusters
    // are content-sized `flex min-w-0 items-stretch gap-0.5 overflow-x-clip` rows
    // with no width, and the plugin root mounted as a direct child of the right
    // cluster. Host page typography comes from apps/desktop/src/styles.css
    // (html font-size var(--dt-base-size)=1rem, body 0.8125rem/1.5 --dt-font-sans,
    // dark-mode palette tokens) plus Tailwind preflight's button reset. The
    // `.host-action` replica is STATUSBAR_ACTION_CLASS translated to CSS
    // (inline-flex h-full items-center gap-1 rounded-none px-1.5 text-[0.6875rem]
    // text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover)), its detail
    // span `truncate text-muted-foreground/80`.
    ? `<style>${HOST_CSS}#bar{width:${options.viewportWidth ?? 1300}px}#left-items>span{flex:none;width:${options.hostBar.leftWidth ?? 240}px}</style><div id="bar" data-slot="statusbar"><div id="left-items"><span>left items</span></div><div id="root" style="display:contents"></div></div>`
    : options.narrow
    ? `<style>#root{display:flex;width:${(options.viewportWidth ?? 420) - 8}px;justify-content:space-between}#status-gauges{display:flex;width:${options.slotWidth ?? 160}px;min-width:0;overflow-x:clip;height:20px}button{cursor:pointer}[data-fixture=popover],[data-fixture=popover-trigger]{display:contents}[data-fixture=popover-content]{display:none}</style><div id="root"></div>`
    // In Desktop the preview menu is portalled, not a 344px child of the preview strip.
    : `<style>.pl-preview [data-fixture=popover],.pl-preview [data-fixture=popover-trigger]{display:contents}
        .pl-preview [data-fixture=popover-content]{display:none}</style><div id="root"></div>`)
  await page.evaluate(options => { window.fixtureOptions = options }, options)
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.clock.runFor(options.restError ? 5000 : 10)
  await page.waitForFunction(() => fixture.state().observers > 0 && (
    window.fixtureOptions.enabled === false
      ? true
      : window.fixtureOptions.expectHidden
        ? Boolean(document.querySelector('#page .pl-overview, #page .pl-section, #page .pl-alert'))
        : Boolean(document.querySelector('[data-provider-chip]'))
  ), null, { timeout: 3000 }).catch(async error => {
    throw new Error(`${error.message}; errors: ${JSON.stringify(errors)}; DOM: ${await page.locator('#root').innerText()}`)
  })
  t.after(() => assert.deepEqual(errors, [], 'browser runtime errors'))
  return page
}

for (const providerId of ['anthropic', 'openai-codex']) for (const noFetchedAt of [false, true]) {
  test(`paused error-free observers expire both Usage and popover without requests (${providerId}, noFetchedAt=${noFetchedAt})`, async t => {
    const page = await browserFixture(t, { noFetchedAt, providerId })
    await page.locator('[data-open-provider]').first().evaluate(el => el.click())
    const initial = await page.evaluate(() => fixture.state())
    assert.equal(initial.calls, 1, 'both mounted surfaces share the actual request')
    assert.equal(initial.observers, 2)
    assert.equal(await page.locator('.pl-status-resets dd').innerText(), '2')
    assert.equal(await page.locator('.pl-status-resets button').count(), 0)
    assert.ok(await page.locator('.pl-status-resets').evaluate(row =>
      row.getBoundingClientRect().top > document.querySelector('.pl-status-window-list').getBoundingClientRect().bottom))
    assert.match(await page.locator('#status-gauges').innerText(), /Fresh/)
    assert.match(await page.locator('#page .pl-section').innerText(), /27%/)
    assert.equal(await page.locator('.pl-status-chip-pace').count(), 1)

    await page.evaluate(() => fixture.pause())
    await page.clock.runFor(10)
    const paused = await page.evaluate(() => fixture.state())
    assert.equal(paused.fetchStatus, 'paused')
    assert.equal(paused.error, null)
    assert.equal(paused.calls, 1)

    assert.match(await page.locator('#status-gauges').innerText(), /Stale/)
    assert.doesNotMatch(await page.locator('#status-gauges').innerText(), /Fresh/)
    assert.equal(await page.locator('.pl-status-chip-pace, .pl-pace-value').count(), 0)
    await page.clock.runFor(4000)
    assert.equal(await page.locator('.pl-status-resets dd').innerText(), '2', 'bounded stale resets remain labeled stale')
    for (const selector of ['#page .pl-section', '#status-gauges']) {
      assert.match(await page.locator(selector).innerText(), /27%/, 'bounded last-known quota is retained')
    }

    // No manual rerender, query-cache write or observer notification at expiry:
    // only time passes while the real QueryObserver's refetch remains paused.
    await page.clock.runFor(2000)
    const pageRendered = await page.locator('#page .pl-section').innerText()
    assert.doesNotMatch(pageRendered, /27%/, '#page .pl-section must remove expired quota')
    assert.match(pageRendered, /Unavailable/i)
    assert.equal((await page.locator('#status-gauges').innerText()).trim(), '', '#status-gauges must hide expired quota')
    assert.equal(await page.locator('#status-gauges [data-provider-chip]').count(), 0)
    assert.equal(await page.locator('.pl-status-chip-pace, .pl-status-window, .pl-window').count(), 0)
    const expired = await page.evaluate(() => fixture.state())
    assert.equal(expired.calls, 1, 'age timer never polls')
    assert.equal(expired.cachedStatus, 'ok', 'display aging does not mutate shared cache')
    assert.equal(expired.cachedWindows, 1)

    await page.evaluate(() => fixture.resume())
    await page.clock.runFor(10)
    assert.equal((await page.evaluate(() => fixture.state())).calls, 2)
    assert.match(await page.locator('#status-gauges').innerText(), /Fresh/)
    assert.match(await page.locator('#page .pl-section').innerText(), /27%/)
    await page.evaluate(() => fixture.unmount())
    await page.clock.runFor(901000)
    assert.equal(await page.locator('#root').innerText(), '')
  })
}

test('already expired successful responses stay unavailable on Usage and hidden in the footer', async t => {
  const page = await browserFixture(t, { initialAge: 901, expectHidden: true })
  await page.locator('[data-open-provider]').first().evaluate(el => el.click())
  const state = await page.evaluate(() => fixture.state())
  assert.equal(state.fetchStatus, 'idle')
  assert.equal(state.error, null)
  assert.match(await page.locator('#page .pl-section').innerText(), /Unavailable/i)
  assert.doesNotMatch(await page.locator('#page .pl-section').innerText(), /27%/)
  assert.equal((await page.locator('#status-gauges').innerText()).trim(), '')
  assert.equal(await page.locator('#status-gauges [data-provider-chip]').count(), 0)
  await page.evaluate(() => fixture.unmount())
})

test('footer bar stays hidden on connection or backend failure while Usage keeps the alert, then recovers', async t => {
  const page = await browserFixture(t, { restError: 'connection refused', initialAge: 10, expectHidden: true })
  assert.match(await page.locator('#page .pl-alert').innerText(), /Check the Hermes connection and try Refresh/)
  assert.equal((await page.locator('#status-gauges').innerText()).trim(), '')
  assert.equal(await page.locator('#status-gauges [data-provider-chip]').count(), 0)

  // Once the connection works again, the footer bar appears automatically.
  await page.evaluate(async () => { fixture.setRestError(null); await fixture.refetch() })
  await page.clock.runFor(10)
  await page.waitForSelector('#status-gauges [data-provider-chip=anthropic]', { timeout: 2000 })
  assert.match(await page.locator('#status-gauges').innerText(), /27%/)

  // Dropping connection again hides the footer bar instead of rendering error text.
  await page.evaluate(() => { fixture.setRestError('connection refused'); void fixture.refetch() })
  await page.clock.runFor(5000)
  assert.equal((await page.locator('#status-gauges').innerText()).trim(), '')
  assert.equal(await page.locator('#status-gauges [data-provider-chip]').count(), 0)
  assert.match(await page.locator('#page .pl-alert').innerText(), /Check the Hermes connection and try Refresh/)
  await page.evaluate(() => fixture.unmount())
})

for (const viewportWidth of [420, 800]) {
  test(`active-chat gauge retains a visible compact route at a clipped 90px status slot (${viewportWidth}px viewport)`, async t => {
    const page = await browserFixture(t, { narrow: true, viewportWidth, slotWidth: 90, surfaces: ['status-gauges'],
      providerIds: ['anthropic', 'openai-codex', 'zai'], activeProvider: 'anthropic' })
    assert.equal(await page.locator('[data-provider-chip]:visible').count(), 0)
    const compact = page.locator('.pl-status-compact')
    assert.equal(await compact.isVisible(), true)
    assert.equal((await compact.innerText()).trim(), 'Usage')
    const bounds = await compact.boundingBox()
    const slot = await page.locator('#status-gauges').boundingBox()
    assert.ok(bounds && slot && bounds.x >= slot.x && bounds.x + bounds.width <= slot.x + slot.width,
      'fallback must fit the clipped host slot')
    await compact.click()
    assert.equal(await page.evaluate(() => window.navigatedTo), '/provider-limits')
    await page.evaluate(() => fixture.unmount())
  })
}

test('active-chat gauge renders only the active provider chip when the host grants enough width', async t => {
  const page = await browserFixture(t, { narrow: true, viewportWidth: 1100, slotWidth: 620,
    surfaces: ['status-gauges'], providerIds: ['anthropic', 'openai-codex', 'zai'], activeProvider: 'anthropic' })
  assert.equal(await page.locator('[data-provider-chip]:visible').count(), 1)
  assert.equal(await page.locator('[data-provider-chip=anthropic]:visible').count(), 1)
  assert.equal(await page.locator('.pl-status-compact').isVisible(), false)
  await page.evaluate(() => fixture.unmount())
})

test('active-chat gauge shows a single chip in a content-sized Desktop status-bar cluster', async t => {
  const page = await browserFixture(t, { hostBar: {}, viewportWidth: 1300,
    surfaces: ['status-gauges'], providerIds: ['anthropic', 'openai-codex'], activeProvider: 'anthropic' })
  assert.equal(await page.locator('[data-provider-chip]:visible').count(), 1)
  assert.equal(await page.locator('.pl-status-compact').isVisible(), false)
  // Content-sized: the root receives exactly the width its one-line chip needs.
  const gauges = await page.locator('.pl-status-gauges').boundingBox()
  const chips = await page.locator('.pl-status-chips').boundingBox()
  assert.ok(gauges && chips && chips.width > 0 && gauges.width + 0.5 >= chips.width,
    `gauge root keeps its requested content width (root ${gauges?.width}, chips ${chips?.width})`)
  await page.evaluate(() => fixture.unmount())
})

test('footer bar shows only the selected chat provider like the context gauge and switches live on model/provider changes', async t => {
  const screenshot = process.env.PL_GAUGES_SCREENSHOT
  const page = await browserFixture(t, { hostBar: {}, viewportWidth: 1300, viewportHeight: 40, contextGauge: true,
    deviceScaleFactor: screenshot ? 2 : 1, surfaces: ['status-gauges'],
    providerIds: ['anthropic', 'openai-codex', 'antigravity-subscription-directsdk', 'zai', 'google-ai-ultra'],
    activeProvider: 'anthropic',
    usage: { anthropic: { used: 55, resetHours: 86 }, 'openai-codex': { used: 47, resetHours: 150 },
      'antigravity-subscription-directsdk': { used: 12, thirdPartyUsed: 34, resetHours: 150 } } })

  const inspect = () => page.evaluate(() => {
    const rect = el => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, bottom: r.bottom, height: r.height, width: r.width, centre: (r.top + r.bottom) / 2 } }
    const styleOf = el => { const s = getComputedStyle(el); return { fontFamily: s.fontFamily, fontSize: s.fontSize, lineHeight: s.lineHeight,
      height: s.height, paddingLeft: s.paddingLeft, paddingRight: s.paddingRight, columnGap: s.columnGap, borderRadius: s.borderRadius,
      backgroundColor: s.backgroundColor, display: s.display, alignItems: s.alignItems, whiteSpace: s.whiteSpace } }
    const textRects = el => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      const rects = []
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        for (const r of range.getClientRects()) if (r.width > 0) rects.push({ text: node.textContent, top: r.top, bottom: r.bottom, centre: (r.top + r.bottom) / 2 })
      }
      return rects
    }
    const part = (chip, selector) => { const el = chip.querySelector(selector); return el && { text: el.textContent, ...rect(el) } }
    const replica = document.querySelector('[data-host-replica=context-usage]')
    const root = document.querySelector('.pl-status-gauges')
    return {
      bar: rect(document.getElementById('bar')),
      root: root && { ...rect(root), scrollHeight: root.scrollHeight, clientHeight: root.clientHeight },
      replica: { ...rect(replica), style: styleOf(replica), detail: replica.lastChild.textContent, text: textRects(replica) },
      chips: [...document.querySelectorAll('[data-provider-chip]')].map(chip => ({
        id: chip.dataset.providerChip, text: chip.textContent, title: chip.title, box: rect(chip), style: styleOf(chip),
        scrollHeight: chip.scrollHeight, clientHeight: chip.clientHeight, lines: textRects(chip),
        parts: { label: part(chip, '.pl-status-chip-label'), bar: part(chip, '.pl-status-chip-bar'),
          percent: part(chip, '.pl-status-chip-percent'), pace: part(chip, '.pl-status-chip-pace') }
      }))
    }
  })

  const assertSingleLineGauge = (layout, expectedId, expectedLabel, expectedPercent, expectedPace) => {
    const detail = JSON.stringify(layout.chips.map(chip => ({ id: chip.id, text: chip.text, box: chip.box, lines: chip.lines })))
    assert.equal(layout.bar.height, 20, 'host footer h-5 at the default 1rem base size')
    assert.equal(layout.chips.length, 1, `only the active provider chip renders: ${detail}`)
    const chip = layout.chips[0]
    assert.equal(chip.id, expectedId)
    assert.ok(chip.box.height <= layout.bar.height + 0.5, `${chip.id} chip height exceeds bar: ${detail}`)
    assert.ok(chip.box.top >= layout.bar.top - 0.5 && chip.box.bottom <= layout.bar.bottom + 0.5, `${chip.id} chip leaves bar: ${detail}`)
    assert.ok(chip.scrollHeight <= chip.clientHeight, `${chip.id} chip overflows vertically: ${detail}`)
    for (const line of chip.lines) {
      assert.ok(line.top >= layout.bar.top - 0.5 && line.bottom <= layout.bar.bottom + 0.5, `${chip.id} text clipped: ${detail}`)
      assert.ok(Math.abs(line.centre - chip.lines[0].centre) <= 1, `${chip.id} text wrapped: ${detail}`)
    }
    const { label, bar, percent, pace } = chip.parts
    assert.equal(label.text, expectedLabel)
    assert.match(bar.text, /^\[[█░]{10}\]$/)
    assert.equal(percent.text, expectedPercent)
    assert.equal(pace.text, expectedPace)
    assert.ok(label.left < bar.left && bar.left < percent.left && percent.left < pace.left)
    assert.doesNotMatch(chip.text, /7d|·/)
    assert.match(chip.title, /Weekly window/)
    for (const key of ['fontFamily', 'fontSize', 'lineHeight', 'height', 'paddingLeft', 'paddingRight', 'columnGap', 'borderRadius', 'backgroundColor', 'display', 'alignItems']) {
      assert.equal(chip.style[key], layout.replica.style[key], `${chip.id} ${key} matches the context gauge`)
    }
    assert.ok(Math.abs(chip.box.height - layout.replica.height) <= 0.5 && Math.abs(label.centre - layout.replica.text[0].centre) <= 1)
    assert.ok(layout.root.scrollHeight <= layout.root.clientHeight)
  }

  // 1. Starts on Claude only (not GPT, Z.ai, or Google AI Ultra).
  assert.equal(await page.locator('.pl-status-compact').isVisible(), false)
  assertSingleLineGauge(await inspect(), 'anthropic', 'Claude', '55%', '[49%]')
  if (screenshot) {
    await page.locator('#bar').screenshot({ path: screenshot, animations: 'disabled' })
  }

  // 2. Switch model/provider in the same chat to OpenAI Codex -> chip switches to GPT immediately.
  await page.evaluate(() => fixture.switchModel('openai-codex', 'gpt-6.2-sol'))
  await page.waitForSelector('[data-provider-chip=openai-codex]', { timeout: 2000 })
  assertSingleLineGauge(await inspect(), 'openai-codex', 'GPT', '47%', '[11%]')
  if (screenshot) {
    await page.locator('#bar').screenshot({ path: screenshot.replace(/\.png$/, '-gpt.png'), animations: 'disabled' })
  }

  // 3. Switch to Antigravity DirectSDK Gemini model -> chip switches to Gemini live bar on one line,
  // then to a Claude model on Antigravity -> chip switches to the Claude / GPT 3p bucket.
  await page.evaluate(() => fixture.switchModel('antigravity-subscription-directsdk', 'gemini-4-neon'))
  await page.waitForSelector('[data-provider-chip=antigravity-subscription-directsdk]', { timeout: 2000 })
  assertSingleLineGauge(await inspect(), 'antigravity-subscription-directsdk', 'Gemini', '12%', '[11%]')
  await page.evaluate(() => fixture.switchModel('antigravity-subscription-directsdk', 'claude-opus-5-5'))
  await page.waitForFunction(() => document.querySelector('[data-provider-chip=antigravity-subscription-directsdk]')?.textContent?.includes('34%'), null, { timeout: 2000 })
  assertSingleLineGauge(await inspect(), 'antigravity-subscription-directsdk', 'Claude / GPT', '34%', '[11%]')

  // 4. Switch model/provider to Google AI Ultra (no live quota API) -> footer chip hides cleanly.
  await page.evaluate(() => fixture.switchModel('google-ai-ultra', 'gemini-4-neon'))
  await page.waitForFunction(() => document.querySelectorAll('[data-provider-chip]').length === 0, null, { timeout: 2000 })
  assert.equal(await page.locator('.pl-status-gauges').count(), 0)

  // 5. Switch back to Claude -> Claude bar reappears cleanly on one line.
  await page.evaluate(() => fixture.switchModel('anthropic', 'claude-opus-5-5'))
  await page.waitForSelector('[data-provider-chip=anthropic]', { timeout: 2000 })
  assertSingleLineGauge(await inspect(), 'anthropic', 'Claude', '55%', '[49%]')

  // 6. Switch to an unsupported provider -> footer chip hides cleanly.
  await page.evaluate(() => fixture.switchModel('openrouter', 'meta/llama-4'))
  await page.waitForFunction(() => document.querySelectorAll('[data-provider-chip]').length === 0, null, { timeout: 2000 })
  await page.evaluate(() => fixture.unmount())
})

test('active-chat gauge still falls back to the compact route when the Desktop status bar is crowded', async t => {
  const page = await browserFixture(t, { hostBar: { leftWidth: 1210 }, viewportWidth: 1300,
    surfaces: ['status-gauges'], providerIds: ['anthropic', 'openai-codex'], activeProvider: 'anthropic' })
  assert.equal(await page.locator('[data-provider-chip]:visible').count(), 0)
  const compact = page.locator('.pl-status-compact')
  assert.equal(await compact.isVisible(), true)
  assert.equal((await compact.innerText()).trim(), 'Usage')
  await page.evaluate(() => fixture.unmount())
})

test('disabled status bar makes zero quota requests while time advances', async t => {
  const page = await browserFixture(t, { enabled: false, surfaces: ['status-gauges'] })
  await page.clock.runFor(901000)
  const state = await page.evaluate(() => fixture.state())
  assert.equal(state.observers, 1)
  assert.equal(state.calls, 0)
  assert.equal(await page.locator('#status-gauges').innerText(), '')
  await page.evaluate(() => fixture.unmount())
})

test('selected pins compact and recover within the actual host slot with no extra requests', async t => {
  const ids = ['openai-codex','anthropic','zai']
  const page = await browserFixture(t,{ narrow:true, slotWidth:160, viewportWidth:900,
    providerIds:ids, surfaces:['status-gauges'], gauges:{mode:'selected',selected:ids,style:'rings'} })
  await page.waitForSelector('.pl-more',{timeout:2000})
  assert.equal(await page.locator('.pl-more').innerText(),'+2')
  await page.evaluate(()=>{document.querySelector('#status-gauges').style.width='720px'})
  await page.waitForSelector('.pl-more',{state:'detached',timeout:2000})
  assert.equal(await page.locator('[data-provider-chip]:visible').count(),3)
  assert.equal((await page.evaluate(()=>fixture.state())).calls,1)
  await page.evaluate(()=>fixture.unmount())
})

test('two Codex accounts share the Usage query while style and account controls change',async t=>{
  const id='openai-codex', a='a'.repeat(64), b='b'.repeat(64)
  const page=await browserFixture(t,{providerId:id,accounts:true,gauges:{accounts:{[id]:{aliases:{[a]:'Main',[b]:'Work'},fallback:b}}}})
  const chips=page.locator('[data-provider-chip]')
  assert.match(await chips.first().innerText(),/Default[\s\S]*12%/)
  assert.equal(await page.locator('.pl-account-detail').count(),2)
  const click=key=>page.locator(`[data-gauge-control="${key}"]`).evaluate(el=>el.click())
  await page.locator('[data-customize]').evaluate(el=>el.click())
  await click('style.rings')
  await click('openai-codex.separate')
  await page.waitForFunction(()=>document.querySelectorAll('[data-provider-chip]').length===2,null,{timeout:2500})
  assert.match(await chips.nth(0).innerText(),/Main[\s\S]*42\.4K Credits$/)
  assert.match(await chips.nth(0).getAttribute('title'),/Codex credits remaining: 42,368/)
  assert.equal(await page.locator('[data-preview-chip] .pl-credit-count').first().textContent(),'42.4K Credits')
  assert.match(await chips.nth(1).innerText(),/Work[\s\S]*88%/)
  await click('rings.used')
  assert.match(await chips.nth(1).innerText(),/12%/)
  assert.equal((await page.evaluate(()=>fixture.state())).calls,1)
  await page.evaluate(()=>fixture.unmount())
})
test('Overview navigation uses separate logins, opens Focus and previews the same scoped gauges', async t => {
  const id = 'openai-codex', a = 'a'.repeat(64), b = 'b'.repeat(64)
  const page = await browserFixture(t, {providerIds:[id,'anthropic','google-ai-ultra'], accounts:true,
    initialAge:0, activeProvider:id, gauges:{accounts:{[id]:{aliases:{[a]:'Main',[b]:'Work'},fallback:b}}}})
  const rows = page.locator('#page [data-open-provider]')
  assert.equal(await rows.count(),4)
  assert.equal(await page.locator('#page .pl-gauge-settings, #page .pl-history').count(),0)
  assert.match(await rows.nth(0).innerText(), /Main[\s\S]*42,368/)
  assert.match(await rows.nth(1).innerText(), /Work[\s\S]*88%[\s\S]*22/)
  const click = selector => page.locator('#page '+selector).first().evaluate(el=>el.click())
  await click('[data-direction="used"]')
  assert.match(await rows.nth(1).innerText(), /12%/)
  await rows.nth(1).evaluate(el=>el.click())
  assert.equal(await page.locator('.pl-history').count(),1)
  assert.equal(await page.locator('.pl-dial circle').count(),2)
  assert.match(await page.locator('.pl-section').innerText(),/Work/)
  assert.doesNotMatch(await page.locator('.pl-section').innerText(),/42,368/)
  await click('[data-account-key]')
  assert.match(await page.locator('.pl-section').innerText(),/42,368/)
  await click('[data-customize]')
  await click('[data-gauge-control="style.rings"]')
  assert.match(await page.locator('.pl-preview').innerText(), /88%/)
  await click('[data-done]')
  await click('[data-overview]')
  await click('[data-open-provider="google-ai-ultra"]')
  assert.equal(await page.locator('.pl-history').count(),1)
  assert.equal(await page.locator('.pl-dial').count(),0)
  assert.equal((await page.evaluate(()=>fixture.state())).calls,1)
  await page.evaluate(()=>fixture.unmount())
})
test('Usage keeps missing, balance-only, scoped and rolling readings distinct; session detail fits a narrow page', async t => {
  const provider = (id, name, windows=[],facts=[])=>({id,name,status:'ok',age_seconds:5,windows,facts})
  const reset_at='2026-09-20T13:15:00Z'
  const rows=[
    provider('anthropic','Claude',[
      {id:'five_hour',group:'Claude',label:'Session',period_seconds:18000,used_percent:83,reset_at},
      {id:'seven_day',group:'Claude',label:'Week',period_seconds:604800,used_percent:34,reset_at},
      {id:'weekly_scoped_fable',group:'Fable',label:'7 days',period_seconds:604800,used_percent:13,reset_at}]),
    provider('zai','GLM', [{id:'rolling',label:'Rolling',unit_code:'token',rolling:true,period_seconds:18000,used_percent:21,reset_at}]),
    provider('openrouter','OpenRouter',[],[{value:0,unit:'USD',headline:true,scope:'key'}]),
    {...provider('venice','Venice',[],[{value:7.25,unit:'USD',headline:true},{value:2.4,unit:'DIEM'}]), status:'stale'},
    {...provider('google-ai-ultra','Google AI Ultra'),status:'unavailable',problem:{code:'provider.noQuotaApi'}}
  ]
  const summary={total_tokens:1456,input_tokens:1400,output_tokens:56,cache_read_tokens:0,cache_write_tokens:0,api_call_count:2}
  const history={totals:summary,total_sessions:1,by_model:[],sessions:[{session_id:'chat-1',title:'Investigate quota',source:'Desktop',summary,models:[{...summary,model:'Claude',task:'chat'}]}]}
  const page=await browserFixture(t,{rows,history,initialAge:0,viewportWidth:375,activeProvider:'anthropic'})
  const row=id=>page.locator(`[data-open-provider="${id}"]`)
  assert.match(await row('anthropic').innerText(),/17%[\s\S]*66%[\s\S]*Fable[\s\S]*87%/)
  assert.match(await row('zai').innerText(), /Next quota refresh/)
  assert.match(await row('openrouter').innerText(), /Key[\s\S]*0 USD/)
  assert.match(await row('venice').innerText(), /Stale[\s\S]*7.25 USD[\s\S]*2.4 DIEM/)
  assert.equal(await row('google-ai-ultra').locator('[role=meter]').count(),0)
  const fits=()=>page.locator('.pl-page').evaluate(el=>el.scrollWidth===el.clientWidth)
  for(const width of [320,375,510,840,890,1280]) {
    await page.setViewportSize({width,height:800})
    assert.ok(await fits(), `Overview overflows at ${width}`)
  }
  await page.setViewportSize({width:375,height:800})
  await row('anthropic').evaluate(el=>el.click())
  await page.clock.runFor(30)
  const session=page.locator('.pl-ledger summary')
  assert.match(await session.innerText(), /Investigate quota/)
  await session.evaluate(el=>el.click())
  assert.match(await page.locator('.pl-ledger details[open]').innerText(), /1,456/)
  assert.ok(await fits())
  await page.locator('[data-customize]').evaluate(el=>el.click())
  assert.ok(await fits())
  await page.evaluate(()=>fixture.unmount())
})

test('popup styles show both Antigravity pools without changing focused chip selection or quota requests',async t=>{
  const id='antigravity-subscription-directsdk'
  const windows=['Gemini Models','Claude and GPT models'].flatMap((group,i)=>['5h','weekly'].map((period,k)=>({
    group,id:(i?'3p-':'gemini-')+period,period_seconds:k?604800:18000,used_percent:[[14,33],[72,48]][i][k],
    reset_at:k?'2026-09-25T12:00:00Z':'2026-09-20T13:36:00Z'
  })))
  const page=await browserFixture(t,{initialAge:0,activeProvider:id,model:'gemini-pro',rows:[{id,name:'Gemini',status:'ok',age_seconds:0,windows,facts:[]}]})
  const popup=page.locator('#status-gauges .pl-status-popover')
  const chip=page.locator('#status-gauges [data-provider-chip]')
  const click=selector=>page.locator(selector).first().evaluate(el=>el.click())
  const pick=control=>click(`[data-gauge-control="${control}"]`)
  assert.equal(await popup.locator('.pl-status-window').count(),4)
  assert.equal(await popup.locator('[data-popup="ledger"]').count(),1)
  assert.equal(await popup.locator('.pl-menu-columns span').last().isVisible(),true)
  assert.match(await chip.innerText(),/33%/)
  await click('[data-customize]')
  for (const layout of ['rails','orbit','ledger']) {
    await pick('popup.'+layout)
    for(const style of ['bars','rings']) {
      await pick('style.'+style)
      for (const direction of ['remaining','used']) {
        await pick(style+'.'+direction)
        const values=direction==='used'?['14%','33%','72%','48%']:['86%','67%','28%','52%']
        const menu=popup.locator(`[data-popup="${layout}"]`)
        assert.deepEqual(await menu.locator('.pl-reading-value').allTextContents(),values)
        assert.match(await menu.innerText(),/Gemini Models[\s\S]*Claude \/ GPT/)
        assert.equal(await menu.locator('.pl-orbit').count(),layout==='orbit'?4:0)
        assert.equal(await page.locator(`#page .pl-preview [data-popup="${layout}"]`).count(),1)
        assert.equal(await menu.locator('[data-marker]').first().getAttribute('data-marker'),direction==='used'?'68':'32')
      }
    }
  }
  await click('#status-gauges .pl-status-window summary')
  assert.match(await popup.locator('details[open]').innerText(),/68% elapsed/)
  await page.evaluate(id=>fixture.switchSession('second',id,'anthropic/claude-opus'),id)
  await page.clock.runFor(50)
  assert.match(await chip.innerText(),/48%/)
  assert.equal(await popup.locator('.pl-status-window').count(),4)
  await click('#status-gauges [data-open-usage]')
  assert.equal(await page.evaluate(()=>window.navigatedTo),'/provider-limits')
  assert.equal((await page.evaluate(()=>fixture.state())).calls,1)
})

test('pinned overflow preserves partial and extra Antigravity pools without inventing a secondary window',async t=>{
  const id='antigravity-subscription-directsdk'
  const rows=[{id:'anthropic',name:'Claude',status:'ok',age_seconds:1,facts:[],windows:[
    {id:'seven_day',group:'Claude',period_seconds:604800,used_percent:20}]},
    {id,name:'Gemini',status:'stale',age_seconds:95,facts:[],windows:[
      {id:'gemini-weekly',group:'Gemini Models',period_seconds:604800,used_percent:31},
      {id:'3p-5h',group:'Claude and GPT models',period_seconds:18000,used_percent:null},
      {id:'argon',group:'Gemini 4 Argon',period_seconds:604800,used_percent:75}]}]
  const page=await browserFixture(t,{initialAge:0,narrow:true,slotWidth:96,rows,surfaces:['status-gauges'],
    gauges:{mode:'selected',selected:['anthropic',id],style:'rings',popup:'orbit'}})
  await page.waitForSelector('.pl-more',{timeout:2000})
  const popup=page.locator('.pl-status-popover>details').last()
  await popup.locator(':scope>summary').evaluate(el=>el.click())
  assert.equal(await popup.locator('[data-popup="orbit"]').count(),1)
  assert.deepEqual(await popup.locator('.pl-pool h4').allTextContents(),['Gemini Models','Claude / GPT','Gemini 4 Argon'])
  assert.deepEqual(await popup.locator('.pl-reading-value').allTextContents(),['69%','—','25%'])
  assert.equal(await popup.locator('[data-marker]').count(),0)
  assert.equal((await page.evaluate(()=>fixture.state())).calls,1)
})

test('USD balances match GPT credit color without brightening provider names', async t => {
  const rows = ['openai-codex','venice','openrouter'].map((id,i) => ({
    id, name:id, status:'ok', age_seconds:0, limit_reached:i===0,
    windows:i ? [] : [{id:'five_hour',period_seconds:18000,used_percent:100}],
    facts: i ? [{headline:true,unit:'USD',value:i===1?7.75:14.57}] : [{unit_code:'codex_credit',value:'36805.75'}]
  }))
  const page = await browserFixture(t,{rows,gauges:{mode:'selected',selected:rows.map(r=>r.id)}})
  await page.evaluate(()=>document.documentElement.classList.add('dark'))
  await page.addStyleTag({content:`:root{--ui-text-tertiary:#888;--theme-foreground:#eee;--theme-background-seed:#151515;
    --ui-bg-primary:rgba(238,238,238,.1);--ui-text-primary:rgba(238,238,238,.94)}
    button.pl-status-chip{transition:none!important}`})
  const checkSelected = async (selector, count) => {
    const colors = await page.locator(selector+'[aria-pressed=true]').evaluateAll(buttons=>buttons.map(button=>{
      const style = getComputedStyle(button)
      return [style.color,style.backgroundColor]
    }))
    assert.deepEqual(colors,Array(count).fill(['rgb(21, 21, 21)','rgb(238, 238, 238)']))
  }
  await checkSelected('[data-direction]',1)
  await page.locator('[data-customize]').evaluate(el=>el.click())
  await checkSelected('.pl-options button',4)
  for (const selector of ['[data-provider-chip]','[data-preview-chip]']) {
    const result = await page.locator(selector).evaluateAll(nodes=>nodes.map(n=>{
      const label=n.querySelector('.pl-status-chip-label')
      const value=label.nextElementSibling
      return [getComputedStyle(label).color,value?.textContent,value && getComputedStyle(value).color]
    }))
    const labelColor = selector==='[data-provider-chip]' ? 'rgb(136, 136, 136)' : 'rgba(238, 238, 238, 0.94)'
    assert.deepEqual(result,['36.8K Credits','7.75 USD','14.57 USD'].map(value=>[labelColor,value,'rgb(171, 171, 171)']))
  }
})

test('unavailable pins hide from the footer and preview, then return in order without changing picks',async t=>{
  const glm={id:'zai',name:'GLM',status:'unavailable',age_seconds:0,problem:{code:'provider.noCodingPlan'},windows:[],facts:[]}
  const other={id:'openrouter',name:'OpenRouter',status:'ok',age_seconds:0,windows:[],facts:[{headline:true,value:0,unit:'USD'}]}
  const page=await browserFixture(t,{initialAge:0,rows:[other,glm],gauges:{mode:'selected',selected:['zai','venice','openrouter']}})
  const ids=()=>page.locator('[data-provider-chip]').evaluateAll(nodes=>nodes.map(n=>n.dataset.providerChip))
  const refresh=async rows=>{
    await page.evaluate(rows=>{window.fixtureOptions.rows=rows;return fixture.refetch()},rows)
    await page.clock.runFor(50)
  }
  assert.deepEqual(await ids(),['openrouter'])
  assert.match(await page.locator('[data-provider-chip]').innerText(),/0 USD/)
  assert.equal(await page.locator('[data-open-provider="zai"]').count(),1)
  await page.locator('[data-customize]').evaluate(el=>el.click())
  assert.equal(await page.locator('[data-preview-chip]').count(),1)
  await refresh([glm])
  assert.deepEqual(await ids(),[])
  assert.equal(await page.locator('[data-preview-chip]').count(),0)
  assert.match(await page.locator('.pl-preview').innerText(),/No readings available/)
  await refresh([other,{...glm,status:'ok',problem:null,windows:[{id:'weekly',period_seconds:604800,unit_code:'token',used_percent:100}]}])
  assert.deepEqual(await ids(),['zai','openrouter'])
  assert.match(await page.locator('[data-provider-chip="zai"]').innerText(),/100%/)
  assert.equal((await page.evaluate(()=>fixture.state())).calls,3)
})
