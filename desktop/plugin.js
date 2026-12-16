import { jsx as h, jsxs } from 'react/jsx-runtime'
import { useState, useEffect, useMemo } from 'react'
import { host, atom, useValue, useQuery, useQueryClient, usePluginI18n, useI18n, Button, Switch, Input, Codicon, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Popover, PopoverTrigger, PopoverContent, ROUTES_AREA, SIDEBAR_NAV_AREA, PALETTE_AREA, STATUSBAR_AREAS } from '@hermes/plugin-sdk'

const ID = 'provider-limits'
const PATH = '/provider-limits'
const ALL_MODELS = '__provider_limits_all_models__'
const PREFS_VERSION = 2
const PREFS_STORAGE_KEY = 'statusBarPreference.v2'
const billingIds = ['venice', 'copilot', 'openrouter']
export const SUPPORTED_PROVIDER_IDS = Object.freeze([
  ...billingIds,
  'openai-codex', 'anthropic', 'antigravity-subscription-directsdk', 'google-ai-ultra', 'deepseekv4pro', 'zai', 'minimax'
])
const FOOTER_QUOTA_PROVIDER_IDS = Object.freeze([
  ...billingIds,
  'openai-codex', 'anthropic', 'antigravity-subscription-directsdk', 'deepseekv4pro', 'zai', 'minimax'
])
export const DEFAULT_STATUS_BAR_ENABLED = true
export const statusBarPreferenceAtom = atom({ version: PREFS_VERSION, scopes: {} })
export const activeChatProviderAtom = atom(null)
let preferencesRegistration = null

const preferenceScopeKey = (connection, profile) => JSON.stringify([connection, profile])

const validId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_.-]{0,99}$/.test(value)
const safeAlias = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 12) : ''
const idList = ids => Array.isArray(ids) ? [...new Set(ids.filter(validId))] : []
function accountOptions(raw) {
  return {
    mode: raw?.mode === 'separate' ? 'separate' : 'grouped',
    hidden: idList(raw?.hidden),
    fallback: validId(raw?.fallback) ? raw.fallback : null,
    aliases: Object.fromEntries(Object.entries(raw?.aliases || {}).filter(([id]) => validId(id))
      .map(([id, value]) => [id, safeAlias(value)]))
  }
}
function cleanSettings(raw) {
  return {
    mode: raw?.mode === 'selected' ? 'selected' : 'active',
    style: raw?.style === 'rings' ? 'rings' : 'bars',
    popup: ['rails','orbit'].includes(raw?.popup) ? raw.popup : 'ledger',
    bars: raw?.bars === 'remaining' ? 'remaining' : 'used',
    rings: raw?.rings === 'used' ? 'used' : 'remaining',
    selected: idList(raw?.selected),
    accounts: Object.fromEntries(Object.entries(raw?.accounts || {}).filter(([id]) => validId(id))
      .map(([id, value]) => [id, accountOptions(value)]))
  }
}
export function gaugeSettings(preferences, connection, profile) {
  return cleanSettings(preferences?.scopes?.[preferenceScopeKey(connection, profile)]?.gauges)
}
export function setGaugeSettings(connection, profile, changes) {
  const current = statusBarPreferenceAtom.get()
  const enabled = statusBarEnabledForScope(current, connection, profile)
  const next = updateStatusBarPreference(current, connection, profile, enabled)
  next.scopes[preferenceScopeKey(connection, profile)].gauges = cleanSettings({
    ...gaugeSettings(current, connection, profile), ...changes
  })
  statusBarPreferenceAtom.set(next)
  preferencesRegistration?.storage?.set(PREFS_STORAGE_KEY, next)
}

export function parseStatusBarPreference(raw, legacy) {
  const scopes = {}
  if (raw?.version === PREFS_VERSION && !Array.isArray(raw.scopes)) {
    for (const [key, value] of Object.entries(raw.scopes || {})) {
      if (!key.startsWith('[') || typeof value?.enabled !== 'boolean') continue
      scopes[key] = { enabled: value.enabled, ...(value.gauges ? { gauges: cleanSettings(value.gauges) } : {}) }
    }
  }
  if (legacy?.version === 1) {
    for (const [key, row] of Object.entries(legacy.scopes || {})) {
      if (!key.startsWith('[') || scopes[key]?.gauges) continue
      const selected = ['anthropic', 'openai-codex', 'zai'].filter(id => row?.[id] === true)
      if (selected.length) scopes[key] = { enabled: scopes[key]?.enabled ?? true, gauges: cleanSettings({ selected }) }
    }
  }
  return { version: PREFS_VERSION, scopes }
}

export function statusBarEnabledForScope(preferences, connection, profile) {
  const entry = preferences?.scopes?.[preferenceScopeKey(connection, profile)]
  return typeof entry?.enabled === 'boolean' ? entry.enabled : DEFAULT_STATUS_BAR_ENABLED
}

export function updateStatusBarPreference(preferences, connection, profile, enabled) {
  const parsed = parseStatusBarPreference(preferences)
  const key = preferenceScopeKey(connection, profile)
  return {
    version: PREFS_VERSION,
    scopes: { ...parsed.scopes, [key]: { ...parsed.scopes[key], enabled: enabled === true } }
  }
}

export function setStatusBarPreference(connection, profile, enabled) {
  const next = updateStatusBarPreference(statusBarPreferenceAtom.get(), connection, profile, enabled)
  statusBarPreferenceAtom.set(next)
  preferencesRegistration?.storage?.set(PREFS_STORAGE_KEY, next)
}

const SESSION_PROVIDER_ALIASES = Object.freeze({
  venice: 'venice', openrouter: 'openrouter', copilot: 'copilot', 'github-copilot': 'copilot',
  'openai-codex': 'openai-codex',
  codex: 'openai-codex',
  anthropic: 'anthropic',
  claude: 'anthropic',
  'claude-code': 'anthropic',
  'antigravity-subscription-directsdk': 'antigravity-subscription-directsdk',
  antigravity: 'antigravity-subscription-directsdk',
  agy: 'antigravity-subscription-directsdk',
  'antigravity-directsdk': 'antigravity-subscription-directsdk',
  'google-ai-ultra': 'google-ai-ultra',
  google_ai_ultra: 'google-ai-ultra',
  minimax: 'minimax',
  zai: 'zai',
  'z-ai': 'zai',
  'z.ai': 'zai',
  glm: 'zai',
  zhipu: 'zai',
  deepseekv4pro: 'deepseekv4pro'
})

const SESSION_HOST_PROVIDERS = Object.freeze({
  'api.venice.ai': 'venice', 'openrouter.ai': 'openrouter', 'api.githubcopilot.com': 'copilot',
  'chatgpt.com': 'openai-codex',
  'api.anthropic.com': 'anthropic',
  'api.deepseekv4pro.com': 'deepseekv4pro',
  'deepseekv4pro.com': 'deepseekv4pro',
  'api.z.ai': 'zai',
  'open.bigmodel.cn': 'zai'
})

export function normalizeSessionProvider(raw, providers = [], baseUrl = null) {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase()
    if (clean) {
      if (Object.hasOwn(SESSION_PROVIDER_ALIASES, clean)) return SESSION_PROVIDER_ALIASES[clean]
      const routeName = clean.startsWith('custom:') ? clean.slice(7).trim() : clean
      if (routeName && Array.isArray(providers)) {
        const matched = providers.find(item =>
          typeof item?.route === 'string' && item.route.trim().toLowerCase() === routeName
        )
        if (matched?.id && SUPPORTED_PROVIDER_IDS.includes(matched.id)) return matched.id
      }
    }
  }
  if (typeof baseUrl === 'string' && baseUrl.trim()) {
    try {
      const parsed = new URL(baseUrl.trim())
      const hostname = parsed.hostname.toLowerCase()
      if (parsed.protocol === 'agy:' && hostname === 'local') {
        return 'antigravity-subscription-directsdk'
      }
      if (Object.hasOwn(SESSION_HOST_PROVIDERS, hostname)) return SESSION_HOST_PROVIDERS[hostname]
    } catch {
      /* ignore malformed URL */
    }
  }
  return null
}

function isCustomProviderCandidate(selection) {
  const raw = typeof selection?.provider === 'string' ? selection.provider.trim().toLowerCase() : ''
  return raw === 'custom' || raw.startsWith('custom:')
}

function selectionFromModelOptions(options, currentModel = '') {
  if (!options || typeof options !== 'object') return null
  const rawProvider = typeof options.provider === 'string' ? options.provider.trim() : ''
  const providers = Array.isArray(options.providers) ? options.providers : []
  if (rawProvider) {
    const match = providers.find(row =>
      row?.slug === rawProvider || row?.name === rawProvider ||
      (Array.isArray(row?.aliases) && row.aliases.includes(rawProvider))
    )
    return {
      provider: rawProvider,
      baseUrl: match?.base_url || options.base_url || null,
      model: typeof options.model === 'string' && options.model.trim()
        ? options.model.trim()
        : (typeof currentModel === 'string' ? currentModel.trim() : '')
    }
  }
  const model = typeof currentModel === 'string' ? currentModel.trim() : ''
  if (model && providers.length) {
    const matches = providers.filter(row => Array.isArray(row?.models) && row.models.includes(model))
    if (matches.length === 1 && typeof matches[0]?.slug === 'string' && matches[0].slug.trim()) {
      return { provider: matches[0].slug.trim(), baseUrl: matches[0].base_url || null, model }
    }
  }
  return null
}

export function readCachedModelOptions(queryClient, profile, sessionId, connection) {
  if (!queryClient || typeof queryClient.getQueryData !== 'function') return null
  const profileKey = String(profile || '').trim() || 'default'
  const ownerKey = String(connection || '').trim()
  const scope = sessionId || 'global'
  const keys = ownerKey
    ? [['model-options', profileKey, scope, 'owner', ownerKey], ['model-options', profileKey, scope]]
    : [['model-options', profileKey, scope]]
  for (const key of keys) {
    const cached = queryClient.getQueryData(key)
    if (cached && typeof cached === 'object') return cached
  }
  return null
}

const SESSION_PROVIDER_TIMEOUT_MS = 4000

export function readSessionProviderFromHost(hostApi, sessionId, timeoutMs = SESSION_PROVIDER_TIMEOUT_MS) {
  if (!hostApi || typeof hostApi.request !== 'function') return Promise.resolve(null)
  const budget = Number.isFinite(Number(timeoutMs)) ? Number(timeoutMs) : SESSION_PROVIDER_TIMEOUT_MS
  return new Promise(resolve => {
    let settled = false
    const done = value => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => done(null), budget)
    let request
    try {
      const params = sessionId ? { session_id: sessionId } : {}
      request = hostApi.request('model.options', params)
    } catch {
      done(null)
      return
    }
    Promise.resolve(request).then(
      res => done(selectionFromModelOptions(res)),
      () => done(null)
    )
  })
}

function subscribeAtom(target, listener) {
  if (!target) return () => {}
  if (typeof target.listen === 'function') return target.listen(listener)
  if (typeof target.subscribe === 'function') return target.subscribe(listener)
  return () => {}
}

function selectionsEqual(a, b) {
  return (a?.provider || null) === (b?.provider || null) &&
    (a?.baseUrl || null) === (b?.baseUrl || null) &&
    (a?.model || null) === (b?.model || null)
}

export function watchActiveChatProvider({ hostApi, ctx, queryClient, profile, connection, onChange }) {
  let live = true
  let seq = 0
  let last = undefined
  const focusAtom = hostApi?.state?.focusedSessionId || hostApi?.state?.activeSessionId || null
  const modelAtom = hostApi?.state?.model || null

  const publish = next => {
    if (!live) return
    const model = typeof next?.model === 'string' && next.model.trim() ? next.model.trim() : null
    const normalized = next?.provider || next?.baseUrl
      ? { provider: next.provider || null, baseUrl: next.baseUrl || null, model }
      : null
    if (last !== undefined && selectionsEqual(last, normalized)) return
    last = normalized
    onChange(normalized)
  }

  const currentSessionId = () => typeof focusAtom?.get === 'function' ? focusAtom.get() || null : null
  const currentModel = () => typeof modelAtom?.get === 'function' ? modelAtom.get() || '' : ''

  const sync = ({ preferCache = true } = {}) => {
    const sessionId = currentSessionId()
    const model = currentModel()
    const cached = selectionFromModelOptions(readCachedModelOptions(queryClient, profile, sessionId, connection), model)
    if (cached) {
      publish(cached)
      const cacheMatchesModel = !model || !cached.model || cached.model === model
      if (preferCache && cached.provider.toLowerCase() !== 'custom' && (!sessionId || cacheMatchesModel)) {
        seq += 1
        return
      }
    }
    const ticket = ++seq
    readSessionProviderFromHost(hostApi, sessionId).then(resolved => {
      if (!live || ticket !== seq) return
      const freshCached = selectionFromModelOptions(
        readCachedModelOptions(queryClient, profile, sessionId, connection),
        currentModel()
      )
      if (!sessionId && freshCached) {
        publish(freshCached)
        return
      }
      if (resolved) {
        publish({ ...resolved, model: resolved.model || currentModel() || null })
      } else if (!freshCached) {
        publish(null)
      }
    })
  }

  sync()
  const offFocus = subscribeAtom(focusAtom, () => {
    const sessionId = currentSessionId()
    const cached = selectionFromModelOptions(
      readCachedModelOptions(queryClient, profile, sessionId, connection),
      currentModel()
    )
    if (!cached) publish(null)
    sync()
  })
  const offModel = subscribeAtom(modelAtom, () => sync())
  const cache = queryClient?.getQueryCache?.()
  const offCache = typeof cache?.subscribe === 'function'
    ? cache.subscribe(event => {
        if (event?.query?.queryKey?.[0] !== 'model-options') return
        const sessionId = currentSessionId()
        const cached = selectionFromModelOptions(
          readCachedModelOptions(queryClient, profile, sessionId, connection),
          currentModel()
        )
        if (cached) {
          seq += 1
          publish(cached)
        }
      })
    : () => {}

  const onEvent = ctx?.onEvent || hostApi?.onEvent
  const handleGatewayEvent = event => {
    if (!event || typeof event !== 'object') return
    if (event.profile && profile && event.profile !== profile) return
    const sessionId = currentSessionId()
    if (sessionId && event.session_id && event.session_id !== sessionId) return
    if (!sessionId && event.session_id) return
    const payload = event.payload
    if (!payload || typeof payload !== 'object') return
    if (event.type === 'session.updated' && payload.operation !== 'model' && typeof payload.provider !== 'string') return
    const provider = typeof payload.provider === 'string' ? payload.provider.trim() : ''
    if (!provider) return
    if (provider.toLowerCase() === 'custom') {
      sync({ preferCache: false })
      return
    }
    seq += 1
    publish({
      provider,
      baseUrl: typeof payload.base_url === 'string' ? payload.base_url : null,
      model: typeof payload.model === 'string' && payload.model.trim() ? payload.model.trim() : currentModel() || null
    })
  }
  const offInfo = typeof onEvent === 'function' ? onEvent('session.info', handleGatewayEvent) : () => {}
  const offUpdated = typeof onEvent === 'function' ? onEvent('session.updated', handleGatewayEvent) : () => {}

  return () => {
    live = false
    offFocus()
    offModel()
    offCache()
    offInfo()
    offUpdated()
  }
}

