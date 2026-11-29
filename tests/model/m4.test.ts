// Milestone 4 acceptance tests (load path). All loads are TEST DATA. Code values come from the TEST DATA fixture.
// Hand values: Baher's approved M4 plan (2026-11-29), with the M4-C correction (−1.200 kN/m).
import { describe, expect, it } from 'vitest';
import { addBeam, addLevel, addPost, addSurface, addWall, newId, newProject } from '../../src/model/edits';
import { analyze, type Analysis, type PathItem } from '../../src/model/loadPath';
import { distribute } from '../../src/model/distribute';
import { sectionTables, buildCodeValues } from '../../src/model/codeValues';
import { exampleHouse } from '../../src/model/sample';
import { parseFile } from '../../src/model/persist';
import { snowPart9 } from '../../src/engine/snow';
import { generatedLoads, roofWidth } from '../../src/model/generated';
import { runMember } from '../../src/engine/runMember';
import { member, sup, udl } from '../helpers';
import type { AreaLoad, LineLoadM, Project, Pt } from '../../src/model/types';

const T = sectionTables();
const cv = buildCodeValues();
const rect = (x: number, y: number, w: number, d: number): Pt[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + d },
  { x, y: y + d },
];
const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b), `got ${a}, expected ${b}`).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));
const force = (it: PathItem) => (it.shape === 'point' ? it.P : it.shape === 'line' ? (((it.w1 + it.w2) / 2) * (it.x2 - it.x1)) / 1000 : 0);
const td = (v: number) => ({ value: v, source: 'TEST DATA', verified: false });
const SW_OFF = { selfWeight: { beams: false, posts: false, walls: false } };

const footing = (a: Analysis, underId: string) => a.footings.find((f) => f.footing.underId === underId)!;
const memberOf = (a: Analysis, id: string) => a.members.find((m) => m.id === id)!;
const postLoad = (a: Analysis, id: string, pat: 'D' | 'L' | 'S', up = false) =>
  memberOf(a, id).items.filter((i) => i.pattern === pat && (force(i) < 0) === up).reduce((s, i) => s + force(i), 0);

/** Test M: 4.0 × 3.6 m floor on Ground, joists along x from walls A and C (basement) to a centre beam on two posts. */
function testM(opts: { overhang?: number } = {}) {
  const p = newProject('Test M');
  const g = p.levels[0]!;
  const b = addLevel(p, g.id, 'below', 'Basement');
  const wallA = addWall(p, b.id, { x: 0, y: 0 }, { x: 0, y: 3600 }, { bearing: true });
  const wallC = addWall(p, b.id, { x: 4000, y: 0 }, { x: 4000, y: 3600 }, { bearing: true });
  const side1 = addWall(p, b.id, { x: 0, y: 0 }, { x: 4000, y: 0 }, { bearing: true });
  const side2 = addWall(p, b.id, { x: 0, y: 3600 }, { x: 4000, y: 3600 }, { bearing: true });
  const beam = addBeam(p, g.id, { x: 2000, y: 0 }, { x: 2000, y: 3600 }, T);
  const P1 = addPost(p, b.id, { x: 2000, y: 0 }, T, 1);
  const P2 = addPost(p, b.id, { x: 2000, y: 3600 }, T, 1);
  const floor = addSurface(p, g.id, 'floor', rect(0, 0, 4000 + (opts.overhang ?? 0), 3600), { spanDirection: 0, occupancy: 'dwelling', joistContinuity: 'simple' });
  p.loadSettings.deadFloor = td(0.5);
  return { p, floor, wallA, wallC, side1, side2, beam, P1, P2 };
}

