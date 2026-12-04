import { creativesFrom, type Creative } from "./creatives";
import { ADAPTERS, payloadWarnings, type ToolCall } from "./creative-performance";

export const CREATIVE_ROUTING_INSTRUCTIONS =
  "For images, videos, assets, or a visual gallery without requested KPIs, use get_creative_gallery. " +
  "On Meta, use the ad-linked gallery for ads: raw image/video library tools contain unused uploads and catalog product files, not named ad creatives. " +
  "Dates are optional; a date range alone does not request performance cards. " +
  "Use get_creative_performance only when the user asks for KPIs, metrics, results, or a performance ranking/comparison. " +
  "For visual-only creative analysis, use the gallery and show_creatives without adding performance reports. Pass platform, account_id and selected native IDs to show_creatives: adIds for Meta/Pinterest/Snapchat/Reddit/LinkedIn, imageIds/videoIds for TikTok/Google/Amazon (Amazon: native asset IDs or product ASINs). It refreshes files and returns image blocks for the client model, without an additional server AI. A video cover is not evidence of motion or audio; only claim full-video analysis when a video-capable tool has inspected it. ";

export type GalleryQuery = {
  platform: "tiktok_ads" | "google_ads" | "meta_ads" | "pinterest_ads" | "snapchat_ads" | "reddit_ads" | "bing_ads" | "linkedin_ads" | "amazon_ads" | "openai_ads";
  account_id: string; since?: string; until?: string;
  media_type: "all" | "image" | "video"; limit: number; offset?: number;
};

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function mediaOnly(creative: Creative): Creative {
  const {id,platform,nativeAssetId,kind,name,thumbnail,link,assetUrl,landingPageUrl,video,videoId,pageId,embed,width,height,nameSource,assetName,relatedAds,relatedAssetGroups} = creative;
  return {id,platform,nativeAssetId,kind,name,thumbnail,link,assetUrl,landingPageUrl,video,videoId,pageId,embed,width,height,nameSource,assetName,relatedAds,relatedAssetGroups};
}

