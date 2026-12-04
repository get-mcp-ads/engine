export function compactCatalogue<T extends {name:string}>(tools:T[]):T[] {
  const essential = new Set(["list_accounts","list_workspaces","get_capabilities","search_tools","describe_tool","run_tool","run_write_tool","search_skills","get_skill"]);
  const first = tools.filter(t => essential.has(t.name));
  return [...first,...tools.filter(t => !essential.has(t.name))].slice(0,90);
}
export const TEXT_WORKFLOWS = "This client does not advertise MCP Apps rendering. Present returned data, exact draft summaries, revision IDs and available media links in the conversation. Never claim a gallery or form is visible and never ask the user to click an invisible card. Resolve missing fields in conversation. For alerts, exports and campaign launches, show the exact proposed configuration, obtain explicit approval, then call the corresponding start/publish tool with that same revision. An approval never changes the chosen workspace, accounts, media or budget. Use the dashboard for authenticated browser-only file/account selection and return to the saved draft. Native schedules still run on Get MCP Ads after this chat closes. Do not start a replacement export or campaign when status is uncertain.";

export function clientInstructions(instructions:string,ui:boolean):string {
  if(ui)return instructions;
  return instructions
    .replaceAll("If a media picker is opened, wait for its selection handoff; do not independently select other assets from a second gallery.","Preserve the exact media IDs the user selected. Ask for missing selections in conversation or link to the dashboard.")
    .replaceAll("directly to show the complete campaign proposal/MCP App","to obtain the complete campaign proposal and summarize it in conversation")
    .replaceAll("directly to render the MCP App","to obtain the draft and summarize it in conversation")
    .replaceAll("DIRECTLY to display the compact MCP App card for destination/refresh choices","to obtain the draft; collect destination and refresh choices in conversation")
    .replaceAll("read-only in the card","part of the saved draft")
    .replaceAll("open_sheet_export reopens that card","open_sheet_export retrieves that draft and its status")
    + " " + TEXT_WORKFLOWS;
}
