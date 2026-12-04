import { afterEach, describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { SHEET_APP_HTML } from "../src/sheet-app-markup";

const fixture = () => ({
  export: {
    id: "c5949f7a-c0b9-45f1-a1ca-12da40457e87",
    revision: 3,
    state: "draft",
    spreadsheet_url: null,
    next_run_at: null,
    error_message: null,
    config: {
      name: "Meta spend",
      query: {
        source: "meta_ads",
        account_ids: ["act_123"],
        level: "account",
        dimensions: ["date", "hour"],
        metrics: ["spend"],
        filters: [{ field: "spend", operator: "gte", value: 10 }],
        filter_groups: [
          [{ field: "hour", operator: "in", value: ["08", "09"] }],
          [{ field: "hour", operator: "eq", value: "12" }],
        ],
      },
      period: { type: "today" },
      schedule: {
        type: "hourly",
        time: "08:00",
        timezone: "Europe/Paris",
        weekday: 1,
      },
      target: {
        type: "new",
        title: "Meta spend",
        sheet_name: "Data",
        replace_existing_tab: false,
      },
      google_connection_id: "google-1",
    },
  },
  accounts: [
    { source: "meta_ads", account_id: "act_123" },
    { source: "tiktok_ads", account_id: "456" },
  ],
  catalog: {
    meta_ads: { name: "Meta Ads" },
    tiktok_ads: { name: "TikTok Ads" },
  },
  connections: [
    { id: "google-1", label: "owner@example.test", created_at: "2026-09-16" },
  ],
  limits: { intervalMinutes: 60 },
  jobs: [],
  connect_url:
    "https://app.example.com/exports/c5949f7a-c0b9-45f1-a1ca-12da40457e87/google",
});
const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach((dom) => dom.window.close()));
it("preserves ChatGPT Ads native IDs and reporting fields through the Sheets card", async () => {
  const data: any = fixture();
  data.export.config.name = "ChatGPT Ads results";
  data.export.config.query = { source: "openai_ads", account_ids: ["adacct_native-account"], level: "ad", dimensions: ["date", "ad_id", "ad_name"], metrics: ["spend", "post_click_cvr", "order_created_attributed_sales"] };
  data.accounts = [{ source: "openai_ads", account_id: "adacct_native-account" }];
  data.catalog = { openai_ads: { name: "ChatGPT Ads" } };
  const h = await mount(data);
  expect(h.get("scope").textContent).toContain("ChatGPT Ads");
  h.input("name", "ChatGPT Ads by ad");
  await h.click("start-export");
  expect(h.tools().map(t => t.params.name)).toEqual(["update_sheet_export", "start_sheet_export"]);
  expect(h.tools()[0].params.arguments.config.query).toEqual(data.export.config.query);
});
it("keeps read-only export history available while disabling edits and execution", async () => {
  const payload = { ...fixture(), read_only: true };
  payload.export.state = "active";
  const h = await mount(payload);
  for (const id of ["run", "pause", "connect-other", "pick-file", "name", "connection", "period", "frequency"])
    expect(h.get(id).disabled, id).toBe(true);
  for (const id of ["settings", "schedule"])
    expect(h.get(id).hasAttribute("data-locked"), id).toBe(true);
  await h.row("schedule");
  expect(h.get("schedule").open).toBe(false);
  expect(h.get("foot").hidden).toBe(true);
  expect(h.get("subtitle").textContent).toContain("Read only");
  await h.click("run");
  expect(h.tools()).toHaveLength(0);
  await h.click("refresh-status");
  expect(h.tools().map((m) => m.params.name)).toEqual(["open_sheet_export"]);
});
async function mount(
  payload: any = fixture(),
  caps: any = { serverTools: {}, message: { text: {} }, openLinks: {} },
  responses: Record<string, any> = {},
  clock = false,
  init: { hostContext?: any; holdInit?: boolean } = {},
) {
  const dom = new JSDOM(SHEET_APP_HTML, {
    runScripts: "outside-only",
    pretendToBeVisual: clock,
    url: "https://sandbox.test",
  });
  windows.push(dom);
  const w = dom.window,
    calls: any[] = [];
  let saved = structuredClone(payload), releaseInit = () => {};
  const deliver = (message: any) =>
    w.dispatchEvent(
      new w.MessageEvent("message", {
        source: host as any,
        data: { jsonrpc: "2.0", ...message },
      }),
    );
  const host = {
    postMessage(m: any) {
      calls.push(m);
      if (!m.id) return;
      let result: any = {};
      if (m.method === "ui/initialize")
        result = { hostCapabilities: caps, hostContext: { theme: "light", ...(init.hostContext ?? {}) } };
      if (m.method === "tools/call") {
        if (m.params.name === "update_sheet_export") {
          saved.export.config = structuredClone(m.params.arguments.config);
          saved.export.revision++;
        }
        if (m.params.name === "start_sheet_export") {
          saved.jobs = [{ id: "first-job", state: "queued", row_count: 0 }];
          saved.export.state = "active";
          saved.export.spreadsheet_url =
            "https://docs.google.com/spreadsheets/d/test_file/edit";
        }
        result = { structuredContent: structuredClone(saved) };
      }
      result = responses[m.params?.name] || responses[m.method] || result;
      if (m.method === "ui/initialize" && init.holdInit) { const r = result; releaseInit = () => deliver({ id: m.id, result: r }); return; }
      queueMicrotask(() => deliver({ id: m.id, result }));
    },
  };
  Object.defineProperty(w, "parent", { value: host });
  (w as any).ResizeObserver = class {
    observe() {}
  };
  let now = Date.now(), timerId = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  if (clock) {
    (w as any).Date.now = () => now;
    (w as any).setTimeout = (fn: () => void, ms = 0) => { const id = ++timerId; timers.set(id, { fn, at: now + ms }); return id; };
    (w as any).clearTimeout = (id: number) => timers.delete(id);
  }
  w.eval(SHEET_APP_HTML.match(/<script>([\s\S]*)<\/script>/)![1]);
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  await settle();
  const notify = (p: any) =>
    deliver({
      method: "ui/notifications/tool-result",
      params: { structuredContent: structuredClone(p) },
    });
  notify(payload);
  const get = (id: string) => w.document.getElementById(id) as any;
  const input = (id: string, value: string) => {
    get(id).value = value;
    get(id).dispatchEvent(new w.Event("input", { bubbles: true }));
    get(id).dispatchEvent(new w.Event("change", { bubbles: true }));
  };
  const click = async (id: string) => {
    get(id).click();
    await settle();
  };
  const tools = () => calls.filter((m) => m.method === "tools/call");
  const primary = () => get("start-label").textContent;
  const blocked = () => get("start-export").getAttribute("aria-disabled") === "true";
  const row = async (id: string) => {
    w.document.querySelector("#" + id + " > summary").click();
    await settle();
  };
  const target = async (type: string) => {
    w.document.querySelector('[data-target="' + type + '"]').click();
    await settle();
  };
  const advance = async (ms: number) => {
    now += ms;
    for (let round = 0; round < 5; round++) {
      const ready = [...timers.entries()].filter(([, t]) => t.at <= now);
      if (!ready.length) break;
      ready.forEach(([id]) => timers.delete(id)); ready.forEach(([, t]) => t.fn()); await settle();
    }
  };
  const change = (fn: (saved: any) => void) => fn(saved);
  return { w, get, input, click, calls, tools, notify, settle, primary, blocked, row, target, advance, change, deliver, releaseInit: async () => { releaseInit(); await settle(); } };
}

