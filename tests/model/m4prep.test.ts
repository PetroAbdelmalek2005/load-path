// M4 preparation (Baher, 2026-11-29): framing envelope, older files, Part 9 width, drift note, deck SLS.
import { describe, expect, it } from 'vitest';
import { addBeam, addLevel, addSurface, addWall, newProject } from '../../src/model/edits';
import { distribute } from '../../src/model/distribute';
import { generatedLoads } from '../../src/model/generated';
import { parseFile, serialize } from '../../src/model/persist';
import { sectionTables } from '../../src/model/codeValues';
import { listEntries } from '../../src/model/codeValues';
import { runMember } from '../../src/engine/runMember';
import { cv, member, sup, udl } from '../helpers';
import type { Pt, Surface } from '../../src/model/types';

const T = sectionTables();
const rect = (x: number, y: number, w: number, d: number): Pt[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + d },
  { x, y: y + d },
];
const near = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));

function testM(framing?: Surface['framing']) {
  const p = newProject();
  const g = p.levels[0]!;
  const b = addLevel(p, g.id, 'below', 'Basement');
  const A = addWall(p, b.id, { x: 0, y: 0 }, { x: 0, y: 3600 }, { bearing: true });
  const C = addWall(p, b.id, { x: 4000, y: 0 }, { x: 4000, y: 3600 }, { bearing: true });
  const beam = addBeam(p, g.id, { x: 2000, y: 0 }, { x: 2000, y: 3600 }, T);
  const floor = addSurface(p, g.id, 'floor', rect(0, 0, 4000, 3600), { spanDirection: 0, ...(framing ? { framing } : {}) });
  p.loadSettings.deadFloor = { value: 0.5, source: 'TEST DATA', verified: false };
  return { p, A, C, beam, floor };
}
const line = (items: { memberId: string; pattern: string; shape: string; w1: number; view: boolean; method: string }[], id: string, pat = 'D') =>
  items.filter((i) => i.memberId === id && i.pattern === pat && i.shape === 'line' && !i.view && i.method !== 'self-weight');

describe('Framing: envelope by default', () => {
  it('Test M floor, framing unset: beam D = max(1.0, 1.25) = 1.25, walls max(0.5, 0.375) = 0.5; check on the simple track', () => {
    const { p, A, C, beam, floor } = testM();
    expect(floor.framing).toBeUndefined();
    const r = distribute(p, T, 5).loads.find((x) => x.loadId === `gen:${floor.id}:D`)!;
    near(line(r.items, beam.id)[0]!.w1, 1.25);
    near(line(r.items, A.id)[0]!.w1, 0.5);
    near(line(r.items, C.id)[0]!.w1, 0.5);
    near(line(r.eqItems!, beam.id)[0]!.w1, 1.0);
    expect(r.check!.ok).toBe(true);
    near(r.distributed.F, 7.2);
  });
  it('two-span rafter over W: roof 6.0 m wide spanning 3.0 m each way, D 1.0 kPa → W gets 3.75 kN/m (continuous governs)', () => {
    const p = newProject();
    const g = p.levels[0]!;
    const walls = [0, 3000, 6000].map((x) => addWall(p, g.id, { x, y: 0 }, { x, y: 4000 }, { bearing: true }));
    const roof = addSurface(p, g.id, 'roof', rect(0, 0, 6000, 4000), { spanDirection: 0 });
    void roof;
    p.loadSettings.deadRoof = { value: 1.0, source: 'TEST DATA', verified: false };
    const r = distribute(p, T, 5).loads.find((x) => x.loadId.endsWith(':D') && x.generated)!;
    near(line(r.items, walls[1]!.id)[0]!.w1, 3.75);
    near(line(r.items, walls[0]!.id)[0]!.w1, 1.5);
  });
});

describe('Older files (option a)', () => {
  it('format 2 "simple" becomes unset (envelope) with a notice; "continuous" is kept', () => {
    const { p } = testM('simple');
    const s2 = addSurface(p, p.levels[0]!.id, 'floor', rect(5000, 0, 2000, 2000), { framing: 'continuous' });
    const f = JSON.parse(serialize(p, 'unconfirmed'));
    f.schemaVersion = 2;
    for (const e of f.project.elements) {
      if (e.kind === 'surface') {
        e.joistContinuity = e.framing;
        delete e.framing;
      }
    }
    const r = parseFile(JSON.stringify(f));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const surfs = r.file.project.elements.filter((e): e is Surface => e.kind === 'surface');
    expect(surfs.find((x) => x.label === 'F1')!.framing).toBeUndefined();
    expect(surfs.find((x) => x.id === s2.id)!.framing).toBe('continuous');
    expect(r.notice).toMatch(/F1 was simple from an older file; now envelope\. Re-select simple if you meant it\./);
  });
});