export const LOCALES = {
  en: {
    meta: {
      title: 'Usage and limits',
      description: 'Usage, remaining quota, and resets for active Hermes providers.'
    },
    nav: { usage: 'Usage' },
    command: { open: 'Open usage and limits' },
    action: { refresh: 'Refresh', refreshing: 'Refreshing…' },
    usage: {
      overview:'Overview', direction:'Page percentages', plans:'Plan limits', balances:'Balances',
      provider:'Provider', other:'Other providers', credits:'Credits', customize:'Customize', done:'Done',
      legend:'Times show when each limit resets. Rolling windows show the next refresh instead.',
      pin:name=>`Pin ${name} in Selected providers`, removed:'This account is no longer available.',
      historyScope:'Local history covers all accounts for this provider.', preview:'Preview',
      relative:'Bar length compares tokens on this page.', creditUnit:'credits',
      noReadings:'No readings available for the selected providers.',
      noActive:'No gauge for the active chat.', empty:'Select a provider to preview its gauge.',
      off:'Gauges hidden', clear:'Clear', selectAll:'Select all', providers:'Providers',
      elapsed:value=>`${value} elapsed`, barMetric:'Show on bars', ringMetric:'Show in rings'
    },
    menu: {
      pool:'Gemini Models', defaultPool:'Other models', session:'5 hours', week:'Weekly', window:'Window', reset:'Reset in',
      pending:'Pending', next:'Next update', resetTitle:time=>`Resets ${time}`,
      over:n=>`${n} percentage points over pace`, under:n=>`${n} percentage points under pace`,
      onPace:'On pace', preview:'Click a gauge to preview its menu.',
      timeMarker:'The notch shows elapsed time in Used and time left in Remaining.'
    },
    gauges: {
      popup:'Popup style', ledger:'Ledger', rails:'Rails', orbit:'Orbit',
      enable: 'Show usage gauges', show:'Show', style:'Status bar style', selected:'Selected providers',
      activeAccount:'Active', keyLimit: value => `Key: ${value}`,
      bars:'Bars', rings:'Rings', used:'Used', remainingLabel:'Remaining', alias:'Short name',
      grouped:'Grouped', separate:'Separate', display:'Display', manage:(provider,count) => `${provider} accounts (${count})`,
      fallbackHint:'Default is shown when the active login is unknown or hidden. These settings do not switch accounts.',
      note:'Saved per connection and profile. Brackets show time elapsed for Used or time remaining for Remaining.',
      default: 'Default', active: 'Active chat', more: count => `${count} more readings`, account: (index, tag) => `#${index} · ${tag}`,
      compactCredits: (value, count) => `${value} ${count === 1 ? 'Credit' : 'Credits'}`,
      creditLabel: 'Codex credits remaining', credits: value => `Codex credits remaining: ${value}`, exhausted: 'Limit reached',
      unknown: 'Unavailable', remaining: value => `${value} remaining`, timeLeft: value => `${value} time remaining`
    },
    statusBar: {
      title: 'Status bar',
      description: 'Show a compact quota bar in the bottom status bar for the provider selected in the current chat. Switches automatically when you change chats, models, or providers. Saved separately for each connection and profile.',
      activeChatLabel: 'Active chat provider',
      note: 'The bar appears only when the current chat uses a provider with live quota data. When disconnected, unavailable, or using a provider without a live quota API (such as Google AI Ultra), the bar stays hidden; the full Usage page remains available.',
      provider: {
        anthropic: 'Claude',
        'openai-codex': 'GPT',
        'antigravity-subscription-directsdk': 'Gemini',
        'google-ai-ultra': 'Gemini Ultra',
        deepseekv4pro: 'DeepSeek',
        venice:'Venice', copilot:'Copilot', openrouter:'OpenRouter',
        minimax: 'MiniMax',
        zai: 'GLM / Z.ai'
      },
      antigravityThirdParty: 'Claude / GPT',
      usageTitle: provider => `${provider} usage`,
      weekly: 'Weekly window',
      weeklyShort: '7d',
      fiveHour: '5-hour window',
      unavailable: 'Usage unavailable',
      used: percent => `${percent} used`,
      lastKnownUsed: percent => `${percent} last known used`,
      paceAria: (label, used, allowance) => `${label}: ${used} used, ${allowance} pace allowance`,
      usedAria: (label, used) => `${label}: ${used} used; pace unavailable`,
      resetIn: value => `Resets in ${value}`,
      nextRefreshIn: value => `Next quota refresh in ${value}`,
      resetUnknown: 'Reset time unavailable',
      resetPending: 'Reset pending',
      freshness: { fresh: 'Fresh', stale: 'Stale', unavailable: 'Unavailable' },
      checkedAgo: value => `checked ${value} ago`,
      cachedAgo: value => `last good reading ${value} ago`,
      refreshEligible: value => `Refresh eligible in ${value}`,
      legend: { used: 'used', paceRoom: 'pace room', overPace: 'over pace' },
      provenance: (profile, connection) => `Profile ${profile} · connection ${connection ?? 'local'}`
    },
    page: {
      subtitle: 'Account quotas and Hermes usage, session by session.',
      profile: profile => `Profile ${profile}`,
      activeSummary: (providerText, providers, limitText, limits) => `${providerText} active ${providers === 1 ? 'provider' : 'providers'} · ${limitText} ${limits === 1 ? 'limit' : 'limits'}`,
      autoRefresh: (minuteText, _minutes) => `Automatic refresh · ${minuteText} min`,
      loading: 'Checking the active providers in this profile…',
      noProvidersTitle: 'No supported providers are active',
      noProvidersBody: 'Enable Codex, Claude, Gemini (Antigravity), Google AI Ultra, deepseekv4pro.com, MiniMax, or Z.ai in this profile’s model settings. The dashboard uses Hermes credentials and never asks for separate keys.',
      providersAria: 'Active providers',
      footer: (secondText, _seconds) => `Only providers configured and active in this profile are shown. Limits come from each provider API; a percentage cannot reveal a token ceiling. Different windows and models are never combined. Credentials remain in the backend. Refresh respects the ${secondText}-second cache.`
    },
    error: {
      backendMissingTitle: 'The backend has not loaded the plugin yet',
      backendMissingBody: 'The plugin is installed. Once active conversations finish, close and reopen Hermes Desktop to load the backend. You do not need to configure your accounts again.',
      refreshTitle: 'Unable to refresh',
      refreshBody: 'Check the Hermes connection and try Refresh. No values are being estimated.',
      historyUnavailable: 'History is not available from this backend. If you just updated the plugin, reopen Hermes Desktop after active conversations finish.'
    },
    quota: {
      status: { ok: 'Updated', stale: 'Previous data', unavailable: 'Unavailable' },
      plan: plan => `Plan ${plan}`,
      openaiPlan: 'ChatGPT subscription',
      anthropicPlan: 'Claude subscription',
      antigravityPlan: 'Antigravity subscription',
      googleUltraPlan: 'Google AI Ultra plan',
      staleNotice: 'The refresh failed. The values below are from the previous successful update.',
      source: source => `Source: ${source}`,
      fetchedAt: date => `Fetched ${date}`,
      openProvider: 'Open provider',
      resetsSeeClaudeAi: 'Resets: see claude.ai',
      unlimited: 'Unlimited',
      remaining: 'remaining',
      meterAria: (group, window) => `${group} · ${window} · used`,
      meterValue: (used, remaining) => `${used} used; ${remaining} remaining`,
      used: value => `${value} used`,
      unknownUsage: 'Usage not reported',
      subscriptionQuota: 'Subscription quota',
      available: value => `Available: ${value}`,
      details: 'Usage details',
      resetUnknown: 'Reset time unavailable',
      resetDue: 'Reset was due · waiting for an update',
      resetIn: duration => `Resets in ${duration}`
    },
    duration: {
      short: (value, unit, _rawValue) => `${value} ${{ day: 'd', hour: 'hr', minute: 'min', second: 'sec', week: 'wk', month: 'mo' }[unit] || unit}`
    },
    unit: {
      call: n => n === 1 ? 'call' : 'calls',
      token: n => n === 1 ? 'token' : 'tokens',
      credit: n => n === 1 ? 'credit' : 'credits',
      api_credit: n => n === 1 ? 'API credit' : 'API credits',
      flash_credit: n => n === 1 ? 'Flash-equivalent credit' : 'Flash-equivalent credits'
    },
    protocol: {
      group: { codeReview: 'Code review', additionalLimit: 'Additional limit', tokens: 'Tokens', credits: 'Credits', toolsMcp: 'Tools / MCP' },
      window: {
        unspecified: 'Unspecified window',
        extraUsageMonthly: 'Monthly extra usage',
        modelPeriod: (model, countText, _count, unit) => `${model} · ${countText} ${unit === 'day' ? 'd' : unit}`,
        oauthAppsPeriod: (countText, _count, unit) => `OAuth apps · ${countText} ${unit === 'day' ? 'd' : unit}`
      },
      fact: {
        additionalCredits: 'Additional credits', availableResets: 'Available resets',
        individualSpendLimit: 'Individual spend limit', extraUsage: 'Extra usage',
        windowStart: 'Window start', modelChargedCredits: (plan, model) => `${plan} · ${model} · charged credits`,
        unnamedPlanModelChargedCredits: (indexText, _index, model) => `Plan ${indexText} · ${model} · charged credits`,
        periodEnd: plan => `${plan} · period end`,
        unnamedPlanPeriodEnd: (indexText, _index) => `Plan ${indexText} · period end`,
        planUnit: 'Plan unit'
      },
      value: {
        unlimited: 'Unlimited', disabled: 'Disabled', providerQuotaUnavailable: 'Provider quota unavailable',
        firstRequest: 'On first request', notIndicated: 'Not reported',
        flashEquivalentCredits: 'Flash-equivalent credits; not USD',
        seeClaudeAi: 'see claude.ai'
      },
      period: { unspecified: 'Unspecified period', units: (countText, count) => `${countText} ${count === 1 ? 'period unit' : 'period units'}` },
      detail: { tool: 'Tool' },
      plan: { unnamed: (indexText, _index) => `Plan ${indexText}` }
    },
    problem: {
      generic: 'Unable to retrieve usage with the credentials in this profile. Check the provider in Hermes.',
      auth: {
        oauthRequired: 'Claude limits require an OAuth account in Hermes; an API key does not expose subscription quota.',
        rejected: 'Authentication expired or denied. Check the provider in Hermes.',
        forbidden: 'The provider denied access to usage data.',
        ownedOAuthRequired: 'Limits need an OAuth login that belongs to this Hermes profile.',
        ownedOAuthUnavailable: 'The selected OAuth login cannot be refreshed safely.',
        invalidGrant: 'The OAuth login has expired. Sign in again in Hermes.',
        refreshFailed: 'The OAuth login could not be refreshed right now. Try again in a minute.',
        accountIdentityUnavailable: 'The selected OAuth account could not be verified.'
      },
      account: { changed: 'The selected account changed during the update; the earlier data was discarded.' },
      credentials: { missing: 'No usable credential exists for this provider in the Hermes profile.', unreadable: 'The Hermes profile credentials could not be read.' },
      network: { unreachable: 'The usage API could not be reached. Try again in a minute.' },
      upstream: { rateLimited: 'Usage requests are temporarily rate-limited by the provider.', http: (statusText, _status) => `The usage API returned HTTP ${statusText}.` },
      response: { invalidJson: 'The provider did not return valid usage JSON.', unexpectedShape: 'The provider returned an unexpected usage response.', tooLarge: 'The usage response was too large.' },
      security: { redirectBlocked: 'The usage endpoint redirected; the request was stopped for safety.', endpointNotAllowed: 'The usage endpoint is not allowed.' },
      provider: { endpointMismatch: 'The configured credential does not match this provider endpoint.', queryRejected: 'The provider rejected the quota request.',
        noCodingPlan: 'Z.ai reports no Coding Plan for this account. Check the key selected in Hermes.', noLimits: 'The provider returned no limits or balances for this account.', noQuotaApi: 'Google AI Ultra does not expose a live quota API. Local Hermes usage history is shown below; no quota was estimated.', fetchFailed: 'Unable to retrieve usage with the credentials in this profile. Check the provider in Hermes.', siteSessionRequired: 'Quota requires a signed-in website session; the Hermes API key cannot access this data. Open the provider to inspect it. No quota was estimated.' },
      history: { providerInactive: 'This provider is not active in the selected profile.', readFailed: 'The local Hermes usage record could not be read. Try again.' }
    },
    history: {
      title: 'Hermes usage', subtitle: 'What each session and model used, including auxiliary tasks.', refresh: 'Refresh history',
      searchAria: 'Search session or model', searchPlaceholder: 'Search session, ID, or model…',
      modelFilterAria: 'Filter model', allModels: 'All models', sortAria: 'Sort sessions',
      sortTokens: 'Most tokens', sortRecent: 'Recent activity', loading: 'Reading the Hermes usage record…',
      tokensRecorded: 'Recorded tokens', sessions: 'Sessions', models: 'Models', sessionCredits: 'Per-session credits', notRecorded: 'Not recorded',
      accumulatedPeriod: 'Accumulated session history; this is not usage for the subscription window.',
      costNote: 'USD costs: ≈ means estimated; “Included” does not mean zero credits. Hermes does not store credits charged per session.',
      unattributed: (countText, count) => `${countText} summary ${count === 1 ? 'token' : 'tokens'} in this profile cannot be safely attributed to a model or provider. They are excluded from these totals.`,
      legacySessions: (countText, count) => `${countText} older ${count === 1 ? 'session uses' : 'sessions use'} the model recorded in its summary; model switches cannot be reconstructed.`,
      modelSummary: (countText, _count) => `Summary by model (${countText})`,
      noFilteredSessions: 'No sessions match the filters.', noProviderUsage: 'No usage has been recorded for this provider in this profile yet.',
      range: (startText, _start, endText, _end, totalText, total) => `${startText}–${endText} of ${totalText} ${total === 1 ? 'session' : 'sessions'}`,
      zeroSessions: (zeroText, _zero) => `${zeroText} sessions`,
      previous: 'Previous', next: 'Next', scopeFooter: source => `${source} · This profile only · Conversations, delegations, and auxiliaries separated`,
      columns: { modelTask: 'Model / task', model: 'Model', input: 'Input¹', output: 'Output', cacheRead: 'Cache read', cacheWrite: 'Cache write', reasoning: 'Reasoning²', total: 'Total', costUsd: 'Cost USD', sessionModels: 'Session / models', tokens: 'Tokens', calls: 'Calls', credits: 'Credits' },
      aria: { modelTasks: 'Usage by model and task', modelSummary: 'Summary by model', section: 'Usage recorded by Hermes', sessions: 'Sessions and usage' },
      task: { main: 'Conversation', approval: 'Approvals', title_generation: 'Title', vision: 'Vision', compression: 'Compression', goal_judge: 'Evaluation', background_review: 'Review' },
      included: 'Included in plan', estimated: value => `≈ ${value}`, combinedCost: (actual, estimated) => `${actual} + ${estimated}`, partial: value => `${value} (partial)`, unrecorded: 'Not recorded',
      legacySummary: 'Legacy session summary', hideDetails: 'Hide details', showModelsTasks: 'Models and tasks',
      inputOutput: (input, output) => `${input} input · ${output} output`, creditsTooltip: 'Per-session credits are not recorded by Hermes',
      footnotes: '¹ Input excludes cache; total includes cache read and write. ² Reasoning is already included in output and is not counted twice.',
      untitledSession: 'Untitled session', unrecordedModel: 'Unrecorded model'
    }
  },
}

const isNumber = value => typeof value === 'number' && Number.isFinite(value)

// Providers and schema-v1 backends sometimes echo an amount as a JSON string
// ("2219"). Localize those as numbers instead of dropping them through as raw
// text; anything that is not a finite decimal stays literal.
export function numeric(value) {
  if (isNumber(value)) return value
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(text)) return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

const LEGACY_PROBLEMS = new Map([
  ['A API da Z.ai não devolveu os limites esperados.', ['response.unexpectedShape', false]],
  ['O endpoint de utilização mudou de endereço; pedido interrompido por segurança.', ['security.redirectBlocked', false]],
  ['Endpoint de utilização não autorizado.', ['security.endpointNotAllowed', false]],
  ['Resposta de utilização demasiado grande.', ['response.tooLarge', false]],
  ['Resposta de utilização inválida.', ['response.unexpectedShape', false]],
  ['Autenticação expirada ou recusada. Verifique o fornecedor no Hermes.', ['auth.rejected', false]],
  ['O fornecedor recusou acesso aos dados de utilização.', ['auth.forbidden', false]],
  ['Pedidos de utilização temporariamente limitados pelo fornecedor.', ['upstream.rateLimited', true]],
  ['Não foi possível contactar a API de utilização. Tente novamente dentro de um minuto.', ['network.unreachable', true]],
  ['O fornecedor não devolveu JSON de utilização válido.', ['response.invalidJson', false]],
  ['Não foi possível ler as credenciais do perfil Hermes.', ['credentials.unreadable', false]],
  ['Limites Claude requerem uma conta OAuth no Hermes; uma chave API não fornece a quota da subscrição.', ['auth.oauthRequired', false]],
  ['Não existe uma chave utilizável para este fornecedor no perfil Hermes.', ['credentials.missing', false]],
  ['O endereço GLM configurado não corresponde à Z.ai/Zhipu.', ['provider.endpointMismatch', false]],
  ['A Z.ai não aceitou a consulta da quota do Coding Plan.', ['provider.queryRejected', false]],
  ['A credencial não pertence ao endpoint deepseekv4pro.com configurado.', ['provider.endpointMismatch', false]],
  ['O dashboard DeepSeek não devolveu a lista de planos esperada.', ['response.unexpectedShape', false]],
  ['A quota requer sessão iniciada no site deepseekv4pro.com; a API key do Hermes não dá acesso a estes dados. Consulte «Abrir no fornecedor». Nenhuma quota foi estimada.', ['provider.siteSessionRequired', false]],
  ['O fornecedor não devolveu limites ou saldos para esta conta.', ['provider.noLimits', false]],
  ['A Google AI Ultra não disponibiliza uma API de consulta de quota. O histórico local do Hermes continua disponível abaixo; nenhuma quota foi estimada.', ['provider.noQuotaApi', false]],
  ['Não foi possível obter a utilização com as credenciais deste perfil. Verifique o fornecedor no Hermes.', ['provider.fetchFailed', false]],
  ['Não foi possível ler o registo local do Hermes. Tente novamente.', ['history.readFailed', true]],
  ['Fornecedor não ativo neste perfil.', ['history.providerInactive', false]]
])

export function legacyProblem(error) {
  const message = typeof error === 'string' ? error : typeof error?.message === 'string' ? error.message : null
  if (!message) return null
  const known = LEGACY_PROBLEMS.get(message)
  if (known) return { code: known[0], params: {}, retryable: known[1] }
  const http = /^A API de utilização respondeu HTTP (\d{3})\.$/.exec(message)
  if (!http) return null
  const status = Number(http[1])
  return { code: 'upstream.http', params: { status }, retryable: status === 429 || status >= 500 }
}

function useLocaleTools() {
  const t = usePluginI18n(ID)
  const { locale } = useI18n()
  return useMemo(() => ({
    t,
    locale,
    number: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }),
    percent: new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }),
    dateTime: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    statusDateTime: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'long' }),
    usd: new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 })
  }), [locale, t])
}

const numberArguments = (value, tools) => [tools.number.format(value), value]
const problemArguments = (problem, tools) => {
  const status = problem?.params?.status
  return problem?.code === 'upstream.http' && isNumber(status) ? numberArguments(status, tools) : []
}
const descriptorArguments = (descriptor, tools) => {
  const args = descriptor.args || []
  if (descriptor.code === 'fact.unnamedPlanModelChargedCredits' && isNumber(args[0])) {
    return [...numberArguments(args[0], tools), args[1]]
  }
  if (descriptor.code === 'plan.unnamed' || descriptor.code === 'period.units' ||
      descriptor.code === 'fact.unnamedPlanPeriodEnd') {
    return isNumber(args[0]) ? numberArguments(args[0], tools) : args
  }
  if (descriptor.code === 'window.modelPeriod' && isNumber(args[1])) {
    return [args[0], ...numberArguments(args[1], tools), args[2]]
  }
  if (descriptor.code === 'window.oauthAppsPeriod' && isNumber(args[0])) {
    return [...numberArguments(args[0], tools), args[1]]
  }
  return args
}

const pct = (value, tools) => isNumber(value) ? tools.percent.format(value / 100) : '—'
const unitText = (code, value, tools, fallback) => {
  if (code === 'percent') return ''
  if (code === 'unknown') return ''
  if (!code) {
    const legacy = { chamadas: 'call', tokens: 'token', créditos: 'flash_credit', 'créditos (API)': 'api_credit' }[fallback]
    return legacy ? tools.t(`unit.${legacy}`, value) : (fallback || '')
  }
  const key = `unit.${code}`
  const text = tools.t(key, value)
  return text === key ? (fallback || '') : text
}
const amount = (rawValue, unit, tools, unitCode, currencyCode, decimalPlaces) => {
  const value = numeric(rawValue)
  if (value === null) return '—'
  if (unitCode === 'currency' && /^[A-Z]{3}$/.test(currencyCode || '')) {
    const currencyDefaults = new Intl.NumberFormat(tools.locale, { style: 'currency', currency: currencyCode }).resolvedOptions()
    const places = Number.isInteger(decimalPlaces) && decimalPlaces >= 0 && decimalPlaces <= 9
      ? decimalPlaces
      : currencyDefaults.maximumFractionDigits
    return new Intl.NumberFormat(tools.locale, { style: 'currency', currency: currencyCode, minimumFractionDigits: places, maximumFractionDigits: places }).format(value / (10 ** places))
  }
  const suffix = unitText(unitCode, value, tools, unit && unit !== '%' ? unit : '')
  return `${tools.number.format(value)}${suffix ? ` ${suffix}` : ''}`
}

function legacyDescriptor(value, role) {
  if (value == null) return null
  const unnamedPlan = /^Plano (\d+)$/.exec(String(value))
  if ((role === 'group' || role === 'factLabel') && unnamedPlan) {
    return { kind: 'message', code: 'plan.unnamed', args: [Number(unnamedPlan[1])] }
  }
  const messages = {
    group: {
      'Geral': 'group.additionalLimit',
      'Revisão de código': 'group.codeReview',
      'Limite adicional': 'group.additionalLimit',
      'Tokens': 'group.tokens',
      'CREDIT_LIMIT': 'group.credits',
      'Ferramentas / MCP': 'group.toolsMcp'
    },
    window: {
      'Janela não indicada': 'window.unspecified',
      'Utilização extra mensal': 'window.extraUsageMonthly',
      'Período não indicado': 'period.unspecified'
    },
    factLabel: {
      'Créditos adicionais': 'fact.additionalCredits',
      'Reposições disponíveis': 'fact.availableResets',
      'Limite individual de despesa': 'fact.individualSpendLimit',
      'Utilização extra': 'fact.extraUsage',
      'Início da janela': 'fact.windowStart',
      'Ferramenta': 'detail.tool',
      'Unidade do plano': 'fact.planUnit'
    },
    factValue: {
      'Ilimitados': 'value.unlimited',
      'Desativada': 'value.disabled',
      'Quota indisponível no fornecedor': 'value.providerQuotaUnavailable',
      'No primeiro pedido': 'value.firstRequest',
      'Não indicado': 'value.notIndicated',
      'Créditos Flash-equivalentes; não USD': 'value.flashEquivalentCredits'
    }
  }
  const code = messages[role]?.[value]
  if (code) return { kind: 'message', code }
  if (role === 'window') {
    const periodUnits = String(value).match(/^(\d+(?:[.,]\d+)?)\s+unid\. de período$/)
    if (periodUnits) return { kind: 'message', code: 'period.units', args: [Number(periodUnits[1].replace(',', '.'))] }
    const period = String(value).match(/^(\d+(?:[.,]\d+)?)\s*(d|h|min|s|mês|semana)$/)
    if (period) return { kind: 'period', value: Number(period[1].replace(',', '.')), unit: { d: 'day', h: 'hour', min: 'minute', s: 'second', mês: 'month', semana: 'week' }[period[2]] }
    const modelPeriod = String(value).match(/^(.+) · (\d+) d$/)
    if (modelPeriod) return { kind: 'message', code: modelPeriod[1] === 'Apps OAuth' ? 'window.oauthAppsPeriod' : 'window.modelPeriod', args: modelPeriod[1] === 'Apps OAuth' ? [Number(modelPeriod[2]), 'day'] : [modelPeriod[1], Number(modelPeriod[2]), 'day'] }
  }
  if (role === 'factLabel') {
    const charged = String(value).match(/^(.+) · (.+) · créditos debitados$/)
    if (charged) {
      const unnamed = /^Plano (\d+)$/.exec(charged[1])
      return unnamed
        ? { kind: 'message', code: 'fact.unnamedPlanModelChargedCredits', args: [Number(unnamed[1]), charged[2]] }
        : { kind: 'message', code: 'fact.modelChargedCredits', args: [charged[1], charged[2]] }
    }
    const periodEnd = String(value).match(/^(.+) · fim do período$/)
    if (periodEnd) {
      const unnamed = /^Plano (\d+)$/.exec(periodEnd[1])
      return unnamed
        ? { kind: 'message', code: 'fact.unnamedPlanPeriodEnd', args: [Number(unnamed[1])] }
        : { kind: 'message', code: 'fact.periodEnd', args: [periodEnd[1]] }
    }
  }
  if (role === 'periodEndValue') {
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(String(value))
    if (iso && Number.isFinite(new Date(value).getTime())) return { kind: 'timestamp', value }
  }
  return { kind: 'literal', value }
}

function displayText(descriptor, legacy, tools, role) {
  descriptor ||= legacyDescriptor(legacy, role)
  if (!descriptor) return legacy ?? '—'
  if (descriptor.kind === 'literal') return descriptor.value ?? legacy ?? '—'
  if (descriptor.kind === 'period') return tools.t('duration.short', tools.number.format(descriptor.value), descriptor.unit, descriptor.value)
  if (descriptor.kind === 'timestamp') return descriptor.value ? tools.dateTime.format(new Date(descriptor.value)) : '—'
  if (descriptor.kind === 'message') {
    const key = `protocol.${descriptor.code}`
    const value = tools.t(key, ...descriptorArguments(descriptor, tools))
    return value === key ? legacy ?? '—' : value
  }
  return legacy ?? '—'
}

