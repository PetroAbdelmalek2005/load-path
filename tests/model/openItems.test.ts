import { expect, test } from 'vitest';
import { reviewItems } from '../../src/model/openItems';
import { exampleHouse } from '../../src/model/sample';
import { sectionTables } from '../../src/model/codeValues';
import { distribute } from '../../src/model/distribute';
import { solveLoadPath } from '../../src/model/loadpath';
import { cv } from '../helpers';
test('M5-T/U/V/X assumed inputs, code dependencies and blocked results update', () => {
  const t = sectionTables(),
    p = exampleHouse(t);
  const run = () => {
    const d = distribute(p, t, cv.woodDensity.value);
    return reviewItems(p, d, solveLoadPath(p, t, cv, d));
  };
  const list = run();
  for (const e of p.elements) expect(list.some((i) => i.kind === 'Assumed' && i.element === e.id)).toBe(true);
  expect(
    list.some((i) => i.kind === 'UNVERIFIED' && i.message.includes('B1 · Bending') && i.message.includes(cv.phiBending.key)),
  ).toBe(true);
  expect(list.some((i) => i.kind === 'BLOCKED' && i.message.includes('A1'))).toBe(true);
  const wall = p.elements[0]!;
  wall.status = 'verified';
  expect(run().some((i) => i.kind === 'Assumed' && i.element === wall.id)).toBe(false);
});
