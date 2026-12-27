/** Spec 558 AC-9: the numbers of the private repository that committed text of a private chain must not name. */
export interface PrivateNumbersInput {
 added:{file:string;line:number;text:string}[];
 messages:{sha:string;text:string}[];
 numbers:number[];
}
export interface PrivateNumberFinding {where:string;text:string}
const REF=/(?:#|\b(?:issue|PR|pull request)\s+#?)(\d+)\b/gi;

function numbersIn(text:string):number[] {
 const out:number[]=[];
 for(const m of text.matchAll(REF))out.push(Number(m[1]));
 return out;
}
/** Every `#<n>`, `issue <n>`, `PR <n>` or `pull request <n>` (any case, `#` optional after a word) naming one of `numbers`. */
export function privateNumbers(i:PrivateNumbersInput):PrivateNumberFinding[] {
 const held=new Set(i.numbers),out:PrivateNumberFinding[]=[];
 for(const a of i.added)if(numbersIn(a.text).some(n=>held.has(n)))out.push({where:`${a.file}:${a.line}`,text:a.text.trim()});
 for(const m of i.messages)if(numbersIn(m.text).some(n=>held.has(n)))out.push({where:`commit ${m.sha.slice(0,12)}`,text:m.text.trim()});
 return out;
}
/** The failed attempt's fix text. */
export const privateNumbersFailure=(advisoryId:string,f:PrivateNumberFinding[])=>
 f.map(x=>`${x.where}: ${x.text}`).join('\n')+`\nName the advisory ${advisoryId} instead of the private repository's numbers.`;
