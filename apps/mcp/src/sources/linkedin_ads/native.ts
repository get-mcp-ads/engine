export type NativeObject = Record<string, any>;
export type LinkedInResult = { status: number; id?: string; data: NativeObject };
export class LinkedInAdsApi {
  constructor(private readonly token: string, readonly version = "202608",
    private readonly transport: typeof fetch = (input, init) => fetch(input, init)) {}

  async read(path: string): Promise<NativeObject> {
    return (await this.request("GET", path)).data;
  }

  async createAccount(name: string, currency: string, organization: string): Promise<LinkedInResult> {
    if (!name.startsWith("GETMCPADS_TEST_") || !/^[A-Z]{3}$/.test(currency) || !/^urn:li:organization:\d+$/.test(organization)) {
      throw new Error("invalid_test_account_configuration");
    }
    return this.request("POST", "/adAccounts", {
      name, currency, reference: organization, type: "BUSINESS", test: true,
      notifiedOnCampaignOptimization: false, notifiedOnCreativeApproval: false,
      notifiedOnCreativeRejection: false, notifiedOnEndOfCampaign: false,
    });
  }

  async createInline(accountId: string, campaignId: string, name: string, media: string, content?: {commentary:string;landingPage:string;title?:string;callToAction?:string}): Promise<LinkedInResult> {
    const account = await this.requireWriteAccount(accountId);
    await this.requireOwned(accountId, "adCampaigns", campaignId);
    if (!/^urn:li:(image|video):[A-Za-z0-9_-]+$/.test(media)) throw new Error("invalid_media_urn");
    return this.request("POST", `/adAccounts/${accountId}/creatives?action=createInline`, {creative:{
      name, campaign:`urn:li:sponsoredCampaign:${campaignId}`, intendedStatus:"DRAFT",
      inlineContent:{post:{author:account.reference,commentary:content?.commentary ?? "Get MCP Ads integration draft. No delivery.",visibility:"PUBLIC",lifecycleState:"PUBLISHED",
        adContext:{dscAdAccount:`urn:li:sponsoredAccount:${accountId}`,dscStatus:"ACTIVE"},
        distribution:{feedDistribution:"NONE",targetEntities:[],thirdPartyDistributionChannels:[]},
        contentCallToActionLabel:content?.callToAction ?? "LEARN_MORE",contentLandingPage:content?.landingPage,
        content:{media:{title:content?.title ?? name,id:media}}}}
    }});
  }

  async initializeImage(accountId: string, forSponsoredPost = false, assetName = "GETMCPADS_TEST_IMAGE"): Promise<NativeObject> {
    const account = await this.requireWriteAccount(accountId);
    return (await this.request("POST", "/images?action=initializeUpload", {
      initializeUploadRequest: { owner: forSponsoredPost ? account.reference : `urn:li:sponsoredAccount:${accountId}`,
        mediaLibraryMetadata: { associatedAccount: `urn:li:sponsoredAccount:${accountId}`, assetName } }
    })).data;
  }

  async initializeVideo(accountId: string, size: number, assetName = "GETMCPADS_TEST_VIDEO", uploadThumbnail = false): Promise<NativeObject> {
    const account = await this.requireWriteAccount(accountId);
    if (!Number.isSafeInteger(size) || size <= 0 || size > 200 * 1024 * 1024) throw new Error("invalid_video_size");
    return (await this.request("POST", "/videos?action=initializeUpload", {
      initializeUploadRequest: { owner: account.reference, fileSizeBytes: size,
        uploadCaptions: false, uploadThumbnail,
        mediaLibraryMetadata: { associatedAccount: `urn:li:sponsoredAccount:${accountId}`, assetName } }
    })).data;
  }

  async finalizeVideo(accountId: string, video: string, uploadToken: string, uploadedPartIds: string[]): Promise<LinkedInResult> {
    const account = await this.requireWriteAccount(accountId);
    if (!/^urn:li:video:[A-Za-z0-9_-]+$/.test(video)) throw new Error("invalid_video_urn");
    const asset = await this.read(`/videos/${encodeURIComponent(video)}`);
    if (asset.owner !== account.reference) throw new Error("asset_account_mismatch");
    return this.request("POST", "/videos?action=finalizeUpload", { finalizeUploadRequest: { video, uploadToken, uploadedPartIds } });
  }

  async updateMedia(accountId: string, media: string, fields: NativeObject): Promise<LinkedInResult> {
    await this.requireWriteAccount(accountId);
    if (!/^urn:li:(image|video):[A-Za-z0-9_-]+$/.test(media)) throw new Error("invalid_media_urn");
    if (Object.keys(fields).some(k=>!["assetName","mediaLibraryStatus"].includes(k))) throw new Error("invalid_media_fields");
    return this.request("POST", `/${media.startsWith('urn:li:image:')?'images':'videos'}/${encodeURIComponent(media)}?associatedAccount=${encodeURIComponent(`urn:li:sponsoredAccount:${accountId}`)}`,
      {patch:{mediaLibraryMetadata:{$set:fields}}},{"X-RestLi-Method":"PARTIAL_UPDATE"});
  }

  async requireWriteAccount(id: string): Promise<NativeObject> {
    numericId(id);
    const account = await this.read(`/adAccounts/${id}`);
    if (String(account.id) !== id) throw new Error("account_mismatch");
    if (["CANCELED", "PENDING_DELETION", "REMOVED"].includes(account.status))
      throw new Error("account_unavailable_for_writes");
    return account;
  }

