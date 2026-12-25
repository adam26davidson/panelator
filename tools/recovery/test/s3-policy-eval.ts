// Test-only: an evaluator of the policy statements the template uses, one request in one account (spec 456 AC-5).
// It throws on any element, operator or key it does not model, so no statement passes unread.

export type Decision = "allow" | "explicit-deny" | "implicit-deny";
export interface Request {
  principal: string;
  action: string;
  resource: string;
  secure: boolean;
  /** The role's inline policy document. */
  identity: any;
  /** The bucket policy document, or null. */
  bucket: any | null;
}

const ELEMENTS = new Set(["Sid", "Effect", "Action", "Resource", "Principal", "Condition"]);

function glob(pattern: string, text: string, ci: boolean): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, ci ? "is" : "s");
  return re.test(text);
}
const list = (v: any): any[] => (Array.isArray(v) ? v : [v]);

function principalMatches(p: any, arn: string): boolean {
  if (p === "*") return true;
  if (typeof p === "object" && p !== null && !Array.isArray(p) && Object.keys(p).length === 1 && "AWS" in p) {
    return list(p.AWS).some((x) => { if (typeof x !== "string") throw new Error("principal not modelled"); return x === "*" || x === arn; });
  }
  throw new Error("Principal form not modelled");
}

function conditionHolds(c: any, req: Request): boolean {
  if (c === undefined) return true;
  if (typeof c !== "object" || c === null || Array.isArray(c)) throw new Error("Condition form not modelled");
  for (const [op, keys] of Object.entries<any>(c)) {
    if (!["Bool", "ArnEquals", "ArnNotEquals"].includes(op)) throw new Error(`condition operator ${op} not modelled`);
    for (const [key, vals] of Object.entries<any>(keys)) {
      if (key !== "aws:SecureTransport" && key !== "aws:PrincipalArn") throw new Error(`condition key ${key} not modelled`);
      const values = list(vals).map(String);
      if (op === "Bool") {
        if (key !== "aws:SecureTransport") throw new Error("Bool over a key not modelled");
        if (!values.some((v) => v === String(req.secure))) return false;
      } else {
        if (key !== "aws:PrincipalArn") throw new Error(`${op} over a key not modelled`);
        const any = values.some((v) => glob(v, req.principal, false));
        if (op === "ArnEquals" ? !any : any) return false;
      }
    }
  }
  return true;
}

/** The effects of the statements of a document that apply to the request. */
function applying(doc: any, req: Request, resourceBased: boolean): Array<"Allow" | "Deny"> {
  if (doc === null || doc === undefined) return [];
  if (typeof doc !== "object") throw new Error("policy document form not modelled");
  for (const k of Object.keys(doc)) if (k !== "Version" && k !== "Statement") throw new Error(`document element ${k} not modelled`);
  const out: Array<"Allow" | "Deny"> = [];
  for (const s of list(doc.Statement)) {
    for (const k of Object.keys(s)) if (!ELEMENTS.has(k)) throw new Error(`statement element ${k} not modelled`);
    if (s.Effect !== "Allow" && s.Effect !== "Deny") throw new Error("Effect not modelled");
    if (s.Action === undefined || s.Resource === undefined) throw new Error("statement without Action or Resource");
    if (resourceBased !== (s.Principal !== undefined)) throw new Error("Principal element in the wrong kind of policy");
    for (const a of list(s.Action)) if (typeof a !== "string") throw new Error("Action form not modelled");
    for (const r of list(s.Resource)) if (typeof r !== "string") throw new Error("Resource form not modelled");
    const applies =
      (!resourceBased || principalMatches(s.Principal, req.principal)) &&
      list(s.Action).some((a: string) => glob(a, req.action, true)) &&
      list(s.Resource).some((r: string) => glob(r, req.resource, false));
    const cond = conditionHolds(s.Condition, req);
    if (applies && cond) out.push(s.Effect);
  }
  return out;
}

export function decide(req: Request): Decision {
  const effects = [...applying(req.identity, req, false), ...applying(req.bucket, req, true)];
  if (effects.includes("Deny")) return "explicit-deny";
  return effects.includes("Allow") ? "allow" : "implicit-deny";
}

/** Reads every statement of a document without a request, so that one the evaluator cannot read fails. */
export function readAll(doc: any, resourceBased: boolean): void {
  const req: Request = { principal: "arn:aws:iam::111111111111:role/x", action: "s3:GetObject", resource: "arn:aws:s3:::x", secure: true, identity: null, bucket: null };
  applying(doc, req, resourceBased);
  applying(doc, { ...req, secure: false }, resourceBased);
}
