import { describe, expect, it } from "vitest";
import { ACTIONS, ALLOWED, BUCKET_ARN, bucketPolicy, inlinePolicy, PROTECTIONS, resolved, RESOURCES, ROLE_ARN, ROLES, type Role } from "./s3-support.ts";
import { decide, readAll } from "./s3-policy-eval.ts";

const P = "arn:aws:iam::111111111111:role/R";
const R = `${BUCKET_ARN}/k`;
const doc = (...s: any[]) => ({ Version: "2012-10-17", Statement: s });
const al = (o: any = {}) => ({ Effect: "Allow", Action: "s3:GetObject", Resource: R, ...o });
const dn = (o: any = {}) => ({ ...al(), Effect: "Deny", ...o });
const ask = (identity: any, bucket: any = null, o: any = {}) => decide({ principal: P, action: "s3:GetObject", resource: R, secure: true, identity, bucket, ...o });

describe("spec 456 AC-5: the evaluator", () => {
  it("lets an explicit deny win over an allow in either policy, and denies implicitly otherwise", () => {
    expect(ask(doc(al()))).toBe("allow");
    expect(ask(doc(al(), dn()))).toBe("explicit-deny");
    expect(ask(doc(al()), doc(dn({ Principal: "*" })))).toBe("explicit-deny");
    expect(ask(doc(), doc(al({ Principal: "*" })))).toBe("allow");
    expect(ask(doc(), null)).toBe("implicit-deny");
    expect(ask(doc(al({ Action: "s3:PutObject" })))).toBe("implicit-deny");
  });
  it("models the wildcards * and ?", () => {
    expect(ask(doc(al({ Action: "s3:Get*", Resource: `${BUCKET_ARN}/*` })))).toBe("allow");
    expect(ask(doc(al({ Resource: `${BUCKET_ARN}/?` })))).toBe("allow");
    expect(ask(doc(al({ Resource: `${BUCKET_ARN}/??` })))).toBe("implicit-deny");
    expect(ask(doc(al({ Action: "s3:GetObjec?" })))).toBe("allow");
    expect(ask(doc(al({ Action: ["s3:Put*", "s3:*"] })))).toBe("allow");
  });
  it("matches principals", () => {
    const b = (principal: any) => doc(al({ Principal: principal }));
    expect(ask(doc(), b("*"))).toBe("allow");
    expect(ask(doc(), b({ AWS: "*" }))).toBe("allow");
    expect(ask(doc(), b({ AWS: [P] }))).toBe("allow");
    expect(ask(doc(), b({ AWS: ["arn:aws:iam::111111111111:role/other"] }))).toBe("implicit-deny");
  });
  it("models Bool, ArnEquals and ArnNotEquals", () => {
    const c = (Condition: any) => doc(dn({ Principal: "*", Condition }));
    expect(ask(doc(al()), c({ Bool: { "aws:SecureTransport": "false" } }))).toBe("allow");
    expect(ask(doc(al()), c({ Bool: { "aws:SecureTransport": "false" } }), { secure: false })).toBe("explicit-deny");
    expect(ask(doc(al()), c({ ArnEquals: { "aws:PrincipalArn": P } }))).toBe("explicit-deny");
    expect(ask(doc(al()), c({ ArnEquals: { "aws:PrincipalArn": "arn:aws:iam::111111111111:role/*" } }))).toBe("explicit-deny");
    expect(ask(doc(al()), c({ ArnNotEquals: { "aws:PrincipalArn": P } }))).toBe("allow");
    expect(ask(doc(al()), c({ ArnNotEquals: { "aws:PrincipalArn": "arn:aws:iam::111111111111:role/other" } }))).toBe("explicit-deny");
  });
  it("refuses what it does not model", () => {
    expect(() => ask(doc(al({ NotAction: "s3:Put*" })))).toThrow();
    expect(() => ask(doc({ Effect: "Allow", Action: "s3:GetObject", NotResource: R }))).toThrow();
    expect(() => ask(doc(al({ Condition: { StringEquals: { "aws:PrincipalArn": P } } })))).toThrow(/operator/);
    expect(() => ask(doc(al({ Condition: { Bool: { "aws:MultiFactorAuthPresent": "true" } } })))).toThrow(/key/);
    expect(() => ask(doc(al({ Condition: { ArnEquals: { "aws:SecureTransport": P } } })))).toThrow();
    expect(() => ask(doc(), doc(al({ Principal: { Service: "x" } })))).toThrow(/Principal/);
    expect(() => ask(doc(), doc(al({ NotPrincipal: "*" })))).toThrow();
    expect(() => ask(doc(al({ Effect: "Maybe" })))).toThrow();
    expect(() => ask({ Version: "x", Statement: [], Extra: 1 })).toThrow();
  });
  it("reads every statement of the resolved template for each Protection", () => {
    for (const p of PROTECTIONS) {
      const r = resolved(p);
      for (const role of ROLES) expect(() => readAll(inlinePolicy(r, role), false), `${p} ${role}`).not.toThrow();
      expect(() => readAll(bucketPolicy(r), true), p).not.toThrow();
    }
  });
});