describe("compact Sheets card through the host bridge", () => {
  it("shows the ChatGPT Ads attribution choice and retains it when saving destination settings", async () => {
    const payload: any = fixture();
    payload.export.config.query = {source: "openai_ads", account_ids: ["adacct_reporting"], level: "campaign", dimensions: ["date", "campaign_id", "country"], metrics: ["spend", "clicks"], filters: [], openai_ads_options: {attribution_window_days: 7, view_through_attribution_window_days: 0, attribution_time_basis: "conversion_time"}};
    payload.catalog = {openai_ads: {name: "ChatGPT Ads"}};
    const h = await mount(payload);
    expect(h.get("report-details").textContent).toContain("7-day click, view-through excluded, by conversion date");
    expect(h.get("report-details").textContent).toContain("date, campaign_id, country");
    h.input("name", "ChatGPT Ads countries");
    await h.click("start-export");
    const update = h.tools().find((m: any) => m.params.name === "update_sheet_export");
    expect(update?.params.arguments.config.query).toEqual(payload.export.config.query);
  });

  it("keeps the requested source/accounts read-only and folds known settings", async () => {
    const h = await mount();
    expect(h.get("scope").textContent).toBe("Meta Ads · act_123");
    expect(h.get("columns").textContent).toBe("Spend");
    expect(h.get("dims").textContent).toBe("By day and hour · 3 filters");
    expect(h.get("report-details").textContent).toContain("spend");
    expect(h.get("report-details").textContent).toContain("date, hour");
    expect(h.get("settings").open).toBe(false);
    expect(h.get("schedule").open).toBe(false);
    expect(h.get("dest-main").textContent).toBe("“Meta spend”");
    expect(h.get("dest-sub").textContent + h.get("dest-account").textContent).toBe(
      "New spreadsheet · Tab Data · owner@example.test",
    );
    expect(h.get("when-main").textContent).toBe("Today");
    expect(h.get("when-sub").textContent).toBe("Every hour, Paris time");
    expect(
      h.w.document.querySelector("#source, #accounts input, #add-or"),
    ).toBeNull();
    expect(h.get("report-details").textContent).toContain("act_123");
    expect(h.get("report-details").textContent).not.toContain("456");
    expect(h.get("filter-expression").textContent).toContain(
      'spend ≥ 10\nAND\n(\n  (hour is one of ["08","09"])\n  OR\n  (hour is "12")\n)',
    );
  });
  it("preserves the entire query and exact filter semantics when editing destination and schedule", async () => {
    const payload = fixture();
    const h = await mount(payload);
    await h.target("existing");
    h.input(
      "file-id",
      "https://docs.google.com/spreadsheets/d/existing_file/edit",
    );
    h.input("existing-tab", "Meta hourly");
    h.input("frequency", "daily");
    await h.click("start-export");
    expect(h.tools().map((t) => t.params.name)).toEqual([
      "update_sheet_export",
      "start_sheet_export",
    ]);
    expect(h.tools()[0].params.arguments.config.query).toEqual(
      payload.export.config.query,
    );
    expect(h.tools()[0].params.arguments.config.target).toMatchObject({
      type: "existing",
      spreadsheet_id: "existing_file",
      sheet_name: "Meta hourly",
      replace_existing_tab: false,
    });
    expect(h.tools()[1].params.arguments).toEqual({
      id: payload.export.id,
      revision: 4,
      confirm: true,
    });
    expect(h.get("foot").hidden).toBe(true);
    expect(h.get("result").hidden).toBe(false);
  });
  it("never invents a report when omitted and routes completion back to the conversation", async () => {
    const p: any = fixture();
    delete p.export.config.query;
    const h = await mount(p);
    expect(h.get("scope").textContent).toBe("Data request incomplete");
    expect(h.get("report").hidden).toBe(true);
    expect(h.primary()).toBe("Complete in chat");
    await h.click("start-export");
    expect(h.tools()).toHaveLength(0);
    expect(
      h.calls.find((m) => m.method === "ui/message")?.params.content[0].text,
    ).toContain(p.export.id);
    await h.click("edit-report");
    expect(h.tools()).toHaveLength(0);
  });
  it("opens missing dates and blocks activation until resolved", async () => {
    const p: any = fixture();
    delete p.export.config.period;
    const h = await mount(p);
    expect(h.get("schedule").open).toBe(true);
    expect(h.get("when-main").textContent).toBe("Choose the dates");
    expect(h.blocked()).toBe(true);
    expect(h.get("missing").textContent).toBe("Choose the dates.");
    await h.click("start-export");
    expect(h.tools()).toHaveLength(0);
    h.input("period", "today");
    expect(h.blocked()).toBe(false);
  });
  it("chooses a sole Google connection visibly, saves it before activation, and never guesses among multiple", async () => {
    const p: any = fixture();
    delete p.export.config.google_connection_id;
    const h = await mount(p);
    expect(h.get("connection").value).toBe("google-1");
    expect(h.get("dest-account").textContent).toBe("owner@example.test");
    await h.click("start-export");
    expect(h.tools()[0].params.arguments.config.google_connection_id).toBe(
      "google-1",
    );
    p.connections.push({ id: "google-2", label: "other@example.test" });
    const multiple = await mount(p);
    expect(multiple.get("connection").value).toBe("");
    expect(multiple.get("settings").open).toBe(true);
    expect(multiple.blocked()).toBe(true);
    expect(multiple.get("missing").textContent).toBe("Choose a Google account.");
    await multiple.click("start-export");
    expect(multiple.tools()).toHaveLength(0);
  });
  it("resets destructive consent when the file, tab or connection changes", async () => {
    const p: any = fixture();
    Object.assign(p.export.config.target, {
      type: "existing",
      spreadsheet_id: "original",
      replace_existing_tab: true,
    });
    p.connections.push({ id: "google-2", label: "other@example.test" });
    const h = await mount(p);
    expect(h.get("file-field").hidden).toBe(false);
    expect(h.get("replace").checked).toBe(true);
    h.input("existing-tab", "Another tab");
    expect(h.get("replace").checked).toBe(false);
    h.get("replace").checked = true;
    h.input("file-id", "another");
    expect(h.get("replace").checked).toBe(false);
    h.get("replace").checked = true;
    h.input("connection", "google-2");
    expect(h.get("replace").checked).toBe(false);
    await h.click("start-export");
    expect(
      h.tools()[0].params.arguments.config.target.replace_existing_tab,
    ).toBe(false);
  });
  it("does not overwrite unsaved edits with a host notification or an older revision", async () => {
    const h = await mount();
    h.input("frequency", "daily");
    const newer = fixture();
    newer.export.revision = 4;
    h.notify(newer);
    expect(h.get("frequency").value).toBe("daily");
    expect(h.get("recover").hidden).toBe(false);
    const older = fixture();
    older.export.revision = 2;
    h.notify(older);
    expect(h.get("frequency").value).toBe("daily");
  });
  it("offers a copyable chat request in hosts without message support and treats report values as text", async () => {
    const p = fixture();
    p.export.config.query.filter_groups[1][0].value =
      "<img src=x onerror=alert(1)>";
    const h = await mount(p, { serverTools: {} });
    await h.click("edit-report");
    expect(h.get("fallback").hidden).toBe(false);
    expect(h.get("fallback").value).toContain("Explain any unsupported filter");
    expect(h.get("fallback").value).toContain(p.export.id);
    expect(h.w.document.querySelector("img")).toBeNull();
    expect(h.get("filter-expression").textContent).toContain(
      "<img src=x onerror=alert(1)>",
    );
  });
  it("keeps active exports compact with separate management actions", async () => {
    const p: any = fixture();
    p.export.state = "active";
    p.export.spreadsheet_url =
      "https://docs.google.com/spreadsheets/d/file/edit";
    const h = await mount(p);
    expect(h.get("foot").hidden).toBe(true);
    expect(h.get("result").hidden).toBe(false);
    await h.click("pause");
    expect(h.tools()[0].params.arguments.action).toBe("pause");
    await h.row("schedule");
    expect(h.get("foot").hidden).toBe(false);
    expect(h.get("schedule").open).toBe(true);
    expect(h.primary()).toBe("Save and restart");
    expect(h.blocked()).toBe(true);
    h.input("frequency", "daily");
    expect(h.blocked()).toBe(false);
    await h.click("cancel-edit");
    expect(h.get("foot").hidden).toBe(true);
    expect(h.get("frequency").value).toBe("hourly");
    expect(h.tools()).toHaveLength(1);
  });
  it("keeps the confirmation form open after returning from Google while editing", async () => {
    const p: any = fixture();
    p.export.state = "active";
    const h = await mount(p);
    await h.row("settings");
    await h.click("connect-other");
    expect(h.calls.find((m) => m.method === "ui/open-link")?.params.url).toBe(
      p.connect_url,
    );
    expect(h.primary()).toBe("Continue");
    await h.click("start-export");
    expect(h.tools().map((t) => t.params.name)).toEqual(["open_sheet_export"]);
    expect(h.get("foot").hidden).toBe(false);
    expect(h.primary()).toBe("Save and restart");
    expect(h.blocked()).toBe(true);
    expect(h.tools().every((t) => t.params.name !== "start_sheet_export")).toBe(
      true,
    );
  });
  it("requires Google when no connection exists and does not activate on a connection click", async () => {
    const p: any = fixture();
    p.connections = [];
    delete p.export.config.google_connection_id;
    const h = await mount(p);
    expect(h.primary()).toBe("Connect Google");
    expect(h.get("dest-account").textContent).toBe("No Google account connected");
    await h.click("start-export");
    expect(h.calls.some((m) => m.method === "ui/open-link")).toBe(true);
    expect(h.tools()).toHaveLength(0);
    expect(h.primary()).toBe("Continue");
  });
  it("cannot authorize a different spreadsheet or inject a result through a foreign frame", async () => {
    const h = await mount();
    const p = fixture();
    p.export.config.name = "Untrusted export";
    h.w.dispatchEvent(
      new h.w.MessageEvent("message", {
        source: null,
        data: {
          jsonrpc: "2.0",
          method: "ui/notifications/tool-result",
          params: { structuredContent: p },
        },
      }),
    );
    expect(h.get("title").textContent).toBe("Meta spend");
  });

  it("shows the Sheets link without injecting a chat prompt after confirmation", async () => {
    const h = await mount();
    expect(h.calls.filter((m) => m.method === "ui/message")).toHaveLength(0);
    await h.click("start-export");
    expect(h.get("foot").hidden).toBe(true);
    expect(h.get("open-file").textContent).toBe("Open Google Sheets");
    expect(h.get("open-file").classList.contains("primary")).toBe(true);
    expect(h.get("open-file").href).toBe(
      "https://docs.google.com/spreadsheets/d/test_file/edit",
    );
    expect(h.get("result-title").textContent).toBe("Loading the first data");
    expect(h.get("job-status").textContent).toBe(
      "Your spreadsheet is ready. The first data arrives in a moment.",
    );
    const messages = h.calls.filter((m) => m.method === "ui/message");
    expect(messages).toHaveLength(0);
    await h.click("refresh-status");
    expect(h.calls.filter((m) => m.method === "ui/message")).toHaveLength(0);
    await h.click("open-file");
    expect(h.calls.find((m) => m.method === "ui/open-link")?.params.url).toBe(
      h.get("open-file").href,
    );
  });
  it("does not announce a failed activation", async () => {
    const h = await mount(
      fixture(),
      { serverTools: {}, message: { text: {} } },
      {
        start_sheet_export: {
          isError: true,
          content: [{ type: "text", text: "Google unavailable" }],
        },
      },
    );
    await h.click("start-export");
    expect(h.calls.filter((m) => m.method === "ui/message")).toHaveLength(0);
    expect(h.get("notice").textContent).toBe("Google unavailable");
    expect(h.get("result").hidden).toBe(true);
  });
  it.each([
    "https://docs.google.com/spreadsheets/d/test_file/edit#gid=0",
    "https://docs.google.com/spreadsheets/d/test_file/edit?usp=sharing#gid=123",
  ])("keeps the native sheet link visible with its tab fragment: %s", async (url) => {
    const p: any = fixture(); p.export.state = "active"; p.export.spreadsheet_url = url;
    const h = await mount(p, {serverTools: {}});
    expect(h.get("open-file").hidden).toBe(false);
    expect(h.get("open-file").href).toBe(url);
    expect(h.get("fallback").hidden).toBe(true);
    expect(h.calls.filter(m => m.method === "ui/message")).toHaveLength(0);
  });
  it.each(["https://docs.google.com.evil.test/spreadsheets/d/x/edit", "https://attacker@docs.google.com/spreadsheets/d/x/edit", "javascript:alert(1)"])("rejects non-Sheets links: %s", async url => {
    const p: any = fixture(); p.export.state = "active"; p.export.spreadsheet_url = url;
    const h = await mount(p); expect(h.get("open-file").hidden).toBe(true);
  });
  it("finishes without requesting chat capabilities", async () => {
    const h = await mount(fixture(), {serverTools: {}});
    await h.click("start-export");
    expect(h.get("open-file").hidden).toBe(false);
    expect(h.get("fallback").hidden).toBe(true);
    expect(h.calls.filter(m => m.method === "ui/message")).toHaveLength(0);
  });
  it("follows a start made from the chat without a second card (Claude, 06/11/2026)", async () => {
    const h = await mount(fixture(), undefined, {}, true);
    expect(h.tools()).toHaveLength(0);
    h.change(saved => { saved.export.state = "active"; saved.jobs = [{ id: "chat-job", state: "queued", row_count: 0 }]; saved.export.spreadsheet_url = "https://docs.google.com/spreadsheets/d/test_file/edit"; });
    await h.advance(20000);
    expect(h.tools().map(t => t.params.name)).toEqual(["open_sheet_export"]);
    expect(h.tools()[0].params.arguments.id).toBe(fixture().export.id);
    expect(h.get("start-export").hidden || h.get("foot").hidden).toBe(true);
    for (let i = 0; i < 15; i++) await h.advance(60000);
    const reads = h.tools().filter(t => t.params.name === "open_sheet_export").length;
    await h.advance(30 * 60000);
    expect(h.tools().filter(t => t.params.name === "open_sheet_export")).toHaveLength(reads);
  });

  it("never triggers a conversation from merely reopening a completed export", async () => {
    const p: any = fixture();
    p.export.state = "active";
    p.export.spreadsheet_url =
      "https://docs.google.com/spreadsheets/d/existing/edit";
    p.jobs = [{ id: "job", state: "succeeded", row_count: 14 }];
    const h = await mount(p);
    expect(h.get("result-title").textContent).toBe("Up to date");
    expect(h.get("job-status").textContent).toBe("14 rows");
    expect(h.calls.filter((m) => m.method === "ui/message")).toHaveLength(0);
    h.notify(p);
    expect(h.calls.filter((m) => m.method === "ui/message")).toHaveLength(0);
  });
});

