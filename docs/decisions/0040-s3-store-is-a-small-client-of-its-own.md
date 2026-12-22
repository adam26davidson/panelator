# 0040. The S3 store is a small client of the assets crate's own

Status: accepted
Date: 2026-12-22
Decided by: the implement stage of issue #912 (delivery-system design section 3: a large technical
decision with one clearly right answer, recorded with its reasoning). Carried by
[specs/349-backend-assets/spec.md](../../specs/349-backend-assets/spec.md), section 5, which allows
another client behind the same trait when the suggested one (`object_store`) cannot pass
`cargo deny` or links OpenSSL.

## Context

Spec 349 AC-6 needs an S3 store for the hosted instance. `object_store` was the suggested client.
The earlier build of this issue found that `object_store` 0.13 pins a `quick-xml` with two open
RUSTSEC advisories (RUSTSEC-2026-0194 and RUSTSEC-2026-0195), and that 0.14 pulls a second TLS
provider with a C build (`aws-lc-sys`) and a root-certificate crate under a licence the allow list
lacks. Spec 349 section 4 lets `deny.toml` change only for a licence entry.

## Decision

The S3 store is about 400 lines of the `panelator-assets` crate (`src/s3.rs`), and `object_store` is
not added. It needs only PUT, ranged GET and DELETE of single objects, so it parses no XML (an
error is read from the status code). It signs with AWS Signature Version 4 using `ring`, sends with
`hyper` over `tokio-rustls` (ring provider, native roots) that the workspace already has, and takes
credentials from `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`, or else from
the instance's role through IMDSv2, renewed before they expire. With an endpoint it addresses
path-style, without it the bucket's regional host. Every call has a 20 second limit, and no error
text or `Debug` output holds a credential, URL or key.

No advisory is ignored and no ban is added in `deny.toml`.

## Consequences

- The client is ours to maintain: multipart upload, retries and checksums are not there. An asset
  is at most 10 MiB, one PUT, and a failed call is retried by the sweep or the next request.
- The tests sign-check each request against a second implementation of the algorithm in the test
  and read credentials from a loopback metadata service.
- Moving to `object_store` later is a change inside one file behind the `AssetStore` trait.
