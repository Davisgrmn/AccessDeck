# Final core regression review

Reviewed **December 6, 2026** against the local working tree. Tests use isolated
databases and fictional accounts; existing application accounts/data are preserved.
The review covers the core application. No stretch features were added.

## Defects fixed

- **Event History date validation:** `0000-01-01` was accepted by JavaScript but
  rejected by PostgreSQL, producing HTTP 500. [Date validation](../server/activity.ts)
  now rejects year zero with HTTP 400 and a useful message. The existing
  [filter regression test](../tests/checkpoint5.test.ts) covers both date boundaries.
- **Unreadable API errors:** HTML gateway responses and null JSON error bodies
  exposed parser/TypeError messages. The [API helper](../client/auth.ts) now retains
  the HTTP status and gives a clear reload message, while preserving normal form
  validation and access explanations. [Unit tests](../tests/client-api.test.ts) and
  a [browser recovery test](../tests/browser/workflow.spec.ts) cover the fix.

Both defects were reproduced with failing tests before the fixes.

## Verification results

| Check | Result |
| --- | --- |
| Lint | Passed: `npm run lint`. |
| Type-check and production build | Passed: `npm run build` includes both TypeScript checks. |
| Unit/API/database regression | Passed: **85 tests**, including roles, organization boundaries, versions, search, UTC quotas, concurrent last-unit requests, duplicate exports, rollback, and plan changes. |
| Browser regression | Passed: **3 tests**, covering all twelve page families, the plan-to-export-to-history workflow over ordinary HTTP, narrow screens, keyboard navigation, and gateway-error recovery. |
| Startup/deployment shell syntax | Passed: `bash -n` on each of `start.sh`, `deploy/setup-ec2.sh`, and `deploy/deploy.sh`. |
| Fresh-clone startup and restart | Passed: an isolated fresh Git clone ran `./start.sh`, created its database, and completed plan change → access → CSV → usage → activity. Duplicate export retries counted once; manager endpoints stayed protected. |
| Persistence and downgrade | Passed: restarting both the app and its private PostgreSQL cluster preserved the session, assigned plan, usage, saved CSV, and activity. Returning to Free preserved consumed usage and blocked a new export. Generated files stayed ignored by Git. |

Repeat the automated checks from the repository root:

```bash
npm run lint
npm test
npm run build
npm run test:e2e
```

Install Chromium once as described in the [README](../README.md#checks).
The [schema and wireframe notes](schema-and-scope.md) describe the finished design.

## Deployment boundary

This review does not record an EC2 deployment, HTTPS certificate installation, or
an actual instance reboot. Read-only live checks require the deployment URL; final
deployment/reboot verification follows [Setup and operations](operations.md).
Commit the final changes and deploy the same revision before marking the live
checkpoint deliverable Done. Keep the `cp7` tag, deployed code, and submission aligned.
