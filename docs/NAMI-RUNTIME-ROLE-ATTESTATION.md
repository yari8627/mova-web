# Temporary runtime-role attestation (not deployed)

## Closure — 2026-12-02

Historical instructions below are retained for audit only. Diagnostic c0442b2 was published over Production 4e91be1 with gate false, no pilot configuration in that deployment and expired initial UNTIL. The user confirmed Ready/Production/main. Pilot identity was subsequently verified from the authenticated existing NAMI endpoint without exposing it. Configuration later added the pilot and UNTIL=2026-12-02T07:25:00.000Z, but ENABLED was never changed to true and no activation deployment or diagnostic SQL was executed. Vercel verification and an approval-system usage-limit interruption prevented completion. At resumption (17:43 UTC), the window was already expired; it was not extended automatically.

All three NAMI_RUNTIME_ATTESTATION_* variables have now been removed from the Production project and absence checked in Vercel. This cleanup commit removes the diagnostic route and dedicated tests. Only this historical document remains different from baseline 4e91be1; no application, dependency, Prisma, Push, authentication or Gmail changes remain. No database migration/data changes/notifications. Runtime role, BYPASSRLS and grant compatibility remain NOT ATTESTED. Do not treat the dashboard postgres role as evidence of runtime identity.

Final deployment and HTTP verification results are reported with the cleanup commit in the release report. The initial diagnostic deployment is permanently gated off by its immutable false flag and expired initial deadline; removing project variables alone does not change old deployment configuration. Any future diagnostic attempt needs a newly authorized short window and an executable authenticated request path, without exporting cookies or tokens.

## Absolute deadline hardening — supersedes expiry instructions below

This package has a hard-coded maximum `2026-12-02T23:00:00.000Z` (midnight between 2 and 3 December 2026, Europe/Rome). Chosen to allow the current review day without leaving a reusable diagnostic package. Effective expiry is the minimum of configured UNTIL and this constant; the configured 15-minute window is still required. Missing/malformed configuration fails closed. Environment changes and redeploying this same source cannot extend the maximum; a later date requires a reviewed code change and new authorization. Deploy after the maximum remains disabled and cannot attest anything.

Expiry is checked on each request, after cookie retrieval and before returning successful results. Requests at or after the boundary receive 404 without catalog access; a read started earlier may finish/rollback within the bounded transaction timeout, but its results are withheld if expiry passed. This relies on Vercel's server clock, not the client clock. It also applies to warm instances and old URLs of deployments **containing this hardened package**; it cannot retrofit an older unpatched source version. No diagnostic version has been deployed by this work: publish only the hardened candidate, never the earlier unhardened commits.

Initial authorized deploy: keep ENABLED=false, USER_ID unset, UNTIL=1970-01-01T00:00:00.000Z. For separately authorized activation, set the verified pilot privately, ENABLED=true and a fresh UTC UNTIL no later than the maximum, within the intended 15-minute window; deploy and verify Ready with enough time left. Do not invent identity or prolong the constant just because a deployment was late. Existing authentication/origin/Production-only checks remain unchanged. No arbitrary SQL input or Secret output added.

Next release removal: delete `app/api/internal/runtime-role/route.ts`, delete its dedicated test, and retain this document only as a historical record; remove the three diagnostic variable names under explicit approval and deploy that reviewed removal commit. Verify endpoint returns 404 on the canonical domain. Maximum expiry protects retained URLs of this hardened deployment even before removal. Rollback/session revocation instructions below remain available before expiry. No removal or deployment is executed now.

Validation: 13/13 targeted tests PASS, including exact boundary, later requests with extended environment deadline, earlier configured expiry, warm-instance checks and expiry during catalog reads. Typecheck PASS. Role remains NOT ATTESTED; no Production query, configuration, push or deploy performed.

## Isolated release package — 2026-12-02

Production Vercel overview freshly confirmed 4e91be15ca40dabc79a885a3c9497953dcc2b157 on mova-web-flax.vercel.app. Local branch `codex/nami-runtime-diagnostic-release` starts at that exact commit, cherry-picks only diagnostic 6cb9617, then makes the test loader standalone (no Push test-fixture dependency). Only this document, the route and its test differ from Production. No Push migration, scheduler, configuration, client or Prisma changes; no suspended Gmail/password/Brevo commits. Two pre-existing untracked documents remain excluded: deploy from the committed tree, not the dirty workspace directory.

Safe initial configuration to review (NOT applied): `NAMI_RUNTIME_ATTESTATION_ENABLED=false`, `NAMI_RUNTIME_ATTESTATION_USER_ID` unset, `NAMI_RUNTIME_ATTESTATION_UNTIL=1970-01-01T00:00:00.000Z`. An empty identity or expired deadline denies access. The exact pilot ID is not yet attested and must not be invented. Activation requires privately obtaining that ID from the pilot's existing authenticated account context and choosing a fresh UTC deadline for the authorized deployment window; never use a placeholder as an enabled identity.

Immediate shutdown is not an environment-variable edit alone: Vercel functions retain deployment configuration. After authorization, rollback the canonical domain to the verified pre-diagnostic deployment to remove the route there. Old deployment URLs can remain live until expiry; for an immediate block there too, the pilot can revoke other sessions in Security then log out (existing server session revocation), and must not sign in again during the remaining window. An already authorized in-flight read may complete within its bounded timeout. Alternatively remove/protect the diagnostic deployment through an expressly authorized Vercel action. Do not promise instantaneous cancellation of in-flight SQL. Follow with a release removing the endpoint and removal of the three configuration names; the hard expiry still denies all requests automatically. No logout, revocation, rollback or Vercel changes performed during preparation.

