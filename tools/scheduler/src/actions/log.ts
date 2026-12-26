import {randomUUID} from 'node:crypto';
import {appendFile,writeFile,rename} from 'node:fs/promises';
import {withStateLock} from '../parameters/store.ts';
import type {StatePaths} from '../state/paths.ts';
import {validate} from '../schema/validate.ts';
import {readJsonLines} from '../state/jsonl.ts';
import {ServiceLog} from '../service/log.ts';
import {record} from '../events/store.ts';
import {isSpaceFailure} from '../runner/host-space.ts';
export const INTERRUPTED_REASON='interrupted before settlement';
export interface Inverse {kind:string; args:Record<string,unknown>}
export interface ActionRequest extends Inverse {agent:string; run_id:string; why:string}
export interface LogEntry extends ActionRequest {id:string; at:string; status:'pending'|'applied'|'refused'|'failed'|'undone'; reason?:string; undo:Inverse|null; undoes?:string}
/**
 * Spec 501: the parts of a `sweep_volume` row that a full state volume could not take, held in this process by the action
 * log's path (a step builds a new `ActionLog` each time) and written once, in order, when the volume takes writes. At most
 * one of `append` (the settled row never reached the log) and `pendingEvent`/`rewrite` (it did, as `pending`) is owed.
 */
interface HeldRow {row:LogEntry; pending:LogEntry; append:boolean; pendingEvent:boolean; rewrite:boolean; settledEvent:boolean; errored:boolean}
export type HeldParts=Pick<HeldRow,'row'|'pending'|'append'|'pendingEvent'|'rewrite'|'settledEvent'>;
const held=new Map<string,HeldRow[]>();
const message=(e:unknown):string=>e instanceof Error?e.message:String(e);
const check=(row:LogEntry):void=>{const v=validate('action-log-entry',row);if(!v.ok)throw new Error(`invalid action log entry: ${v.errors.join('; ')}`);};
export class ActionLog {
 readonly path:string;
 readonly paths:StatePaths;
 constructor(path:string,paths:StatePaths) {this.path=path;this.paths=paths;}
 async recordEvent(row:LogEntry):Promise<void> {await record(this.paths,'action',new Date(),row as unknown as Record<string,unknown>,{run_id:row.run_id,agent:row.agent});}
 async list(since?:string):Promise<LogEntry[]> {
  let service:ServiceLog|undefined;
  const rows=await readJsonLines<LogEntry>(this.path,{log:rec=>{(service??=new ServiceLog(this.paths.serviceLog)).write(rec);}});
  return rows.filter(e=>!since||e.at>=since);
 }
 /** A validated `pending` row, not yet written. */
 prepare(entry:ActionRequest & {undo:Inverse|null; undoes?:string},at=new Date().toISOString()):LogEntry {
  const row:LogEntry={...entry,id:randomUUID(),at,status:'pending'};
  check(row); return row;
 }
 appendRow(row:LogEntry):Promise<void> {return withStateLock(this.path,()=>appendFile(this.path,JSON.stringify(row)+'\n'));}
 /** Replaces the stored row with the same id, without recording an event. */
 rewriteRow(row:LogEntry):Promise<void> {
  return withStateLock(this.path,async()=>{
   check(row);
   const rows=await this.list(); const i=rows.findIndex(r=>r.id===row.id); if(i<0)throw new Error('action not found');
   rows[i]=row;
   await writeFile(this.path+'.tmp',rows.map(r=>JSON.stringify(r)+'\n').join('')); await rename(this.path+'.tmp',this.path);
  });
 }
 async writePending(entry:ActionRequest & {undo:Inverse|null; undoes?:string},at=new Date().toISOString()):Promise<LogEntry> {
  const row=this.prepare(entry,at);
  await this.appendRow(row); await this.recordEvent(row); return row;
 }
 /** Spec 501 AC-2: keeps what could not be written and says so once. */
 hold(parts:HeldParts,kind:string,error:string):void {
  const list=held.get(this.path)??[]; list.push({...parts,errored:false}); held.set(this.path,list);
  new ServiceLog(this.paths.serviceLog).write({kind:'action-row-held',id:parts.row.id,action:kind,status:parts.row.status,error});
 }
 /** Spec 501 AC-3: writes the held parts in order, each once. Never throws; call it inside `applyAction`'s queue. */
 async flushHeld():Promise<void> {
  const list=held.get(this.path); if(!list?.length)return;
  for(const h of [...list]) {
   try {
    if(h.append){await this.appendRow(h.row);h.append=false;}
    if(h.pendingEvent){await this.recordEvent(h.pending);h.pendingEvent=false;}
    if(h.rewrite){await this.rewriteRow(h.row);h.rewrite=false;}
    if(h.settledEvent){await this.recordEvent(h.row);h.settledEvent=false;}
    list.splice(list.indexOf(h),1);
   }catch(e) {
    if(isSpaceFailure(e))break;
    if(!h.errored){h.errored=true;new ServiceLog(this.paths.serviceLog).write({kind:'error',error:`action log: held row ${h.row.id}: ${message(e)}`});}
   }
  }
  if(!list.length)held.delete(this.path);
 }
 async settle(id:string,status:LogEntry['status'],reason?:string,undo?:Inverse|null):Promise<LogEntry> {
  return withStateLock(this.path,async()=>{
  const rows=await this.list(); const row=rows.find(r=>r.id===id); if(!row)throw new Error('action not found');
  row.status=status; if(reason!==undefined)row.reason=reason; if(undo!==undefined)row.undo=undo;
  check(row);
  await writeFile(this.path+'.tmp',rows.map(r=>JSON.stringify(r)+'\n').join('')); await rename(this.path+'.tmp',this.path); await this.recordEvent(row); return row;
  });
 }
 async markUndone(id:string):Promise<void> {await this.settle(id,'undone');}
 async markStalePending():Promise<void> {await withStateLock(this.path+'.operation',async()=>{for(const row of await this.list()) if(row.status==='pending')await this.settle(row.id,'failed',INTERRUPTED_REASON);});}
}
