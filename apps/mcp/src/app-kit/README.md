# MCP Apps kit

The one foundation of the seven Get MCP Ads MCP Apps (Ads cockpit, Daily trends, Creatives,
Business review, Sheets export, Campaign launcher, Media picker), so every card in a
conversation reads as one product.

- `app-kit.css`: tokens, base, brand, controls, change, menus, range picker, loading.
- `app-kit.js`: one global, `KIT` (`logo()`, `lockup()`, `eyebrow(app, scope?, node?)`, `followed(box, name?, onShow)`, `SVG_NS`).

Apps run sandboxed under a CSP and fetch nothing, so each document carries the kit itself.
Each app's markup embeds a copy of both files at the top of its `<style>` and `<script>`.
When you change a file here, copy the change into every app so the copies stay identical.

## Writing an app's markup

An app's document is a `String.raw` template. Close its script as `</${"script"}>`: a literal
closing script tag makes the bundler ship the whole template twice (`test/worker-weight.test.ts`).

## Who owns what

The host owns the text font (`--font-sans`, `styles.css.fonts`) and the colours of text and
canvas (`--color-text-primary`, `--color-background-primary`, `--color-border-tertiary`, the
success, danger and warning inks). The brand owns the cobalt signal, the shapes, the type scale
and the |•| lockup; it ignores the host's radii and focus ring on purpose, because they are what
makes a card read as Get MCP Ads in Claude and in ChatGPT alike.

## Tokens (use the role, never a value)

| Token | Use it for | Not for |
| --- | --- | --- |
| `--fg`, `--fg-2`, `--muted` | Text: primary, secondary labels (KPI names), meta, axes and hints. `--fg-2` and `--muted` are mixed from the host's own text and canvas (78% and 62%), at least 4.5:1 on every host | Borders |
| `--bg`, `--raised`, `--pop`, `--soft`, `--soft-2`, `--skel` | Canvas, cards, popovers, tinted tracks and wells, loading | Text |
| `--hw`, `--hc`, `--div`, `--edge`, `--lift`, `--float` | The hairline (half a pixel on dense screens), dividers, a card's edge, its lift, a popover's float | The host's primary border, a grey outline |
| `--accent`, `--on-accent`, `--accent-ink`, `--accent-wash`, `--accent-ring`, `--selected` | Cobalt: the current period, selection (ticks, selected rows and tiles), focus, the one primary action, a chart's current series; text on cobalt; cobalt as text; the period band; the open control's ring; a selected row's tint | Large surfaces, categories, decoration, platforms |
| `--good`, `--bad`, `--ok-wash`, `--bad-wash` | Better and worse for the metric | Up and down, states, categories |
| `--danger`, `--warning` | A failure, something that needs a look | Better and worse |
| `--t-label` 11, `--t-xs` 12, `--t-sm` 13, `--t-md` 14, `--t-lg` 16, `--t-xl` 24, `--t-fig` 28, `--t-fig-sm` 20 | Ticks and badges; labels; body and controls; titles of cards and rows; the title of an inline card; the title of a page in full screen; KPI figures; figures in dense tiles | Literal px sizes |
| `--r-card` 12, `--r-ctl` 8, `--r-sm` 6, `--r-pill` | Cards, popovers, lists; buttons, inputs, selects, segmented tracks, thumbnails; chips, badges, small hovers; status dots, toggles and chips laid over media only | Pills for buttons |

## Parts

| Part | Classes | Notes |
| --- | --- | --- |
| Eyebrow | `.k-eyebrow` from `KIT.eyebrow("App name")`, `.k-brand`, `.k-logo` | Once per card, above its title: "|•| Get MCP Ads / App name". The mark is a signature, never an ornament |
| Buttons | `.btn` (`.primary`, `.ghost`, `.icon`, `.sm`, `.spin`) | Panel with a hairline; cobalt for the one primary action of a view. Apps with their own names (Creatives' `.ghost/.primary/.icon-btn`, Business review's `.button/.primary/.quiet`) restyle those names with the same values |
| Menu button | `.mbtn` (`.sm`, `.ghost`, `.period`) | A select or the range trigger; rings in cobalt while open |
| Checkbox | `input.check` | The selection, in cobalt |
| Radio | `input.radio` | One choice among several, in cobalt: a native radio (arrows move the choice within its name), in a label with the choice's words |
| Badge, dot | `.badge` (`data-level`), `.dot` (`data-level`) | Neutral unless danger or warning |
| Segmented control | `.seg` with buttons pressed, checked, selected or current | Track with a hairline, the choice raised |
| Change | `.d` (`data-tone`, `.arrow`, `.down`, `.wait`), `.d.pill` | Plain coloured text in tables and lines; the tinted pill on KPI tiles |
| Menus | `.pop-layer`, `.pop`, `.mlist`, `.mopt`, `.mgrp`, `.mnote` | One layer above the page; the check in cobalt |
| Range picker | `.pop.cal`, `.cal-body`, `.cal-presets` (`.cal-label`, `.cal-pre`), `.cal-main`, `.cal-head` (`.cal-end`), `.cal-months`, `.cal-grid` (`td.r-start/r-in/r-end/r-solo`, `wk0..6`, `m1`, `mz`), `.cal-foot` (`.cal-sum`) | Presets column with a cobalt dot, chips under 620px; From and To fields; cobalt ends on a cobalt wash; Cancel then Apply. Its behaviour (presets apply at once, a custom range on Apply, keyboard grid, week start of the locale) stays each app's own |
| Followed line | `.k-follow` from `KIT.followed(box, name, onShow)`, `.k-followed` on the box | Only for a second copy of a card: the host opened it for a tool that changes an object whose card is already on screen (an older tool list). One line, 44 px inline: mark, name, "Shown in the card above", Show here. Never for a card opened by the tool that creates or reopens its object, and never on a guess: without the host's `toolInfo` the card stays whole. The line reads, shares and calls nothing |
| Loading | `.sk` | Shimmers; still under reduced motion |
