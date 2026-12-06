# Console deploy (spec 129, issue #463)

URL: https://d23ypwyb4ornjx.cloudfront.net (stack `panelator-console`, us-east-2, delivery account).

## `console check`

Before the OAuth app (`console check --url <url>`):

```
ok  GET /: 200
ok  GET /state without a session: 401
ok  PUT /state: 200
ok  GET /changes: 200 (0 pending, none applied)
ok  GET /auth/login: 503 (sign-in not configured yet)
```

After (`console check --url <url> --client-id Ov23liJmgHXwCbEffisp`):

```
ok  GET /: 200
ok  GET /state without a session: 401
ok  PUT /state: 200
ok  GET /changes: 200 (0 pending, none applied)
ok  GET /auth/login: 302
```

## Reservation (`panelator-scheduler aws --json`, cap and reservations)

```json
{
  "cap_usd": 5,
  "open": [
    {
      "id": "7402ec75-26a8-4578-abb6-6c986a2ed742",
      "what": "maintainer console (CloudFront, Lambda, DynamoDB)",
      "expected_monthly_usd": 2,
      "why": "The charter requires a secure, hosted, mobile-friendly interface for the maintainer; the console is that interface.",
      "by": "console deploy",
      "at": "2026-12-05T20:15:05.154Z",
      "released_at": null
    }
  ],
  "released": []
}
```

## Stack resources

```
AWS::ApiGatewayV2::Api	Api	CREATE_COMPLETE
AWS::Lambda::Function	ApiFunction	UPDATE_COMPLETE
AWS::ApiGatewayV2::Integration	ApiIntegration	CREATE_COMPLETE
AWS::Lambda::Permission	ApiPermission	CREATE_COMPLETE
AWS::IAM::Role	ApiRole	CREATE_COMPLETE
AWS::ApiGatewayV2::Route	ApiRoute	CREATE_COMPLETE
AWS::ApiGatewayV2::Stage	ApiStage	CREATE_COMPLETE
AWS::CloudFront::Distribution	Distribution	CREATE_COMPLETE
AWS::CloudFront::Function	ForwardHost	CREATE_COMPLETE
AWS::CloudFront::OriginAccessControl	SiteAccess	CREATE_COMPLETE
AWS::S3::Bucket	SiteBucket	CREATE_COMPLETE
AWS::S3::BucketPolicy	SiteBucketPolicy	CREATE_COMPLETE
AWS::CloudFront::Function	SpaRewrite	CREATE_COMPLETE
AWS::DynamoDB::Table	Table	CREATE_COMPLETE
```

## Questions

- Permissions for `PanelatorDelivery` (`aws-sso`, the statements of `console/infra/pipeline-policy.json`): asked 2026-12-05, answered "done" 2026-12-06.
- The GitHub OAuth app (`console-github-oauth`): asked 2026-12-06, answered 2026-12-06 with the client id. The client secret was stored by the maintainer in SSM and never passed through the pipeline.

## Corrections made after real failures

- `pipeline-policy.json`: none; the first denial (`cloudformation:DescribeStacks`) was an action the file already grants, and the deploy then needed no further statement.
- `stack.yaml`: the first create failed (`CREATE_FAILED`, Distribution: "The specified cache policy does not exist"). The CachingDisabled managed policy id was wrong (`4135ea2d-6df8-47a0-a8d7-5b65e6d7d8d3`); the real one is `4135ea2d-6df8-44a3-9df3-4b5a84be39ad`. Fixed, a test pins the three managed ids, and the next `console deploy` deleted the `ROLLBACK_COMPLETE` stack and created it again.
- The 2 USD reservation made by the first, permission-denied attempt stayed in the ledger and was reused; it is the one listed above.

## Not verified

- A sign-in and a change round trip: they need the maintainer's browser, and the `console` block on `main` so the scheduler pushes and polls. `console check` shows only that `/auth/login` redirects to GitHub with the client id.

## Undoing it

`panelator-scheduler console destroy` empties the bucket, deletes the stack and releases the reservation.
