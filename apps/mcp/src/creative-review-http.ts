import type { Sql } from "./db";
import { readSharedReview } from "./creative-review-store";
import { renderSharedReview } from "./creative-review-share-markup";

const headers={
  "cache-control":"private, no-store, max-age=0",
  "referrer-policy":"no-referrer",
  "x-content-type-options":"nosniff",
  "x-frame-options":"DENY",
  "x-robots-tag":"noindex, nofollow, noarchive",
  "content-security-policy":"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
export async function handleCreativeReviewShare(request:Request,url:URL,sql:Sql|null):Promise<Response|null> {
  if(!url.pathname.startsWith("/reviews/"))return null;
  if(!["GET","HEAD"].includes(request.method))return new Response("Method not allowed",{status:405,headers:{...headers,allow:"GET, HEAD"}});
  const token=url.pathname.slice("/reviews/".length);
  if(!sql || !/^[a-f0-9]{64}$/.test(token))return new Response(request.method==="HEAD"?null:"This review link is unavailable or expired.",{status:404,headers});
  try {
    const review=await readSharedReview(sql,token);
    if(!review)return new Response(request.method==="HEAD"?null:"This review link is unavailable or expired.",{status:404,headers});
    return new Response(request.method==="HEAD"?null:renderSharedReview(review),{headers:{...headers,"content-type":"text/html; charset=utf-8"}});
  }catch {
    return new Response(request.method==="HEAD"?null:"This review is temporarily unavailable. Please try again.",{status:503,headers});
  }
}
