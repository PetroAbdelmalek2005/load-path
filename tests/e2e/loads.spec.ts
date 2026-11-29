// Milestone 3 end-to-end tests (docs/ACCEPTANCE_TESTS.md).
import { expect, test, type Page } from '@playwright/test';

const model = (page: Page) => page.evaluate(() => (window as any).__spanwise.getState());

async function exampleOnLoads(page: Page) {
  await page.goto('/#model');
  await page.waitForFunction(() => (window as any).__spanwiseReady === true);
  await page.getByText('load an example house').click();
  await page.goto('/#loads');
  await expect(page.getByTestId('project-loads')).toBeVisible();
}

test('blank floor dead load blocks the generated load until entered', async ({ page }) => {
  await exampleOnLoads(page);
  const list = page.getByTestId('load-list');
  await expect(list).toContainText('Floor dead load for F1 is blank');
  await page.getByTestId('dead-floor').fill('0.5');
  await page.getByTestId('dead-floor').press('Enter');
  await expect(list).not.toContainText('Floor dead load for F1 is blank');
  await expect(list).toContainText('24 kN → W1, B1, W3');
});

test('M3-I: clicking a load in 3D highlights every member it reaches', async ({ page }) => {
  await exampleOnLoads(page);
  await page.getByTestId('ltool-point').click();
  const box = (await page.getByTestId('plan').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.35);
  await page.getByTestId('P').fill('10');
  await page.getByTestId('P').press('Enter');
  const st = await model(page);
  const load = st.project.loads[0];
  await page.getByTestId('ltool-select').click();
  await page.mouse.click(box.x + 5, box.y + 5); // clear selection
  await page.getByTestId('view-3d').click();
  await page.waitForTimeout(1500);
  const cb = (await page.locator('[data-testid="viewer3d"] canvas').boundingBox())!;
  const at = await page.evaluate((id) => (window as any).__spanwiseLoad3d(id), load.id);
  await page.mouse.click(cb.x + at.x, cb.y + at.y);
  await expect(page.getByTestId('load-editor')).toContainText(load.label);
  const reached: string[] = await page.evaluate(() => (window as any).__spanwiseReached);
  const labels = reached.map((id) => st.project.elements.find((e: any) => e.id === id).label).sort();
  expect(labels).toEqual(['B1', 'W3']);
});

test('line parallel to joists is blocked until a joist option is chosen', async ({ page }) => {
  await exampleOnLoads(page);
  await page.getByTestId('ltool-line').click();
  const box = (await page.getByTestId('plan').boundingBox())!;
  // Joists in F1 span north-south (90°); draw a line north-south, parallel to them.
  await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.3);
  await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.42);
  await page.getByTestId('w1').fill('2');
  await page.getByTestId('w1').press('Enter');
  const editor = page.getByTestId('load-editor');
  await expect(editor).toContainText('Choose: one joist, a doubled joist, or spread over n joists');
  await page.getByTestId('parallel').selectOption('one-joist');
  await expect(editor).toContainText('Check: force');
  await expect(editor).not.toContainText('Blocked');
});

test('template with blank weights creates nothing; the member panel lists loads with sources', async ({ page }) => {
  await exampleOnLoads(page);
  await page.getByTestId('template').selectOption('hot-tub');
  await page.getByTestId('template-surface').selectOption({ index: 1 });
  await page.getByTestId('apply-template').click();
  await expect(page.getByTestId('templates')).toContainText('no default values');
  expect((await model(page)).project.loads.length).toBe(0);
  await page.getByTestId('dead-floor').fill('0.5');
  await page.getByTestId('dead-floor').press('Enter');
  await page.goto('/#model');
  const st = await model(page);
  const b1 = st.project.elements.find((e: any) => e.kind === 'beam' && e.label === 'B1');
  const bb = (await page.locator(`[data-id="${b1.id}"] polygon`).boundingBox())!;
  await page.mouse.click(bb.x + bb.width * 0.2, bb.y + bb.height / 2);
  const ml = page.getByTestId('member-loads');
  await expect(ml).toContainText('F1 floor dead');
  await expect(ml).toContainText('tributary strip (lever rule)');
  await expect(ml).toContainText('self-weight (generated)');
});

test('a point load typed in lb shows its kN value before it is accepted', async ({ page }) => {
  await exampleOnLoads(page);
  await page.getByTestId('ltool-point').click();
  const box = (await page.getByTestId('plan').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.35);
  await page.getByTestId('P').fill('2250 lb');
  await expect(page.getByTestId('P-preview')).toContainText('2250 lb = 10.0085 kN');
  expect((await model(page)).project.loads[0].P).toBeNull();
  await page.getByTestId('P').press('Enter');
  expect((await model(page)).project.loads[0].P).toBeCloseTo(10.0085, 4);
});
