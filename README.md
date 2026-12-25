# OORO

OORO runs advertising on passenger screens in vehicles. This monorepo holds the public website, client and admin dashboards, the API, and the Android apps.

- [Architecture](docs/ARCHITECTURE.md): how it works, deployment, migrations, rollback
- [Repository map](docs/REPOSITORY_MAP.md): where everything lives
- [Scope](docs/SCOPE.md): what is built, partial, planned or blocked

**Stack:** Next.js, React, Tailwind · Fastify, Prisma, PostgreSQL · Cloudflare R2 · Kotlin and Jetpack Compose · Playwright, Node test runner.

## Prerequisites

Node 22, pnpm 9.12.0 (`corepack enable`), Docker (for local PostgreSQL). For Android: JDK 17 and Android SDK 35.

## Setup

```bash
pnpm install --frozen-lockfile
docker compose -f apps/api/docker-compose.yml up -d postgres
cp apps/api/.env.example apps/api/.env
cp .env.example .env.local
```

In `.env.local` set `DATABASE_URL` to the same database as `apps/api/.env`, and `OORO_BACKEND_API_URL=http://localhost:8080`. Then:

```bash
pnpm --filter @ooro/api prisma:generate
pnpm --filter @ooro/api exec prisma migrate deploy
pnpm --filter @ooro/api prisma:seed    # local admin from DEV_ADMIN_EMAIL / DEV_ADMIN_PASSWORD
```

## Run

```bash
pnpm --filter @ooro/api dev            # API on :8080
pnpm dev                               # website on :3000
pnpm --filter @ooro/deviceos-api dev   # DeviceOS API on :8081 (needs DATABASE_URL and JWT_SECRET)
pnpm preview:workspace                 # dashboards against fixtures
```

## Android

```bash
(cd apps/screen-android && ./gradlew test lint)
(cd apps/screen-android && ./gradlew assembleDebug -PuseMockBackend=false -PdeviceApiBaseUrl=http://127.0.0.1:8080)
(cd apps/driver-android && ./gradlew testDebugUnitTest lintDebug assembleDebug)
apps/screen-android/gradlew -p apps/deviceos-android testDebugUnitTest assembleDebug
```

For a USB device run `adb reverse tcp:8080 tcp:8080`. Driver debug builds use a mock API and the official application ID, so never install one over the real app. Release signing and connected tests have safety rules in [Architecture](docs/ARCHITECTURE.md#android-release-signing).

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm test                                  # API tests; integration suites skip unless enabled
pnpm --filter @ooro/deviceos-api test
pnpm build                                 # API and website production build
pnpm exec playwright install chromium
pnpm exec playwright test tests/e2e/homepage.spec.ts
pnpm test:workspaces
pnpm exec playwright test --config playwright.layout-studio.config.ts
```

A production build needs `OORO_BACKEND_API_URL` or `NEXT_PUBLIC_API_URL`.

**Database tests** run only against disposable loopback databases with specific names:

| Database | Flags |
| --- | --- |
| `127.0.0.1:55432/ooro_test` | `OORO_ADMIN_AUTH_INTEGRATION_TESTS`, `OORO_DRIVER_AUTH_INTEGRATION_TESTS`, `OORO_PARTNER_RUNTIME_TESTS`, `OORO_ASSET_STORAGE_TESTS` |
| `127.0.0.1:55432/ooro_audit` | `OORO_INTEGRATION_TESTS` (operations, layout suites) |
| `127.0.0.1:55439/ooro_recovery_test` | `OORO_INTEGRATION_TESTS` (display recovery) |
| `127.0.0.1:55449/ooro_arch_test` | `OORO_GUEST_ORDER_TESTS` |

Set a flag to `true`. Other suites have their own `OORO_*_TESTS` flag at the top of the test file. The platform suite (`playwright.platform.config.ts`) needs a running build, `OORO_PLATFORM_TEST_URL` and `OORO_PLATFORM_TEST_DATABASE` (a loopback `ooro_test_platform*` database). Never point any test at a shared database.

## Branches and pull requests

Branch from `main` as `feat/…`, `fix/…` or `chore/…`. Open a pull request, fill in the template and wait for CI. Do not push to `main` or force-push shared branches.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `@prisma/client` types or runtime missing | `pnpm --filter @ooro/api prisma:generate` |
| Build stops asking for an API URL | Set `OORO_BACKEND_API_URL` |
| Resume or document upload returns 500 locally | Set `DOCUMENT_STORAGE_DIR` to a writable folder |
| Device cannot reach the API | `adb reverse`, or a host the device can resolve |
| Playwright cannot find a browser | `pnpm exec playwright install chromium` |
