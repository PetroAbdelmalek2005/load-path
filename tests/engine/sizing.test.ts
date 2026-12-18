import { expect, test } from 'vitest';
import { assess, screen } from '../../src/engine/sizing';
import { runMember } from '../../src/engine/runMember';
import { cv, member, sup, udl } from '../helpers';

const input = member(2, [sup('A', 0), sup('B', 2)], [udl('L', 0.5, 0, 2)]);
const basis = { verified: true, minimum: 50, minimumVerified: true, blocked: [] };
test('M5-A/B/F/G independent checks, ordering and weight', () => {
  const rows = screen(input, cv, basis);
  expect(new Set(rows.map((r) => JSON.stringify(r.section))).size).toBe(80);
  rows.forEach(({ section, props, checks }, i) => {
    const last = rows[i - 1]?.props;
    if (last) expect(props.d > last.d || (props.d === last.d && props.selfWeight >= last.selfWeight)).toBe(true);
    const r = runMember({ ...input, section }, cv);
    expect(checks).toEqual(Object.values(r.checks).flat());
    expect(r.reactions[0]!.D).toBeCloseTo(props.selfWeight, 7);
  });
  expect(
    assess({ ...input, includeSelfWeight: false }, cv, basis).checks[0]!.demand!.inputs.find((i) => i.symbol === 'MD')!.value,
  ).toBeCloseTo(0);
});
test('M5-C/D/E distinguish failure, incomplete inputs and verification', () => {
  const verified = structuredClone(cv);
  Object.values(verified).forEach((v) => (v.verified = true));
  expect(assess(input, verified, basis).status).toBe('PASS');
  expect(assess(input, cv, basis).status).toBe('PROVISIONAL');
  expect(assess(input, verified, { ...basis, verified: false }).status).toBe('PROVISIONAL');
  expect(assess(input, verified, { ...basis, minimum: null }).status).toBe('BLOCKED');
  expect(assess(input, verified, { ...basis, minimum: 100 }).status).toBe('FAIL');
  expect(assess({ ...input, loads: [udl('L', 500, 0, 2)] }, verified, basis).status).toBe('FAIL');
});
