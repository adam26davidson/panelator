# schemas

JSON Schema files, in two directories with different owners.

| Directory | What it holds |
|---|---|
| `scheduler/` | The schemas of the delivery pipeline's files and stage results (`tools/scheduler/`), written by hand. |
| `product/` | The product's wire types (spec 210, ADR 0027): the screen config, the widget manifest and the relay messages, and the bodies of the backend's HTTP API (spec 217 AC-13: `api-board-list`, `api-board`, `api-screen-list`, `api-screen`, `api-screen-write`, `api-apply-request`, `api-apply-result`, `api-applied-screen`, `api-widget-list`, `api-error`, and from spec 231 `api-email-login-request`, `api-email-verify-request`, `api-login-methods` and `api-account`, and from spec 232 `api-claim-request` and `api-factory-reset-result`, the types `BoardList`, `Board`, `ScreenList`, `Screen`, `ScreenWrite`, `ApplyRequest`, `ApplyResult`, `AppliedScreen`, `WidgetList`, `ApiError`, `EmailLoginRequest`, `EmailVerifyRequest`, `LoginMethods`, `Account`, `ClaimRequest` and `FactoryResetResult`; the relay messages gain `auth`, `challenge`, `claim_code`, `claimed` and `factory_reset`, and from spec 233 `time`; and from spec 233 `api-board-timezone`, `api-timezone-result` and `api-timezone-list`, the types `BoardTimezone`, `TimezoneResult`, `TimezoneList` and `TimezoneZone`; and from spec 348 the board messages `widget_logs` and `widget_error`, and `api-board-reports` and `api-board-live-event`, the types `BoardReports`, `WidgetErrorReport`, `WidgetLogLine` and `BoardLiveEvent`), each the JSON Schema (draft 2020-12) its Rust type in `backend/crates/wire/` emits, and `product/fixtures/` with `index.json`, the accepted and rejected JSON and CBOR values the backend, the web app and the firmware are tested against. |

**`product/` is generated. Never edit it by hand.** Change the Rust types or fixtures in
`backend/crates/wire/` and run

```
pnpm -F @panelator/schema-types generate
```

which writes `product/` again and then `web/src/shared/api/wire.gen.ts`. `backend/check.sh` (the crate's
test `committed`) fails when a file of `product/` differs from what Rust emits, and `pnpm test` fails
when the generated TypeScript differs from what the schemas generate.