describe('Code value shape', () => {
  it('part9MinBearing is { beams, joists }, both blank, with refs', () => {
    const e = listEntries().get('sawnLumber.part9MinBearing')!;
    expect(e.value).toEqual({ beams: null, joists: null });
    expect(e.source.ref).toMatch(/beams: 9\.23\.8\.1/);
  });
});

describe('Part 9 Cb uses the whole connected roof', () => {
  function roofs(widths: number[]) {
    const p = newProject();
    p.loadSettings.municipality = 'Mississauga';
    let y = 0;
    const out: Surface[] = [];
    for (const w of widths) {
      out.push(addSurface(p, p.levels[0]!.id, 'roof', rect(0, y, 10000, w), { pitch: 20, ridgeDirection: 0, snowCbRule: 'part9' }));
      y += w;
    }
    return { p, out };
  }
  it('one 4.0 m roof: Cb 0.45 with "Cb 0.45 used: confirm roof width"', () => {
    const { p, out } = roofs([4000]);
    const d = distribute(p, T, 5);
    expect(d.surfaces[0]!.warnings.join(' ')).toMatch(/Cb 0\.45 used: confirm roof width/);
    const S = generatedLoads(p).find((g) => g.load.id === `gen:${out[0]!.id}:S`)!;
    expect(S.trace[0]!.formula).toMatch(/Cb = 0\.45/);
  });
  it('two touching 4.0 m roofs (8.0 m connected): Cb 0.55, no note', () => {
    const { p, out } = roofs([4000, 4000]);
    const S = generatedLoads(p).find((g) => g.load.id === `gen:${out[0]!.id}:S`)!;
    expect(S.trace[0]!.formula).toMatch(/Cb = 0\.55/);
    expect(distribute(p, T, 5).surfaces.flatMap((s) => s.warnings).join(' ')).not.toMatch(/Cb 0\.45 used/);
  });
  it('Part 9 snow is tagged "no Is"', () => {
    const { p, out } = roofs([8000]);
    const S = generatedLoads(p).find((g) => g.load.id === `gen:${out[0]!.id}:S`)!;
    expect(S.load.noImportance).toBe(true);
  });
});

describe('Drift and sliding snow open item', () => {
  it('a lower roof next to a higher roof gets the note', () => {
    const p = newProject();
    const g = p.levels[0]!;
    const up = addLevel(p, g.id, 'above', 'Upper');
    const low = addSurface(p, g.id, 'roof', rect(0, 0, 4000, 4000), { pitch: 0 });
    addSurface(p, up.id, 'roof', rect(4000, 0, 6000, 4000), { pitch: 0 });
    const d = distribute(p, T, 5);
    expect(d.surfaces.find((s) => s.surfaceId === low.id)!.warnings.join(' ')).toMatch(/drift and sliding snow not checked/);
  });
});

describe('Deck SLS rule', () => {
  function deck(occ: 'deckPart4' | 'deckPart9') {
    const p = newProject();
    p.loadSettings.climateOverride = { Ss: { value: 7.0, source: 'TEST DATA', verified: false }, Sr: { value: 0.4, source: 'TEST DATA', verified: false } };
    const s = addSurface(p, p.levels[0]!.id, 'floor', rect(0, 0, 6000, 5000), { occupancy: occ });
    return generatedLoads(p).find((g) => g.load.id === `gen:${s.id}:L`)!;
  }
  it('Part 4 deck: strength max(4.8, S·Is_ULS) = 6.0; deflection max(4.8, S·Is_SLS) = 5.4 (scale 0.9)', () => {
    const L = deck('deckPart4'); // S = 7.0 × 0.8 + 0.4 = 6.0
    near(L.load.q1!, 6.0);
    near(L.load.slsScale!, 0.9);
  });
  it('Part 9 deck: max(1.9, Part 9 S) for both: 0.55 × 7.0 + 0.4 = 4.25, scale 1', () => {
    const L = deck('deckPart9');
    near(L.load.q1!, 4.25);
    near(L.load.slsScale ?? 1, 1);
  });
  it('engine: a live load with slsScale 0.5 halves the deflection, not the moment', () => {
    const a = runMember(member(4, [sup('A', 0), sup('B', 4)], [udl('L', 2, 0, 4)], { includeSelfWeight: false }), cv);
    const b = runMember(member(4, [sup('A', 0), sup('B', 4)], [{ ...udl('L', 2, 0, 4), slsScale: 0.5 }], { includeSelfWeight: false }), cv);
    near(b.checks.deflectionLiveSnow[0]!.demand!.value, 0.5 * a.checks.deflectionLiveSnow[0]!.demand!.value);
    near(b.checks.bending.demand!.value, a.checks.bending.demand!.value);
  });
});