function problemText(problem, tools) {
  if (!problem?.code) return tools.t('problem.generic')
  const key = `problem.${problem.code}`
  const value = tools.t(key, ...problemArguments(problem, tools))
  return value === key ? tools.t('problem.generic') : value
}

function localizedError(problem, error, tools, fallback = 'problem.generic') {
  const resolved = problem?.code ? problem : legacyProblem(error)
  return resolved ? problemText(resolved, tools) : tools.t(fallback)
}

export function resetText(value, tools, now = Date.now()) {
  const end = value ? new Date(value).getTime() : NaN
  if (!Number.isFinite(end)) return tools.t('quota.resetUnknown')
  const minutes = Math.ceil((end - now) / 60000)
  if (minutes <= 0) return tools.t('quota.resetDue')
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const mins = minutes % 60
  const duration = days
    ? `${tools.t('duration.short', tools.number.format(days), 'day', days)} ${tools.t('duration.short', tools.number.format(hours), 'hour', hours)}`
    : hours
      ? `${tools.t('duration.short', tools.number.format(hours), 'hour', hours)} ${tools.t('duration.short', tools.number.format(mins), 'minute', mins)}`
      : tools.t('duration.short', tools.number.format(mins), 'minute', mins)
  return tools.t('quota.resetIn', duration)
}

export function validateQuotaResponse(data, profile) {
  if (!data || data.schema_version !== 3 || !Array.isArray(data.providers)) {
    throw new Error('INVALID_RESPONSE')
  }
  for (const provider of data.providers) {
    if (!provider || typeof provider !== 'object') throw new Error('INVALID_RESPONSE')
    if (provider.accounts === undefined) continue
    if (!Array.isArray(provider.accounts)) throw new Error('INVALID_RESPONSE')
    const seen = new Set()
    for (const row of provider.accounts) {
      if (row?.id !== provider.id || typeof row?.account_key !== 'string' || !/^[a-f0-9]{64}$/.test(row.account_key) ||
          seen.has(row.account_key) || !Array.isArray(row.windows) || !Array.isArray(row.facts)) {
        throw new Error('INVALID_RESPONSE')
      }
      seen.add(row.account_key)
    }
  }
  const identity = data.profile_identity
  if (data.profile !== profile || identity?.name !== profile ||
      typeof identity.id !== 'string' || !/^[a-f0-9]{64}$/.test(identity.id)) {
    throw new Error('PROFILE_MISMATCH')
  }
}

const isBackendUnavailableError = error => /404|not found/i.test(String(error))
const isHardQuotaError = error => [401, 403].includes(error?.status) ||
  /\b401\b|\b403\b|unauthorized|forbidden|PROFILE_MISMATCH|INVALID_RESPONSE/i.test(String(error))

export function quotaQueryOptions(ctx, connection, profile, enabled = true) {
  const queryKey = ['provider-limits', 3, connection, profile]
  return {
    queryKey,
    queryFn: async ({ client } = {}) => {
      try {
        const data = await ctx.rest(`/quota?profile=${encodeURIComponent(profile)}`, {
          method: 'GET', timeoutMs: 55_000
        })
        validateQuotaResponse(data, profile)
        return data
      } catch (error) {
        // Revoke the shared cache itself, not just one observer's render. A
        // later transport failure must not resurrect an unauthorized snapshot.
        if (isHardQuotaError(error) || isBackendUnavailableError(error)) client?.setQueryData(queryKey, null)
        throw error
      }
    },
    enabled,
    staleTime: 60_000,
    refetchInterval: query => isBackendUnavailableError(query.state.error) ? false : 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: (failureCount, error) => !isBackendUnavailableError(error) && !isHardQuotaError(error) && failureCount < 2
  }
}

export const CSS = `
.pl-setting-line,.pl-picks,.pl-options,.pl-picks label{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.pl-setting-line{justify-content:space-between;margin:6px 0}.pl-options{gap:2px}
.pl-picks{gap:12px;margin:12px 0}.pl-accounts{padding:8px 0;border-top:1px solid var(--ui-stroke-secondary)}
.pl-accounts summary{cursor:pointer}.pl-acct{display:grid;grid-template-columns:auto auto minmax(52px,1fr) auto;align-items:center;gap:8px;margin:6px 0}
.pl-acct input{min-width:0}.pl-options button,.pl-acct button[aria-pressed]{padding:5px 9px;border-radius:5px;color:var(--ui-text-secondary);font-size:12px}

.pl-gauge-settings button:focus-visible,.pl-more:focus-visible{outline:2px solid var(--theme-foreground);outline-offset:1px}

.pl-page{height:100%;overflow:auto;container-type:inline-size;color:var(--ui-text-primary);font:inherit;scrollbar-color:var(--ui-stroke-primary) transparent}
.pl-content{padding:clamp(20px,4vw,48px);max-width:1160px;margin:0 auto}
.pl-header{display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap;margin-bottom:18px}
.pl-header h1{font-size:clamp(24px,3vw,32px);font-weight:650;letter-spacing:-.025em;line-height:1.18;margin:0 0 9px}
.pl-description{color:var(--ui-text-secondary);font-size:13px;line-height:1.6;margin:0;max-width:65ch}
.pl-meta{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;font-size:12px;color:var(--ui-text-secondary);padding-bottom:28px}
.pl-profile{display:inline-flex;align-items:center;gap:7px;color:var(--ui-text-primary)}
.pl-section{border-top:1px solid var(--ui-stroke-tertiary);padding:28px 0 30px}
.pl-section-head{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:24px}
.pl-identity{display:flex;align-items:center;gap:12px;min-width:0}
.pl-identity h2{font-size:19px;font-weight:600;letter-spacing:-.015em;margin:0}
.pl-mark{font-weight:650;letter-spacing:-.05em;font-size:20px;color:var(--ui-text-secondary);width:34px;flex-shrink:0}
.pl-plan{font-size:12px;color:var(--ui-text-secondary);margin-top:5px}
.pl-status{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--ui-text-secondary)}
.pl-status-dot{width:6px;height:6px;border-radius:50%;background:var(--ui-accent)}
.pl-group+.pl-group{margin-top:28px}
.pl-group-title{display:flex;align-items:center;gap:7px;font-size:13px;font-weight:600;color:var(--ui-text-secondary);margin:0 0 14px}
.pl-windows{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:22px 36px}
.pl-window{min-width:0}
.pl-window-top{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:12px}
.pl-window-label{font-size:14px;font-weight:550}
.pl-rest{font-size:20px;letter-spacing:-.035em;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.pl-rest small{font-size:11px;letter-spacing:normal;font-weight:400;color:var(--ui-text-secondary);margin-left:5px}
.pl-track{height:7px;background:var(--ui-bg-quaternary);border-radius:4px;overflow:hidden;position:relative}
.pl-fill{height:100%;width:100%;transform-origin:left;border-radius:4px;background:var(--ui-accent);transition:transform .5s cubic-bezier(.16,1,.3,1)}
.pl-window[data-severity=warn] .pl-fill{background:var(--ui-warning,var(--ui-accent))}
.pl-window[data-severity=danger] .pl-fill{background:var(--destructive,var(--ui-accent))}
.pl-track[data-unknown=true]{background:repeating-linear-gradient(110deg,var(--ui-bg-quaternary) 0 8px,transparent 8px 12px);border:1px solid var(--ui-stroke-tertiary)}
.pl-measure{display:flex;justify-content:space-between;gap:14px;margin-top:10px;font-size:12px;color:var(--ui-text-secondary);font-variant-numeric:tabular-nums}
.pl-renewal{font-size:12px;margin-top:16px;line-height:1.65;color:var(--ui-text-secondary)}
.pl-renewal time{display:block;color:var(--ui-text-tertiary);font-size:11px;font-variant-numeric:tabular-nums}
.pl-note{margin:10px 0 0;font-size:11px;color:var(--ui-text-tertiary);line-height:1.6}
.pl-facts{display:flex;flex-wrap:wrap;gap:14px 32px;margin:22px 0 0;font-size:12px}
.pl-fact dt{color:var(--ui-text-secondary);margin-bottom:5px}.pl-fact dd{margin:0;font-weight:550;font-variant-numeric:tabular-nums}
.pl-source{font-size:11px;color:var(--ui-text-tertiary);margin-top:20px;display:flex;flex-wrap:wrap;gap:6px 18px;overflow-wrap:anywhere}
.pl-alert{display:flex;gap:10px;align-items:flex-start;padding:14px 16px;background:var(--ui-bg-quaternary);border-radius:6px;font-size:13px;line-height:1.65;margin:0 0 20px;color:var(--ui-text-secondary)}
.pl-alert strong{display:block;color:var(--ui-text-primary);font-weight:550}
.pl-empty{padding:46px 0;max-width:65ch}.pl-empty h2{font-size:20px;font-weight:550;margin:14px 0 10px}
.pl-empty p{font-size:13px;line-height:1.7;color:var(--ui-text-secondary)}
.pl-loading{padding:32px 0;color:var(--ui-text-secondary);font-size:13px}
.pl-loading-lines{display:grid;gap:18px;margin-top:24px}.pl-loading-lines span{display:block;height:8px;background:var(--ui-bg-quaternary);border-radius:3px;width:100%}
.pl-footer{border-top:1px solid var(--ui-stroke-tertiary);padding-top:20px;font-size:11px;line-height:1.7;color:var(--ui-text-tertiary);max-width:75ch}
.pl-gauge-settings{border-top:1px solid var(--ui-stroke-tertiary);padding:24px 0 28px}.pl-gauge-settings h2{font-size:19px;font-weight:600;margin:0 0 7px}.pl-gauge-grid{display:grid;grid-template-columns:minmax(0,360px);gap:10px;margin-top:18px}.pl-gauge-option{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px;border:1px solid var(--ui-stroke-tertiary);border-radius:6px;font-size:12px}.pl-gauge-note{margin:12px 0 0;color:var(--ui-text-tertiary);font-size:11px;line-height:1.5}
.pl-details{margin-top:12px;color:var(--ui-text-secondary);font-size:12px}.pl-details summary{cursor:pointer;padding:4px 0;list-style-position:inside}.pl-details dl{margin:8px 0;display:grid;gap:9px}.pl-details .pl-fact{display:flex;gap:16px;justify-content:space-between}.pl-details dt{margin:0}
.pl-page :focus-visible{outline:2px solid var(--ui-accent);outline-offset:4px;border-radius:3px}
.pl-page ::selection{background:var(--ui-accent);color:var(--ui-bg-primary)}
.pl-tabs-list{margin-bottom:8px;max-width:100%;overflow-x:auto}
.pl-history{border-top:1px solid var(--ui-stroke-tertiary);padding:26px 0 28px}
.pl-history h2{font-size:19px;font-weight:600;letter-spacing:-.015em;margin:0 0 8px}
.pl-history-top{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.pl-stat-strip{display:flex;flex-wrap:wrap;gap:20px 36px;margin:24px 0}
.pl-stat-strip dt{font-size:12px;color:var(--ui-text-secondary);margin-bottom:8px}.pl-stat-strip dd{font-size:22px;font-weight:550;font-variant-numeric:tabular-nums;margin:0;letter-spacing:-.025em}
.pl-history-tools{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin:24px 0 16px}
.pl-search{flex:1;min-width:180px}.pl-select-wrap{flex:0 1 170px;min-width:0;max-width:100%}.pl-select-trigger{font-size:12px;overflow:hidden}.pl-select-trigger [data-slot=select-value]{display:block;flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
/* --dt-primary-solid* only exist from Hermes v2026.8.31. The older SDK's accent
   pair falls below AA in Everforest light and Solarized dark, so the compatibility
   path inverts the palette's foreground/background seeds. Across v2026.8.27 this
   clears 4.5:1 text and 3:1 highlighted-row contrast in every built-in palette.
   Newer primary-solid fills can sit below 3:1 against dark popovers, so keep an
   explicit inset focus outline using the palette foreground in every generation. */
.pl-select-item:focus,.pl-select-item[data-highlighted]{background:var(--dt-primary-solid,var(--theme-foreground));color:var(--dt-primary-solid-foreground,var(--theme-background-seed));outline:2px solid var(--theme-foreground);outline-offset:-2px}
.pl-table-wrap{max-width:100%;overflow:auto;scrollbar-color:var(--ui-stroke-primary) transparent}
.pl-table{width:100%;min-width:740px;border-collapse:collapse;text-align:left;font-size:12px;line-height:1.6}
.pl-table th{font-weight:500;color:var(--ui-text-secondary);padding:9px 12px;border-bottom:1px solid var(--ui-stroke-tertiary);white-space:nowrap}
.pl-table td{padding:14px 12px;vertical-align:top;border-bottom:1px solid var(--ui-stroke-tertiary)}
.pl-table th:first-child,.pl-table td:first-child{padding-left:0}.pl-table th:last-child,.pl-table td:last-child{padding-right:0}
.pl-table tbody tr:hover{background:var(--chrome-action-hover)}
.pl-session-title{font-size:13px;font-weight:550;max-width:360px;overflow-wrap:anywhere;color:var(--ui-text-primary)}
.pl-session-id{font-size:11px;color:var(--ui-text-tertiary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.pl-session-models{display:flex;flex-wrap:wrap;gap:3px 9px;margin-top:5px;font-size:11px;color:var(--ui-text-secondary);max-width:360px;overflow-wrap:anywhere}
.pl-numeric{font-variant-numeric:tabular-nums;white-space:nowrap;font-weight:550}.pl-submeasure{font-size:11px;font-weight:400;color:var(--ui-text-secondary);margin-top:4px;white-space:normal}
.pl-model-details summary{cursor:pointer;color:var(--ui-text-secondary);margin-top:10px;font-size:12px;list-style-position:inside}
.pl-model-details .pl-table{font-size:11px;margin-top:10px;min-width:600px}.pl-model-details .pl-table td{padding-top:8px;padding-bottom:8px}
.pl-detail-row td{padding-top:0}.pl-task{font-weight:400;font-size:11px;color:var(--ui-text-secondary)}
.pl-pagination{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:16px;flex-wrap:wrap;font-size:12px;color:var(--ui-text-secondary)}
.pl-pagination-actions{display:flex;gap:8px}.pl-model-summary{margin:20px 0}
.pl-history-warning{font-size:12px;color:var(--ui-text-secondary);padding:12px 0;line-height:1.7}
@container (max-width:550px){.pl-content{padding:22px 20px}.pl-meta{padding-bottom:16px}.pl-section-head{align-items:flex-start}.pl-section{padding-top:24px}.pl-windows{grid-template-columns:1fr;gap:26px}.pl-gauge-grid{grid-template-columns:1fr}.pl-status{font-size:11px}.pl-rest{font-size:21px}}
@media(prefers-reduced-motion:reduce){.pl-fill{transition:none}}
`

export const STATUS_CSS = `
.pl-status-gauges[data-multi] .pl-status-chips{display:flex}
.pl-status-chips[data-tight] .pl-status-chip{gap:3px;padding-inline:3px}
.pl-status-chips[data-tight] .pl-status-chip-pace{display:none}
.pl-status-chips[data-tight] .pl-status-chip-bar{display:inline-block;transform:scaleX(.55);transform-origin:left;margin-right:-4ch}
.pl-status-chip[data-overflowed]{visibility:hidden;pointer-events:none}
.pl-status-chip .pl-count{background:var(--ui-stroke-secondary);padding:1px 4px;border-radius:4px}
.pl-credit-count{color:var(--theme-foreground,inherit);font-variant-numeric:tabular-nums}
.dark .pl-credit-count{color:#ababab}
.pl-status-chip small{font-size:10px}.pl-status-chip svg{flex:none}
.pl-more{position:absolute;top:0;height:100%;min-width:36px;font-size:11px;color:var(--ui-text-secondary)}
.pl-more:hover{background:var(--chrome-action-hover)}
.pl-status-popover{max-height:min(70vh,560px);overflow:auto;overflow-wrap:anywhere}
.pl-status-gauges{position:relative;display:flex;height:100%;align-items:stretch;min-width:5rem;max-width:100%;overflow-x:clip}.pl-status-chips{display:flex;flex:none;height:100%;align-items:stretch;gap:0.125rem}.pl-status-compact{display:none;position:absolute;inset:0 auto 0 0;align-items:center;height:100%;padding:0 0.375rem;font-size:0.6875rem;white-space:nowrap;color:var(--ui-text-tertiary)}.pl-status-gauges[data-crowded] .pl-status-chips{visibility:hidden}.pl-status-gauges[data-crowded] .pl-status-compact{display:inline-flex}@media(max-width:650px){.pl-status-chips{display:none}.pl-status-compact{display:inline-flex;position:static}}
.pl-status-chip{display:inline-flex;flex:none;height:100%;align-items:center;gap:0.25rem;border-radius:0;padding:0 0.375rem;font-size:0.6875rem;white-space:nowrap;color:var(--ui-text-tertiary);transition-property:color,background-color;transition-duration:.15s}.pl-status-chip:hover{background-color:var(--chrome-action-hover);color:var(--color-foreground,var(--dt-foreground))}.pl-status-chip-value{color:color-mix(in srgb,var(--dt-muted-foreground,var(--ui-text-tertiary)) 80%,transparent)}.pl-status-chip-value[data-level=caution]{color:var(--ui-yellow)}.pl-status-chip-value[data-level=warning]{color:var(--ui-orange)}.pl-status-chip-value[data-level=critical]{color:var(--ui-red)}.pl-status-chip-pace{color:var(--ui-text-quaternary);font-weight:400}
`

