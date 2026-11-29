// Load templates (LOADS_SPEC section 4). Each asks for its inputs and stores them as the load's source.
// No template has a hidden default weight: a blank input creates no load.
import type { Load, Pattern, Project, Pt } from './types';
import { newId } from './edits';
import { loadBasis } from './distribute';

export type InputKind = 'kN' | 'kPa' | 'kN/m' | 'length' | 'pattern' | 'rect' | 'points' | 'line';

export interface TemplateInput {
  key: string;
  label: string;
  kind: InputKind;
}

export interface Rect {
  x: number;
  y: number;
  width: number; // along x, mm
  depth: number; // along y, mm
}

export type TemplateValues = Record<string, number | string | Rect | Pt[] | { a: Pt; b: Pt } | null>;

export interface Template {
  key: string;
  title: string;
  creates: string;
  /** 'surface' = on a floor or roof surface; 'surface-or-member' also allows a beam or wall. */
  target: 'surface' | 'surface-or-member';
  inputs: TemplateInput[];
}

const P: TemplateInput = { key: 'pattern', label: 'Load type', kind: 'pattern' };

export const TEMPLATES: Template[] = [
  { key: 'hot-tub', title: 'Hot tub', creates: 'Area patch: dead (shell) and live (water and people)', target: 'surface', inputs: [{ key: 'shell', label: 'Shell weight, dead', kind: 'kN' }, { key: 'contents', label: 'Water and people, live', kind: 'kN' }, { key: 'footprint', label: 'Footprint', kind: 'rect' }] },
  { key: 'bathtub', title: 'Bathtub', creates: 'Area patch', target: 'surface', inputs: [{ key: 'weight', label: 'Filled weight', kind: 'kN' }, P, { key: 'footprint', label: 'Footprint', kind: 'rect' }] },
  { key: 'piano', title: 'Piano', creates: 'Point loads, equal share per leg (assumed)', target: 'surface', inputs: [{ key: 'weight', label: 'Weight', kind: 'kN' }, P, { key: 'legs', label: 'Leg positions', kind: 'points' }] },
  { key: 'island', title: 'Stone countertop island', creates: 'Area patch, dead', target: 'surface', inputs: [{ key: 'q', label: 'Weight per m²', kind: 'kPa' }, { key: 'footprint', label: 'Footprint', kind: 'rect' }] },
  { key: 'water-heater', title: 'Water heater', creates: 'Area patch', target: 'surface', inputs: [{ key: 'weight', label: 'Filled weight', kind: 'kN' }, P, { key: 'footprint', label: 'Footprint', kind: 'rect' }] },
  { key: 'solar', title: 'Solar panels', creates: 'Area uniform over the roof, dead', target: 'surface', inputs: [{ key: 'q', label: 'Weight per m²', kind: 'kPa' }] },
  { key: 'green-roof', title: 'Green roof', creates: 'Area uniform, dead', target: 'surface', inputs: [{ key: 'q', label: 'Saturated weight per m²', kind: 'kPa' }] },
  { key: 'hvac', title: 'Rooftop HVAC unit', creates: 'Point loads, equal share per support (assumed), dead', target: 'surface', inputs: [{ key: 'weight', label: 'Weight', kind: 'kN' }, { key: 'supports', label: 'Support points', kind: 'points' }] },
  { key: 'tile', title: 'Heavy tile floor', creates: 'Area uniform, dead', target: 'surface', inputs: [{ key: 'q', label: 'Weight per m²', kind: 'kPa' }] },
  { key: 'bookshelf', title: 'Bookshelf wall', creates: 'Line load', target: 'surface-or-member', inputs: [{ key: 'w', label: 'Weight per m', kind: 'kN/m' }, P, { key: 'line', label: 'Line', kind: 'line' }] },
  { key: 'wall-above', title: 'Wall above', creates: 'Line load, dead: w = height × weight per m²', target: 'surface-or-member', inputs: [{ key: 'height', label: 'Wall height', kind: 'length' }, { key: 'q', label: 'Wall weight per m² of wall', kind: 'kPa' }, { key: 'line', label: 'Line', kind: 'line' }] },
];

const rectPoly = (r: Rect): Pt[] => [
  { x: r.x, y: r.y },
  { x: r.x + r.width, y: r.y },
  { x: r.x + r.width, y: r.y + r.depth },
  { x: r.x, y: r.y + r.depth },
];

export interface Target {
  levelId: string;
  surfaceId: string | null;
  /** For line templates on a beam or wall: x along the member, mm. */
  memberId?: string | null;
  x1?: number;
  x2?: number;
}