/** M4-B: two storeys. Ground slab at 0, foundation walls at x = 0 and 6 m, posts P1, P2 under B; Upper walls at 0, 3 and 6 m. */
function m4b() {
  const p = newProject('M4-B');
  const ground = p.levels[0]!;
  const upper = addLevel(p, ground.id, 'above', 'Upper');
  const fw1 = addWall(p, ground.id, { x: 0, y: 0 }, { x: 0, y: 4000 }, { bearing: true, foundation: true, label: 'FW1' });
  const fw2 = addWall(p, ground.id, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { bearing: true, foundation: true, label: 'FW2' });
  const B = addBeam(p, upper.id, { x: 3000, y: 0 }, { x: 3000, y: 4000 }, T, { label: 'B', elevationMode: 'dropped', section: { species: 'SPF No.1/No.2', size: '2x10', plies: 3 } });
  const P1 = addPost(p, ground.id, { x: 3000, y: 0 }, T, 1, { label: 'P1' });
  const P2 = addPost(p, ground.id, { x: 3000, y: 4000 }, T, 1, { label: 'P2' });
  const WE1 = addWall(p, upper.id, { x: 0, y: 0 }, { x: 0, y: 4000 }, { bearing: true, label: 'WE1' });
  const W = addWall(p, upper.id, { x: 3000, y: 0 }, { x: 3000, y: 4000 }, { bearing: true, label: 'W' });
  const WE2 = addWall(p, upper.id, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { bearing: true, label: 'WE2' });
  const floor = addSurface(p, upper.id, 'floor', rect(0, 0, 6000, 4000), { spanDirection: 0, occupancy: 'dwelling' });
  const roof = addSurface(p, upper.id, 'roof', rect(0, 0, 6000, 4000), { spanDirection: 0, pitch: 0, snowCbRule: 'part4' });
  p.loadSettings.deadFloor = td(0.5);
  p.loadSettings.deadRoof = td(1.0);
  p.loadSettings.deadWall = td(0.5);
  // S = 0.8 × 2.0 + 0.4 = 2.0 kPa (Part 4, flat, Cw = Ca = Cs = 1). TEST DATA climate.
  p.loadSettings.climateOverride = { Ss: td(2.0), Sr: td(0.4) };
  return { p, ground, upper, fw1, fw2, B, P1, P2, WE1, W, WE2, floor, roof };
}
const M4B_OPTS = { selfWeight: { beams: false, posts: true, walls: true } };

describe('M4-A Test M (ACCEPTANCE_TESTS.md)', () => {
  const { p, P1, P2, wallA, wallC } = testM();
  const a = analyze(p, 'confirmed', T, SW_OFF);
  it('has no errors', () => expect(a.errors).toEqual([]));
  it('each post: D 1.8, L 6.84 kN', () => {
    for (const id of [P1.id, P2.id]) {
      near(postLoad(a, id, 'D'), 1.8);
      near(postLoad(a, id, 'L'), 6.84);
    }
  });
  it('each wall: D 1.8, L 6.84 kN in total', () => {
    for (const w of [wallA, wallC]) {
      near(footing(a, w.id).design.D, 1.8);
      near(footing(a, w.id).design.L, 6.84);
    }
  });
  it('foundation sum D 7.2, L 27.36 kN, equal to the applied load', () => {
    const sum = (k: 'D' | 'L') => a.footings.reduce((s, f) => s + f.allLoaded[k], 0);
    near(sum('D'), 7.2);
    near(sum('L'), 27.36);
    expect(a.equilibrium!.ok).toBe(true);
  });
});