// The Claude Code login's usage reply hides the reset grants (cedar_ember
// ineligible_reason, e.g. "surface"); the backend then sends this fact with
// claude.ai's usage page instead of a count. Only a claude.ai page is opened.
export function resetLinkUrl(fact) {
  const label = fact?.display?.label || legacyDescriptor(fact?.label, 'factLabel')
  const value = fact?.display?.value
  if (label?.code !== 'fact.availableResets' || value?.kind !== 'message' || value.code !== 'value.seeClaudeAi' ||
      typeof fact.url !== 'string') return null
  try {
    const url = new URL(fact.url)
    return url.protocol === 'https:' && url.hostname === 'claude.ai' && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

// Opens in the user's browser through the host (PluginOs.openExternal); a host
// without it gets the same text, unlinked.
function ResetLink({ url, ctx, tools }) {
  const label = tools.t('quota.resetsSeeClaudeAi')
  return ctx?.os?.openExternal
    ? h(Button, { variant: 'link', size: 'inline', onClick: () => ctx.os.openExternal(url), children: label })
    : h('span', { children: label })
}

function creditText(fact, tools) {
  if (fact?.display?.value?.code === 'value.unlimited') return tools.t('protocol.value.unlimited')
  const value = numeric(fact?.value)
  if (value === null || value < 0) return null
  const whole = new Intl.NumberFormat(tools.locale, { maximumFractionDigits: 0, roundingMode: 'trunc' })
  return value > 0 && value < 1 ? `<${whole.format(1)}` : whole.format(fact.value)
}

// Only the compact gauge rounds; hover and details keep the exact whole count.
function creditChip(fact, whole, tools) {
  const count = numeric(fact.value)
  const value = count >= 1000 && fact.display?.value?.code !== 'value.unlimited'
    ? new Intl.NumberFormat(tools.locale, { notation: 'compact', maximumFractionDigits: 1 }).format(fact.value)
    : whole
  return tools.t('gauges.compactCredits', value, Math.trunc(count))
}

function Fact({ fact, tools, inheritedUnitCode, inheritedUnit, inheritedCurrencyCode }) {
  if (fact.unit_code === 'codex_credit') return jsxs('div', { className: 'pl-fact', children: [
    h('dt', { children: tools.t('gauges.creditLabel') }), h('dd', { children: creditText(fact, tools) ?? '—' })
  ] })
  const label = displayText(fact.display?.label, fact.label, tools, 'factLabel')
  const valueRole = fact.display?.value == null && /^.+ · fim do período$/.test(String(fact.label))
    ? 'periodEndValue'
    : 'factValue'
  const value = fact.display?.value
    ? displayText(fact.display.value, fact.value, tools, valueRole)
    : numeric(fact.value) !== null
      ? amount(fact.value, fact.unit || inheritedUnit, tools, fact.unit_code || inheritedUnitCode,
               fact.currency_code || inheritedCurrencyCode, fact.decimal_places)
      : displayText(null, fact.value, tools, valueRole)
  return jsxs('div', { className: 'pl-fact', children: [h('dt', { children: label }), h('dd', { children: value })] })
}

// Schema-v1 backends describe units only through the free-text `unit` string, so a
// staggered hot reload (new Desktop, previous backend) must recover the semantics the
// v2 payload states explicitly. Anthropic's extra-usage window carries an ISO currency
// there and minor-unit amounts, so without this it renders 2219 as "2,219 USD" rather
// than "$22.19". Leaving decimal_places undefined lets the currency's own default
// fraction digits scale it, which is what the v1 backend assumed.
export function legacyWindowUnits(window, providerId) {
  if (window.unit_code) {
    return { unitCode: window.unit_code, currencyCode: window.currency_code, decimalPlaces: window.decimal_places }
  }
  const currency = typeof window.unit === 'string' && /^[A-Za-z]{3}$/.test(window.unit.trim())
    ? window.unit.trim().toUpperCase()
    : null
  if (providerId === 'anthropic' && window.id === 'extra_usage' && currency) {
    return { unitCode: 'currency', currencyCode: currency, decimalPlaces: undefined }
  }
  if (providerId !== 'zai') return { unitCode: undefined, currencyCode: undefined, decimalPlaces: undefined }
  const zai = window.group === 'CREDIT_LIMIT' ? 'credit'
    : window.group === 'Ferramentas / MCP' ? 'call'
      : window.group === 'Tokens' ? 'token' : 'unknown'
  return { unitCode: zai, currencyCode: undefined, decimalPlaces: undefined }
}

function Meter({ value: w, tools, providerId, direction, status }) {
  const current = shownPercent(w, direction)
  const used = numeric(w.used_percent)
  const known = current !== null
  const pace = quotaPaceState(w,status).allowance
  const severity = known && w.used_percent >= 95 ? 'danger' : known && w.used_percent >= 80 ? 'warn' : 'normal'
  // Gate on numeric() rather than isNumber() so an all-string schema-v1 payload
  // still renders its amounts instead of collapsing to the subscription fallback.
  const absolute = numeric(w.limit) !== null || numeric(w.used) !== null || numeric(w.remaining) !== null
  const label = displayText(w.display?.label, w.label, tools, 'window')
  const group = displayText(w.display?.group, w.group, tools, 'group')
  const usedPercent = pct(used, tools)
  const remainingPercent = pct(shownPercent(w,'remaining') ?? numeric(w.remaining_percent), tools)
  const metric = direction==='used' ? usedPercent : remainingPercent
  const units = legacyWindowUnits(w, providerId)
  const formatAmount = value => amount(value, w.unit, tools, units.unitCode, units.currencyCode, units.decimalPlaces)
  return jsxs('div', { className: 'pl-window', 'data-severity': severity, children: [
    jsxs('div', { className:'pl-window-top',children:[h('span',{className:'pl-window-label',children:w.exhausted ? `${label} · ${tools.t('gauges.exhausted')}` : label}),
      jsxs('span',{className:'pl-rest',children:[w.unlimited?tools.t('quota.unlimited'):metric,
        !w.unlimited && h('small',{children:tools.t(direction==='used'?'gauges.used':'quota.remaining')})]})]}),
    h('div',{className:'pl-track','data-unknown':!known,role:known?'progressbar':undefined,
      'aria-label':tools.t('quota.meterAria',group,label),'aria-valuemin':known?0:undefined,'aria-valuemax':known?100:undefined,
      'aria-valuenow':known?clampPercent(current):undefined,'aria-valuetext':known?tools.t('quota.meterValue',usedPercent,remainingPercent):undefined,
      children:known && h('div',{className:'pl-fill',style:{background:laneTone(w),transform:`scaleX(${clampPercent(current)/100})`}})}),
    jsxs('div',{className:'pl-measure',children:[h('span',{children:!known?tools.t('quota.unknownUsage'):direction==='used'
      ? tools.t('gauges.remaining',remainingPercent):tools.t('quota.used',usedPercent)}),
      h('span',{children:absolute?`${formatAmount(w.used)} / ${formatAmount(w.limit)}`:pace!==null?tools.t('usage.elapsed',statusPercent(pace,tools)):tools.t('quota.subscriptionQuota')})]}),
    absolute && numeric(w.remaining) !== null && h('p', { className: 'pl-note', children: tools.t('quota.available', formatAmount(w.remaining)) }),
    jsxs('div', { className: 'pl-renewal', children: [w.rolling ? timedLabel(w,tools) : resetText(w.reset_at, tools), Number.isFinite(Date.parse(w.reset_at)) && h('time', { dateTime: w.reset_at, children: tools.dateTime.format(new Date(w.reset_at)) })] }),
    w.details?.length > 0 && jsxs('details', { className: 'pl-details', children: [h('summary', { children: tools.t('quota.details') }), h('dl', { children: w.details.map((fact, i) => h(Fact, { fact, tools, inheritedUnitCode: units.unitCode, inheritedUnit: w.unit, inheritedCurrencyCode: units.currencyCode }, i)) })] })
  ] })
}

function providerPlanText(provider, tools, fallback) {
  const items = provider.plan_display?.kind === 'list' && Array.isArray(provider.plan_display.items)
    ? provider.plan_display.items
    : null
  if (items?.length) {
    return items.map(item => {
      const value = displayText(item, null, tools, 'plan')
      return item?.kind === 'message' && item.code === 'plan.unnamed'
        ? value
        : tools.t('quota.plan', value)
    }).join(' / ')
  }
  const legacyPlans = String(provider.plan || '').split(' / ')
  const legacyUnnamed = legacyPlans.map(value => /^Plano (\d+)$/.exec(value))
  if (legacyUnnamed.some(Boolean)) {
    return legacyPlans.map((value, index) => {
      const match = legacyUnnamed[index]
      if (!match) return tools.t('quota.plan', value)
      const planIndex = Number(match[1])
      return tools.t('protocol.plan.unnamed', ...numberArguments(planIndex, tools))
    }).join(' / ')
  }
  if (provider.plan) return tools.t('quota.plan', provider.plan)
  return fallback
}

function Provider({ provider: p, ctx, tools, direction, dial }) {
  const heading = `pl-${p.id}-${p.account_key || 'overview'}`
  const groups = new Map()
  for (const w of p.windows) {
    const group = displayText(w.display?.group, w.group, tools, 'group')
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(w)
  }
  const statusKey = `quota.status.${p.status}`
  const statusValue = tools.t(statusKey)
  const status = statusValue === statusKey ? p.status : statusValue
  const defaultPlan = { 'openai-codex': tools.t('quota.openaiPlan'), anthropic: tools.t('quota.anthropicPlan'), 'antigravity-subscription-directsdk': tools.t('quota.antigravityPlan'), 'google-ai-ultra': tools.t('quota.googleUltraPlan'), deepseekv4pro: 'deepseekv4pro.com', zai: 'Coding Plan' }[p.id]
  const plan = providerPlanText(p, tools, defaultPlan)
  const facts = Array.isArray(p.facts) ? p.facts : []
  const listedFacts = facts.filter(fact => !resetLinkUrl(fact))
  const resetLinks = facts.map(resetLinkUrl).filter(Boolean)
  const alertIcon = p.problem?.code === 'provider.noQuotaApi' ? 'info' : 'warning'
  return jsxs('section', { className: 'pl-section', 'aria-labelledby': heading, children: [
    jsxs('div', { className: 'pl-section-head', children: [
      jsxs('div',{className:'pl-identity',children:[h(ProviderMark,{id:p.id}),jsxs('div',{children:[h('h2',{id:heading,children:p.name}),h('div',{className:'pl-plan',children:plan})]})]}),
      jsxs('div', { className: 'pl-status', children: [p.status === 'ok' && h('span', { className: 'pl-status-dot' }), status] })
    ] }),
    (p.problem || p.error) && jsxs('div', { className: 'pl-alert', role: 'status', children: [h(Codicon, { name: alertIcon }), jsxs('div', { children: [p.status === 'stale' && h('strong', { children: tools.t('quota.staleNotice') }), localizedError(p.problem, p.error, tools)] })] }),
    p.limit_reached && p.status==='ok' && h('p',{className:'pl-limit',children:tools.t('gauges.exhausted')}),
    groups.size > 0 && jsxs('div',{className:'pl-instrument',children:[dial,
      h('div',{className:'pl-lanes',children:Array.from(groups, ([group, windows]) => jsxs('div', { className:'pl-group', children:[
        h('h3', { className:'pl-group-title',children:group }),
        h('div',{ className:'pl-windows',children:windows.map(w=>h(Meter, {value:w, tools, providerId:p.id, direction, status:p.status},w.id))})
      ]},group))})
    ]}),
    listedFacts.length > 0 && h('dl', { className: 'pl-facts', children: listedFacts.map((fact, i) => h(Fact, { fact, tools }, i)) }),
    resetLinks.length > 0 && h('div', { className: 'pl-facts', children: resetLinks.map(url => h(ResetLink, { url, ctx, tools }, url)) }),
    jsxs('div', { className: 'pl-source', children: [p.source && h('span', { children: tools.t('quota.source', p.source) }), p.fetched_at && h('time', { dateTime: p.fetched_at, children: tools.t('quota.fetchedAt', tools.dateTime.format(new Date(p.fetched_at))) }), p.url && ctx.os?.openExternal && h(Button, { variant: 'link', size: 'inline', onClick: () => ctx.os.openExternal(p.url), children: tools.t('quota.openProvider') })] })
  ] })
}

function costText(row, tools) {
  if (row.cost_state === 'included') return tools.t('history.included')
  const parts = []
  if (isNumber(row.actual_cost_usd)) parts.push(tools.usd.format(row.actual_cost_usd))
  if (isNumber(row.estimated_cost_usd)) parts.push(tools.t('history.estimated', tools.usd.format(row.estimated_cost_usd)))
  if (!parts.length) return tools.t('history.unrecorded')
  const value = parts.length === 2 ? tools.t('history.combinedCost', parts[0], parts[1]) : parts[0]
  return row.cost_state === 'mixed' ? tools.t('history.partial', value) : value
}

const modelName = (row, tools) => (
  row.model_missing === true || (row.model_missing == null && row.model === 'Não registado')
    ? tools.t('history.unrecordedModel')
    : row.model
)
const taskName = (task, tools) => {
  const key = `history.task.${task}`
  const value = tools.t(key)
  return value === key ? task : value
}

function ModelTable({ rows, tasks = false, tools }) {
  const headings = [tasks ? tools.t('history.columns.modelTask') : tools.t('history.columns.model'), tools.t('history.columns.input'), tools.t('history.columns.output'), tools.t('history.columns.cacheRead'), tools.t('history.columns.cacheWrite'), tools.t('history.columns.reasoning'), tools.t('history.columns.total'), tools.t('history.columns.costUsd')]
  return h('div', { className: 'pl-table-wrap', tabIndex: 0, role: 'region', 'aria-label': tasks ? tools.t('history.aria.modelTasks') : tools.t('history.aria.modelSummary'), children: jsxs('table', { className: 'pl-table', children: [
    h('thead', { children: h('tr', { children: headings.map(label => h('th', { scope: 'col', children: label }, label)) }) }),
    h('tbody', { children: rows.map((r, index) => jsxs('tr', { children: [jsxs('td', { children: [modelName(r, tools), tasks && h('div', { className: 'pl-task', children: taskName(r.task, tools) }), r.attribution === 'session_summary' && h('div', { className: 'pl-task', children: tools.t('history.legacySummary') })] }), ...['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'reasoning_tokens', 'total_tokens'].map(k => h('td', { className: 'pl-numeric', children: tools.number.format(r[k] || 0) }, k)), h('td', { children: costText(r, tools) })] }, `${r.model}-${index}`)) })
  ] }) })
}


function UsageHistory({ ctx, provider, profile, connection, tools }) {
  const [search, setSearch] = useState('')
  const [needle, setNeedle] = useState('')
  const [modelFilter, setModelFilter] = useState(null)
  const [sort, setSort] = useState('tokens')
  const [offset, setOffset] = useState(0)
  useEffect(() => { const timer = setTimeout(() => { setNeedle(search); setOffset(0) }, 300); return () => clearTimeout(timer) }, [search])
  const query = useQuery({
    queryKey: ['provider-limits-history', 2, connection, profile, provider, needle,
      modelFilter?.value ?? '', modelFilter?.model_missing ?? null, sort, offset],
    queryFn: () => {
      const params = { provider, profile, q: needle, model: modelFilter?.value ?? '', sort, offset: String(offset), limit: '25' }
      if (modelFilter?.model_missing != null) params.model_missing = String(modelFilter.model_missing)
      return ctx.rest(`/history?${new URLSearchParams(params)}`, { method: 'GET', timeoutMs: 15000 })
    },
    staleTime: 10000, refetchInterval: q => q.state.error ? false : 60000, refetchIntervalInBackground: false, retry: false
  })
  const d = query.data
  const problem = query.error || d?.problem || d?.error
  const historyErrorText = localizedError(d?.problem, d?.error || query.error, tools, 'error.historyUnavailable')
  const coverage = d?.coverage || {}
  const byModel = Array.isArray(d?.by_model_v2) ? d.by_model_v2 : d?.by_model || []
  const modelOptions = Array.isArray(d?.model_options_v2)
    ? d.model_options_v2.map(option => ({
        key: `v2:${option.model_missing ? 'missing' : 'model'}:${option.value}`,
        value: option.value,
        model_missing: option.model_missing,
        label: option.model_missing ? tools.t('history.unrecordedModel') : option.value
      }))
    : (d?.model_options || (modelFilter ? [modelFilter.value] : [])).map(value => ({
        key: `v1:${value}`, value, model_missing: null,
        label: value === 'Não registado' ? tools.t('history.unrecordedModel') : value
      }))
  return jsxs('section', { className: 'pl-history', 'aria-label': tools.t('history.aria.section'), children: [
    jsxs('div', { className: 'pl-history-top', children: [jsxs('div', { children: [h('h2', { children: tools.t('history.title') }), h('p', { className: 'pl-description', children: tools.t('history.subtitle') })] }), h(Button, { variant: 'ghost', size: 'sm', disabled: query.isFetching, onClick: () => query.refetch(), children: tools.t('history.refresh') })] }),
    jsxs('div', { className: 'pl-history-tools', children: [h('div', { className: 'pl-search', children: h(Input, { 'aria-label': tools.t('history.searchAria'), placeholder: tools.t('history.searchPlaceholder'), value: search, onChange: e => setSearch(e.target.value) }) }),
      h('div', { className: 'pl-select-wrap', children: h(Select, { value: modelFilter?.key || ALL_MODELS, onValueChange: value => { setModelFilter(value === ALL_MODELS ? null : (modelOptions.find(option => option.key === value) || null)); setOffset(0) }, children: [h(SelectTrigger, { className: 'pl-select-trigger', 'aria-label': tools.t('history.modelFilterAria'), children: h(SelectValue, {}) }), h(SelectContent, { children: [h(SelectItem, { className: 'pl-select-item', value: ALL_MODELS, children: tools.t('history.allModels') }), ...modelOptions.map(option => h(SelectItem, { className: 'pl-select-item', value: option.key, children: option.label }, option.key))] })] }) }),
      h('div', { className: 'pl-select-wrap', children: h(Select, { value: sort, onValueChange: value => { setSort(value); setOffset(0) }, children: [h(SelectTrigger, { className: 'pl-select-trigger', 'aria-label': tools.t('history.sortAria'), children: h(SelectValue, {}) }), h(SelectContent, { children: [h(SelectItem, { className: 'pl-select-item', value: 'tokens', children: tools.t('history.sortTokens') }), h(SelectItem, { className: 'pl-select-item', value: 'recent', children: tools.t('history.sortRecent') })] })] }) })] }),
    query.isPending && h('p', { className: 'pl-loading', role: 'status', children: tools.t('history.loading') }),
    problem && h('div', { className: 'pl-alert', role: 'alert', children: historyErrorText }),
    d && !problem && jsxs('div', { children: [
      h('dl', { className: 'pl-stat-strip', children: [{ label: tools.t('history.tokensRecorded'), value: d.totals.total_tokens }, { label: tools.t('history.sessions'), value: d.total_sessions }, { label: tools.t('history.models'), value: byModel.length }, { label: tools.t('history.sessionCredits'), value: tools.t('history.notRecorded') }].map(f => h(Fact, { fact: f, tools }, f.label)) }),
      h('p', { className: 'pl-note', children: `${tools.t('history.accumulatedPeriod')} ${tools.t('history.costNote')}` }),
      coverage.unattributed_main_tokens_in_profile > 0 && h('p', { className: 'pl-history-warning', children: tools.t('history.unattributed', ...numberArguments(coverage.unattributed_main_tokens_in_profile, tools)) }),
      coverage.legacy_sessions > 0 && h('p', { className: 'pl-note', children: tools.t('history.legacySessions', ...numberArguments(coverage.legacy_sessions, tools)) }),
      byModel.length > 0 && jsxs('details', { className: 'pl-model-details pl-model-summary', children: [h('summary', { children: tools.t('history.modelSummary', ...numberArguments(byModel.length, tools)) }), h(ModelTable, { rows: byModel, tools })] }),
      d.sessions.length > 0 ? h(SessionLedger,{sessions:d.sessions,tools}) : h('p', { className: 'pl-empty', children: needle || modelFilter ? tools.t('history.noFilteredSessions') : tools.t('history.noProviderUsage') }),
      jsxs('div', { className: 'pl-pagination', children: [h('span', { children: d.total_sessions
        ? tools.t('history.range', ...numberArguments(offset + 1, tools), ...numberArguments(Math.min(offset + d.sessions.length, d.total_sessions), tools), ...numberArguments(d.total_sessions, tools))
        : tools.t('history.zeroSessions', ...numberArguments(0, tools)) }), jsxs('div', { className: 'pl-pagination-actions', children: [h(Button, { variant: 'secondary', size: 'sm', disabled: offset === 0 || query.isFetching, onClick: () => setOffset(Math.max(0, offset - 25)), children: tools.t('history.previous') }), h(Button, { variant: 'secondary', size: 'sm', disabled: !d.has_more || query.isFetching, onClick: () => setOffset(offset + 25), children: tools.t('history.next') })] })] }),
      h('p', { className: 'pl-source', children: tools.t('history.scopeFooter', d.source) })
    ] })
  ] })
}

const FIVE_HOURS = 18_000
const SEVEN_DAYS = 604_800
const clampPercent = value => Math.max(0, Math.min(100, value))
const roundPercent = value => Math.round(clampPercent(value))
const statusPercent = (value, tools) => tools.percent.format(roundPercent(value) / 100)

export function selectProviderWindows(provider, activeModel = '') {
  const windows = Array.isArray(provider?.windows) ? provider.windows : []
  let relevant
  let weeklyMatches
  if (provider?.id === 'anthropic') {
    relevant = windows.filter(item =>
      (item.id === 'five_hour' && item.period_seconds === FIVE_HOURS) ||
      (item.id === 'seven_day' && item.period_seconds === SEVEN_DAYS) ||
      (item.id?.startsWith('weekly_scoped_') && item.period_seconds === SEVEN_DAYS))
    weeklyMatches = relevant.filter(item => item.id === 'seven_day' && item.period_seconds === SEVEN_DAYS)
  } else if (provider?.id === 'openai-codex') {
    relevant = windows.filter(item => item.group === 'Codex')
    weeklyMatches = relevant.filter(item => item.period_seconds === SEVEN_DAYS)
  } else if (provider?.id === 'antigravity-subscription-directsdk') {
    const model = typeof activeModel === 'string' ? activeModel.trim().toLowerCase() : ''
    const isThirdPartyModel = /(?:^|\/)(?:claude|gpt)/i.test(model)
    const isThirdPartyWindow = item =>
      item.id === '3p-5h' || item.id === '3p-weekly' ||
      (typeof item.group === 'string' && /claude|gpt/i.test(item.group))
    const isGeminiPrimaryWindow = item =>
      item.id === 'gemini-5h' || item.id === 'gemini-weekly' ||
      (typeof item.group === 'string' && /^gemini models?$/i.test(item.group.trim()))
    const isArgonModel = model.includes('argon')
    const isArgonWindow = item =>
      (typeof item.id === 'string' && item.id.toLowerCase().includes('argon')) ||
      (typeof item.group === 'string' && item.group.toLowerCase().includes('argon'))
    const timed = windows.filter(item =>
      item.period_seconds === FIVE_HOURS || item.period_seconds === SEVEN_DAYS
    )
    const argonWeekly = isArgonModel
      ? timed.filter(item => isArgonWindow(item) && item.period_seconds === SEVEN_DAYS)
      : []
    const thirdParty = timed.filter(isThirdPartyWindow)
    const geminiPrimary = timed.filter(isGeminiPrimaryWindow)
    if (isThirdPartyModel && thirdParty.length) {
      relevant = thirdParty
      weeklyMatches = thirdParty.filter(item => item.period_seconds === SEVEN_DAYS)
    } else if (argonWeekly.length === 1) {
      const argonGroup = timed.filter(isArgonWindow)
      relevant = [...argonGroup, ...geminiPrimary.filter(item => !argonGroup.includes(item))]
      weeklyMatches = argonWeekly
    } else {
      const extraGemini = timed.filter(item => !isThirdPartyWindow(item) && !isGeminiPrimaryWindow(item))
      relevant = [...geminiPrimary, ...extraGemini]
      weeklyMatches = geminiPrimary.filter(item => item.period_seconds === SEVEN_DAYS)
    }
  } else if (provider?.id === 'minimax') {
    // M4 and DeepSeek V4.1 Flash consume only weekly quota. The menu still
    // shows all plan windows, independent of the focused chat model.
    const weeklyOnly = /(?:^|\/)(?:minimax-m4|deepseek-v4\.1-flash)$/i.test(activeModel || '')
    weeklyMatches = windows.filter(item => item.period_seconds === SEVEN_DAYS)
    relevant = weeklyOnly ? weeklyMatches : windows
  } else if (provider?.id === 'zai') {
    relevant = windows.filter(item => item.unit_code === 'token')
    weeklyMatches = relevant.filter(item => item.period_seconds === SEVEN_DAYS)
  } else if (provider?.id === 'deepseekv4pro' || billingIds.includes(provider?.id)) {
    relevant = windows
    weeklyMatches = relevant.filter(item => item.period_seconds === SEVEN_DAYS)
  } else {
    relevant = []
    weeklyMatches = []
  }
  relevant = [...relevant].sort((a, b) => (a.period_seconds || Infinity) - (b.period_seconds || Infinity))
  return { weekly: weeklyMatches.length === 1 ? weeklyMatches[0] : null, relevant }
}

export function quotaPaceState(window, providerStatus = 'ok', now = Date.now()) {
  const used = numeric(window?.used_percent)
  const periodSeconds = numeric(window?.period_seconds)
  const resetAt = Date.parse(window?.reset_at || '')
  const base = { used, allowance: null, projection: null, level: 'normal', resetAt: Number.isFinite(resetAt) ? resetAt : null }
  if (used === null || periodSeconds === null || periodSeconds <= 0 || !Number.isFinite(resetAt) ||
      resetAt <= now || window?.rolling === true || providerStatus !== 'ok') return base
  const elapsed = 1 - ((resetAt - now) / (periodSeconds * 1000))
  if (elapsed <= 0.020000001 || elapsed > 1) return base
  const allowance = Math.round(clampPercent(elapsed * 100))
  const projection = Math.round(used / elapsed)
  const level = projection >= 150 ? 'critical' : projection >= 125 ? 'warning' : projection > 100 ? 'caution' : 'normal'
  return { ...base, allowance, projection, level }
}

export function paceSegments(usedValue, allowanceValue) {
  const used = clampPercent(numeric(usedValue) ?? 0)
  const allowance = clampPercent(numeric(allowanceValue) ?? 0)
  return {
    used: Math.min(used, allowance),
    paceRoom: Math.max(0, allowance - used),
    overPace: Math.max(0, used - allowance),
    remaining: Math.max(0, 100 - Math.max(used, allowance))
  }
}

const compactQuotaBar = value => {
  const cells = Math.round(clampPercent(value) / 10)
  return `[${'█'.repeat(cells)}${'░'.repeat(10 - cells)}]`
}
const compactDuration = (seconds, tools) => {
  const total = Math.max(0, Math.floor(seconds))
  const part = (value, unit) => tools.t('duration.short', tools.number.format(value), unit, value)
  if (total >= 86400) return `${part(Math.floor(total / 86400), 'day')} ${part(Math.floor((total % 86400) / 3600), 'hour')}`
  if (total >= 3600) return `${part(Math.floor(total / 3600), 'hour')} ${part(Math.floor((total % 3600) / 60), 'minute')}`
  if (total >= 60) return part(Math.floor(total / 60), 'minute')
  return part(total, 'second')
}

export function effectiveProviderAge(provider, now = Date.now(), dataUpdatedAt) {
  const reportedAge = numeric(provider?.age_seconds)
  const sinceReceipt = Number.isFinite(dataUpdatedAt) && dataUpdatedAt > 0
    ? Math.max(0, (now - dataUpdatedAt) / 1000) : 0
  const reported = reportedAge === null ? null : reportedAge + sinceReceipt
  const fetchedAt = Date.parse(provider?.fetched_at || '')
  const elapsed = Number.isFinite(fetchedAt) ? Math.max(0, (now - fetchedAt) / 1000) : null
  if (reported === null) return elapsed
  if (elapsed === null) return reported
  return Math.max(reported, elapsed)
}

const MAX_QUOTA_AGE_SECONDS = 900

function providerForDisplay(provider, interrupted, now, dataUpdatedAt) {
  if (!['ok', 'stale'].includes(provider.status)) return provider
  const age = effectiveProviderAge(provider, now, dataUpdatedAt)
  if (age > MAX_QUOTA_AGE_SECONDS || (age === null && interrupted)) return {
    ...provider, status: 'unavailable', windows: [], facts: [], plan: null, plan_display: null,
    age_seconds: age, problem: { code: 'provider.fetchFailed', params: {}, retryable: true }
  }
  return { ...provider, status: interrupted ? 'stale' : provider.status, age_seconds: age }
}

function useQuotaProviders(query, enabled = true) {
  const [revision, setRevision] = useState(0)
  // A paused observer need not emit again. Expire its display at the age
  // ceiling even while offline; this timeout never fetches or mutates cache.
  useEffect(() => {
    if (!enabled) return
    const now = Date.now()
    const delays = (query.data?.providers || []).flatMap(p => p.accounts?.length ? p.accounts : [p]).flatMap(provider => {
      if (!['ok', 'stale'].includes(provider.status)) return []
      const age = effectiveProviderAge(provider, now, query.dataUpdatedAt)
      return age !== null && age <= MAX_QUOTA_AGE_SECONDS
        ? [Math.max(1, Math.ceil((MAX_QUOTA_AGE_SECONDS - age) * 1000) + 1)] : []
    })
    if (!delays.length) return
    const timer = setTimeout(() => setRevision(value => value + 1), Math.min(...delays))
    return () => clearTimeout(timer)
  }, [query.data, query.dataUpdatedAt, enabled, revision])
  const now = Date.now()
  const interrupted = Boolean(query.error) || query.fetchStatus === 'paused'
  const display = row => providerForDisplay(row, interrupted, now, query.dataUpdatedAt)
  return (query.data?.providers || []).map(provider => provider.accounts?.length
    ? { ...display(provider), accounts: provider.accounts.map(display) } : display(provider))
}

const statusWindowLabel = (window, tools, showGroup = false) => {
  if (window.id?.startsWith('weekly_scoped_')) {
    return displayText(window.display?.label, window.label, tools, 'window')
  }
  const base = window.period_seconds === FIVE_HOURS
    ? tools.t('statusBar.fiveHour')
    : window.period_seconds === SEVEN_DAYS
      ? tools.t('statusBar.weekly')
      : displayText(window.display?.label, window.label, tools, 'window')
  if (!showGroup) return base
  const group = displayText(window.display?.group, window.group, tools, 'group')
  return group && group !== '—' ? `${group} · ${base}` : base
}




function accountRows(provider, options, tools) {
  const accounts = provider.accounts || []
  if (!accounts.length) return [provider]
  const rows = [...accounts].sort((a,b) => a.account_key.localeCompare(b.account_key))
  return rows.map((row, i) => {
    const alias = options.aliases[row.account_key]?.trim()
    const duplicate = alias && rows.some(other => other !== row && options.aliases[other.account_key]?.trim() === alias)
    const tag = row.account_key.slice(0, 5)
    const label = alias ? (duplicate ? `${alias} · ${tag}` : alias) : tools.t('gauges.account', tools.number.format(i+1), tag)
    return { ...row, alias: label, active: provider.active_account_key === row.account_key }
  })
}

function visibleAccounts(provider, settings, tools) {
  if (!provider.accounts?.length) return [provider]
  const options = accountOptions(settings.accounts[provider.id])
  const rows = accountRows(provider, options, tools).filter(row => !options.hidden.includes(row.account_key))
  if (!rows.length) return [{ ...provider, accounts: undefined, status: 'unavailable', windows: [], facts: [], plan: null, limit_reached: false }]
  const active = rows.find(row => row.active)
  const selected = active || rows.find(row => row.account_key === options.fallback) || rows[0]
  if (provider.accounts.length === 1 && !options.aliases[selected.account_key]) return [{...selected, alias: null}]
  const marked = rows.map(row => ({...row, fallback: !active && row === selected && provider.accounts.length > 1}))
  if (options.mode === 'separate') return marked
  return [{...marked[rows.indexOf(selected)], members: marked}]
}

function gaugeModel(provider, model, settings, tools, now) {
  if (!['ok','stale'].includes(provider.status)) return null
  const { weekly, relevant } = selectProviderWindows(provider, model)
  const blocked = provider.limit_reached === true && provider.status === 'ok'
  const credit = provider.id === 'openai-codex' && provider.facts?.find(f => f.unit_code === 'codex_credit' || f.display?.label?.code === 'fact.additionalCredits')
  const balance = credit ? creditText(credit, tools) : null
  const windows = relevant.filter(w => !w.id?.startsWith('weekly_scoped_') && numeric(w.used_percent) !== null)
  const primary = provider.id === 'minimax'
    ? (weekly?.exhausted ? weekly : windows.find(w => w.exhausted))
    : windows.find(w => numeric(w.used_percent) === 100)
  const window = primary || weekly || (windows.length === 1 || billingIds.includes(provider.id) ? windows[0] : null)
  const state = quotaPaceState(window, provider.status, now)
  const used = state.used === null ? null : roundPercent(state.used)
  const other = provider.facts?.find(f => f.headline && numeric(f.value) !== null)
  const showCredits = balance !== null && (blocked || used === null)
  const showBalance = showCredits || (!blocked && used === null && other?.unit === 'USD' &&
    (provider.id === 'openrouter' || provider.id === 'venice'))
  let headline = null
  if (showCredits) headline = creditChip(credit, balance, tools)
  else if (blocked) headline = tools.t('gauges.exhausted')
  else if (used === null && other) {
    const formatted = amount(other.value, other.unit, tools, other.unit_code, other.currency_code, other.decimal_places)
    headline = other.scope === 'key' ? tools.t('gauges.keyLimit', formatted) : formatted
  } else if (used === null) return null
  const remaining = settings[settings.style] === 'remaining'
  const percent = remaining ? 100 - used : used
  const pace = state.allowance === null ? null : remaining ? 100 - state.allowance : state.allowance
  const providerLabelKey = `statusBar.provider.${provider.id}`
  const providerLabelResolved = tools.t(providerLabelKey)
  const isAntigravityThirdParty = provider.id === 'antigravity-subscription-directsdk' &&
    (window?.id === '3p-weekly' || (typeof window?.group === 'string' && /claude|gpt/i.test(window.group)))
  const providerLabel = isAntigravityThirdParty
    ? tools.t('statusBar.antigravityThirdParty')
    : (providerLabelResolved === providerLabelKey ? (provider.name || provider.id) : providerLabelResolved)
  const multipleGroups = new Set(relevant.map(item => item.group).filter(Boolean)).size > 1
  const account = provider.alias ? `${providerLabel} ${provider.alias}` : providerLabel
  const label = provider.members ? providerLabel : account
  const marker = provider.fallback ? tools.t('gauges.default') : provider.active ? tools.t('gauges.activeAccount') : ''
  const title = [tools.t('statusBar.usageTitle', account), marker].filter(Boolean).join(' · ')
  const windowLabel = window && statusWindowLabel(window, tools, multipleGroups)
  const value = headline ?? statusPercent(percent, tools)
  const reading = showCredits ? tools.t('gauges.credits', balance) : headline || (remaining
    ? [windowLabel, tools.t('gauges.remaining', value), pace !== null && tools.t('gauges.timeLeft', statusPercent(pace,tools))].filter(Boolean).join(' · ')
    : pace === null ? tools.t('statusBar.usedAria', windowLabel, value)
      : tools.t('statusBar.paceAria', windowLabel, value, statusPercent(pace, tools)))
  const tip = [title, (blocked || (window?.exhausted && provider.status === 'ok')) && tools.t('gauges.exhausted'), reading,
    provider.status === 'stale' && tools.t('statusBar.freshness.stale')].filter(Boolean).join(' · ')
  const windowTag = window?.period_seconds === FIVE_HOURS
    ? tools.t('duration.short', tools.number.format(5), 'hour', 5) : null
  return { provider, title, label, value, marker, state, percent, pace, headline, showBalance, relevant, used, tip, windowTag }
}

function GaugeFace({ item, settings, tools }) {
  const { provider, label, value, state, percent, pace, headline, used } = item
  const ring = settings.style === 'rings'
  const color = used >= 85 ? 'var(--ui-red)' : used >= 60 ? 'var(--ui-yellow)' : 'var(--ui-green)'
  return [
    ring && !headline && jsxs('svg', { width: 13, height: 13, viewBox: '0 0 14 14', 'aria-hidden': true, children: [
      h('circle', { cx: 7, cy: 7, r: 6, fill: 'none', stroke: 'var(--ui-stroke-secondary)', strokeWidth: 2 }),
      h('circle', { cx: 7, cy: 7, r: 6, fill: 'none', stroke: color, strokeWidth: 2, pathLength: 100,
        strokeDasharray: `${percent} 100`, transform: 'rotate(-90 7 7)' })
    ] }),
    h('span', { className: 'pl-status-chip-label', children: label }),
    !headline && item.windowTag && h('small', { children: item.windowTag }),
    provider.members && h('small', { className: 'pl-count', children: tools.number.format(provider.members.length) }),
    provider.fallback && h('small', { children: item.marker }),
    item.showBalance ? h('span', { className:'pl-credit-count', children:value }) : headline || jsxs('span', { className: 'tabular-nums pl-status-chip-value', 'data-level': state.level,
      style: ring ? { color } : undefined, children: [
        !ring && h('span', { className: 'pl-status-chip-bar', children: compactQuotaBar(percent) }),
        !ring && ' ', h('span', { className: 'pl-status-chip-percent', children: value })
      ] }),
    !headline && !ring && pace !== null && h('span', { className: 'pl-status-chip-pace', children: `[${statusPercent(pace, tools)}]` }),
    provider.status === 'stale' && h('span', { children: '∗' })
  ]
}

function ProviderGauge({ item, common, hidden, preview = false }) {
  const { provider, tip } = item
  return h(Popover, { children: [
    h(PopoverTrigger, { asChild: true, children: h('button', {
      type: 'button', 'aria-label': tip, title: tip, 'data-provider-chip': preview ? undefined : provider.id, 'data-preview-chip': preview ? provider.id : undefined,
      'data-account': provider.account_key, 'data-overflowed': hidden || undefined,
      className: 'pl-status-chip inline-flex h-full items-center gap-1 rounded-none px-1.5 text-[0.6875rem] text-(--ui-text-tertiary) transition-colors hover:bg-(--chrome-action-hover) hover:text-foreground',
      children: GaugeFace({ item, ...common })
    }) }),
    h(PopoverContent, { side: 'top', align: 'end', 'aria-label': item.title, className: 'pl-status-popover',
      children: h(GaugeMenu,{...common,provider}) })
  ] })
}

// Keep reset links subject to the same host allowlist and handle legacy grants.
function MenuFacts({ provider, tools, ctx }) {
  const available = ['ok','stale'].includes(provider.status)
  if (!available) return null
  const facts = provider.facts || []
  const resetFact = facts.find(f => (f.display?.label || legacyDescriptor(f.label, 'factLabel'))?.code === 'fact.availableResets')
  const resets = Number.isSafeInteger(resetFact?.value) && resetFact.value >= 0 ? resetFact.value : null
  const resetUrl = resetFact ? resetLinkUrl(resetFact) : null
  return jsxs('div', {className:'pl-menu-facts',children:[
    ...facts.filter(f => f !== resetFact && !resetLinkUrl(f)).map((fact,i) => h('dl',{className:'pl-status-facts',
      children:h(Fact,{fact,tools})},i)),
      ['anthropic', 'openai-codex'].includes(provider.id) && (resetUrl
        ? h('div', { className: 'pl-status-resets', children: h(ResetLink, { url: resetUrl, ctx, tools }) })
        : h('dl', { className: 'pl-status-resets', children: h(Fact, {
          tools, fact: { value: resets, display: {
            label: { kind: 'message', code: 'fact.availableResets' },
            ...(resets === null ? { value: { kind: 'message', code: 'value.notIndicated' } } : {})
          } }
        }) })),
  ]})
}

function PreviewGauge({item,context}) {
  return h(ProviderGauge,{preview:true,item,common:{...context,now:Date.now()}})
}


function useTrackedChatProvider(ctx, queryClient, profile, connection) {
  const selection = useValue(activeChatProviderAtom)
  useEffect(() => watchActiveChatProvider({
    hostApi: host,
    ctx,
    queryClient,
    profile,
    connection,
    onChange: next => activeChatProviderAtom.set(next)
  }), [ctx, queryClient, profile, connection])
  return selection
}

function gaugeItems(displayProviders, settings, activeProviderId, model, tools, now) {
  const pinned = settings.mode === 'selected'
  const ids = pinned ? settings.selected : activeProviderId ? [activeProviderId] : []
  const providers = ids.flatMap(id => {
    const row = displayProviders.find(p => p.id === id)
    return row ? visibleAccounts(row, settings, tools) : []
  })
  // Filter after picking the account: never substitute a healthier sibling.
  return providers.map(p => gaugeModel(p, model, settings, tools, now)).filter(Boolean)
}

export function StatusGaugeRoot({ ctx }) {
  const tools = useLocaleTools()
  const profile = useValue(host.state.profile) || 'default'
  const hasConnectionState = Boolean(host.state.connectionId)
  const connectionValue = useValue(host.state.connectionId || host.state.profile)
  const connection = hasConnectionState ? connectionValue : null
  const client = useQueryClient()
  const preferences = useValue(statusBarPreferenceAtom)
  const statusBarEnabled = statusBarEnabledForScope(preferences, connection, profile)
  const chatSelection = useTrackedChatProvider(ctx, client, profile, connection)
  const directProviderId = normalizeSessionProvider(chatSelection?.provider, [], chatSelection?.baseUrl)
  const settings = gaugeSettings(preferences, connection, profile)
  const pinned = settings.mode === 'selected'
  const shouldQuery = statusBarEnabled && (pinned ? settings.selected.length > 0 :
    (Boolean(directProviderId) && FOOTER_QUOTA_PROVIDER_IDS.includes(directProviderId)) ||
    isCustomProviderCandidate(chatSelection)
  )
  const query = useQuery(quotaQueryOptions(ctx, connection, profile, shouldQuery))
  const displayProviders = useQuotaProviders(query, shouldQuery)
  const activeProviderId = normalizeSessionProvider(chatSelection?.provider, displayProviders, chatSelection?.baseUrl)
  const now = Date.now()
  const model = !pinned && (chatSelection?.model || host.state.model?.get?.()) || ''
  const items = gaugeItems(displayProviders, settings, activeProviderId, model, tools, now)
  const common = { ctx, query, profile, connection, tools, now, model, settings }
  const [rootNode, setRootNode] = useState(null)
  const [fit, setFit] = useState({ count: Infinity, tight: false, left: 0 })
  const multi = pinned || items.length > 1
  const signature = JSON.stringify(items.map(i => [i.tip, i.label, i.value, i.provider.members?.length]))
  useEffect(() => {
    if (!rootNode || typeof ResizeObserver !== 'function') return
    const row = rootNode.querySelector('.pl-status-chips')
    const measure = () => {
      const space = rootNode.getBoundingClientRect().width
      const buttons = Array.from(row.querySelectorAll('[data-provider-chip]'))
      row.removeAttribute('data-tight')
      const tight = multi && row.getBoundingClientRect().width > space + 0.5
      if (tight) row.setAttribute('data-tight', '')
      let count = buttons.length, left = 0
      if (row.getBoundingClientRect().width > space + 0.5) {
        const origin = row.getBoundingClientRect().left
        count = 0
        for (const button of buttons) {
          const right = button.getBoundingClientRect().right - origin
          if (!multi || right + 46 > space) break
          left = right + 2
          count++
        }
      }
      setFit(prev => prev.count === count && prev.tight === tight && prev.left === left ? prev : { count, tight, left })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(rootNode)
    observer.observe(row)
    measure()
    return () => observer.disconnect()
  }, [rootNode, signature, multi, settings.style])

  if (!shouldQuery || !items.length || query.data?.problem || query.data?.error ||
      (query.error && (!pinned || isHardQuotaError(query.error) || isBackendUnavailableError(query.error)))) return null
  const hidden = items.slice(fit.count)
  const overflow = multi && hidden.length > 0
  return h('div', { className: 'pl-status-gauges', 'data-gauge-count': items.length,
    'data-multi': multi || undefined, 'data-crowded': !multi && hidden.length ? '' : undefined, ref: setRootNode, children: [
    h('style', { children: STATUS_CSS + menuCSS }),
    !multi && h('button', { type: 'button', className: 'pl-status-compact',
      'aria-label': tools.t('command.open'), onClick: () => host.navigate(PATH), children: tools.t('nav.usage') }),
    h('div', { className: 'pl-status-chips', 'data-tight': fit.tight ? '' : undefined,
      children: items.map((item,index) => h(ProviderGauge, { item, common, hidden: overflow && index >= fit.count },
        `${item.provider.id}:${item.provider.account_key || ''}`)) }),
    overflow && h(Popover, { children: [
      h(PopoverTrigger, { asChild: true, children: h('button', { type: 'button', className: 'pl-more',
        style: { left: fit.left }, 'aria-label': tools.t('gauges.more', tools.number.format(hidden.length)),
        children: `+${tools.number.format(hidden.length)}` }) }),
      h(PopoverContent, { side: 'top', align: 'end', className: 'pl-status-popover', children: hidden.map(item =>
        jsxs('details', { children: [h('summary', { title:item.tip, 'aria-label':item.tip, children:[`${item.label} · `,
            item.showBalance ? h('span',{className:'pl-credit-count',children:item.value}) : item.value,
            item.marker && ` ${item.marker}`] }),
          h(GaugeMenu,{...common,provider:item.provider})] }, `${item.provider.id}:${item.provider.account_key || ''}`)) })
    ] })
  ] })
}

function StatusGaugeSettings({ connection, profile, tools, providers, preview }) {
  const preferences = useValue(statusBarPreferenceAtom)
  const enabled = statusBarEnabledForScope(preferences, connection, profile)
  const settings = gaugeSettings(preferences, connection, profile)
  const update = changes => setGaugeSettings(connection, profile, changes)
  const t = key => tools.t(`gauges.${key}`)
  const ids = [...new Set([...providers.map(p => p.id), ...settings.selected])]
  const choice = (name, label, choices, selected, change) => jsxs('div', { className: 'pl-setting-line', children: [
    h('span', { children: label }),
    h('div', { className: 'pl-options', role: 'group', 'aria-label': label, children: choices.map(value =>
      h('button', { type: 'button', 'aria-pressed': value === selected, 'data-gauge-control': `${name}.${value}`,
        onClick: () => change(value), children: t(value === 'remaining' ? 'remainingLabel' : value) }, value)) })
  ] })
  function accounts(provider) {
    if (!provider?.accounts?.length) return null
    const id = provider.id
    const options = accountOptions(settings.accounts[id])
    const save = delta => update({ accounts: { ...settings.accounts, [id]: { ...options, ...delta } } })
    const rows = accountRows(provider, options, tools)
    const visible = rows.filter(row => !options.hidden.includes(row.account_key))
    const fallback = visible.find(row => row.account_key === options.fallback) || visible[0]
    if (rows.length === 1 && !settings.accounts[id]) return null
    return jsxs('details', { className: 'pl-accounts', open:true, children: [
      h('summary', { children: tools.t('gauges.manage', provider.name, tools.number.format(rows.length)) }),
      choice(id, t('display'), ['grouped','separate'], options.mode, mode => save({mode})),
      ...rows.map(row => {
        const key = row.account_key
        const shown = !options.hidden.includes(key)
        const tag = key.slice(0,5)
        return jsxs('div', { className: 'pl-acct', children: [
          h(Switch, { checked: shown, disabled: shown && visible.length === 1, 'data-gauge-control': `visible.${key}`,
            'aria-label': `${t('show')} ${row.alias}`, onCheckedChange: check => {
              const hidden = check ? options.hidden.filter(value => value !== key) : [...options.hidden,key]
              const next = rows.find(a => !hidden.includes(a.account_key))
              if (next) save({hidden, fallback: hidden.includes(options.fallback) ? next.account_key : options.fallback})
            } }),
          h('span', { children: tag }),
          h(Input, { value: options.aliases[key] || '', maxLength: 12, placeholder: t('alias'),
            'aria-label': `${t('alias')} ${tag}`, 'data-gauge-control': `alias.${key}`,
            onChange: event => save({aliases:{...options.aliases,[key]:safeAlias(event.target.value)}}) }),
          h('button', { type:'button', disabled: !shown, 'aria-label': `${t('default')} ${row.alias}`,
            'data-gauge-control': `fallback.${key}`, 'aria-pressed': key === fallback?.account_key,
            onClick: () => save({fallback:key}), children:t('default') })
        ] },key)
      }),
      h('p',{className:'pl-gauge-note',children:t('fallbackHint')})
    ] }, id)
  }
  const label = t('enable')
  return jsxs('section', { className: 'pl-gauge-settings', 'aria-labelledby': 'pl-statusbar-title', children: [
    jsxs('div',{className:'pl-setting-line',children:[
      h('h2', { id:'pl-statusbar-title',children:tools.t('usage.preview') }),
      h(Switch,{checked:enabled,'aria-label':label,onCheckedChange:checked=>setStatusBarPreference(connection,profile,checked)})
    ]}),
    preview,
    enabled && h('small',{className:'pl-gauge-note',children:tools.t('menu.preview')}),
    choice('mode', t('show'), ['active','selected'], settings.mode, mode => update({mode})),
    choice('style', t('style'), ['bars','rings'], settings.style, style => update({style})),
    choice('popup', t('popup'), ['rails','orbit','ledger'], settings.popup, popup => update({popup})),
    choice(settings.style, tools.t(settings.style==='rings'?'usage.ringMetric':'usage.barMetric'), ['used','remaining'], settings[settings.style], value => update({[settings.style]:value})),
    settings.mode === 'selected' && jsxs('div', {className:'pl-pair pl-pickhead', children:[
      h('h2',{children:tools.t('usage.providers')}),
      h('button',{type:'button',className:'pl-text-action',onClick:()=>update({selected:settings.selected.length?[]:ids}),
        children:tools.t(settings.selected.length?'usage.clear':'usage.selectAll')})
    ]}),
    settings.mode === 'selected' && h('div', {className:'pl-picks', children: ids.map(id=>{
      const label = providers.find(p=>p.id===id)?.name || id
      return jsxs('label',{children:[h(ProviderMark,{id}),h('span',{children:label}),h(Switch, { checked:settings.selected.includes(id), 'aria-label':label,
        'data-gauge-control': `provider.${id}`, onCheckedChange: checked => update({selected:checked ? [...settings.selected,id] : settings.selected.filter(p=>p!==id)}) })]},id)
    })}),
    ...providers.map(accounts),
    h('p', { className: 'pl-gauge-note', children: t('note') })
  ] })
}

// BEGIN generated Usage UI — edit src/usage.tsx and src/usage.css; npm run build
const usageCSS = `
/* Native Desktop tokens; do not leak styles into host or portalled SDK controls. */
.pl-page{--pl-edge:var(--ui-stroke-tertiary);--pl-muted:var(--ui-text-secondary);--pl-surface:var(--ui-bg-quaternary);font-variant-numeric:tabular-nums}
.pl-page .pl-content{padding:clamp(16px,4.4cqw,46px);overflow-wrap:anywhere;box-sizing:border-box}
.pl-page :where(.pl-summary,.pl-mast button,.pl-rail button,.pl-accounts-tabs button,.pl-text-action,.pl-options button,.pl-acct button){appearance:none;font:inherit;color:inherit;text-align:start;cursor:pointer;border:0;background:none;padding:0;min-width:0}
.pl-page button:focus-visible,.pl-page summary:focus-visible{outline:2px solid var(--ui-text-primary);outline-offset:1px}
.pl-page button:disabled{opacity:.65;cursor:default}
.pl-page :is(.pl-mast,.pl-pair,.pl-actions,.pl-options,.pl-action,.pl-refresh,.pl-accounts-tabs,.pl-rail button,.pl-hint,.pl-preview,.pl-who){display:flex;align-items:center;gap:9px}
.pl-mast,.pl-pair{justify-content:space-between;flex-wrap:wrap}
.pl-mast{margin-bottom:10px}.pl-mast h1{margin:0;font-size:clamp(23px,3.5cqw,28px);letter-spacing:-.03em;font-weight:620;line-height:1.25;outline:0}
.pl-actions{margin-inline-start:auto}
.pl-page .pl-action,.pl-page .pl-refresh,.pl-page .pl-rail button,.pl-page .pl-accounts-tabs button{padding:7px 11px;min-height:32px;gap:7px;border-radius:7px;font-size:13px}
.pl-page .pl-action{background:var(--pl-surface);border:1px solid var(--ui-stroke-secondary);font-weight:550}
.pl-page .pl-refresh{color:var(--pl-muted)}
.pl-page :is(.pl-action,.pl-refresh,.pl-accounts-tabs button,.pl-rail button,.pl-summary,.pl-picks label):hover{background:var(--chrome-action-hover,var(--pl-surface))}
.pl-page .pl-meta{gap:5px 14px;padding-bottom:24px}
.pl-cluster h2,.pl-page .pl-gauge-settings h2{font-size:16px;letter-spacing:-.015em;font-weight:590;margin:0}
.pl-page .pl-options{padding:3px;gap:2px;background:var(--pl-surface);border-radius:9px;max-width:100%;flex-wrap:wrap}
.pl-page .pl-options button{color:var(--pl-muted);font-size:12px;padding:6px 11px;border-radius:6px;line-height:1.3;font-weight:520}
.pl-page .pl-options button:hover{color:var(--ui-text-primary)}
/* --ui-bg-primary is a translucent overlay. Invert the opaque theme pair instead. */
.pl-page :is(.pl-options,.pl-acct) button[aria-pressed=true]{background:var(--theme-foreground,#e4e4e6);color:var(--theme-background-seed,#141414)}
.pl-page .pl-brand{flex:none;color:var(--ui-text-primary)}
.pl-page [data-brand="openai-codex"]{color:var(--ui-green)}.pl-page [data-brand="anthropic"]{color:var(--ui-orange,var(--ui-yellow))}
.pl-page [data-brand="antigravity-subscription-directsdk"],.pl-page [data-brand="zai"]{color:var(--ui-accent)}
.pl-page [data-brand="copilot"]{color:var(--ui-purple,var(--ui-accent))}.pl-page [data-brand="venice"]{color:var(--ui-blue,var(--ui-accent))}
.pl-page .pl-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.pl-cluster+.pl-cluster{margin-top:25px}.pl-cluster>.pl-pair{padding-bottom:9px}
.pl-cluster:not([data-kind=plans])>.pl-pair,.pl-columns{border-bottom:1px solid var(--pl-edge)}
.pl-summary,.pl-columns{display:grid;grid-template-columns:minmax(134px,1.1fr) repeat(2,minmax(0,1fr)) minmax(78px,.58fr) 16px;align-items:center;gap:10px clamp(16px,3.8cqw,50px)}
.pl-columns{color:var(--pl-muted);font-size:12px;padding:4px 0 9px}.pl-columns span:last-child{text-align:end}
.pl-columns span:is(:nth-child(2),:nth-child(3)):before{content:'';display:inline-block;width:7px;height:7px;margin-inline-end:7px;border-radius:50%;background:var(--ui-accent)}
.pl-columns span:nth-child(2):before{background:var(--ui-green)}
.pl-page .pl-summary{width:100%;min-height:clamp(66px,7.1cqw,76px);padding:12px 0;border-bottom:1px solid var(--pl-edge);font-size:14px;line-height:1.4}
.pl-who{grid-column:1;grid-row:1;min-width:0}.pl-who>span{min-width:0}.pl-who b{font-size:15px;letter-spacing:-.015em;font-weight:560}
.pl-summary small,.pl-no-reading,.pl-extra>span:first-child{display:block;color:var(--pl-muted);font-size:12px;line-height:1.4}
.pl-who small,.pl-sum-amount small{margin-top:3px}.pl-reading{display:grid;min-width:0;gap:7px;align-items:end}
.pl-reading>.pl-pair{align-items:baseline;gap:2px 6px}.pl-summary strong{font-size:16px;font-weight:575;letter-spacing:-.015em}
.pl-stripe{height:7px;background:var(--pl-surface);border-radius:2px;overflow:hidden;mask:repeating-linear-gradient(to right,black 0 calc(5% - 1.5px),transparent calc(5% - 1.5px) 5%)}
.pl-stripe i{display:block;height:100%;transition:width .3s ease-out}
.pl-sum-amount{grid-column:4;grid-row:1;text-align:end}.pl-arrow{grid-column:5;grid-row:1;text-align:end}
.pl-arrow,.pl-absent,.pl-sum-amount:empty{color:var(--pl-muted)}
.pl-extra,.pl-no-reading{grid-column:2/4}.pl-extra{display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:clamp(16px,3.8cqw,50px)}
.pl-page .pl-limit{color:var(--ui-text-primary);font-weight:600}.pl-page .pl-limit:before{content:'';display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--ui-red);margin-inline-end:6px}
.pl-page [data-kind]:not([data-kind=plans]) .pl-summary{min-height:48px;padding-block:10px;grid-template-columns:minmax(128px,1fr) minmax(0,2fr) 16px}
.pl-cluster:not([data-kind=plans]) .pl-who b{font-size:14px}.pl-cluster:not([data-kind=plans]) .pl-brand{width:19px}
.pl-cluster:not([data-kind=plans]) .pl-sum-amount{display:flex;align-items:baseline;gap:8px 20px;justify-content:flex-end;flex-wrap:wrap;grid-column:2}
.pl-cluster:not([data-kind=plans]) .pl-sum-amount strong{font-size:14px}.pl-cluster:not([data-kind=plans]) .pl-arrow{grid-column:3}
.pl-cluster .pl-sum-amount:empty{display:none}.pl-no-reading{grid-column:2;grid-row:1;text-align:end}
.pl-page .pl-hint{font-size:12px;color:var(--pl-muted);line-height:1.5;margin:16px 0}
.pl-page .pl-footer{margin-top:20px;max-width:100%;font-size:12px;color:var(--pl-muted)}

/* Focus: provider navigation and local history stay independent of login quota. */
.pl-workspace{display:grid;grid-template-columns:clamp(158px,18cqw,210px) minmax(0,1fr);gap:clamp(22px,3.2cqw,42px)}
.pl-page .pl-rail{display:flex;flex-direction:column;gap:3px;padding-inline-end:14px;border-inline-end:1px solid var(--pl-edge)}
.pl-page .pl-rail button{color:var(--pl-muted);gap:10px}.pl-rail svg,.pl-picks svg.pl-brand{width:17px;height:17px}
.pl-page :is(.pl-rail,.pl-accounts-tabs) [aria-pressed=true]{background:var(--pl-surface);font-weight:590;color:var(--ui-text-primary)}
.pl-page .pl-detail,.pl-page .pl-lanes{min-width:0}.pl-page .pl-section{margin-top:14px;padding:19px 0 22px}
.pl-page .pl-accounts-tabs{flex-wrap:wrap;gap:4px}.pl-page .pl-accounts-tabs button{min-width:28px}.pl-page .pl-section-head{margin-bottom:12px;flex-wrap:wrap}
.pl-instrument{display:flex;gap:clamp(22px,4cqw,52px);align-items:center}.pl-lanes{flex:1}
.pl-page .pl-windows{grid-template-columns:minmax(0,1fr);gap:18px}.pl-page .pl-window-top{margin-bottom:7px;flex-wrap:wrap;gap:4px 10px}
.pl-page .pl-measure,.pl-page .pl-renewal{margin-top:6px;font-size:12px;gap:2px 10px;flex-wrap:wrap}
.pl-page .pl-renewal time{display:inline;margin-inline-start:6px;font-size:12px;color:var(--pl-muted)}
.pl-page .pl-group-title{font-size:12px;margin-bottom:8px}.pl-page .pl-rest{font-size:19px}.pl-page .pl-group+.pl-group{margin-top:16px}
.pl-dial{position:relative;width:clamp(148px,19cqw,212px);flex:none}.pl-dial>svg:first-child{display:block;width:100%}
.pl-dial .pl-brand{position:absolute;inset:0;margin:auto;width:24%;height:24%}
.pl-page .pl-facts{border-top:1px solid var(--pl-edge);padding-top:16px;gap:12px 28px}
.pl-page .pl-fact dd{font-size:16px}.pl-page .pl-source,.pl-page .pl-note,.pl-page .pl-gauge-note{color:var(--pl-muted);font-size:12px}
.pl-page .pl-history{min-width:0}.pl-page .pl-history h2{font-size:17px}.pl-page .pl-history-controls{flex-wrap:wrap}

.pl-provider-select{display:none}
.pl-provider-select .pl-select-trigger{width:100%}
/* Status bar editor */
.pl-page .pl-gauge-settings{max-width:730px;margin-inline:auto;padding-top:14px}
.pl-page .pl-setting-line{margin:0;padding:12px 0;border-bottom:1px solid var(--pl-edge);font-size:14px}
.pl-page .pl-preview{font-size:12px;color:var(--pl-muted);flex-wrap:wrap;gap:6px 14px;padding:10px 12px;min-height:42px;background:var(--pl-surface);border:1px solid var(--ui-stroke-secondary);border-radius:8px}
.pl-preview .pl-status-chip{color:var(--ui-text-primary);display:inline-flex;align-items:center;gap:5px;cursor:default;white-space:normal;flex-wrap:wrap;min-width:0;height:auto;font-size:12px;padding:3px 0}
.pl-page .pl-pickhead{margin-top:23px}.pl-page .pl-text-action{color:var(--ui-text-primary);font-size:13px;padding:5px 9px;border:1px solid var(--ui-stroke-secondary);border-radius:6px}
.pl-page .pl-picks{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,187px),1fr));gap:8px;margin:10px 0 24px}
.pl-page .pl-picks label{border:1px solid var(--pl-edge);padding:10px;gap:9px;border-radius:8px;font-size:13px;cursor:pointer;flex-wrap:nowrap;min-width:0}
.pl-picks label:has([aria-checked=true]){background:var(--pl-surface)}.pl-picks label>span{flex:1;min-width:0}
.pl-page .pl-accounts{padding:16px 0}.pl-accounts summary{font-size:15px;font-weight:570}
.pl-page .pl-acct{margin:10px 0;font-size:13px}.pl-page .pl-acct input{max-width:270px}
@container (max-width:840px){
  .pl-workspace{display:block}.pl-page .pl-rail{border:0;padding:0 0 12px;flex-direction:row;flex-wrap:wrap;margin-bottom:15px;border-bottom:1px solid var(--pl-edge)}
  .pl-page .pl-rail button{font-size:12px;gap:7px;padding:6px 8px}.pl-instrument{gap:20px}
  .pl-summary,.pl-columns{column-gap:16px}.pl-extra{gap:16px}.pl-page .pl-stripe{mask:repeating-linear-gradient(to right,black 0 calc(10% - 1.5px),transparent calc(10% - 1.5px) 10%)}
}
@container (max-width:640px){
  .pl-mast .pl-refresh span:not(.codicon){display:none}.pl-mast .pl-refresh{min-width:32px;justify-content:center}.pl-page .pl-content{padding:16px}
  .pl-page .pl-meta{padding-bottom:18px}.pl-summary,.pl-columns{grid-template-columns:minmax(98px,1.1fr) repeat(2,minmax(0,1fr)) minmax(64px,.65fr) 12px;column-gap:10px}
  .pl-page .pl-who{gap:7px}.pl-who .pl-brand{width:18px}.pl-who b{font-size:14px}.pl-summary strong{font-size:15px}.pl-page .pl-action{padding:6px 9px}
  .pl-page .pl-picks{grid-template-columns:repeat(2,minmax(0,1fr))}.pl-page .pl-picks label{gap:6px;padding:8px;font-size:12px}
  .pl-page .pl-mast,.pl-page .pl-actions{gap:5px}.pl-page .pl-hint{align-items:flex-start}
}
@container (max-width:505px){
  .pl-page .pl-columns,.pl-cluster[data-kind=plans] .pl-summary{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 18px}
  .pl-cluster[data-kind=plans] .pl-arrow,.pl-columns span:first-child,.pl-columns span:last-child{display:none}
  .pl-page .pl-mast h1{font-size:21px}.pl-mast>.pl-action+h1{display:none}.pl-mast .pl-refresh{padding:5px}
  .pl-summary .pl-sum-amount{grid-column:2;grid-row:1}.pl-summary .pl-reading{gap:5px}.pl-summary .pl-extra{grid-column:1/-1}
  .pl-reading .pl-pair small{font-size:11.5px}.pl-summary .pl-stripe{height:6px}.pl-columns{padding-top:1px}
  .pl-page .pl-instrument{flex-direction:column;align-items:center}.pl-page .pl-lanes{width:100%}
  .pl-page .pl-rest,.pl-page .pl-fact dd{font-size:16px}.pl-page .pl-detail .pl-track{height:5px}
  .pl-page .pl-pair{gap:6px}.pl-page .pl-options button{padding:5px 8px}.pl-page .pl-acct{gap:6px}
  .pl-page .pl-picks label{flex-wrap:wrap}.pl-page .pl-acct input{width:100%}
}
@media(prefers-reduced-motion:reduce){.pl-page .pl-stripe i,.pl-page .pl-fill{transition:none}}
/* Relative lengths are page-local; the totals strip above covers all matches. */
.pl-ledger{margin-top:18px;max-width:100%}
.pl-ledger>.pl-pair,.pl-session-data,.pl-ledger small{color:var(--pl-muted);font-size:12px}
.pl-ledger>.pl-pair{padding-bottom:8px}.pl-ledger details{border-top:1px solid var(--pl-edge);min-width:0}
.pl-ledger summary{display:flex;align-items:center;gap:10px;padding:12px 0;font-size:14px;cursor:pointer;list-style:none}
.pl-ledger summary:hover{background:var(--chrome-action-hover,var(--pl-surface))}
.pl-ledger summary::-webkit-details-marker{display:none}.pl-ledger details[open] summary>.codicon{transform:rotate(90deg)}
.pl-ledger summary small{display:block;margin-top:4px}.pl-ledger summary b{font-weight:530;min-width:80px;text-align:end}
.pl-ledger .pl-relative{margin-inline-start:auto;flex:0 1 20%;height:5px;border-radius:3px;background:var(--pl-surface);overflow:hidden}
.pl-relative i{height:100%;background:var(--ui-accent);display:block}
.pl-session-data{display:flex;flex-wrap:wrap;gap:6px 20px;margin-bottom:10px}
.pl-ledger .pl-note{margin-bottom:20px}.pl-page .pl-history-tools{flex-wrap:wrap}
.pl-history .pl-search,.pl-search input{min-width:0;width:100%}.pl-page .pl-detail .pl-group-title{margin-top:6px}
.pl-page .pl-preview{position:sticky;top:0;z-index:1;background:var(--ui-bg-primary,var(--theme-background-seed));margin:6px 0}
.pl-preview .pl-status-chip-percent,.pl-preview .pl-status-chip-value{color:var(--ui-text-primary)}
@container (max-width:620px){
 .pl-ledger .pl-relative{display:none}.pl-ledger summary b{margin-inline-start:auto;min-width:0;white-space:nowrap}
 .pl-page .pl-history-top{flex-wrap:wrap}.pl-page .pl-history-top .pl-description{display:none}
 .pl-page .pl-rail{display:none}.pl-page .pl-provider-select{display:block;max-width:100%;margin-bottom:15px}
  .pl-page .pl-detail .pl-section-head{margin-bottom:6px}.pl-page .pl-instrument{gap:12px}
 .pl-page .pl-dial{width:140px}.pl-page .pl-group+.pl-group{margin-top:12px}
}
`
const menuCSS = `
/* SDK popovers are portalled outside Usage. Scope tokens here, not on the page. */
.pl-status-popover{width:344px;max-width:min(100%,calc(100vw - 24px));padding:12px 15px;font-size:12px;line-height:1.45;box-sizing:border-box;container-type:inline-size}
.pl-status-popover summary{cursor:pointer}
.pl-status-popover>details>summary{padding-block:8px}
.pl-gauge-menu{--pl-muted:var(--ui-text-secondary);--pl-line:var(--ui-stroke-secondary);--pl-track:color-mix(in srgb,currentColor 15%,transparent);--pl-ink:var(--ui-accent,currentColor);font-variant-numeric:tabular-nums;color:var(--ui-text-primary,var(--dt-foreground));text-align:start;white-space:normal}
.pl-menu-head,.pl-menu-foot,.pl-menu-foot button,.pl-gauge-menu .pl-fact,.pl-status-freshness,.pl-pool h4{display:flex;align-items:center;gap:7px}
.pl-menu-head{padding-bottom:10px;border-bottom:1px solid var(--pl-line)}
.pl-menu-head h3{margin:0;font-size:15px;font-weight:600}
.pl-menu-head span,.pl-menu-foot button:last-child{margin-inline-start:auto}
.pl-menu-head span,.pl-gauge-menu dt,.pl-menu-eta,.pl-menu-columns,.pl-expanded,.pl-status-freshness,.pl-menu-foot{color:var(--pl-muted)}
.pl-menu-head .pl-brand{width:20px;height:20px;color:var(--pl-ink)}
.pl-menu-head [data-brand=anthropic],.pl-pool:nth-child(even){--pl-ink:var(--ui-orange,currentColor)}
.pl-menu-head [data-brand=openai-codex]{--pl-ink:var(--ui-green,currentColor)}
.pl-account-detail+.pl-account-detail,.pl-pool+.pl-pool,.pl-menu-foot{border-top:1px solid var(--pl-line);margin-top:10px;padding-top:10px}
.pl-status-window-list:not(:empty),.pl-menu-identity,.pl-menu-facts:not(:empty),.pl-status-freshness,.pl-menu-columns{margin-top:9px}
.pl-menu-identity,.pl-pool h4{font-size:13px;font-weight:550}
.pl-pool h4{margin:0 0 5px}
.pl-pool h4:before,.pl-status-freshness:before{content:'';border-radius:50%;width:6px;height:6px;flex:none;background:var(--pl-ink)}
.pl-status-freshness[data-state=ok]{--pl-ink:var(--ui-green,currentColor)}
.pl-status-freshness:not([data-state=ok]){--pl-ink:var(--ui-orange,currentColor)}
.pl-meters{display:grid;gap:5px}
.pl-menu-columns,.pl-status-window summary{display:grid;grid-template-columns:minmax(56px,1.1fr) minmax(36px,1fr) minmax(46px,auto) minmax(67px,auto);gap:6px;align-items:center}
.pl-menu-columns,.pl-status-freshness{font-size:11px}
.pl-menu-columns span:nth-child(2){grid-column:2/4;text-align:end}
.pl-menu-columns span:last-child,.pl-reading-value,.pl-menu-eta{text-align:end}
.pl-status-window{min-width:0}
.pl-status-window summary{min-height:24px;list-style:none;cursor:pointer;border-radius:4px}
.pl-status-window summary::-webkit-details-marker{display:none}
.pl-status-window summary:hover,.pl-status-window[open] summary,.pl-menu-foot button:enabled:hover{background:var(--chrome-action-hover)}
.pl-status-window summary:focus-visible,.pl-menu-foot button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
.pl-status-window[data-full]{--pl-ink:var(--ui-red,currentColor)}
.pl-reading-value{grid-column:3;font-size:14px;font-weight:580}
.pl-gauge-menu .pl-pace-track{display:block;min-width:0;direction:ltr}
.pl-line{display:block;height:5px;position:relative}
.pl-line>span{display:block;height:100%;border-radius:2px;background:var(--pl-track)}
.pl-line i{min-width:0;display:block;height:100%;border-radius:inherit;background:var(--pl-ink)}
.pl-line b{position:absolute;top:-2px;bottom:-2px;width:2px;background:currentColor;transform:translateX(-50%);box-shadow:0 0 0 1px var(--dt-background,transparent)}
.pl-expanded{padding:6px 0;line-height:1.6}
.pl-expanded time{display:block}
.pl-gauge-menu dl,.pl-gauge-menu dd,.pl-gauge-menu dt{margin:0}
.pl-gauge-menu .pl-fact{justify-content:space-between;padding-block:2px}
.pl-gauge-menu dd{font-weight:550;text-align:end}
.pl-menu-foot{padding-top:6px;margin-bottom:-5px;justify-content:space-between;flex-wrap:wrap}
.pl-menu-foot button{padding:5px;border-radius:5px;color:inherit;font:inherit;cursor:pointer}
.pl-menu-foot button:disabled{cursor:default}
.pl-gauge-menu[data-popup=rails] .pl-meters{gap:9px}
.pl-gauge-menu[data-popup=rails] summary{grid-template-columns:1fr auto minmax(72px,auto);gap:5px 10px;padding-block:3px}
.pl-gauge-menu[data-popup=rails] .pl-reading-value{grid-column:2;grid-row:1}
.pl-gauge-menu[data-popup=rails] .pl-menu-eta{grid-column:3;grid-row:1}
.pl-gauge-menu[data-popup=rails] .pl-pace-track{grid-column:1/-1;grid-row:2}
.pl-gauge-menu[data-popup=rails] .pl-line{height:7px}
.pl-gauge-menu[data-popup=rails] .pl-line>span{mask:repeating-linear-gradient(90deg,#000 0 calc(3.125% - 1px),transparent calc(3.125% - 1px) 3.125%)}
.pl-gauge-menu[data-popup=orbit] .pl-meters{grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr));gap:10px}
.pl-gauge-menu[data-popup=orbit] details:not([data-orbit]){grid-column:1/-1}
.pl-status-window[data-orbit] summary{grid-template-columns:56px 1fr;grid-template-rows:1fr 1fr;gap:2px 6px}
.pl-status-window[data-orbit] .pl-pace-track,.pl-status-window[data-orbit] .pl-reading-value{grid-column:1;grid-row:1/3;justify-self:center;font-size:12px}
.pl-status-window[data-orbit] .pl-lane-name{grid-column:2;grid-row:1;align-self:end}
.pl-status-window[data-orbit] .pl-menu-eta{grid-column:2;grid-row:2;align-self:start;text-align:start}
.pl-orbit{width:54px;height:54px;display:block}
@container(max-width:278px){.pl-menu-columns,.pl-status-window summary{grid-template-columns:1fr minmax(22px,.6fr) 40px 58px;gap:4px}.pl-reading-value{font-size:12px}.pl-menu-eta{font-size:11px}}
`
function reportRows(p, { settings, tools }) {
    const options = accountOptions(settings.accounts[p.id]);
    return accountRows(p, options, tools).map(row => row.account_key && p.accounts?.length === 1 && !options.aliases[row.account_key]
        ? { ...row, alias: undefined } : row);
}
function readout(row, tools) {
    const facts = row.facts || [];
    const credit = row.id === 'openai-codex' && facts.find(f => f.unit_code === 'codex_credit' || f.display?.label?.code === 'fact.additionalCredits');
    const balances = facts.filter(f => f !== credit && (f.headline || row.id === 'venice') && numeric(f.value) !== null).map(f => {
        const text = amount(f.value, f.unit, tools, f.unit_code, f.currency_code, f.decimal_places);
        return f.scope === 'key' ? tools.t('gauges.keyLimit', text) : text;
    });
    return { row, lanes: row.windows || [], credit: credit ? creditText(credit, tools) : null, balances };
}
function shownPercent(w, dir) {
    const used = numeric(w.used_percent);
    return used === null || w.unlimited ? null : dir === 'used' ? used : Math.max(0, 100 - used);
}
function laneTone(w) {
    const used = numeric(w.used_percent) ?? 0;
    return used >= 100 ? 'var(--ui-red)' : used >= 80 ? 'var(--ui-orange,var(--ui-yellow))' : w.period_seconds === FIVE_HOURS ? 'var(--ui-green)' : 'var(--ui-accent)';
}
function timedLabel(w, tools, short = false) {
    const end = Date.parse(w.reset_at || '');
    if (!Number.isFinite(end))
        return short ? '—' : tools.t('statusBar.resetUnknown');
    const left = end - Date.now();
    if (left <= 0)
        return tools.t('statusBar.resetPending');
    const time = compactDuration(left / 1000, tools);
    if (w.rolling)
        return tools.t('statusBar.nextRefreshIn', time);
    return short ? time : tools.t('statusBar.resetIn', time);
}
function ProviderMark({ id }) {
    let icon;
    switch (id) {
        case 'openai-codex':
            icon = jsxs("g", { children: [h("path", { d: "M1.8 9.3 6.7 2.8h10.6l4.9 6.5v5.4l-4.9 6.5H6.7l-4.9-6.5z" }), h("path", { d: "m7 8.6 3.6 3.4L7 15.4M13 15.4h4" })] });
            break;
        case 'anthropic':
            icon = h("g", { children: Array.from({ length: 13 }, (_, k) => h("path", { d: `M12 12L${11.5 + (k % 3) * .47} ${k % 3 === 0 ? 1.1 : 2}`, strokeWidth: k % 2 ? 2.6 : 2.2, transform: 'rotate(' + k * 360 / 13 + ' 12 12)' }, k)) });
            break;
        case 'antigravity-subscription-directsdk':
            icon = h("path", { fill: "currentColor", stroke: "none", d: "M12 0Q13.3 10.7 24 12Q13.3 13.3 12 24Q10.7 13.3 0 12Q10.7 10.7 12 0" });
            break;
        case 'copilot':
            icon = jsxs("g", { children: [h("path", { d: "M4 11v6q8 6 16 0v-6M4 12 2 13v3l2 1M20 12l2 1v3l-2 1M8.6 14.3v1.3M15.5 14.3v1.3" }), h("rect", { x: "3.6", y: "4.2", width: "8.1", height: "6.3", rx: "2.6" }), h("rect", { x: "12.3", y: "4.2", width: "8.1", height: "6.3", rx: "2.6" })] });
            break;
        case 'openrouter':
            icon = h("path", { strokeWidth: "2.3", d: "M2 12h3C11 12 12 5 17 5h4m-3-3 3 3-3 3M5 12C11 12 12 19 17 19h4m-3-3 3 3-3 3" });
            break;
        case 'venice':
            icon = h("g", { strokeWidth: "2.6", children: h("path", { d: "m2 5 9 15L21 4M8 4l3.4 6 3.5-6" }) });
            break;
        case 'minimax':
            icon = h("path", { strokeWidth: "2.5", d: "M2 17V8c0-4 5-4 5 0v8c0 4 5 4 5 0V8c0-4 5-4 5 0v8c0 4 5 4 5 0V7" });
            break;
        case 'zai':
            icon = h("path", { strokeWidth: "2.5", d: "M3 5h17L4 19h17M2 10h9M13 14h9" });
            break;
        case 'google-ai-ultra':
            icon = h("g", { strokeWidth: "3", children: h("path", { d: "M19 5a10 10 0 1 0 2 7h-9" }) });
            break;
        default: icon = h("path", { d: "M3 18V9m6 9V5m6 13V2m6 16V7" });
    }
    return h("svg", { className: "pl-brand", "data-brand": id, width: 22, height: 22, "aria-hidden": "true", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinejoin: "round", strokeLinecap: "round", children: icon });
}
function DirectionPicker({ dir, change, tools }) {
    return h("div", { className: "pl-options", role: "group", "aria-label": tools.t('usage.direction'), children: ['remaining', 'used'].map(d => h("button", { type: "button", "data-direction": d, "aria-pressed": dir === d, onClick: () => change(d), children: tools.t(d === 'used' ? 'gauges.used' : 'gauges.remainingLabel') }, d)) });
}
function SummaryLane({ w, dir, tools, caption }) {
    const value = shownPercent(w, dir);
    const text = w.unlimited ? tools.t('quota.unlimited') : value === null ? '—' : pct(value, tools);
    const end = Date.parse(w.reset_at || '');
    const hint = [caption, timedLabel(w, tools), Number.isFinite(end) && tools.dateTime.format(end)].filter(Boolean).join(' · ');
    return jsxs("span", { className: "pl-reading", title: hint, children: [h("span", { className: "pl-sr", children: caption }), jsxs("span", { className: "pl-pair", children: [h("strong", { children: text }), h("small", { children: w.exhausted ? tools.t('gauges.exhausted') : timedLabel(w, tools, true) })] }), value !== null && h("span", { className: "pl-stripe", role: "meter", "aria-label": caption, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.min(100, Math.max(0, value)), "aria-valuetext": tools.t(dir === 'used' ? 'statusBar.used' : 'gauges.remaining', text), children: h("i", { style: { width: Math.min(100, Math.max(0, value)) + '%', background: laneTone(w) } }) })] });
}
// Show all distinct scopes. Never sum lanes or pick the healthiest account.
function OverviewRow({ entry, tools, dir, open }) {
    const { row: p, lanes, credit, balances } = entry, { t } = tools;
    const title = [p.alias, providerPlanText(p, tools, '')].filter(Boolean).join(' · ');
    const stale = p.status === 'stale';
    const primary = selectProviderWindows(p).relevant.filter(w => !w.id?.startsWith('weekly_scoped_'));
    const pairs = [FIVE_HOURS, SEVEN_DAYS].map(seconds => {
        const matches = primary.filter(w => w.period_seconds === seconds);
        return matches.length === 1 ? matches[0] : null;
    });
    const extras = lanes.filter(w => !pairs.includes(w));
    const problem = p.problem || p.error ? localizedError(p.problem, p.error, tools) : null;
    return jsxs("button", { className: "pl-summary", type: "button", "data-open-provider": p.id, onClick: () => open({ id: p.id, key: p.account_key }), children: [jsxs("span", { className: "pl-who", children: [h(ProviderMark, { id: p.id }), jsxs("span", { children: [h("b", { children: p.name }), title && h("small", { children: title }), stale && jsxs("small", { children: [t('statusBar.freshness.stale'), p.age_seconds != null && ' · ' + compactDuration(p.age_seconds, tools)] }), p.limit_reached && p.status === 'ok' && h("small", { className: "pl-limit", children: t('gauges.exhausted') })] })] }), lanes.length > 0 && pairs.some(Boolean) && pairs.map((w, i) => w ?
                h(SummaryLane, { w: w, tools: tools, dir: dir, caption: t(i ? 'statusBar.weekly' : 'statusBar.fiveHour') }, i) :
                h("span", { className: "pl-absent", children: "\u2014" }, i)), extras.map((w, i) => jsxs("span", { className: "pl-extra", children: [h("span", { children: [displayText(w.display?.group, w.group, tools, 'group'), displayText(w.display?.label, w.label, tools, 'window')]
                            .filter(v => v && v !== '—').join(' · ') }), h(SummaryLane, { w: w, tools: tools, dir: dir, caption: displayText(w.display?.label, w.label, tools, 'window') })] }, i)), !lanes.length && !balances.length && !credit && jsxs("span", { className: "pl-no-reading", children: [t('gauges.unknown'), problem && ' · ' + problem] }), h("span", { className: "pl-sum-amount", children: credit ? jsxs("span", { children: [h("strong", { children: credit }), h("small", { children: t('usage.creditUnit') })] }) :
                    balances.length ? balances.map((value, i) => h("strong", { children: value }, i)) : lanes.length ? '—' : null }), h("span", { className: "pl-arrow", children: h(Codicon, { name: "chevron-right" }) })] });
}
function Overview({ context, dir, open, picker }) {
    const { providers, tools } = context;
    const rows = providers.flatMap(p => reportRows(p, context)).map(p => readout(p, tools));
    const sections = [['plans', rows.filter(r => r.lanes.length)], ['balances', rows.filter(r => !r.lanes.length && (r.credit || r.balances.length))],
        ['other', rows.filter(r => !r.lanes.length && !r.credit && !r.balances.length)]];
    return jsxs("section", { className: "pl-overview", "aria-label": tools.t('usage.overview'), children: [sections.map(([kind, list]) => list.length > 0 && jsxs("section", { className: "pl-cluster", "data-kind": kind, children: [jsxs("div", { className: "pl-pair", children: [h("h2", { children: tools.t('usage.' + kind) }), kind === 'plans' && picker] }), kind === 'plans' && jsxs("div", { className: "pl-columns", children: [h("span", { children: tools.t('usage.provider') }), h("span", { children: tools.t('statusBar.fiveHour') }), h("span", { children: tools.t('statusBar.weekly') }), h("span", { children: tools.t('usage.credits') })] }), list.map(entry => h(OverviewRow, { entry: entry, tools: tools, dir: dir, open: open }, entry.row.id + ':' + (entry.row.account_key || '')))] }, kind)), sections[0][1].length > 0 && jsxs("p", { className: "pl-hint", children: [h(Codicon, { name: "clock" }), tools.t('usage.legend')] })] });
}
function Dial({ p, dir }) {
    const lanes = p.windows.filter(w => shownPercent(w, dir) !== null).slice(0, 2);
    if (!lanes.length)
        return null;
    return jsxs("div", { className: "pl-dial", "aria-hidden": "true", children: [jsxs("svg", { viewBox: "0 0 180 180", children: [Array.from({ length: 60 }, (_, i) => h("path", { d: i % 5 ? 'M90 3v3' : 'M90 3v6', stroke: "var(--ui-stroke-primary)", transform: `rotate(${6 * i} 90 90)` }, i)), lanes.map((w, i) => {
                        const value = Math.min(100, Math.max(0, shownPercent(w, dir) ?? 0));
                        return jsxs("g", { fill: "none", strokeWidth: 10, transform: "rotate(-90 90 90)", children: [h("circle", { cx: 90, cy: 90, r: 72 - i * 16, stroke: "var(--ui-bg-quaternary)" }), h("circle", { cx: 90, cy: 90, r: 72 - i * 16, stroke: laneTone(w), pathLength: 100, strokeDasharray: `${value} 100`, strokeLinecap: "round", opacity: value ? 1 : 0 })] }, i);
                    })] }), h(ProviderMark, { id: p.id })] });
}
function Focus({ context, target, open, picker, dir }) {
    const { providers, tools, ctx, connection, profile, settings } = context;
    const p = providers.find(row => row.id === target.id);
    if (!p)
        return null;
    const accounts = reportRows(p, context);
    const selected = target.key ? accounts.find(row => row.account_key === target.key) : accounts[0];
    const pinned = settings.selected.includes(p.id);
    const pin = () => setGaugeSettings(connection, profile, { selected: pinned ? settings.selected.filter(id => id !== p.id) : [...settings.selected, p.id] });
    return jsxs("div", { className: "pl-workspace", children: [providers.length > 1 && h("div", { className: "pl-provider-select", children: jsxs(Select, { value: p.id, onValueChange: id => {
                        const next = providers.find(row => row.id === id);
                        if (next)
                            open({ id: next.id, key: reportRows(next, context)[0]?.account_key });
                    }, children: [h(SelectTrigger, { className: "pl-select-trigger", "aria-label": tools.t('page.providersAria'), children: h(SelectValue, {}) }), h(SelectContent, { children: providers.map(row => h(SelectItem, { className: "pl-select-item", value: row.id, children: row.name }, row.id)) })] }) }), h("nav", { className: "pl-rail", "aria-label": tools.t('page.providersAria'), children: providers.map(row => jsxs("button", { type: "button", "aria-pressed": row.id === p.id, onClick: () => open({ id: row.id, key: reportRows(row, context)[0]?.account_key }), children: [h(ProviderMark, { id: row.id }), row.name] }, row.id)) }), jsxs("div", { className: "pl-detail", children: [jsxs("div", { className: "pl-pair", children: [jsxs("div", { className: "pl-accounts-tabs", children: [(accounts.length > 1 || !selected) && accounts.map(row => h("button", { type: "button", "data-account-key": row.account_key, "aria-pressed": row.account_key === selected?.account_key, onClick: () => open({ id: p.id, key: row.account_key }), children: row.alias }, row.account_key)), h("button", { type: "button", className: "pl-pin", "aria-pressed": pinned, onClick: pin, "aria-label": tools.t('usage.pin', p.name), title: tools.t('usage.pin', p.name), children: h(Codicon, { name: pinned ? 'pinned' : 'pin' }) })] }), !!selected?.windows.length && picker] }), selected ? h(Provider, { provider: selected.alias ? { ...selected, name: p.name + ' · ' + selected.alias } : selected, ctx: ctx, tools: tools, direction: dir, dial: h(Dial, { p: selected, dir: dir }) }) : h("p", { role: "status", children: tools.t('usage.removed') }), accounts.length > 1 && h("p", { className: "pl-hint", children: tools.t('usage.historyScope') }), h(UsageHistory, { ctx: ctx, provider: p.id, connection: connection, profile: profile, tools: tools }, p.id)] })] });
}
function Preview({ context: c }) {
    const { providers, settings, tools, active, model, enabled } = c;
    const items = enabled ? gaugeItems(providers, settings, active, settings.mode === 'active' ? model : '', tools, Date.now()) : [];
    return h("div", { className: "pl-preview", "aria-live": "polite", children: items.length === 0 ? tools.t(!enabled ? 'usage.off' : settings.mode === 'active' ? 'usage.noActive' :
            settings.selected.length ? 'usage.noReadings' : 'usage.empty') :
            items.map(item => h(PreviewGauge, { item: item, context: c }, item.provider.id + ':' + (item.provider.account_key || ''))) });
}
function UsageScreen(c) {
    const { tools, providers, busy, refresh } = c, { t } = tools;
    const [view, setView] = useState('overview');
    const [target, setTarget] = useState(null);
    const [dir, setDir] = useState('remaining');
    const [page, setPage] = useState(null);
    const focus = target && providers.some(p => p.id === target.id) ? target : null;
    const editing = view === 'customize';
    const open = (next) => { setTarget(next); setView('focus'); };
    const back = () => { setView('overview'); setTarget(null); };
    useEffect(() => {
        if (page) {
            page.scrollTop = 0;
            page.querySelector('h1')?.focus({ preventScroll: true });
        }
    }, [view, target?.id]);
    const picker = h(DirectionPicker, { tools: tools, dir: dir, change: setDir });
    return h("div", { className: "pl-page", ref: setPage, children: jsxs("div", { className: "pl-content", children: [jsxs("header", { className: "pl-mast", children: [focus && !editing && jsxs("button", { className: "pl-action", type: "button", "data-overview": "", onClick: back, children: [h(Codicon, { name: "arrow-left" }), t('usage.overview')] }), h("h1", { tabIndex: -1, children: t(editing ? 'statusBar.title' : 'meta.title') }), jsxs("div", { className: "pl-actions", children: [!editing && jsxs("button", { type: "button", className: "pl-refresh", onClick: refresh, disabled: busy, "aria-label": t('action.refresh'), children: [h(Codicon, { name: "refresh" }), h("span", { children: t(busy ? 'action.refreshing' : 'action.refresh') })] }), editing ? jsxs("button", { type: "button", className: "pl-action", "data-done": "", onClick: () => setView(focus ? 'focus' : 'overview'), children: [h(Codicon, { name: "check" }), t('usage.done')] }) :
                                    jsxs("button", { type: "button", className: "pl-action", "data-customize": "", onClick: () => setView('customize'), children: [h(Codicon, { name: "settings-gear" }), t('usage.customize')] })] })] }), c.meta, c.notices, editing ? h(StatusGaugeSettings, { ...c, preview: h(Preview, { context: c }) }) :
                    providers.length > 0 && (focus ? h(Focus, { context: c, target: focus, open: open, dir: dir, picker: picker }) :
                        h(Overview, { context: c, dir: dir, open: open, picker: picker })), !editing && h("footer", { className: "pl-footer", children: c.footer })] }) });
}
function SessionLedger({ sessions, tools }) {
    const { t, number } = tools;
    const peak = Math.max(1, ...sessions.map(s => s.summary.total_tokens));
    return jsxs("section", { className: "pl-ledger", "aria-label": t('history.aria.sessions'), children: [jsxs("div", { className: "pl-pair", children: [h("span", { children: t('history.columns.sessionModels') }), h("span", { children: t('history.columns.tokens') })] }), sessions.map(s => {
                const row = s.summary;
                const untitled = s.title_missing === true || (s.title_missing == null && s.title === 'Sessão sem título');
                const models = [...new Set(s.models.map(m => modelName(m, tools)))];
                return jsxs("details", { children: [jsxs("summary", { children: [h(Codicon, { name: "chevron-right" }), jsxs("span", { children: [untitled ? t('history.untitledSession') : s.title, h("small", { children: models.join(' · ') })] }), h("span", { className: "pl-relative", title: t('usage.relative'), "aria-hidden": "true", children: h("i", { style: { width: 100 * row.total_tokens / peak + '%' } }) }), h("b", { children: number.format(row.total_tokens) })] }), jsxs("div", { className: "pl-session-data", children: [jsxs("span", { children: [s.session_id, " \u00B7 ", s.source] }), h("span", { children: t('history.inputOutput', number.format(row.input_tokens + row.cache_read_tokens + row.cache_write_tokens), number.format(row.output_tokens)) }), jsxs("span", { children: [t('history.columns.calls'), ": ", number.format(row.api_call_count ?? row.calls ?? 0)] }), jsxs("span", { children: [t('history.columns.costUsd'), ": ", costText(row, tools)] }), jsxs("span", { title: t('history.creditsTooltip'), children: [t('history.columns.credits'), ": ", t('history.notRecorded')] })] }), h(ModelTable, { rows: s.models, tasks: true, tools: tools }), h("p", { className: "pl-note", children: t('history.footnotes') })] }, s.session_id);
            })] });
}
function popupGroups(p, tools) {
    const groups = new Map();
    if (p.status !== 'ok' && p.status !== 'stale')
        return groups;
    const agy = p.id === 'antigravity-subscription-directsdk';
    const windows = agy ? p.windows || [] : selectProviderWindows(p).relevant;
    const several = new Set(windows.map(w => w.group).filter(Boolean)).size > 1;
    for (const w of windows) {
        const label = displayText(w.display?.group, w.group, tools, 'group');
        let group = several && label !== '—' ? label : '';
        if (agy) {
            if (/^3p-(5h|weekly)$/.test(w.id) || /^claude (and|\/) gpt( models)?$/i.test(w.group || ''))
                group = tools.t('statusBar.antigravityThirdParty');
            else if (/^gemini-(5h|weekly)$/.test(w.id))
                group = tools.t('menu.pool');
            else
                group = label && label !== '—' ? label : tools.t('menu.defaultPool');
        }
        if (!groups.has(group))
            groups.set(group, []);
        groups.get(group).push(w);
    }
    if (agy)
        for (const lanes of groups.values())
            lanes.sort((a, b) => (a.period_seconds ?? Infinity) - (b.period_seconds ?? Infinity));
    return groups;
}
function MenuMeter({ w, row, menu }) {
    const { tools, settings, now } = menu, t = tools.t;
    const state = quotaPaceState(w, row.status, now);
    const remaining = settings[settings.style] === 'remaining';
    const orient = (v) => v === null ? null : remaining ? 100 - roundPercent(v) : roundPercent(v);
    const used = w.unlimited ? null : state.used, value = orient(used), marker = used === null ? null : orient(state.allowance);
    const text = w.unlimited ? t('protocol.value.unlimited') : value === null ? '—' : statusPercent(value, tools);
    const label = statusWindowLabel(w, tools);
    const short = w.id?.startsWith('weekly_scoped_') ? label : w.period_seconds === FIVE_HOURS ? t('menu.session') :
        w.period_seconds === SEVEN_DAYS ? t('menu.week') : label;
    const end = state.resetAt, reset = end === null ? null : new Date(end);
    const eta = end === null ? '—' : end <= now ? t('menu.pending') : compactDuration((end - now) / 1000, tools);
    const exact = reset ? tools.statusDateTime.format(reset) : t('statusBar.resetUnknown');
    const resetLabel = !reset ? exact : w.rolling ? t('menu.next') + ': ' + exact : t('menu.resetTitle', exact);
    const diff = marker === null ? null : roundPercent(used) - state.allowance;
    const pace = diff === null ? '' : diff === 0 ? t('menu.onPace') : t(diff > 0 ? 'menu.over' : 'menu.under', tools.number.format(Math.abs(diff)));
    const aria = [label, w.exhausted && t('gauges.exhausted'), value === null ? text : t(remaining ? 'gauges.remaining' : 'statusBar.used', text), resetLabel, pace].filter(Boolean).join(' · ');
    const orbit = settings.popup === 'orbit' && value !== null;
    return jsxs("details", { className: "pl-status-window", "data-full": used === 100 || undefined, "data-orbit": orbit || undefined, children: [jsxs("summary", { title: aria, "aria-label": aria, children: [h("span", { className: "pl-lane-name", children: short }), value !== null && h("span", { className: "pl-pace-track", role: "meter", "aria-label": aria, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": value, children: orbit ? h("svg", { className: "pl-orbit", viewBox: "0 0 54 54", "aria-hidden": "true", children: jsxs("g", { fill: "none", strokeWidth: 4, transform: "rotate(-90 27 27)", children: [h("circle", { cx: 27, cy: 27, r: 23, stroke: "var(--pl-track)" }), h("circle", { cx: 27, cy: 27, r: 23, pathLength: 100, strokeDasharray: `${value} 100`, stroke: "var(--pl-ink)" }), marker !== null && h("path", { "data-marker": marker, d: "M45 27H53", stroke: "currentColor", strokeWidth: 2, transform: `rotate(${marker * 3.6} 27 27)` })] }) }) : jsxs("span", { className: "pl-line", children: [h("span", { children: h("i", { style: { width: value + '%' } }) }), marker !== null && h("b", { "data-marker": marker, style: { left: marker + '%' } })] }) }), h("b", { className: "pl-reading-value", children: text }), h("span", { className: "pl-menu-eta", children: eta })] }), jsxs("div", { className: "pl-expanded", children: [h("strong", { children: label }), ' · ', w.exhausted && t('gauges.exhausted') + ' · ', timedLabel(w, tools), reset && h("time", { dateTime: reset.toISOString(), children: exact }), marker !== null && jsxs("div", { children: [t('usage.elapsed', statusPercent(state.allowance, tools)), " \u00B7 ", pace] })] })] });
}
function MenuAccount({ row, menu }) {
    const { ctx, tools, now } = menu, t = tools.t;
    const groups = popupGroups(row, tools), age = effectiveProviderAge(row, now);
    const freshness = row.status === 'stale' ? t('statusBar.freshness.stale') : row.status === 'ok' ? t('statusBar.freshness.fresh') : t('gauges.unknown');
    const identity = [row.alias, row.active ? t('gauges.activeAccount') : row.fallback ? t('gauges.default') : '', row.plan].filter(Boolean).join(' · ');
    return jsxs("section", { className: "pl-account-detail", children: [identity && h("div", { className: "pl-menu-identity", children: identity }), h("div", { className: "pl-status-window-list", children: Array.from(groups, ([group, lanes]) => jsxs("div", { className: "pl-pool", children: [group && h("h4", { children: group }), h("div", { className: "pl-meters", children: lanes.map((w, i) => h(MenuMeter, { row: row, w: w, menu: menu }, w.id + ':' + i)) })] }, group)) }), h(MenuFacts, { provider: row, ctx: ctx, tools: tools }), Boolean(row.problem || row.error) && h("p", { className: "pl-menu-problem", children: localizedError(row.problem, row.error, tools) }), jsxs("div", { className: "pl-status-freshness", "data-state": row.status, children: [freshness, age != null && row.status !== 'unavailable' && ' · ' + t(row.status === 'stale' ? 'statusBar.cachedAgo' : 'statusBar.checkedAgo', compactDuration(age, tools))] })] });
}
function GaugeMenu(menu) {
    const { tools, settings, provider: p, query, now, profile, connection } = menu, t = tools.t;
    const rows = p.members || [p], direction = t(settings[settings.style] === 'used' ? 'gauges.used' : 'gauges.remainingLabel');
    const hasWindows = rows.some(r => r.windows?.length);
    const wait = Math.max(0, ...rows.map(row => (Date.parse(row.next_refresh_at || '') - now) / 1000 || 0));
    const disabled = query.isFetching || wait > 0;
    const action = query.isFetching ? t('action.refreshing') : wait > 0 ? t('statusBar.refreshEligible', compactDuration(wait, tools)) : t('action.refresh');
    const key = 'statusBar.provider.' + p.id, heading = t(key) === key ? p.name : t(key);
    return jsxs("div", { className: "pl-gauge-menu", "data-popup": settings.popup, children: [jsxs("div", { className: "pl-menu-head", children: [h(ProviderMark, { id: p.id }), h("h3", { children: heading }), hasWindows && settings.popup !== 'ledger' && h("span", { title: t('menu.timeMarker'), children: direction })] }), settings.popup === 'ledger' && hasWindows && jsxs("div", { className: "pl-menu-columns", "aria-hidden": "true", children: [h("span", { children: t('menu.window') }), h("span", { title: t('menu.timeMarker'), children: direction }), h("span", { children: t('menu.reset') })] }), rows.map(row => h(MenuAccount, { row: row, menu: menu }, row.account_key || row.id)), jsxs("div", { className: "pl-menu-foot", title: t('statusBar.provenance', profile, connection || ''), children: [jsxs("button", { type: "button", disabled: disabled, title: action, "aria-label": action, onClick: () => { if (!disabled)
                            query.refetch(); }, children: [h(Codicon, { name: "refresh" }), wait > 0 && !query.isFetching ? compactDuration(wait, tools) : action] }), jsxs("button", { type: "button", "data-open-usage": "", onClick: () => host.navigate(PATH), children: [t('nav.usage'), h(Codicon, { name: "arrow-up-right" })] })] })] });
}
// END generated Usage UI

export function QuotaPage({ ctx }) {
  const tools = useLocaleTools()
  const t = tools.t
  const profile = useValue(host.state.profile) || 'default'
  // Old Desktop plugin hosts ignored requires_hermes and can still evaluate a
  // copied plugin.js. Keep the hook shape stable while avoiding useValue(undefined)
  // when their SDK predates host.state.connectionId.
  const hasConnectionState = Boolean(host.state.connectionId)
  const connectionValue = useValue(host.state.connectionId || host.state.profile)
  const connection = hasConnectionState ? connectionValue : null
  const client = useQueryClient()
  const query = useQuery(quotaQueryOptions(ctx, connection, profile))
  const providers = useQuotaProviders(query)
  const chatSelection = useValue(activeChatProviderAtom)
  const preferences = useValue(statusBarPreferenceAtom)
  const settings = gaugeSettings(preferences, connection, profile)
  const active = normalizeSessionProvider(chatSelection?.provider, providers, chatSelection?.baseUrl)
  const count = providers.flatMap(p => p.accounts?.length ? p.accounts : [p]).reduce((n, p) => n + (p.windows?.length || 0), 0)
  const refreshSeconds = query.data?.refresh_seconds || 60
  const refreshMinutes = Math.max(1, Math.round(refreshSeconds / 60))
  const backendMissing = query.error && isBackendUnavailableError(query.error)
  const notices = [
    query.isPending && h('div', { className: 'pl-loading', role: 'status', 'aria-live': 'polite', children: jsxs('div', { children: [t('page.loading'), h('div', { className: 'pl-loading-lines', 'aria-hidden': true, children: [h('span', {}), h('span', {}), h('span', {})] })] }) }),
    (query.error || query.data?.problem || query.data?.error) && jsxs('div', { className: 'pl-alert', role: 'alert', children: [h(Codicon, { name: 'info' }), jsxs('div', { children: [h('strong', { children: backendMissing ? t('error.backendMissingTitle') : t('error.refreshTitle') }), backendMissing ? t('error.backendMissingBody') : localizedError(query.data?.problem, query.data?.error || query.error, tools, 'error.refreshBody')] })] }),
    !query.isPending && !query.error && !query.data?.problem && !query.data?.error && providers.length === 0 && jsxs('div', { className: 'pl-empty', children: [h(Codicon, { name: 'plug' }), h('h2', { children: t('page.noProvidersTitle') }), h('p', { children: t('page.subtitle') }), h('p', { children: t('page.noProvidersBody') })] }),
  ]
  const meta = jsxs('div', { className: 'pl-meta', children: [jsxs('span', { className: 'pl-profile', children: [h(Codicon, { name: 'account' }), t('page.profile', profile)] }), query.data && h('span', { children: t('page.activeSummary', ...numberArguments(providers.length, tools), ...numberArguments(count, tools)) }), h('span', { children: t('page.autoRefresh', ...numberArguments(refreshMinutes, tools)) })] })
  const refresh = () => {
    query.refetch()
    client.invalidateQueries({ queryKey: ['provider-limits-history', 2, connection, profile] })
  }
  return [h('style',{children:CSS + STATUS_CSS + usageCSS + menuCSS},'styles'),h(UsageScreen, {
    profile, connection, ctx, tools, providers, settings, active, meta, notices,
    enabled:statusBarEnabledForScope(preferences, connection, profile), busy:query.isFetching, refresh, query,
    footer:t('page.footer', ...numberArguments(refreshSeconds,tools)),
    model:chatSelection?.model || host.state.model?.get?.() || '',
  }, preferenceScopeKey(connection,profile))]
}

export default {
  id: ID,
  name: 'Usage and limits',
  description: 'Usage, remaining quota, and resets for active Hermes providers.',
  register(ctx) {
    const registration = { storage: ctx.storage || null }
    preferencesRegistration = registration
    ctx.onDispose(() => {
      // A late old disposer must not detach a newer activation, even when
      // both contexts use the same storage adapter.
      if (preferencesRegistration === registration) preferencesRegistration = null
      registration.storage = null
    })
    statusBarPreferenceAtom.set(parseStatusBarPreference(ctx.storage?.get(PREFS_STORAGE_KEY, null), ctx.storage?.get('statusGaugePreferences.v1', null)))
    activeChatProviderAtom.set(null)
    ctx.i18n.register(LOCALES)
    ctx.registerMany([
      { id: 'page', area: ROUTES_AREA, data: { path: PATH }, render: () => h(QuotaPage, { ctx }) },
      { id: 'nav', area: SIDEBAR_NAV_AREA, order: 75, data: { path: PATH, label: ctx.i18n.t('nav.usage'), codicon: 'graph' } },
      { id: 'open', area: PALETTE_AREA, data: { id: 'provider-limits.open', label: ctx.i18n.t('command.open'), keywords: ['quota', 'codex', 'spark', 'claude', 'gemini', 'antigravity', 'agy', 'google', 'ultra', 'deepseek', 'glm', 'zai', 'minimax'], run: () => host.navigate(PATH) } },
      { id: 'status-gauges', area: STATUSBAR_AREAS.right, order: 90, render: () => h(StatusGaugeRoot, { ctx }) }
    ])
  }
}
