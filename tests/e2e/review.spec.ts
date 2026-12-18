import { expect, test } from '@playwright/test';
test('M5-W/Y/Z navigate, acknowledge without clearing a block, invalidate on edit', async ({ page }) => {
  await page.goto('/#model');
  await page.waitForFunction(() => (window as any).__spanwiseReady);
  await page.getByText('load an example house').click();
  await page.getByTestId('confirm').click();
  await page.getByTestId('confirm-yes').click();
  await page.goto('/#review');
  const row = page.getByTestId('review').getByRole('row').filter({ hasText: 'B1 · Minimum beam bearing' });
  await row.getByRole('checkbox').check();
  await expect(row).toContainText('BLOCKED');
  await row.getByRole('link').click();
  await expect(page.getByRole('combobox', { name: 'Member' }).locator('option:checked')).toHaveText('B1 · beam', {
    timeout: 20000,
  });
  await page.goto('/#review');
  await expect(row.getByRole('checkbox')).toBeChecked();
  await page.goto('/#loads');
  await page.getByTestId('dead-floor').fill('0.5');
  await page.getByTestId('dead-floor').press('Enter');
  await page.goto('/#review');
  await expect(row.getByRole('checkbox')).not.toBeChecked();
  await expect(page.getByTestId('review')).not.toContainText('Floor dead load for F1 is blank');
});

test('live review guide opens exact input and calculation, then restores the filter', async ({ page }) => {
  await page.goto('/#model');
  await page.waitForFunction(() => (window as any).__spanwiseReady);
  await page.getByText('load an example house').click();
  await page.getByTestId('confirm').click();
  await page.getByTestId('confirm-yes').click();
  await page.goto('/#review');
  const guide = page.getByRole('table', { name: 'Review guide' });
  await expect(guide.locator('tbody tr')).toHaveCount(6);
  const issues = page.getByTestId('review');
  const back = page.getByRole('link', { name: /Back to Review/ });
  await issues.getByText(/Floor dead load for F1 is blank/).click();
  await expect(page.getByTestId('dead-floor')).toBeFocused();
  await page.getByTestId('dead-floor').fill('0.5');
  await page.getByTestId('dead-floor').press('Enter');
  await back.click();
  await expect(issues).not.toContainText('Floor dead load for F1 is blank');
  await issues
    .getByText(/plate species is blank/)
    .first()
    .click();
  await expect(page.getByTestId('plate-species')).toBeFocused();
  await back.click();
  await guide.getByText('Verify engineering values and sources.').click();
  await page.getByLabel(/Shared sources/).selectOption('sawnLumber.specifiedStrengths');
  await expect(page.getByText('Reference to verify')).toBeVisible();
  await issues
    .getByText(/B1 · Bending/)
    .first()
    .click();
  await expect(page.getByTestId('check-bending')).toHaveAttribute('open', '');
  await back.click();
  await expect(page.getByLabel(/Shared sources/)).toHaveValue('sawnLumber.specifiedStrengths');
});
