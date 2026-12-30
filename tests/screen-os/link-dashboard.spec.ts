import { expect, test } from '@playwright/test';

const data = { asOf: '2026-12-30T00:00:00Z', enabled: true, totals: { activeGrants: 0, pending: 2, accepted: 3, rejected: 1 }, grants: [], deliveries: [{ id: 'receipt-1', eventId: 'event-one', status: 'ACCEPTED', code: null, receivedAt: '2026-12-30T00:00:00Z' }], nextCursor: 'receipt-1' };

test('Link separates backend receipts from peer connectivity and paginates diagnostic metadata', async ({ page }) => {
  const queries: string[] = [];
  await page.route('**/api/admin/link?**', route => {
    queries.push(route.request().url());
    const more = new URL(route.request().url()).searchParams.has('cursor');
    return route.fulfill({ json: { data: more ? { ...data, nextCursor: null, deliveries: [{ ...data.deliveries[0], id: 'receipt-2', eventId: 'event-two', status: 'REJECTED', code: 'GRANT_EXPIRED' }] } : data } });
  });
  await page.goto('/link');
  await expect(page.getByRole('heading', { name: 'OORO Link' })).toBeVisible();
  await expect(page.getByText('Pending backend result', { exact: true })).toBeVisible();
  await expect(page.getByText('Peer radio and internet availability are unknown', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Load more event results' }).click();
  await expect(page.getByRole('cell', { name: 'event-one', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'GRANT_EXPIRED' })).toBeVisible();
  expect(queries.at(-1)).toContain('cursor=receipt-1');
  await expect(page.locator('body')).not.toContainText('latitude');
  await expect(page.locator('body')).not.toContainText('ciphertext');
});

test('Link removes stale diagnostics on access failure and keeps disabled features honest', async ({ page }) => {
  let state: 'ready' | 'denied' | 'disabled' = 'ready';
  await page.route('**/api/admin/link?**', route => route.fulfill(state === 'ready' ? { json: { data } } : state === 'denied' ? { status: 403, json: { error: { message: 'Access denied.' } } } : { status: 404, json: { error: { code: 'LINK_DISABLED' } } }));
  await page.goto('/link');
  await expect(page.getByRole('cell', { name: 'event-one' })).toBeVisible();
  state = 'denied';
  await page.getByRole('button', { name: 'Refresh diagnostics' }).click();
  await expect(page.getByRole('alert')).toContainText('Access denied.');
  await expect(page.getByRole('cell', { name: 'event-one' })).toHaveCount(0);
  state = 'disabled';
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('alert')).toContainText('Link is disabled.');
  await expect(page.getByText('Accepted by backend', { exact: true })).toHaveCount(0);
});
