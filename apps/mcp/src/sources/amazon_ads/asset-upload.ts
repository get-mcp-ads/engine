import { z } from "zod";
import { decryptToken, encryptToken } from "../../crypto";
import { account, ok, register, scoped, type AmazonConfig, type Collector } from "./shared";
import { approve, confirmation } from "./native-management";
import { amazonAssetId } from "./assets";
const nativeUpload=(raw:string)=>{
  const u=new URL(raw);if(u.protocol!=="https:"||u.username||u.password||u.port||!/(^|\.)s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(u.hostname))throw new Error("Amazon returned an unsupported upload host.");return raw;
};
export function registerAmazonAssetUploads(c:Collector,config:AmazonConfig){
  register(c,"amazon_ads_prepare_asset_upload","Prepare an Amazon image/video upload for this profile. After preview/confirmation, returns a short-lived native S3 URL. PUT the file bytes to that exact URL without Amazon bearer credentials, with the returned content type, then call register_uploaded_asset with uploadToken. This does not create or activate an ad.",{
    ...account,fileName:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._ -]{0,180}\.(png|jpg|jpeg|mp4|mov)$/i).describe("File name including a supported image or video extension."),contentType:z.enum(["image/png","image/jpeg","video/mp4","video/quicktime"]).describe("Actual MIME type of the bytes that will be uploaded."),...confirmation,
  },async a=>{
    const {api,region,profileId}=scoped(config,a.accountId);
    const ext=a.fileName.split(".").pop().toLowerCase(),expected:Record<string,string>={png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",mp4:"video/mp4",mov:"video/quicktime"};
    if(expected[ext]!==a.contentType)throw new Error("File extension and contentType must agree.");
    const preview=await approve(config,a,{operation:"prepare_asset_upload",accountId:a.accountId,fileName:a.fileName,contentType:a.contentType});if(preview)return preview;
    const result=await api.request<{url:string}>(region,"/assets/upload",profileId,"POST",{fileName:a.fileName},"application/json","application/vnd.creativeassetsuploadresponse.v3+json");
    const url=nativeUpload(result.url),expires=Date.now()+15*60000;
    const uploadToken=await encryptToken(JSON.stringify({orgId:config.orgId,accountId:a.accountId,url,expires,contentType:a.contentType,assetType:a.contentType.startsWith("video/")?"VIDEO":"IMAGE"}),config.jobSigningKey);
    return ok({accountId:a.accountId,uploadUrl:url,method:"PUT",headers:{"content-type":a.contentType},uploadToken,tokenExpiresAt:new Date(expires).toISOString(),nextAction:{tool:"amazon_ads_register_uploaded_asset"},message:"Upload bytes first. Never forward bearer credentials to S3. Registration does not establish ad eligibility."});
  });
  register(c,"amazon_ads_upload_asset_bytes","Upload supplied image/video bytes to the native S3 URL bound to the opaque uploadToken from prepare_asset_upload. No bearer credentials are sent to S3. Preview/confirmation binds the byte digest. Register the asset afterwards; this does not create an ad.",{
    ...account,uploadToken:z.string().min(1).max(16000).describe("Opaque workspace/profile-bound upload token returned by prepare_asset_upload."),bytesBase64:z.string().min(4).max(22_369_624).regex(/^[A-Za-z0-9+/]+={0,2}$/).describe("Exact image/video bytes encoded as base64, up to 16 MiB."),...confirmation,
  },async a=>{
    scoped(config,a.accountId);let job;
    try{job=JSON.parse(await decryptToken(a.uploadToken,config.jobSigningKey));}catch{throw new Error("Invalid Amazon upload token.");}
    if(job.orgId!==config.orgId||job.accountId!==a.accountId||!Number.isFinite(job.expires)||job.expires<Date.now()||!['image/png','image/jpeg','video/mp4','video/quicktime'].includes(job.contentType))throw new Error("Upload token expired or belongs to another workspace/profile. Prepare a new upload.");
    const bytes=Uint8Array.from(atob(a.bytesBase64),c=>c.charCodeAt(0));if(!bytes.length||bytes.length>16*1024*1024)throw new Error("Upload exceeds 16 MiB.");
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    const preview=await approve(config,a,{operation:'upload_asset_bytes',accountId:a.accountId,uploadToken:a.uploadToken,byteLength:bytes.length,digest});if(preview)return preview;
    const response=await fetch(nativeUpload(job.url),{method:'PUT',redirect:'manual',headers:{'content-type':job.contentType},body:bytes,signal:AbortSignal.timeout(45000)});
    if(!response.ok)throw new Error(`Amazon media upload returned HTTP ${response.status}. Reconcile before retrying.`);
    await response.body?.cancel();return ok({applied:true,uploadToken:a.uploadToken,byteLength:bytes.length,digest,nextAction:{tool:'amazon_ads_register_uploaded_asset'}});
  });
  register(c,"amazon_ads_register_uploaded_asset","Register bytes already uploaded to the Amazon URL from prepare_asset_upload. Binds the source URL to the workspace/profile; arbitrary URLs are not accepted. Preview then confirm. Returns native assetId, versionId and specification failures. Images/videos remain subject to placement requirements and moderation.",{
    ...account,uploadToken:z.string().min(1).max(16000).describe("Opaque profile-bound token from prepare_asset_upload after successful byte upload."),name:z.string().trim().min(1).max(128),tags:z.array(z.string().min(1).max(100)).max(20).optional().describe("Optional searchable library tags."),asins:z.array(z.string().regex(/^[A-Z0-9]{10}$/)).min(1).max(100).optional().describe("Optional product ASIN associations in this marketplace."),...confirmation,
  },async a=>{
    const {api,region,profileId}=scoped(config,a.accountId);let job;
    try{job=JSON.parse(await decryptToken(a.uploadToken,config.jobSigningKey));}catch{throw new Error("Invalid Amazon upload token.");}
    if(job.orgId!==config.orgId||job.accountId!==a.accountId||!Number.isFinite(job.expires)||job.expires<Date.now()||!["IMAGE","VIDEO"].includes(job.assetType))throw new Error("Amazon upload token expired or belongs to another workspace/profile.");
    const body={url:nativeUpload(job.url),name:a.name,assetType:job.assetType,assetSubTypeList:[job.assetType==="VIDEO"?"BACKGROUND_VIDEO":"OTHER_IMAGE"],...(a.tags?{tags:a.tags}:{}),...(a.asins?{asinList:a.asins}:{})};
    const preview=await approve(config,a,{operation:"register_uploaded_asset",accountId:a.accountId,uploadToken:a.uploadToken,name:a.name,tags:a.tags??[],asins:a.asins??[]});if(preview)return preview;
    const result=await api.request<Record<string,unknown>>(region,"/assets/register",profileId,"POST",body,"application/json","application/vnd.creativeassetsregisterresponse.v3+json");
    const applied=amazonAssetId.safeParse(result.assetId).success&&typeof result.versionId==="string";
    return {...(!applied?{isError:true}:{}),...ok({accountId:a.accountId,applied,...result,message:"Read this asset to obtain fresh native image/video URLs. Specification failures describe placement eligibility; registration alone is not ad approval."})};
  });
}
