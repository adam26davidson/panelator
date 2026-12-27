/** Spec 558 AC-9: committed text of a private chain must not name the private repository's issue or pull request numbers. */
export interface PrivateNumbersInput {
 added:{file:string;line:number;text:string}[];
 messages:{sha:string;text:string}[];
 numbers:number[];
}
const REF=/(?:#|\b(?:issue|PR|pull request)\s+#?)(\d+)\b/gi;
function hits(text:string,numbers:Set<number>):boolean {
 for(const m of text.matchAll(REF))if(numbers.has(Number(m[1])))return true;
 return false;
}
/** Every added line and commit message that names one of `numbers`, as `{where,text}`. */
export function privateNumbers(input:PrivateNumbersInput):{where:string;text:string}[] {
 const nums=new Set(input.numbers),out:{where:string;text:string}[]=[];
 for(const a of input.added)if(hits(a.text,nums))out.push({where:`${a.file}:${a.line}`,text:a.text});
 for(const m of input.messages)if(hits(m.text,nums))out.push({where:`commit ${m.sha}`,text:m.text});
 return out;
}
export const PRIVATE_NUMBERS_FIX=(advisoryId:string)=>`Name the advisory ${advisoryId} instead of the private repository's numbers.`;