describe('M4-B two-storey path (design track, envelope framing)', () => {
  const m = m4b();
  const a = analyze(m.p, 'confirmed', T, M4B_OPTS);
  const d = distribute(m.p, T, 5.0, { framing: 'as-set', selfWeight: { beams: false } });
  const on = (id: string, pat: string) => d.loads.flatMap((r) => r.items).filter((i) => i.memberId === id && i.pattern === pat && !i.view && i.method !== 'self-weight');
  it('has no errors', () => expect(a.errors).toEqual([]));
  it('roof → W: continuous governs, D 3.75, S 7.5 kN/m (the two-span rafter test)', () => {
    near(on(m.W.id, 'D')[0]!.w1, 3.75);
    near(on(m.W.id, 'S')[0]!.w1, 7.5);
  });
  it('roof → each exterior wall: simple governs, D 1.5, S 3.0 kN/m', () => {
    for (const w of [m.WE1, m.WE2]) {
      near(on(w.id, 'D')[0]!.w1, 1.5);
      near(on(w.id, 'S')[0]!.w1, 3.0);
    }
  });
  it('floor → B: D 1.875, L 7.125 kN/m; floor → each foundation wall: D 0.75, L 2.85 kN/m', () => {
    near(on(m.B.id, 'D')[0]!.w1, 1.875);
    near(on(m.B.id, 'L')[0]!.w1, 7.125);
    near(on(m.fw1.id, 'D')[0]!.w1, 0.75);
    near(on(m.fw1.id, 'L')[0]!.w1, 2.85);
  });
  it('B carries D 6.86, L 7.125, S 7.5 kN/m (W adds its self-weight 1.235 kN/m)', () => {
    const its = memberOf(a, m.B.id).items;
    const tot = (pat: string) => its.filter((i) => i.pattern === pat).reduce((s, i) => s + force(i), 0) / 4.0;
    near(tot('D'), 6.86);
    near(tot('L'), 7.125);
    near(tot('S'), 7.5);
  });
  it('B → each post: D 13.72, L 14.25, S 15.0 kN', () => {
    for (const P of [m.P1, m.P2]) {
      near(postLoad(a, P.id, 'D'), 13.72 + 0.178353, 1e-5); // the post's own self-weight is in its items too
      near(postLoad(a, P.id, 'L'), 14.25);
      near(postLoad(a, P.id, 'S'), 15.0);
    }
  });
  it('post length 2.235 m; FT1, FT2 each D 13.898, L 14.25, S 15.0 kN', () => {
    for (const P of [m.P1, m.P2]) {
      const f = footing(a, P.id);
      near(f.design.D, 13.72 + 0.114 * 0.14 * 2.235 * 5.0, 1e-9);
      near(f.design.D, 13.898, 1e-4);
      near(f.design.L, 14.25);
      near(f.design.S, 15.0);
    }
  });
  it('SF1, SF2 each D 13.94, L 11.4, S 12.0 kN', () => {
    for (const w of [m.fw1, m.fw2]) {
      const f = footing(a, w.id);
      expect(f.footing.kind).toBe('strip');
      near(f.design.D, 13.94);
      near(f.design.L, 11.4);
      near(f.design.S, 12.0);
    }
  });
  it('footing labels: FT1, FT2 under P1, P2; SF1, SF2 under the foundation walls', () => {
    expect(footing(a, m.P1.id).footing.label).toBe('FT1');
    expect(footing(a, m.P2.id).footing.label).toBe('FT2');
    expect(footing(a, m.fw1.id).footing.label).toBe('SF1');
    expect(footing(a, m.fw2.id).footing.label).toBe('SF2');
  });
  it('the chain for the roof snow at FT1 reads R1 snow → W → B → P1 → FT1', () => {
    const f = footing(a, m.P1.id);
    const snow = f.items.filter((i) => i.pattern === 'S');
    expect(snow.length).toBe(1);
    expect([...snow[0]!.chain.map((h) => h.label), f.footing.label].join(' → ')).toBe('R1 snow → W → B → P1 → FT1');
  });
});

describe('M4-H whole-model equilibrium (equilibrium track: simple framing, all loaded)', () => {
  it('M4-B: applied D 51.177, L 45.6, S 48.0 kN equal the footing reactions within 0.01 %', () => {
    const m = m4b();
    const a = analyze(m.p, 'confirmed', T, M4B_OPTS);
    const e = a.equilibrium!;
    near(e.applied.D, 24 + 12 + 14.82 + 2 * 0.114 * 0.14 * 2.235 * 5.0, 1e-9);
    near(e.applied.L, 45.6);
    near(e.applied.S, 48.0);
    expect(e.ok).toBe(true);
    // All-loaded footing reactions
    near(footing(a, m.P1.id).allLoaded.D, 11.648353, 1e-6);
    near(footing(a, m.P1.id).allLoaded.L, 11.4);
    near(footing(a, m.P1.id).allLoaded.S, 12.0);
    near(footing(a, m.fw1.id).allLoaded.D, 13.94);
    near(footing(a, m.fw1.id).allLoaded.L, 11.4);
    near(footing(a, m.fw1.id).allLoaded.S, 12.0);
  });
  it('M4-A (Test M): within 0.01 %', () => {
    expect(analyze(testM().p, 'confirmed', T, SW_OFF).equilibrium!.ok).toBe(true);
  });
  it('the example house (TEST DATA dead loads, self-weight on): within 0.01 %', () => {
    const p = exampleHouse(T);
    p.loadSettings.deadFloor = td(0.5);
    p.loadSettings.deadRoof = td(1.0);
    p.loadSettings.deadWall = td(0.5);
    const a = analyze(p, 'confirmed', T);
    expect(a.errors).toEqual([]);
    const e = a.equilibrium!;
    expect(e.applied.D).toBeGreaterThan(10);
    expect(e.ok).toBe(true);
  });
});

