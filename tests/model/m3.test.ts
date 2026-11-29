// Milestone 3 acceptance tests (docs/ACCEPTANCE_TESTS.md). Values marked TEST DATA are not real code values.
import { describe, expect, it } from 'vitest';
import { addBeam, addLevel, addSurface, addWall, newProject, moveElement, newId } from '../../src/model/edits';
import { distribute, loadBasis, type DistItem } from '../../src/model/distribute';
import { sectionTables } from '../../src/model/codeValues';
import { slopeToHorizontal, snowFromFactors, type InputValue } from '../../src/engine/snow';
import { applyTemplate } from '../../src/model/templates';
import { applyGable } from '../../src/model/roof';
import { parseLength, parseQty } from '../../src/model/units';
import { exampleHouse } from '../../src/model/sample';
import { postGeometry } from '../../src/model/geometry';
import type { AreaLoad, Load, PointLoadM, Project, Pt, Surface, Wall } from '../../src/model/types';

const T = sectionTables();
const DENSITY = 5.0;

/** Test M floor: 4.0 m × 3.6 m, joists span 2.0 m each way (along x) from two exterior walls to a centre beam. */
function testM(): { p: Project; floor: Surface; wallA: Wall; wallC: Wall; beamId: string; side1: Wall; side2: Wall } {
  const p = newProject('Test M');
  const g = p.levels[0]!;
  const b = addLevel(p, g.id, 'below', 'Basement');
  const wallA = addWall(p, b.id, { x: 0, y: 0 }, { x: 0, y: 3600 }, { bearing: true });
  const wallC = addWall(p, b.id, { x: 4000, y: 0 }, { x: 4000, y: 3600 }, { bearing: true });
  const side1 = addWall(p, b.id, { x: 0, y: 0 }, { x: 4000, y: 0 }, { bearing: true });
  const side2 = addWall(p, b.id, { x: 0, y: 3600 }, { x: 4000, y: 3600 }, { bearing: true });
  const beam = addBeam(p, g.id, { x: 2000, y: 0 }, { x: 2000, y: 3600 }, T);
  const floor = addSurface(p, g.id, 'floor', rect(0, 0, 4000, 3600), { spanDirection: 0, occupancy: 'dwelling', framing: 'simple' });
  p.loadSettings.deadFloor = { value: 0.5, source: 'TEST DATA', verified: false };
  return { p, floor, wallA, wallC, beamId: beam.id, side1, side2 };
}
const rect = (x: number, y: number, w: number, d: number): Pt[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + d },
  { x, y: y + d },
];
const itemsOf = (items: DistItem[], memberId: string, pattern?: string) => items.filter((i) => i.memberId === memberId && !i.view && i.method !== 'self-weight' && (!pattern || i.pattern === pattern));
const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));
const area = (o: Partial<AreaLoad> & { surfaceId: string; levelId: string; pattern: 'D' | 'L' | 'S' }): AreaLoad => ({
  id: newId('load'),
  label: 'test',
  status: 'assumed',
  notes: '',
  source: { kind: 'manual' },
  reviewedBasis: null,
  shape: 'area',
  polygon: null,
  q1: 1,
  q2: null,
  varyDirection: null,
  ...o,
});

describe('M3-A Test M floor', () => {
  const { p, wallA, wallC, beamId, side1, side2, floor } = testM();
  const d = distribute(p, T, DENSITY);
  const all = d.loads.flatMap((r) => r.items);
  it('beam gets D 1.0 and L 3.8 kN/m over its full length', () => {
    const D = itemsOf(all, beamId, 'D');
    expect(D.length).toBe(1);
    near(D[0]!.w1, 1.0);
    near(D[0]!.w2, 1.0);
    near(D[0]!.x1, 0);
    near(D[0]!.x2, 3600);
    const L = itemsOf(all, beamId, 'L');
    near(L[0]!.w1, 3.8);
  });
  it('end walls get D 0.5 and L 1.9 kN/m', () => {
    for (const w of [wallA, wallC]) {
      near(itemsOf(all, w.id, 'D')[0]!.w1, 0.5);
      near(itemsOf(all, w.id, 'L')[0]!.w1, 1.9);
    }
  });
  it('the two walls parallel to the joists get 0 kN/m from the area load', () => {
    expect(itemsOf(all, side1.id).length).toBe(0);
    expect(itemsOf(all, side2.id).length).toBe(0);
  });
  it('total D on members = 7.2 kN (0.5 kPa × 14.4 m²), and every check passes', () => {
    const genD = d.loads.find((r) => r.loadId === `gen:${floor.id}:D`)!;
    near(genD.distributed.F, 7.2, 1e-9);
    near(genD.applied.F, 7.2, 1e-9);
    for (const r of d.loads) if (r.check) expect(r.check.ok).toBe(true);
  });
});

