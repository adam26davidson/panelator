import {MESSAGE_MAX} from '../notify/telegram.ts';
import type {AdvisoryRow,AdvisorySeverity,AdvisoryState} from './advisory-ledger.ts';

/** Spec 555 AC-3: the hours from the disclosure check's verdict to the fix's merge on the public main, by severity. */
export const FIX_TARGET_HOURS:Record<AdvisorySeverity,number>={critical:24,high:72,medium:168,low:336};
const HOUR=3600_000;
const JUDGED:readonly AdvisoryState[]=['public','waiting','private','landing'];

/** Spec 555 AC-4: the report's one identity. */
export const TARGET_IDENTITY={issue:0,gate:'security',label:'security-target-missed'} as const;

export interface AdvisoryClock {
 id:string;row:AdvisoryRow;
 /** The verdict time V. */
 verdict:Date;
 /** The first `merged` line's merge time (or its `at`), or null while there is none. */
 merged:Date|null;
 /** The state before the first `merged` line. */
 beforeMerged:AdvisoryState|null;
 elapsedMs:number;targetMs:number;late:boolean;lateByMs:number;
}
const t=(s:string)=>Date.parse(s);

/** The `at` of the first ledger line of any id in state `private`, or null (spec 555 AC-3). */
export function privateStart(history:AdvisoryRow[]):Date|null {
 const r=history.find(h=>h.state==='private');
 return r?new Date(t(r.at)):null;
}

/**
 * AC-3: the clock of each advisory that has one, from the ledger's whole history (valid lines in file order).
 * `now` ends the clock of an advisory that has no `merged` line.
 */
export function advisoryClocks(history:AdvisoryRow[],now:Date):Map<string,AdvisoryClock> {
 const byId=new Map<string,AdvisoryRow[]>();
 for(const r of history){const a=byId.get(r.id);if(a)a.push(r);else byId.set(r.id,[r]);}
 const P=privateStart(history),out=new Map<string,AdvisoryClock>();
 for(const [id,lines] of byId) {
  const cur=lines[lines.length-1]!;
  const vi=lines.findIndex(l=>JUDGED.includes(l.state));
  if(vi<0)continue;
  const mi=lines.findIndex(l=>l.state==='merged');
  if(mi<0&&(cur.state==='duplicate'||cur.state==='ended'))continue;
  const V=t(lines[vi]!.at);
  const E=mi>=0?t(lines[mi]!.merged_at??lines[mi]!.at):now.getTime();
  let paused=0;
  for(let i=0;i<lines.length;i++) {
   if(lines[i]!.state!=='waiting')continue;
   const from=Math.max(t(lines[i]!.at),V);
   let to=Math.min(i+1<lines.length?t(lines[i+1]!.at):E,E);
   if(P)to=Math.min(to,P.getTime());else to=Math.min(to,E);
   if(to>from)paused+=to-from;
  }
  const elapsedMs=Math.max(0,E-V-paused),targetMs=FIX_TARGET_HOURS[cur.severity]*HOUR;
  const late=mi<0&&elapsedMs>targetMs;
  out.set(id,{id,row:cur,verdict:new Date(V),merged:mi>=0?new Date(E):null,beforeMerged:mi>0?lines[mi-1]!.state:null,elapsedMs,targetMs,late,lateByMs:late?elapsedMs-targetMs:0});
 }
 return out;
}

/** AC-3: whole hours below 48 hours, whole days from then on, both rounded down. */
export function lateByText(ms:number):string {
 const h=Math.floor(ms/HOUR);
 return h<48?`${h} hours`:`${Math.floor(h/24)} days`;
}
export const targetText=(s:AdvisorySeverity)=>{const h=FIX_TARGET_HOURS[s];return h<72?`${h} hours`:`${h/24} days`;};

const sevRank=(s:string)=>['low','medium','high','critical'].indexOf(s);
const oneLine=(x:string)=>x.replace(/\s+/g,' ').trim();
const cut=(x:string,n:number)=>{const c=Array.from(oneLine(x));return c.length>n?c.slice(0,n).join(''):c.join('');};

/** AC-4: what a late advisory waits on, by its current state. */
export function waitsOn(r:AdvisoryRow):string {
 switch(r.state) {
  case 'public':return `the public fix of issue #${r.issue??'?'}`;
  case 'waiting':return 'the private chain, which has not taken it yet';
  case 'private':return 'the private fix chain';
  case 'landing':return 'the landing of its fix on the public main';
  default:return 'a new verdict of the disclosure check';
 }
}
export const reportCount=(n:number)=>`Security fix target missed: ${n} advisories.`;
/** AC-4: the report's text, most severe first and then oldest verdict first, whole lines left out from the end to fit Telegram's bound. */
export function renderMissed(late:AdvisoryClock[],max:number=MESSAGE_MAX-(TARGET_IDENTITY.gate.length+TARGET_IDENTITY.label.length+4)-200):string {
 const sorted=[...late].sort((a,b)=>sevRank(b.row.severity)-sevRank(a.row.severity)||a.verdict.getTime()-b.verdict.getTime()||(a.id<b.id?-1:1));
 const lines=sorted.map(c=>`- ${c.id} [${c.row.severity}] ${cut(c.row.title,100)} | target ${targetText(c.row.severity)} from the verdict on ${c.verdict.toISOString().slice(0,10)} | late by ${lateByText(c.lateByMs)} | waits on: ${waitsOn(c.row)}`);
 const build=(k:number)=>[reportCount(late.length),...lines.slice(0,k),...(k<lines.length?[`... and ${lines.length-k} more advisories; the ledger findings/advisories.jsonl lists them.`]:[])].join('\n');
 let k=lines.length;
 while(k>0&&build(k).length>max)k--;
 return build(k);
}

/** AC-11: the payload of the event of a merged fix. Carries severity and timing only. */
export function measurementOf(c:AdvisoryClock):{severity:AdvisorySeverity;path:'private'|'public';target_hours:number;hours:number;within_target:boolean} {
 return {severity:c.row.severity,path:c.beforeMerged==='landing'?'private':'public',target_hours:FIX_TARGET_HOURS[c.row.severity],hours:Math.round(c.elapsedMs/HOUR*10)/10,within_target:c.elapsedMs<=c.targetMs};
}
