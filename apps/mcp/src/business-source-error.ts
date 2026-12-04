export class BusinessRateLimitError extends Error {}
export function businessSourceError(response: {content: {type:string;text?:string}[]}): Error {
 const blocks=response.content.filter(b=>b.type==='text').map(b=>b.text??'');
 const limited=blocks.some(text=>{try{return JSON.parse(text)?.error?.code==='RATE_LIMITED';}catch{return false;}});
 if(limited)return new BusinessRateLimitError(blocks.some(t=>t.includes('00:00 UTC'))
  ? 'The daily source request limit has been reached. Reads resume at 00:00 UTC. Retry this source then; completed sources are preserved.'
  : 'The source request limit has been reached. Retry after the limit resets; completed sources are preserved.');
 return new Error('Source tool could not complete this report.');
}
