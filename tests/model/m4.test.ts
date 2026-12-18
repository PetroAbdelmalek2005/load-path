// Milestone 4 acceptance tests (load path). Loads are TEST DATA. Part 4 snow before Is (Is = 1.0).
import { reviewItems } from '../../src/model/openItems';
import { describe, expect, it } from 'vitest';
import { addBeam, addLevel, addPost, addSurface, addWall, newId, newProject } from '../../src/model/edits';
import { distribute } from '../../src/model/distribute';
import { solveLoadPath, type LoadPathResult } from '../../src/model/loadpath';
import { sectionTables } from '../../src/model/codeValues';
import { exampleHouse } from '../../src/model/sample';
import { cv } from '../helpers';
import type { AreaLoad, Project, Pt } from '../../src/model/types';

const T = sectionTables();
const DENSITY = 5.0;
const rect = (x: number, y: number, w: number, d: number): Pt[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + d },
  { x, y: y + d },
];
const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));
const solve = (p: Project): LoadPathResult => solveLoadPath(p, T, cv, distribute(p, T, DENSITY));
const area = (surfaceId: string, levelId: string, pattern: 'D' | 'L' | 'S', q: number, polygon: Pt[] | null = null, label = 'test'): AreaLoad => ({
  id: newId('load'), levelId, pattern, label, status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'area', surfaceId, polygon, q1: q, q2: null, varyDirection: null,
});
const ft = (r: LoadPathResult, label: string) => r.footings.find((f) => f.label === label)!;

/** Test M: floor 4.0 × 3.6 m, joists 2.0 m each way from two basement walls to a centre beam on two posts. */
function testM(overhang = 0) {
  const p = newProject();
  const g = p.levels[0]!;
  const b = addLevel(p, g.id, 'below', 'Basement');
  const A = addWall(p, b.id, { x: 0, y: 0 }, { x: 0, y: 3600 }, { bearing: true });
  const C = addWall(p, b.id, { x: 4000, y: 0 }, { x: 4000, y: 3600 }, { bearing: true });
  const B1 = addBeam(p, g.id, { x: 2000, y: 0 }, { x: 2000, y: 3600 }, T, { includeSelfWeight: false });
  const P1 = addPost(p, b.id, { x: 2000, y: 0 }, T, 1, { includeSelfWeight: false });
  const P2 = addPost(p, b.id, { x: 2000, y: 3600 }, T, 1, { includeSelfWeight: false });
  const floor = addSurface(p, g.id, 'floor', rect(0, 0, 4000 + overhang, 3600), { spanDirection: 0, occupancy: 'dwelling', framing: 'simple' });
  p.loadSettings.deadFloor = { value: 0.5, source: 'TEST DATA', verified: false };
  return { p, g, b, A, C, B1, P1, P2, floor };
}

/** M4-B: two-storey path roof → wall → floor beam → post → footing. */
function twoStorey() {
  const p = newProject();
  const g = p.levels[0]!; // Ground, slab on grade, elevation 0
  const u = addLevel(p, g.id, 'above', 'Upper'); // +2.770 m (2.470 + 0.300)
  const fw1 = addWall(p, g.id, { x: 0, y: 0 }, { x: 0, y: 4000 }, { bearing: true, foundation: true, thickness: 200 });
  const fw2 = addWall(p, g.id, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { bearing: true, foundation: true, thickness: 200 });
  const B = addBeam(p, u.id, { x: 3000, y: 0 }, { x: 3000, y: 4000 }, T, { label: 'B', section: { species: 'SPF No.1/No.2', size: '2x10', plies: 3 }, elevationMode: 'dropped', includeSelfWeight: false });
  const P1 = addPost(p, g.id, { x: 3000, y: 0 }, T, 1, { label: 'P1', section: { species: 'SPF No.1/No.2', size: '2x6', plies: 3 } });
  const P2 = addPost(p, g.id, { x: 3000, y: 4000 }, T, 1, { label: 'P2', section: { species: 'SPF No.1/No.2', size: '2x6', plies: 3 } });
  const We = addWall(p, u.id, { x: 0, y: 0 }, { x: 0, y: 4000 }, { bearing: true, label: 'WW' });
  const W = addWall(p, u.id, { x: 3000, y: 0 }, { x: 3000, y: 4000 }, { bearing: true, label: 'W' });
  const Wx = addWall(p, u.id, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { bearing: true, label: 'WE' });
  const F = addSurface(p, u.id, 'floor', rect(0, 0, 6000, 4000), { spanDirection: 0, occupancy: 'dwelling', label: 'F2' });
  const R = addSurface(p, u.id, 'roof', rect(0, 0, 6000, 4000), { spanDirection: 0, pitch: 0, label: 'R1' });
  p.loadSettings.deadFloor = { value: 0.5, source: 'TEST DATA', verified: false };
  p.loadSettings.deadRoof = { value: 1.0, source: 'TEST DATA', verified: false };
  p.loadSettings.deadWall = { value: 0.5, source: 'TEST DATA', verified: false };
  const snow = area(R.id, u.id, 'S', 2.0, null, 'R1 snow');
  p.loads.push(snow);
  return { p, g, u, fw1, fw2, B, P1, P2, We, W, Wx, F, R, snow };
}

