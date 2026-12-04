import { z } from "zod";
import operations from "./contracts/operations.json";
import { decryptToken, encryptToken } from "../../crypto";
import { account, id, ok, register, scoped, type Collector, type AmazonConfig } from "./shared";
import { nativeSchema, nativeWire, type NativeSchema } from "./native-schema";

type Row=Record<string,any>;
type Operation={family:string;path:string;entity:string;id:string;method:string;action:string;media:string;accept:string;wrap:string;key:string;schema:NativeSchema};
export const confirmation={confirm:z.boolean().default(false).describe("Preview first; confirm only the exact change authorized by the user."),previewToken:z.string().max(16000).optional().describe("Exact preview token, valid ten minutes in this workspace and profile.")};
const snake=(s:string)=>s.replace(/[A-Z]/g,c=>`_${c.toLowerCase()}`);
const names:Record<string,string>={campaigns:"campaign",adGroups:"ad_group",ads:"ad",productAds:"product_ad",keywords:"keyword",negativeKeywords:"negative_keyword",targets:"target",negativeTargets:"negative_target",creatives:"creative",adCreatives:"ad_creative"};
const legacyMedia:Record<string,string>={keywords:"sbkeyword",negativeKeywords:"sbnegativekeyword",targets:"sbtarget",negativeTargets:"sbnegativetarget"};
const entityIds:Record<string,string>={campaigns:"campaignId",adGroups:"adGroupId",ads:"adId",productAds:"adId",keywords:"keywordId",negativeKeywords:"keywordId",targets:"targetId",negativeTargets:"targetId",creatives:"creativeId"};
const media:Record<string,string>={campaigns:"sbcampaignresource",adGroups:"sbadgroupresource",ads:"sbadresource"};
const canonical=(v:any):string=>Array.isArray(v)?`[${v.map(canonical).join(",")}]`:v&&typeof v==="object"?`{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`:JSON.stringify(v);
export async function approve(config:AmazonConfig,args:Row,change:unknown) {
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonical(change)))),b=>b.toString(16).padStart(2,"0")).join("");
  if(!args.confirm)return ok({applied:false,change,previewToken:await encryptToken(JSON.stringify({orgId:config.orgId,hash,expires:Date.now()+600000}),config.jobSigningKey),message:"Preview only. Confirm this exact authorized change. Never automatically retry creation after an uncertain response; inspect inventory first."});
  let token;try{token=JSON.parse(await decryptToken(args.previewToken??"",config.jobSigningKey));}catch{throw new Error("A valid Amazon preview token is required.");}
  if(token.orgId!==config.orgId||token.hash!==hash||!Number.isFinite(token.expires)||token.expires<Date.now())throw new Error("Amazon preview expired or the workspace, request or entity changed. Preview again.");
  return null;
}
export async function readNative(config:AmazonConfig,accountId:string,family:string,entity:string,entityId:string,adGroupId?:string):Promise<Row>{
  const {api,region,profileId}=scoped(config,accountId);const key=entityIds[entity];let row:Row|undefined;
  if(family==="sb"&&media[entity]){
    const r=await api.request<Row>(region,`/sb/v4/${entity}/list`,profileId,"POST",{[`${key}Filter`]:{include:[entityId]},maxResults:1,stateFilter:{include:["ENABLED","PAUSED","ARCHIVED"]}},"application/json",`application/vnd.${media[entity]}.v4+json`);
    row=r[entity]?.find((r:Row)=>String(r[key])===entityId);
  }else if(entity==="creatives"){
    if(!adGroupId)throw new Error("adGroupId is required to verify the Display creative's ownership.");
    const r=await api.request<Row[]>(region,`/sd/creatives?${new URLSearchParams({adGroupIdFilter:adGroupId})}`,profileId);
    row=r.find(r=>String(r.creativeId)===entityId&&String(r.adGroupId)===adGroupId);
  }else row=await api.request<Row>(region,`/${family}/${entity}/${entityId}`,profileId,"GET",undefined,"application/json",family==="sb"?`application/vnd.${legacyMedia[entity]}.v3+json`:"application/json");
  if(!row||String(row[key]??row.negativeTargetId)!==entityId)throw new Error("Entity is not accessible in the selected Amazon profile.");
  if(String(row.state).toUpperCase()==="ARCHIVED")throw new Error("Archived Amazon entities cannot be modified or receive children.");
  return row;
}
function contract(op:Operation):NativeSchema{
  const s=structuredClone(op.schema),required=new Set(s.required??[]);
  if(op.action==="update"||op.entity==="adCreatives")required.add(op.id);
  if(op.action==="create"&&op.entity!=="adCreatives"){
    if(op.entity==="campaigns")["name","budget","budgetType","state",...(op.family==="sd"?["tactic"]:[])].forEach(k=>required.add(k));
    if(op.path.startsWith("/sb/")&&!op.path.includes("/v4/")){
      ["campaignId","adGroupId",...(op.entity.toLowerCase().includes("keyword")?["keywordText","matchType"]:["expressions"])].forEach(k=>required.add(k));
    }
  }
  if(op.action==="create"&&s.properties?.state)required.add("state");
  s.required=[...required];
  if(op.action==="create"&&s.properties?.state){s.properties.state={...s.properties.state,enum:[op.family==="sb"&&op.path.includes("/v4/")?"PAUSED":"paused"]};}
  return s;
}
async function context(config:AmazonConfig,a:Row,op:Operation,p:Row){
  scoped(config,a.accountId);
  const before:Row={};let current:Row|undefined;
  if(op.action==="update"||op.entity==="adCreatives"){
    current=await readNative(config,a.accountId,op.family,op.entity==="adCreatives"?"ads":op.entity,p[op.id],a.adGroupId);
    before.entity=current;
    if(op.entity==="adCreatives"){
      const {api,region,profileId}=scoped(config,a.accountId);
      try{before.creatives=await api.request(region,"/sb/ads/creatives/list",profileId,"POST",{adId:p.adId},"application/json","application/vnd.sbAdCreativeResource.v4+json");}
      catch(e){if(!/404|No creative version found/i.test(String((e as Error)?.message??e)))throw e;before.creatives={unavailable:"Amazon has no creative version to list for this ad (manual collection ads answer 404); the ad itself is read above."};}
    }
    for(const k of ["campaignId","adGroupId"])if(k!==op.id&&p[k]&&current[k]&&String(p[k])!==String(current[k]))throw new Error("An existing entity cannot be moved to a different campaign or ad group.");
  }
  const groupId=p.adGroupId??current?.adGroupId??a.adGroupId;
  let campaignId=p.campaignId??current?.campaignId;
  if(groupId&&op.entity!=="adGroups"){
    const group=await readNative(config,a.accountId,op.family,"adGroups",String(groupId));
    if(campaignId&&String(group.campaignId)!==String(campaignId))throw new Error("Ad group does not belong to the selected campaign.");
    campaignId=group.campaignId;before.adGroup={adGroupId:group.adGroupId,campaignId:group.campaignId,state:group.state};
  }
  if(campaignId&&op.entity!=="campaigns"){
    const campaign=await readNative(config,a.accountId,op.family,"campaigns",String(campaignId));before.campaign={campaignId:campaign.campaignId,state:campaign.state};
  }
  if(op.action==="create"&&op.entity!=="campaigns"&&op.entity!=="adCreatives"&&!groupId&&!campaignId)throw new Error("A parent campaign or ad group is required.");
  if(op.action==="create"&&!op.schema.properties?.state&&op.entity!=="adCreatives"&&
    ![before.adGroup?.state,before.campaign?.state].some(s=>String(s).toUpperCase()==="PAUSED"))throw new Error("This endpoint cannot create a paused entity. Pause its parent before creation.");
  return before;
}
export function acknowledged(result:any,key:string,idKey:string):string|null{
  const body=result?.[key]??result;
  if(Array.isArray(body))return body.length===1&&["SUCCESS","200","201","202"].includes(String(body[0].code).toUpperCase())&&body[0][idKey]!==undefined?String(body[0][idKey]):null;
  if(Array.isArray(body?.success))return body.success.length===1&&!body.error?.length&&!body.errors?.length&&body.success[0][idKey]!==undefined?String(body.success[0][idKey]):null;
  const keys=result&&typeof result==="object"?Object.keys(result):[];
  const success=keys.find(k=>/SuccessResults$/.test(k)),failure=keys.find(k=>/ErrorResults$/.test(k));
  if(success&&Array.isArray(result[success])){
    const rows=result[success],errors=failure&&Array.isArray(result[failure])?result[failure]:[];
    return rows.length===1&&!errors.length&&rows[0]?.[idKey]!==undefined?String(rows[0][idKey]):null;
  }
  return null;
}
export function registerAmazonNativeManagement(c:Collector,config:AmazonConfig){
  for(const raw of operations){
    const op=raw as unknown as Operation, schema=contract(op),creative=op.entity==="adCreatives";
    const suffix=op.entity==="ads"&&op.action==="create"||creative?`_${snake(op.path.split("/").pop()!)}`:"";
    const name=`amazon_ads_${creative?"update":op.action}_${op.family}_${names[op.entity]}${suffix}`;
    register(c,name,`${creative?"Replace creative for":op.action==="create"?"Create one":"Update one"} Sponsored ${op.family==="sb"?"Brands":"Display"} ${names[op.entity].replaceAll("_"," ")}${suffix.replaceAll("_"," ")}. Native Amazon contract, single entity. Creates with a state field require PAUSED; state-less creates require a paused parent. Native brand/product eligibility and moderation apply. Preview binds current entity and parent state; confirmation can change spend. Amounts are in profile currency. No automatic retries.`,{
      ...account,payload:nativeSchema(schema).describe("Native fields for one entity, without Amazon's bulk wrapper. Integer identifiers must be decimal strings. Only documented fields are accepted."),
      ...(op.entity==="creatives"&&op.action==="update"?{adGroupId:id}:{}),...confirmation,
    },async a=>{
      const p=a.payload;
      if(op.action==="update"&&Object.keys(p).every(k=>[op.id,"campaignId","adGroupId"].includes(k)))throw new Error("Provide at least one field to change.");
      if(op.entity==="productAds"&&op.action==="create"&&[p.asin,p.sku,p.landingPageURL].filter(Boolean).length!==1)throw new Error("Provide exactly one ASIN, SKU or off-Amazon landingPageURL.");
      const before=await context(config,a,op,p),change={operation:name,accountId:a.accountId,before,proposed:p};
      const preview=await approve(config,a,change);if(preview)return preview;
      const wire=nativeWire(p,schema),body=op.wrap==="array"?[wire]:op.wrap==="key"?{[op.key]:[wire]}:wire;
      const {api,region,profileId}=scoped(config,a.accountId);
      const result=await api.request<Row>(region,op.path,profileId,op.method,body,op.media,op.accept);
      const entityId=creative&&op.wrap==="single"&&String(result.adId)===String(p.adId)&&result.creativeVersion?String(result.adId):acknowledged(result,op.key,op.id);
      return {...(!entityId?{isError:true}:{}),...ok({applied:Boolean(entityId),entityId,change,result,verified:false,message:entityId?"Amazon acknowledged the change. Read it back to verify state and creative moderation.":"Amazon did not acknowledge the complete change. Inspect inventory before any retry; a 207 response alone is not success."})};
    });
  }
  for(const family of ["sb","sd"])for(const entity of (family==="sb"?["campaigns","adGroups","ads","keywords","negativeKeywords","targets","negativeTargets"]:["campaigns","adGroups","productAds","targets","negativeTargets"])){
    const key=entityIds[entity];register(c,`amazon_ads_archive_${family}_${names[entity]}`,`Permanently archive one Sponsored ${family==="sb"?"Brands":"Display"} ${names[entity]}. Irreversible. Preview and explicit confirmation of this exact entity are required.`,{...account,entityId:id,...confirmation},async a=>{
      const before=await readNative(config,a.accountId,family,entity,a.entityId),change={operation:`archive_${family}_${entity}`,accountId:a.accountId,before,proposed:{[key]:a.entityId,state:"ARCHIVED"}};
      const preview=await approve(config,a,change);if(preview)return preview;
      const {api,region,profileId}=scoped(config,a.accountId),v4=family==="sb"&&Boolean(media[entity]);
      const result=await api.request<Row>(region,v4?`/sb/v4/${entity}/delete`:`/${family}/${entity}/${a.entityId}`,profileId,v4?"POST":"DELETE",v4?{[`${key}Filter`]:{include:[a.entityId]}}:undefined,v4?`application/vnd.${media[entity]}.v4+json`:"application/json",v4?`application/vnd.${media[entity]}.v4+json`:family==="sb"?`application/vnd.${entity==="negativeKeywords"?"sbkeywordresponse":entity==="negativeTargets"?"sbnegativetarget":legacyMedia[entity]+"response"}.v3+json`:"application/json");
      const applied=v4?acknowledged(result,entity,key)===a.entityId:String(result[key]??result.negativeTargetId)===a.entityId&&["SUCCESS","200"].includes(String(result.code).toUpperCase());
      return {...(!applied?{isError:true}:{}),...ok({applied,change,result,verified:false})};
    });
  }
}
