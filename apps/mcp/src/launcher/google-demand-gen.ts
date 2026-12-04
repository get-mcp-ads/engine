type Row = Record<string, any>;
export function validateDemandGen(operations: Row[]) {
  const campaigns = operations.filter(o => o.kind === "campaignOperation" && o.create?.advertisingChannelType === "DEMAND_GEN").map(o => o.create);
  for (const campaign of campaigns) {
    if (campaign.advertisingChannelSubType !== undefined) throw new Error("Demand Gen does not use advertisingChannelSubType.");
    if (!campaign.campaignBudget) throw new Error("Demand Gen requires an explicit non-shared campaign budget.");
    if (campaign.maximizeConversions?.targetCpaMicros !== undefined) throw new Error("Demand Gen sets a target CPA with targetCpa.targetCpaMicros; Google refuses maximizeConversions.targetCpaMicros.");
    const budget = operations.find(o => o.kind === "campaignBudgetOperation" && o.create?.resourceName === campaign.campaignBudget)?.create;
    if (budget && budget.explicitlyShared !== false) throw new Error("Demand Gen budget must explicitly set explicitlyShared=false.");
    const groups = new Set<string>();
    for (const operation of operations) if (operation.kind === "adGroupOperation" && operation.create?.campaign === campaign.resourceName) {
      if (operation.create.type !== undefined) throw new Error("Create a Demand Gen ad group without an explicit type.");
      if (typeof operation.create.resourceName === "string" && campaign.audienceSetting?.useAudienceGrouped !== false) groups.add(operation.create.resourceName);
    }
    for (const operation of operations) if (operation.kind === "adGroupCriterionOperation" && groups.has(operation.create?.adGroup)
      && ["userInterest", "userList", "customAudience", "combinedAudience", "ageRange", "gender", "parentalStatus", "incomeRange"].some(k => operation.create[k] !== undefined))
      throw new Error("Demand Gen ad groups take audience segments and demographics only through an Audience (audienceOperation, then adGroupCriterion.audience.audience); Google refuses them directly.");
  }
  const required = (v: unknown, label: string) => { if (typeof v !== "string" || !v.trim()) throw new Error(`Demand Gen requires ${label}.`); };
  const array = (v: unknown, label: string, min = 1, max = 20): Row[] => {
    if (!Array.isArray(v) || v.length < min || v.length > max || v.some(x => !x || typeof x !== "object")) throw new Error(`Demand Gen ${label} needs ${min}–${max} entries.`);
    return v;
  };
  for (const operation of operations) {
    const ad = operation.kind === "adGroupAdOperation" ? operation.create?.ad : undefined;
    const formats = ad && ["demandGenMultiAssetAd", "demandGenVideoResponsiveAd", "demandGenCarouselAd"].filter(k => ad[k]);
    if (formats?.length) {
      if (formats.length !== 1) throw new Error("Choose one Demand Gen format per ad.");
      if (!Array.isArray(ad.finalUrls) || !ad.finalUrls.length || ad.finalUrls.some((url: unknown) => typeof url !== "string" || !/^https?:\/\//.test(url))) throw new Error("Demand Gen requires explicit landing finalUrls.");
      const format = formats[0], spec = ad[format];
      if (format === "demandGenCarouselAd") {
        required(spec.businessName, "businessName"); required(spec.headline?.text, "carousel headline text"); required(spec.description?.text, "carousel description text"); required(spec.logoImage?.asset, "logoImage asset");
        for (const card of array(spec.carouselCards, "carouselCards", 2, 10)) required(card.asset, "carousel card asset reference");
      } else {
        required(format === "demandGenVideoResponsiveAd" ? spec.businessName?.text : spec.businessName, "businessName in the native format");
        const video = format === "demandGenVideoResponsiveAd";
        for (const key of ["headlines", "descriptions", ...(video ? ["longHeadlines"] : [])]) {
          if (video && spec[key] === undefined) continue;
          for (const text of array(spec[key], key, 1, 5)) required(text.text, key + " text");
        }
        for (const asset of array(spec.logoImages, "logoImages", 1, 5)) required(asset.asset, "logoImages asset reference");
        if (video) for (const asset of array(spec.videos, "videos", 1, 5)) required(asset.asset, "videos asset reference");
        else {
          if (!(spec.marketingImages?.length || spec.squareMarketingImages?.length)) throw new Error("Demand Gen requires marketingImages or squareMarketingImages.");
          let count = 0;
          for (const key of ["marketingImages", "squareMarketingImages", "portraitMarketingImages", "tallPortraitMarketingImages"]) {
            if (spec[key] === undefined) continue;
            const assets = array(spec[key], key); count += assets.length;
            for (const asset of assets) required(asset.asset, key + " asset reference");
          }
          if (count > 20) throw new Error("Demand Gen supports at most 20 marketing images across aspect ratios.");
        }
        if (spec.callToActions) for (const cta of array(spec.callToActions, "callToActions")) required(cta.asset, "callToActions asset reference (not a text asset)");
      }
    }
    const card = operation.kind === "assetOperation" && operation.create?.demandGenCarouselCardAsset;
    if (card && (card.finalUrl !== undefined || card.finalUrls !== undefined)) throw new Error("Per-card finalUrls belong on the enclosing Asset, alongside demandGenCarouselCardAsset.");
    if (card && ["marketingImageAsset", "squareMarketingImageAsset", "portraitMarketingImageAsset"].some(k => typeof card[k] === "string" && /\/assets\/-\d+$/.test(card[k])))
      throw new Error("A carousel card image must already exist: create the card images in an earlier step and bind their resource names, because Google does not resolve a temporary asset ID inside demandGenCarouselCardAsset.");
  }
}