describe("a second copy opened by an older tool list", () => {
  const by = (name: string) => ({ toolInfo: { id: "call-1", tool: { name, inputSchema: { type: "object" } } } });
  const CHATGPT = { serverTools: {}, message: { text: {} }, openLinks: {}, updateModelContext: { text: {}, structuredContent: {} }, experimental: { "openai/modelContext": {} } };
  const line = (h: any) => h.w.document.querySelector("#app > .k-follow") as HTMLElement | null;
  const quiet = (h: any) => h.calls.filter((m: any) => ["tools/call", "ui/update-model-context", "ui/message"].includes(m.method));
  const active = () => { const p: any = fixture(); p.export.state = "active"; p.jobs = [{ id: "chat-job", state: "queued", row_count: 0 }]; p.export.spreadsheet_url = "https://docs.google.com/spreadsheets/d/test_file/edit"; return p; };

  it.each(["update_sheet_export", "start_sheet_export", "manage_sheet_export"])("steps aside to one line when %s opened it, and reads, shares and calls nothing", async (tool) => {
    const h = await mount(active(), CHATGPT, {}, true, { hostContext: by(tool) });
    await h.settle();
    expect(h.get("app").classList.contains("k-followed")).toBe(true);
    expect(line(h)!.querySelector(".k-follow__name")!.textContent).toBe("Meta spend");
    expect(line(h)!.querySelector(".k-follow__note")!.textContent).toBe("Shown in the card above");
    expect(h.get("content").hidden).toBe(true);
    expect(h.get("title").textContent).toBe("Google Sheets export");
    for (let i = 0; i < 40; i++) await h.advance(60000);
    h.w.document.dispatchEvent(new h.w.Event("visibilitychange"));
    await h.advance(60000);
    expect(quiet(h)).toEqual([]);
  });

  it("waits for ui/initialize when the result comes first, so the copy never draws the export", async () => {
    const h = await mount(active(), CHATGPT, {}, true, { hostContext: by("start_sheet_export"), holdInit: true });
    expect(h.get("content").hidden).toBe(true);
    await h.releaseInit();
    expect(line(h)!.textContent).toContain("Meta spend");
    expect(h.get("content").hidden).toBe(true);
    for (let i = 0; i < 20; i++) await h.advance(60000);
    expect(quiet(h)).toEqual([]);
  });

  it("stays whole when prepare or open opened it, or when the host does not say", async () => {
    for (const hostContext of [by("prepare_sheet_export"), by("open_sheet_export"), {}]) {
      const h = await mount(active(), undefined, {}, true, { hostContext });
      await h.settle();
      expect(line(h), JSON.stringify(hostContext)).toBeNull();
      expect(h.get("content").hidden).toBe(false);
      expect(h.get("title").textContent).toBe("Meta spend");
      await h.advance(20000);
      expect(h.tools().map((t: any) => t.params.name)).toContain("open_sheet_export");
    }
  });

  it("stays whole when the result came first and open_sheet_export opened it", async () => {
    const h = await mount(active(), undefined, {}, true, { hostContext: by("open_sheet_export"), holdInit: true });
    await h.releaseInit();
    expect(line(h)).toBeNull();
    expect(h.get("title").textContent).toBe("Meta spend");
  });

  it("shows the whole card on Show here, which then follows its export as the real one", async () => {
    const h = await mount(active(), undefined, {}, true, { hostContext: by("update_sheet_export") });
    await h.settle();
    line(h)!.querySelector("button")!.click();
    await h.settle();
    expect(line(h)).toBeNull();
    expect(h.get("content").hidden).toBe(false);
    expect(h.get("title").textContent).toBe("Meta spend");
    await h.advance(20000);
    expect(h.tools().map((t: any) => t.params.name)).toContain("open_sheet_export");
  });
});
