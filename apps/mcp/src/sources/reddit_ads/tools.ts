import { z } from "zod";
export type ToolShape = Record<string, z.ZodTypeAny>;
import { RedditClient, row, nativeId, jobReceipt, verifyJobReceipt, type RedditConfig, type Row } from "./client";
import { REDDIT_SCHEMA, validateNative } from "./validation";
import { redditAssets } from "./gallery";
import { renamePreview } from "../../rename";
type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (a: Row) => Promise<unknown>): void };
const id = z.string().regex(/^[\w.-]{1,128}$/).refine(s => !s.includes("..")).describe("Native Reddit identifier for this entity or parent; never an ID from another selected account.");
const account = { adAccountId: id.describe("Selected Reddit ad account ID (a2_...), not the business ID.") };
const page = { limit: z.number().int().min(1).max(100).default(50), cursor: z.string().max(3000).optional() };
const confirm = z.boolean().default(false).describe("False previews locally. True applies only the explicitly authorized change.");
const reportingName = (names: string[]) => z.preprocess(
  value => typeof value === "string" ? value.toUpperCase() : value,
  z.enum(names as [string, ...string[]]),
);
const reportingFields = z.array(reportingName(REDDIT_SCHEMA.metrics)).min(1).max(100)
  .describe("Native Reddit field names, e.g. IMPRESSIONS, CLICKS, SPEND, CONVERSION_SIGN_UP_CLICKS, CONVERSION_SIGN_UP_VIEWS. Use reddit_get_reporting_schema for supported fields; never guess names. Lowercase spellings are accepted.");
const reportingBreakdowns = z.array(reportingName(REDDIT_SCHEMA.breakdowns)).max(3).default([])
  .describe("Native breakdowns, e.g. CAMPAIGN_ID, AD_GROUP_ID or AD_ID. Lowercase spellings are accepted. API compatibility constraints still apply.");
