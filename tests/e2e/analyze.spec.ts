// Milestone 4 end-to-end smoke test: the Analyze workspace in a real browser.
import { expect, test } from '@playwright/test';

test('M4-L and the Analyze workspace: locked until confirmed, then members, footings and the load path', async ({ page }) => {
  await page.goto('/#model');
  await page.waitForFunction(() => (window as any).__spanwiseReady === true);
  await page.getByText('load an example house').click();
  await page.goto('/#analyze');
  await expect(page.getByTestId('analysis-locked')).toContainText('Analysis locked: confirm the model');
  await page.goto('/#model');
  await page.getByTestId('confirm').click();
  await page.getByTestId('confirm-yes').click();
  await page.goto('/#analyze');
  // Blank wall dead load blocks the analysis and says so.
  await expect(page.getByTestId('analysis-errors')).toContainText('Wall dead load is blank');
  // TEST DATA dead loads (load settings do not reset the model gate).
  await page.evaluate(() => {
    const st = (window as any).__spanwise.getState();
    st.apply('test dead loads', (d: any) => {
      d.loadSettings.deadFloor = { value: 0.5, source: 'TEST DATA', verified: false };
      d.loadSettings.deadWall = { value: 0.5, source: 'TEST DATA', verified: false };
    }, { geometry: false });
  });
  await expect(page.getByTestId('equilibrium')).toContainText('within 0.01 %');
  const table = page.getByTestId('member-table');
  await expect(table).toContainText('B1');
  await expect(table).toContainText('UNVERIFIED');
  await table.locator('tr', { hasText: 'B1' }).first().click();
  await expect(page.getByTestId('member-detail')).toContainText('Every combination');
  await page.getByTestId('path-load').selectOption({ label: 'F1 dead' });
  await expect(page.getByTestId('path-list')).toContainText('F1 dead → B1 → P1 → FT1');
});
