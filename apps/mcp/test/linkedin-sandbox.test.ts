import { describe, it, expect, vi } from "vitest";
import { LinkedInSandbox } from "../src/sources/linkedin_ads/sandbox";
const response = (data: unknown, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers });
describe("LinkedIn sandbox mutation boundary", () => {
  it("does not bind the default runtime fetch to the API client", async () => {
    const transport = vi.fn(function (this: unknown) {
      if (this instanceof LinkedInSandbox) throw new TypeError("Illegal invocation");
      return Promise.resolve(response({ id: 123, test: true }));
    });
    vi.stubGlobal("fetch", transport);
    try {
      await expect(new LinkedInSandbox("secret").requireTestAccount("123"))
        .resolves.toMatchObject({ id: 123, test: true });
      expect(transport).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it.each([false, undefined, "true"])("refuses account.test=%s before any mutation", async test => {
    const transport = vi.fn().mockResolvedValue(response({id:123,test}));
    const client = new LinkedInSandbox("secret", "202608", transport);
    await expect(client.create("123", "adCampaignGroups", {account:"urn:li:sponsoredAccount:123",status:"DRAFT"})).rejects.toThrow("test_account_required");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0][1].method).toBe("GET");
  });
  it("rejects cross-account parent objects", async () => {
    const transport=vi.fn().mockResolvedValueOnce(response({id:123,test:true})).mockResolvedValueOnce(response({account:"urn:li:sponsoredAccount:999"}));
    await expect(new LinkedInSandbox("secret","202608",transport).create("123","adCampaigns",{account:"urn:li:sponsoredAccount:123",campaignGroup:"urn:li:sponsoredCampaignGroup:8",status:"PAUSED"})).rejects.toThrow("object_account_mismatch");
    expect(transport.mock.calls.every((c:any)=>c[1].method==="GET")).toBe(true);
  });
  it("reads creation IDs from the Rest.li header with an empty body", async () => {
    const transport=vi.fn().mockResolvedValue(new Response(null,{status:201,headers:{"x-restli-id":"123"}}));
    const result=await new LinkedInSandbox("secret","202608",transport).createAccount("GETMCPADS_TEST_EUR","EUR","urn:li:organization:456");
    expect(result.id).toBe("123");
    const request=transport.mock.calls[0][1];
    expect(JSON.parse(request.body).test).toBe(true);
    expect(request.redirect).toBe("manual");
  });
  it.each([429,500,503])("never blindly retries a failed creation (%s)",async status=>{
    const transport=vi.fn().mockResolvedValue(response({message:"failed"},status));
    await expect(new LinkedInSandbox("secret","202608",transport).createAccount("GETMCPADS_TEST_EUR","EUR","urn:li:organization:456")).rejects.toThrow(`linkedin_http_${status}`);
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("redacts the credential from provider errors",async()=>{
    const transport=vi.fn().mockResolvedValue(response({message:"bad secret"},400));
    await expect(new LinkedInSandbox("secret","202608",transport).read("/adAccounts")).rejects.toThrow("bad [redacted]");
  });
  it.each(["//evil.test", "/adAccounts/../posts", "/adAccounts/%2e%2e/posts", "/adAccounts/1#x"])("blocks invalid request path %s",async path=>{
    const transport=vi.fn();
    await expect(new LinkedInSandbox("secret","202608",transport).read(path)).rejects.toThrow("invalid_linkedin_path");
    expect(transport).not.toHaveBeenCalled();
  });
  it("uses scoped creative routes and parses inline action IDs", async () => {
    const transport=vi.fn()
      .mockResolvedValueOnce(response({id:123,test:true,reference:"urn:li:organization:456"}))
      .mockResolvedValueOnce(response({account:"urn:li:sponsoredAccount:123"}))
      .mockResolvedValueOnce(response({value:{creative:"urn:li:sponsoredCreative:99"}}));
    const result=await new LinkedInSandbox("secret","202608",transport).createInline("123","8","Test","urn:li:video:abc");
    expect(result.id).toBe("urn:li:sponsoredCreative:99");
    expect(transport.mock.calls[2][0]).toBe("https://api.linkedin.com/rest/adAccounts/123/creatives?action=createInline");
    const body=JSON.parse(transport.mock.calls[2][1].body).creative;
    expect(body.intendedStatus).toBe("DRAFT");
    expect(body.inlineContent.post.distribution.feedDistribution).toBe("NONE");
    expect(body.inlineContent.post.adContext.dscAdAccount).toBe("urn:li:sponsoredAccount:123");
  });
  it("refuses deletion of a non-draft creative", async () => {
    const transport=vi.fn().mockResolvedValueOnce(response({id:123,test:true})).mockResolvedValueOnce(response({account:"urn:li:sponsoredAccount:123",intendedStatus:"ACTIVE"}));
    await expect(new LinkedInSandbox("secret","202608",transport).deleteDraftCreative("123","99")).rejects.toThrow("delete_draft_only");
    expect(transport.mock.calls.every((c:any)=>c[1].method==="GET")).toBe(true);
  });
  it("uses creative URN keys for numeric-ID updates and deletes", async () => {
    const transport=vi.fn(async (url: string, init: RequestInit) => {
      if(url.endsWith('/adAccounts/123'))return response({id:123,test:true});
      expect(url).toBe('https://api.linkedin.com/rest/adAccounts/123/creatives/urn%3Ali%3AsponsoredCreative%3A99');
      return init.method==='GET' ? response({account:'urn:li:sponsoredAccount:123',intendedStatus:'DRAFT'}) : new Response(null,{status:204});
    });
    const api=new LinkedInSandbox('secret','202608',transport);
    await api.update('123','creatives','99',{name:'Updated'});
    await api.deleteDraftCreative('123','99');
    expect(transport.mock.calls.filter(c=>c[1].method==='POST'||c[1].method==='DELETE')).toHaveLength(2);
  });
  it("refuses video finalization for an unrelated organization", async()=>{
    const transport=vi.fn().mockResolvedValueOnce(response({id:123,test:true,reference:"urn:li:organization:456"})).mockResolvedValueOnce(response({owner:"urn:li:organization:999"}));
    await expect(new LinkedInSandbox("secret","202608",transport).finalizeVideo("123","urn:li:video:abc","upload-token",["part"])).rejects.toThrow("asset_account_mismatch");
    expect(transport.mock.calls.every((c:any)=>c[1].method==="GET")).toBe(true);
  });
  it("keeps native error details for diagnosing parameters", async()=>{
    const transport=vi.fn().mockResolvedValue(response({message:"Invalid param",errorDetails:{inputErrors:[{code:"INVALID_CONTENT_OWNERSHIP"}]}},400));
    await expect(new LinkedInSandbox("secret","202608",transport).read("/adAccounts")).rejects.toThrow("INVALID_CONTENT_OWNERSHIP");
  });

});
