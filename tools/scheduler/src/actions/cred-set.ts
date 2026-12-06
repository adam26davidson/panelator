import {exact,type ActionKind} from './index.ts';
import {runCheck} from '../credentials/check.ts';
/** Spec 069 AC-11: store the secret the command read from stdin, then run the entry's check; the secret never enters `args` or the row. */
export const credSetKind:ActionKind={changesMode:false,
 async check(a,c){exact(a,['name']);if(c.actor!=='maintainer')return 'maintainer only';const e=c.credentials?.catalogue[String(a.name)];if(!e)return `unknown credential ${a.name}`;
  // Spec 118 AC-6: the login is not a secret the store can hold.
  if(typeof e.check==='string')return null;
  if(e.check.builtin==='claude-auth-status')return `the login is held by the \`claude\` CLI; run \`claude auth login\``;
  // Spec 129 AC-9.
  return e.check.builtin==='console-sign-in'?`the client secret is an SSM parameter of the delivery account; see the entry's setup`:null;},
 async apply(a,c){
  const cr=c.credentials!,name=String(a.name);
  if(!cr.secret)throw new Error('no secret supplied');
  await cr.store.writeSecret(name,await cr.secret(),'maintainer');
  cr.onResult?.(name,await runCheck(cr.catalogue[name],cr.probe));
  return {undo:null};
 }
};
