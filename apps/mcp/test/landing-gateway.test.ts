import {afterEach,it,expect,vi} from "vitest";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StreamableHTTPClientTransport} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import worker from "../src/index";
import * as db from "../src/db";
import * as oauth from "../src/oauth";
import * as workspace from "../src/business-workspace";
import {newLandingReview,landingText,landingPages} from "../src/landing-review";
import {businessPayload} from "../src/business-review";
import {businessAppUri} from "../src/business-app";
import {UI_EXTENSION,UI_MIME_TYPE} from "../src/client";
import type {Sql} from "../src/db";
const owner={orgId:"org-landing",clerkUserId:"user-landing",plan:"enterprise",orgCreatedAt:"2026-01-01",dev:true} as const;
const review=newLandingReview({id:crypto.randomUUID(),revision:1,name:"Client",objective:"",sources:[{platform:"ga4",account_id:"123",label:"Analytics"}],updatedAt:"",notes:""},{site_origin:"https://shop.example",min_sessions:100,since:"2026-07-01",until:"2026-07-31"});
const clients:Client[]=[];
afterEach(async()=>{await Promise.all(clients.splice(0).map(c=>c.close()));vi.restoreAllMocks();});
it("offers the same landing tools and evidence to MCP Apps hosts and text/CLI clients",async()=>{
 const sql=vi.fn(async(s:TemplateStringsArray)=>s.join("").includes("FROM ad_connections")?[{platform:"ga4",account_ids:["123"]}]:[]) as unknown as Sql;
 vi.spyOn(db,"sqlFor").mockReturnValue(sql);vi.spyOn(oauth,"authenticateBearer").mockResolvedValue(owner);vi.spyOn(oauth,"touchToken").mockResolvedValue();
 const payload={...businessPayload(review),displayMode:"landing_page_review",landingPages:landingPages(review),nextAction:{tool:"continue_landing_page_review",arguments:{id:review.id},retryAfterSeconds:0}};
 vi.spyOn(workspace,"businessWorkspace").mockImplementation(async()=>({content:[{type:"text",text:landingText(review)}],structuredContent:payload}));
 for(const ui of [false,true]){
  const client=new Client({name:"Same brand different capabilities",version:"1"},{capabilities:ui?{extensions:{[UI_EXTENSION]:{mimeTypes:[UI_MIME_TYPE]}}}:{}});clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL("https://mcp.test/mcp"),{requestInit:{headers:{authorization:"Bearer fixture"}},fetch:(input,init)=>worker.fetch(new Request(input,init),{TOKEN_ENCRYPTION_KEY:"fixture-session"})}));
  const listed=await client.listTools();
  for(const name of ["create_landing_page_review","open_landing_page_review"])expect(listed.tools.find(t=>t.name===name)?._meta?.ui).toBeDefined();
  for(const name of ["continue_landing_page_review","get_landing_page_evidence"])expect(listed.tools.find(t=>t.name===name)?._meta?.ui).toBeUndefined();
  const out=await client.callTool({name:"open_landing_page_review",arguments:{id:review.id}});expect(out.isError).not.toBe(true);expect(Boolean(out._meta?.ui)).toBe(ui);expect(out.structuredContent).toEqual({...payload,result:landingText(review)});expect(JSON.stringify(out.content)).toContain("get_landing_page_evidence");
  const resource=await client.readResource({uri:businessAppUri()});expect(resource.contents[0].mimeType).toBe(UI_MIME_TYPE);expect((resource.contents[0] as any).text).toContain("landing_page_review");
  const routed=await client.callTool({name:"run_tool",arguments:{name:"open_landing_page_review",arguments:{id:review.id}}});expect(routed.isError).not.toBe(true);expect(routed.structuredContent).toEqual({...payload,result:landingText(review)});
 }
});
