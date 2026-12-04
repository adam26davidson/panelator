import {promoteByHand} from '../firmware/promote.ts';
import {readReleases} from '../firmware/releases.ts';
import {exact,type ActionKind} from './index.ts';
export const firmwarePromoteKind:ActionKind={changesMode:false,
 async check(a,c){
  if(c.actor!=='maintainer')return 'maintainer only';exact(a,['tag']);
  if(!c.firmware||!c.repoDir)return 'firmware handling is off';
  return (await readReleases(c.paths)).some(r=>r.tag===a.tag&&r.channel==='beta')?null:`${a.tag} is not a recorded beta release`;
 },
 async apply(a,c){
  await promoteByHand({paths:c.paths,gh:c.firmware!.gh,repoDir:c.repoDir!,now:c.now,log:c.serviceLog??(()=>{}),parameters:c.parameters,telegram:c.firmware!.telegram},String(a.tag));
  return {undo:null};
 }
};
