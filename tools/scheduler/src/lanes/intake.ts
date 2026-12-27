import type {Config} from '../config.ts';
import type {GitHubClient} from '../github/client.ts';
import {neutraliseMarkers} from '../github/markers.ts';
import {initialChainState, CLAIM_LABEL} from '../chain/machine.ts';
import {readAdvisoryLedger, appendPrivateChainRow, type AdvisoryRow} from '../filer/advisory-ledger.ts';
import {createIssueRecorded} from '../events/filed.ts';
import {readJsonLines} from '../state/jsonl.ts';
import {writeClaim, type Claim} from '../state/claims.ts';
import {readLedger} from '../state/ledger.ts';
import type {StatePaths} from '../state/paths.ts';
import type {Finding} from '../types.ts';
import type {TriageEntry} from '../filer/input.ts';
import {laneReady, pushMain, type LaneCtx} from './private.ts';

/** Spec 558 AC-1: the marker of the private issue of an advisory. */
export const privateMarker=(id:string)=>`<!-- panelator-security-private:${id} -->`;
const SEVERITY=['critical','high','medium','low'];
const takeable=(r:AdvisoryRow)=>!(r.reason??'').startsWith('abandoned:');

export interface IntakeCtx {
 /** The public lane's paths (the ledger and the triage log). */
 paths:StatePaths;
 /** The private lane's paths (`lanePaths`): its claims and ledgers. */
 lanePaths:StatePaths;
 lane:LaneCtx;
 /** A client bound to the private repository. */
 gh:Pick<GitHubClient,'listOpenIssues'|'createIssue'|'ensureLabel'|'addLabels'|'setIssueBody'|'issueLabels'|'isIssueOpen'>;
 botLogin:string;
 cfg:Pick<Config,'labels'>;
 now:()=>Date;
 /** Makes the lane's worktree of the issue. */
 ensureWorktree:(issue:number)=>Promise<{path:string}>;
 log?:(rec:Record<string,unknown>)=>void;
}

const order=(a:AdvisoryRow,b:AdvisoryRow)=>SEVERITY.indexOf(a.severity)-SEVERITY.indexOf(b.severity)||a.created_at.localeCompare(b.created_at);

function issueBody(row:AdvisoryRow,finding:Finding|undefined):string {
 const f=finding;
 const found=f?[`what: ${f.what}`,`where: ${f.where}`,`evidence: ${f.evidence}`,`noticed how: ${f.noticed_how}`,`suspected cause: ${f.suspected_cause??'none recorded'}`].join('\n'):'none recorded';
 const text=[
  `This is a private fix of the advisory ${row.id}; the text below is confidential until the fix lands.`,
  `Advisory: ${row.id}\nTitle: ${row.title}\nSeverity: ${row.severity}\nAffected paths: ${row.paths.join(', ')||'none recorded'}`,
  `Finding:\n${found}`,
  `Proposed fix:\n${row.proposed_fix??'none recorded'}`,
 ].join('\n\n');
 return `${neutraliseMarkers(text)}\n\n${privateMarker(row.id)}\n`;
}

/** Spec 558 AC-1, AC-14: takes the one `waiting` advisory the private chain works on next, or a retried one, and claims its private issue. */
export async function privateIntake(ctx:IntakeCtx):Promise<{taken:string|null}> {
 const none={taken:null};
 if(!(await laneReady(ctx.lane)))return none;
 const rows=await readAdvisoryLedger(ctx.paths);
 if(rows.some(r=>r.state==='private'||r.state==='landing'))return none;
 const waiting=rows.filter(r=>r.state==='waiting');
 // A retry (AC-14): an abandoned row whose private issue is open without the abandoned label goes first.
 let retry:AdvisoryRow|undefined;
 for(const r of waiting.filter(x=>!takeable(x)&&x.private_issue).sort(order)){
  try{
   if(await ctx.gh.isIssueOpen(r.private_issue!)&&!(await ctx.gh.issueLabels(r.private_issue!)).includes('abandoned')){retry=r;break;}
  }catch{/* an issue that cannot be read is not retried */}
 }
 const row=retry??waiting.filter(takeable).sort(order)[0];
 if(!row)return none;
 const pushed=await pushMain(ctx.lane);
 if(!pushed.pushed){ctx.log?.({kind:'private-intake-held',id:row.id,reason:pushed.reason});return none;}
 let issue:number;
 if(retry){
  issue=retry.private_issue!;
  const open=(await ctx.gh.listOpenIssues()).find(i=>i.number===issue);
  if(open&&/^Spec:.*$/m.test(open.body))await ctx.gh.setIssueBody(issue,open.body.replace(/^Spec:.*\n?/m,''));
 }else{
  const marker=privateMarker(row.id);
  const found=(await ctx.gh.listOpenIssues()).find(i=>i.author===ctx.botLogin&&i.body.includes(marker));
  if(found)issue=found.number;
  else{
   const triage=await readJsonLines<TriageEntry>(ctx.paths.findingsTriage);
   const finding=row.ref?triage.find(t=>t.ref===row.ref&&t.finding)?.finding:undefined;
   const labels=['class:bug','validated'];
   for(const l of labels)await ctx.gh.ensureLabel(l);
   issue=await createIssueRecorded(ctx.gh,ctx.lanePaths,{title:`Security fix: ${row.title}`,body:issueBody(row,finding),labels,by:'private-chain',class:'bug',marker});
  }
 }
 const wt=await ctx.ensureWorktree(issue);
 // A retry takes the issue's claim anew: no carried prMerged, so the spec is written again under a fresh reservation.
 const ledger=await readLedger(ctx.lanePaths,issue);
 const state={...initialChainState(issue,null,ledger,null),prMerged:false};
 const at=ctx.now().toISOString();
 const claim:Claim={issue,state,worktree:wt.path,started_at:at,last_activity_at:at,run_id:null};
 await writeClaim(ctx.lanePaths,claim);
 await ctx.gh.addLabels(issue,[CLAIM_LABEL]);
 await appendPrivateChainRow(ctx.paths,row.id,issue,{kind:'private'},ctx.now());
 ctx.log?.({kind:'private-intake',id:row.id,issue,retry:Boolean(retry)});
 return {taken:row.id};
}
