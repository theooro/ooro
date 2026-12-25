# Engineering rules

Read [the repository map](docs/REPOSITORY_MAP.md) before changing code.

## Structure
- Web code lives at the root (`app/`, `components/`, `lib/`, `src/`); services and Android apps in `apps/`; shared types in `packages/`.
- Keep assets and logic with the application that owns them. Extend existing implementations; do not add parallel ones.

## Code
- TypeScript strict in web and services; Kotlin in Android apps. Follow the naming and style of the surrounding file.
- Validate input at the boundary and return the existing error envelope.
- Business rules belong in `apps/api/src/domain`, reused by the web rather than copied.
- Keep API contracts backward compatible: players and apps in the field update late.

## Testing
- Add or update a test with each behaviour change, next to the module it covers.
- Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and the affected browser or Gradle tests.
- Never weaken an assertion to get a pass, and never report a skipped test as passed.

## Security
- Never commit secrets, keys, keystores or real personal data.
- Enforce roles and tenant scope on the server.

## Database
- Forward-only migrations in `apps/api/prisma/migrations`; never edit or delete an applied one.
- Only `apps/api` runs migrations. No `migrate reset` or `db push` on shared databases.
- Tests use disposable loopback databases.

## Production safety
- No deployment, production migration, fleet command or device install without explicit authorization.
- Follow the release and rollback steps in [Architecture](docs/ARCHITECTURE.md).

## Documentation
- `docs/` holds three files. Update them when architecture, layout or scope changes; do not add task reports.

## Temporary files
- Screenshots, traces, logs and reports stay in ignored folders or CI artifacts, never in Git.
