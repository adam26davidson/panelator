// Test-only: the template, its synthetic resolution and the closed lists of actions and resources shared by the S3 suites (spec 456).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTemplate, syntheticParameters, type Resolved } from "./s3-template.ts";

export const TEMPLATE_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "infra", "s3-repository.template.json");
export const readTemplate = (): any => JSON.parse(readFileSync(TEMPLATE_PATH, "utf8"));
export type Protection = "versioned" | "locked-governance" | "locked-compliance";
export const PROTECTIONS: Protection[] = ["versioned", "locked-governance", "locked-compliance"];
export const resolved = (p: Protection = "versioned", days = 30): Resolved => resolveTemplate(readTemplate(), syntheticParameters(p, days));

export const BUCKET_ARN = "arn:aws:s3:::synthetic-recovery-bucket";
export const ROLE_ARN = { writer: "arn:aws:iam::111111111111:role/WriterRole", recovery: "arn:aws:iam::111111111111:role/RecoveryRole", maintenance: "arn:aws:iam::111111111111:role/MaintenanceRole" } as const;
export type Role = keyof typeof ROLE_ARN;
export const ROLES: Role[] = ["writer", "recovery", "maintenance"];
export const ROLE_RESOURCE: Record<Role, string> = { writer: "WriterRole", recovery: "RecoveryRole", maintenance: "MaintenanceRole" };

export const inlinePolicy = (r: Resolved, role: Role): any => r.Resources[ROLE_RESOURCE[role]]!.Properties.Policies[0].PolicyDocument;
export const bucketPolicy = (r: Resolved): any => r.Resources.RepositoryBucketPolicy!.Properties.PolicyDocument;

const h = "a".repeat(64);
export const KEYS = {
  config: "config", key: `keys/${h}`, data: `data/aa/${h}`, index: `index/${h}`, snapshot: `snapshots/${h}`,
  lock: `locks/${h}`, temporary: `data/aa/${h}-tmp-123456`, other: "other/object",
} as const;
export const RESOURCES: Record<string, string> = { bucket: BUCKET_ARN, ...Object.fromEntries(Object.entries(KEYS).map(([c, k]) => [c, `${BUCKET_ARN}/${k}`])) };

/** At least 30 S3 actions, holding every action AC-6 and AC-7 name. */
export const ACTIONS = [
  "s3:PutObject", "s3:ListBucket", "s3:ListBucketVersions", "s3:GetObjectVersion", "s3:DeleteObjectVersion", "s3:GetObject", "s3:DeleteObject",
  "s3:DeleteBucket", "s3:PutBucketVersioning", "s3:PutLifecycleConfiguration", "s3:PutBucketPolicy", "s3:DeleteBucketPolicy",
  "s3:PutBucketObjectLockConfiguration", "s3:PutObjectRetention", "s3:PutObjectLegalHold", "s3:BypassGovernanceRetention",
  "s3:PutReplicationConfiguration", "s3:PutEncryptionConfiguration", "s3:PutBucketPublicAccessBlock", "s3:PutBucketAcl", "s3:PutObjectAcl",
  "s3:GetBucketPolicy", "s3:GetObjectAcl", "s3:GetObjectVersionAcl", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts",
  "s3:ListBucketMultipartUploads", "s3:RestoreObject", "s3:GetBucketVersioning", "s3:PutBucketTagging", "s3:GetObjectRetention", "s3:CreateBucket",
] as const;

/** The six allowed rows of AC-6: for a role and an action, the resource names it is allowed on. */
export const ALLOWED: Record<Role, Record<string, string[]>> = {
  writer: { "s3:PutObject": ["config", "key", "data", "index", "snapshot"], "s3:ListBucket": ["bucket"] },
  recovery: { "s3:ListBucketVersions": ["bucket"], "s3:GetObjectVersion": ["config", "key", "data", "index", "snapshot", "lock", "temporary", "other"] },
  maintenance: { "s3:ListBucketVersions": ["bucket"], "s3:DeleteObjectVersion": ["config", "key", "data", "index", "snapshot", "lock", "temporary", "other"] },
};
