# Hermes Provider Limits

A unified [Hermes Desktop](https://hermes-agent.nousresearch.com/docs/user-guide/desktop) plugin that shows live provider quotas and local Hermes usage in one native page.

[Install in Hermes](hermes://plugin/install?repo=JaimeMarques/hermes-provider-limits&enable=1)

## What it shows

- Only providers configured and enabled in the selected Hermes profile.
- **OpenAI Codex:** every window returned by `wham/usage`, including additional model limits such as Spark, code-review limits, credits, and resets.
- **Claude:** every OAuth subscription window, model-specific windows, and extra-usage allowance when enabled.
- **Gemini · Antigravity (`antigravity-subscription-directsdk`):** live 5-hour and weekly quota buckets (Gemini Models, Claude and GPT models, and any plan-specific groups such as Gemini 4 Argon) queried via the installed Antigravity DirectSDK plugin's `agy` CLI hook, plus local Hermes `state.db` session/model history.
- **Google AI Ultra:** local Hermes session/model/token history from `state.db` and an explicit "no live quota API" state (Google's per-user-quota Interactions scope does not expose a read-only quota endpoint; no quota is estimated).
- **MiniMax:** 5-hour and weekly subscription usage and resets, when applicable.
- **GLM / Z.ai:** all token and tool/MCP windows returned by the Coding Plan quota API.
- **deepseekv4pro.com:** account quota when the dashboard endpoint accepts the available credential. Its current dashboard uses a separate website session, so a normal inference API key may only produce an explicit “unavailable” state.
- **Hermes history:** per-session, per-model, and per-task calls, tokens, cache, reasoning, and recorded USD cost from the selected profile’s local `state.db`.

Unknown values stay unknown. The plugin does not turn percentages into invented token ceilings, combine incompatible windows, or infer credits from tokens.

## Status bar and accounts

**Usage** opens an overview grouped by plan limits, balances and other providers.
Each login has its own row. Select one to open Focus, then switch accounts or
providers without changing the chat login. The page defaults to Remaining;
its Used toggle changes the numbers and fills together, independently of the
footer. Session rows expand into the original accounting details. Their short
bars compare token counts on that page only; model totals span all matches.

Open **Usage → Customize** to preview the status bar. The master switch, presentation, selected providers
and account settings are saved per connection and profile. Existing explicit
on/off choices survive upgrades. Old provider picks are imported without
changing which mode opens first.

- **Active chat** (default) follows the focused provider. **Selected providers**
  keeps the checked providers in selection order, even when changing chats.
  Unavailable gauges hide automatically, including providers without a plan.
  Picks stay checked and reappear in order when readings return. Usage still
  shows the reason. Zero balances, exhausted windows and usable stale readings
  stay visible. A small `+N` opens overflow details.
- **Bars** default to used quota. **Rings** default to remaining. Each style
  remembers its own choice. The number and fill change together; a warning
  always reflects actual depletion. Brackets show elapsed time for Used and
  time remaining for Remaining. Open a gauge for windows, resets and freshness.
- **Popup style** is independent of the status bar: choose **Ledger** (default,
  one row per window), **Rails** (segmented bars), or **Orbit** (dials).
  Click a preview gauge in Customize to try the same menu. It follows the current
  bar or ring's Used/Remaining preference. The notch shows elapsed or remaining
  time, respectively. Expand a window for exact local reset time and pace.
  Antigravity shows all reported pools separately, including Gemini and Claude/GPT,
  even when the active model selects just one for the status bar.
- **Grouped** (default) shows one reading and a visible account count for
  multiple owned Claude or Codex logins. Open it to compare accounts. **Separate**
  shows individual short names. Set aliases, visibility and the preferred fallback
  in each provider's account settings. These are display choices, not routing.
  The current Desktop chat API identifies the provider, not the login. Without a
  confirmed account match the grouped gauge says **Default**, never **Active**.
  If the default disappears, the first visible account in stable key order is
  the fallback. Visibility controls the footer, not the Usage page or polling.
- **Codex credits remaining** is a credit count, not a dollar amount or a
  reset inventory. Whole numbers truncate; positive fractions below one show
  `<1`. A fresh limit-reached signal puts the balance ahead of weekly usage.
  The gauge uses compact notation (`GPT 37.5K Credits`) with a muted gray
  balance in dark mode and the theme text color in light mode.
  Hover or open it for the full whole-credit balance.
  It does not prove a particular request spent credits. When the Codex pool
  is empty, supported Hermes versions can still provide a direct ChatGPT
  login. This fallback checks the runtime against the stored login, uses only
  the read-only usage endpoint, and never refreshes, imports or seeds a grant.
  An expired login must be renewed by Hermes before its meter can resume.
- **MiniMax** reads the current profile’s `MINIMAX_API_KEY` through Hermes’
  profile secret snapshot. Use an international plan key, not a pay-as-you-go
  key, CN key or OAuth login. The [MiniMax usage API](https://platform.minimax.io/docs/m-plan/usage-rules#api-query)
  reports percentages, not prompt counts. Unlimited windows are omitted. The
  gauge prefers weekly usage unless a relevant window is confirmed exhausted;
  M4 and DeepSeek V4.1 Flash use weekly quota only. Open the popup to see both
  windows. Local history covers the native `minimax` route, not just plan usage.
- **GLM** uses the scoped Hermes provider, including `GLM_API_KEY`. If Z.ai
  explicitly reports no Coding Plan, previous windows are cleared; other
  rejections do not imply a missing subscription.
- **Venice** reports USD, DIEM and bundled balances separately. **OpenRouter**
  shows the account balance or, on a restricted key with a reported cap, its
  separately labeled remaining key budget. **Copilot** shows capped request
  snapshots. These readers use provider-specific scoped environment credentials
  or an unambiguous saved key, not ambient GitHub CLI authentication.

One status root and the Usage page share one schema-v3 query. The backend
checks each eligible OAuth login separately, including cooling Codex accounts,
without switching chat accounts. Polling stops when the page is closed and
the footer is disabled or has no applicable selection. Local session history
remains provider-level; the ledger does not establish which login paid for it.
Claude's popover also shows the 5-hour and provider-confirmed model-scoped
weekly limits, including Fable. Structured names are not merged by display slug;
malformed scoped rows cannot suppress valid overall quota. The opaque `nimbus_quill` codename is not
presented as a guessed model. Missing, rolling, expired, and stale reset/pace
information is not presented as a fresh allowance.

Both Claude and GPT popovers show a read-only **Available resets** row below the
quota sections. A reported zero stays `0`; missing or invalid inventory is
**Not reported**. This is not the scheduled quota reset countdown.
When Claude's reply has no Cedar grants and an `ineligible_reason` (the Claude
Code login gets `"surface"`: the server hides the inventory that claude.ai
shows) and no count from Juniper, the row reads **Resets: see claude.ai**,
linking to `https://claude.ai/settings/usage` through the host's
`ctx.os.openExternal`. The Usage page shows the same link.
The row uses the existing facts, localization, and shared cache (including its
900-second stale ceiling and hard-auth revocation); Z.ai has no reset row.

Claude usage is one GET `/api/oauth/usage?cedar_ember=1&skip_spend=1` per
refresh (the reply carries the windows, the model-scoped weekly limits and the
Cedar grants). When the reset count is
still unknown, `?at_wall=1&skip_spend=1` runs at most once an hour per login and
never during a Claude 429 backoff; its answer is reused for that hour. Both run
inside the already-selected credential
adapter. No browser cookies, account switching, redemption, or separate UI
polling is added. Evaluated Cedar offers report `grants[].resets_left` (expired
grants excluded); otherwise an eligible Juniper `arm: "reset"` with explicit
`available` reports one or zero. These describe the OAuth offer inventory, not a
guarantee that a reset is redeemable now or that web-only promotions are visible.
Discovery failures leave ordinary usage intact; authentication failures still
revoke cached data. Null program blocks are unevaluated, not zero.

Schema evidence: [oh-my-pi issue #12883](https://github.com/can1357/oh-my-pi/issues/12883),
[parser and read-only queries at e45b49c](https://github.com/can1357/oh-my-pi/blob/e45b49c0d43206274da9d7594124fc18444240c3/packages/ai/src/usage/claude-reset.ts),
and its [public protocol fixtures](https://github.com/can1357/oh-my-pi/blob/e45b49c0d43206274da9d7594124fc18444240c3/packages/ai/test/claude-reset.test.ts).
Anthropic's [limit reset guide](https://support.claude.com/en/articles/17007452-what-is-a-limit-reset)
confirms occasional eligible grants, session/weekly scope, and expiry, but does
not document this OAuth schema. Tests use source-backed synthetic payloads; no
live reset inventory was verified during implementation.

## Install

Requires **Hermes 0.21.3 or newer** (`v2026.9.14`). Older backends are rejected
before routes mount, including loaders that ignore the manifest version gate.

### Hermes Desktop

Open the install link above, review the repository and selected components, then confirm installation. In **Capabilities → Plugins**, enable the Desktop half if it is not already enabled.

### CLI

```bash
hermes plugins install JaimeMarques/hermes-provider-limits --enable
hermes gateway restart
```

Then open Hermes Desktop, go to **Capabilities → Plugins**, run **Rescan** if needed, and enable **Usage and limits**. The plugin adds:

- **Usage** in the sidebar;
- **Open usage and limits** in the command palette.

Recent Hermes servers can mount a newly enabled plugin on its first request.
Already mounted Python routes still require a backend restart after an update.
The JavaScript UI itself hot-reloads.

## Update

```bash
hermes plugins update provider-limits
hermes gateway restart
```

Run **Rescan** in **Capabilities → Plugins** to refresh the Desktop half.

## Security model

- Quota operations are read-only: no inference calls, purchases, quota changes, or reset redemption. Hermes-owned OAuth grants may be refreshed and persisted through Hermes core; this is not an authentication-store read-only monitor.
- Provider credentials are resolved by Hermes in the Python backend and never returned to the renderer.
- Outbound quota requests are HTTPS-only, restricted to exact provider hosts, size-limited, time-bounded, and forbidden from following redirects.
- Error responses do not expose provider bodies, tokens, account identifiers, or emails.
- Local history opens `state.db` read-only and selects accounting columns only; it does not read prompts or messages.
- Cache and singleflight are process-local, isolated by profile and a server-side configuration/credential signature. The signature excludes routine pool counters; the backend additionally partitions cached readings by account and invalidates opaque grants on replacement. Provider request floors are 120 seconds for Codex and Antigravity, 300 seconds for Claude, and 180 seconds for MiniMax, Z.ai, DeepSeek, Copilot, OpenRouter and Venice; the UI checks the shared route every 60 seconds. Rate-limit backoff is capped at 300 seconds per identity; a Claude 429 also pauses every Claude identity for its `Retry-After` (default 300 seconds, at most one hour). Soft failures retain explicitly stale data for at most 900 seconds. Hard authentication/account failures revoke it.
- Quota reads pin each eligible OAuth row, independent of inference pool rotation. Only allowlisted Hermes-owned grants can refresh, at most once per request, proactively near expiry or after one 401. Borrowed Claude Code grants are rejected. An unsuccessful 401 recovery remains a hard failure. Hermes core owns pool seeding, grant persistence, and cross-process refresh locking; the plugin does not read vendor CLI credential files itself.

Third-party plugins execute inside Hermes. Review the source before enabling it.

## Package layout

```text
provider-limits/
├── plugin.yaml
├── __init__.py
├── dashboard/
│   ├── manifest.json
│   ├── plugin_api.py
│   ├── history.py
│   ├── oauth_refresh.py
│   └── quota_cache.py
└── desktop/
    └── plugin.js
```

The Desktop UI calls its backend through the plugin-scoped `ctx.rest` namespace.
The checked-in `desktop/plugin.js` runs without a build step or additional
runtime dependencies.

## Localization

English is the complete fallback and is currently the only registered bundle. UI copy lives in the `LOCALES` object in `desktop/plugin.js`. Add future translations only as sibling bundles for locale IDs supported by Hermes (`zh`, `zh-hant`, `ja`, `ar`, or `ru`); locale support is add-only, so do not replace or remove the English fallback or register unreachable locale IDs. Missing keys fall back to English.

Page content is reactive to locale changes. Sidebar and command-palette labels are activation-time snapshots: the current Hermes contribution schema accepts plain string labels, so those two labels update only when the plugin is activated again. The plugin does not modify Hermes core to simulate reactive contribution chrome.

Schema v3 adds profile identity, semantic period durations, and bounded freshness metadata. The shared live quota query requires schema v3; update/reload the backend with the frontend. Schema v2 introduced locale-neutral display descriptors and stable problem codes; legacy presentation fields remain temporarily for v1 compatibility. Provider names, named upstream plans, model IDs, session titles, and other upstream values remain literal. Do not add translated prose to new API fields.

## Development

Edit the page and menus in `src/usage.tsx`, `src/usage.css` and `src/menu.css`. After `npm ci --include=dev`,
run `npm run build` and commit the updated `desktop/plugin.js` with its sources.
Only the marked block is generated. The SDK adapter, English locale, shared
readers and status contribution remain hand-written JavaScript outside it.
`npm run check:ui` type-checks the presentation and rejects a stale bundle.

Use [the pinned real-release setup](BACKEND_COMPATIBILITY.md) for Python
verification; it runs against Hermes 0.21.3 and its frozen dependency lock.

Requirements:

- Hermes `0.21.3` or newer (`v2026.9.14`), for the complete backend contract,
  with `requires_hermes: ">=0.21.3"` and an import-time guard for older loaders.
  Defensive UI fallbacks remain for copied JavaScript on older Desktop hosts.
  Releases before `v2026.8.31` lack the `--dt-primary-solid*` theme tokens, so the
  highlighted-option rule falls back to the palette's inverse
  `--theme-foreground` / `--theme-background-seed` pair. Across all 22 older
  theme/mode combinations, text stays at or above 4.748:1 and the highlighted
  row stays at or above 5.351:1 against its surface; the SDK's translucent
  `--dt-accent*` pair falls below AA in Everforest light and Solarized dark.
  Every generation also gets a 2px inset `--theme-foreground` focus outline;
  its minimum contrast against the adjacent popover surface is 5.351:1;
- A Hermes source clone containing the pinned release commits;
- Python dependencies supplied by Hermes (`fastapi`, `PyYAML` for discovery tests);
- Node.js/npm for the ESM/component checks and the pinned Playwright browser gate.

```bash
HERMES_SOURCE_REPO=/path/to/hermes-agent python -m pytest tests -q
python -m py_compile dashboard/plugin_api.py dashboard/history.py
node --check desktop/plugin.js
node --experimental-vm-modules --test tests/test_desktop_i18n.mjs
npm ci --include=dev
npm run install:chromium
npm test
```

`tests/test_select_styles.cjs` renders the plugin's CSS in Chromium against the
resolved ThemeProvider/SDK tokens captured at exact tags `v2026.8.27` (before
`--dt-primary-solid*`) and `v2026.8.31` (the first token generation). It asserts
all 11 built-in themes in light and dark mode stay visible and WCAG AA legible,
and proves the fixture reproduces the reported Everforest/Solarized failures.
Missing Playwright or Chromium is a hard failure rather than a green run with
skipped browser coverage.

Tests use synthetic protocol fixtures and do not require real provider credentials or network access. The release probe exercises real Hermes-owned refresh and persistence against temporary stores with provider HTTP replaced, not live accounts. Status/popover component tests inspect the shipped ESM; Chromium tests cover the inherited themed selectors, not packaged Electron interaction or OAuth service availability.

## Limitations

Provider quota endpoints are not standardized and may change independently of Hermes. The plugin fails closed: it displays an unavailable/stale state rather than fabricating data. `deepseekv4pro.com` currently separates its website session from inference API keys, so authenticated quota retrieval may not be available to Hermes.

## License

[MIT](LICENSE)
