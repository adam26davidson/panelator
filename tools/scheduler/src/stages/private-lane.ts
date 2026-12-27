import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

/** Spec 558 AC-8: the block that opens every prompt of a private chain, with the advisory's id put in. */
export function privateLaneBlock(advisoryId:string,dir?:string):string {
 const file=dir?`${dir}/private-lane.md`:fileURLToPath(new URL('../../../../agents/stages/private-lane.md',import.meta.url));
 return readFileSync(file,'utf8').replaceAll('{{advisory_id}}',advisoryId).trimEnd()+'\n\n';
}
/** The prompt of a private chain: the block first, whatever else the prompt holds. */
export const withPrivateLaneBlock=(prompt:string,advisoryId:string,dir?:string)=>privateLaneBlock(advisoryId,dir)+prompt;