/** Build the loads a template creates. Throws with a plain message when an input is blank or invalid. */
export function applyTemplate(p: Project, key: string, v: TemplateValues, target: Target): Load[] {
  const t = TEMPLATES.find((x) => x.key === key);
  if (!t) throw new Error(`Unknown template ${key}.`);
  for (const i of t.inputs) {
    const x = v[i.key];
    if (x === null || x === undefined || x === '' || (typeof x === 'number' && !Number.isFinite(x))) throw new Error(`${t.title}: enter "${i.label}". Templates have no default values.`);
  }
  const num = (k: string) => v[k] as number;
  const pat = (v.pattern as Pattern | undefined) ?? 'D';
  const inputs: Record<string, number | string | null> = {};
  for (const [k, x] of Object.entries(v)) inputs[k] = typeof x === 'object' && x !== null ? JSON.stringify(x) : (x as number | string | null);
  const base = (pattern: Pattern, label: string) => ({
    id: newId('load'),
    levelId: target.levelId,
    pattern,
    label,
    status: 'assumed' as const,
    notes: '',
    source: { kind: 'template' as const, ref: key, inputs },
    reviewedBasis: null,
  });
  const needSurface = () => {
    if (!target.surfaceId) throw new Error(`${t.title}: pick the floor or roof surface it sits on.`);
    return target.surfaceId;
  };
  const patch = (pattern: Pattern, label: string, W: number, r: Rect): Load => {
    if (!(r.width > 0 && r.depth > 0)) throw new Error(`${t.title}: the footprint needs a width and a depth.`);
    const A = (r.width * r.depth) / 1e6;
    return { ...base(pattern, label), shape: 'area', surfaceId: needSurface(), polygon: rectPoly(r), q1: W / A, q2: null, varyDirection: null };
  };
  const points = (pattern: Pattern, label: string, W: number, pts: Pt[]): Load[] => {
    if (!pts.length) throw new Error(`${t.title}: enter at least one point.`);
    return pts.map((q, i) => ({ ...base(pattern, `${label} ${i + 1}/${pts.length}`), shape: 'point' as const, memberId: null, surfaceId: needSurface(), at: q, x: 0, P: W / pts.length }));
  };
  const line = (pattern: Pattern, label: string, w: number): Load => {
    if (target.memberId) {
      return { ...base(pattern, label), shape: 'line', memberId: target.memberId, surfaceId: null, a: null, b: null, x1: target.x1 ?? 0, x2: target.x2 ?? 0, w1: w, w2: w, parallel: null, across: 'joist-points' };
    }
    const ln = v.line as { a: Pt; b: Pt };
    return { ...base(pattern, label), shape: 'line', memberId: null, surfaceId: needSurface(), a: ln.a, b: ln.b, x1: 0, x2: 0, w1: w, w2: w, parallel: null, across: 'joist-points' };
  };
  const whole = (label: string, q: number): Load => ({ ...base('D', label), shape: 'area', surfaceId: needSurface(), polygon: null, q1: q, q2: null, varyDirection: null });
  let out: Load[];
  switch (key) {
    case 'hot-tub':
      out = [patch('D', 'Hot tub shell', num('shell'), v.footprint as Rect), patch('L', 'Hot tub water and people', num('contents'), v.footprint as Rect)];
      break;
    case 'bathtub':
      out = [patch(pat, 'Bathtub', num('weight'), v.footprint as Rect)];
      break;
    case 'piano':
      out = points(pat, 'Piano leg', num('weight'), v.legs as Pt[]);
      break;
    case 'island': {
      const r = v.footprint as Rect;
      out = [patch('D', 'Stone island', (num('q') * r.width * r.depth) / 1e6, r)];
      break;
    }
    case 'water-heater':
      out = [patch(pat, 'Water heater', num('weight'), v.footprint as Rect)];
      break;
    case 'solar':
      out = [whole('Solar panels', num('q'))];
      break;
    case 'green-roof':
      out = [whole('Green roof', num('q'))];
      break;
    case 'hvac':
      out = points('D', 'HVAC support', num('weight'), v.supports as Pt[]);
      break;
    case 'tile':
      out = [whole('Heavy tile floor', num('q'))];
      break;
    case 'bookshelf':
      out = [line(pat, 'Bookshelf wall', num('w'))];
      break;
    case 'wall-above':
      out = [line('D', 'Wall above', (num('height') / 1000) * num('q'))];
      break;
    default:
      throw new Error(`Unknown template ${key}.`);
  }
  for (const l of out) l.reviewedBasis = loadBasis(p, l);
  return out;
}
