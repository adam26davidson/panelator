import {appendFile,writeFile,rename} from 'node:fs/promises';
import type {IssueData,Question} from '../types.ts';
import type {IssueComment} from '../github/types.ts';
import {validate} from '../schema/validate.ts';
import {record as recordEvt} from '../events/store.ts';
import {createIssueRecorded} from '../events/filed.ts';
import {BLOCKED_LABEL,unblockedComment,blockedByComment,blockedUntilComment,hasBlockedUntilMarker,isDone,isUnbuilt,latestBlockedBy,parseBlockedBy,resolveSuperseded,supersessions} from './blocked.ts';
import {neutraliseMarkers} from '../github/markers.ts';
import {correctionLines,correctionTargetReason} from '../chain/correction.ts';
import {appendAdvisoryRow,pathsOfFinding} from './advisory-ledger.ts';
import {statePaths} from '../state/paths.ts';
import {readJsonLines,recordKey,settledCursor,advisoryAttempts,isRestingDiscard,checkTriageRows,isCapabilityIssue,hasCapabilityClosedComment,ADVISORY_ATTEMPTS,CAPABILITY_MARKER,CAPABILITY_TITLE,CAPABILITY_CLOSED_MARKER,type AdvisoryFailure,type FilerDeps,type FilerInput,type TriageEntry} from './input.ts';
export interface Decision {ref:string;outcome:'discard'|'file'|'merge_into'|'escalate'|'security'|'retry'|'rewrite'|'close'|'defer';reason:string;issue?:{title:string;body:string;class:string;stops_pipeline?:boolean;corrects?:string;blocked_by?:number[];blocked_until?:string};issue_number?:number;question?:Question;advisory?:{title:string;description:string;severity:'low'|'medium'|'high'|'critical'};rests_on_pr?:number;blocked_by?:number[]}
/** Model-written text reaches GitHub with no marker of any family in it (spec 014 AC-6, spec 066 AC-5, spec 076 AC-2). */
const strip=neutraliseMarkers;
/** The App's record of a finding ref: the author's whole marker, ref escaped (spec 008 AC-18, spec 076 AC-4). */
const findingMarkerOf=(ref:string)=>new RegExp(`<!-- panelator-finding:[^:]+:${ref.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')} -->`);
export interface FilerResult {summary:string;decisions:Decision[]}
export async function applyFilerResult(d:FilerDeps,runId:string,input:FilerInput,result:FilerResult):Promise<void> {
 // A top-level block belongs to a retry alone; said before the schema, which also refuses it (spec 545 AC-1).
 for(const dec of Array.isArray(result?.decisions)?result.decisions:[])if(dec?.blocked_by!==undefined&&dec.outcome!=='retry')throw new Error(`a retry alone may wait for issues: ${dec.ref}`);
 const valid=validate('filer-result',result);if(!valid.ok)throw new Error(valid.errors.join('; '));
 // One decision per distinct ref, even if an input ever held a ref twice (spec 014 AC-3).
 const refs=new Set([...input.records,...input.abandoned].map(r=>r.ref)),decided=new Set(result.decisions.map(r=>r.ref));
 if(decided.size!==result.decisions.length||decided.size!==refs.size||[...decided].some(r=>!refs.has(r)))throw new Error('decisions must cover each input ref exactly once');
 // Validate the entire batch before any effect or consumption.
 for(const dec of result.decisions) {
  const abandoned=dec.ref.startsWith('issue:');
  if(!(abandoned?['retry','rewrite','close','escalate','defer']:['discard','file','merge_into','escalate','security']).includes(dec.outcome))throw new Error(`invalid outcome for ${dec.ref}`);
  if((dec.issue?.blocked_by!==undefined||dec.issue?.blocked_until!==undefined)&&!['file','rewrite'].includes(dec.outcome))throw new Error(`a block is allowed on file or rewrite only: ${dec.ref}`);
  if(dec.issue?.blocked_by!==undefined&&dec.issue.blocked_until!==undefined)throw new Error(`blocked_by and blocked_until are exclusive: ${dec.ref}`);
  if(dec.question && !['product','technical'].includes(dec.question.kind))throw new Error('design flaw question must be product or technical');
 }
 const triage=await readJsonLines<TriageEntry>(d.paths.findingsTriage,{log:d.log});
 // The cursor follows the triage log, so a batch aborted half way still moves it past what it applied (spec 014 AC-4).
 try{await applyDecisions(d,runId,input,result,triage);}
 finally{const line=settledCursor(input.cursor,triage);await writeFile(d.paths.findingsCursor+'.tmp',JSON.stringify({line}));await rename(d.paths.findingsCursor+'.tmp',d.paths.findingsCursor);}
}
/** The label an issue gets when the model's class cannot be resolved: `class:bug`, or the first configured class. */
const defaultClass=(classes:string[])=>classes.includes('class:bug')?'class:bug':classes[0]!;
/**
 * The configured label a model-written class names, or null. Exact first; then, ignoring case and surrounding
 * space, the label itself or the label with its `class:` prefix left off. Only a single match counts (spec 018 AC-2).
 */
