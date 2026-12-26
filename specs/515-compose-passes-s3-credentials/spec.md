# 515. The Compose file passes AWS's credential variables to the backend, so a bucket that needs keys can be used

Status: written 2026-12-26 for issue #1585, a gap in the Compose file of
the v0 build design's `backend-assets` part; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks as amended
[349-backend-assets](../349-backend-assets/spec.md) AC-21 (the backend also
receives the credential variables; AC-1 here) and
[217-backend-screen-store-and-relay](../217-backend-screen-store-and-relay/spec.md)
AC-22 (the smoke also checks that they reach the backend; AC-2 here). Both
specs are built (issues #912 and #439 closed).
Class: bug. Domain: backend (no sensitive path: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
and its child `specs/349-backend-assets/spec.md`;
[349-backend-assets](../349-backend-assets/spec.md) AC-6 (the S3
credentials come from AWS's standard environment variables or the
instance's role, and are never logged) and AC-21 (the Compose file passes
the S3 options through);
[ADR 0040](../../docs/decisions/0040-s3-store-is-a-small-client-of-its-own.md)
(the S3 store reads `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and
`AWS_SESSION_TOKEN`, or else the instance's role through IMDSv2);
[217-backend-screen-store-and-relay](../217-backend-screen-store-and-relay/spec.md)
AC-21 and AC-22 (the Compose file and its smoke).

## 1. Goal

`backend/compose.yaml` passes `PANELATOR_ASSET_S3_BUCKET`,
`PANELATOR_ASSET_S3_REGION` and `PANELATOR_ASSET_S3_ENDPOINT` to the backend
container, and its header comment offers them as the alternative to the
asset volume. It passes no credential variable. A Compose service gets only
the variables its `environment` lists, so `AWS_ACCESS_KEY_ID` and
`AWS_SECRET_ACCESS_KEY` set where `docker compose up` runs do not reach the
backend. The backend's S3 store
(`backend/crates/assets/src/s3.rs`, ADR 0040) reads `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`, treats an empty value as
absent, and with no keys falls back to the instance's role. A host with an
instance role works through Compose today. A self-hoster who names a bucket
on another S3 server with `PANELATOR_ASSET_S3_ENDPOINT` has no role, so every
request fails with "no S3 credentials" unless they edit the file or add an
override.

After this spec the Compose file passes those three variables through, each
empty by default. A bucket that needs keys then works from the caller's
environment, and a host that uses its role behaves as before. The smoke
checks that the variables reach the backend, and the documents say so.

## 2. Out of scope

- **The S3 store itself.** `backend/crates/assets/` already reads the three
  variables and keeps them out of logs (spec 349 AC-6). Nothing in it
  changes.
- **`AWS_EC2_METADATA_SERVICE_ENDPOINT`.** The store also reads it, but it
  gives the address of the instance metadata service, not a credential. The
  Compose file does not pass it and the documents do not offer it.
- **A profile or shared credentials file** (`AWS_PROFILE`,
  `~/.aws/credentials`), web identity and container credentials. The store
  reads none of them (ADR 0040), so passing their variables would do
  nothing.
- **The hosted instance's bucket, role and lifecycle rules**
  (`hosted-instance-deploy`, as spec 349 section 2 says).
- **Secrets that stay out of `docker compose config`.** Compose prints the
  values it passes when asked for its configuration. This is already so for
  `POSTGRES_PASSWORD` and the login secrets, and Compose secrets are not
  added here.

## 3. Acceptance criteria

- AC-1. **The Compose file passes the credentials.**
  Given `backend/compose.yaml`, when its `backend` service's `environment`
  is read, then it lists `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and
  `AWS_SESSION_TOKEN`, each taken from the caller's environment with an
  empty default (`${AWS_ACCESS_KEY_ID:-}` and the like), next to the three
  S3 options. The `postgres` service gets none of them. Every other entry
  stays as it is, the S3 options and `PANELATOR_ASSET_DIR` included. The
  file's header comment names the three variables with the S3 options it
  offers, and says that they are empty by default and that a host with an
  instance role needs none of them. A comment beside the new entries says
  the same. Given none of them set, the backend sees each one empty. The
  store reads an empty value as absent, so it uses the instance's role as
  before, and with no bucket named nothing reads them.

- AC-2. **The smoke shows that they reach the backend.** Given
  `backend/compose-smoke.sh`, when it runs, then it first renders the
  configuration (`docker compose config` for its project) with the three
  variables set to fixed test values that are not credentials (for example
  `compose-smoke-access-key-id`). It fails, naming the variable, unless the
  `backend` service's environment holds each of them with its test value. It
  keeps the rendered configuration in a variable and prints none of it, since
  that configuration also holds the generated database password. The stack it
  then starts with `up` runs with all three variables unset, added to the
  script's existing `unset` line, so a caller's real keys never reach the
  smoke's container. Every check of spec 217 AC-22 and spec 231 AC-17 stays,
  and the script's header comment and its last line say that this check is
  also made.

- AC-3. **The README says so.** Given `backend/README.md`, when its
  paragraph "Uploaded images and gifs (spec 349)" is read, then it names
  `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN` (the
  last for temporary keys) as the credentials the S3 store reads. It says that
  `backend/compose.yaml` passes them to the backend from the environment of
  `docker compose`, each empty by default. It says that with no keys set the
  backend uses the instance's role, and that a bucket on another S3 server
  with `PANELATOR_ASSET_S3_ENDPOINT` needs them. It still says the credentials
  are never read from an option and never logged. Its list of Compose
  variables before that paragraph is unchanged.

## 4. Interfaces and files

No path here is sensitive.

- `backend/compose.yaml` (AC-1): three entries in the `backend` service's
  `environment` and the header comment.
- `backend/compose-smoke.sh` (AC-2): the check of the rendered configuration,
  the `unset` line, the header comment and the last line.
- `backend/README.md` (AC-3): the paragraph on uploaded images and gifs.
- `specs/349-backend-assets/spec.md` and
  `specs/217-backend-screen-store-and-relay/spec.md`: the marks on AC-21 and
  AC-22, written by this spec's own PR.

Tests: no test file asserts the Compose file's environment or the README's
text. `tools/hil/test/workflows.test.ts` asserts that CI's `backend` job runs
`backend/compose-smoke.sh`, which stays true. `backend/dev-db.sh` and
`tools/hil/src/e2e.ts` read only the Postgres image from `backend/compose.yaml`,
which does not change. The smoke itself is the test of AC-1, and AC-2
changes it.

## 5. Verification

- CI's required `test` check runs `backend/compose-smoke.sh` in its `backend`
  job (spec 244 AC-6). With AC-2 the smoke fails unless the rendered
  configuration gives the `backend` service all three variables, so AC-1's
  pass-through is held by a test. It also starts the stack with the
  variables unset, which shows that the empty defaults leave the backend
  starting and healthy as before.
- The review reads `backend/compose.yaml` against AC-1: the three entries
  with empty defaults in the `backend` service only, every other entry
  unchanged, and the header comment.
- The review reads `backend/compose-smoke.sh` against AC-2. It checks that
  the rendered configuration is kept in a variable and is not echoed, that
  the test values are not credentials, and that the `unset` line names the
  three variables.
- The review reads `backend/README.md` against AC-3, and the marks on spec
  349 AC-21 and spec 217 AC-22 against criterion 5's form.
- The implement stage runs `backend/compose-smoke.sh` once with AC-1's
  entries removed and reports in the pull request's description that it fails
  naming `AWS_ACCESS_KEY_ID`. The review takes this as a claim. AC-2 rests on
  the review's reading of the script, not on that report.
- Nothing is checked on the rig: no firmware changes.

## 6. Open decisions

None.