const native = z.record(z.string(), z.unknown()).describe("Native Reddit fields. Read reddit_get_write_schema first. Microcurrency budgets; partial nested objects replace that object.");
export const redditOutput = (data: unknown, isError = false) => ({ ...(isError ? { isError: true } : {}), content: [{type:"text" as const,text:JSON.stringify(data,null,2)}] });
const GUIDE = {
  state: "live", documentation: REDDIT_SCHEMA.source, schemaCheckedAt: REDDIT_SCHEMA.checkedAt,
  discovery: "get_capabilities(platform=reddit_ads) lists every implemented tool. Missing from initial tools/list means deferred, not unsupported. Use describe_tool, then run_tool (reads) or run_write_tool (changes).",
  writes: "All writes preview unless confirm:true. Campaigns/ad groups/ads are created PAUSED. Updates can pause, reactivate or archive with explicit confirmation; never activate in a no-spend test. Campaigns, ad groups and ads are deleted only by reddit_delete_campaign, reddit_delete_ad_group and reddit_delete_ad (configured_status DELETED, explicit confirmation). No billing tools. Nested object updates replace that object: read current targeting first.",
  scope: "Campaigns, ad groups, ads, configured targeting, creative asset import, structured image/video/carousel/text posts, lead forms, saved/custom audience configuration, catalogs/products/product sets and reporting. Provider permissions, asset requirements and account eligibility still apply.",
  liveValidation: "2026-09-11: paused image, video, carousel, text, static catalog and Max template ad chains; campaign/group configuration, rename, budget and targeting; image/video/headline import; saved audience and empty customer list; lead-form and catalog/product configuration; empty reports. See the private QA report for the exact objective/format matrix and remaining prerequisites. Purchase optimization, real audience matching and delivery/performance are not validated by paused or empty-account tests.",
  prerequisites: { apps: "Own app/store ID and attribution setup", catalogs: "Own product catalog, products and event sources", max: "AUTOMATED campaign/group and DYNAMIC_CREATIVE_AD_TEMPLATE ad; at least 3 headlines and 2 media, plus objective requirements", conversions: "Accessible pixel and eligible events", audiences: "Empty list creation does not establish matching, lookalike or targetability; real consented seed/activity required" },
  limitations: "No genuine sandbox identified. Customer-list member uploads, event injection, lead/person downloads, product feeds, billing and deletes beyond campaigns, ad groups and ads are intentionally not exposed. Account discovery currently covers owned ad accounts; partner-shared discovery is not yet supported. APIs and objectives may evolve; upcoming objective migration starts 2026-09-21. Reddit sunsets onsite lead-form creation on 2026-09-21 and pauses ads using onsite forms on 2026-09-30; use website forms with Pixel/CAPI for future lead campaigns.",
};
function register(collector: Collector, name: string, description: string, shape: ToolShape, fn: (a: Row) => Promise<unknown>) {
  collector.tool(name, description, shape, async raw => {
    try { return redditOutput(await fn(z.object(shape).strict().parse(raw, { reportInput: true }))); }
    catch (error) {
      const message = name === "reddit_get_insights" && error instanceof z.ZodError ? error.issues.slice(0,8).map(issue =>
        `${issue.path.join(".")}: ${issue.code === "invalid_value" ? `Unknown value ${JSON.stringify(issue.input)}. Read reddit_get_reporting_schema for supported metric and breakdown names.` : issue.message}`
      ).join("; ") : error instanceof Error ? error.message : "Reddit request failed";
      const status = (error as { status?: unknown }).status;
      const refused = typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429;
      return redditOutput({error:message, ...(refused ? { code: status, applied: false, outcome: "rejected" } : {}), noAutomaticRetry:"Reconcile uncertain writes before retrying. A successful preview is not provider validation."},true);
    }
  });
}
const fold = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export function targetingPage(body: Row, a: Row) {
  const all = Array.isArray(body.data) ? body.data.map(row) : [];
  const query = fold(a.query).trim();
  const matches = query ? all.filter(item => fold(item.name).includes(query) || [item.id, item.country, item.region, item.dma, item.metro, item.city].some(v => typeof v === "string" && fold(v) === query)) : all;
  const cursor = a.cursor === undefined ? "0" : String(a.cursor);
  if (!/^\d{1,6}$/.test(cursor)) throw new Error("Invalid cursor: pass next_cursor from the previous page.");
  const offset = Number(cursor), limit = Number(a.limit);
  const data = matches.slice(offset, offset + limit), next = offset + limit < matches.length ? String(offset + limit) : null;
  return { data, next_cursor: next, truncated: Boolean(next), total_matching: matches.length, total_listed: all.length,
    ...(query ? { query: a.query } : {}), ...(row(body.pagination).next_url ? { partial: true, note: "Reddit marked its own list as continued; only its first page was searched." } : {}) };
}
const readKinds = { campaigns:"campaign", ad_groups:"ad_group", ads:"ad", saved_audiences:"saved_audience", custom_audiences:"custom_audience", lead_gen_forms:"lead_form" } as const;
export function registerRedditTools(collector: Collector, config: RedditConfig) {
  const api = new RedditClient(config);
  const add = (name:string, description:string, shape:ToolShape, fn:(a:Row)=>Promise<unknown>) => register(collector,`reddit_${name}`,description,shape,fn);
  add("get_setup_guide","Complete Reddit connector coverage, prerequisites and live-validation limits. Do not infer unavailable capabilities from the initial short tool list.",{},async()=>GUIDE);
  add("get_write_schema","Exact pinned native schemas for Reddit creation and edits, including targeting and all implemented campaign/ad formats. Provider acceptance is separate from local schema validation.",{operation:z.enum(Object.keys(REDDIT_SCHEMA.operations) as [string,...string[]])},async a=>({...REDDIT_SCHEMA.operations[String(a.operation)],source:REDDIT_SCHEMA.source,checkedAt:REDDIT_SCHEMA.checkedAt,blockedFields:["funding_instrument_id","effective_status"],createStatus:"PAUSED",nestedEdits:"Read first; nested objects are replaced."}));
  add("get_reporting_schema","Reddit metric and dimension inventory; configured targeting is read with reddit_get_targeting, not inferred from reporting.",{},async()=>({metrics:REDDIT_SCHEMA.metrics,breakdowns:REDDIT_SCHEMA.breakdowns,source:REDDIT_SCHEMA.source,notes:"SPEND is microcurrency; do not assume other monetary fields use the same scale. Metric/breakdown combinations remain subject to API compatibility and privacy thresholds."}));
  add("health_check","Read the selected Reddit account, currency and timezone; API access is not proof of delivery or full objective eligibility.",account,async a=>({account:await api.account(String(a.adAccountId)),mode:"real account unless provider explicitly marks it test",guide:GUIDE}));
  for (const [plural,singular] of Object.entries(readKinds)) {
    add(`get_${plural}`,`Read Reddit ${plural}, including native configuration and configured/effective status. Pagination returns an opaque cursor; all pages require explicit continuation.`,{...account,...page},async a=>api.list(`/ad_accounts/${a.adAccountId}/${plural}`,Number(a.limit),a.cursor as string|undefined));
    add(`get_${singular}`,`Read one Reddit ${singular}; verify it belongs to the selected ad account.`,{...account,id},async a=>api.entity(plural,String(a.id),String(a.adAccountId)));
  }
  add("get_targeting","Read actual ad-group targeting: inclusions, exclusions, geo, age/gender, languages, interests, communities, keywords, devices and audience IDs. This is configuration, not delivery demographics.",{...account,adGroupId:id},async a=>{const group=await api.entity("ad_groups",String(a.adGroupId),String(a.adAccountId));return {ad_group_id:group.id,targeting:group.targeting,saved_audience_id:group.saved_audience_id,configured_status:group.configured_status};});
  add("get_targeting_options","Discover valid native targeting values. query searches communities on Reddit and filters every other list by name (accents and case ignored), e.g. kind geolocations, country PT, query Lisbon. Every list is paged: limit (up to 100) and next_cursor; results stay bounded.",{...account,kind:z.enum(["geolocations","languages","interests","devices","carriers","communities"]),query:z.string().max(100).optional(),country:z.string().regex(/^[A-Z]{2}$/).optional(),...page},async a=>{
    if(a.kind==="communities")return api.list(`/targeting/communities/search?query=${encodeURIComponent(String(a.query??""))}`,Number(a.limit),a.cursor as string|undefined);
    return targetingPage(await api.request(`/targeting/${a.kind}${a.country?`?country=${a.country}`:""}`),a);
  });
  add("get_funding_instruments","List the payment methods (funding instruments) of the selected Reddit ad account: id, name, currency, credit_limit, billable_amount, is_servable, reasons_not_servable, authorize_status. A campaign is billed to one through funding_instrument_id on reddit_create_campaign or reddit_update_campaign; without one, reddit_create_campaign attaches the account's default.",{...account,...page},async a=>api.list(`/ad_accounts/${a.adAccountId}/funding_instruments`,Number(a.limit),a.cursor as string|undefined));
  for (const kind of ["profiles","pixels"] as const) add(`get_${kind}`,`List ${kind} accessible to the selected Reddit ad account.`,{...account,...page},async a=>api.list(`/ad_accounts/${a.adAccountId}/${kind}`,Number(a.limit),a.cursor as string|undefined));
  add("get_insights","Native Reddit reporting with metrics and entity/audience breakdowns, explicit UTC dates and pagination. Reddit counts UTC days and includes the whole day of endsAt: days D1 to D2 end at D2T00:00:00Z; one day needs the DATE breakdown. Empty results validate transport only. Reported audience demographics differ from configured targeting.",{...account,startsAt:z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/),endsAt:z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/),fields:reportingFields,breakdowns:reportingBreakdowns,filter:z.string().max(1000).optional(),...page},async a=>{
    const start=Date.parse(String(a.startsAt)),end=Date.parse(String(a.endsAt));
    if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end||new Date(start).toISOString().replace(".000Z","Z")!==a.startsAt||new Date(end).toISOString().replace(".000Z","Z")!==a.endsAt)throw new Error("Use a valid ascending UTC date range.");
    if((a.fields as string[]).some(f=>!REDDIT_SCHEMA.metrics.includes(f))||(a.breakdowns as string[]).some(f=>!REDDIT_SCHEMA.breakdowns.includes(f)))throw new Error("Unknown metric or breakdown; read reddit_get_reporting_schema.");
    if((a.breakdowns as string[]).includes("HOUR")&&end-start>7*86400000)throw new Error("Hourly reports are limited to 7 days.");
    const query=new URLSearchParams({"page.size":String(a.limit),...(a.cursor?{"page.token":String(a.cursor)}:{})});
    const report=await api.request(`/ad_accounts/${a.adAccountId}/reports?${query}`,"POST",{starts_at:a.startsAt,ends_at:a.endsAt,fields:a.fields,breakdowns:a.breakdowns,...(a.filter?{filter:a.filter}:{})});
    const metrics=row(report.data).metrics;if(!Array.isArray(metrics))throw new Error("Invalid Reddit report response.");
    const next=row(report.pagination).next_url;let cursor:string|null=null;
    if(next){const u=new URL(String(next));if(u.origin!=="https://ads-api.reddit.com"||u.pathname!==`/api/v3/ad_accounts/${a.adAccountId}/reports`||u.username||u.password||u.hash)throw new Error("Unsafe report pagination.");cursor=u.searchParams.get("page.token")??u.searchParams.get("page_token");if(!cursor)throw new Error("Missing report cursor.");}
    return {rows:metrics,next_cursor:cursor,truncated:Boolean(next),units:"SPEND is microcurrency. Other fields retain native Reddit units; consult their schema before conversion.",range:{starts_at:a.startsAt,ends_at:a.endsAt},metrics_updated_at:row(report.data).metrics_updated_at};
  });
  add("get_creative_assets","List the selected Reddit profile's asset library; unused files are not necessarily ads.",{...account,profileId:id,...page},async a=>{await api.profile(String(a.profileId),String(a.adAccountId));return api.list(`/profiles/${a.profileId}/creative_assets`,Number(a.limit),a.cursor as string|undefined);});
  add("get_posts","List advertising structured posts for a profile attached to this account. Returns native image/video/carousel/text configuration.",{...account,profileId:id,...page},async a=>{await api.profile(String(a.profileId),String(a.adAccountId));return api.list(`/profiles/${a.profileId}/structured_posts`,Number(a.limit),a.cursor as string|undefined);});
  add("get_post","Read an ad structured post after profile ownership verification.",{...account,id},async a=>api.entity("structured_posts",String(a.id),String(a.adAccountId)));
  add("get_asset_uploads","Poll processing of creative imports through the selected profile; ACTIVE is media-ready, not advertising delivery.",{...account,profileId:id,uploadIds:z.array(id).min(1).max(50)},async a=>{await api.profile(String(a.profileId),String(a.adAccountId));return api.request(`/profiles/${a.profileId}/creative_assets/uploads?id=${encodeURIComponent((a.uploadIds as string[]).join(","))}`);});
  add("get_post_job","Poll a previously created structured post using its signed job receipt. Does not accept arbitrary job IDs from another account.",{...account,receipt:z.string().max(3000)},async a=>{const scope=await verifyJobReceipt(config,String(a.receipt),String(a.adAccountId));await api.profile(String(scope.profile),String(a.adAccountId));const job=row((await api.request(`/structured_posts/jobs/${nativeId(scope.job)}`)).data);if(job.post_id)await api.entity("structured_posts",String(job.post_id),String(a.adAccountId));return job;});
  add("list_ad_creatives","Resolve ad-linked image/video/carousel assets with explicit coverage. A video cover does not establish its motion/audio; use full media when available.",{...account,adIds:z.array(id).min(1).max(20).optional(),...page},async a=>{
    const page = a.adIds ? null : await api.list(`/ad_accounts/${a.adAccountId}/ads`,Math.min(Number(a.limit),20),a.cursor as string|undefined);
    const ads=a.adIds?await Promise.all((a.adIds as string[]).map(x=>api.entity("ads",x,String(a.adAccountId)))):page!.data;
    const result=await redditAssets(api,String(a.adAccountId),ads);
    if(page?.truncated)result.warnings.push("More ads available; continue with next_cursor. This gallery is not the complete account.");
    return {...result,next_cursor:page?.next_cursor??null,coverage:{...result.coverage,partial:result.coverage.partial||Boolean(page?.truncated)}};
  });
  add("get_catalogs","Read product catalogs of the business owning the selected ad account.",{...account,...page},async a=>{const acct=await api.account(String(a.adAccountId));return api.list(`/businesses/${nativeId(acct.business_id)}/product_catalogs`,Number(a.limit),a.cursor as string|undefined);});
  for(const child of ["products","product_sets","catalog_imports"] as const)add(`get_${child}`,`Read ${child} from an owned Reddit catalog.`,{...account,catalogId:id,...page},async a=>{await api.entity("product_catalogs",String(a.catalogId),String(a.adAccountId));return api.list(`/product_catalogs/${a.catalogId}/${child}`,Number(a.limit),a.cursor as string|undefined);});
}

