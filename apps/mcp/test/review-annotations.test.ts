import { expect, it } from "vitest";
import { ALWAYS, preflight } from "../src/gateway";
const tool = (name: string) => ALWAYS.find(t => t.name === name)!;
it.each(["revise_campaign_launch","set_campaign_launch_activation","cancel_campaign_launch","disconnect_launcher_media_source","cancel_launcher_media_import","save_launcher_client_settings","save_business_client","save_business_decision","update_sheet_export","start_sheet_export","save_creative_view","delete_creative_view","save_creative_brief","delete_creative_brief","delete_creative_review","share_creative_review","revoke_creative_review_share"])("warns that %s may replace, remove or disable existing user state",name=>{
  expect(tool(name).annotations).toMatchObject({readOnlyHint:false,destructiveHint:true});
});
it("marks reconciliation as an bounded provider read with a local checkpoint write",()=>{
  expect(tool("reconcile_campaign_launch_step").annotations).toMatchObject({readOnlyHint:false,destructiveHint:false,openWorldHint:false});
});
it.each(["get_capabilities","describe_tool","search_tools","search_skills","get_skill","get_creative_brief","list_creative_reviews","open_creative_review","get_launcher_client_settings"])("does not advertise external execution for the bounded read %s",name=>{
  expect(tool(name).annotations).toMatchObject({readOnlyHint:true,destructiveHint:false,openWorldHint:false});
});
it.each(["prepare_campaign_launch","duplicate_campaign_launch","prepare_sheet_export","create_creative_review"])("keeps additive preparation %s non-destructive but not read-only",name=>{
  expect(tool(name).annotations).toMatchObject({readOnlyHint:false,destructiveHint:false});
});

it.each(["get_creative_performance","get_creative_trends","open_creative_view"])("advertises possible report job creation for %s without granting advertising writes",name=>{
 expect(tool(name).annotations).toMatchObject({readOnlyHint:false,destructiveHint:false,openWorldHint:false});
 expect(preflight(name,{orgId:"org",clerkUserId:"user",plan:"enterprise",orgCreatedAt:"2026-01-01",permission:"read",dev:false})).toBeNull();
});