describe('M4-I governing combination for beam B bending', () => {
  const m = m4b();
  const a = analyze(m.p, 'confirmed', T, M4B_OPTS);
  const B = memberOf(a, m.B.id).beam!;
  it('1.25D + 1.5S + 1.0L governs (wf/KD 26.95 vs 26.76 for 1.25D + 1.5L + 1.0S)', () => {
    expect(B.checks.bending.governing!.combination).toBe('1.25D + 1.5S + 1.0L');
    const by = Object.fromEntries(B.byCombination.map((c) => [c.name, c.bending!]));
    // Simple span: the ratio scales with wf/KD. 26.950 / 26.763 = 1.0070.
    near(by['1.25D + 1.5S + 1.0L']! / by['1.25D + 1.5L + 1.0S']!, 26.95 / 26.7625, 1e-6);
    near(by['1.25D + 1.5S + 1.0L']! / by['1.4D']!, 26.95 / (9.604 / 0.65), 1e-6);
  });
});

describe('M4-C uplift down the path (Test M, 1.0 m overhang past wall C, balcony L on the overhang only)', () => {
  const m = testM({ overhang: 1000 });
  m.floor.occupancy = null; // no generated live load: the balcony patch is the only live load
  const patch: AreaLoad = { id: newId('load'), levelId: m.floor.levelId, pattern: 'L', label: 'Balcony L', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'area', surfaceId: m.floor.id, polygon: rect(4000, 0, 1000, 3600), q1: 4.8, q2: null, varyDirection: null };
  m.p.loads.push(patch);
  const a = analyze(m.p, 'confirmed', T, SW_OFF);
  it('has no errors', () => expect(a.errors).toEqual([]));
  it('B1 gets +1.000 kN/m dead, −0.125 kN/m dead uplift and −1.200 kN/m live uplift as its own item', () => {
    const its = memberOf(a, m.beam.id).items;
    const per = (f: (i: PathItem) => boolean) => its.filter(f).reduce((s, i) => s + force(i), 0) / 3.6;
    near(per((i) => i.pattern === 'D' && !i.uplift), 1.0);
    near(per((i) => i.pattern === 'D' && i.uplift), -0.125);
    near(per((i) => i.pattern === 'L' && i.uplift), -1.2);
    expect(its.some((i) => i.pattern === 'L' && !i.uplift)).toBe(false);
  });
  it('anchorage at each post: 0.9(1.8) − 1.25(0.225) − 1.5(2.16) = −1.901 kN under 0.9D + 1.5L + 1.0S', () => {
    for (const lbl of ['B1–P1', 'B1–P2', 'P1–FT1', 'P2–FT2']) {
      const c = a.connections.find((x) => x.label === lbl)!;
      expect(c, lbl).toBeDefined();
      expect(c.result!.uplift).toBe(true);
      near(c.result!.net, -1.05625 * 1.8, 1e-9);
      expect(c.result!.combination).toBe('0.9D + 1.5L + 1.0S');
      expect(a.openItems.some((o) => o.startsWith(`Anchorage required at ${lbl}:`))).toBe(true);
    }
  });
  it('the rule is used: 0.9 on all dead load would give −1.0125 kN/m, not −1.05625', () => {
    const c = a.connections.find((x) => x.label === 'B1–P1')!;
    expect(c.result!.factors).toEqual({ resistingD: 0.9, causingD: 1.25, L: 1.5, S: 1.0 });
    expect(Math.abs(c.result!.net - -1.0125 * 1.8)).toBeGreaterThan(0.05);
  });
  it('the joists of the floor at B1 also need anchorage (flagged, joists checked in M5)', () => {
    const c = a.connections.find((x) => x.label.includes('joists–B1'))!;
    expect(c.result!.uplift).toBe(true);
    near(c.result!.net, -1.05625 * 3.6, 1e-9);
  });
  it('wall C downward: D 1.125, L 6.0 kN/m; wall A: D 0.5, L 0', () => {
    const fC = footing(a, m.wallC.id);
    near(fC.design.D / 3.6, 1.125);
    near(fC.design.L / 3.6, 6.0);
    const fA = footing(a, m.wallA.id);
    near(fA.design.D / 3.6, 0.5);
    near(fA.design.L, 0);
  });
  it('equilibrium holds: L 6.0 − 1.2 = 4.8 kN/m applied', () => expect(a.equilibrium!.ok).toBe(true));
});

