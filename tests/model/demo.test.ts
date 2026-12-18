import { expect, test } from 'vitest';
import { gableDemo } from '../../src/model/sample';
import { sectionTables, buildCodeValues } from '../../src/model/codeValues';
import { distribute } from '../../src/model/distribute';
import { solveLoadPath } from '../../src/model/loadpath';
import { reviewItems } from '../../src/model/openItems';

test('gable demo has complete gravity inputs, stable supports and balanced reactions', () => {
  const t = sectionTables(),
    p = gableDemo(t),
    cv = buildCodeValues();
  const d = distribute(p, t, cv.woodDensity.value);
  const r = solveLoadPath(p, t, cv, d);
  const items = reviewItems(p, d, r);
  expect(p.elements.filter((e) => e.kind === 'rafter')).toHaveLength(28);
  expect(p.elements.every((e) => e.status === 'assumed')).toBe(true);
  expect(d.loads.every((l) => !l.blocked && (!l.check || l.check.ok))).toBe(true);
  expect(items.filter((i) => i.kind === 'BLOCKED' && i.message.includes('(A1)'))).toHaveLength(2);
  expect(r.footings).toHaveLength(6);
  expect(r.errors).toEqual([]);
  expect(r.blocked).toEqual([]);
  expect(d.generated.map((g) => g.load.pattern).sort()).toEqual(['D', 'D', 'L', 'S']);
  expect(r.equilibrium).toHaveLength(3);
  for (const e of r.equilibrium) {
    expect(e.ok).toBe(true);
    expect(e.applied).toBeGreaterThan(0);
  }
  expect(items.filter((i) => i.kind === 'FAIL')).toEqual([]);
  expect(items.filter((i) => i.kind === 'BLOCKED' && !i.message.includes('(A1)'))).toEqual([]);
});
