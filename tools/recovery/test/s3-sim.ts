// Test-only: a simulated versioned bucket in memory that enforces the template's policies through `decide` (spec 456 AC-8).
// It opens no socket and starts no process.
import { keyClass } from "../src/s3-mirror.ts";
import type { VersionEntry } from "../src/s3-versions.ts";
import { decide } from "./s3-policy-eval.ts";
import type { Resolved } from "./s3-template.ts";

export type SimRole = "writer" | "recovery" | "maintenance";
export type SimAction = "s3:PutObject" | "s3:ListBucket" | "s3:ListBucketVersions" | "s3:GetObjectVersion" | "s3:DeleteObject" | "s3:DeleteObjectVersion";
export interface LogEntry { role: SimRole; action: SimAction; class: string; outcome: string }

export const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
export const DAY_MS = 86_400_000;

interface Version { key: string; id: string; ms: number; marker: boolean; bytes: Uint8Array | null; retainUntil: number | null }

export function simBucket(init: { resolved: Resolved; clock: () => number }) {
  const { resolved, clock } = init;
  const bucketProps = resolved.Resources.RepositoryBucket!.Properties;
  const retention = bucketProps.ObjectLockConfiguration?.Rule?.DefaultRetention as { Mode: "GOVERNANCE" | "COMPLIANCE"; Days: number } | undefined;
  const bucketArn: string = resolved.Outputs.BucketName ? `arn:aws:s3:::${resolved.Outputs.BucketName}` : "arn:aws:s3:::bucket";
  const arns: Record<SimRole, string> = { writer: resolved.Outputs.WriterRoleArn, recovery: resolved.Outputs.RecoveryRoleArn, maintenance: resolved.Outputs.MaintenanceRoleArn };
  const names: Record<SimRole, string> = { writer: "WriterRole", recovery: "RecoveryRole", maintenance: "MaintenanceRole" };
  const policies = (role: SimRole): any => resolved.Resources[names[role]]!.Properties.Policies[0].PolicyDocument;
  const bucketPolicy = resolved.Resources.RepositoryBucketPolicy!.Properties.PolicyDocument;

  const versions: Version[] = [];
  const log: LogEntry[] = [];
  let counter = 0;

  const allowed = (role: SimRole, action: string, resource: string): boolean =>
    decide({ principal: arns[role], action, resource, secure: true, identity: policies(role), bucket: bucketPolicy }) === "allow";
  const gate = (role: SimRole, action: SimAction, key: string | null): boolean => {
    const ok = allowed(role, action, key === null ? bucketArn : `${bucketArn}/${key}`);
    if (!ok) log.push({ role, action, class: key === null ? "bucket" : keyClass(key), outcome: "denied" });
    return ok;
  };
  const record = (role: SimRole, action: SimAction, key: string | null, outcome: string): void => {
    log.push({ role, action, class: key === null ? "bucket" : keyClass(key), outcome });
  };
  const latest = (key: string): Version | undefined => { for (let i = versions.length - 1; i >= 0; i--) if (versions[i]!.key === key) return versions[i]; return undefined; };

  return {
    lock: retention ? { mode: retention.Mode, days: retention.Days } : null,
    log,
    putObject(role: SimRole, key: string, bytes: Uint8Array): { outcome: "ok"; version_id: string } | { outcome: "denied" } {
      if (!gate(role, "s3:PutObject", key)) return { outcome: "denied" };
      const ms = clock();
      const v: Version = { key, id: `v${++counter}`, ms, marker: false, bytes: Uint8Array.from(bytes), retainUntil: retention ? ms + retention.Days * DAY_MS : null };
      versions.push(v);
      record(role, "s3:PutObject", key, "ok");
      return { outcome: "ok", version_id: v.id };
    },
    listObjects(role: SimRole): { outcome: "ok"; objects: Array<{ key: string; size: number }> } | { outcome: "denied" } {
      if (!gate(role, "s3:ListBucket", null)) return { outcome: "denied" };
      const keys = [...new Set(versions.map((v) => v.key))].sort();
      const objects = keys.flatMap((k) => { const l = latest(k)!; return l.marker ? [] : [{ key: k, size: l.bytes!.length }]; });
      record(role, "s3:ListBucket", null, "ok");
      return { outcome: "ok", objects };
    },
    listObjectVersions(role: SimRole): { outcome: "ok"; versions: VersionEntry[] } | { outcome: "denied" } {
      if (!gate(role, "s3:ListBucketVersions", null)) return { outcome: "denied" };
      const keys = [...new Set(versions.map((v) => v.key))].sort();
      const out: VersionEntry[] = [];
      for (const k of keys) for (const v of versions.filter((x) => x.key === k).reverse()) out.push({ key: k, version_id: v.id, last_modified: iso(v.ms), delete_marker: v.marker });
      record(role, "s3:ListBucketVersions", null, "ok");
      return { outcome: "ok", versions: out };
    },
    getObjectVersion(role: SimRole, key: string, versionId: string): { outcome: "ok"; bytes: Uint8Array } | { outcome: "denied" } | { outcome: "not-found" } {
      if (!gate(role, "s3:GetObjectVersion", key)) return { outcome: "denied" };
      const v = versions.find((x) => x.key === key && x.id === versionId && !x.marker);
      record(role, "s3:GetObjectVersion", key, v ? "ok" : "not-found");
      return v ? { outcome: "ok", bytes: Uint8Array.from(v.bytes!) } : { outcome: "not-found" };
    },
    deleteObject(role: SimRole, key: string): { outcome: "ok"; version_id: string } | { outcome: "denied" } {
      if (!gate(role, "s3:DeleteObject", key)) return { outcome: "denied" };
      const v: Version = { key, id: `v${++counter}`, ms: clock(), marker: true, bytes: null, retainUntil: null };
      versions.push(v);
      record(role, "s3:DeleteObject", key, "ok");
      return { outcome: "ok", version_id: v.id };
    },
    deleteObjectVersion(role: SimRole, key: string, versionId: string): { outcome: "ok" } | { outcome: "denied" } | { outcome: "locked" } | { outcome: "not-found" } {
      if (!gate(role, "s3:DeleteObjectVersion", key)) return { outcome: "denied" };
      const i = versions.findIndex((x) => x.key === key && x.id === versionId);
      if (i < 0) { record(role, "s3:DeleteObjectVersion", key, "not-found"); return { outcome: "not-found" }; }
      const v = versions[i]!;
      if (v.retainUntil !== null && clock() < v.retainUntil) {
        const bypass = retention?.Mode === "GOVERNANCE" && allowed(role, "s3:BypassGovernanceRetention", `${bucketArn}/${key}`);
        if (!bypass) { record(role, "s3:DeleteObjectVersion", key, "locked"); return { outcome: "locked" }; }
      }
      versions.splice(i, 1);
      record(role, "s3:DeleteObjectVersion", key, "ok");
      return { outcome: "ok" };
    },
  };
}
export type SimBucket = ReturnType<typeof simBucket>;
