import { builtOnce, zodToJsonSchema } from "./json-schema";
import { sheetToolSchemas } from "@get-mcp-ads/data/sheets";
export { sheetToolSchemas };
const descriptions: Record<keyof typeof sheetToolSchemas, string> = {
  get_sheet_export_options:
    "Start here for any Google Sheets export or automatic sync request, including hourly refresh. Discover accounts, the full source reporting catalog, Google connections and plan limits. Optional source narrows the listing; include_field_details=true returns native field mappings, formats and compatibility constraints. Meta includes purchases, purchase_value, cpa and roas; purchase_event selects omni or website attribution. Never claim Sheets only supports delivery metrics. Immediately call prepare_sheet_export directly next, using the user's known choices; its compact MCP App card collects destination/refresh settings and confirms activation. Resolve missing source, accounts, metrics, dimensions and filters in the conversation, asking only for genuinely missing or ambiguous data choices. Do not substitute the host's generic questionnaire or ask again for specified metrics/frequency. Sheets exports execute in the Data backend without an assistant staying open. Only owners/admins can manage exports.",
  prepare_sheet_export:
    "Create the interactive Google Sheets export card (MCP App) from the user request. Call this tool directly so the host renders the card; do not replace it with generic questions or a Cowork/Apps Script scheduling choice. Supply a UUID request_id and the report inferred from the request. Keep report scope and filters in the conversation; the card shows them read-only and cannot choose another source/account or build filters. Resolve missing or ambiguous data choices conversationally. Period, destination or Google connection may be omitted and completed in the compact card. Prefill every known choice; do not ask the user to enter it twice. Metrics and dimensions come from get_sheet_export_options. filters are AND; filter_groups are OR groups of AND conditions, combined with filters. With date, filters apply to daily rows; omit date for native period totals per entity, then filter those totals. Ratios and reach are never summed across days. Do not silently substitute unsupported metrics, omit unsupported filters, or interpret ambiguous spend thresholds. Validate against the supported catalog; explain an unsupported request and agree on a supported alternative before preparing the export. No Google file is created until start_sheet_export. Use schedule.type=hourly when hourly refresh is requested (Team/Enterprise); period.type=today follows the selected timezone on every run. dimensions=[date,hour] requests hourly Meta/TikTok rows; it is independent of refresh frequency. For multiple sources use separate exports/tabs in the same spreadsheet: start the first reviewed export then reuse its spreadsheet ID and Google connection for the next source. Defaults to one-off only when no recurring schedule was requested.",
  open_sheet_export:
    "Show the interactive Google Sheets export card directly in the conversation. Call this tool directly, not through run_tool, when available. Open the saved Sheets export, missing choices, current revision and execution history. Renders the compact export MCP App where supported; returns the same structured configuration for text clients. No extraction is triggered. After external Google connection/file selection, reopen this export.",
  update_sheet_export:
    "Save the full revised Sheets export configuration using its current revision. Existing exports are paused after edits and must be started again explicitly. Running jobs prevent edits. Never broaden accounts or replace an existing tab unless requested. Set target.replace_existing_tab only after the user has chosen to replace that exact tab.",
  start_sheet_export:
    "Start the exact reviewed Sheets export revision with confirm=true after the user requests creation/activation. Creates or reuses its destination, verifies Google edit access, and launches the first backend job. Repeated calls for the same active revision do not create another file/job. Requires report, period and Google connection; use connect_url from open_sheet_export when needed. After success, immediately reply with the clickable spreadsheet_url and actual job status; queued does not mean data has finished loading. Continue preparing any other sources explicitly requested by the user in distinct tabs of the same spreadsheet, checking existing exports to avoid duplicates; do not activate other exports without confirmation. All values in the selected dedicated tab will be refreshed; other tabs are preserved.",
  list_sheet_exports:
    "List saved Sheets exports and their latest execution state, next run, file links and actionable errors. No source extraction. Use to identify an export before modifying, pausing or running it.",
  manage_sheet_export:
    "Pause, resume, run once or archive the selected Sheets export when requested. Requires current revision and a UUID request_id for retries. Pause/archive cancel pending executions; archive does not delete the spreadsheet. Run once does not activate a paused schedule. Native hourly/daily/weekly backend jobs continue after the conversation closes; no Cowork task or Apps Script is required.",
};
export const SHEET_TOOLS = Object.entries(sheetToolSchemas).map(
  ([name, schema]) => ({
    name,
    description: descriptions[name as keyof typeof descriptions],
    get inputSchema() { return builtOnce(this, () => zodToJsonSchema(schema, { $refStrategy: "none" })); },
    annotations: {
      readOnlyHint: [
        "get_sheet_export_options",
        "open_sheet_export",
        "list_sheet_exports",
      ].includes(name),
      destructiveHint: ["update_sheet_export", "start_sheet_export", "manage_sheet_export"].includes(name),
      idempotentHint: true,
      openWorldHint: false,
    },
  }),
);