describe('M3-B patch load: each member value, start and end against hand values', () => {
  it('2 × 2 m patch at x 0.5–2.5 m, y 1.0–3.0 m, 1.0 kPa (4.0 kN)', () => {
    const { p, floor, wallA, wallC, beamId } = testM();
    p.loads.push(area({ surfaceId: floor.id, levelId: floor.levelId, pattern: 'L', polygon: rect(500, 1000, 2000, 2000), q1: 1.0, label: 'patch' }));
    const r = distribute(p, T, DENSITY).loads.find((x) => x.label === 'patch')!;
    const chk = (id: string, w: number) => {
      const it = itemsOf(r.items, id);
      expect(it.length).toBe(1);
      near(it[0]!.w1, w);
      near(it[0]!.w2, w);
      near(it[0]!.x1, 1000);
      near(it[0]!.x2, 3000);
    };
    // Span A–B (0–2 m): 1.5 kN/m of load centred at 1.25 m → A 0.5625, B 0.9375.
    // Span B–C (2–4 m): 0.5 kN/m centred at 2.25 m → B 0.4375, C 0.0625.
    chk(wallA.id, 0.5625);
    chk(beamId, 1.375);
    chk(wallC.id, 0.0625);
    near(r.distributed.F, 4.0, 1e-9);
    expect(r.check!.ok).toBe(true);
  });
});

describe('M3-C varying load: total and resultant location', () => {
  it('q from 1.0 kPa at x = 0 to 3.0 kPa at x = 4 m', () => {
    const { p, floor, wallA, wallC, beamId } = testM();
    p.loads.push(area({ surfaceId: floor.id, levelId: floor.levelId, pattern: 'L', q1: 1, q2: 3, varyDirection: 0, label: 'vary' }));
    const r = distribute(p, T, DENSITY).loads.find((x) => x.label === 'vary')!;
    near(r.applied.F, 28.8, 1e-9);
    near(r.distributed.F, 28.8, 1e-9);
    // Resultant x = ∫q·x dA / F = 67.2 / 28.8 = 2.3333 m
    near(r.distributed.My / r.distributed.F, 2.33333333, 1e-6);
    near(r.applied.My / r.applied.F, 2.33333333, 1e-6);
    near(itemsOf(r.items, wallA.id)[0]!.w1, 4 / 3);
    near(itemsOf(r.items, beamId)[0]!.w1, 4.0);
    near(itemsOf(r.items, wallC.id)[0]!.w1, 8 / 3);
    expect(r.check!.ok).toBe(true);
  });
});

describe('M3-D point load on a surface: lever rule', () => {
  function bay() {
    const p = newProject();
    const g = p.levels[0]!;
    const b = addLevel(p, g.id, 'below');
    const A = addWall(p, b.id, { x: 0, y: 0 }, { x: 0, y: 2000 }, { bearing: true });
    const B = addWall(p, b.id, { x: 1200, y: 0 }, { x: 1200, y: 2000 }, { bearing: true });
    const s = addSurface(p, g.id, 'floor', rect(0, 0, 1200, 2000), { spanDirection: 0, framing: 'simple' });
    return { p, A, B, s };
  }
  const pt = (s: Surface, at: Pt): PointLoadM => ({ id: newId('load'), levelId: s.levelId, pattern: 'L', label: 'P', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'point', memberId: null, surfaceId: s.id, at, x: 0, P: 10 });
  it('P = 10 kN at 0.3 m from A, members 1.2 m apart: A = 7.5, B = 2.5 kN', () => {
    const { p, A, B, s } = bay();
    p.loads.push(pt(s, { x: 300, y: 1000 }));
    const r = distribute(p, T, DENSITY).loads.find((x) => x.label === 'P')!;
    near(itemsOf(r.items, A.id)[0]!.P, 7.5);
    near(itemsOf(r.items, B.id)[0]!.P, 2.5);
    near(itemsOf(r.items, A.id)[0]!.x, 1000);
    expect(r.warnings.join(' ')).toMatch(/lever rule \(assumed\)/);
    expect(r.check!.ok).toBe(true);
  });
  it('directly on member A: A = 10, B = 0', () => {
    const { p, A, B, s } = bay();
    p.loads.push(pt(s, { x: 0, y: 1000 }));
    const r = distribute(p, T, DENSITY).loads.find((x) => x.label === 'P')!;
    near(itemsOf(r.items, A.id)[0]!.P, 10);
    expect(itemsOf(r.items, B.id).length).toBe(0);
  });
});

