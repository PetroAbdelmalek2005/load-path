// Gable roof template: ridge, rafters on both slopes, and (for a structural ridge) a ridge beam.
// Geometry and gravity loads only. Thrust is not checked (DECISIONS.md 2026-11-29).
import type { Beam, Project, Rafter, RidgeType, SectionRef, Surface } from './types';
import { levelOf } from './geometry';
import { newId, nextLabel } from './edits';

export interface GableInputs {
  ridgeType: RidgeType | null;
  rafter: SectionRef;
  spacing: number | null;
  ridgeBeam: SectionRef | null;
}

export function applyGable(p: Project, surfaceId: string, g: GableInputs): void {
  const s = p.elements.find((e): e is Surface => e.id === surfaceId && e.kind === 'surface');
  if (!s || s.role !== 'roof') throw new Error('Pick a roof surface.');
  if (!g.ridgeType) throw new Error('Choose the ridge type. There is no default.');
  if (!g.spacing || !(g.spacing > 0)) throw new Error('Enter the rafter spacing.');
  if (!(s.pitch && s.pitch > 0 && s.pitch < 80)) throw new Error('Set the roof pitch (degrees) first.');
  if (g.ridgeType === 'ridge-beam' && !g.ridgeBeam) throw new Error('Enter the ridge beam section.');
  const rd = s.ridgeDirection ?? 0;
  const r = (rd * Math.PI) / 180;
  const along = { x: Math.cos(r), y: Math.sin(r) };
  const across = { x: -Math.sin(r), y: Math.cos(r) };
  const A = s.polygon.map((q) => q.x * along.x + q.y * along.y);
  const C = s.polygon.map((q) => q.x * across.x + q.y * across.y);
  const a0 = Math.min(...A);
  const a1 = Math.max(...A);
  const c0 = Math.min(...C);
  const c1 = Math.max(...C);
  const rect = s.polygon.length === 4 && s.polygon.every((q) => [a0, a1].some((v) => Math.abs(q.x * along.x + q.y * along.y - v) < 1) && [c0, c1].some((v) => Math.abs(q.x * across.x + q.y * across.y - v) < 1));
  if (!rect) throw new Error('The gable template needs a rectangular roof surface with sides parallel and perpendicular to the ridge.');
  const pt = (a: number, c: number) => ({ x: a * along.x + c * across.x, y: a * along.y + c * across.y });
  const lvl = levelOf(p, s.levelId);
  const eave = lvl.elevation + lvl.wallHeight;
  const cm = (c0 + c1) / 2;
  const rise = ((c1 - c0) / 2) * Math.tan((s.pitch * Math.PI) / 180);
  // Replace earlier rafters and ridge beam of this roof.
  const old = new Set(p.elements.filter((e) => (e.kind === 'rafter' && e.surfaceId === s.id) || (e.kind === 'beam' && e.role === 'ridge' && e.notes.includes(s.id))).map((e) => e.id));
  p.elements = p.elements.filter((e) => !old.has(e.id));
  s.ridgeType = g.ridgeType;
  s.spanDirection = (rd + 90) % 360;
  for (let a = a0; a <= a1 + 1e-6; a += g.spacing) {
    for (const c of [c0, c1]) {
      const raf: Rafter = {
        id: newId('rafter'),
        kind: 'rafter',
        levelId: s.levelId,
        label: nextLabel(p, 'rafter'),
        status: 'assumed',
        lifecycle: s.lifecycle,
        notes: `Gable template on ${s.label}.`,
        a: pt(a, c),
        b: pt(a, cm),
        elevA: eave,
        elevB: eave + rise,
        section: { ...g.rafter },
        spacing: g.spacing,
        surfaceId: s.id,
      };
      p.elements.push(raf);
    }
  }
  if (g.ridgeType === 'ridge-beam') {
    const b: Beam = {
      id: newId('beam'),
      kind: 'beam',
      role: 'ridge',
      levelId: s.levelId,
      label: nextLabel(p, 'ridge'),
      status: 'assumed',
      lifecycle: s.lifecycle,
      notes: `Structural ridge beam of ${s.label} (${s.id}). Needs supports at its ends (posts) in Milestone 4.`,
      a: pt(a0, cm),
      b: pt(a1, cm),
      section: { ...g.ridgeBeam! },
      elevationMode: 'custom',
      topElevation: eave + rise,
      bearingA: null,
      bearingB: null,
      openingId: null,
      carries: 'roof',
    };
    p.elements.push(b);
  }
}
