import {readFile} from 'node:fs/promises';
import {writeJsonAtomic} from '../credentials/check.ts';
import {MESSAGE_MAX} from '../notify/telegram.ts';
import type {Notifier} from '../notify/types.ts';
import type {StatePaths} from '../state/paths.ts';
import type {GitHubClient} from '../github/client.ts';
import {ADVISORY_STATES,ADVISORY_SEVERITIES,backfillAdvisories,readAdvisoryHistory,type AdvisoryRow,type AdvisoryState} from './advisory-ledger.ts';
import {advisoryClocks,lateByText,privateStart} from './fix-targets.ts';
import {boundedRows,type BoundedGh} from './advisory-end.ts';

/** Spec 549 AC-5: the hour (UTC) from which the daily step runs; the hour the maintainer set for the hardware reminders. */
export const ADVISORY_NOTICE_HOUR_UTC=9;
/** Spec 549 AC-7: the notice's one identity. */
export const NOTICE_IDENTITY={issue:0,gate:'security',label:'security-advisories'} as const;
const ENVELOPE=`${NOTICE_IDENTITY.gate}: ${NOTICE_IDENTITY.label}\n\n`;
/** The envelope the notifier adds, and room for the outbox's extra line, kept out of the text's budget. */
const RESERVE=ENVELOPE.length+200;
export const TITLE_MAX=100,PATHS_SHOWN=3;

export interface StateEntry {words:string;next:string;waits:boolean}
/** Spec 549 AC-6 and spec 552 AC-11: the entry of each state defined so far. A sibling that sets another state adds its entry. */
export const STATE_ENTRIES:Partial<Record<AdvisoryState,StateEntry>>={
 new:{words:'new, not yet judged',waits:true,next:'The disclosure check judges it, at most 10 advisories a day, most severe first. Who: the scheduler; nothing is asked of you.'},
 duplicate:{words:'duplicate, closed in favour of an older advisory',waits:false,next:'None: the older advisory named on the line carries the fix. Who: nobody; nothing is asked of you.'},
 public:{words:'public, judged safe to disclose',waits:false,next:'The ordinary chain fixes it from the public issue named on the line. Who: the pipeline; nothing is asked of you.'},
 waiting:{words:'waiting, judged exploitable or in doubt',waits:true,next:'The private chain takes it, most severe and oldest first, one fix at a time, while the private lane is ready (the lane\'s own notices say when it is not). Who: the scheduler; nothing is asked of you.'},
 private:{words:'private, a private fix chain holds it',waits:true,next:'The private chain specifies, builds, reviews and tests the fix; landing it on the public repository follows (docs/designs/security-fix-paths.md section 7). Who: the pipeline; nothing is asked of you.'},

 merged:{words:'merged, its fix is on the public main',waits:true,next:'The scheduler closes the advisory, or publishes it when the fix went by the private path and the flaw is in what users run, once the fix is deployed where that applies. Who: the scheduler; nothing is asked of you.'},
 ended:{words:'ended, the advisory is closed or published',waits:false,next:'None: the advisory has ended. Who: nobody; nothing is asked of you.'},
};
/** Spec 555 AC-12: appended to the next step of a `waiting` group while the private chain has taken no advisory. */
export const WAITING_CLOCK_SENTENCE=' Its target clock does not run until the private chain takes its first advisory.';
/** Spec 555 AC-12: the entry of a `public` row whose issue was closed without a fix repeatedly. */
export const BOUNDED_ENTRY:StateEntry={words:'public, its issue was closed without a fix repeatedly',waits:true,next:STATE_ENTRIES.public!.next+' Its public issue was closed without a fix repeatedly and no new one is filed: please decide how this flaw is fixed. Who: you.'};
const entryOf=(s:AdvisoryState):StateEntry=>STATE_ENTRIES[s]??{words:s,next:'not defined yet',waits:false};

const abandonedEntry=(r:AdvisoryRow):StateEntry=>({...entryOf('waiting'),next:`A private fix was given up (${(r.reason??'').slice(ABANDONED.length)}) and needs your direction: comment on the private issue if you want to steer it, and remove its abandoned label to have the chain try again. Who: you.`});

export interface NoticeState {day:string;sent_at:string|null;states:Record<string,string>}
const utcDay=(d:Date)=>d.toISOString().slice(0,10);
async function readNoticeState(paths:StatePaths):Promise<NoticeState|null> {
 let raw:string;
 try{raw=await readFile(paths.advisoryNotice,'utf8');}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}
 try{
  const v=JSON.parse(raw) as Partial<NoticeState>;
  if(typeof v?.day!=='string'||v.states===null||typeof v.states!=='object'||Array.isArray(v.states))return null;
  return {day:v.day,sent_at:typeof v.sent_at==='string'?v.sent_at:null,states:v.states as Record<string,string>};
 }catch{return null;}
}

