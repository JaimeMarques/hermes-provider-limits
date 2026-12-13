# Provider Limits — visual contract

This page inherits the Hermes Desktop font, theme tokens and SDK controls.
The Usage route is `/provider-limits` and the sidebar icon is `graph`.

- Start with Overview, not configuration. Align separate account rows by
  5-hour and weekly readings. Label other buckets individually, never infer
  their period. Separate amounts from percentages, and a key cap from a balance.
- Open Focus on that exact login. Keep the provider rail on wide pages and
  use the themed SDK selector on small ones. Keep plan, freshness, reset
  times, additional groups, saved resets, credits and the provider link.
  Dial arcs repeat the first two measurable windows. Text is authoritative.
- Page metrics default to Remaining. Use the same direction for each value
  and its fill. Depletion controls warning color in either direction. Avoid
  relying on color alone. Rolling refreshes are not fixed resets.
- Keep provider-level local history available even for a missing remote quota.
  Retain search, model filter, sort, page size 25 and expandable session rows.
  Only the canonical model/task table scrolls horizontally. Show token bars
  relative to the largest row on the page, not as quota percentages.
- Customize holds the master switch, live gauge preview, style, independent
  directions, visibility, aliases, and default account. Preview uses the same
  readings and gauge calculations as the footer without another quota observer.
  The preview can wrap; the live footer retains measured overflow.
- Scope CSS to the plugin. Keep keyboard focus visible. Respect reduced motion.
  Never request remote artwork. Use compact SVG identifiers with text labels.

## Verification

Run `npm run build` after editing the TypeScript or CSS. `npm test` checks the
shipped module with isolated SDK controls, real React observers and Chromium.
This does not replace a packaged Hermes Desktop test with live readings.
