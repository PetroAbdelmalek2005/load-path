// Rules that use the code values Baher filled on 2026-11-29 (2024 OBC).
// Since M4 step 0 these read the TEST DATA fixture (tests/fixtures/code-values.test-data.json), a snapshot of that file.
import { describe, expect, it } from 'vitest';
import { buildCodeValues, listEntries } from '../../src/model/codeValues';
import { snowFromFactors, type InputValue } from '../../src/engine/snow';
import { addSurface, newProject } from '../../src/model/edits';
import { generatedLoads, surfaceSnow } from '../../src/model/generated';
import { runMember } from '../../src/engine/runMember';
import { cv, member, sup, udl } from '../helpers';
import type { Pt } from '../../src/model/types';

const rect = (w: number, d: number): Pt[] => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: d },
  { x: 0, y: d },
];
const val = (r: ReturnType<typeof surfaceSnow>) => {
  if (!r.ok) throw new Error(r.blocked);
  return r.value.value;
};
function projectIn(muni: string) {
  const p = newProject();
  p.loadSettings.municipality = muni;
  return p;
}

describe('TEST DATA fixture: snapshot of the verified entries', () => {
  it('every value Baher filled is verified by Baher on 2026-11-29 (in the snapshot)', () => {
    const e = listEntries();
    for (const k of ['combinations', 'snow.Is_ULS_normal', 'snow.Is_SLS_normal', 'snow.Cb_default', 'snow.Cw_default', 'snow.Ca_default', 'snow.Cs_rule', 'snow.Cs_rule_slippery', 'snow.largeRoofLimit', 'snow.part4SrCap', 'snow.Cb_part9', 'snow.part9Minimum', 'snow.climateByMunicipality', 'loads.occupancy.atticStorage', 'loads.occupancy.atticLimited', 'loads.occupancy.balcony', 'loads.occupancy.garage', 'loads.occupancy.stairsDwelling', 'loads.occupancy.deckPart9', 'loads.occupancy.deckPart4']) {
      const x = e.get(k)!;
      expect(x.verified, k).toBe(true);
      expect(x.verifiedBy, k).toBe('Baher');
      expect(x.verifiedDate, k).toBe('2026-11-29');
    }
    // Left as they were (not part of this update): dead loads (project inputs), wood density and O86 values.
    expect(e.get('loads.woodDensity')!.verified).toBe(false);
    expect(e.get('resistanceFactors.bending')!.verified).toBe(false);
  });
  it('live loads, Table 4.1.5.3', () => {
    const e = listEntries();
    expect(e.get('loads.occupancy.atticStorage')!.value).toBe(1.4);
    expect(e.get('loads.occupancy.atticLimited')!.value).toBe(0.5);
    expect(e.get('loads.occupancy.balcony')!.value).toBe(4.8);
    expect(e.get('loads.occupancy.garage')!.value).toBe(2.4);
    expect(e.get('loads.occupancy.stairsDwelling')!.value).toBe(1.9);
  });
});

describe('Combinations, Table 4.1.3.2.-A', () => {
  it('case 3 companion live load is 1.0L, not 0.5L', () => {
    const c3 = buildCodeValues().combinations.value.filter((c) => c.S === 1.5);
    expect(c3.map((c) => c.L)).toEqual([1.0, 1.0]);
    expect(c3.map((c) => c.D).sort()).toEqual([0.9, 1.25]);
  });
  it('case 3 with 1.0L governs a member with heavy snow and live: Mf = 1.25D + 1.5S + 1.0L', () => {
    // 4 m simple span: D 1.0, L 2.0, S 3.0 kN/m (TEST DATA), self-weight off.
    const r = runMember(member(4, [sup('A', 0), sup('B', 4)], [udl('D', 1, 0, 4), udl('L', 2, 0, 4), udl('S', 3, 0, 4)], { includeSelfWeight: false }), cv);
    expect(r.checks.bending.governing!.combination).toBe('1.25D + 1.5S + 1.0L');
    // wf = 1.25 + 2.0 + 4.5 = 7.75 kN/m; Mf = 7.75 × 16 / 8 = 15.5 kN·m
    expect(r.checks.bending.demand!.value).toBeCloseTo(15.5, 9);
  });
});