export async function getCreativeGallery(call: ToolCall, query: GalleryQuery) {
  const matches = (c: Creative) => query.media_type === "all" || c.kind === query.media_type;
  const base = {displayMode: "gallery" as const, title: "Creative gallery", platform: query.platform, account_id: query.account_id, galleryQuery: query};
  if(query.platform==="openai_ads"&&!query.since&&!query.until) {
    const found:Creative[]=[],warnings:string[]=[];
    let after:string|undefined,pages=0,partial=false,hasMore=false;
    const cursors=new Set<string>();
    if(query.media_type!=="video")do {
      const payload=object(await call("openai_ads_list_ad_creatives",{adAccountId:query.account_id,limit:20,...(after?{after}:{})}));
      found.push(...creativesFrom("openai_ads_list_ad_creatives",payload).filter(matches));
      warnings.push(...payloadWarnings(payload)); partial ||= payload.partial===true; hasMore=payload.hasMore===true; pages++;
      if(hasMore) {
        if(typeof payload.nextCursor!=="string"||!payload.nextCursor||cursors.has(payload.nextCursor))throw new Error("ChatGPT Ads returned an invalid gallery cursor. Refresh the gallery.");
        after=payload.nextCursor; cursors.add(after);
      }
    }while(hasMore&&found.length<query.limit&&pages<3);
    const unique=[...new Map(found.map(c=>[c.id,c])).values()],creatives=unique.slice(0,query.limit).map(mediaOnly);
    partial ||= hasMore||unique.length>creatives.length;
    if(partial)warnings.push("This is a limited ChatGPT Ads image selection. Use the native gallery cursor to continue; unavailable images remain explicit.");
    if(query.media_type==="video")warnings.push("ChatGPT Ads currently exposes chat-card images and catalogue templates, not video creatives.");
    return {...base,creatives,count:creatives.length,warnings,coverage:{scope:"ChatGPT Ads chat-card images from current inventory; catalogue templates have no fixed image preview",returnedAssets:creatives.length,partial},note:"Visuals only. Inventory does not establish delivery. Media links expire and can be refreshed from the exact account-scoped ad."};
  }
  if (query.platform === "amazon_ads") {
    const warnings: string[] = [];
    const found: Creative[] = [];
    let partial = false, successful = 0;
    for (const tool of ["amazon_ads_list_creative_assets", "amazon_ads_get_product_metadata"]) {
      if (tool.endsWith("get_product_metadata") && query.media_type === "video") continue;
      try {
        const payload = await call(tool, { accountId: query.account_id, limit: query.limit,
          ...(tool.endsWith("list_creative_assets") && query.media_type !== "all" ? { assetType: query.media_type === "video" ? "VIDEO" : "IMAGE" } : {}) }) as Record<string, unknown>;
        successful++;
        found.push(...creativesFrom(tool, payload));
        partial ||= Boolean(payload.partial);
        warnings.push(...payloadWarnings(payload));
      } catch { warnings.push(`${tool}: this profile's inventory could not be read. Check provider permissions and retry the source tool.`); partial = true; }
    }
    if (!successful) throw new Error("Amazon creative inventory could not be read. Check the connection, selected profile and asset/catalog permissions.");
    const filtered = found.filter(c => query.media_type === "all" || c.kind === query.media_type);
    const creatives = filtered.slice(0, query.limit).map(mediaOnly);
    if (query.since || query.until) warnings.push("Dates do not filter this Amazon inventory gallery. Use spAdvertisedProduct reporting for dated product performance.");
    return { ...base,
      creatives, count:creatives.length, warnings,
      coverage:{scope:"Amazon creative library and product catalog images; not proof of ad use or delivery", returnedAssets:creatives.length, partial:partial || filtered.length > query.limit},
      note:"Native images and video files, with product titles or upload names. Product images are not rendered ad previews. Use source tools to paginate and show_creatives with imageIds/videoIds to refresh selected assets or ASINs." };
  }
  if (query.platform === "linkedin_ads") {
    if (query.since || query.until) throw new Error("LinkedIn gallery displays inventory. Use linkedin_get_insights for delivery periods; this is not a delivery-filtered gallery.");
    const payload=object(await call("linkedin_list_ad_creatives",{adAccountId:query.account_id,limit:Math.min(query.limit,50)}));
    const creatives=creativesFrom("linkedin_list_ad_creatives",payload).filter(matches).map(mediaOnly);
    return {...base,creatives,count:creatives.length,warnings:payloadWarnings(payload),coverage:object(payload.coverage),note:"Ad-linked visuals. Upload library and landing pages are distinct from ad creatives. No delivery inferred."};
  }
  if (query.platform === "bing_ads") {
    if (query.since || query.until) throw new Error("Microsoft delivery-filtered galleries require an ad report; this gallery currently exposes inventory only. Use bing_get_insights / bing_get_report for delivery.");
    const payload = object(await call("bing_list_ad_creatives", { accountId: query.account_id, limit: query.limit }));
    const creatives = creativesFrom("bing_list_ad_creatives", payload).filter(matches).map(mediaOnly);
    return { ...base, creatives, count: creatives.length, warnings: [...payloadWarnings(payload), ...(query.media_type === "video" ? ["Microsoft video retrieval has not been validated; no videos are substituted with images."] : [])], coverage: object(payload.coverage), note: "Microsoft ad-linked and Performance Max image inventory. Text-only ads are omitted. No delivery or performance inferred." };
  }
  if (query.since && query.until) {
    const offset = query.media_type === "all" ? query.offset ?? 0 : 0;
    const report = await ADAPTERS[query.platform]!(call, {accountId:query.account_id,since:query.since,until:query.until,metrics:["spend","impressions"],limit:query.media_type === "all" ? query.limit : 60,offset,includeCurrency:false});
    const matching = report.creatives.filter(matches);
    const creatives = matching.slice(0, query.limit).map(mediaOnly);
    const nextOffset = query.media_type === "all" ? report.nextOffset ?? null : null;
    const capped = report.coverage.matchedAssets > report.creatives.length || matching.length > creatives.length;
    const warnings = [...report.warnings];
    if (capped) warnings.push("The gallery covers a limited selection of assets with delivery. A media-type filter applies to that selection; this is not the full library.");
    return {...base,creatives,count:creatives.length,period:{since:query.since,until:query.until},warnings,
      page:{offset,limit:query.limit,returned:creatives.length,nextOffset,hasMore:nextOffset!==null},
      coverage:{...report.coverage,returnedAssets:creatives.length,partial:report.coverage.partial || capped},
      note:"Visuals only. Dates select ad delivery, not upload dates. No performance metrics are included. Request KPIs explicitly to open performance cards."};
  }

  if (query.platform === "meta_ads") {
    const found: Creative[] = [], warnings: string[] = [];
    let cursor: string | undefined, pages = 0, excludedCatalogAds = 0;
    do {
      const payload = await call("meta_get_creative_assets", {adAccountId:query.account_id,limit:30,...(cursor ? {cursor} : {})});
      warnings.push(...payloadWarnings(payload));
      const body = object(payload);
      excludedCatalogAds += (Array.isArray(body.assets) ? body.assets : []).filter(a => object(a).creative_format === "catalog_dpa").length;
      found.push(...creativesFrom("meta_get_creative_assets",payload).filter(matches));
      const paging = object(body.paging);
      cursor = paging.next && typeof object(paging.cursors).after === "string" ? String(object(paging.cursors).after) : undefined;
      pages++;
    } while (cursor && found.length < query.limit && pages < 2);
    const creatives = [...new Map(found.map(c => [c.id,c])).values()].slice(0,query.limit).map(mediaOnly);
    const partial = Boolean(cursor) || found.length > creatives.length || warnings.length > 0;
    if (excludedCatalogAds) warnings.push(`${excludedCatalogAds} catalog-only ads excluded; collection covers are retained.`);
    return {...base,creatives,count:creatives.length,warnings,
      coverage:{scope:"Ad-linked Meta visuals; catalog-only ads excluded, collection covers and carousel media retained; no delivery-date filter",returnedAssets:creatives.length,excludedCatalogAds,partial},
      note:"Visuals only. Titles are actual ad names; missing names fall back to ad IDs. Library uploads and catalog products are not ad creative previews."};
  }

  const tasks: {name:string; args:Record<string,unknown>}[] = [];
  const add = (name:string,args:Record<string,unknown>) => tasks.push({name,args});
  const kinds = query.media_type === "all" ? ["image","video"] : [query.media_type];
  for (const kind of kinds) {
    if (query.platform === "tiktok_ads") add(`tiktok_list_ad_${kind}s`, {advertiserId:query.account_id,page:1,pageSize:query.limit});

    if (query.platform === "google_ads") add(`google_ads_list_${kind}_assets`, {customerId:query.account_id,limit:query.limit});
  }
  if (query.platform === "reddit_ads") add("reddit_list_ad_creatives",{adAccountId:query.account_id,limit:Math.min(query.limit,20)});
  if (query.platform === "snapchat_ads") add("snapchat_list_ad_creatives",{adAccountId:query.account_id,limit:query.limit});
  if (query.platform === "pinterest_ads") add("pinterest_list_ad_creatives", {adAccountId:query.account_id,includeArchived:true,excludeCatalogFormats:false,maxAds:query.limit,maxPins:Math.min(query.limit,24)});
  const payloads = await Promise.all(tasks.map(async task => ({...task,payload:await call(task.name,task.args)})));
  const warnings = payloads.flatMap(({payload}) => payloadWarnings(payload));
  const groups = payloads.map(({name,payload}) => creativesFrom(name,payload).filter(matches));
  const combined: Creative[] = [];
  for (let index=0; index<Math.max(0,...groups.map(g=>g.length)); index++) for (const group of groups) if (group[index]) combined.push(group[index]);
  const unique = [...new Map(combined.map(c => [`${c.platform}:${c.kind}:${c.id}`,c])).values()];
  const creatives = unique.slice(0,query.limit).map(mediaOnly);
  const partial = unique.length > creatives.length || payloads.some(({payload}) => {
    const body = object(payload); const page = object(body.pageInfo); const paging = object(body.paging);
    return Boolean(paging.next) || Number(page.total_page ?? page.totalPage ?? 1)>1 || Number(body.count ?? body.scannedAdCount ?? 0)>=query.limit;
  });
  if (partial) warnings.push("This is a limited library selection. Use the source image/video library tools with their pagination or filters to see more assets.");
  return {...base,creatives,count:creatives.length,warnings,
    coverage:{scope:["pinterest_ads","snapchat_ads"].includes(query.platform) ? "Ad previews from current inventory, including archived ads; no delivery-date filter" : "Uploaded image/video library; no delivery-date filter",returnedAssets:creatives.length,partial:partial || warnings.length>0},
    note:"Visuals only, without KPIs. Library membership does not prove delivery. Uploaded filenames are only used when no Business Manager ad name is available."};
}