describe('M4-D pattern on a continuous beam (Test L on three posts, live 5 kN/m, spans 4 m)', () => {
  const p = newProject('M4-D');
  const g = p.levels[0]!;
  const b = addLevel(p, g.id, 'below', 'Basement');
  // The beam runs past each end post by half a post, so the bearing is the full post and the supports sit at 0, 4, 8 m.
  const bm = addBeam(p, g.id, { x: -57, y: 0 }, { x: 8057, y: 0 }, T, { label: 'BL' });
  const posts = [0, 4000, 8000].map((x, i) => addPost(p, b.id, { x, y: 0 }, T, 1, { label: `PL${i + 1}` }));
  const load: LineLoadM = { id: newId('load'), levelId: g.id, pattern: 'L', label: 'w', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'line', memberId: bm.id, surfaceId: null, a: null, b: null, x1: 57, x2: 8057, w1: 5, w2: 5, parallel: null, across: 'joist-points' };
  p.loads.push(load);
  const a = analyze(p, 'confirmed', T, SW_OFF);
  it('end posts carry the envelope reaction 7wL/16 = 8.75 kN; the middle post 10wL/8 = 25 kN', () => {
    expect(a.errors).toEqual([]);
    near(postLoad(a, posts[0]!.id, 'L'), 8.75, 1e-6);
    near(postLoad(a, posts[2]!.id, 'L'), 8.75, 1e-6);
    near(postLoad(a, posts[1]!.id, 'L'), 25.0, 1e-6);
  });
  it('each end post also gets uplift wL/16 = 1.25 kN as its own item, from the far span', () => {
    for (const P of [posts[0]!, posts[2]!]) {
      near(postLoad(a, P.id, 'L', true), -1.25, 1e-6);
      const up = memberOf(a, P.id).items.find((i) => i.uplift)!;
      expect(up.chain[up.chain.length - 1]!.note).toMatch(/uplift: span/);
    }
  });
  it('the envelope chain records the pattern: "max: span 1 loaded" at PL1', () => {
    const down = memberOf(a, posts[0]!.id).items.find((i) => !i.uplift)!;
    expect(down.chain[down.chain.length - 1]!.note).toMatch(/max: span/);
  });
  it('the equilibrium track still balances (3wL/8 + 10wL/8 + 3wL/8 = 40 kN)', () => {
    expect(a.equilibrium!.ok).toBe(true);
    near(a.equilibrium!.reactions.L, 40);
  });
});

describe('M4-E, F, G errors block the analysis and name the element', () => {
  it('M4-E no support below: the member and the end', () => {
    const p = newProject();
    const b = addLevel(p, p.levels[0]!.id, 'below', 'Basement');
    const bm = addBeam(p, p.levels[0]!.id, { x: 0, y: 0 }, { x: 3600, y: 0 }, T, { label: 'B4' });
    addPost(p, b.id, { x: 0, y: 0 }, T, 1);
    const a = analyze(p, 'confirmed', T, SW_OFF);
    const e = a.errors.find((x) => x.elementId === bm.id)!;
    expect(e.kind).toBe('no-support');
    expect(e.message).toMatch(/B4 has nothing under its right end at x = 3\.600 m/);
    expect(a.members).toEqual([]);
  });
  it('M4-F cycle: the full loop', () => {
    const p = newProject();
    const b = addLevel(p, p.levels[0]!.id, 'below', 'Basement');
    const wall = addWall(p, b.id, { x: 3600, y: -1000 }, { x: 3600, y: 1000 }, { bearing: true });
    void wall;
    const bm = addBeam(p, p.levels[0]!.id, { x: 0, y: 0 }, { x: 3600, y: 0 }, T, { label: 'B2' });
    addPost(p, b.id, { x: 0, y: 0 }, T, 1, { label: 'P5', supportsId: bm.id, baseId: bm.id });
    const a = analyze(p, 'confirmed', T, SW_OFF);
    const e = a.errors.find((x) => x.kind === 'cycle')!;
    expect(e.message).toMatch(/B2 rests on P5, which rests on B2|P5 rests on B2, which rests on P5/);
  });
  it('M4-G reaction on a non-bearing wall is an error', () => {
    const p = newProject();
    const b = addLevel(p, p.levels[0]!.id, 'below', 'Basement');
    addWall(p, b.id, { x: 0, y: -1000 }, { x: 0, y: 1000 }, { bearing: true });
    addWall(p, b.id, { x: 3600, y: -1000 }, { x: 3600, y: 1000 }, { bearing: false, label: 'W6' });
    addBeam(p, p.levels[0]!.id, { x: 0, y: 0 }, { x: 3600, y: 0 }, T, { label: 'B1' });
    const a = analyze(p, 'confirmed', T, SW_OFF);
    expect(a.errors.map((e) => e.message)).toContain("B1's reaction lands on W6, which is non-bearing. Mark it bearing or add a post.");
  });
  it('a post with zero length is an error', () => {
    const p = newProject();
    addPost(p, p.levels[0]!.id, { x: 0, y: 0 }, T, 1, { label: 'P9' });
    const lvl = p.levels[0]!;
    lvl.wallHeight = 0;
    const a = analyze(p, 'confirmed', T, SW_OFF);
    expect(a.errors.some((e) => e.kind === 'zero-length' && /P9 has zero length/.test(e.message))).toBe(true);
  });
  it('a blank wall dead load blocks the analysis when walls carry self-weight', () => {
    const { p } = testM();
    const a = analyze(p, 'confirmed', T);
    expect(a.errors.some((e) => e.kind === 'blank-input' && /Wall dead load is blank/.test(e.message))).toBe(true);
  });
});