describe('M4-A Test M floor to foundation', () => {
  it('each post D 1.8 / L 6.84; each wall D 1.8 / L 6.84; foundation 7.2 / 27.36', () => {
    const { p } = testM();
    const r = solve(p);
    expect(r.errors).toEqual([]);
    for (const l of ['FT1', 'FT2']) {
      near(ft(r, l).down.D, 1.8);
      near(ft(r, l).down.L, 6.84);
    }
    for (const l of ['SF1', 'SF2']) {
      near(ft(r, l).down.D, 1.8);
      near(ft(r, l).down.L, 6.84);
    }
    near(r.equilibrium.find((e) => e.pattern === 'D')!.foundation, 7.2);
    near(r.equilibrium.find((e) => e.pattern === 'L')!.foundation, 27.36);
    expect(r.equilibrium.every((e) => e.ok)).toBe(true);
  });
});

describe('M4-B two-storey path: roof → wall → floor beam → post → footing', () => {
  const m = twoStorey();
  const r = solve(m.p);
  it('no errors; post length 2.235 m', () => {
    expect(r.errors).toEqual([]);
  });
  it('design track (envelope): FT1, FT2 D 13.898, L 14.25, S 15.0 kN', () => {
    for (const l of ['FT1', 'FT2']) {
      near(ft(r, l).down.D, 13.72 + 0.114 * 0.14 * 2.235 * 5.0);
      near(ft(r, l).down.L, 14.25);
      near(ft(r, l).down.S, 15.0);
    }
  });
  it('design track: SF1, SF2 D 13.94, L 11.4, S 12.0 kN', () => {
    for (const l of ['SF1', 'SF2']) {
      near(ft(r, l).down.D, 13.94);
      near(ft(r, l).down.L, 11.4);
      near(ft(r, l).down.S, 12.0);
    }
  });
  it('M4-H all-loaded (simple): FT D 11.648, L 11.4, S 12.0; SF D 13.94, L 11.4, S 12.0; sums D 51.177, L 45.6, S 48.0', () => {
    near(ft(r, 'FT1').eq.D, 11.47 + 0.114 * 0.14 * 2.235 * 5.0);
    near(ft(r, 'FT1').eq.L, 11.4);
    near(ft(r, 'FT1').eq.S, 12.0);
    near(ft(r, 'SF2').eq.D, 13.94);
    const e = Object.fromEntries(r.equilibrium.map((x) => [x.pattern, x]));
    near(e.D!.applied, 24 + 12 + 14.82 + 2 * 0.114 * 0.14 * 2.235 * 5.0);
    near(e.L!.applied, 45.6);
    near(e.S!.applied, 48.0);
    expect(r.equilibrium.every((x) => x.ok)).toBe(true);
  });
  it('the roof snow chain at FT1 reads R1 snow → W → B → P1 → FT1', () => {
    const chains = ft(r, 'FT1').items.filter((i) => i.pattern === 'S').map((i) => i.chain.join(' | '));
    expect(chains.some((c) => /^R1 snow \| W → B \| B → P1.* \| P1 → FT1$/.test(c))).toBe(true);
  });
  it('M4-I: beam B bending governed by 1.25D + 1.5S + 1.0L (max utilisation, KD per combination)', () => {
    const b = r.nodes.get(m.B.id)!.design!;
    expect(b.checks.bending.governing!.combination).toBe('1.25D + 1.5S + 1.0L');
    near(b.checks.bending.demand!.value, (26.95 * 16) / 8);
  });
  it('M4-K: the roof snow passes through W, both exterior walls, B, P1, P2, both foundation walls and all four footings', () => {
    const path = r.pathOfLoad.get(m.snow.id)!;
    const labels = [...path].map((id) => m.p.elements.find((e) => e.id === id)?.label ?? r.footings.find((f) => f.id === id)?.label).sort();
    expect(labels).toEqual(['B', 'FT1', 'FT2', 'P1', 'P2', 'SF1', 'SF2', 'W', 'W1', 'W2', 'WE', 'WW'].sort());
  });
  it('open items: wind uplift and foundation self-weight', () => {
    expect(r.openItems).toContain('Wind uplift not checked.');
    expect(r.openItems).toContain('Foundation wall and footing self-weight not included in footing reactions.');
  });
});