export function resolveClass(value:string,classes:string[]):string|null {
 if(classes.includes(value))return value;
 const want=value.trim().toLowerCase();
 const hits=classes.filter(c=>{const l=c.toLowerCase();return l===want||l===`class:${want}`;});
 return hits.length===1?hits[0]!:null;
}
/**
 * GitHub refusing the App is the missing capability: "Resource not accessible by integration", or a 403 that is not
 * a (secondary) rate limit, which also answers 403 but says so or carries retry-after. Anything else is an error (spec 014 AC-5).
 */
export function classify(e:unknown):{kind:AdvisoryFailure;status:number|null;message:string} {
 const err=e as {status?:unknown;message?:string;response?:{headers?:Record<string,unknown>}};
 const status=typeof err?.status==='number'?err.status:null,message=err?.message??String(e);
 const limited=/rate limit/i.test(message)||err?.response?.headers?.['retry-after']!==undefined;
 return {kind:/Resource not accessible by integration/.test(message)||(status===403&&!limited)?'permission':'error',status,message};
}
/** Public text: only the status and fixed phrases, never GitHub's message, which can echo the advisory payload (spec 014 AC-6). */
const capabilityIssueBody=(status:number|null,held:number)=>`Capability needed (delivery-system design section 3, item 3: credentials and access).

The findings filer could not create a draft repository security advisory after ${ADVISORY_ATTEMPTS} attempts in a row: GitHub answered HTTP ${status??403} (the App is not permitted to write repository security advisories).

${held} security finding(s) are held privately in the scheduler's state until an advisory can be created. None of their content is in this issue.

What agents cannot do: grant the panelator GitHub App the repository permission "Repository security advisories: Read and write" (spec 001 section 12, spec 008 AC-22) and accept the updated permissions on its installation.

For the spec stage: no spec or code change is needed. Return this as a question of kind \`capability\` through the question check, with granting the permission as the only option. When the maintainer answers, the scheduler closes this issue instead of resuming the chain and retries the held findings at once; a failure then holds them again under a new issue. While this issue is open, one held finding is tried once a day, and the first advisory that succeeds closes this issue (spec 014 AC-5, AC-6, AC-8).

${CAPABILITY_MARKER}`;
async function applyDecisions(d:FilerDeps,runId:string,input:FilerInput,result:FilerResult,triage:TriageEntry[]):Promise<void> {
 // The open capability issue, looked up at most once per batch and only while something is held (spec 014 AC-6).
 let capability:number|null|undefined;
 // The bot's open issues, listed at most once per batch and kept current with the batch's own creates and closes (spec 037).
 let open:IssueData[]|undefined;
 const openBotIssues=async()=>open??=await d.gh.listOpenIssuesByAuthor(d.botLogin);
 // All issues, listed only for a decision that names `blocked_by`, and at most once per batch (spec 066 AC-3).
 let all:IssueData[]|undefined;
 const allIssues=async()=>all??=await d.gh.listIssues({state:'all',labelEvents:false});
 // Issues this batch made, which the listing above does not hold, and the issue each rewrite put in its predecessor's place (spec 066 AC-3, AC-6).
 const madeNow=new Set<number>(),superseded=supersessions(triage),closedNow=new Set<number>();
 const created=(number:number,title:string,body:string,labels:string[])=>{madeNow.add(number);open?.push({number,title,author:d.botLogin,body,labels,state:'open',labelEvents:[],createdAt:d.now().toISOString()});return number;};
 const closed=(number:number)=>{closedNow.add(number);if(open)open=open.filter(i=>i.number!==number);};
 const capabilityIssue=async()=>capability!==undefined?capability:(capability=(await openBotIssues()).find(i=>isCapabilityIssue(i,d.botLogin))?.number??null);
 const lastRows=()=>{const m=new Map<string,TriageEntry>();for(const t of triage)m.set(t.ref,t);return [...m.values()];};
 const heldUnderIssue=()=>lastRows().some(t=>t.held&&t.capability_issue!==undefined);
 // The closing comment carries a marker, so a close that failed after commenting does not comment again.
 const closeCapability=async(n:number,text:string)=>{
  if(!hasCapabilityClosedComment(await d.gh.listComments(n),d.botLogin))await d.gh.comment(n,`${text}\n\n${CAPABILITY_CLOSED_MARKER}`);
  await d.gh.closeIssue(n,'');closed(n);capability=null;
 };
 let touchedHeld=false;
 for(const dec of result.decisions) {
  const abandoned=input.abandoned.find(r=>r.ref===dec.ref),record=input.records.find(r=>r.ref===dec.ref);
  const prior=triage.filter(t=>t.ref===dec.ref).at(-1);
  if(prior&&!prior.failed&&!record?.rests_on_pr_closed&&(!abandoned||Date.parse(prior.at)>d.now().getTime()-7*86400000))continue;
  if(prior?.held&&prior.capability_issue!==undefined)touchedHeld=true;
  const row:TriageEntry={...(record?.lane==='private'?{lane:'private' as const}:{}),ref:dec.ref,outcome:dec.outcome,reason:dec.reason,run_id:runId,at:d.now().toISOString(),...(record?{finding:record.finding}:{}),...(record?.rests_on_pr_closed?{reoffered:true}:{}),...(dec.issue?.stops_pipeline?{stops_pipeline:true}:{}),...(dec.outcome==='discard'&&dec.rests_on_pr!==undefined?{rests_on_pr:dec.rests_on_pr}:{})};
  const marker=`<!-- panelator-finding:${runId}:${dec.ref} -->`;
  // Set when an issue is created with the default label because the model's class could not be resolved (spec 018 AC-3).
  const applied:{fallback?:{class:string;used:string}}={};
  // The numbers of a block still worth waiting for, shared by file, rewrite and retry (spec 066 AC-3, spec 218 AC-2, spec 545 AC-2).
  const keepBlockers=async(wanted:number[],row:TriageEntry,ref:string,own?:number)=>{
   const kept:number[]=[];
   if(own!==undefined)for(const w of wanted){const t=resolveSuperseded(w,superseded);if(t!==w)row.reason+=` (blocked_by #${w} was superseded by #${t})`;}
   for(const n of [...new Set(wanted.map(n=>resolveSuperseded(n,superseded)))].sort((a,b)=>a-b)) {
    if(own!==undefined&&n===own){row.reason+=` (blocked_by #${n} is this issue)`;continue;}
    const dep=madeNow.has(n)?null:(await allIssues()).find(i=>i.number===n);
    if(closedNow.has(n)){row.reason+=` (blocked_by #${n} was closed without being built)`;continue;}
    if(!madeNow.has(n)&&!dep){row.reason+=` (blocked_by #${n} does not exist)`;d.log?.({kind:'filer-blocked-by-unknown',run_id:runId,ref,issue:n});}
    else if(dep&&isDone(dep))row.reason+=` (blocked_by #${n} is done)`;
    else if(dep&&isUnbuilt(dep))row.reason+=` (blocked_by #${n} was closed without being built)`;
    else kept.push(n);
   }
   return kept;
  };
  const blockComment=(nums:number[]|undefined,until:string|undefined)=>nums?blockedByComment(nums):blockedUntilComment(strip(until!));
  const file=async()=>{
   const issue=dec.issue?{...dec.issue}:{title:record?.finding.what??abandoned!.issue.title,body:JSON.stringify(record?.finding??abandoned!.issue,null,2),class:defaultClass(d.classes)};
   // The numbers still worth waiting for: a done issue and one that does not exist are dropped, each noted on the row (spec 066 AC-3).
   const waitsFor=dec.issue?.blocked_by?await keepBlockers(dec.issue.blocked_by,row,dec.ref):undefined;
   const blockedUntil=dec.issue?.blocked_until===undefined?undefined:strip(dec.issue.blocked_until);
   const blocked=blockedUntil!==undefined||!!waitsFor?.length;
   if(waitsFor?.length)row.blocked_by=waitsFor;
   if(blockedUntil!==undefined)row.blocked_until=blockedUntil;
   // Only an issue no row for this ref names is taken over, left by a batch that stopped before its row. A recorded one
   // belongs to an earlier, finished decision, and an abandoned issue's ref is decided again (spec 333 AC-1 to AC-6).
   const existing=(await openBotIssues()).find(i=>i.author===d.botLogin&&findingMarkerOf(dec.ref).test(i.body)&&!triage.some(t=>t.ref===dec.ref&&t.issue===i.number));
   if(existing) {
    // A crash between the create and the comment: the issue carries `blocked` but not what it waits for (spec 066 AC-5, spec 135).
    if(dec.issue?.blocked_by!==undefined||dec.issue?.blocked_until!==undefined) {
     if(existing.labels?.includes(BLOCKED_LABEL)&&!(await d.gh.listComments(existing.number)).some(c=>c.author===d.botLogin&&(parseBlockedBy(c.body)||hasBlockedUntilMarker(c.body)))) {
      if(blocked)await d.gh.comment(existing.number,blockComment(waitsFor,blockedUntil));
      else {await d.gh.removeLabel(existing.number,BLOCKED_LABEL);existing.labels=existing.labels.filter(l=>l!==BLOCKED_LABEL);}
     }
    }
    return existing.number;
   }
   // The class is resolved only where it is applied, so one decision's label never decides the batch (spec 018 AC-2, AC-3).
   const resolved=resolveClass(issue.class,d.classes);
   if(resolved===null){applied.fallback={class:issue.class,used:defaultClass(d.classes)};issue.class=applied.fallback.used;}
   else issue.class=resolved;
   // Spec creation belongs to the chain; an input cannot smuggle a Spec line into intake.
   // Nor can it carry the capability issue's marker (spec 014 AC-6).
   const dropTrackLines=(t:string)=>t.replace(/^\s*Spec:.*$/gm,'').replace(/^\s*Track:.*$/gm,'');
   let body=strip(dropTrackLines(issue.body));
   // Spec 200 AC-4: a file decision may put the issue on the correction track, when its spec passes spec-present on main.
   const corrects=dec.issue?.corrects!==undefined&&['file','merge_into'].includes(dec.outcome)?dec.issue.corrects:undefined;
   const notCorrection=corrects===undefined?null:d.readMain?correctionTargetReason(corrects,d.readMain):'main not readable';
   if(corrects!==undefined&&notCorrection!==null)row.reason+=` (corrects ignored: ${notCorrection})`;
   const track=corrects!==undefined&&notCorrection===null?`\n\n${correctionLines(corrects)}`:'';
   if(dec.outcome==='escalate')body=`Possible design flaw\n\n${body}\n\nQuestion for the spec stage:\n${JSON.stringify(dec.question,null,2)}`;
   const title=strip(issue.title),text=strip(`${body}\n\nFiler verification: ${dropTrackLines(dec.reason)}`)+track+`\n\n${marker}`,labels=[issue.class,'validated',...(blocked?[BLOCKED_LABEL]:[]),...(issue.stops_pipeline?[d.stopsPipelineLabel]:[])];
   const number=created(await createIssueRecorded(d.gh,d.paths,{title,body:text,labels,by:d.botLogin,class:issue.class,marker}),title,text,labels);
   if(track)d.log?.({kind:'track',issue:number,track:'correction',by:'filer'});
   if(blocked)await d.gh.comment(number,blockComment(waitsFor,blockedUntil));
   return number;
  };
  // A security flag overrides every public outcome; a discard is private and stays a discard (AC-19). A record
  // already judged security once (a retried advisory) is as private as a flagged one (spec 014 AC-9), and so is a
  // later copy of a finding once judged security (spec 019 AC-2).
  const sameFinding=record&&recordKey({finding:record.finding});
  const confidential=!!record&&(record.finding.security||record.advisory_failed||triage.some(t=>t.outcome==='security'&&(t.ref===dec.ref||(!!t.finding&&recordKey({finding:t.finding})===sameFinding))));
  if(dec.outcome==='security'||(confidential&&dec.outcome!=='discard')) {
   row.outcome='security';
   try {
    const advisory=dec.advisory??{title:dec.issue?.title??record!.finding.what,description:dec.issue?.body??JSON.stringify(record!.finding),severity:'high' as const};
    advisory.title=strip(advisory.title);advisory.description=strip(advisory.description);
    const privateMarker=`<!-- panelator-security-finding:${dec.ref} -->`;
    row.advisory=(await d.gh.findDraftSecurityAdvisory(privateMarker))??await d.gh.createDraftSecurityAdvisory({...advisory,description:`${advisory.description}\n\n${privateMarker}`});
    // Spec 549 AC-2, AC-3: the private ledger takes the advisory; no notice per advisory. A ledger failure is not an advisory failure: the daily step adds the row.
    const at=d.now().toISOString();
    try{await appendAdvisoryRow(d.paths,{id:row.advisory,ref:dec.ref,title:advisory.title,severity:advisory.severity,paths:pathsOfFinding(record?.finding),created_at:at,state:'new',at,by:'filer'},d.log);}
    catch{d.log?.({kind:'advisory-ledger-unwritten',id:row.advisory});}
   }
   catch(e){
    const {kind,status,message}=classify(e);
    row.failed=true;row.failure=kind;row.reason=`advisory failed: ${message}`;row.attempt=advisoryAttempts(prior)+1;
    const wasHeld=!!prior?.held;
    if(row.attempt>=ADVISORY_ATTEMPTS) {
     // Bounded: the record is held whatever the kind of failure; the kind only decides whether a missing permission
     // is raised with the maintainer through the chain. Any held ref stays linked to an open capability issue (spec 014 AC-5, AC-6).
     row.held=true;
     let filed=false,n=await capabilityIssue();
     if(n===null&&kind==='permission'){const held=lastRows().filter(t=>t.held&&t.ref!==dec.ref).length+1;{const text=capabilityIssueBody(status,held),labels=[d.classes.includes('class:tooling')?'class:tooling':d.classes[0]!,'validated'];n=capability=created(await createIssueRecorded(d.gh,d.paths,{title:CAPABILITY_TITLE,body:text,labels,by:d.botLogin,class:labels[0]!,marker:CAPABILITY_MARKER}),CAPABILITY_TITLE,text,labels);}filed=true;}
     if(n!==null)row.capability_issue=n;
     row.reason+=` (held after ${row.attempt} attempts${row.capability_issue?`; capability issue #${row.capability_issue}`:''})`;
     // A daily probe that fails again under the same open question stays quiet; the full error stays private.
     if(!wasHeld||filed)await d.notify(`Security finding held after ${row.attempt} failed advisory attempts${row.capability_issue?`; capability issue #${row.capability_issue}`:''}: ${message}`,dec.ref);
    } else await d.notify(row.reason,dec.ref);
   }
  } else switch(dec.outcome) {
   case 'file':case 'escalate': row.issue=await file();break;
   case 'merge_into': {
    const target=(await openBotIssues()).find(i=>i.number===dec.issue_number);
    if(!target){row.outcome='file';row.reason+=' (merge target closed or not bot-authored)';row.issue=await file();}
    else {const comments=await d.gh.listComments(target.number);if(!comments.some(c=>c.author===d.botLogin&&findingMarkerOf(dec.ref).test(c.body)))await d.gh.comment(target.number,strip(`${JSON.stringify(record?.finding,null,2)}\n\n${dec.reason}`)+`\n\n${marker}`);if(dec.issue?.stops_pipeline)await d.gh.addLabels(target.number,[d.stopsPipelineLabel]);row.issue=target.number;}break;
   }
   case 'retry': {
    if(triage.filter(t=>t.ref===dec.ref&&t.outcome==='retry').length>=2){row.outcome='defer';row.reason='retry limit of two exhausted';break;}
    const number=abandoned!.issue.number,hasLabel=abandoned!.issue.labels?.includes(BLOCKED_LABEL)??false;
    const comments=(abandoned!.comments??[]).filter((c):c is IssueComment=>typeof (c as IssueComment)?.author==='string'&&typeof (c as IssueComment).body==='string');
    // Only a live blocked-by marker of the bot is the retry's own block; any other `blocked` is held by hand (spec 545 AC-3).
    const live=latestBlockedBy(comments,d.botLogin);
    const want=dec.blocked_by===undefined?[]:await keepBlockers(dec.blocked_by,row,dec.ref,number);
    if(live===null&&hasLabel) {
      if(want.length)row.reason+=` (blocked_by ${want.map(n=>`#${n}`).join(', ')} not applied: blocked is held by hand)`;
    }
    else if(live===null) {
      if(want.length){await d.gh.comment(number,blockedByComment(want));await d.gh.addLabels(number,[BLOCKED_LABEL]);row.blocked_by=want;}
    }
    else if(want.length) {
      const same=want.length===live.length&&[...new Set(live)].sort((a,b)=>a-b).every((n,i)=>n===want[i]);
      if(!same)await d.gh.comment(number,blockedByComment(want));
      if(!hasLabel)await d.gh.addLabels(number,[BLOCKED_LABEL]);
      row.blocked_by=want;
    }
    else {
      await d.gh.comment(number,unblockedComment(live,[],'the retry waits for nothing'));
      if(hasLabel)await d.gh.removeLabel(number,BLOCKED_LABEL);
    }
    await d.gh.comment(number,strip(`Retry: ${dec.reason}`)+`\n\n${marker}`);await d.gh.removeLabel(number,'abandoned');row.issue=number;break;
   }
   case 'rewrite': {
    row.issue=await file();
    // The issues that waited on the old one now wait on its replacement, before the old one closes (spec 066 AC-6, spec 218 AC-3).
    const from=abandoned!.issue.number,to=row.issue;superseded.set(from,to);
    for(const i of (await openBotIssues()).filter(i=>i.number!==to&&i.labels.includes(BLOCKED_LABEL))) {
     const waits=latestBlockedBy(await d.gh.listComments(i.number),d.botLogin);
     if(!waits?.includes(from))continue;
     await d.gh.comment(i.number,blockedByComment([...new Set(waits.map(n=>n===from?to:n))],`#${from} was superseded by #${to}`));
     d.log?.({kind:'filer-block-repointed',run_id:runId,issue:i.number,from,to});
    }
    await d.gh.closeIssue(from,strip(`Superseded by #${row.issue}: ${dec.reason}`));closed(from);
    break;
   }
   case 'close':await d.gh.closeIssue(abandoned!.issue.number,strip(dec.reason));closed(abandoned!.issue.number);row.issue=abandoned!.issue.number;break;
   case 'discard':case 'defer':break;
  }
  const fb=applied.fallback;
  if(fb)row.reason+=` (class '${fb.class}' is not configured; labelled ${fb.used})`;
  // The decision settles the identical records it stood for, with no further effect, in the same write as its own
  // row so a crash cannot split them; a failed advisory leaves them to ride on its retry (spec 019 AC-2).
  const settled=new Set(triage.filter(t=>!t.failed).map(t=>t.ref));
  // A copy re-offered with its entry (spec 025 AC-9) is settled again by this decision.
  const reopened=(ref:string)=>isRestingDiscard(triage.filter(t=>t.ref===ref).at(-1));
  // `reoffered` is the copy's own: a new record riding on a re-offered entry has not used up a re-offer.
  const {reoffered:_entryReoffered,...shared}=row;
  const copies=row.failed?[]:(record?.duplicate_refs??[]).filter(ref=>!settled.has(ref)||reopened(ref)).map(ref=>({...shared,ref,reason:`same record as ref ${dec.ref}: ${row.reason}`,...(reopened(ref)?{reoffered:true}:{})}));
  checkTriageRows([row,...copies]);
  await appendFile(d.paths.findingsTriage,[row,...copies].map(c=>JSON.stringify(c)+'\n').join(''));triage.push(row,...copies);
  for(const c of [row,...copies])await recordEvt(c.lane==='private'?statePaths(d.paths.privateLaneRecords):d.paths,'finding.triaged',c.at,c as unknown as Record<string,unknown>,{run_id:runId});
  // Logged once the decision is kept, so a settled ref or a batch that aborts earlier logs nothing (spec 018 AC-3).
  if(fb)d.log?.({kind:'filer-class-fallback',run_id:runId,ref:dec.ref,class:fb.class,used:fb.used});
  // Advisories work again, so the capability question is settled (spec 014 AC-6); done after the row is kept, and
  // only when something was held under a permission failure.
  if(row.outcome==='security'&&!row.failed&&(touchedHeld||heldUnderIssue())) {
   const n=await capabilityIssue();
   if(n!==null)await closeCapability(n,'A draft security advisory was created: the App can write repository security advisories again, and held security findings are retried.');
  }
 }
 // A batch that settled the last held ref some other way (a discard) leaves nothing to probe: the question is moot.
 if(touchedHeld&&!heldUnderIssue()) {
  const n=await capabilityIssue();
  if(n!==null)await closeCapability(n,'No security finding is held any more, so this capability question is closed. A new failure files a new issue.');
 }
}
