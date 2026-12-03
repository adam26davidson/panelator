import {confirmBoardBack} from '../firmware/board.ts';
import {exact,type ActionKind} from './index.ts';
export const boardBackKind:ActionKind={changesMode:false,
 async check(a,c){if(c.actor!=='maintainer')return 'maintainer only';exact(a,[]);return null;},
 async apply(_a,c){
  const {before}=await confirmBoardBack(c.paths,c.now());
  return {undo:null,reason:before==='bricked'||before==='absent'?`the board was ${before} and is ok`:`the board was ${before}; nothing changed`};
 }
};
