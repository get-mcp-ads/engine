import {NO_REDIRECT,refuseRedirect} from './redirects';
import {parseTikTokJson} from './tiktok-json';
const UPLOAD_TIMEOUT_MS=90_000;
export function tiktokWriteApi(config: Record<string,string>) {
  const environment=config.tiktokEnvironment||'production';
  if(!['production','sandbox'].includes(environment))throw new Error('Invalid TikTok API environment.');
  const sandbox=environment==='sandbox';
  const base=sandbox?'https://sandbox-ads.tiktok.com/open_api/v1.3':'https://business-api.tiktok.com/open_api/v1.3';
  function scope(advertiserId:string){
    if(!/^\d+$/.test(advertiserId))throw new Error('Use a numeric advertiser ID string.');
    if(sandbox&&(!config.sandboxAdvertiserId||advertiserId!==config.sandboxAdvertiserId))throw new Error('Sandbox writes require the explicitly bound sandbox advertiser. No production account is allowed.');
  }
  async function call(path:string,method:'GET'|'POST',data:Record<string,unknown>,file?:{field:string,name:string,bytes:Uint8Array,mime:string}){
    if(typeof data.advertiser_id==='string')scope(data.advertiser_id);
    const url=new URL(`${base}/${path}`);
    if(method==='GET')for(const[k,v]of Object.entries(data))if(v!==undefined)url.searchParams.set(k,typeof v==='object'?JSON.stringify(v):String(v));
    let multipart:FormData|undefined;
    if(file){multipart=new FormData();for(const[k,v]of Object.entries(data))if(v!==undefined)multipart.set(k,typeof v==='object'?JSON.stringify(v):String(v));multipart.set(file.field,new Blob([file.bytes as Uint8Array<ArrayBuffer>],{type:file.mime}),file.name);}
    let response:Response;
    try{response=await fetch(url,{method,redirect:NO_REDIRECT,headers:{'Access-Token':config.accessToken,...(!file?{'content-type':'application/json'}:{})},...(method==='POST'?{body:multipart??JSON.stringify(data)}:{}),signal:AbortSignal.timeout(/^file\/[a-z]+\/(?:ad\/)?upload\/$/.test(path)?UPLOAD_TIMEOUT_MS:30000)});refuseRedirect(response,'TikTok Business API');}
    catch{throw Object.assign(new Error(method==='POST'?'TikTok did not confirm the write. Reconcile the advertiser before retrying to avoid duplicates.':'TikTok could not be reached.'),{outcome:method==='POST'?'unknown':'not_applied'});}
    let result:any;try{result=parseTikTokJson(await response.text());}catch{throw Object.assign(new Error(`TikTok HTTP ${response.status}: unreadable response.`),{outcome:method==='POST'&&response.status!==404?'unknown':'not_applied'});}
    if(!response.ok||result.code!==0)throw Object.assign(new Error(String(result.message||`TikTok HTTP ${response.status}`).replaceAll(config.accessToken,'[redacted]').slice(0,700)),{code:result.code,requestId:result.request_id,outcome:response.status>=500&&method==='POST'?'unknown':'not_applied'});
    return result;
  }
  const info=async(advertiserId:string)=>{
    scope(advertiserId);const r=await call('advertiser/info/','GET',{advertiser_ids:[advertiserId],fields:['advertiser_id','name','currency','timezone','country','status']});
    const found=r.data?.list?.find((x:any)=>String(x.advertiser_id)===advertiserId);if(!found)throw new Error('Cannot verify the selected TikTok advertiser. Nothing was changed.');return found;
  };
  const entity=async(advertiserId:string,level:'campaign'|'adgroup'|'ad',id:string,smart=false,afterCreate=false)=>{
    scope(advertiserId);
    for(const delay of afterCreate?[0,1000,3000,6000]:[0]){
      if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
      const r=await call(`${smart?'smart_plus/':''}${level}/get/`,'GET',{advertiser_id:advertiserId,filtering:{[`${smart&&level==='ad'?'smart_plus_ad':level}_ids`]:[id],primary_status:'STATUS_ALL'},page_size:100});
      const row=r.data?.list?.find((x:any)=>String(x[`${smart&&level==='ad'?'smart_plus_ad':level}_id`])===id);
      if(row){if(row.advertiser_id!==undefined&&String(row.advertiser_id)!==advertiserId)break;return row;}
    }
    throw new Error(`Cannot verify this ${level} in the selected advertiser. Nothing was changed.`);
  };
  const entities=async(advertiserId:string,level:'campaign'|'adgroup'|'ad',ids:string[],smart=false,afterCreate=false)=>{
    scope(advertiserId);
    const field=`${smart&&level==='ad'?'smart_plus_ad':level}_id`,found=new Map<string,any>();
    let foreign=false;
    for(const delay of afterCreate?[0,1000,3000,6000]:[0]){
      const missing=ids.filter(v=>!found.has(v));if(!missing.length||foreign)break;
      if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
      for(let i=0;i<missing.length&&!foreign;i+=100){
        const chunk=missing.slice(i,i+100);
        const r=await call(`${smart?'smart_plus/':''}${level}/get/`,'GET',{advertiser_id:advertiserId,filtering:{[`${field}s`]:chunk,primary_status:'STATUS_ALL'},page_size:100});
        for(const row of r.data?.list??[]){const rowId=String(row[field]);if(!chunk.includes(rowId))continue;if(row.advertiser_id!==undefined&&String(row.advertiser_id)!==advertiserId){foreign=true;break;}found.set(rowId,row);}
      }
    }
    return ids.map(v=>found.get(v));
  };
  return {base,environment,scope,call,info,entity,entities};
}