describe('M3-E sloped dead load to horizontal projection', () => {
  it('1.0 kPa on the slope at 6/12 = 1.118 kPa horizontal', () => {
    const deg = (Math.atan(6 / 12) * 180) / Math.PI;
    near(deg, 26.565, 1e-4);
    near(slopeToHorizontal(1.0, deg).value, 1.118, 1e-3);
  });
});

describe('M3-F snow, TEST DATA', () => {
  const iv = (v: number | null, src: string): InputValue => ({ value: v, units: 'kPa', source: src, verified: false });
  const base = { Ss: iv(2.0, 'TEST DATA Ss'), Sr: iv(0.4, 'TEST DATA Sr'), Cb: iv(0.8, 'TEST DATA Cb'), Cw: iv(1, 'TEST DATA Cw'), Ca: iv(1, 'TEST DATA Ca'), slopeDeg: 45 };
  it('non-slippery: Cs = (70 − 45)/40 = 0.625, S = 2.0 × 0.8 × 0.625 + 0.4 = 1.4 kPa', () => {
    const r = snowFromFactors({ ...base, csRule: { value: { flatUpToDeg: 30, zeroAtDeg: 70 }, source: 'TEST DATA non-slippery', verified: false } });
    expect(r.ok).toBe(true);
    if (r.ok) {
      near(r.value.value, 1.4);
      expect(r.value.unverified.length).toBeGreaterThan(0);
    }
  });
  it('slippery (TEST DATA rule 15° to 60°): Cs = 1/3, S = 0.9333 kPa', () => {
    const r = snowFromFactors({ ...base, csRule: { value: { flatUpToDeg: 15, zeroAtDeg: 60 }, source: 'TEST DATA slippery', verified: false } });
    expect(r.ok && r.value.value).toBeCloseTo(2.0 * 0.8 * (1 / 3) + 0.4, 9);
  });
  it('any blank input blocks the result', () => {
    const r = snowFromFactors({ ...base, Ss: iv(null, 'Ss'), csRule: { value: null, source: 'slippery', verified: false } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.blocked).toMatch(/Ss.*Cs.*blank/);
  });
  it('a roof with blank climate and Cb rule produces no snow load', () => {
    const p = newProject();
    const s = addSurface(p, p.levels[0]!.id, 'roof', rect(0, 0, 4000, 4000), { pitch: 20, framing: 'simple' });
    const d = distribute(p, T, DENSITY);
    const snow = d.loads.find((r) => r.loadId === `gen:${s.id}:S`)!;
    expect(snow.blocked).toMatch(/Cb rule/);
    expect(snow.items.length).toBe(0);
  });
});

describe('M3-G totals and resultant moment within 0.01 % for every load', () => {
  it('oblique surface, patch, varying, points and lines', () => {
    const p = newProject();
    const g = p.levels[0]!;
    const b = addLevel(p, g.id, 'below');
    const sups = [0, 2100, 4500].map((x) => addWall(p, b.id, { x, y: -500 }, { x, y: 5500 }, { bearing: true }));
    const s = addSurface(p, g.id, 'floor', [{ x: 0, y: 0 }, { x: 4500, y: 600 }, { x: 4500, y: 4200 }, { x: 0, y: 3300 }], { spanDirection: 0, joistSpacing: 406, framing: 'simple' });
    p.loadSettings.deadFloor = { value: 0.7, source: 'TEST DATA', verified: false };
    p.loads.push(area({ surfaceId: s.id, levelId: g.id, pattern: 'L', polygon: [{ x: 300, y: 800 }, { x: 3000, y: 1200 }, { x: 2600, y: 2900 }, { x: 600, y: 2500 }], q1: 2.5, label: 'oblique patch' }));
    p.loads.push(area({ surfaceId: s.id, levelId: g.id, pattern: 'S', q1: 0.5, q2: 2.0, varyDirection: 30, label: 'varying oblique' }));
    const ln = (o: Partial<Load>): Load => ({ id: newId('load'), levelId: g.id, pattern: 'D', label: 'line', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'line', memberId: null, surfaceId: s.id, a: null, b: null, x1: 0, x2: 0, w1: 1, w2: 2, parallel: null, across: 'smeared', ...o }) as Load;
    p.loads.push(ln({ label: 'across smeared', a: { x: 1500, y: 1000 }, b: { x: 1500, y: 3000 } }));
    p.loads.push(ln({ label: 'across joist points', a: { x: 3300, y: 1000 }, b: { x: 3300, y: 3000 }, across: 'joist-points' } as Partial<Load>));
    p.loads.push(ln({ label: 'parallel one joist', a: { x: 200, y: 2000 }, b: { x: 4000, y: 2000 }, parallel: { option: 'one-joist', n: 1 } } as Partial<Load>));
    p.loads.push(ln({ label: 'parallel spread', a: { x: 200, y: 2400 }, b: { x: 4000, y: 2400 }, parallel: { option: 'spread', n: 3 } } as Partial<Load>));
    const d = distribute(p, T, DENSITY);
    void sups;
    const checked = d.loads.filter((r) => r.check);
    expect(checked.length).toBeGreaterThanOrEqual(7);
    for (const r of checked) {
      expect(r.blocked, r.label).toBeNull();
      expect(r.check!.forceErr, `${r.label} force`).toBeLessThanOrEqual(1e-4);
      expect(r.check!.momentErr, `${r.label} moment`).toBeLessThanOrEqual(1e-4);
    }
  });
  it('a line parallel to the joists with no option chosen is blocked', () => {
    const { p, floor } = testM();
    p.loads.push({ id: newId('load'), levelId: floor.levelId, pattern: 'D', label: 'wall over', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'line', memberId: null, surfaceId: floor.id, a: { x: 300, y: 1800 }, b: { x: 1700, y: 1800 }, x1: 0, x2: 0, w1: 2, w2: 2, parallel: null, across: 'joist-points' });
    const r = distribute(p, T, DENSITY).loads.find((x) => x.label === 'wall over')!;
    expect(r.blocked).toMatch(/Choose: one joist, a doubled joist, or spread/);
  });
});

describe('M3-H templates store inputs and need every weight', () => {
  it('hot tub creates D and L patches with its inputs as the source', () => {
    const { p, floor } = testM();
    const loads = applyTemplate(p, 'hot-tub', { shell: 2.0, contents: 14.0, footprint: { x: 1000, y: 1000, width: 2000, depth: 2000 } }, { levelId: floor.levelId, surfaceId: floor.id });
    expect(loads.map((l) => l.pattern)).toEqual(['D', 'L']);
    expect((loads[1] as AreaLoad).q1).toBeCloseTo(3.5, 12);
    expect(loads[0]!.source.kind).toBe('template');
    expect(loads[0]!.source.inputs!.shell).toBe(2.0);
  });
  it('a blank weight creates no load', () => {
    const { p, floor } = testM();
    expect(() => applyTemplate(p, 'hot-tub', { shell: null, contents: 14, footprint: { x: 0, y: 0, width: 1, depth: 1 } }, { levelId: floor.levelId, surfaceId: floor.id })).toThrow(/no default values/);
  });
});

describe('M3-J non-bearing wall under a surface', () => {
  it('gets no load and triggers the warning', () => {
    const { p, floor } = testM();
    const nb = addWall(p, p.levels.find((l) => l.name === 'Basement')!.id, { x: 1000, y: 0 }, { x: 1000, y: 3600 }, { bearing: false });
    const d = distribute(p, T, DENSITY);
    expect(itemsOf(d.loads.flatMap((r) => r.items), nb.id).length).toBe(0);
    expect(d.surfaces.find((s) => s.surfaceId === floor.id)!.warnings.join(' ')).toMatch(new RegExp(`${nb.label} is non-bearing`));
  });
});

describe('M3-K no member gets self-weight twice', () => {
  it('one self-weight item per beam; none on walls, rafters or joists', () => {
    const { p, beamId } = testM();
    const roof = addSurface(p, p.levels[0]!.id, 'roof', rect(0, 0, 4000, 3600), { pitch: 26.565, ridgeDirection: 90, framing: 'simple' });
    applyGable(p, roof.id, { ridgeType: 'ridge-beam', rafter: { species: 'SPF No.1/No.2', size: '2x8', plies: 1 }, spacing: 610, ridgeBeam: { species: 'SPF No.1/No.2', size: '2x10', plies: 2 } });
    const d = distribute(p, T, DENSITY);
    const sw = d.loads.flatMap((r) => r.items).filter((i) => i.method === 'self-weight');
    const per = new Map<string, number>();
    for (const i of sw) per.set(i.memberId, (per.get(i.memberId) ?? 0) + 1);
    expect([...per.values()].every((n) => n === 1)).toBe(true);
    expect(per.has(beamId)).toBe(true);
    const kinds = [...per.keys()].map((id) => p.elements.find((e) => e.id === id)!.kind);
    expect(kinds.every((k) => k === 'beam' || k === 'post')).toBe(true);
    // 3-ply 2x10 at 5.0 kN/m³ = 0.134 kN/m
    near(sw.find((i) => i.memberId === beamId)!.w1, 0.13395, 1e-9);
  });
});

describe('Answer 6, 8, 9 safeguards', () => {
  it('a header carrying fewer than 4 joists is flagged', () => {
    const { p, floor } = testM();
    floor.joistSpacing = 406;
    // Replace the centre beam by a short one: 1.2 m carries about 3 joists.
    p.elements = p.elements.filter((e) => !(e.kind === 'beam'));
    addBeam(p, floor.levelId, { x: 2000, y: 1000 }, { x: 2000, y: 2200 }, T);
    const d = distribute(p, T, DENSITY);
    expect(d.surfaces[0]!.warnings.join(' ')).toMatch(/fewer than 4/);
  });
  it('moving a support marks a load "needs review"; generated loads never do', () => {
    const { p, floor, wallC } = testM();
    const l = area({ surfaceId: floor.id, levelId: floor.levelId, pattern: 'L', label: 'patch', polygon: rect(500, 500, 1000, 1000) });
    l.reviewedBasis = loadBasis(p, l);
    p.loads.push(l);
    expect(distribute(p, T, DENSITY).loads.find((x) => x.label === 'patch')!.needsReview).toBe(false);
    moveElement(p, wallC.id, 100, 0, T);
    expect(distribute(p, T, DENSITY).loads.find((x) => x.label === 'patch')!.needsReview).toBe(true);
    expect(distribute(p, T, DENSITY).loads.filter((x) => x.generated).every((x) => !x.needsReview)).toBe(true);
  });
  it('a ridge board roof with no ties is an error; every pitched roof says thrust not checked', () => {
    const p = newProject();
    const g = p.levels[0]!;
    addWall(p, g.id, { x: 0, y: 0 }, { x: 6000, y: 0 }, { bearing: true });
    addWall(p, g.id, { x: 0, y: 8000 }, { x: 6000, y: 8000 }, { bearing: true });
    const roof = addSurface(p, g.id, 'roof', rect(0, 0, 6000, 8000), { pitch: 30, ridgeDirection: 0, framing: 'simple' });
    applyGable(p, roof.id, { ridgeType: 'ridge-board-no-ties', rafter: { species: 'SPF No.1/No.2', size: '2x8', plies: 1 }, spacing: 610, ridgeBeam: null });
    const d = distribute(p, T, DENSITY);
    const info = d.surfaces.find((s) => s.surfaceId === roof.id)!;
    expect(info.errors.join(' ')).toMatch(/not stable under gravity/);
    expect(info.warnings.join(' ')).toMatch(/thrust not checked/);
  });
  it('gable with a structural ridge: roof load splits to eave walls and the ridge beam', () => {
    const p = newProject();
    const g = p.levels[0]!;
    const w1 = addWall(p, g.id, { x: 0, y: 0 }, { x: 6000, y: 0 }, { bearing: true });
    addWall(p, g.id, { x: 0, y: 8000 }, { x: 6000, y: 8000 }, { bearing: true });
    const roof = addSurface(p, g.id, 'roof', rect(0, 0, 6000, 8000), { pitch: 30, ridgeDirection: 0, snowCbRule: 'part4', framing: 'simple' });
    p.loadSettings.deadRoof = { value: 1.0, source: 'TEST DATA', verified: false };
    applyGable(p, roof.id, { ridgeType: 'ridge-beam', rafter: { species: 'SPF No.1/No.2', size: '2x8', plies: 1 }, spacing: 610, ridgeBeam: { species: 'SPF No.1/No.2', size: '2x12', plies: 3 } });
    const d = distribute(p, T, DENSITY);
    const D = d.loads.find((r) => r.loadId === `gen:${roof.id}:D`)!;
    expect(D.blocked).toBeNull();
    const qh = 1.0 / Math.cos(Math.PI / 6);
    // Eave wall: half of the 4 m run (2 m); ridge beam: 2 m from each side = 4 m
    near(itemsOf(D.items, w1.id)[0]!.w1, qh * 2, 1e-9);
    const ridge = p.elements.find((e) => e.kind === 'beam' && e.role === 'ridge')!;
    near(itemsOf(D.items, ridge.id)[0]!.w1, qh * 4, 1e-9);
    const rafters = p.elements.filter((e) => e.kind === 'rafter');
    expect(rafters.length).toBe(2 * (Math.floor(6000 / 610) + 1));
    const typical = D.items.filter((i) => i.method === 'typical-rafter');
    near(typical[0]!.w1, qh * 0.61, 1e-9);
    expect(D.check!.ok).toBe(true);
  });
});

describe('M3-L joist continuity', () => {
  it('Test M floor set to continuous: beam D 1.25 kN/m, walls D 0.375 kN/m', () => {
    const { p, floor, wallA, wallC, beamId } = testM();
    floor.framing = 'continuous';
    const d = distribute(p, T, DENSITY);
    const all = d.loads.flatMap((r) => r.items);
    near(itemsOf(all, beamId, 'D')[0]!.w1, 1.25, 1e-9);
    near(itemsOf(all, wallA.id, 'D')[0]!.w1, 0.375, 1e-9);
    near(itemsOf(all, wallC.id, 'D')[0]!.w1, 0.375, 1e-9);
    for (const r of d.loads) if (r.check) expect(r.check.ok, r.label).toBe(true);
    expect(d.surfaces[0]!.warnings.join(' ')).not.toMatch(/assumes joists stop/);
  });
  it('simple with an interior support shows the note', () => {
    const { p } = testM();
    const w = distribute(p, T, DENSITY).surfaces[0]!.warnings;
    expect(w).toContain('F1: assumes joists stop at interior supports.');
    expect(w).toContain('F1: if continuous, B1 would carry 25.0% more (2.50 vs 2.00 kN/m per 1 kPa uniform).');
  });
  it('continuous strips handle patches and points with force and moment conserved', () => {
    const { p, floor } = testM();
    floor.framing = 'continuous';
    p.loads.push(area({ surfaceId: floor.id, levelId: floor.levelId, pattern: 'L', polygon: rect(500, 1000, 2000, 2000), q1: 1.0, label: 'patch' }));
    const r = distribute(p, T, DENSITY).loads.find((x) => x.label === 'patch')!;
    expect(r.check!.ok).toBe(true);
    near(r.distributed.F, 4.0, 1e-9);
  });
});

describe('Uplift is its own load, never netted', () => {
  it('a point load on an overhang gives uplift on the next support, flagged on the member', () => {
    const { p, floor, beamId, wallC } = testM();
    // Extend the floor 1.0 m past wall C (x = 4.0 m) and load the overhang.
    floor.polygon = rect(0, 0, 5000, 3600);
    p.loads.push({ id: newId('load'), levelId: floor.levelId, pattern: 'L', label: 'tip', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'point', memberId: null, surfaceId: floor.id, at: { x: 4500, y: 1800 }, x: 0, P: 10 });
    const d = distribute(p, T, DENSITY);
    const tip = d.loads.find((x) => x.label === 'tip')!;
    // End span B–C (2–4 m), load 0.5 m past C: C = 10 × 2.5/2 = 12.5, B = −2.5 (uplift)
    near(itemsOf(tip.items, wallC.id)[0]!.P, 12.5);
    const up = itemsOf(tip.items, beamId)[0]!;
    near(up.P, -2.5);
    expect(up.uplift).toBe(true);
    // Floor dead load on the beam: the back spans push down (+1.0 kN/m) and the overhang's dead load pulls up
    // (−0.5 × 0.5 / 2 = −0.125 kN/m) as its own uplift item, never netted (Baher, 2026-11-29).
    const grav = itemsOf(d.loads.flatMap((r) => r.items), beamId, 'D');
    near(grav.filter((i) => !i.uplift).reduce((a, i) => a + i.w1, 0), 1.0);
    near(grav.filter((i) => i.uplift).reduce((a, i) => a + i.w1, 0), -0.125);
    expect(d.memberWarnings.get(beamId)!.join(' ')).toMatch(/uplift.*not netted/);
    expect(d.surfaces[0]!.warnings.join(' ')).toMatch(/possible cantilever or missing support/i);
  });
});

describe('Self-weight on beams, headers and posts', () => {
  it('example house: B1, header H1 and both posts get self-weight once; walls and rafters none', () => {
    const p = exampleHouse(T);
    const d = distribute(p, T, DENSITY);
    const sw = d.loads.flatMap((r) => r.items).filter((i) => i.method === 'self-weight');
    const label = (id: string) => p.elements.find((e) => e.id === id)!.label;
    expect(sw.map((i) => label(i.memberId)).sort()).toEqual(['B1', 'H1', 'P1', 'P2']);
    const post = p.elements.find((e) => e.kind === 'post' && e.label === 'P1')!;
    const L = postGeometry(p, post as never, T).length; // 2440 mm
    near(sw.find((i) => label(i.memberId) === 'P1')!.P, 0.114 * 0.14 * (L / 1000) * 5.0, 1e-9);
    near(sw.find((i) => label(i.memberId) === 'H1')!.w1, 0.076 * 0.235 * 5.0, 1e-9);
  });
});

describe('Units: loads entered in ft-in and lb give the right kN on members', () => {
  it('2250 lb at 1\'-0" from member A (members 1.2 m apart)', () => {
    const p = newProject();
    const g = p.levels[0]!;
    const b = addLevel(p, g.id, 'below');
    const A = addWall(p, b.id, { x: 0, y: 0 }, { x: 0, y: 2000 }, { bearing: true });
    const B = addWall(p, b.id, { x: 1200, y: 0 }, { x: 1200, y: 2000 }, { bearing: true });
    const s = addSurface(p, g.id, 'floor', rect(0, 0, 1200, 2000), { spanDirection: 0, framing: 'simple' });
    const P = parseQty('2250 lb', 'force');
    const x = parseLength(`1'-0"`, 'mm');
    if (!P.ok || !x.ok) throw new Error('parse');
    near(P.mm, 10.00849863, 1e-8); // kN
    near(x.mm, 304.8, 1e-12);
    p.loads.push({ id: newId('load'), levelId: g.id, pattern: 'L', label: 'imperial', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'point', memberId: null, surfaceId: s.id, at: { x: x.mm, y: 1000 }, x: 0, P: P.mm });
    const r = distribute(p, T, DENSITY).loads.find((q) => q.label === 'imperial')!;
    near(itemsOf(r.items, A.id)[0]!.P, (P.mm * (1200 - 304.8)) / 1200, 1e-12);
    near(itemsOf(r.items, B.id)[0]!.P, (P.mm * 304.8) / 1200, 1e-12);
  });
  it('40 psf over the Test M floor puts 3.830 kN/m on the beam; 150 plf on a member = 2.1891 kN/m', () => {
    const { p, floor, beamId } = testM();
    const q = parseQty('40 psf', 'pressure');
    const w = parseQty('150 plf', 'line');
    const M = parseQty('1000 lb-ft', 'moment');
    if (!q.ok || !w.ok || !M.ok) throw new Error('parse');
    near(q.mm, 1.915210, 1e-6);
    near(w.mm, 2.1890854, 1e-6);
    near(M.mm, 1.355818, 1e-6);
    p.loads.push(area({ surfaceId: floor.id, levelId: floor.levelId, pattern: 'L', q1: q.mm, label: 'psf' }));
    p.loads.push({ id: newId('load'), levelId: floor.levelId, pattern: 'D', label: 'plf', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'line', memberId: beamId, surfaceId: null, a: null, b: null, x1: 0, x2: 3600, w1: w.mm, w2: w.mm, parallel: null, across: 'joist-points' });
    const d = distribute(p, T, DENSITY);
    near(itemsOf(d.loads.find((r) => r.label === 'psf')!.items, beamId)[0]!.w1, q.mm * 2, 1e-12);
    near(itemsOf(d.loads.find((r) => r.label === "plf")!.items, beamId)[0]!.w1, 2.1890854, 1e-6);
    expect(parseQty('3 bananas', 'force').ok).toBe(false);
  });
});

describe('Review items 7 to 9', () => {
  it('7: a patch with corners on the surface edge gets no "outside" warning', () => {
    const { p, floor } = testM();
    p.loads.push(area({ surfaceId: floor.id, levelId: floor.levelId, pattern: 'L', polygon: rect(0, 0, 2000, 3600), q1: 1.0, label: 'edge patch' }));
    const r = distribute(p, T, DENSITY).loads.find((x) => x.label === 'edge patch')!;
    expect(r.warnings.join(' ')).not.toMatch(/outside/);
    expect(r.check!.ok).toBe(true);
    near(r.distributed.F, 7.2, 1e-9);
  });
  it('7: a patch that really sticks out still gets the warning', () => {
    const { p, floor } = testM();
    p.loads.push(area({ surfaceId: floor.id, levelId: floor.levelId, pattern: 'L', polygon: rect(3000, 3000, 2000, 2000), q1: 1.0, label: 'out patch' }));
    const r = distribute(p, T, DENSITY).loads.find((x) => x.label === 'out patch')!;
    expect(r.warnings.join(' ')).toMatch(/outside/);
  });
  it('8: Test M with a 0.6 m overhang, patch on the overhang only: beam −0.09 kN/m, flagged on load and member', () => {
    const { p, floor, beamId, wallC } = testM();
    floor.polygon = rect(0, 0, 4600, 3600);
    p.loads.push(area({ surfaceId: floor.id, levelId: floor.levelId, pattern: 'L', polygon: rect(4000, 0, 600, 3600), q1: 1.0, label: 'overhang' }));
    const d = distribute(p, T, DENSITY);
    const r = d.loads.find((x) => x.label === 'overhang')!;
    const up = itemsOf(r.items, beamId)[0]!;
    near(up.w1, -0.09, 1e-9);
    expect(up.uplift).toBe(true);
    near(itemsOf(r.items, wallC.id)[0]!.w1, 0.69, 1e-9);
    expect(r.warnings.join(' ')).toMatch(/uplift/);
    expect(d.memberWarnings.get(beamId)!.join(' ')).toMatch(/uplift.*overhang/);
    expect(r.check!.ok).toBe(true);
  });
  it('9: joist-point lines are checked against the line as drawn, moment within F × s/2', () => {
    const { p, floor } = testM();
    floor.joistSpacing = 406;
    p.loads.push({ id: newId('load'), levelId: floor.levelId, pattern: 'D', label: 'across', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'line', memberId: null, surfaceId: floor.id, a: { x: 1000, y: 300 }, b: { x: 1000, y: 3100 }, x1: 0, x2: 0, w1: 1.5, w2: 1.5, parallel: null, across: 'joist-points' });
    const r = distribute(p, T, DENSITY).loads.find((x) => x.label === 'across')!;
    near(r.applied.F, 1.5 * 2.8, 1e-12); // the line as drawn
    near(r.distributed.F, 1.5 * 2.8, 1e-9);
    expect(r.momentAllowance).toBeCloseTo((1.5 * 2.8 * 0.406) / 2, 12);
    expect(r.check!.ok).toBe(true);
    expect(r.check!.allowance).toMatch(/F × s\/2/);
  });
  it('9: spread lines are checked strictly against the line as drawn', () => {
    const { p, floor } = testM();
    floor.joistSpacing = 406;
    p.loads.push({ id: newId('load'), levelId: floor.levelId, pattern: 'D', label: 'spread', status: 'assumed', notes: '', source: { kind: 'manual' }, reviewedBasis: null, shape: 'line', memberId: null, surfaceId: floor.id, a: { x: 300, y: 1800 }, b: { x: 3700, y: 1800 }, x1: 0, x2: 0, w1: 2, w2: 2, parallel: { option: 'spread', n: 3 }, across: 'joist-points' });
    const r = distribute(p, T, DENSITY).loads.find((x) => x.label === 'spread')!;
    expect(r.momentAllowance).toBeUndefined();
    expect(r.check!.momentErr).toBeLessThanOrEqual(1e-4);
    expect(r.check!.ok).toBe(true);
  });
});

describe('Continuity note shows the real increase', () => {
  it('spans 2.0 + 3.0 m, 1 kPa: interior support carries 29.2% more if continuous (3.23 vs 2.50 kN/m)', () => {
    const p = newProject();
    const g = p.levels[0]!;
    const b = addLevel(p, g.id, 'below', 'Basement');
    addWall(p, b.id, { x: 0, y: 0 }, { x: 0, y: 3600 }, { bearing: true });
    addWall(p, b.id, { x: 5000, y: 0 }, { x: 5000, y: 3600 }, { bearing: true });
    const beam = addBeam(p, g.id, { x: 2000, y: 0 }, { x: 2000, y: 3600 }, T);
    const floor = addSurface(p, g.id, 'floor', rect(0, 0, 5000, 3600), { spanDirection: 0, framing: 'simple' });
    const w = distribute(p, T, DENSITY).surfaces[0]!.warnings;
    expect(w).toContain(`F1: if continuous, ${beam.label} would carry 29.2% more (3.23 vs 2.50 kN/m per 1 kPa uniform).`);
    // Same numbers from the continuous surface itself
    floor.framing = 'continuous';
    p.loads.push(area({ surfaceId: floor.id, levelId: g.id, pattern: 'L', q1: 1, label: 'unit' }));
    const r = distribute(p, T, DENSITY).loads.find((x) => x.label === 'unit')!;
    const it = itemsOf(r.items, beam.id)[0]!;
    // Two-span continuous, w = 1, L1 = 2, L2 = 3: M_B = w(L1³ + L2³)/(8(L1 + L2)) = 0.875; R_B = 2.5 + 0.875/2 + 0.875/3 = 3.2292
    near(it.w1, 2.5 + 0.875 / 2 + 0.875 / 3, 1e-9);
  });
});
