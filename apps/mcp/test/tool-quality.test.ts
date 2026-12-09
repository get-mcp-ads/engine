import { describe, it, expect, vi } from "vitest";
import Ajv from "ajv";
import worker from "../src/index";
import { gatewayCatalogue, callTool, listTools } from "../src/gateway";
import { INLINE_RESULT, RESULT_SCHEMA, routedResult, structuredResult } from "../src/tool-quality";
import * as chatgpt from "../src/chatgpt-tools";
import * as db from "../src/db";
import { CHATGPT_TOOL_NAMES } from "../src/chatgpt-tools";
const account = { orgId:"quality-fixture", clerkUserId:"quality-user", plan:"free", orgCreatedAt:"2026-01-01", dev:true } as const;

describe("public MCP quality contract", () => {
  it("serves metadata without connecting to SQL or exposing disabled platforms", async () => {
    const sql = vi.spyOn(db,"sqlFor").mockImplementation(() => { throw new Error("No database access allowed"); });
    try {
      const response = await worker.fetch(new Request("https://mcp.test/.well-known/mcp/server-card.json"), {});
      expect(response.status).toBe(200);
      const card = await response.json() as any;
      expect(card.authentication).toEqual({required:true,schemes:["oauth2"]});
      expect(card.tools.length).toBeGreaterThan(300);
      const missing = card.tools.flatMap((t:any) => Object.entries(t.inputSchema.properties ?? {}).filter(([,v]:any) => !v.description).map(([key]) => `${t.name}.${key}`));
      expect(missing).toEqual([]);
      expect(card.tools.every((t:any) => !/^(reddit_|bing_)/.test(t.name))).toBe(true);
      expect(card.tools.find((t:any)=>t.name==="meta_create_adset").annotations.readOnlyHint).toBe(false);
      expect(sql).not.toHaveBeenCalled();
      expect(JSON.stringify(card)).not.toContain("quality-fixture");
    } finally { sql.mockRestore(); }
  });
  it("keeps metadata on listed and deferred tools", async () => {
    for (const tool of gatewayCatalogue()) {
      if (CHATGPT_TOOL_NAMES.has(tool.name)) expect(tool.outputSchema, tool.name).toBeTruthy();
      else expect(tool.outputSchema).toEqual(RESULT_SCHEMA);
      expect(typeof tool.annotations.readOnlyHint,tool.name).toBe("boolean");
      if (tool.write) expect(tool.annotations.readOnlyHint,tool.name).toBe(false);
    }
    for (const tool of await listTools(null,account)) if (!CHATGPT_TOOL_NAMES.has(tool.name)) expect(tool.outputSchema).toEqual(RESULT_SCHEMA);
    const description = await callTool("describe_tool",{name:"meta_create_adset"},account,null,{});
    expect(JSON.parse((description.content[0] as any).text).outputSchema).toEqual(RESULT_SCHEMA);
  });
  it("validates successful results and preserves original content, app fields and errors", async () => {
    const validate = new Ajv({strict:false}).compile(RESULT_SCHEMA);
    for (const value of [{rows:[{spend:0}]},[1,2],"plain text",false,null]) {
      const input = {content:[{type:"text",text:JSON.stringify(value)}],structuredContent:{displayMode:"gallery"},_meta:{ui:{}}};
      const out = structuredResult(input);
      expect(validate(out.structuredContent)).toBe(true);
      expect(out.content).toBe(input.content);
      expect(out.structuredContent).toEqual({displayMode:"gallery",result:value});
      expect(out._meta).toBe(input._meta);
    }
    const pretty = {rows:[{spend:0,name:"A  b"}]};
    const indented = structuredResult({content:[{type:"text",text:JSON.stringify(pretty,null,2)}]});
    expect(indented.content).toEqual([{type:"text",text:JSON.stringify(pretty)}]);
    expect(indented.structuredContent).toEqual({result:pretty});
    const error = {isError:true,content:[{type:"text",text:"denied"}]};
    const failure = structuredResult(error);
    expect(failure.isError).toBe(true);
    expect(failure.content).toBe(error.content);
    expect(failure.structuredContent).toEqual({result:"denied"});
    expect(validate(failure.structuredContent)).toBe(true);
    const out = await callTool("describe_tool",{name:"ga4_run_report"},account,null,{});
    if (!out.isError) expect(validate(out.structuredContent)).toBe(true);
  });
  it("keeps a payload under result when the structured content repeats it", () => {
    const rows = {rows:[{date:"2026-11-01",spend:12.5}],meta:{currency:"EUR"}};
    const out = structuredResult({content:[{type:"text",text:JSON.stringify(rows)}],structuredContent:rows});
    expect(out.structuredContent).toEqual({...rows,result:rows});
    expect(out.structuredContent!.result).not.toBe(INLINE_RESULT);
    expect(new Ajv({strict:false}).compile(RESULT_SCHEMA)(out.structuredContent)).toBe(true);
  });
  it("does not repeat a tool's own structured content under result (Launcher views)", () => {
    const validate = new Ajv({strict:false}).compile(RESULT_SCHEMA);
    const view = {id:"launch",status:"created_paused",targets:[{steps:[{id:"ad",result:{id:"1"}}]}]};
    const input = {content:[{type:"text",text:JSON.stringify(view,null,2)}],structuredContent:view,_meta:{ui:{}}};
    const out = structuredResult(input, true);
    expect(out.structuredContent).toEqual({...view,result:INLINE_RESULT});
    expect(validate(out.structuredContent)).toBe(true);
    expect(out.content).toBe(input.content);
    expect(out._meta).toBe(input._meta);
    expect(JSON.stringify(out.structuredContent).split('"targets"')).toHaveLength(2);
    expect(structuredResult({content:[{type:"text",text:JSON.stringify(view)}]}, true).structuredContent).toEqual({result:view});
    const refusal = structuredResult({isError:true,content:[{type:"text",text:"{}"}],structuredContent:{error:{code:"LAUNCHER_VALIDATION"}}}, true);
    expect(refusal.structuredContent).toEqual({error:{code:"LAUNCHER_VALIDATION"},result:INLINE_RESULT});
    expect(validate(refusal.structuredContent)).toBe(true);
  });

  it("answers every tool reached through run_tool or run_write_tool in the router's envelope", async () => {
    const validate = new Ajv({strict:false}).compile(RESULT_SCHEMA);
    const preview = {preview:true,batch:true,count:1,changes:[{platform:"meta_ads",action:"rename",level:"campaign",items:[{id:"c1",name:"Old",before:{name:"Old"},after:{name:"New"}}]}],confirmToken:"tok",expiresAt:"2026-12-01T10:00:00Z"};
    const answers: Record<string, any> = {
      change_campaigns: {content:[{type:"text",text:"Preview only, nothing changed: 1 change on 1 item (Meta)."}],structuredContent:preview},
      get_profile: {content:[{type:"text",text:"Profile."}],structuredContent:{profile:{name:"Ana"}}},
      invite_teammate: {content:[{type:"text",text:"Give the teammate's email and a role: member or admin."}],isError:true},
    };
    const spy = vi.spyOn(chatgpt,"callChatgptTool").mockImplementation(async (name: string) => answers[name]);
    try {
      const team = {...account, plan:"team"} as const;
      for (const [router, name] of [["run_write_tool","change_campaigns"],["run_tool","get_profile"],["run_write_tool","invite_teammate"]] as const) {
        const out = await callTool(router,{name,arguments:{}},team,null,{});
        expect(validate(out.structuredContent), `${router} > ${name}`).toBe(true);
        expect(out.content).toEqual(answers[name].content);
      }
      const routed = await callTool("run_write_tool",{name:"change_campaigns",arguments:{changes:[]}},team,null,{});
      expect(routed.structuredContent).toEqual({...preview,result:INLINE_RESULT});
      const refused = await callTool("run_write_tool",{name:"invite_teammate",arguments:{}},team,null,{});
      expect(refused.isError).toBe(true);
      expect(refused.structuredContent).toEqual({result:"Give the teammate's email and a role: member or admin."});
      const direct = await callTool("change_campaigns",{changes:[]},team,null,{});
      expect(direct.structuredContent).toEqual(preview);
    } finally { spy.mockRestore(); }
  });
  it("leaves an answer that already has its envelope as it is, and gives one to a scope alone", () => {
    const enveloped = {content:[{type:"text",text:"{}"}],structuredContent:{rows:[],result:{rows:[]}}};
    expect(routedResult(enveloped)).toBe(enveloped);
    const scoped = routedResult({content:[{type:"text",text:"denied"}],isError:true,structuredContent:{workspace:{id:"w1"}}});
    expect(scoped.structuredContent).toEqual({workspace:{id:"w1"},result:"denied"});
  });
});
