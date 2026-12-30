import { expect, test } from '@playwright/test';

test('Finance flags preserve original values and offer no automatic correction', async ({ page }) => {
  await page.route('**/api/admin/finance/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/summary')) return route.fulfill({ json: { data: { earnings: {}, total: 0, available: 0, payouts: [], payoutMethodsPending: 0, advertisers: { outstanding: 0, collected: 0, refunded: 0 } } } });
    return route.fulfill({ json: { data: { items: [{ id: 'flag-one', entityId: 'recorded-earning', createdAt: '2026-12-30T00:00:00Z', after: { reason: 'CANCELLED_RIDE_RECONCILIATION_REQUIRED' }, earning: { type: 'RIDE_EARNING', amountMinor: '700', status: 'AVAILABLE' } }], total: 1 } } });
  });
  await page.goto('/finance');
  await page.getByRole('button', { name: 'Reconciliation flags', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Earnings requiring Finance reconciliation' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '₹7.00' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'available', exact: true })).toBeVisible();
  await expect(page.getByText('This inventory never changes earnings', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: /Reverse|Release|Verify|Delete/ })).toHaveCount(0);
});