/** Spec 558 AC-13: what the private claim of a `private` row says of it (supplied by the caller). */
export interface PrivateStatus {stage?:string;paused?:boolean;approved?:boolean}
export interface Listed {row:AdvisoryRow;changed:boolean;gone:boolean;status?:PrivateStatus;late?:string;bounded?:boolean}
/** Spec 555: what the listing reads besides the ledger's current rows. */
export interface NoticeContext {lateBy:Map<string,string>;bounded:Set<string>;privateStarted:boolean}
/** AC-6: the rows whose state differs from the last notice's entry, or whose state waits on something. */
export function listedRows(rows:AdvisoryRow[],last:NoticeState|null,drafts:Set<string>|null,ctx?:NoticeContext):Listed[] {
 const out:Listed[]=[];
 for(const row of rows) {
  const changed=last?.states[row.id]!==row.state;
  const late=ctx?.lateBy.get(row.id),bounded=row.state==='public'&&ctx?.bounded.has(row.id)===true;
  if(changed||entryOf(row.state).waits||late!==undefined||bounded)out.push({row,changed,gone:drafts!==null&&!drafts.has(row.id),...(late!==undefined?{late}:{}),...(bounded?{bounded}:{})});
 }
 return out;
}
const sevRank=(s:string)=>ADVISORY_SEVERITIES.indexOf(s as never);
const oneLine=(t:string)=>t.replace(/\s+/g,' ').trim();
const cut=(t:string,n:number)=>{const c=Array.from(oneLine(t));return c.length>n?c.slice(0,n).join(''):c.join('');};
const pathsText=(p:string[])=>p.length===0?'none stated':p.slice(0,PATHS_SHOWN).join(', ')+(p.length>PATHS_SHOWN?` +${p.length-PATHS_SHOWN} more`:'');
export const FIX_SHOWN=120;
/** Spec 552 AC-11: what follows the paths on the line of a state that carries one. */
const PRIVATE_REPO='adam26davidson/panelator-security';
const ABANDONED='abandoned: ';
const isAbandoned=(r:AdvisoryRow)=>r.state==='waiting'&&(r.reason??'').startsWith(ABANDONED);
const privSuffix=(r:AdvisoryRow)=>r.private_issue!==undefined?` | private issue ${PRIVATE_REPO}#${r.private_issue}`:'';
const statusSuffix=(st?:PrivateStatus)=>st?`${st.stage?` | stage ${st.stage}`:''}${st.paused?' | waits for your answer on the private issue':''}${st.approved?' | approved, waits for the landing':''}`:'';
const suffixOf=(r:AdvisoryRow,st?:PrivateStatus)=>isAbandoned(r)?` | fix: ${cut(r.proposed_fix??'none stated',FIX_SHOWN)}${privSuffix(r)}`:r.state==='private'?privSuffix(r)+statusSuffix(st):r.state==='merged'?` | pr #${r.pr}`:r.state==='ended'?(r.end==='published'?` | published after pr #${r.pr}`:r.end==='closed'?(r.pr!==undefined?` | closed after pr #${r.pr}`:' | closed, main already holds the fix'):' | ended outside the pipeline'):r.state==='duplicate'&&r.duplicate_of?` | duplicate of ${r.duplicate_of}`:r.state==='public'&&r.issue!==undefined?` | issue #${r.issue}`:r.state==='waiting'?` | fix: ${cut(r.proposed_fix??'none stated',FIX_SHOWN)}`:'';
const lineOf=(l:Listed)=>`- ${l.row.id} [${l.row.severity}] ${cut(l.row.title,TITLE_MAX)} | paths: ${pathsText(l.row.paths)}${suffixOf(l.row,l.status)}${l.late!==undefined?` (late by ${l.late})`:''}${l.changed?' (changed)':''}${l.gone?' (no longer a draft on GitHub)':''}`;

