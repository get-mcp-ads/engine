import { afterEach, expect, it, vi } from "vitest";
import Ajv from "ajv";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import worker from "../../src/index";
import * as db from "../../src/db";
import * as oauth from "../../src/oauth";
import * as rate from "../../src/rate-limit";
import * as persistence from "../../src/launcher/store";
import * as jobs from "../../src/launcher/jobs";
import { INLINE_RESULT, RESULT_SCHEMA } from "../../src/tool-quality";
import { executeLaunch, launchView, type ExecuteTool } from "../../src/launcher/engine";
import { launcherWorkspace } from "../../src/launcher/workspace";
import { memoryStore, metaPlan } from "./fixtures";
import type { Sql } from "../../src/db";
const providerCalls = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([input]) => !new URL(input instanceof Request ? input.url : String(input)).hostname.endsWith("example.com"));

const clients: Client[] = [];
afterEach(async () => { await Promise.all(clients.splice(0).map(c => c.close())); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const validate = new Ajv({ strict: false }).compile(RESULT_SCHEMA);
const env = { TOKEN_ENCRYPTION_KEY: "a".repeat(64), MCP_PUBLIC_URL: "https://mcp.test", LAUNCHER_TEST_ACCOUNTS: '{"meta_ads":["123"]}' };

async function connected() {
  const { store } = await memoryStore(metaPlan());
  vi.spyOn(persistence, "launchStore").mockReturnValue(store);
  const rows = (q: string) => q.includes("FROM ad_connections") ? [{ platform: "meta_ads", account_ids: ["123"] }]
    : q.includes("FROM launcher_imports") ? [{ used_bytes: 2048, reserved_bytes: 0 }]
    : q.includes("FROM launcher_runs") && q.includes("sum(reserved_ads)") ? [{ reserved_ads: 0, created_ads: 3, reserved_or_created_ads: 3 }] : [];
  const sql = vi.fn(async (s: TemplateStringsArray) => rows(s.join(""))) as unknown as Sql;
  vi.spyOn(db, "sqlFor").mockReturnValue(sql);
  vi.spyOn(oauth, "authenticateBearer").mockResolvedValue({ orgId: "fixture", clerkUserId: "u", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true });
  vi.spyOn(oauth, "touchToken").mockResolvedValue(); vi.spyOn(rate, "reserveRate").mockResolvedValue({ ok: true });
  vi.spyOn(jobs, "cancelLaunch").mockImplementation(async (_sql, _owner, launch) => ({ ...(await store.read(launch.id)), cancelledAt: "2026-10-30T17:00:00.000Z" }));
  const native = vi.fn(); vi.stubGlobal("fetch", native);
  const client = new Client({ name: "Launcher envelope fixture", version: "1" }); clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL("https://mcp.test/mcp"), { requestInit: { headers: { authorization: "Bearer fixture" } }, fetch: (input, init) => worker.fetch(new Request(input, init), env) }));
  return { client, native };
}

const compact = (text: string) => JSON.stringify(JSON.parse(text));

function expectSingleView(result: any) {
  expect(result.isError, JSON.stringify(result).slice(0, 400)).not.toBe(true);
  const sc = result.structuredContent;
  expect(validate(sc)).toBe(true);
  expect(sc.result).toBe(INLINE_RESULT);
  const text = JSON.parse(result.content[0].text);
  const { result: _pointer, workspace: _scope, ...top } = sc;
  expect(top).toEqual(text);
  expect(result.content[0].text).toBe(JSON.stringify(top));
  expect(typeof top.id).toBe("string");
  expect(JSON.stringify(sc).length).toBeLessThan(JSON.stringify(text).length + 200);
  const read = sc.result && sc.result.id ? sc.result : sc;
  expect(read.id).toBe(top.id);
  return top;
}