describe('Part 4 snow, 4.1.6.2', () => {
  const iv = (v: number, s: string): InputValue => ({ value: v, units: 'kPa', source: s, verified: true });
  const base = { Ss: iv(0.9, 'Ss'), Sr: iv(0.4, 'Sr'), Cb: iv(0.8, 'Cb'), Cw: iv(1, 'Cw'), Ca: iv(1, 'Ca'), csRule: { value: { flatUpToDeg: 30, zeroAtDeg: 70 }, source: 'Cs', verified: true } };
  it('Sr is capped at Ss(Cb·Cw·Cs·Ca): Ss 0.9, Sr 0.4, 60° non-slippery → Cs 0.25, Ss·C = 0.18, S = 0.36 (not 0.58)', () => {
    const r = snowFromFactors({ ...base, slopeDeg: 60, srCap: { value: true, source: 'snow.part4SrCap', verified: true } });
    expect(r.ok && r.value.value).toBeCloseTo(0.36, 12);
    const u = snowFromFactors({ ...base, slopeDeg: 60 });
    expect(u.ok && u.value.value).toBeCloseTo(0.58, 12);
  });
  it('the cap does not change a flat roof: Mississauga 1.1, 0.4 → S = 0.88 + 0.4 = 1.28', () => {
    const p = projectIn('Mississauga');
    const s = addSurface(p, p.levels[0]!.id, 'roof', rect(8000, 10000), { pitch: 20, snowCbRule: 'part4' });
    expect(val(surfaceSnow(p, s, 'part4', 20))).toBeCloseTo(1.28, 12);
  });
  it('slippery rule: 1.0 to 15°, (60 − a)/45 to 60°: Brampton 1.3, 0.4 at 30° slippery → Cs 2/3', () => {
    const p = projectIn('Brampton');
    const s = addSurface(p, p.levels[0]!.id, 'roof', rect(8000, 10000), { pitch: 30, snowCbRule: 'part4', slippery: true });
    const ssc = 1.3 * 0.8 * (30 / 45);
    expect(val(surfaceSnow(p, s, 'part4', 30))).toBeCloseTo(ssc + Math.min(0.4, ssc), 12);
  });
});

describe('Part 9 snow, 9.4.2.2', () => {
  it('narrow roof (≤ 4.3 m): Cb 0.45; Mississauga 0.45 × 1.1 + 0.4 = 0.895 → minimum 1.0 kPa governs', () => {
    const p = projectIn('Mississauga');
    const s = addSurface(p, p.levels[0]!.id, 'roof', rect(10000, 4300), { pitch: 20, ridgeDirection: 0, snowCbRule: 'part9' });
    const r = surfaceSnow(p, s, 'part9', 20);
    expect(val(r)).toBe(1.0);
    expect(r.ok && r.value.formula).toMatch(/minimum governs/);
  });
  it('wide roof: Cb 0.55; Richmond Hill 0.55 × 1.5 + 0.4 = 1.225 kPa; no Cs even at 45°', () => {
    const p = projectIn('Richmond Hill');
    const s = addSurface(p, p.levels[0]!.id, 'roof', rect(10000, 8000), { pitch: 45, ridgeDirection: 0, snowCbRule: 'part9' });
    expect(val(surfaceSnow(p, s, 'part9', 45))).toBeCloseTo(1.225, 12);
  });
  it('no Sr cap in Part 9: Toronto City Hall 0.9, 0.4, wide → 0.895 → minimum 1.0', () => {
    const p = projectIn('Toronto City Hall');
    const s = addSurface(p, p.levels[0]!.id, 'roof', rect(10000, 8000), { pitch: 60, ridgeDirection: 0, snowCbRule: 'part9' });
    expect(val(surfaceSnow(p, s, 'part9', 60))).toBeCloseTo(Math.max(1.0, 0.55 * 0.9 + 0.4), 12);
  });
});

describe('Deck live load', () => {
  it('Part 9 deck: max(1.9, snow); Richmond Hill wide deck snow 1.225 → 1.9 kPa', () => {
    const p = projectIn('Richmond Hill');
    const s = addSurface(p, p.levels[0]!.id, 'floor', rect(6000, 5000), { occupancy: 'deckPart9' });
    const L = generatedLoads(p).find((g) => g.load.id === `gen:${s.id}:L`)!;
    expect(L.blocked).toBeNull();
    expect(L.load.q1).toBe(1.9);
  });
  it('Part 4 deck: max(4.8, snow) = 4.8 kPa', () => {
    const p = projectIn('Brampton');
    const s = addSurface(p, p.levels[0]!.id, 'floor', rect(6000, 5000), { occupancy: 'deckPart4' });
    expect(generatedLoads(p).find((g) => g.load.id === `gen:${s.id}:L`)!.load.q1).toBe(4.8);
  });
  it('deck with no climate is blocked', () => {
    const p = newProject();
    const s = addSurface(p, p.levels[0]!.id, 'floor', rect(6000, 5000), { occupancy: 'deckPart9' });
    expect(generatedLoads(p).find((g) => g.load.id === `gen:${s.id}:L`)!.blocked).toMatch(/snow load/);
  });
});
