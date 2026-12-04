import {it,expect,vi} from "vitest";
import {ADAPTERS} from "../src/creative-performance";
import {aggregateMetrics,apiMetrics,normalizeMetricRow} from "../src/creative-metrics";
import {scopedPeriodRows} from "../src/creative-trends";
import {redditAssets} from "../src/sources/reddit_ads/gallery";
import {RedditClient} from "../src/sources/reddit_ads/client";
it("normalizes microcurrency once and excludes view-attributed purchases from CPA",()=>{
 expect(aggregateMetrics([normalizeMetricRow({spend:12000000,impressions:1000,clicks:20,conversion_purchase_clicks:3,conversion_purchase_views:4},["spend","cpa","cpc","ctr"],"reddit_ads")],["spend","cpa","cpc","ctr"],"reddit_ads")).toEqual({spend:12,cpa:4,cpc:0.6,ctr:2});
 expect(apiMetrics(["cpa"],"reddit_ads")).toEqual(expect.arrayContaining(["SPEND","CONVERSION_PURCHASE_CLICKS"]));
});
it("keeps UTC period bounds, carousel totals and partial coverage truthful",async()=>{
 const call=vi.fn(async(name:string,args:Record<string,unknown>)=>{
  if(name==="reddit_get_insights"){expect(args).toMatchObject({startsAt:"2026-09-01T00:00:00Z",endsAt:"2026-09-02T00:00:00Z",breakdowns:["AD_ID"]});return {rows:[{ad_id:"1",spend:12000000,impressions:1000,clicks:20,conversion_purchase_clicks:3}],truncated:true};}
  if(name==="reddit_health_check")return {account:{currency:"EUR"}};
  return {assets:[0,1].map(i=>({id:`1/p/${i}`,platform:"reddit_ads",kind:"image",name:"Carousel",relatedAds:[{id:"1",name:"Carousel"}],thumbnail:`https://i.redd.it/${i}.png`,link:`https://i.redd.it/${i}.png`}))};
 });
 const result=await ADAPTERS.reddit_ads!(call,{accountId:"a2_qa",since:"2026-09-01",until:"2026-09-02",metrics:["spend","cpa"],limit:20});
 expect(result.totals).toEqual({spend:12,cpa:4});expect(result.currency).toBe("EUR");expect(result.coverage.partial).toBe(true);
 expect(result.creatives.length).toBeGreaterThan(0);expect(result.creatives[0].metrics.cpa).toBe(4);
});
it("retains only the selected ad evidence and keeps pagination incomplete",async()=>{
 const result=await scopedPeriodRows(async()=>({rows:[{ad_id:"1",spend:1000000},{ad_id:"other",spend:99000000}],truncated:true}),{platform:"reddit_ads",account_id:"a2_qa",subject:{kind:"ad",ids:["1"]},metrics:["spend"]} as any,{since:"2026-09-01",until:"2026-09-02"});
 expect(result.rows).toHaveLength(1);expect(result.rows[0].metrics.spend).toBe(1);expect(result.partial).toBe(true);
});
it("resolves Max media through the scoped library and preserves whole-ad attribution",async()=>{
 const api=new RedditClient({accessToken:"test"});vi.spyOn(api,"entity").mockImplementation(async(_kind,id)=>({id,type:id==="headline"?"HEADLINE":"VIDEO",media:{url:"https://v.redd.it/demo/DASH_720.mp4"},poster:{url:"https://i.redd.it/demo.png"}}));
 const result=await redditAssets(api,"a2_qa",[{id:"1",ad_account_id:"a2_qa",asset_identifiers:[{id:"video"},{id:"headline"}]}]);
 expect(result.assets).toHaveLength(1);expect(result.assets[0]).toMatchObject({kind:"video",video:"https://v.redd.it/demo/DASH_720.mp4",relatedAds:[{id:"1",name:""}]});expect(result.coverage.scope).toContain("not asset-level attribution");
});
it("joins only selected catalog products through the account-checked group and set",async()=>{
 const api=new RedditClient({accessToken:"test"});const entity=vi.spyOn(api,"entity").mockImplementation(async(kind)=>kind==="ad_groups"?{product_set_id:"set"}:{catalog_id:"catalog"});
 const list=vi.spyOn(api,"all").mockResolvedValue([{id:"selected",title:"QA",reddit:{image_link:"https://i.redd.it/selected.png"}},{id:"other",image_link:"https://i.redd.it/other.png"}]);
 const result=await redditAssets(api,"a2_qa",[{id:"1",ad_account_id:"a2_qa",ad_group_id:"group",products:[{product_id:"selected"}]}]);
 expect(entity).toHaveBeenNthCalledWith(1,"ad_groups","group","a2_qa");expect(entity).toHaveBeenNthCalledWith(2,"product_sets","set","a2_qa");expect(list).toHaveBeenCalledWith("/product_catalogs/catalog/products");
 expect(result.assets).toHaveLength(1);expect(result.assets[0].thumbnail).toBe("https://i.redd.it/selected.png");expect(result.coverage.partial).toBe(false);
});
