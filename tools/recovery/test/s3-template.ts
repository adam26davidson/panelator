// Test-only: resolves the intrinsics the template uses, and refuses any it does not model (spec 456 AC-5).
// Starts no process and opens no socket.

export const NO_VALUE = Symbol("AWS::NoValue");
export interface Pseudo { accountId?: string; partition?: string }
export interface Resolved {
  Resources: Record<string, { Type: string; Properties: any }>;
  Outputs: Record<string, any>;
  conditions: Record<string, boolean>;
}
type Json = any;

export function resolveTemplate(template: Json, parameters: Record<string, string | number>, pseudo: Pseudo = {}): Resolved {
  const params: Record<string, string | number> = {};
  for (const [name, def] of Object.entries<any>(template.Parameters ?? {})) {
    if (parameters[name] === undefined) throw new Error(`missing parameter ${name}`);
    const v = parameters[name]!;
    if (def.AllowedValues && !def.AllowedValues.includes(v)) throw new Error(`parameter ${name} outside its allowed values`);
    params[name] = v;
  }
  for (const name of Object.keys(parameters)) if (!(name in params)) throw new Error(`unknown parameter ${name}`);
  const accountId = pseudo.accountId ?? String(params.DeliveryAccountId);
  const partition = pseudo.partition ?? "aws";
  const resources: Record<string, any> = template.Resources ?? {};
  const conditions: Record<string, boolean> = {};
  const conditionDefs: Record<string, any> = template.Conditions ?? {};

  const refValue = (name: string): any => {
    if (name === "AWS::AccountId") return accountId;
    if (name === "AWS::Partition") return partition;
    if (name === "AWS::NoValue") return NO_VALUE;
    if (name in params) return params[name];
    if (name in resources) {
      if (!live(name)) throw new Error(`reference to dropped resource ${name}`);
      if (resources[name].Type === "AWS::S3::Bucket") return params.BucketName;
      return name;
    }
    throw new Error(`Ref to unknown ${name}`);
  };
  const live = (id: string): boolean => {
    const c = resources[id].Condition;
    return c === undefined || cond(c);
  };
  const arnOf = (id: string): string => {
    if (!(id in resources) || !live(id)) throw new Error(`GetAtt of dropped or unknown ${id}`);
    const t = resources[id].Type;
    if (t === "AWS::S3::Bucket") return `arn:${partition}:s3:::${params.BucketName}`;
    if (t === "AWS::IAM::Role") return `arn:${partition}:iam::${accountId}:role/${id}`;
    throw new Error(`no Arn for ${t}`);
  };
  const cond = (name: string): boolean => {
    if (name in conditions) return conditions[name]!;
    if (!(name in conditionDefs)) throw new Error(`unknown condition ${name}`);
    return (conditions[name] = condExpr(conditionDefs[name]));
  };
  const condExpr = (e: Json): boolean => {
    if (typeof e !== "object" || e === null || Array.isArray(e)) throw new Error("bad condition");
    const keys = Object.keys(e);
    if (keys.length !== 1) throw new Error("bad condition");
    const k = keys[0]!;
    const a = e[k];
    switch (k) {
      case "Fn::Equals": return String(value(a[0])) === String(value(a[1]));
      case "Fn::Or": return a.some((x: Json) => condExpr(x));
      case "Fn::Not": return !condExpr(a[0]);
      case "Condition": return cond(a);
      default: throw new Error(`condition ${k} not modelled`);
    }
  };
  const interp = (s: string): string => s.replace(/\$\{([^}]+)\}/g, (_m, n: string) => {
    if (n.includes(".")) { const [id, att] = n.split("."); if (att !== "Arn") throw new Error(`GetAtt ${n} not modelled`); return arnOf(id!); }
    return String(refValue(n));
  });
  const value = (v: Json): any => {
    if (Array.isArray(v)) return v.map(value).filter((x) => x !== NO_VALUE);
    if (typeof v !== "object" || v === null) return v;
    const keys = Object.keys(v);
    const fnKeys = keys.filter((k) => k.startsWith("Fn::") || k === "Ref");
    if (fnKeys.length > 0) {
      if (keys.length !== 1) throw new Error("an intrinsic with other keys");
      const k = keys[0]!;
      const a = v[k];
      switch (k) {
        case "Ref": return refValue(a);
        case "Fn::GetAtt": {
          const [id, att] = Array.isArray(a) ? a : String(a).split(".");
          if (att !== "Arn") throw new Error("GetAtt of an attribute other than Arn");
          return arnOf(id);
        }
        case "Fn::Sub": if (typeof a !== "string") throw new Error("Fn::Sub with a map is not modelled"); return interp(a);
        case "Fn::Join": return value(a[1]).join(a[0]);
        case "Fn::If": return cond(a[0]) ? value(a[1]) : value(a[2]);
        case "Fn::Equals": case "Fn::Or": case "Fn::Not": return condExpr(v);
        default: throw new Error(`${k} not modelled`);
      }
    }
    const out: Record<string, any> = {};
    for (const [k, x] of Object.entries(v)) { const r = value(x); if (r !== NO_VALUE) out[k] = r; }
    return out;
  };

  const outResources: Resolved["Resources"] = {};
  for (const [id, r] of Object.entries<any>(resources)) {
    if (!live(id)) continue;
    outResources[id] = { Type: r.Type, Properties: value(r.Properties ?? {}) };
  }
  const outputs: Record<string, any> = {};
  for (const [id, o] of Object.entries<any>(template.Outputs ?? {})) {
    if (o.Condition !== undefined && !cond(o.Condition)) continue;
    outputs[id] = value(o.Value);
  }
  for (const n of Object.keys(conditionDefs)) cond(n);
  return { Resources: outResources, Outputs: outputs, conditions };
}

/** Synthetic parameters: an account id of one repeated digit and three distinct principals. */
export function syntheticParameters(protection: "versioned" | "locked-governance" | "locked-compliance" = "versioned", lockDays = 30): Record<string, string | number> {
  return {
    DeliveryAccountId: "111111111111", BucketName: "synthetic-recovery-bucket",
    WriterPrincipalArn: "arn:aws:iam::111111111111:role/synthetic-writer-principal",
    RecoveryPrincipalArn: "arn:aws:iam::111111111111:role/synthetic-recovery-principal",
    MaintenancePrincipalArn: "arn:aws:iam::111111111111:role/synthetic-maintenance-principal",
    Protection: protection, LockDays: lockDays,
  };
}
