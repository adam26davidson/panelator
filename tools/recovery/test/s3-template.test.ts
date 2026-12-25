import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PROTECTIONS, readTemplate, TEMPLATE_PATH } from "./s3-support.ts";
import { resolveTemplate, syntheticParameters } from "./s3-template.ts";

const t = readTemplate();
const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("spec 456 AC-3: the template", () => {
  it("has exactly the resources", () => {
    expect(Object.fromEntries(Object.entries<any>(t.Resources).map(([k, v]) => [k, v.Type]))).toEqual({
      RepositoryBucket: "AWS::S3::Bucket", RepositoryBucketPolicy: "AWS::S3::BucketPolicy",
      WriterRole: "AWS::IAM::Role", RecoveryRole: "AWS::IAM::Role", MaintenanceRole: "AWS::IAM::Role",
    });
  });
  it("makes a private, encrypted, versioned bucket that is retained and never expires anything", () => {
    const b = t.Resources.RepositoryBucket;
    expect(b.DeletionPolicy).toBe("Retain");
    expect(b.UpdateReplacePolicy).toBe("Retain");
    const p = b.Properties;
    expect(p.VersioningConfiguration).toEqual({ Status: "Enabled" });
    expect(p.PublicAccessBlockConfiguration).toEqual({ BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true });
    expect(p.OwnershipControls.Rules).toEqual([{ ObjectOwnership: "BucketOwnerEnforced" }]);
    expect(p.BucketEncryption.ServerSideEncryptionConfiguration).toEqual([{ ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } }]);
    const rules = p.LifecycleConfiguration.Rules;
    expect(rules).toHaveLength(1);
    expect(rules[0].AbortIncompleteMultipartUpload).toEqual({ DaysAfterInitiation: 7 });
    for (const k of Object.keys(rules[0])) expect(["Id", "Status", "AbortIncompleteMultipartUpload"]).toContain(k);
    expect(JSON.stringify(rules)).not.toMatch(/Expiration|Transition/);
  });
  it("enables Object Lock only for the locked values, with the parameters' mode and days", () => {
    for (const prot of PROTECTIONS) {
      const r = resolveTemplate(t, syntheticParameters(prot, 45)).Resources.RepositoryBucket!.Properties;
      if (prot === "versioned") {
        expect(Object.keys(r).filter((k) => k.startsWith("ObjectLock"))).toEqual([]);
        expect(JSON.stringify(r)).not.toMatch(/ObjectLock|DefaultRetention/);
      } else {
        expect(r.ObjectLockEnabled).toBe(true);
        expect(r.ObjectLockConfiguration).toEqual({ ObjectLockEnabled: "Enabled", Rule: { DefaultRetention: { Mode: prot === "locked-compliance" ? "COMPLIANCE" : "GOVERNANCE", Days: 45 } } });
      }
    }
  });
  it("has three roles, each trusting only its own principal, with no managed policy and one inline policy", () => {
    const by: Record<string, string> = { WriterRole: "WriterPrincipalArn", RecoveryRole: "RecoveryPrincipalArn", MaintenanceRole: "MaintenancePrincipalArn" };
    for (const [id, param] of Object.entries(by)) {
      const p = t.Resources[id].Properties;
      expect(p.MaxSessionDuration).toBe(3600);
      expect(p.ManagedPolicyArns).toBeUndefined();
      expect(p.Policies).toHaveLength(1);
      expect(p.AssumeRolePolicyDocument.Statement).toEqual([{ Effect: "Allow", Principal: { AWS: { Ref: param } }, Action: "sts:AssumeRole" }]);
    }
  });
  it("holds only Deny statements in the bucket policy", () => {
    const s = t.Resources.RepositoryBucketPolicy.Properties.PolicyDocument.Statement;
    expect(s.length).toBeGreaterThan(0);
    for (const x of s) expect(x.Effect).toBe("Deny");
  });
  it("has only the bucket name and the three role ARNs as outputs, and no key, user or region", () => {
    expect(Object.keys(t.Outputs).sort()).toEqual(["BucketName", "MaintenanceRoleArn", "RecoveryRoleArn", "WriterRoleArn"]);
    const text = readFileSync(TEMPLATE_PATH, "utf8");
    expect(text).not.toMatch(/AWS::IAM::(AccessKey|User)\b/);
    expect(text).not.toMatch(/\b(us|eu|ap|sa|ca|me|af)-(east|west|central|north|south|southeast|northeast)-\d\b/);
  });
});

