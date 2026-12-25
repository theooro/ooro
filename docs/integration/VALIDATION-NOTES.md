# Platform integration validation notes

This branch builds on `465cfbe`, which includes the approved client dashboards at `8804809`. No changes are pushed, merged or deployed. The original checkout and supplied archives remain untouched.

## Evidence and test isolation

Local evidence: `/home/varneeth/Documents/ooro-platform-evidence-20261224/`.
Reference comparisons: `/home/varneeth/Documents/ooro-integration-references-20261224/`.
Private disposable runtime: `/home/varneeth/Documents/ooro-platform-runtime/` (not an artifact for publishing).

All database-backed validation uses generated local credentials and synthetic `example.test` accounts. The web/API pair listens only on loopback. PostgreSQL on port 55432 hosts the disposable dashboard, API-test and audit databases; a separate port 55439 instance satisfies the existing recovery-test guard. No shared database is used. Existing schema SQL and the existing display-assignment trigger are installed only in these disposable databases; no new migration is introduced.

The first API pass identified a missing existing trigger in the generated test schema and an unwritable default private-document directory. Installing the existing trigger in the disposable API database and setting a local private-document directory resolved both failures. Repeated API runs require a fresh disposable API database: the existing invitation test intentionally uses one fixed phone number. Do not remove its duplicate-account assertions.

Staff browser fixtures reset only the loopback login counter in their explicitly guarded disposable database before creating each synthetic staff identity. Production limits are unchanged; dedicated real API authentication tests exercise rate limits. Browser transport fixtures are used only for deterministic UI filtering, network failures and retry states, and never shipped as application records.

## Confirmed integration fixes

- Atomic client account/session creation, client session rotation, confirmed logout and same-origin protection for browser mutations.
- Atomic refresh-token rotation, in-flight refresh coalescing, separate HR refresh route, safe staff return paths, recoverable authentication-service errors.
- Five account onboarding paths with server-side account-type checks, serialized application submissions, existing organization reuse, seven-day allowlisted drafts and manual retry. Passwords are never persisted in drafts.
- Network application approval remains separate from verified fleet organization and active owner/manager membership. Fleet follow-up feedback is visible; unchanged network retries no longer suppress a fleet information request.
- Admin verification uses real APIs, compare-and-swap review transitions, mandatory rejection/information reasons, actual reviewer IDs and audit history. Read-only Operations users cannot approve.
- Fleet requests support the existing contracts plus repair, vehicle issue and general request types. An unchanged retry returns the same receipt; a changed payload with the same key is rejected.
- Reference signup legal text failed contrast; it was darkened. The command-center side column inherited a dark global `aside` surface; a scoped override removes that unintended background.

## Boundaries and remaining acceptance

- No schema, payment, R2 configuration, Android, production account or homepage media changes.
- No historical fleet advertisement endpoint. The approved “Ad activity is not available yet.” state remains.
- Existing client self-service password reset is not implemented by any supplied backend contract. Operator-assisted account recovery remains the supported public path; a new reset-token model/service needs a separately reviewed implementation.
- Process-local refresh coalescing does not claim cross-instance token-family coordination. Existing backend rotation remains authoritative.
- Automated axe checks are evidence for tested states, not a claim of complete WCAG compliance.
- Lighthouse results are controlled laboratory measurements, not production p75 Core Web Vitals. The prior mobile LCP target remains unmet until newly measured otherwise.

Final build, browser, responsive and performance results are recorded in the final acceptance report after completion.
