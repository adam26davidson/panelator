import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { realCaptureFs } from "../src/capture-fs.ts";
import { exportHosting, readExport, marksIn } from "../src/hosting-export.ts";
import { exportMethod } from "../src/method-export.ts";
import { FIELDS, QUERIES } from "../src/hosting-reader.ts";
import { fakeHosting, fakeClock, response } from "./fake-hosting.ts";
import { cleanTemp, tempDir } from "./helpers.ts";
import { runMethod } from "./method-helpers.ts";
afterEach(cleanTemp);
const limits = { max_pages: 3, max_requests: 80, attempts: 3, max_wait_s: 20 };
const req = () => ({owner:"o",name:"r",dataset:"github-hosting-metadata",dest:join(tempDir(),"export"),limits,accept_denied:[] as string[],marks:[100]});
async function exported(handler?: Parameters<typeof fakeHosting>[0], over: Record<string, unknown> = {}) { const fake=fakeHosting(handler); const clock=fakeClock(); const request={...req(),...over}; const result=await exportHosting({fs:realCaptureFs,transport:fake.transport,...clock},request); return {fake,clock,request,result,doc:JSON.parse(readFileSync(join(request.dest,"export.json"),"utf8"))}; }
const repo = {id:1,name:"r",default_branch:"main",has_discussions:false};
describe("458 hosting export",()=>{
  it("only projects listed fields; publishes deterministic offline files and stages whole exports",async()=>{
    const handler=(p:string)=> p==="/repos/o/r"?response(repo):p.endsWith("/protection")?response({message:"Branch not protected"},404):response(p.endsWith("/issues/comments")?[{id:100,issue_url:"https://api.github.com/repos/o/r/issues/1",body:"decision",user:{login:"maintainer"},SECRET:"SECRET"}]:p.endsWith("/issues")?[{id:10,number:1,title:"issue",body:"text",SECRET:"SECRET"}]:[]);
    const a=await exported(handler); const b=await exported(handler);
    expect(a.doc.complete).toBe(true); expect(readFileSync(join(a.request.dest,"export.json"),"utf8")).toBe(readFileSync(join(b.request.dest,"export.json"),"utf8"));
    const read=readExport(realCaptureFs,a.request.dest); expect(read.status).toBe("verified"); if(read.status!=="verified") throw Error(read.status);
    expect(read.objects["issue-comments"][0]).toMatchObject({id:100,body:"decision"}); expect(a.doc.gaps.unresolved_marks).toEqual([]);
    for(const f of a.doc.files) expect(readFileSync(join(a.request.dest,f.path),"utf8")).not.toContain("SECRET");
    expect(Object.values(FIELDS).flat().some(f=>f==="url"||f.endsWith("_url"))).toBe(false); expect(Object.isFrozen(QUERIES)).toBe(true);
    const m=runMethod(exportMethod({"github-hosting-metadata":{dir:a.request.dest,now:a.clock.now,max_age_s:60}}),[],{id:"github-hosting-metadata"}); expect(m.run().files.length).toBe(a.doc.files.length+1);
  });
  it("plain protection 404 is denied, never known absent without explicit message",async()=>{
    const a=await exported(p=>p==="/repos/o/r"?response(repo):p.endsWith("/protection")?response({message:"Not Found"},404):response([])); expect(a.doc.kinds[1].state).toBe("denied");expect(a.doc.complete).toBe(false);
    expect(()=>runMethod(exportMethod({"github-hosting-metadata":{dir:a.request.dest,now:a.clock.now,max_age_s:60}}),[],{id:"github-hosting-metadata"}).run()).toThrow("snapshot-invalid");
    const b=await exported(p=>p==="/repos/o/r"?response(repo):p.endsWith("/protection")?response({message:"Not Found"},404):response([]),{accept_denied:["branch-protection"]});expect(b.doc.complete).toBe(true);
  });
  it("follows own numbered pages, keeps last duplicates and names incomplete pagination",async()=>{
    const a=await exported((p,q)=>p==="/repos/o/r"?response(repo):p.endsWith("/protection")?response({},403):p.endsWith("/issues")?response([{number:1,id:10,title:String(q.page)}],200,{link:'<https://SECRET.invalid/path>; rel="next"'}):response([]));
    const k=a.doc.kinds.find((k:any)=>k.kind==="issues");expect(k).toMatchObject({state:"partial",codes:["page-limit"],count:1,duplicates:2,pages:3});expect(a.doc.complete).toBe(false);expect(a.fake.calls.filter(c=>c.path.endsWith("/issues")).map(c=>c.query.page)).toEqual([1,2,3]);
    const b=await exported(p=>p==="/repos/o/r"?response(repo):p.endsWith("/labels")?response({bad:true}):response([]));expect(b.doc.kinds.find((k:any)=>k.kind==="labels").codes).toContain("page-invalid");
  });
  it("bounds outage retries and uses injected waits",async()=>{
    const a=await exported(()=>{throw Error("offline")});expect(a.fake.calls).toHaveLength(3);expect(a.clock.waits).toEqual([1,2]);expect(a.doc.kinds[0].state).toBe("unavailable");expect(a.doc.kinds.slice(1).every((k:any)=>k.state==="not-attempted")).toBe(true);
  });
  it.each([403,429])("rate limit %s waits within budget and halts beyond it",async status=>{
    let n=0; const a=await exported(p=>{if(n++===0)return response({},status,{"retry-after":"2"});return p==="/repos/o/r"?response(repo):p.endsWith("/protection")?response({message:"Branch not protected"},404):response([])});expect(a.clock.waits).toEqual([2]);expect(a.doc.complete).toBe(true);
    const b=await exported(()=>response({},status,{"x-ratelimit-remaining":"0","x-ratelimit-reset":"9999999999"}));expect(b.fake.calls).toHaveLength(1);expect(b.doc.kinds[0].state).toBe("rate-limited");expect(b.doc.kinds[1].codes).toContain("rate-limited");
  });
  it("refuses invalid requests without requests or writes; offline reader fails closed",async()=>{
    const f=fakeHosting(); const clock=fakeClock();const r=req();expect(await exportHosting({fs:realCaptureFs,transport:f.transport,...clock},{...r,owner:"../bad"})).toMatchObject({status:"refused",codes:["request-invalid"]});expect(f.calls).toHaveLength(0);expect(existsSync(r.dest)).toBe(false);
    const a=await exported();writeFileSync(join(a.request.dest,"files/extra.jsonl"),"{}\n");expect(readExport(realCaptureFs,a.request.dest).status).toBe("unlisted-file");
    expect(marksIn("(maintainer answer, question #42) (maintainer answer, question #2) (maintainer answer, question #42)")).toEqual([2,42]);
    expect(()=>exportMethod({x:{dir:"relative",now:clock.now,max_age_s:1}})).toThrow();
  });
});