  async create(accountId: string, kind: "adCampaignGroups" | "adCampaigns" | "creatives", body: NativeObject): Promise<LinkedInResult> {
    await this.requireWriteAccount(accountId);
    const account = `urn:li:sponsoredAccount:${accountId}`;
    if (body.account !== account) throw new Error("account_mismatch");
    if (kind === "adCampaignGroups" && body.status !== "DRAFT") throw new Error("create_group_as_draft");
    if (kind === "adCampaigns") {
      if (!["DRAFT", "PAUSED"].includes(body.status)) throw new Error("create_campaign_inactive");
      const groupId = urnId(body.campaignGroup, "sponsoredCampaignGroup");
      await this.requireOwned(accountId, "adCampaignGroups", groupId);
    }
    if (kind === "creatives") {
      if (!["DRAFT", "PAUSED"].includes(body.intendedStatus)) throw new Error("create_creative_inactive");
      await this.requireOwned(accountId, "adCampaigns", urnId(body.campaign, "sponsoredCampaign"));
    }
    const payload = { ...body };
    if (kind === "creatives") delete payload.account;
    return this.request("POST", `/adAccounts/${accountId}/${kind}`, payload);
  }

  async update(accountId: string, kind: "adCampaignGroups" | "adCampaigns" | "creatives", id: string, fields: NativeObject): Promise<LinkedInResult> {
    await this.requireWriteAccount(accountId);
    await this.requireOwned(accountId, kind, id);
    if (Object.keys(fields).some(k => !["name", "status", "intendedStatus", "dailyBudget", "totalBudget", "unitCost", "runSchedule", "targetingCriteria", "content"].includes(k))) {
      throw new Error("unsupported_sandbox_update_field");
    }
    return this.request("POST", `/adAccounts/${accountId}/${kind}/${encodeURIComponent(nativeEntityId(kind, id))}`,
      { patch: { $set: fields } }, { "X-RestLi-Method": "PARTIAL_UPDATE" });
  }

  async renameAccount(accountId: string, name: string): Promise<LinkedInResult> {
    await this.requireWriteAccount(accountId);
    return this.request("POST", `/adAccounts/${accountId}`, { patch: { $set: { name } } }, { "X-RestLi-Method": "PARTIAL_UPDATE" });
  }

  async deleteDraftCreative(accountId: string, id: string): Promise<LinkedInResult> {
    await this.requireWriteAccount(accountId);
    const creative = await this.requireOwned(accountId, "creatives", id);
    if (creative.intendedStatus !== "DRAFT") throw new Error(`delete_draft_only: LinkedIn deletes DRAFT ads only, this one is ${creative.intendedStatus}. Archive it with linkedin_update_entity intendedStatus ARCHIVED.`);
    return this.request("DELETE", `/adAccounts/${accountId}/creatives/${encodeURIComponent(nativeEntityId("creatives", id))}`, undefined, {"X-RestLi-Method":"DELETE"});
  }

  private async requireOwned(accountId: string, kind: string, id: string): Promise<NativeObject> {
    if (!/^\d+$/.test(id) && !/^urn:li:sponsoredCreative:\d+$/.test(id)) throw new Error("invalid_object_id");
    const object = await this.read(`/adAccounts/${accountId}/${kind}/${encodeURIComponent(nativeEntityId(kind, id))}`);
    if (object.account !== `urn:li:sponsoredAccount:${accountId}`) throw new Error("object_account_mismatch");
    return object;
  }

  private async request(method: string, path: string, body?: NativeObject, headers: Record<string, string> = {}): Promise<LinkedInResult> {
    if (!/^\/(adAccounts|adAccountUsers|organizationAcls|organizations|adTargetingFacets|adTargetingEntities|audienceCounts|adAnalytics|creatives|images|videos|posts)(?:[/?]|$)/.test(path) || /[\\#\s]/.test(path) || /\.\.|%2e|%2f|%5c/i.test(path)) throw new Error("invalid_linkedin_path");
    if (!/^\d{6}$/.test(this.version)) throw new Error("invalid_api_version");
    const response = await this.transport(`https://api.linkedin.com/rest${path}`, {
      method, redirect: "manual", signal: AbortSignal.timeout(30000),
      headers: { authorization: `Bearer ${this.token}`, "LinkedIn-Version": this.version,
        "X-Restli-Protocol-Version": "2.0.0", "content-type": "application/json", ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let data: NativeObject = {};
    if (text) { try { data = JSON.parse(text); } catch { throw new Error(`linkedin_non_json_${response.status}`); } }
    if (!response.ok) {
      const message = (String(data.message || "request_failed") + (data.errorDetails ? " " + JSON.stringify(data.errorDetails) : "")).replaceAll(this.token, "[redacted]").slice(0, 600);
      throw new Error(`linkedin_http_${response.status}: ${message}`);
    }
    const id = response.headers.get("x-restli-id") ?? (data.id === undefined ? (typeof data.value?.creative === "string" ? data.value.creative : undefined) : String(data.id));
    return { status: response.status, ...(id ? { id } : {}), data };
  }
}

function numericId(id: string): void { if (!/^\d+$/.test(id)) throw new Error("invalid_account_id"); }
export function nativeEntityId(kind: string, id: string): string {
  return kind === "creatives" && /^\d+$/.test(id) ? `urn:li:sponsoredCreative:${id}` : id;
}
function urnId(value: unknown, kind: string): string {
  if (typeof value !== "string" || !new RegExp(`^urn:li:${kind}:\\d+$`).test(value)) throw new Error("invalid_parent_urn");
  return value.split(":").pop()!;
}
