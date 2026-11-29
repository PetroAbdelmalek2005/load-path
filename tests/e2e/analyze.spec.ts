// Milestone 4 end-to-end: analysis gate, results and the load path highlight.
import { expect, test, type Page } from '@playwright/test';

async function example(page: Page) {
  await page.goto('/#model');
  await page.waitForFunction(() => (window as any).__spanwiseReady === true);
  await page.getByText('load an example house').click();
}

test('M4-L: an unconfirmed model shows "Analysis locked: confirm the model" and no results', async ({ page }) => {
  await example(page);
  await page.goto('/#analyze');
  await expect(page.getByTestId('analysis-locked')).toContainText('Analysis locked: confirm the model');
  await expect(page.getByTestId('member-table')).toHaveCount(0);
});

test('confirmed model: member table, footings, equilibrium, open items; moving a wall locks it again', async ({ page }) => {
  await example(page);
  await page.goto('/#loads');
  await page.getByTestId('dead-floor').fill('0.5');
  await page.getByTestId('dead-floor').press('Enter');
  await page.goto('/#model');
  await page.getByTestId('confirm').click();
  await page.getByTestId('confirm-yes').click();
  await page.goto('/#analyze');
  await expect(page.getByTestId('member-table')).toContainText('B1');
  await expect(page.getByTestId('footing-table')).toContainText('FT1');
  await expect(page.getByTestId('equilibrium')).toContainText('within 0.01 %');
  await expect(page.getByTestId('analysis-open-items')).toContainText('Wind uplift not checked.');
  await expect(page.getByTestId('analysis-open-items')).toContainText('Foundation wall and footing self-weight not included in footing reactions.');
  await expect(page.getByTestId('incomplete')).toContainText('blocked');
  // Click B1 in the table: detail with checks and its path down
  await page.getByTestId('member-table').getByRole('button', { name: 'B1' }).click();
  await expect(page.getByTestId('node-detail')).toContainText('Governs:');
  await page.getByTestId('highlight-down').click();
  const hi: string[] = await page.evaluate(() => (window as any).__spanwiseHighlight);
  expect(hi.length).toBeGreaterThanOrEqual(5); // B1, posts, walls, footings
  // Load path highlight from the picker
  await page.getByTestId('clear-path').click();
  await page.getByTestId('path-load').selectOption({ index: 1 });
  const hi2: string[] = await page.evaluate(() => (window as any).__spanwiseHighlight);
  expect(hi2.some((id) => id.startsWith('FT:') || id.startsWith('SF:'))).toBe(true);
  // A geometry change locks the analysis again
  await page.goto('/#model');
  await page.getByTestId('tool-select').click();
  const wall = page.locator('[data-kind="wall"] polygon').first();
  const wb = (await wall.boundingBox())!;
  await page.mouse.move(wb.x + wb.width / 2, wb.y + wb.height / 2);
  await page.mouse.down();
  await page.mouse.move(wb.x + wb.width / 2 + 30, wb.y + wb.height / 2 + 5, { steps: 4 });
  await page.mouse.up();
  await page.goto('/#analyze');
  await expect(page.getByTestId('analysis-locked')).toBeVisible();
});
