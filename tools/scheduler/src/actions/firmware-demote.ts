import {demoteByHand} from '../firmware/promote.ts';
import {readReleases} from '../firmware/releases.ts';
import {exact,type ActionKind} from './index.ts';
export const firmwareDemoteKind:ActionKind={changesMode:false,
 async check(a,c){
  if(c.actor!=='maintainer')return 'maintainer only';exact(a,['tag','reason']);
  if(!c.firmware)return 'firmware handling is off';
  if(typeof a.reason!=='string'||!a.reason)return 'a reason is required';
  return (await readReleases(c.paths)).some(r=>r.tag===a.tag)?null:`${a.tag} is not a recorded release`;
 },
 async apply(a,c){await demoteByHand({paths:c.paths,gh:c.firmware!.gh,now:c.now},String(a.tag),String(a.reason));return {undo:null};}
};