describe('M4-C uplift down the path', () => {
  it('Test M + 1.0 m overhang, D 0.5 everywhere, L 4.8 on the overhang only: anchorage 1.901 kN at B1 → P1 and B1 → P2', () => {
    const { p, g, floor } = testM(1000);
    p.loads.push(area(floor.id, g.id, 'L', 4.8, rect(4000, 0, 1000, 3600), 'balcony'));
    // dwelling live off for this case: only the balcony live load
    floor.occupancy = null;
    const r = solve(p);
    const review = reviewItems(p, distribute(p, T, DENSITY), r);
    for (const label of ["B1", "P1", "P2"]) expect(review.some(i => i.message === label + " · stress reversal not checked")).toBe(true);
    expect(review.some(i => i.kind === "Assumed" && i.load === p.loads[0]!.id)).toBe(true);
    const a1 = r.anchorage.find((a) => a.at === 'B1 → P1')!;
    const a2 = r.anchorage.find((a) => a.at === 'B1 → P2')!;
    near(a1.force, 1.90125);
    near(a2.force, 1.90125);
    expect(a1.combination).toMatch(/^0\.9D/);
    expect(r.anchorage.some((a) => a.at === 'P1 → FT1')).toBe(true);
    expect(r.openItems.some((o) => /Anchorage required at B1 → P1: 1\.901 kN/.test(o))).toBe(true);
  });
});

describe('M4-D pattern on a continuous beam', () => {
  it('two 4 m spans, live 5 kN/m: end posts 8.75 kN, middle 25 kN, far-post uplift 1.25 kN as its own item', () => {
    const p = newProject();
    const g = p.levels[0]!;
    const b = addLevel(p, g.id, 'below', 'Basement');
    const B = addBeam(p, g.id, { x: 0, y: 0 }, { x: 8000, y: 0 }, T, { includeSelfWeight: false });
    for (const x of [0, 4000, 8000]) addPost(p, b.id, { x, y: 0 }, T, 1, { includeSelfWeight: false });
    p.loads.push({ id: newId('load'), levelId: g.id, pattern: 'L', label: 'live', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'line', memberId: B.id, surfaceId: null, a: null, b: null, x1: 0, x2: 8000, w1: 5, w2: 5, parallel: null, across: 'joist-points' });
    const r = solve(p);
    expect(r.errors).toEqual([]);
    near(ft(r, 'FT1').down.L, 8.75);
    near(ft(r, 'FT2').down.L, 25.0);
    near(ft(r, 'FT3').down.L, 8.75);
    near(ft(r, 'FT1').up.L, -1.25);
    near(ft(r, 'FT3').up.L, -1.25);
    expect(ft(r, 'FT1').items.some((i) => i.uplift && /uplift/.test(i.chain.join(' ')))).toBe(true);
    // equilibrium track: all spans loaded, 3wL/8 and 10wL/8
    near(ft(r, 'FT1').eq.L, 7.5);
    near(ft(r, 'FT2').eq.L, 25.0);
    // chain records the pattern
    expect(ft(r, 'FT1').items.some((i) => /max: live on span 1\)/.test(i.chain.join(' ')))).toBe(true);
  });
});