This diagnostic imports the exact shared `lib/prisma.ts` singleton used by NAMI endpoints. It never reads, prints or exports DATABASE_URL, changes credentials, connects through a dashboard identity, or selects application content. It authenticates by reading only userId/expiry from the existing hashed session lookup; those fields are never returned. Production role remains **NOT ATTESTED** until an authorized Production request succeeds.

## Access and lifecycle

POST `/api/internal/runtime-role` only. GET is unsupported. Default is 404. Requires all three **non-secret, server-only configuration variables** below plus VERCEL_ENV=production, the exact Production origin, same-origin browser metadata, an existing valid NAMI login matching the configured pilot, an empty body and no query parameters. No new dependency or credential. No public UI, arbitrary SQL input, error details, logging or persistence. Response is private/no-store. This is a network route with restrictive authorization, not a private-network endpoint. It can be called repeatedly by the pilot during its short window; it is not globally single-use. Every transaction has a 2-second queue wait, 5-second transaction budget and 3-second statement timeout.

- `NAMI_RUNTIME_ATTESTATION_ENABLED=true` only for the explicitly authorized diagnostic deployment (missing/false disables).
- `NAMI_RUNTIME_ATTESTATION_USER_ID`: exact existing authorized pilot user ID; never select the first registered user or permit all logged-in users. Configure privately in Vercel, not NEXT_PUBLIC or source code. Obtain it through an already authorized account-management path; do not query unrelated users.
- `NAMI_RUNTIME_ATTESTATION_UNTIL`: explicit UTC ISO timestamp. Requests allowed only in the final 15 minutes before that timestamp; expired/malformed or farther-future timestamps deny access. Plan the deployment and check around this window; no expiry extension without approval.

These variables are **not configured by this change**. Production Secret DATABASE_URL is left intact. No need to reveal or copy it. Existing Push/VAPID/AES configuration and tables are not required.

## Controlled execution after separate approval

1. Verify the currently active Production deployment/commit. Prepare a release based on that exact baseline containing **only this diagnostic commit's route/test/documentation**, not the whole unreleased Push branch. Review the diff before deployment; never overwrite newer Production changes. No schema migration.
2. With explicit authorization configure the three variables for Production only and deploy that reviewed diagnostic release on mova-web. Verify Ready and the canonical domain; verify this deployment uses the existing Production DATABASE_URL unchanged. Do not use Preview to attest Production.
3. During the authorized window, the pilot signs in normally at `https://mova-web-flax.vercel.app`. In that page's browser developer console execute:

   ```js
   fetch('/api/internal/runtime-role', { method: 'POST', credentials: 'same-origin', cache: 'no-store' })
     .then(async r => ({ status: r.status, result: await r.json() }))
   ```

   Browser provides Origin/Sec-Fetch-Site and existing HttpOnly cookie; never copy cookies or tokens. Inspect only the returned role names, flags and table privileges. No Gmail reads or notification sends. A 403/404 is a failed attestation, not evidence about the DB role.
4. Require identity[0].read_only=true. Compare current_user/session_user, BYPASSRLS/superuser flags, schema_create and ownership of User/AuthSession with the SQL proposal. The proposal requires the existing owner. New Push tables may be absent: NULL privilege fields mean not yet applicable, **not PASS**. After any separately authorized migration, repeat under a new authorized window to verify runtime owner and SELECT/INSERT/UPDATE/DELETE on Push tables. This route does not certify every ACL, other roles' privileges or schema compatibility; use the reviewed catalog preflight alongside it. Broad owner/BYPASSRLS access remains a trusted-server risk, not per-user database isolation.
5. After inspection remove the three variables and remove `app/api/internal/runtime-role/route.ts` in the subsequent reviewed release. Expiry automatically stops requests even before removal. Removing variables alone requires a deployment to affect existing functions. Do not leave an enabled diagnostic deployment available through aliases; expiry applies to those too. No diagnostic results stored server-side.

Every fixed query runs within Prisma's existing connection transaction. First statement is SET TRANSACTION READ ONLY; a private sentinel exception deliberately triggers Prisma ROLLBACK after successful catalog reads. No successful COMMIT path, DDL, DML, privilege changes or external side effects. Generic errors disclose neither Prisma errors nor connection metadata.

## Local checks

`node --test scripts/runtime-role.test.cjs`: 8 tests for disabled/Preview configuration, bounded expiry, CSRF, arbitrary SQL/body/query rejection, absent/expired/non-pilot sessions, fixed SQL ordering, rollback on success/error and sanitized/no-store results. These are mocks; they do not attest a live Production role. Typecheck and production build must pass before any diagnostic release authorization.


Local result: 8/8 tests PASS, TypeScript --noEmit PASS, Next production build PASS (49 static pages). Initial sandbox EPERM on .next resolved by authorized local build escalation. No Production request executed.

Isolated baseline validation: standalone tests 8/8 PASS; Prisma generated from 4e91be1 schema; Next build including type validation PASS (48 static pages). Production, secrets and database untouched.
