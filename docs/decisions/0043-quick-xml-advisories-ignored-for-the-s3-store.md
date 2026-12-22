# 0043. Two quick-xml advisories are ignored for the S3 store, and quick-xml is banned for every other crate

Status: accepted
Date: 2026-12-22
Decided by: the fix stage of issue #912 (delivery-system design section 3: a
technical decision with one clearly right answer under the spec's own
allowance, recorded with its reasoning). Carried by
[specs/349-backend-assets/spec.md](../../specs/349-backend-assets/spec.md).

## Context

Spec 349 section 5 suggests `object_store` for the file and S3 stores and
requires that the build pass `cargo deny` with no OpenSSL. `object_store` 0.13
needs `quick-xml` ^0.39, which RUSTSEC-2026-0194 and RUSTSEC-2026-0195 mark
as vulnerable to untrusted XML. `object_store` 0.14 needs a fixed quick-xml
but pulls `reqwest` 0.13 with `aws-lc-sys` (a C build) and a root-certificate
crate under CDLA-Permissive-2.0, which the licence list does not allow. A
client of our own behind the trait would be a SigV4 and XML client to write
and maintain for a store the self-hoster may never use.

## Decision

1. `deny.toml` ignores the two advisories, each with a reason that points here.
2. `[bans]` denies `quick-xml` except as a dependency of `object_store`, so
   the ignore reaches nothing else: a later crate that parses XML through
   quick-xml 0.39 fails the required `cargo deny` check.
3. The exception is acceptable because the asset store calls only put, ranged
   get and delete, and parses XML only from the operator's own configured
   bucket; no user's input reaches the parser.
4. The entries and the ban are removed when `object_store` is upgraded to a
   release that passes `cargo deny` without the C build and the licence entry.
