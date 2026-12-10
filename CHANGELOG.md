# Changelog

Each release follows the hosted product. The commit list of a release says what each change does for the user.

## 0.4.0 - 2026-12-10 - Meta product sets, TikTok Smart+ and personal access tokens

- Browse the products of a Meta product set in an interactive card, with product images served through signed links.
- Report Meta product performance per product, brand or category, read from Meta's CSV exports.
- Build TikTok conversions campaigns from a media plan as Smart+, before TikTok closes the classic flow on 2027-01-01.
- Explain ChatGPT Ads bids as target costs and say how to fix a rejected ad.
- Preview existing ChatGPT Ads ads in the `open_ad_preview` card.
- Report Search Console performance in Google's generative AI features.
- Connect clients without OAuth using personal access tokens, including read-only tokens.

## 0.3.0 - 2026-12-09 - AppsFlyer, faster tool calls and a destinations alert

- Connect AppsFlyer and read its app reports from the assistant, the cockpit and business reviews. New migration: 0097.
- Answer tool calls faster with concurrent provider reads, a Google token cache and deferred bookkeeping.
- Start the MCP Worker faster by building tool schemas on first use.
- Cap a report's wait for client memory at 1.5 s, and give database queries a 10 s limit (30 s for background work).
- Watch landing pages and UTM parameters with a scheduled destinations alert.
- Sum X account alert metrics from every campaign active in the window.
- Write every name read into the naming audit sheet.

## 0.2.0 - 2026-12-07 - Ad previews, Slack and Teams alerts, monthly budgets

- Preview created Meta, TikTok, Pinterest and Performance Max ads in the Launcher card, drawn from their own assets when the platform page cannot be framed.
- Open the preview of any existing ad with `open_ad_preview`, including Meta carousels, catalog and collection ads per placement.
- Post alerts to Slack or Teams, email them to the workspace members they name, and audit campaign names on a schedule.
- Save a monthly budget for a group of campaigns, date budgets and revenue targets to a month, and link a media plan sheet refreshed every hour. New migrations: 0092 to 0096.
- Audit ad landing pages and UTM parameters, and tag direct launches with the client's UTM template.
- Connect app event sources to a catalog, and order an organisation's source logins by when they were connected.

## 0.1.0 - 2026-12-04 - First public release

- The Get MCP Ads engine as open source under the AGPL v3: the MCP server, the data API, the dashboard and the database schema, with built-in owner sign-in.