export async function defaultFunding(api:RedditClient,accountId:string):Promise<{id:string;reason:string}|null>{
  const servable=(await api.all(`/ad_accounts/${nativeId(accountId)}/funding_instruments`)).filter(f=>typeof f.id==="string"&&f.is_servable!==false);
  if(servable.length===1)return {id:String(servable[0].id),reason:"the account's only servable payment method"};
  if(!servable.length)return null;
  const uses=new Map<string,number>(servable.map(f=>[String(f.id),0]));
  for(const c of await api.all(`/ad_accounts/${nativeId(accountId)}/campaigns`)){const f=String(c.funding_instrument_id??"");if(uses.has(f))uses.set(f,uses.get(f)!+1);}
  const ranked=[...uses].sort((x,y)=>y[1]-x[1]);
  if(!ranked[0][1]||ranked[1]?.[1]===ranked[0][1])return null;
  return {id:ranked[0][0],reason:`the servable payment method of ${ranked[0][1]} of the account's campaigns`};
}
async function references(api:RedditClient,value:unknown,accountId:string):Promise<void>{
  if(Array.isArray(value)){for(const item of value)await references(api,item,accountId);return;}
  if(!value||typeof value!=="object")return;
  const kinds:Record<string,string>={campaign_id:"campaigns",ad_group_id:"ad_groups",post_id:"structured_posts",saved_audience_id:"saved_audiences",product_set_id:"product_sets",lead_gen_form_id:"lead_gen_forms"};
  for(const [key,v]of Object.entries(row(value))){
    if(kinds[key]&&v)await api.entity(kinds[key],String(v),accountId);
    if(key==="profile_id"&&v)await api.profile(String(v),accountId);
    if(key==="funding_instrument_id"&&v&&!(await api.all(`/ad_accounts/${nativeId(accountId)}/funding_instruments`)).some(f=>f.id===v))throw Object.assign(new Error("This funding instrument is not a payment method of the selected Reddit account; read reddit_get_funding_instruments."),{status:422});
    if(["custom_audience_ids","excluded_custom_audience_ids"].includes(key)&&Array.isArray(v))for(const aid of v)await api.entity("custom_audiences",String(aid),accountId);
    if(key==="campaign_ids" && Array.isArray(v))for(const campaign of v)await api.entity("campaigns",String(campaign),accountId);
    if(key==="pixel_ids" && Array.isArray(v)){const pixels=await api.all(`/ad_accounts/${accountId}/pixels`);if(v.some(id=>!pixels.some(p=>p.id===id)))throw new Error("Pixel is not available to this Reddit account.");}
    if(["conversion_pixel_id","pixel_id"].includes(key)&&v&&!(await api.all(`/ad_accounts/${accountId}/pixels`)).some(p=>p.id===v))throw new Error("Pixel is not available to this Reddit account.");
    if(key==="asset_identifiers"||key==="thumbnail_asset_identifiers"){if(Array.isArray(v))for(const asset of v){const aid=typeof asset==="string"?asset:row(asset).id;if(aid)await api.entity("creative_assets",String(aid),accountId);}}
    await references(api,v,accountId);
  }
}
export function registerRedditWrites(collector:Collector,config:RedditConfig){
 const api=new RedditClient(config);
 const add=(name:string,description:string,shape:ToolShape,fn:(a:Row)=>Promise<unknown>)=>register(collector,`reddit_${name}`,description,shape,fn);
 const writes=[
  ["campaign","campaigns"],["ad_group","ad_groups"],["ad","ads"],["saved_audience","saved_audiences"],["custom_audience","custom_audiences"],["lead_form","lead_gen_forms"],
 ] as const;
 for(const [kind,plural]of writes)for(const action of ["create","update"] as const){
  const operation=`${kind}_${action}`;if(!REDDIT_SCHEMA.operations[operation]||operation==="lead_form_create")continue;
  add(`${action}_${kind}`,`${action} Reddit ${kind} with native fields, including supported objectives/formats. Preview by default; creations of campaigns/groups/ads are always PAUSED. Read reddit_get_write_schema(operation=${operation}) and current configuration before edits.`,{...account,...(action==="update"?{id}:{}),data:native,confirm},async a=>{
   const payload={...row(a.data)};
   if(["campaign","ad_group","ad"].includes(kind)){
    if(action==="create"){if(payload.configured_status&&payload.configured_status!=="PAUSED")throw new Error("Create Reddit advertising objects PAUSED only.");payload.configured_status="PAUSED";if(kind==="ad_group"&&payload.start_time==null)payload.start_time=new Date().toISOString();}
    else if(payload.configured_status&&!['PAUSED','ACTIVE','ARCHIVED'].includes(String(payload.configured_status)))throw new Error(`Updates set PAUSED, ACTIVE or ARCHIVED only. To delete, use reddit_delete_${kind} (explicit, confirmed).`);
   }
   const data=validateNative(operation,payload) as Row;
   const path=action==="create"?`/ad_accounts/${a.adAccountId}/${plural}`:`/${plural}/${a.id}`;
   const unfunded=operation==="campaign_create"&&!("funding_instrument_id" in data);
   if(!a.confirm)return {preview:true,method:action==="create"?"POST":"PATCH",path,data,ownership:"Checked only when confirmed; this preview made no provider request",providerValidation:false,...(unfunded?{funding_instrument:"Not set: on confirm the account's default payment method is attached (its only servable one, else the one most of its campaigns use). Pass funding_instrument_id to choose; read reddit_get_funding_instruments."}:{})};
   if(action==="update")await api.entity(plural,String(a.id),String(a.adAccountId));
   const funding=unfunded?await defaultFunding(api,String(a.adAccountId)):undefined;
   if(funding)data.funding_instrument_id=funding.id;
   await references(api,data,String(a.adAccountId));
   const result=await api.request(path,action==="create"?"POST":"PATCH",data);
   if(!unfunded)return result;
   return {...result,funding_instrument:funding?{id:funding.id,chosen:`Billed to ${funding.reason}.`}:{id:null,note:"No default payment method: the account has no servable funding instrument, or several used equally. Set one with reddit_update_campaign funding_instrument_id (read reddit_get_funding_instruments) or in Reddit Ads Manager; the campaign will not deliver without it."}};
  });
 }
 for(const [name,operation,parent,collection]of [
  ["upload_creative_assets","asset_upload","profile","creative_assets/uploads"],
  ["create_post","post_create","profile","structured_posts/jobs"],
  ["create_catalog","catalog_create","business","product_catalogs"],
  ["create_product_set","product_set_create","catalog","product_sets"],
  ["upsert_products","products_upsert","catalog","products/batch_upsert"],
 ] as const)add(name,`Reddit ${name.replaceAll('_',' ')} using the native schema ${operation}. Preview first. Imports are asynchronous; poll the returned handles. Does not activate ads.`,{...account,parentId:id,data:operation==="asset_upload"||operation==="products_upsert"?z.array(native).min(1).max(operation==="asset_upload"?50:100).describe("Native item records; read the matching Reddit write schema before previewing."):native,confirm},async a=>{
  const data=validateNative(operation,a.data);const parentPath=parent==="profile"?"profiles":parent==="business"?"businesses":"product_catalogs";
  const path=`/${parentPath}/${a.parentId}/${collection}`;
  if(!a.confirm)return {preview:true,method:"POST",path,data,providerValidation:false};
  if(operation==="post_create"&&!config.jobSigningKey)throw new Error("Job signing key unavailable; no post created.");
  if(parent==="profile")await api.profile(String(a.parentId),String(a.adAccountId));
  else if(parent==="business")await api.business(String(a.parentId),String(a.adAccountId));
  else await api.entity("product_catalogs",String(a.parentId),String(a.adAccountId));
  await references(api,data,String(a.adAccountId));
  const result=await api.request(path,"POST",data);
  if(operation==="post_create")return {...result,receipt:await jobReceipt(config,{account:a.adAccountId,profile:a.parentId,job:nativeId(row(result.data).id),expires:Date.now()+7*86400000})};
  return result;
 });
 for(const [level,plural,param]of [["campaign","campaigns","campaignId"],["ad_group","ad_groups","adGroupId"],["ad","ads","adId"]]as const)add(`delete_${level}`,`Delete one Reddit ${level.replace("_"," ")} of the selected account (configured_status DELETED). Reddit offers no restore; pausing (reddit_update_${level} configured_status PAUSED) is the reversible choice.${level==="campaign"?" Reddit deletes a campaign only once it has been ARCHIVED for three hours: archive it first with reddit_update_campaign configured_status ARCHIVED.":` Reddit refuses to delete an ${level.replace("_"," ")} changed in the last three hours.`} Ownership is read first. Preview by default; apply only after the person explicitly asked for this deletion. Never part of a Launcher flow.`,{...account,[param]:id,confirm},async a=>{
  const data=validateNative(`${level}_update`,{configured_status:"DELETED"}),path=`/${plural}/${a[param]}`;
  const current=await api.entity(plural,String(a[param]),String(a.adAccountId));
  if(current.configured_status==="DELETED")throw Object.assign(new Error(`This Reddit ${level.replace("_"," ")} is already DELETED. Nothing was sent.`),{status:409});
  if(level==="campaign"&&current.configured_status!=="ARCHIVED")throw Object.assign(new Error(`Reddit deletes a campaign only once it has been ARCHIVED for three hours; this one is ${current.configured_status??"not archived"}. Archive it first with reddit_update_campaign (data.configured_status ARCHIVED, confirmed), then delete it three hours later. Nothing was sent.`),{status:409});
  const changed=Date.parse(String(current.modified_at??"")),wait=Number.isFinite(changed)?changed+3*3600_000-Date.now():0;
  if(wait>0)throw Object.assign(new Error(`Reddit deletes a ${level.replace("_"," ")} only three hours after its last change; this one changed at ${new Date(changed).toISOString()}, so it can be deleted from ${new Date(changed+3*3600_000).toISOString()}. Nothing was sent.`),{status:409});
  const summary={id:current.id,name:current.name??null,configured_status:current.configured_status??null};
  if(!a.confirm)return {preview:true,method:"PATCH",path,data,deletes:summary,permanent:true,providerValidation:false,message:"Preview only. Ask the person to confirm this exact deletion, then repeat with confirm:true."};
  const result=await api.request(path,"PATCH",data);
  return {applied:true,deleted:summary,result,verification:{confirmed:row(result.data).configured_status==="DELETED",source:"Reddit PATCH response"}};
 });
 const name=z.string().trim().min(3).max(500).describe("New name, 3 to 500 characters. This is the only thing the call changes.");
 for(const [level,plural,param]of [["campaign","campaigns","campaignId"],["ad_group","ad_groups","adGroupId"],["ad","ads","adId"]]as const)add(`rename_${level}`,`Rename one Reddit ${level.replace("_"," ")}. The name is the only thing that changes. Previews by default.`,{...account,[param]:id,name,confirm},async a=>{
  if(!a.confirm)return renamePreview(`reddit_rename_${level}`,String(a[param]),String(a.name));
  await api.entity(plural,String(a[param]),String(a.adAccountId));
  return api.request(`/${plural}/${a[param]}`,"PATCH",{name:a.name});
 });
 add("rename_ad_account","Rename the selected Reddit ad account. The name is the only thing that changes. Previews by default.",{...account,name,confirm},async a=>{
  if(!a.confirm)return renamePreview("reddit_rename_ad_account",String(a.adAccountId),String(a.name));
  await api.account(String(a.adAccountId));
  return api.request(`/ad_accounts/${nativeId(String(a.adAccountId))}`,"PATCH",{name:a.name});
 });
 for(const [kind,collection]of [["post","structured_posts"],["asset","creative_assets"],["catalog","product_catalogs"],["product_set","product_sets"]]as const)add(`update_${kind}`,`Update supported Reddit ${kind} fields; preview by default. Read reddit_get_write_schema(operation=${kind}_update).`,{...account,id,data:native,confirm},async a=>{
  const data=validateNative(`${kind}_update`,a.data),path=`/${collection}/${a.id}`;
  if(!a.confirm)return {preview:true,method:"PATCH",path,data,providerValidation:false};
  await api.entity(collection,String(a.id),String(a.adAccountId));await references(api,data,String(a.adAccountId));return api.request(path,"PATCH",data);
 });
}
