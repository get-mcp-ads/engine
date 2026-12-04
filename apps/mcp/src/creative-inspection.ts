import { platformImageUrl } from "./creatives";
import { metaImageFileUrl } from "./sources/meta_ads/platforms/meta/creative-media";

export const IMAGE_BYTES_LIMIT = 4 * 1024 * 1024;
const TOTAL_BYTES_LIMIT = 12 * 1024 * 1024;
type Block = {type:"text";text:string} | {type:"image";data:string;mimeType:string;annotations:{audience:string[]}};

export async function inspectImages(urls: string[]) {
  const content: Block[] = [];
  const coverage: {url:string;status:"returned"|"failed";reason?:string}[] = [];
  let total = 0;
  const deadline = Date.now()+25_000;
  for (const input of [...new Set(urls)].slice(0,8)) {
    try {
      let target = platformImageUrl(input);
      if (!target || !metaImageFileUrl(target)) throw new Error("Not a direct platform image URL. For Meta, pass adAccountId and adIds to refresh files by their native hashes.");
      if (Date.now()>=deadline) throw new Error("Image retrieval deadline reached; retry this subset.");
      const signal = AbortSignal.timeout(Math.min(15_000,deadline-Date.now()));
      let response: Response | undefined;
      for (let hop=0;hop<4;hop++) {
        response = await fetch(target,{redirect:"manual",signal});
        if (![301,302,303,307,308].includes(response.status)) break;
        const location = response.headers.get("location");
        await response.body?.cancel();
        target = location ? platformImageUrl(new URL(location,target).href) : null;
        if (!target || !metaImageFileUrl(target)) throw new Error("Image redirected outside the supported media hosts.");
      }
      const declaredType = response?.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
      let mimeType = declaredType === "image/jpg" ? "image/jpeg" : declaredType;
      const finalUrl = new URL(target!);
      const recoverSnapType = finalUrl.hostname === "storage.googleapis.com" && /^\/ad-manager-creatives-[^/]+\//.test(finalUrl.pathname)
        && ["multipart/form-data","application/octet-stream"].includes(declaredType);
      if (!response?.ok || !["image/jpeg","image/png","image/webp","image/gif"].includes(mimeType) && !recoverSnapType) {
        await response?.body?.cancel();
        throw new Error(`No supported image bytes returned (HTTP ${response?.status}, ${mimeType || "unknown type"}).`);
      }
      const budget = Math.min(IMAGE_BYTES_LIMIT,TOTAL_BYTES_LIMIT-total);
      if (Number(response.headers.get("content-length"))>budget) {await response.body?.cancel();throw new Error("Image exceeds the remaining context size limit.");}
      const reader = response.body?.getReader();
      if (!reader) throw new Error("Empty image body.");
      const chunks: Uint8Array[] = []; let length=0;
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        length+=value.byteLength;
        if (length>budget) {await reader.cancel();throw new Error("Image exceeds the remaining context size limit.");}
        chunks.push(value);
      }
      if (!length) throw new Error("Empty image body.");
      let binary="";
      for (const chunk of chunks) for (let start=0;start<chunk.length;start+=8192) binary+=String.fromCharCode(...chunk.subarray(start,start+8192));
      if (recoverSnapType) {
        const prefix = Array.from(binary.slice(0,8), c=>c.charCodeAt(0));
        mimeType = prefix.length >= 8 && [137,80,78,71,13,10,26,10].every((b,i)=>prefix[i]===b) ? "image/png"
          : prefix[0]===255 && prefix[1]===216 && prefix[2]===255 ? "image/jpeg" : "";
        if (!mimeType) throw new Error("Snap CDN returned no recognized raw PNG/JPEG image signature.");
      }
      total+=length;
      content.push({type:"text",text:`Image ${coverage.length+1}: ${input}`},
        {type:"image",data:btoa(binary),mimeType,annotations:{audience:["user","assistant"]}});
      coverage.push({url:input,status:"returned"});
    } catch(error) {
      coverage.push({url:input,status:"failed",reason:error instanceof Error?error.message:"Image retrieval failed."});
    }
  }
  const count=coverage.filter(item=>item.status==="returned").length;
  return {content:[{type:"text" as const,text:JSON.stringify({images_returned:count,coverage,notes:["Images are provided as MCP image blocks. A video cover does not establish motion, speech, audio or the complete video."]})},...content],
    ...(count===0?{isError:true}:{}),structuredContent:{images_returned:count,coverage}};
}
