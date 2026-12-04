import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { readMutationState, mutationEntity, mutationPreviewArgs } from "../src/mutation-audit";
import { collect } from "../src/registry";
import type { CollectedTool } from "../src/registry";
describe("native mutation audit snapshots", () => {
  it("captures only the target entity, with credentials removed", async () => {
    const handler = vi.fn(async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify({
            data: [
              {
                id: "1",
                status: "ACTIVE",
                daily_budget: "100",
                access_token: "secret",
              },
              { id: "2", status: "PAUSED" },
            ],
          }),
        },
      ],
    }));
    const tool: CollectedTool = {
      name: "meta_get_campaigns",
      description: "",
      shape: { adAccountId: z.string(), limit: z.number() },
      handler,
    };
    expect(
      await readMutationState(
        "meta_ads",
        { adAccountId: "act_a", campaignId: "1" },
        [tool],
      ),
    ).toEqual({
      availability: "captured",
      entity: { id: "1", status: "ACTIVE", daily_budget: "100" },
    });
    expect(handler).toHaveBeenCalledWith({ adAccountId: "act_a", limit: 100 });
  });
  it("never invents a before-state when readback fails or returns another entity", async () => {
    const tool: CollectedTool = {
      name: "meta_get_campaigns",
      description: "",
      shape: { adAccountId: z.string() },
      handler: async () => ({ isError: true }),
    };
    expect(
      await readMutationState(
        "meta_ads",
        { adAccountId: "act_a", campaignId: "1" },
        [tool],
      ),
    ).toMatchObject({ availability: "unavailable", entity_id: "1" });
    expect(
      await readMutationState(
        "meta_ads",
        { adAccountId: "act_a", name: "New" },
        [],
      ),
    ).toMatchObject({ availability: "no_single_entity" });
  });
  it("takes an ad ID before its parent campaign and excludes unscoped parent paths", async () => {
    expect(mutationEntity({ adId: "7", campaignId: "8" })).toEqual({
      kind: "ad",
      id: "7",
    });
    const handler = vi.fn(async () => ({
      content: [{ type: "text", text: '{"data":[]}' }],
    }));
    await readMutationState(
      "meta_ads",
      { adAccountId: "act_a", adId: "7", adSetId: "foreign-parent" },
      [
        {
          name: "meta_get_ads",
          description: "",
          shape: { adAccountId: z.string(), adSetId: z.string().optional() },
          handler,
        },
      ],
    );
    expect(handler).toHaveBeenCalledWith({ adAccountId: "act_a" });
  });
});

describe("strict X workspace audit", () => {
  it("previews real strict X handlers without adding validateOnly", async () => {
    const tool = collect("x_ads", {accessToken:"unused",allowedAccountIds:["abc"],scope:"ads.read ads.write"}).find(t=>t.name==="x_ads_update_campaign")!;
    const args=mutationPreviewArgs(tool,{account_id:"abc",campaign_id:"c",name:"Updated",confirm:true});
    expect(args).not.toHaveProperty("validateOnly");
    expect(JSON.parse((await tool.handler(args) as any).content[0].text).applied).toBe(false);
    expect(mutationPreviewArgs({shape:{validateOnly:z.boolean()}},{confirm:true})).toEqual({confirm:false,validateOnly:false});
  });
  it("reads the X line item independently of its parent campaign",async()=>{
    const handler=vi.fn(async()=>({content:[{type:"text",text:'{"data":{"id":"group","campaign_id":"parent","entity_status":"PAUSED"}}'}]}));
    expect(await readMutationState("x_ads",{account_id:"abc",line_item_id:"group",campaign_id:"parent"},[{name:"x_ads_get_line_item",description:"",shape:{account_id:z.string(),line_item_id:z.string()},handler}])).toMatchObject({availability:"captured",entity:{id:"group"}});
    expect(handler).toHaveBeenCalledWith({account_id:"abc",line_item_id:"group"});
  });
});