describe('M4-J Part 9 minimum (TEST DATA 1.0 kPa)', () => {
  const iv = (v: number | null, s: string) => ({ value: v, units: 'kPa', source: s, verified: false });
  const cb = { value: { narrow: 0.45, wide: 0.55, widthLimit: 4.3 }, source: 'snow.Cb_part9', verified: false };
  it('raises a low computed snow: 0.55 × 0.9 + 0.4 = 0.895 → 1.0 kPa', () => {
    const r = snowPart9({ Ss: iv(0.9, 'Ss'), Sr: iv(0.4, 'Sr'), cb, width: 8, minimum: iv(1.0, 'snow.part9Minimum') });
    expect(r.ok && r.value.value).toBe(1.0);
  });
  it('is blocked while the minimum is blank', () => {
    const r = snowPart9({ Ss: iv(0.9, 'Ss'), Sr: iv(0.4, 'Sr'), cb, width: 8, minimum: iv(null, 'snow.part9Minimum') });
    expect(r.ok).toBe(false);
  });
});

describe('M4-K load path highlight', () => {
  it('the roof snow load lights R1, all three Upper walls, B, P1, P2, both foundation walls and all four footings', () => {
    const m = m4b();
    const a = analyze(m.p, 'confirmed', T, M4B_OPTS);
    const lit = new Set(a.pathByLoad[`gen:${m.roof.id}:S`]);
    const want = [m.roof.id, m.W.id, m.WE1.id, m.WE2.id, m.B.id, m.P1.id, m.P2.id, m.fw1.id, m.fw2.id, ...[m.P1, m.P2, m.fw1, m.fw2].map((e) => footing(a, e.id).footing.id)];
    for (const id of want) expect(lit.has(id), id).toBe(true);
    // Nothing else: the floor surface is not on the snow path.
    expect(lit.has(m.floor.id)).toBe(false);
  });
  it('selecting member B lights B, P1, P2, FT1 and FT2 only', () => {
    const m = m4b();
    const a = analyze(m.p, 'confirmed', T, M4B_OPTS);
    expect(new Set(a.pathByMember[m.B.id])).toEqual(new Set([m.B.id, m.P1.id, m.P2.id, footing(a, m.P1.id).footing.id, footing(a, m.P2.id).footing.id]));
  });
});

describe('M4-L model gate', () => {
  it('an unconfirmed model gives no results', () => {
    const a = analyze(testM().p, 'unconfirmed', T, SW_OFF);
    expect(a.locked).toBe(true);
    expect(a.members).toEqual([]);
    expect(a.footings).toEqual([]);
  });
});

/** A beam on Ground across two basement walls at y = 0 and y = 3.0 m. */
function beamOnWalls(y0: number) {
  const p = newProject();
  const b = addLevel(p, p.levels[0]!.id, 'below', 'Basement');
  const WA = addWall(p, b.id, { x: 0, y: 0 }, { x: 2000, y: 0 }, { bearing: true, label: 'WA', plateSpecies: 'SPF No.1/No.2' });
  const WB = addWall(p, b.id, { x: 0, y: 3000 }, { x: 2000, y: 3000 }, { bearing: true, label: 'WB' });
  const bm = addBeam(p, p.levels[0]!.id, { x: 1000, y: y0 }, { x: 1000, y: 3070 }, T, { label: 'BW' });
  p.loads.push({ id: newId('load'), levelId: p.levels[0]!.id, pattern: 'D', label: 'D line', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'line', memberId: bm.id, surfaceId: null, a: null, b: null, x1: 0, x2: 3070 - y0, w1: 2, w2: 2, parallel: null, across: 'joist-points' } as LineLoadM);
  return { p, WA, WB, bm };
}

