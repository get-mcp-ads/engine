import Ajv from "ajv";
import { RESULT_SCHEMA } from "../src/tool-quality";
import { describe, it, expect, vi } from "vitest";
import { callTool, listTools } from "../src/gateway";
import { metaObservation } from "../src/alert-internal";
import { alertConfigSchema } from "@get-mcp-ads/data/alerts";
import type { Sql } from "../src/db";
import { collect } from "../src/registry";
import { z } from "zod";
const account = {
  orgId: crypto.randomUUID(),
  clerkUserId: "pilot",
  plan: "enterprise" as const,
  orgCreatedAt: "2026-01-01",
  dev: false,
};
describe("Private alert MCP surface", () => {
  it("discovers and routes in-place updates only for enrolled Meta users", async () => {
    const config = alertConfigSchema.parse({
      name: "ROAS",
      account_id: "act_1",
      campaign_id: "10",
      metric: "roas",
      period: "last_7_complete_days",
      comparison: "below",
      threshold: 2,
    });
    const args = {
      id: crypto.randomUUID(),
      revision: 2,
      request_id: crypto.randomUUID(),
      config,
      preview_only: false,
    };
    const sql = vi.fn(async (parts: TemplateStringsArray) =>
      parts.join("").includes("SELECT m.user_id FROM orgs o JOIN memberships m")
        ? [{ user_id: "allowed" }]
        : [],
    ) as unknown as Sql;
    const alerts = vi.fn(async () => ({
      data: { alert: { id: args.id, revision: 3 } },
    }));
    const env = { DATA_CONTROL: { sheets: vi.fn(), alerts } };
    const tools = await listTools(sql, account);
    for (const source of [
      "google_ads",
      "tiktok_ads",
      "pinterest_ads",
      "bing_ads",
      "x_ads",
      "apple_ads",
      "rtb_house",
      "reddit_ads",
      "snapchat_ads",
    ])
      expect(
        (await listTools(sql, account, source)).some(
          (t) => t.name === "update_alert",
        ),
      ).toBe(true);
    expect(tools.some((t) => t.name === "update_alert")).toBe(true);
    for (const tool of tools)
      expect(tool.outputSchema, tool.name).toBeDefined();
    expect(
      (await listTools(sql, account, "linkedin_ads")).some(
        (t) => t.name === "update_alert",
      ),
    ).toBe(false);
    for (const routed of [false, true]) {
      const result = await callTool(
        routed ? "run_tool" : "update_alert",
        routed ? { name: "update_alert", arguments: args } : args,
        account,
        sql,
        env,
      );
      expect(result.isError).not.toBe(true);
      expect(
        new Ajv({ strict: false }).validate(
          RESULT_SCHEMA,
          result.structuredContent,
        ),
      ).toBe(true);
    }
    expect(alerts).toHaveBeenCalledTimes(2);
    expect(alerts).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: "update_alert",
        orgId: account.orgId,
        clerkUserId: "pilot",
        args,
      }),
    );
    const hidden = vi.fn(async () => []) as unknown as Sql;
    expect(
      (await callTool("update_alert", args, account, hidden, env)).isError,
    ).toBe(true);
    expect(
      (
        await callTool(
          "run_tool",
          { name: "update_alert", arguments: args },
          account,
          hidden,
          env,
        )
      ).isError,
    ).toBe(true);
    expect(alerts).toHaveBeenCalledTimes(2);
  });
  it("hides all alert tools from discovery and refuses direct/routed calls for outsiders", async () => {
    const sql = vi.fn(async () => []) as unknown as Sql,
      alerts = vi.fn(),
      env = { DATA_CONTROL: { sheets: vi.fn(), alerts } };
    expect(
      (await listTools(sql, account)).some((t) => t.name === "prepare_alert"),
    ).toBe(false);
    for (const tool of ["get_capabilities", "search_tools", "describe_tool"]) {
      const r = await callTool(
        tool,
        tool === "describe_tool"
          ? { name: "prepare_alert" }
          : tool === "search_tools"
            ? { query: "alert" }
            : {},
        account,
        sql,
        env,
      );
      if (tool === "describe_tool") expect(r.isError).toBe(true);
      else expect(JSON.stringify(r)).not.toContain("prepare_alert");
    }
    expect((await callTool("list_alerts", {}, account, sql, env)).isError).toBe(
      true,
    );
    expect(
      (
        await callTool(
          "run_tool",
          { name: "list_alerts", arguments: {} },
          account,
          sql,
          env,
        )
      ).isError,
    ).toBe(true);
    expect(alerts).not.toHaveBeenCalled();
  });
  it("binds the authenticated identity, rejects overrides and hides other-source endpoints", async () => {
    const sql = vi.fn(async (parts: TemplateStringsArray) =>
      parts.join("").includes("SELECT m.user_id FROM orgs o JOIN memberships m")
        ? [{ user_id: "allowed" }]
        : [],
    ) as unknown as Sql;
    const alerts = vi.fn(async () => ({ data: { alerts: [] } })),
      env = { DATA_CONTROL: { sheets: vi.fn(), alerts } };
    expect(
      (await listTools(sql, account)).some((t) => t.name === "prepare_alert"),
    ).toBe(true);
    expect(
      (await listTools(sql, account, "linkedin_ads")).some(
        (t) => t.name === "prepare_alert",
      ),
    ).toBe(false);
    expect(
      (await callTool("list_alerts", {}, account, sql, env)).isError,
    ).not.toBe(true);
    expect(alerts).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: account.orgId,
        clerkUserId: "pilot",
        args: {},
      }),
    );
    expect(
      (
        await callTool(
          "list_alerts",
          { userId: "someone-else" },
          account,
          sql,
          env,
        )
      ).isError,
    ).toBe(true);
    expect(
      (await callTool("list_alerts", {}, account, sql, env, "linkedin_ads"))
        .isError,
    ).toBe(true);
    expect(alerts).toHaveBeenCalledTimes(1);
  });
});
it("sends campaign filters to every native insights query and refuses conflicting scopes", async () => {
  const requests: URL[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      requests.push(new URL(String(input)));
      return Response.json({
        data: [
          {
            campaign_id: "10",
            spend: "100",
            actions: [{ action_type: "omni_purchase", value: "3" }],
            action_values: [{ action_type: "omni_purchase", value: "450" }],
          },
        ],
      });
    }),
  );
  try {
    const tool = collect("meta_ads", { accessToken: "test-token" }).find(
      (t) => t.name === "meta_get_insights",
    )!;
    const args = {
      adAccountId: "act_1",
      level: "campaign",
      campaignIds: ["10"],
      metrics: ["spend", "actions", "action_values"],
      timeRange: { since: "2026-09-01", until: "2026-09-07" },
    };
    const result = (await tool.handler(
      z.object(tool.shape).parse(args),
    )) as any;
    expect(result.isError).not.toBe(true);
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests)
      expect(JSON.parse(request.searchParams.get("filtering")!)).toEqual([
        { field: "campaign.id", operator: "IN", value: ["10"] },
      ]);
    const count = requests.length;
    for (const conflict of [
      { level: "account" },
      { includeAccountTotals: true },
      { adIds: ["20"] },
    ]) {
      expect(
        (
          (await tool.handler(
            z.object(tool.shape).parse({ ...args, ...conflict }),
          )) as any
        ).isError,
      ).toBe(true);
    }
    expect(requests).toHaveLength(count);
  } finally {
    vi.unstubAllGlobals();
  }
});
it.each(["adset", "ad"])(
  "preserves parent and active filters in every %s native query",
  async (level) => {
    const requests: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        requests.push(new URL(String(url)));
        return new Response(
          JSON.stringify({
            data: [
              {
                account_id: "1",
                campaign_id: "10",
                adset_id: "20",
                ad_id: "30",
                spend: "100",
                actions: [],
                action_values: [],
              },
            ],
          }),
        );
      }),
    );
    try {
      const tool = collect("meta_ads", { accessToken: "fixture" }).find(
        (t) => t.name === "meta_get_insights",
      )!;
      const result = (await tool.handler(
        z.object(tool.shape).parse({
          adAccountId: "act_1",
          level,
          campaignIds: ["10"],
          ...(level === "ad" ? { adsetIds: ["20"] } : {}),
          effectiveStatus: "ACTIVE",
          metrics: ["spend", "actions", "action_values"],
          timeRange: { since: "2026-09-01", until: "2026-09-07" },
          timeIncrement: "all_days",
        }),
      )) as any;
      expect(result.isError).not.toBe(true);
      expect(JSON.parse(result.content[0].text).error).toBeUndefined();
      expect(requests.length).toBeGreaterThan(0);
      for (const request of requests) {
        expect(request.pathname).toContain("/act_1/insights");
        expect(request.searchParams.get("level")).toBe(level);
        expect(request.searchParams.get("time_increment")).toBe("all_days");
        const filters = JSON.parse(request.searchParams.get("filtering")!);
        expect(filters).toContainEqual({
          field: "campaign.id",
          operator: "IN",
          value: ["10"],
        });
        expect(filters).toContainEqual({
          field: `${level}.effective_status`,
          operator: "IN",
          value: ["ACTIVE"],
        });
        if (level === "ad")
          expect(filters).toContainEqual({
            field: "adset.id",
            operator: "IN",
            value: ["20"],
          });
      }
    } finally {
      vi.unstubAllGlobals();
    }
  },
);
describe("Meta purchase normalization", () => {
  const config = alertConfigSchema.parse({
    name: "ROAS",
    account_id: "act_1",
    campaign_id: "10",
    metric: "roas",
    period: "last_7_complete_days",
    comparison: "below",
    threshold: 2,
  });
  const normalize = (row: any, complete = true) =>
    metaObservation(
      {
        data: row ? [row] : [],
        reporting_context: { pagination_exhausted: complete },
      },
      config,
      { since: "2026-09-01", until: "2026-09-07" },
      { currency: "EUR", timezone: "Europe/Paris" },
      "2026-09-08T08:00:00Z",
    );
  it("selects exactly one purchase definition without double-counting aliases", () => {
    const r = normalize({
      campaign_id: "10",
      spend: "100",
      actions: [
        { action_type: "omni_purchase", value: "3" },
        { action_type: "offsite_conversion.fb_pixel_purchase", value: "3" },
      ],
      action_values: [{ action_type: "omni_purchase", value: "450" }],
    });
    expect(r).toMatchObject({ spend: 100, purchases: 3, purchase_value: 450 });
  });
  it("rejects partial reports and distinguishes absent data from explicit zero", () => {
    expect(() => normalize({}, false)).toThrow();
    expect(normalize(null).spend).toBeNull();
    expect(normalize({ campaign_id: "10", spend: "100" }).purchases).toBeNull();
    expect(
      normalize({ campaign_id: "10", spend: "100", actions: [] }).purchases,
    ).toBe(0);
  });
});

it("computes Meta share metrics over complete query results", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              { ad_id: "1", spend: "25" },
              { ad_id: "2", spend: "75" },
            ],
          }),
        ),
    ),
  );
  try {
    const tool = collect("meta_ads", { accessToken: "fixture" }).find(
      (t) => t.name === "meta_get_insights",
    )!;
    const response = (await tool.handler(
      z
        .object(tool.shape)
        .parse({
          adAccountId: "act_1",
          level: "ad",
          metrics: ["spendShare"],
          timeRange: { since: "2026-09-01", until: "2026-09-07" },
        }),
    )) as any;
    expect(response.isError).not.toBe(true);
    expect(
      JSON.parse(response.content[0].text).data.map(
        (row: any) => row.spendShare,
      ),
    ).toEqual([25, 75]);
  } finally {
    vi.unstubAllGlobals();
  }
});
