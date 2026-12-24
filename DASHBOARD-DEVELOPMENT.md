# OORO client dashboard alignment

The implementation uses the 24 December dashboard ZIP as its reference and starts from production main at `70b7586`. The reference patch applied cleanly. The integration keeps workspace assets scoped to customer routes and checks the current agency and fleet eligibility rules on the server.

| Account | Entry | Overview and next actions | Existing data sources |
| --- | --- | --- | --- |
| Brand | `/dashboard` | Campaign counts, searchable plans, creative submissions, analytics, coverage and commercial records. Approved radius accounts can view their ad balance. | `/api/campaigns`, `/api/creatives`, eligible `/api/ad-balance` |
| Business | `/dashboard` | Local campaign copy, nearby coverage, campaign plan and creative review. Pending businesses go to verification. | `/api/campaigns`, `/api/creatives` |
| Agency | `/agency` | Client and campaign counts, client name, status and industry filters, client activity, onboarding and commercial links. Pending agencies see their review status. | `/api/account`, `/api/agency/clients`, `/api/agency/campaigns`. Client detail uses the same organization predicate as the client API. |
| Fleet and Network | `/fleet`, `/network/status`, `/dashboard` | Fleet totals and device health, vehicle and screen details, request review, confirmation and history. Network review and fleet membership are checked separately. | `/api/fleet/workspace`, `/api/fleet/requests` |
| Explorer | `/dashboard` | Bengaluru coverage, location discovery, how passenger screens work and contact options. | Existing public information and location pages |

`CustomerShell` owns navigation, account controls and the mobile drawer. `workspace-ui` contains the shared UI and in-memory resource loading. Page layouts supply the server authorization decisions. The campaign, agency, fleet, and partner components render the account-specific views. The request composer preserves one idempotency key for an unchanged manual retry. Admin uses its original shell.

The advertiser campaign API omits operational delivery dates. The overview displays available plan metadata and links to the campaign details. Agency billing and reporting link to the existing views, which have no populated summary endpoint. Business accounts use the existing Business campaign flow. The separate radius product currently authorizes verified Brand accounts under its own local business application policy. Fleet earnings and ad activity are unavailable in the authorized fleet API.

## Local verification

- `pnpm test:workspaces` runs component-level Playwright and axe checks with a loopback fixture API. `pnpm preview:workspace` opens the same fixture harness for manual review.
- To include the production acceptance test, start the production build on loopback with a migrated, disposable PostgreSQL database named `ooro_dashboard`. Set `OORO_WORKSPACE_TEST_DATABASE`, `OORO_WORKSPACE_TEST_URL`, and `OORO_TEST_NEXT=true`. Optionally set `OORO_WORKSPACE_SCREENSHOTS` to a local output directory and `OORO_WORKSPACE_BASELINE_URL` to the baseline build on loopback. The suite seeds isolated accounts and cleans up its data.
- For the changed file list, run `git diff --name-status 70b7586...HEAD`.