describe('M4-M point loads on walls, bearing on both members', () => {
  const { p, WA, WB, bm } = beamOnWalls(-70);
  const a = analyze(p, 'confirmed', T, SW_OFF);
  it('every point load on a wall adds the stud-pack open item', () => {
    expect(a.errors).toEqual([]);
    expect(a.openItems.some((o) => o.startsWith('Stud pack / post in wall required at x = 1.000 m along WA'))).toBe(true);
    expect(a.openItems.some((o) => o.startsWith('Stud pack / post in wall required at x = 1.000 m along WB'))).toBe(true);
  });
  it('bearing runs on the beam (beam fcp) and on the plate (plate fcp); a blank plate species blocks the plate check', () => {
    const m = memberOf(a, bm.id);
    expect(m.beam!.checks.bearing.every((c) => c.status === 'pass')).toBe(true);
    const pa = m.plate.find((x) => x.wallId === WA.id)!;
    expect(pa.status).toBe('pass');
    // Same species, KD, area: the plate ratio equals the beam bearing ratio.
    near(pa.ratio!, m.beam!.checks.bearing.find((c) => c.id === 'bearing-WA')!.ratio!, 1e-9);
    const pb = m.plate.find((x) => x.wallId === WB.id)!;
    expect(pb.status).toBe('blocked');
    expect(pb.message).toMatch(/Plate species of WB is blank/);
  });
  it('full bearing: the beam runs to the far face of each wall (140 mm)', () => {
    const m = memberOf(a, bm.id);
    expect(m.bearing.map((x) => x.length)).toEqual([140, 140]);
    expect(m.bearing.some((x) => x.partial)).toBe(false);
  });
});

describe('M4-N partial bearing', () => {
  it('a beam ending halfway across a 140 mm wall gets 70 mm bearing and a warning', () => {
    const { p, bm } = beamOnWalls(0);
    const a = analyze(p, 'confirmed', T, SW_OFF);
    const m = memberOf(a, bm.id);
    expect(m.bearing[0]!.length).toBeCloseTo(70, 9);
    expect(m.bearing[0]!.partial).toBe(true);
    expect(a.warnings.some((w) => /BW: partial bearing on WA: 70 mm of 140 mm/.test(w))).toBe(true);
  });
});

describe('Older files and permanent open items', () => {
  it('a format 2 file: every "simple" surface becomes unset (envelope), and the notice names them', () => {
    const { p } = testM();
    const s = p.elements.find((e) => e.kind === 'surface')!;
    (s as { joistContinuity?: string }).joistContinuity = 'simple';
    for (const e of p.elements) if (e.kind === 'wall') delete (e as { plateSpecies?: unknown }).plateSpecies;
    const r = parseFile(JSON.stringify({ app: 'spanwise', schemaVersion: 2, savedAt: '', gate: 'unconfirmed', project: p }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s2 = r.file.project.elements.find((e) => e.kind === 'surface')!;
    expect((s2 as { joistContinuity?: string }).joistContinuity).toBeUndefined();
    expect(r.notice).toMatch(new RegExp(`${s.label} was simple from an older file; now envelope`));
    const w = r.file.project.elements.find((e) => e.kind === 'wall')!;
    expect((w as { plateSpecies?: unknown }).plateSpecies).toBeNull();
  });
  it('every analysis lists wind uplift and foundation self-weight; pitched roofs list thrust', () => {
    const a = analyze(testM().p, 'confirmed', T, SW_OFF);
    expect(a.openItems).toContain('Wind uplift not checked (wind is out of scope for M4).');
    expect(a.openItems).toContain('Foundation wall and footing self-weight not included in footing reactions.');
  });
  it('a roof below a higher roof lists drift and sliding snow', () => {
    const m = m4b();
    addSurface(m.p, m.ground.id, 'roof', rect(6000, 0, 2000, 4000), { label: 'R2', pitch: 0 });
    const a = analyze(m.p, 'confirmed', T, M4B_OPTS);
    expect(a.openItems.some((o) => o.startsWith('Drift and sliding snow not checked on R2'))).toBe(true);
  });
});

describe('Part 9 snow has no Is (engine)', () => {
  it('deflection under Part 9 snow is the Part 4 value divided by Is(SLS)', () => {
    const mk = (noIs: boolean) => runMember(member(4, [sup('A', 0), sup('B', 4)], [{ ...udl('S', 2, 0, 4), noIs }], { includeSelfWeight: false }), cv);
    const d4 = mk(false).checks.deflectionLiveSnow[0]!.demand!.value;
    const d9 = mk(true).checks.deflectionLiveSnow[0]!.demand!.value;
    near(d9 / d4, 1 / cv.IsSLS.value, 1e-9);
    near(mk(true).reactions[0]!.S, 4.0, 1e-9);
  });
  it('distribution tags snow from a Part 9 roof', () => {
    const m = m4b();
    m.roof.snowCbRule = 'part9';
    const d = distribute(m.p, T, 5, {});
    const items = d.loads.find((r) => r.loadId === `gen:${m.roof.id}:S`)!.items;
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.noIs)).toBe(true);
  });
});

