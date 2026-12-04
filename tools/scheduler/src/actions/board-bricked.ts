import {markBricked} from '../firmware/board.ts';
import {exact,type ActionKind} from './index.ts';
export const boardBrickedKind:ActionKind={changesMode:false,
 async check(a,c){if(c.actor!=='maintainer')return 'maintainer only';exact(a,['reason']);return typeof a.reason==='string'&&a.reason?null:'a reason is required';},
 async apply(a,c){await markBricked(c.paths,c.now(),String(a.reason));return {undo:null};}
};
