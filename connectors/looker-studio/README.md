# Get MCP Ads Looker Studio connector

This connector reads the last successful, unexpired snapshot of an authorized synchronization. It never launches a source extraction while rendering a chart. The schedule controls freshness; report date controls filter the extracted period.

## Deployment

1. Create a Google Apps Script project owned by the product account.
2. Copy `Code.js` into `Code.gs` and set `API_BASE` to your Data API URL (`DATA_PUBLIC_URL` followed by `/v1/`). Enable **Show appsscript.json manifest** in project settings and replace its contents with `appsscript.json`, replacing the `example.com` hosts with your own.
3. Create a versioned **Looker Studio connector** deployment and retain its deployment ID. Connector listing and OAuth verification are separate Google processes; a private deployment is not a reviewed gallery listing.
4. Open `https://lookerstudio.google.com/datasources/create?connectorId=DEPLOYMENT_ID`.
5. Authorize the script's external HTTP permission. Enter a dedicated Data API key with `syncs:read`, `exports:read`, the report's accounts, and the schedule's destination grant.
6. Choose a synchronization that has completed at least once. Add a table with date, account, currency and spend. Compare row count and spend by currency with the API export and destination.
7. Refresh after a new schedule run, then revoke the key and verify the connector refuses its next API request. Google may retain report caches independently; revoking a key cannot recall data already downloaded to a report.

The API key is stored in Apps Script user properties through the standard KEY authentication flow. It is not a report configuration field or URL parameter. Review Looker Studio's owner/viewer credential settings before sharing reports. No advertiser credentials are passed to Apps Script.

## Limits and data semantics

- 20,000 rows per full response; larger snapshots fail explicitly. Use BigQuery's native connector for larger reporting.
- Google semantic sampling may read the first 100 rows, only when `sampleExtraction` is explicitly requested.
- Missing values remain null; zero remains numeric zero. Dates are returned as `YYYYMMDD`.
- Additive measures use SUM. Ratios and distinct-user measures have no automatic summation. Group/filter spend by currency; this connector does not convert currencies.
- Pagination stays on one export ID throughout the request, even if a newer synchronization completes.
- Reads recheck key status, current account grants and destination access. Result retention is one to seven days according to the plan.

## Verification

`pnpm test:looker` verifies full pagination, date/numeric handling, explicit size failures, schema changes, semantic sampling and credential reset using an Apps Script API harness. It does not replace a live check in Looker Studio.

Primary references: [Google connector authentication](https://developers.google.com/data-studio/connector/auth), [connector API](https://developers.google.com/data-studio/connector/reference), [manifest](https://developers.google.com/data-studio/connector/manifest).