describe('Ratios per combination (member panel)', () => {
  it('every ULS combination has a bending ratio, and the governing one is the largest', () => {
    const r = runMember(member(4, [sup('A', 0), sup('B', 4)], [udl('D', 1, 0, 4), udl('L', 2, 0, 4), udl('S', 3, 0, 4)], { includeSelfWeight: false }), cv);
    expect(r.byCombination.length).toBe(cv.combinations.value.length);
    const max = Math.max(...r.byCombination.map((c) => c.bending!));
    near(max, r.checks.bending.ratio!, 1e-12);
  });
});

describe('Part 9 roof width: the whole connected roof (Baher, 2026-11-29)', () => {
  it('two touching 3 m roofs are one 6 m roof: Cb 0.55, no note', () => {
    const p = newProject();
    p.loadSettings.municipality = 'Mississauga';
    const r1 = addSurface(p, p.levels[0]!.id, 'roof', rect(0, 0, 10000, 3000), { pitch: 20, ridgeDirection: 0, snowCbRule: 'part9' });
    addSurface(p, p.levels[0]!.id, 'roof', rect(0, 3000, 10000, 3000), { pitch: 20, ridgeDirection: 0, snowCbRule: 'part9' });
    near(roofWidth(r1, p), 6.0);
    const g = generatedLoads(p).find((x) => x.load.id === `gen:${r1.id}:S`)!;
    near(g.load.q1!, 0.55 * 1.1 + 0.4);
    expect(g.notes).toEqual([]);
  });
  it('a lone 4.0 m roof uses Cb 0.45 and says "confirm roof width"', () => {
    const p = newProject();
    p.loadSettings.municipality = 'Mississauga';
    const r = addSurface(p, p.levels[0]!.id, 'roof', rect(0, 0, 10000, 4000), { pitch: 20, ridgeDirection: 0, snowCbRule: 'part9' });
    const g = generatedLoads(p).find((x) => x.load.id === `gen:${r.id}:S`)!;
    expect(g.notes![0]).toMatch(/Cb 0.45 used: confirm roof width/);
  });
});

describe('Deck live load at SLS (Baher, 2026-11-29)', () => {
  it('Part 4 deck where snow governs: ULS 6.0 kPa (S·Is), SLS 5.4 kPa (S·Is(SLS)); Part 9 deck: one value', () => {
    const p = newProject();
    p.loadSettings.climateOverride = { Ss: td(7.0), Sr: td(0.4) }; // TEST DATA: S = 0.8 × 7.0 + 0.4 = 6.0 kPa
    const d4 = addSurface(p, p.levels[0]!.id, 'floor', rect(0, 0, 6000, 5000), { occupancy: 'deckPart4' });
    const d9 = addSurface(p, p.levels[0]!.id, 'floor', rect(8000, 0, 6000, 5000), { occupancy: 'deckPart9' });
    const g4 = generatedLoads(p).find((x) => x.load.id === `gen:${d4.id}:L`)!;
    near(g4.load.q1!, 6.0);
    near(g4.slsScale!, cv.IsSLS.value);
    const g9 = generatedLoads(p).find((x) => x.load.id === `gen:${d9.id}:L`)!;
    expect(g9.slsScale ?? 1).toBe(1);
  });
  it('the engine scales live deflection by slsScale and leaves strength alone', () => {
    const mk = (k?: number) => runMember(member(4, [sup('A', 0), sup('B', 4)], [{ ...udl('L', 2, 0, 4), ...(k ? { slsScale: k } : {}) }], { includeSelfWeight: false }), cv);
    near(mk(0.9).checks.deflectionLiveSnow[0]!.demand!.value / mk().checks.deflectionLiveSnow[0]!.demand!.value, 0.9, 1e-9);
    near(mk(0.9).checks.bending.demand!.value, mk().checks.bending.demand!.value, 1e-12);
  });
});

void (null as unknown as Project);