/** AC-6: the text, whole advisory lines left out from the end until it fits `max` UTF-16 units. */
export function renderNotice(listed:Listed[],last:NoticeState|null,max:number=MESSAGE_MAX-RESERVE,privateStarted=true):string {
 const changed=listed.filter(l=>l.changed).length;
 const since=last?.sent_at?utcDay(new Date(last.sent_at)):'the first notice';
 const head=`Security advisories: ${listed.length} listed, ${changed} changed since ${since}.`;
 const keyOf=(l:Listed)=>l.bounded?'public!':isAbandoned(l.row)?`waiting:abandoned:${l.row.reason}`:l.row.state;
 const stateOf=(k:string)=>k.split(':')[0].replace('!','') as AdvisoryState;
 const rank=(k:string)=>ADVISORY_STATES.indexOf(stateOf(k))+(k.endsWith('!')?0.5:0);
 const groups=[...new Set(listed.map(keyOf))].sort((a,b)=>rank(a)-rank(b)||(a<b?-1:a>b?1:0));
 const ordered=groups.map(s=>({state:s,items:listed.filter(l=>keyOf(l)===s).sort((a,b)=>sevRank(b.row.severity)-sevRank(a.row.severity)||Date.parse(a.row.created_at)-Date.parse(b.row.created_at)||(a.row.id<b.row.id?-1:1))}));
 const build=(keep:number)=>{
  let left=keep;const parts=[head];
  for(const g of ordered) {
   const shown=g.items.slice(0,left);left-=shown.length;
   if(shown.length===0)continue;
   const e=g.state==='public!'?BOUNDED_ENTRY:g.state.startsWith('waiting:abandoned')?abandonedEntry(shown[0].row):g.state==='waiting'&&!privateStarted?{...entryOf('waiting'),next:entryOf('waiting').next+WAITING_CLOCK_SENTENCE}:entryOf(g.state as AdvisoryState);
   parts.push(`${e.words} (${g.items.length})\nNext step: ${e.next}\n${shown.map(lineOf).join('\n')}`);
  }
  const more=listed.length-keep;
  if(more>0)parts.push(`... and ${more} more advisories; the full list is the ledger findings/advisories.jsonl in the scheduler's state directory.`);
  return parts.join('\n\n');
 };
 if(build(listed.length).length<=max)return build(listed.length);
 let lo=0,hi=listed.length-1;
 while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(build(mid).length<=max)lo=mid;else hi=mid-1;}
 return build(lo);
}

/** `botLogin` with a `gh` that can read issues lets the notice find the bounded rows of spec 555 AC-12; without it none is. */
export interface AdvisoryNoticeDeps {paths:StatePaths;gh:Pick<GitHubClient,'listDraftSecurityAdvisories'>&Partial<BoundedGh>;botLogin?:string;notifier:Pick<Notifier,'notify'>;now:()=>Date;log?:(rec:Record<string,unknown>)=>void;hourUtc?:number;privateStatus?:(row:AdvisoryRow)=>Promise<PrivateStatus|undefined>|PrivateStatus|undefined}
/**
 * AC-5 to AC-8: the daily step. Runs once the clock is at or after the hour on a UTC day it has not finished; backfills the
 * ledger, sends one notice for what is listed (none when nothing is) and writes the notice state only when it is done.
 * Never throws: a failure is logged and the step runs again on the next tick.
 */
export async function advisoryNotice(d:AdvisoryNoticeDeps):Promise<void> {
 try{
  const now=d.now(),day=utcDay(now);
  if(now.getUTCHours()<(d.hourUtc??ADVISORY_NOTICE_HOUR_UTC))return;
  const last=await readNoticeState(d.paths);
  if(last?.day===day)return;
  const {drafts}=await backfillAdvisories({paths:d.paths,gh:d.gh,now:d.now,log:d.log});
  const history=await readAdvisoryHistory(d.paths,d.log);
  const cur=new Map<string,AdvisoryRow>();for(const r of history)cur.set(r.id,r);
  const rows=[...cur.values()];
  const lateBy=new Map<string,string>();
  for(const c of advisoryClocks(history,now).values())if(c.late)lateBy.set(c.id,lateByText(c.lateByMs));
  const ctx:NoticeContext={lateBy,bounded:d.botLogin!==undefined&&d.gh.issue?await boundedRows(history,d.gh as BoundedGh,d.botLogin,d.log):new Set<string>(),privateStarted:privateStart(history)!==null};
  const listed=listedRows(rows,last,drafts,ctx);
  if(d.privateStatus)for(const l of listed)if(l.row.state==='private')l.status=await d.privateStatus(l.row);
  if(listed.length===0){await writeJsonAtomic(d.paths.advisoryNotice,{day,sent_at:last?.sent_at??null,states:last?.states??{}} satisfies NoticeState);return;}
  const res=await d.notifier.notify({...NOTICE_IDENTITY,text:renderNotice(listed,last,undefined,ctx.privateStarted),record_text:`Security advisory notice: ${listed.length} advisories listed.`});
  if(res&&res.channel==='suppressed'){d.log?.({kind:'advisory-notice-failed',error:'the notice was suppressed by the rate limiter'});return;}
  const states={...(last?.states??{})};for(const l of listed)states[l.row.id]=l.row.state;
  await writeJsonAtomic(d.paths.advisoryNotice,{day,sent_at:now.toISOString(),states} satisfies NoticeState);
 }catch(e){d.log?.({kind:'advisory-notice-failed',error:(e as Error)?.message??String(e)});}
}