describe("spec 456 AC-4: inactive and deciding nothing", () => {
  it("has exactly the seven parameters and no default", () => {
    expect(Object.keys(t.Parameters)).toEqual(["DeliveryAccountId", "BucketName", "WriterPrincipalArn", "RecoveryPrincipalArn", "MaintenancePrincipalArn", "Protection", "LockDays"]);
    for (const p of Object.values<any>(t.Parameters)) expect("Default" in p).toBe(false);
    expect(t.Parameters.Protection.AllowedValues).toEqual(["versioned", "locked-governance", "locked-compliance"]);
  });
  it("puts the account condition on every resource, so another account creates nothing", () => {
    expect(t.Conditions.InDeliveryAccount).toEqual({ "Fn::Equals": [{ Ref: "AWS::AccountId" }, { Ref: "DeliveryAccountId" }] });
    for (const r of Object.values<any>(t.Resources)) expect(r.Condition).toBe("InDeliveryAccount");
    expect(Object.keys(resolveTemplate(t, syntheticParameters(), { accountId: "222222222222" }).Resources)).toEqual([]);
    expect(Object.keys(resolveTemplate(t, syntheticParameters()).Resources)).toHaveLength(5);
  });
  const files = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  const root = join(pkg, "..", "..");
  it("is named by no file of the scheduler, the board runner, the agents or the workflows", () => {
    const needles = [["tools", "recovery", "infra"].join("/"), ["s3-repository", "template"].join(".")];
    for (const d of ["tools/scheduler/src", "tools/hil/src", "agents", ".github/workflows"]) {
      for (const f of files(join(root, d))) {
        const text = readFileSync(f, "utf8");
        for (const n of needles) expect(text.includes(n), `${f} ${n}`).toBe(false);
      }
    }
  });
  it("is free of the words of applying it, in the sources and the infra directory", () => {
    const needles = ["cloud" + "formation", "create" + "-stack", "s3" + "api", "aws " + "s3", "--" + "profile"];
    for (const d of ["src", "infra"]) {
      for (const f of files(join(pkg, d))) {
        let text = readFileSync(f, "utf8");
        if (f === TEMPLATE_PATH) text = text.replace('"AWSTemplateFormatVersion"', "");
        for (const n of needles) expect(text.toLowerCase().includes(n), `${f} ${n}`).toBe(false);
      }
    }
    expect(files(join(pkg, "infra")).map((f) => f.slice(pkg.length + 1))).toEqual(["infra/s3-repository.template.json"]);
  });
});

describe("spec 456 AC-5: the resolver", () => {
  const p = syntheticParameters();
  it("evaluates the intrinsics it models", () => {
    const tpl = {
      Parameters: { A: { Type: "String" }, Protection: { Type: "String", AllowedValues: ["x", "y"] } },
      Conditions: { C: { "Fn::Equals": [{ Ref: "A" }, "a"] }, D: { "Fn::Or": [{ Condition: "C" }, { "Fn::Equals": ["1", "2"] }] }, N: { "Fn::Not": [{ Condition: "D" }] } },
      Resources: {
        Bucket: { Type: "AWS::S3::Bucket", Properties: { V: [{ "Fn::Join": ["-", [{ Ref: "A" }, { Ref: "AWS::Partition" }, { Ref: "AWS::AccountId" }]] }, { "Fn::Sub": "${Bucket.Arn}/${A}/${AWS::Partition}" }, { "Fn::If": ["C", { Ref: "AWS::NoValue" }, "no"] }], K: { "Fn::If": ["D", { Ref: "AWS::NoValue" }, 1] }, L: { "Fn::If": ["N", 1, "z"] } } },
        Gone: { Type: "AWS::S3::Bucket", Condition: "N", Properties: {} },
      },
    };
    const r = resolveTemplate(tpl, { A: "a", Protection: "x" }, { accountId: "123456789012" });
    expect(r.Resources.Gone).toBeUndefined();
    expect(r.Resources.Bucket!.Properties).toEqual({ V: ["a-aws-123456789012", "arn:aws:s3:::undefined/a/aws"], L: "z" });
  });
  it("throws on another Fn:: key, a missing parameter and a bad Protection", () => {
    expect(() => resolveTemplate({ Resources: { R: { Type: "T", Properties: { X: { "Fn::Select": [0, ["a"]] } } } } }, {})).toThrow();
    expect(() => resolveTemplate(t, { ...p, BucketName: undefined as any })).toThrow(/missing/);
    const { LockDays: _l, ...rest } = p;
    expect(() => resolveTemplate(t, rest)).toThrow(/missing/);
    expect(() => resolveTemplate(t, { ...p, Protection: "none" })).toThrow(/allowed/);
    expect(() => resolveTemplate({ Resources: { R: { Type: "T", Properties: { X: { "Fn::GetAtt": ["R", "Id"] } } } } }, {})).toThrow();
  });
});