const DENIED = [
  "s3:DeleteObject", "s3:DeleteBucket", "s3:PutBucketVersioning", "s3:PutLifecycleConfiguration", "s3:PutBucketPolicy", "s3:DeleteBucketPolicy",
  "s3:PutBucketObjectLockConfiguration", "s3:PutObjectRetention", "s3:PutObjectLegalHold", "s3:BypassGovernanceRetention",
  "s3:PutReplicationConfiguration", "s3:PutEncryptionConfiguration", "s3:PutBucketPublicAccessBlock", "s3:PutBucketAcl", "s3:PutObjectAcl",
];
const call = (r: ReturnType<typeof resolved>, role: Role, action: string, resource: string, secure = true, identity = inlinePolicy(r, role)) =>
  decide({ principal: ROLE_ARN[role], action, resource, secure, identity, bucket: bucketPolicy(r) });

describe("spec 456 AC-6: each role may do exactly this", () => {
  it("has a closed list of at least 30 actions that holds every named action", () => {
    expect(ACTIONS.length).toBeGreaterThanOrEqual(30);
    for (const a of [...DENIED, "s3:PutObject", "s3:ListBucket", "s3:ListBucketVersions", "s3:GetObjectVersion", "s3:DeleteObjectVersion"]) expect(ACTIONS).toContain(a);
  });
  for (const prot of PROTECTIONS) {
    it(`allows exactly the six rows and denies every other pair (${prot})`, () => {
      const r = resolved(prot);
      for (const role of ROLES) for (const action of ACTIONS) for (const [name, resource] of Object.entries(RESOURCES)) {
        const want = ALLOWED[role][action]?.includes(name) ? "allow" : null;
        const got = call(r, role, action, resource);
        if (want) expect(got, `${role} ${action} ${name}`).toBe("allow");
        else expect(got === "allow", `${role} ${action} ${name}`).toBe(false);
      }
    });
  }
  it("leaves the writer unable to read, write a lock or temporary key, or remove, and the others unable to write", () => {
    const r = resolved();
    expect(call(r, "writer", "s3:GetObject", RESOURCES.data!)).not.toBe("allow");
    expect(call(r, "writer", "s3:PutObject", RESOURCES.lock!)).toBe("implicit-deny");
    expect(call(r, "writer", "s3:PutObject", RESOURCES.temporary!)).toBe("implicit-deny");
    expect(call(r, "writer", "s3:PutObject", RESOURCES.other!)).toBe("implicit-deny");
    expect(call(r, "recovery", "s3:PutObject", RESOURCES.data!)).not.toBe("allow");
    expect(call(r, "maintenance", "s3:GetObjectVersion", RESOURCES.data!)).not.toBe("allow");
  });
});

describe("spec 456 AC-7: routine credentials cannot destroy history whatever their policy says", () => {
  const wide = doc({ Effect: "Allow", Action: "s3:*", Resource: "*" });
  it("denies each destructive action to the three roles even with s3:* allowed", () => {
    const r = resolved("locked-governance");
    for (const role of ROLES) for (const a of DENIED) for (const res of [BUCKET_ARN, RESOURCES.data!]) {
      expect(call(r, role, a, res, true, wide), `${role} ${a}`).toBe("explicit-deny");
    }
  });
  it("denies version removal to every principal but the maintenance role, whatever their policy says", () => {
    const r = resolved();
    for (const role of ["writer", "recovery"] as const) expect(call(r, role, "s3:DeleteObjectVersion", RESOURCES.data!, true, wide)).toBe("explicit-deny");
    expect(call(r, "maintenance", "s3:DeleteObjectVersion", RESOURCES.data!, true, wide)).toBe("allow");
    expect(decide({ principal: "arn:aws:iam::111111111111:root", action: "s3:DeleteObjectVersion", resource: RESOURCES.data!, secure: true, identity: wide, bucket: bucketPolicy(r) })).toBe("explicit-deny");
  });
  it("denies an allowed pair without secure transport", () => {
    const r = resolved();
    for (const role of ROLES) for (const [action, names] of Object.entries(ALLOWED[role])) {
      for (const n of names) expect(call(r, role, action, RESOURCES[n]!, false), `${role} ${action} ${n}`).toBe("explicit-deny");
    }
  });
});
