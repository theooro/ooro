# Platform integration plan

Integration branch: integration/complete-platform-20261224, based on 465cfbe. Verified 8804809 is an ancestor. The original dirty checkout and all other worktrees remain untouched.

The canonical application remains the existing Next.js/Fastify monorepo. All four ZIPs were unpacked outside Git and compared after normalizing CRLF. Reference A is already preserved by ancestry. Reference C has 1144 identical files; only actual admin changes are selected. Reference D is an older patch, so its dashboard, shell, welcome routing, root layout and global styles are not copied over newer code. Reference B supplies verification interaction behavior, never production fixture data.

1. Reconcile admin-only presentation and reference verification transaction/queue. Preserve every existing operational module and role check. Route-scope admin styles.
2. Integrate five onboarding forms, simplified signup, permitted drafts and public-only offline support. Preserve the current destination resolver, customer shells and fleet workspace. Route-scope account styles.
3. Correct verified authentication/onboarding defects: atomic account/session creation, account type guards, concurrent retry duplication, refresh-cookie handling and safe return destinations. No schema changes or shared-database migrations.
4. Complete verification search, status filters, history, detail/reason dialogs, authoritative updates, failure/retry and read-only behavior.
5. Exercise real handlers with synthetic accounts in a dedicated disposable database; retain transport-only tests but label them separately. Investigate every API skip rather than suppressing failures.
6. Run typecheck, lint, production builds, backend and browser regression tests, axe, responsive screenshots and five-run Lighthouse profiles matching the performance sprint. Review the complete diff, commit locally, prepare staging/rollback evidence. Do not push, merge or deploy.

Fleet application approval and verified FLEET membership remain separate. Historical ad activity is explicitly unavailable; no attribution endpoint, current-ownership inference, schema, payments, R2, Android, DNS or production data changes are included.
