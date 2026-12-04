import {beforeAll,afterAll,describe,it,expect} from "vitest";
import {randomUUID} from "node:crypto";
import {sqlClient} from "./sql-client";
import {saveView,readView,listViews,deleteView} from "../src/creative-views";
import {viewConfig} from "../src/creative-workspace-schema";
import type {Sql} from "../src/db";
import type {BoundAccount} from "../src/types";

const client=process.env.DATABASE_URL_TEST?sqlClient(process.env.DATABASE_URL_TEST):null;
const sql=client?.sql as unknown as Sql;
const owner:BoundAccount={orgId:randomUUID(),clerkUserId:"creative-views-test-a",plan:"free",dev:true,orgCreatedAt:"2026-01-01"};
const other={...owner,clerkUserId:"creative-views-test-b"};
const config=viewConfig.parse({platform:"tiktok_ads",account_id:"123",displayMode:"gallery",periodSpec:{type:"none"},metrics:[]});

describe.skipIf(!client)("saved views against PostgreSQL",()=>{
  beforeAll(async()=>{await sql`INSERT INTO orgs(id,name,plan) VALUES (${owner.orgId},'Disposable creative views test','free')`;});
  afterAll(async()=>{await sql`DELETE FROM orgs WHERE id=${owner.orgId}`;await client!.close();});
  it("persists a view, retries safely, isolates users/orgs and guards concurrent edits",async()=>{
    const input={name:"Weekly review",clientLabel:"Client A",config};
    const created=await saveView(sql,owner,input);
    expect(created).toMatchObject({name:input.name,clientLabel:input.clientLabel,config,revision:1});
    const again=await saveView(sql,owner,input);expect(again.id).toBe(created.id);
    expect(await listViews(sql,other)).toEqual([]);
    await expect(readView(sql,other,created.id)).rejects.toThrow("unavailable");
    await expect(readView(sql,{...owner,orgId:randomUUID()},created.id)).rejects.toThrow("unavailable");
    await expect(deleteView(sql,other,created.id,1)).rejects.toThrow("changed");
    const edits=await Promise.allSettled([saveView(sql,owner,{...input,id:created.id,revision:1,name:"A"}),saveView(sql,owner,{...input,id:created.id,revision:1,name:"B"})]);
    expect(edits.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    const updated=await readView(sql,owner,created.id);expect(updated.revision).toBe(2);
    await expect(deleteView(sql,owner,created.id,1)).rejects.toThrow("changed");
    await deleteView(sql,owner,created.id,2);expect(await listViews(sql,owner)).toEqual([]);
    expect((await sql`SELECT deleted_at FROM creative_views WHERE id=${created.id}`)[0].deleted_at).toBeTruthy();
  });
  it("prevents silent overwrite of a different configuration with the same view name",async()=>{
    const input={name:"Named view",config};await saveView(sql,owner,input);
    await expect(saveView(sql,owner,{...input,config:{...config,limit:12}})).rejects.toThrow("already exists");
    expect(await listViews(sql,owner)).toHaveLength(1);
  });
});
