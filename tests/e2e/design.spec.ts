import { expect, test, type Page } from '@playwright/test';

async function example(page: Page) {
  await page.goto('/#model');
  await page.waitForFunction(() => (window as any).__spanwiseReady === true);
  await page.getByText('load an example house').click();
}

test('M5-H–M design gate, filters, comparison and isolated preview', async ({ page }) => {
  await example(page);
  await page.goto('/#design');
  await expect(page.getByText(/Design locked/)).toBeVisible();
  await page.goto('/#model');
  await page.getByTestId('confirm').click();
  await page.getByTestId('confirm-yes').click();
  await page.goto('/#design');
  await page.getByLabel('Show failed sections').check();
  const rows = page.getByTestId('options').locator('tbody tr');
  await expect(rows).toHaveCount(80);
  await page.getByLabel('species').selectOption('SPF');
  await page.getByLabel('grade').selectOption('Select Structural');
  await page.getByLabel('plies').selectOption('1');
  await page.getByLabel('Max width').fill('38');
  await page.getByLabel('Max depth').fill('235');
  await expect(rows).toHaveCount(4);
  for (let i = 0; i < 3; i++) await rows.nth(i).getByRole('checkbox').check();
  await expect(rows.last().getByRole('checkbox')).toBeDisabled();
  const snapshot = () => page.evaluate(() => JSON.stringify((window as any).__spanwise.getState().project));
  const before = await snapshot();
  await rows.first().getByText('Preview').click();
  await expect(page.getByTestId('trial')).toContainText('A1');
  expect(await snapshot()).toBe(before);
  await expect(page.getByTestId('trial')).toContainText('Supporting members');
  await expect(page.getByTestId('trial')).toContainText('New failures');
  await expect(page.getByText(/No qualifying section/)).toBeVisible();
});

test('M5-N/P apply only as geometry, reconfirm and undo', async ({ page }) => {
  await example(page);
  await page.getByTestId('confirm').click();
  await page.getByTestId('confirm-yes').click();
  await page.goto('/#design');
  await page.getByTestId('options').locator('tbody tr').last().getByText('Preview').click();
  await page.getByText('Apply as assumed geometry only').click();
  await expect(page.getByText(/Design locked/)).toBeVisible();
  await page.goto('/#model');
  await page.getByTestId('confirm').click();
  await page.getByTestId('confirm-yes').click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByTestId('gate')).toContainText('UNCONFIRMED');
});
