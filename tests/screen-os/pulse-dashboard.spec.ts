import { expect, test } from '@playwright/test';

const totals = { trips: 2, summarised: 1, distanceMeters: null, coverage: null };
const trip = { id: 'first', startedAt: '2026-12-29T00:00:00Z', registrationNumber: 'SYNTHETIC', summary: { distanceMeters: null, coverage: 0.25, confidence: 'LOW', flags: ['GAPS'], final: false } };

test('Pulse reports unknown measurements, quality and pagination without driver coordinates', async ({ page }) => {
  const queries: string[] = [];
  await page.route('**/api/admin/pulse?**', route => {
    queries.push(route.request().url());
    const more = new URL(route.request().url()).searchParams.has('cursor');
    return route.fulfill({ json: { data: { asOf: '2026-12-29T12:00:00Z', totals, nextCursor: more ? null : 'first', trips: [more ? { ...trip, id: 'second', registrationNumber: null, summary: null } : trip] } } });
  });
  await page.goto('/pulse');
  await expect(page.getByRole('heading', { name: 'Pulse telemetry' })).toBeVisible();
  await expect(page.getByText('LOW · Provisional')).toBeVisible();
  await expect(page.getByText('GAPS', { exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '25.0%' })).toBeVisible();
  await page.getByRole('button', { name: 'Load more trips' }).click();
  await expect(page.getByRole('cell', { name: 'Pending summary' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load more trips' })).toHaveCount(0);
  expect(queries.at(-1)).toContain('cursor=first');
  await expect(page.locator('body')).not.toContainText('latitude');
});

test('Pulse keeps date filters for pagination and removes stale data on failure', async ({ page }) => {
  let fail = false;
  const queries: URL[] = [];
  await page.route('**/api/admin/pulse?**', route => {
    queries.push(new URL(route.request().url()));
    return route.fulfill(fail ? { status: 403, json: { error: { message: 'Access denied' } } } : { json: { data: { asOf: '2026-12-29T12:00:00Z', totals, nextCursor: 'first', trips: [trip] } } });
  });
  await page.goto('/pulse');
  await expect(page.getByText('SYNTHETIC', { exact: true })).toBeVisible();
  await page.getByLabel('From (India date)').fill('2026-12-28');
  await page.getByLabel('To (India date)').fill('2026-12-29');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByText('SYNTHETIC', { exact: true })).toBeVisible();
  fail = true;
  await page.getByRole('button', { name: 'Load more trips' }).click();
  await expect(page.getByRole('alert')).toContainText('Access denied');
  await expect(page.getByText('SYNTHETIC', { exact: true })).toHaveCount(0);
  expect(queries.at(-1)?.searchParams.get('from')).toBe('2026-12-28');
  expect(queries.at(-1)?.searchParams.get('to')).toBe('2026-12-29');
});

test('Pulse disabled and empty states do not invent measurements', async ({ page }) => {
  let disabled = true;
  await page.route('**/api/admin/pulse?**', route => route.fulfill(disabled ? { status: 404, json: {} } : { json: { data: { asOf: '2026-12-29T12:00:00Z', totals: { ...totals, trips: 0, summarised: 0 }, nextCursor: null, trips: [] } } }));
  await page.goto('/pulse');
  await expect(page.getByRole('alert')).toContainText('Pulse is disabled');
  disabled = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No trips match these filters.')).toBeVisible();
  await expect(page.getByText('Unknown', { exact: true })).toHaveCount(2);
});