it("returns a saved launch view once, valid for strict outputSchema clients", async () => {
  const { client, native } = await connected();
  const listed = await client.listTools();
  const declared = listed.tools.find(t => t.name === "open_campaign_launch");
  if (declared) expect(declared.outputSchema).toEqual(RESULT_SCHEMA);
  const draft = expectSingleView(await client.callTool({ name: "prepare_campaign_launch", arguments: { requestId: crypto.randomUUID(), plan: metaPlan() } }));
  const opened = expectSingleView(await client.callTool({ name: "open_campaign_launch", arguments: { id: draft.id } }));
  expect(opened.id).toBe(draft.id);
  const cancelled = expectSingleView(await client.callTool({ name: "cancel_campaign_launch", arguments: { id: draft.id, revision: draft.revision, approvalHash: draft.approvalHash, confirm: true } }));
  expect(cancelled.status).toBe("cancelled");
  expect(providerCalls(native)).toEqual([]);
});

it("keeps a Launcher refusal readable at the top level and valid for the envelope", async () => {
  const { client } = await connected();
  const refused: any = await client.callTool({ name: "open_campaign_launch", arguments: { id: crypto.randomUUID() } });
  expect(refused.isError).toBe(true);
  expect(validate(refused.structuredContent)).toBe(true);
  expect(refused.structuredContent.error.code).toBeTruthy();
  expect(refused.structuredContent.result).toBe(INLINE_RESULT);
  expect(JSON.parse(refused.content[0].text).error.code).toBe(refused.structuredContent.error.code);
  expect(refused.content[0].text).toBe(compact(refused.content[0].text));
});

it("keeps the ordinary envelope for a Launcher tool without its own structured content", async () => {
  const { client } = await connected();
  const options: any = await client.callTool({ name: "get_launcher_options", arguments: { platform: "meta_ads" } });
  expect(options.isError).not.toBe(true);
  expect(validate(options.structuredContent)).toBe(true);
  expect(options.structuredContent.result).toEqual(JSON.parse(options.content[0].text));
  expect(options.content[0].text).toBe(compact(options.content[0].text));
});

it("sends the model compact JSON for the Launcher's media tools too", async () => {
  const { client, native } = await connected();
  const usage: any = await client.callTool({ name: "get_launcher_usage", arguments: {} });
  expect(usage.isError, usage.content[0].text.slice(0, 400)).not.toBe(true);
  expect(usage.content[0].text).toBe(compact(usage.content[0].text));
  const { result: _pointer, workspace: _scope, ...view } = usage.structuredContent;
  expect(JSON.parse(usage.content[0].text)).toEqual(view);
  expect(providerCalls(native)).toEqual([]);
});

const output = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v) }] });
let nativeId = 100;
const created: ExecuteTool = async (name, args) => !args.confirm ? output({ applied: false, parameters: args }) : output({ applied: true, result: name === "meta_upload_ad_image" ? { images: { upload: { hash: "real-image-hash" } } } : { id: String(++nativeId) } });
const account = { orgId: "x", clerkUserId: "u", plan: "enterprise" as const, orgCreatedAt: "2026-01-01", dev: true };

it("reports background work only while the launch still has steps to run", async () => {
  const { store, launch } = await memoryStore(metaPlan());
  const launchEnv = { LAUNCHER_TEST_ACCOUNTS: '{"meta_ads":["123"]}' };
  const enqueue = vi.fn(async () => {});
  const deps = { store, env: launchEnv, account, accessible: vi.fn(async () => {}), call: vi.fn(created), enqueue, reserve: vi.fn(async () => {}) };
  const published: any = await launcherWorkspace("publish_campaign_launch", { id: launch.id, revision: launch.revision, approvalHash: launch.hash, confirm: true }, deps as any);
  expect(published).toMatchObject({ background: true, needsContinuation: true });
  expect(enqueue).toHaveBeenCalledTimes(1);
  let current = await store.read(launch.id);
  for (let i = 0; i < 10 && launchView(current).needsContinuation; i++) current = (await executeLaunch(current, store, created, launchEnv, vi.fn(async () => {}))).launch;
  expect(launchView(current).status).toBe("created_paused");
  const finished: any = await launcherWorkspace("continue_campaign_launch", { id: launch.id, revision: current.revision, approvalHash: current.hash }, deps as any);
  expect(finished.status).toBe("created_paused");
  expect(finished).not.toHaveProperty("background");
  expect(finished).not.toHaveProperty("nextAction");
  expect(enqueue).toHaveBeenCalledTimes(1);
});