describe('M4-E to M4-G errors', () => {
  it('E: a beam with no support below', () => {
    const p = newProject();
    addLevel(p, p.levels[0]!.id, 'below');
    addBeam(p, p.levels[0]!.id, { x: 0, y: 0 }, { x: 3000, y: 0 }, T);
    expect(solve(p).errors.join(' ')).toMatch(/B1 has no support below \(nothing under its start and end\)/);
  });
  it('F: a cycle is reported with its loop', () => {
    const p = newProject();
    const g = p.levels[0]!;
    const b = addLevel(p, g.id, 'below');
    const B1 = addBeam(p, g.id, { x: 0, y: 0 }, { x: 4000, y: 0 }, T);
    const B2 = addBeam(p, g.id, { x: 0, y: 1000 }, { x: 4000, y: 1000 }, T);
    addPost(p, b.id, { x: 0, y: 0 }, T, 1, { supportsId: B1.id, baseId: B2.id });
    addPost(p, b.id, { x: 4000, y: 0 }, T, 1, { supportsId: B1.id });
    addPost(p, b.id, { x: 0, y: 1000 }, T, 1, { supportsId: B2.id, baseId: B1.id });
    addPost(p, b.id, { x: 4000, y: 1000 }, T, 1, { supportsId: B2.id });
    expect(solve(p).errors.join(' ')).toMatch(/Cycle in the load path: .*rests on/);
  });
  it('G: a reaction landing on a non-bearing wall', () => {
    const { p, b } = testM();
    addWall(p, b.id, { x: 2000, y: 1800 - 50 }, { x: 2600, y: 1800 - 50 }, { bearing: false });
    const p2 = newProject();
    const g2 = p2.levels[0]!;
    const b2 = addLevel(p2, g2.id, 'below');
    addWall(p2, b2.id, { x: 0, y: 0 }, { x: 0, y: 3000 }, { bearing: false });
    addWall(p2, b2.id, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { bearing: true });
    addBeam(p2, g2.id, { x: 0, y: 1500 }, { x: 4000, y: 1500 }, T);
    void p;
    expect(solve(p2).errors.join(' ')).toMatch(/lands on W1, which is non-bearing/);
  });
});

describe('M4-H whole-model equilibrium', () => {
  it('example house: every type balances within 0.01 % (simple framing, all loaded)', () => {
    const p = exampleHouse(T);
    p.loadSettings.deadFloor = { value: 0.5, source: 'TEST DATA', verified: false };
    p.loadSettings.deadWall = { value: 0.5, source: 'TEST DATA', verified: false };
    const r = solve(p);
    for (const e of r.equilibrium) expect(e.ok, `${e.pattern}: ${e.applied} vs ${e.foundation}`).toBe(true);
  });
});

describe('M4-M point load on a wall', () => {
  it('adds the stud-pack open item and runs bearing on both the beam and the plate', () => {
    const p = newProject();
    const g = p.levels[0]!;
    const b = addLevel(p, g.id, 'below');
    addWall(p, b.id, { x: 0, y: -1000 }, { x: 0, y: 1000 }, { bearing: true, plateSpecies: 'SPF No.1/No.2' });
    addWall(p, b.id, { x: 4000, y: -1000 }, { x: 4000, y: 1000 }, { bearing: true });
    const B = addBeam(p, g.id, { x: 0, y: 0 }, { x: 4000, y: 0 }, T);
    p.loads.push({ id: newId('load'), levelId: g.id, pattern: 'L', label: 'L', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'line', memberId: B.id, surfaceId: null, a: null, b: null, x1: 0, x2: 4000, w1: 5, w2: 5, parallel: null, across: 'joist-points' });
    const r = solve(p);
    expect(r.openItems.some((o) => /W1: stud pack \/ post in wall required at 1\.000 m/.test(o))).toBe(true);
    const n = r.nodes.get(B.id)!;
    expect(n.design!.checks.bearing.length).toBe(2);
    const plate = n.plateChecks.find((c) => /on W1/.test(c.at))!;
    expect(plate.ratio).toBeGreaterThan(0);
    expect(n.plateChecks.find((c) => /on W2/.test(c.at))!.message).toMatch(/plate species is blank/);
  });
});

describe('M4-N partial bearing', () => {
  it('a beam ending halfway across a 140 mm wall gets 70 mm bearing and a warning', () => {
    const p = newProject();
    const g = p.levels[0]!;
    const b = addLevel(p, g.id, 'below');
    addWall(p, b.id, { x: 0, y: -1000 }, { x: 0, y: 1000 }, { bearing: true });
    addWall(p, b.id, { x: 4000, y: -1000 }, { x: 4000, y: 1000 }, { bearing: true });
    const B = addBeam(p, g.id, { x: 0, y: 0 }, { x: 4000, y: 0 }, T);
    const r = solve(p);
    const n = r.nodes.get(B.id)!;
    near(n.supports[0]!.bearing, 70);
    expect(n.warnings.join(' ')).toMatch(/partial bearing on W1: 70 mm of 140 mm/);
  });
});
