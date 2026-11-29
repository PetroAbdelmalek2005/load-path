// Distribution of loads to members (LOADS_SPEC section 5, DECISIONS.md 2026-11-29).
// Surfaces span one way. Each strip along the span is treated as simple spans between adjacent supports
// (lever rule / strip statics), so force and moment are conserved. Overhangs act as cantilevers of the end span.
import { framingOf, type AreaLoad, type Element, type Load, type LineLoadM, type Opening, type Pattern, type Project, type Pt, type Surface, type Wall } from './types';
import { dist, openingEnds, pointInPolygon, sortedLevels, type SectionTable } from './geometry';
import { generatedLoads, type GeneratedLoad } from './generated';
import { entry, FIRST_JOIST_OFFSET, MIN_JOISTS_SMEARED } from './loadValues';
import { buildMesh, solveLoadSet } from '../engine/solver/beam';
import { postGeometry } from './geometry';

export type Method = 'strip-statics' | 'lever' | 'joist-points' | 'smeared-line' | 'parallel-line' | 'direct' | 'self-weight' | 'typical-rafter';

export interface DistItem {
  memberId: string;
  pattern: Pattern;
  shape: 'line' | 'point' | 'moment';
  /** Along the member from its start point, mm. Line: x1 < x2. */
  x1: number;
  x2: number;
  w1: number; // kN/m
  w2: number;
  x: number;
  P: number; // kN
  M: number; // kN·m
  loadId: string;
  loadLabel: string;
  surfaceId: string | null;
  method: Method;
  /** True for per-member views of a load already counted elsewhere (typical rafter). Not part of the totals check. */
  view: boolean;
  /** Upward on the member. Shown as its own item, never netted against gravity loads. */
  uplift: boolean;
  /** Snow from a Part 9 roof: no importance factor at ULS or SLS (Baher Q5, 2026-11-29). */
  noIs?: boolean;
  /** Deck live load from snow: the SLS value is this × the ULS value (see generated.ts). */
  slsScale?: number;
  /** Envelope surfaces: which joist framing gave this item. */
  framing?: 'simple' | 'continuous';
}

export interface DistributeOptions {
  /** 'as-set': each surface's own setting (unset = envelope). 'simple': every surface simple (the M4 equilibrium track). */
  framing?: 'as-set' | 'simple';
  /** Generated self-weight. Default on. */
  selfWeight?: { beams?: boolean; posts?: boolean };
  /**
   * M4: keep the parts of a strip that press down on a support apart from the parts that lift it (an overhang beyond
   * the next support). Each becomes its own item, so dead load that causes uplift can be factored on its own.
   * Off by default (M3 behaviour: one net item per support).
   */
  splitSign?: boolean;
}

export interface Totals {
  F: number; // kN
  Mx: number; // kN·m about the x axis through the origin: Σ F·y
  My: number; // kN·m: Σ F·x
}

export interface LoadResult {
  loadId: string;
  label: string;
  pattern: Pattern;
  generated: boolean;
  blocked: string | null;
  items: DistItem[];
  applied: Totals;
  distributed: Totals;
  check: { ok: boolean; forceErr: number; momentErr: number; allowance?: string } | null;
  /** Absolute moment allowance (kN·m) where lumping to joists moves the load by design. */
  momentAllowance?: number;
  momentAllowanceNote?: string;
  warnings: string[];
  needsReview: boolean;
  unverified: string[];
  /** Envelope framing: the items are, per member, the larger of simple and continuous. The check runs on the simple items. */
  envelope?: boolean;
}

export interface SupportInfo {
  memberId: string;
  label: string;
  kind: 'wall' | 'header' | 'beam';
  u: number;
  v0: number;
  v1: number;
}

export interface SurfaceInfo {
  surfaceId: string;
  label: string;
  supports: SupportInfo[];
  warnings: string[];
  errors: string[];
}

export interface Distribution {
  loads: LoadResult[];
  surfaces: SurfaceInfo[];
  byMember: Map<string, DistItem[]>;
  /** Plain-language warnings per member, e.g. uplift. */
  memberWarnings: Map<string, string[]>;
  generated: GeneratedLoad[];
}

export const CHECK_TOL = 1e-4; // 0.01 %
const PERP_SIN = Math.sin((5 * Math.PI) / 180);
const EDGE_TOL = 150; // mm: an edge further than this beyond the outermost support is reported

// ---------- Frames ----------

interface Frame {
  u: Pt;
  v: Pt;
}
const frame = (deg: number): Frame => {
  const r = (deg * Math.PI) / 180;
  return { u: { x: Math.cos(r), y: Math.sin(r) }, v: { x: -Math.sin(r), y: Math.cos(r) } };
};
const toUV = (f: Frame, p: Pt) => ({ x: p.x * f.u.x + p.y * f.u.y, y: p.x * f.v.x + p.y * f.v.y }); // x = u, y = v
const fromUV = (f: Frame, u: number, v: number): Pt => ({ x: u * f.u.x + v * f.v.x, y: u * f.u.y + v * f.v.y });

/** u-intervals where a polygon (in uv) crosses the line v = const. */
function scan(poly: Pt[], v: number): [number, number][] {
  const xs: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if ((a.y <= v && v < b.y) || (b.y <= v && v < a.y)) xs.push(a.x + ((v - a.y) * (b.x - a.x)) / (b.y - a.y));
  }
  xs.sort((p, q) => p - q);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i]!, xs[i + 1]!]);
  return out;
}

function intersect(a: [number, number][], b: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [a0, a1] of a) for (const [b0, b1] of b) {
    const lo = Math.max(a0, b0);
    const hi = Math.min(a1, b1);
    if (hi > lo) out.push([lo, hi]);
  }
  return out;
}

const isOblique = (poly: Pt[]) =>
  poly.some((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    return Math.abs(p.x - q.x) > 1e-6 && Math.abs(p.y - q.y) > 1e-6;
  });

// ---------- Supports ----------

interface Seg {
  member: Element & { a: Pt; b: Pt };
  kind: 'wall' | 'header' | 'beam';
  u: number;
  v0: number;
  v1: number;
}

function memberX(m: { a: Pt; b: Pt }, p: Pt): number {
  const L = dist(m.a, m.b);
  return ((p.x - m.a.x) * (m.b.x - m.a.x) + (p.y - m.a.y) * (m.b.y - m.a.y)) / L;
}

function findSupports(p: Project, s: Surface, f: Frame): { segs: Seg[]; supportLevel: string | null; warnings: string[] } {
  const levels = sortedLevels(p);
  const idx = levels.findIndex((l) => l.id === s.levelId);
  const supportLevel = s.role === 'roof' ? s.levelId : idx > 0 ? levels[idx - 1]!.id : null;
  const segs: Seg[] = [];
  const warnings: string[] = [];
  const perp = (a: Pt, b: Pt) => {
    const L = dist(a, b);
    return L > 0 && Math.abs(((b.x - a.x) * f.u.x + (b.y - a.y) * f.u.y) / L) <= PERP_SIN;
  };
  const add = (member: Seg['member'], kind: Seg['kind'], a: Pt, b: Pt) => {
    const A = toUV(f, a);
    const B = toUV(f, b);
    segs.push({ member, kind, u: (A.x + B.x) / 2, v0: Math.min(A.y, B.y), v1: Math.max(A.y, B.y) });
  };
  for (const e of p.elements) {
    if (e.kind === 'wall' && e.levelId === supportLevel && (e.bearing || e.foundation) && perp(e.a, e.b)) {
      const L = dist(e.a, e.b);
      const at = (t: number) => ({ x: e.a.x + ((e.b.x - e.a.x) * t) / L, y: e.a.y + ((e.b.y - e.a.y) * t) / L });
      const ops = p.elements.filter((o): o is Opening => o.kind === 'opening' && o.wallId === e.id).sort((x, y) => x.offset - y.offset);
      let s0 = 0;
      for (const o of ops) {
        if (o.offset > s0) add(e, 'wall', at(s0), at(o.offset));
        s0 = Math.max(s0, o.offset + o.width);
      }
      if (s0 < L) add(e, 'wall', at(s0), at(L));
    }
    if (e.kind === 'beam' && e.role === 'header' && e.levelId === supportLevel && e.openingId && perp(e.a, e.b)) {
      const o = p.elements.find((x): x is Opening => x.id === e.openingId && x.kind === 'opening');
      const w = o && p.elements.find((x): x is Wall => x.id === o.wallId && x.kind === 'wall');
      if (o && w && (w.bearing || w.foundation)) {
        const { s: a, e: b } = openingEnds(w, o);
        add(e, 'header', a, b);
      }
    }
    if (e.kind === 'beam' && e.role !== 'header' && e.levelId === s.levelId && perp(e.a, e.b)) {
      if ((s.role === 'floor' && e.carries === 'floor') || (s.role === 'roof' && e.carries === 'roof')) add(e, 'beam', e.a, e.b);
    }
  }
  // Keep supports that lie within the surface's extent (with a tolerance for walls drawn under the edge).
  const poly = s.polygon.map((q) => toUV(f, q));
  const uMin = Math.min(...poly.map((q) => q.x)) - 200;
  const uMax = Math.max(...poly.map((q) => q.x)) + 200;
  const vMin = Math.min(...poly.map((q) => q.y));
  const vMax = Math.max(...poly.map((q) => q.y));
  const kept = segs.filter((g) => g.u >= uMin && g.u <= uMax && g.v1 > vMin && g.v0 < vMax);
  // Non-bearing walls under the surface, away from its edges (answer 5).
  if (supportLevel) {
    for (const e of p.elements) {
      if (e.kind !== 'wall' || e.levelId !== supportLevel || e.bearing || e.foundation) continue;
      const mid = toUV(f, { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 });
      const inside = scan(poly, mid.y).some(([a, b]) => mid.x > a + 300 && mid.x < b - 300);
      if (inside) warnings.push(`Wall ${e.label} is non-bearing but sits under ${s.label} away from its supported edges. It gets no load. Check its bearing flag.`);
    }
  }
  return { segs: kept, supportLevel, warnings };
}

// ---------- Statics along a strip ----------

/**
 * Reactions from a linear load q (per mm of u) over [ua, ub] on simple spans between supports at us (sorted).
 * Adds ∫q·lever du to out[i] (same units as q × mm). Returns ∫q du when no support takes it.
 */
function leverLine(us: number[], ua: number, ub: number, qa: number, qb: number, out: number[]): number {
  if (ub - ua < 1e-9) return 0;
  const n = us.length;
  const q = (u: number) => qa + ((qb - qa) * (u - ua)) / (ub - ua);
  if (n === 0) return ((qa + qb) / 2) * (ub - ua);
  if (n === 1) {
    out[0]! += ((qa + qb) / 2) * (ub - ua);
    return 0;
  }
  const cuts = [ua, ...us.filter((x) => x > ua && x < ub), ub];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const s = cuts[k]!;
    const e = cuts[k + 1]!;
    const m = (s + e) / 2;
    let i = us.findIndex((x, j) => j + 1 < n && m >= x && m <= us[j + 1]!);
    if (i < 0) i = m < us[0]! ? 0 : n - 2;
    const u0 = us[i]!;
    const u1 = us[i + 1]!;
    const L = u1 - u0;
    const simpson = (g: (u: number) => number) => ((e - s) / 6) * (q(s) * g(s) + 4 * q(m) * g(m) + q(e) * g(e));
    out[i]! += simpson((u) => (u1 - u) / L);
    out[i + 1]! += simpson((u) => (u - u0) / L);
  }
  return 0;
}
// Units: area load q in kPa (kN/m²) integrated over u in mm gives kN/m² × mm = 0.001 kN/m: divide by 1000 for kN/m.

function leverPoint(us: number[], u: number, P: number, out: number[]): number {
  const n = us.length;
  if (n === 0) return P;
  if (n === 1) {
    out[0]! += P;
    return 0;
  }
  let i = us.findIndex((x, j) => j + 1 < n && u >= x && u <= us[j + 1]!);
  if (i < 0) i = u < us[0]! ? 0 : n - 2;
  const L = us[i + 1]! - us[i]!;
  out[i]! += (P * (us[i + 1]! - u)) / L;
  out[i + 1]! += (P * (u - us[i]!)) / L;
  return 0;
}

// ---------- Continuous joists: solve the strip as a continuous beam on its supports ----------

type LineFn = (us: number[], ua: number, ub: number, qa: number, qb: number, out: number[]) => number;
type PointFn = (us: number[], u: number, P: number, out: number[]) => number;

/** Continuous strip, linear load: reactions by the engine's beam solver (pins at every support). */
function contLine(us: number[], ua: number, ub: number, qa: number, qb: number, out: number[]): number {
  if (us.length < 2 || ub - ua < 1e-9) return leverLine(us, ua, ub, qa, qb, out);
  const x0 = Math.min(ua, us[0]!);
  const x1 = Math.max(ub, us[us.length - 1]!);
  const supports = us.map((u, i) => ({ id: `s${i}`, x: (u - x0) / 1000, type: 'pin' as const, bearingLength: null }));
  const load = { id: 'q', pattern: 'D' as const, label: 'strip', shape: 'line' as const, x1: (ua - x0) / 1000, x2: (ub - x0) / 1000, w1: qa, w2: qb };
  const mesh = buildMesh((x1 - x0) / 1000, supports, [load.x1, load.x2], 1000, 1);
  const r = solveLoadSet(mesh, [load]);
  r.reactions.forEach((rx, i) => (out[i]! += rx.V * 1000)); // q × m → q × mm, as leverLine
  return 0;
}

function contPoint(us: number[], u: number, P: number, out: number[]): number {
  if (us.length < 2) return leverPoint(us, u, P, out);
  const x0 = Math.min(u, us[0]!);
  const x1 = Math.max(u, us[us.length - 1]!);
  const supports = us.map((x, i) => ({ id: `s${i}`, x: (x - x0) / 1000, type: 'pin' as const, bearingLength: null }));
  const load = { id: 'P', pattern: 'D' as const, label: 'strip', shape: 'point' as const, x: (u - x0) / 1000, P };
  const mesh = buildMesh((x1 - x0) / 1000, supports, [load.x], 1000, 1);
  solveLoadSet(mesh, [load]).reactions.forEach((rx, i) => (out[i]! += rx.V));
  return 0;
}

/** Strip line load, cut at the supports; each piece's reaction goes to pos or neg by its sign. Totals are unchanged. */
function lineSplit(fn: LineFn, us: number[], ua: number, ub: number, qa: number, qb: number, pos: number[], neg: number[]): number {
  if (ub - ua < 1e-9) return 0;
  const q = (u: number) => qa + ((qb - qa) * (u - ua)) / (ub - ua);
  const cuts = [ua, ...us.filter((x) => x > ua + 1e-9 && x < ub - 1e-9), ub];
  let lost = 0;
  for (let k = 0; k + 1 < cuts.length; k++) {
    const tmp = us.map(() => 0);
    lost += fn(us, cuts[k]!, cuts[k + 1]!, q(cuts[k]!), q(cuts[k + 1]!), tmp);
    tmp.forEach((v, i) => ((v >= 0 ? pos : neg)[i]! += v));
  }
  return lost;
}

const strip = (s: Surface): { line: LineFn; point: PointFn } => (s.joistContinuity === 'continuous' ? { line: contLine, point: contPoint } : { line: leverLine, point: leverPoint });

/** The same surface map with one surface's joists set to simple or continuous. */
function withFraming(surfaces: SurfMap, id: string, framing: 'simple' | 'continuous'): SurfMap {
  const S = surfaces.get(id)!;
  const m: SurfMap = new Map(surfaces);
  m.set(id, { ...S, s: { ...S.s, joistContinuity: framing } });
  return m;
}

/**
 * Envelope of simple and continuous framing (M4, Baher 2026-11-29). Live and snow, per member: the downward items
 * of whichever framing gives the larger downward total, and the uplift items of whichever gives the larger uplift.
 * Dead load (never patterned), per member: all items of the framing with the larger net downward load.
 * Conservative for gravity: the sum can exceed the applied load.
 */
export function envelopeItems(simple: DistItem[], cont: DistItem[]): DistItem[] {
  const force = (it: DistItem) => (it.shape === 'point' ? it.P : it.shape === 'line' ? (((it.w1 + it.w2) / 2) * (it.x2 - it.x1)) / 1000 : 0);
  const ids = [...new Set([...simple, ...cont].map((i) => i.memberId))];
  const out: DistItem[] = [];
  const pick = (a: DistItem[], b: DistItem[], fa: number, fb: number) => {
    if (fb > fa * (1 + 1e-9) + 1e-12) out.push(...b.map((i) => ({ ...i, framing: 'continuous' as const })));
    else out.push(...a.map((i) => ({ ...i, framing: 'simple' as const })));
  };
  for (const id of ids) {
    const a = simple.filter((i) => i.memberId === id && !i.view);
    const b = cont.filter((i) => i.memberId === id && !i.view);
    const net = (xs: DistItem[]) => xs.reduce((t, i) => t + force(i), 0);
    if ((a[0] ?? b[0])?.pattern === 'D') {
      // Dead load is never patterned: one framing for the member, the one with the larger net downward load.
      pick(a, b, net(a), net(b));
      continue;
    }
    for (const up of [false, true]) {
      const au = a.filter((i) => i.uplift === up);
      const bu = b.filter((i) => i.uplift === up);
      pick(au, bu, Math.abs(net(au)), Math.abs(net(bu)));
    }
  }
  return out;
}

// ---------- Exact polygon integrals (independent check) ----------

/** ∫q dA, ∫q·x dA, ∫q·y dA over a polygon for q linear in plan. Exact (fan triangulation, edge-midpoint rule). */
function polygonTotals(poly: Pt[], q: (p: Pt) => number): Totals {
  let F = 0;
  let Mx = 0;
  let My = 0;
  const o = poly[0]!;
  for (let i = 1; i + 1 < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[i + 1]!;
    const A = ((a.x - o.x) * (b.y - o.y) - (b.x - o.x) * (a.y - o.y)) / 2; // signed mm²
    const mids = [
      { x: (o.x + a.x) / 2, y: (o.y + a.y) / 2 },
      { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      { x: (b.x + o.x) / 2, y: (b.y + o.y) / 2 },
    ];
    F += (A * mids.reduce((s, m) => s + q(m), 0)) / 3;
    My += (A * mids.reduce((s, m) => s + q(m) * m.x, 0)) / 3;
    Mx += (A * mids.reduce((s, m) => s + q(m) * m.y, 0)) / 3;
  }
  const sign = F < 0 ? -1 : 1; // polygon orientation
  // kPa × mm² × 1e-6 = kN; kPa × mm³ × 1e-9 = kN·m
  return { F: sign * F * 1e-6, Mx: sign * Mx * 1e-9, My: sign * My * 1e-9 };
}

function itemTotals(items: DistItem[], members: Map<string, { a: Pt; b: Pt }>): Totals {
  let F = 0;
  let Mx = 0;
  let My = 0;
  for (const it of items) {
    if (it.view) continue;
    const m = members.get(it.memberId)!;
    const L = dist(m.a, m.b);
    const at = (x: number) => (L === 0 ? m.a : { x: m.a.x + ((m.b.x - m.a.x) * x) / L, y: m.a.y + ((m.b.y - m.a.y) * x) / L });
    if (it.shape === 'point') {
      const p = at(it.x);
      F += it.P;
      Mx += (it.P * p.y) / 1000;
      My += (it.P * p.x) / 1000;
    } else if (it.shape === 'line') {
      const len = (it.x2 - it.x1) / 1000;
      const p1 = at(it.x1);
      const p2 = at(it.x2);
      const pm = at((it.x1 + it.x2) / 2);
      const wm = (it.w1 + it.w2) / 2;
      F += wm * len;
      Mx += ((len / 6) * (it.w1 * p1.y + 4 * wm * pm.y + it.w2 * p2.y)) / 1000;
      My += ((len / 6) * (it.w1 * p1.x + 4 * wm * pm.x + it.w2 * p2.x)) / 1000;
    }
  }
  return { F, Mx, My };
}

// ---------- Fingerprints for "needs review" ----------

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Geometry a load depends on: its surface and the surface's supports, or its member. */
export function loadBasis(p: Project, l: Load): string {
  const surfaceId = l.shape === 'area' ? l.surfaceId : l.shape === 'moment' ? null : l.surfaceId;
  const memberId = l.shape === 'area' ? null : l.memberId;
  const parts: unknown[] = [];
  if (surfaceId) {
    const s = p.elements.find((e): e is Surface => e.id === surfaceId && e.kind === 'surface');
    if (s) {
      parts.push(s.polygon, s.spanDirection, s.role, s.pitch, s.ridgeType);
      const f = frame(s.spanDirection);
      for (const g of findSupports(p, s, f).segs) parts.push(g.member.id, g.member.a, g.member.b);
    }
  }
  if (memberId) {
    const m = p.elements.find((e) => e.id === memberId) as { a?: Pt; b?: Pt } | undefined;
    parts.push(memberId, m?.a, m?.b);
  }
  return hash(JSON.stringify(parts));
}

// ---------- Main ----------

export function distribute(p: Project, tables: SectionTable, density: number, opts: DistributeOptions = {}): Distribution {
  const forceSimple = opts.framing === 'simple';
  const split = opts.splitSign === true;
  const gens = generatedLoads(p);
  const members = new Map<string, { a: Pt; b: Pt }>();
  for (const e of p.elements) if (e.kind === 'wall' || e.kind === 'beam' || e.kind === 'rafter') members.set(e.id, e);
  const surfaces = new Map<string, { s: Surface; f: Frame; segs: Seg[]; info: SurfaceInfo; blocked: string | null }>();
  for (const e of p.elements) {
    if (e.kind !== 'surface') continue;
    const f = frame(e.spanDirection);
    const { segs, supportLevel, warnings } = findSupports(p, e, f);
    const errors: string[] = [];
    let blocked: string | null = null;
    if (e.role === 'floor' && !supportLevel) {
      blocked = `${e.label} is on the lowest level (on grade): its loads go straight to the ground and are not distributed.`;
      warnings.push(blocked);
    }
    if (e.role === 'roof' && e.snowCbRule === 'part4') {
      const lim = entry('snow.largeRoofLimit')?.value as { coefficient?: number } | null | undefined;
      const rule = entry('snow.characteristicLengthRule')?.value;
      const cw = entry('snow.Cw_default')?.value as number | null | undefined;
      if (rule === null || rule === undefined || !lim?.coefficient || typeof cw !== 'number')
        warnings.push(`${e.label}: large-roof check not run. Cb = 0.8 holds only while lc <= ${lim?.coefficient ?? '?'}/Cw² m; the rule for lc (snow.characteristicLengthRule) is blank.`);
    }
    if (e.role === 'roof' && (e.pitch ?? 0) > 0) {
      warnings.push(`${e.label}: thrust not checked (not built yet).`);
      if (!e.ridgeType) blocked = `${e.label}: choose the ridge type (structural ridge beam, or ridge board with ceiling joists or rafter ties).`;
      else if (e.ridgeType === 'ridge-board-no-ties') {
        blocked = `${e.label}: a ridge board roof with no ceiling joists or rafter ties is not stable under gravity. Add ties or use a structural ridge beam.`;
        errors.push(blocked);
      }
    }
    if (blocked && !errors.includes(blocked) && e.role === 'roof') errors.push(blocked);
    const us = [...new Set(segs.map((g) => Math.round(g.u)))];
    if (us.length >= 3 && (forceSimple || framingOf(e) === 'simple') && !blocked) {
      warnings.push(`${e.label}: assumes joists stop at interior supports.`);
      for (const c of continuityIncrease(e, f, segs)) warnings.push(`${e.label}: if continuous, ${c.label} would carry ${c.pct.toFixed(1)}% more (${c.cont.toFixed(2)} vs ${c.simple.toFixed(2)} kN/m per 1 kPa uniform).`);
    }
    if (us.length >= 3 && !forceSimple && framingOf(e) === 'envelope' && !blocked)
      warnings.push(`${e.label}: envelope framing${e.joistContinuity ? '' : ' (not chosen, so the default)'}: each support gets the larger of simple and continuous joists.`);
    const info: SurfaceInfo = {
      surfaceId: e.id,
      label: e.label,
      supports: segs.map((g) => ({ memberId: g.member.id, label: g.member.label, kind: g.kind, u: g.u, v0: g.v0, v1: g.v1 })),
      warnings,
      errors,
    };
    surfaces.set(e.id, { s: e, f, segs, info, blocked });
  }

  const results: LoadResult[] = [];
  const allLoads: { load: Load; gen: GeneratedLoad | null }[] = [...gens.map((g) => ({ load: g.load as Load, gen: g })), ...p.loads.map((l) => ({ load: l, gen: null }))];
  const surfaceWarned = new Set<string>();

  for (const { load, gen } of allLoads) {
    const res: LoadResult = {
      loadId: load.id,
      label: load.label,
      pattern: load.pattern,
      generated: !!gen,
      blocked: gen?.blocked ?? null,
      items: [],
      applied: { F: 0, Mx: 0, My: 0 },
      distributed: { F: 0, Mx: 0, My: 0 },
      check: null,
      warnings: [],
      needsReview: !gen && load.reviewedBasis !== null && load.reviewedBasis !== loadBasis(p, load),
      unverified: gen?.unverified ?? [],
    };
    results.push(res);
    if (res.blocked) continue;
    const sid = load.shape === 'area' ? load.surfaceId : load.shape === 'moment' ? null : load.memberId ? null : load.surfaceId;
    const S = sid ? surfaces.get(sid) : undefined;
    const mode = !S ? null : forceSimple ? 'simple' : framingOf(S.s);
    let envelopeCont: DistItem[] | null = null;
    try {
      if (S && mode === 'envelope') {
        // Simple items first (they carry the totals check), then continuous; the envelope replaces the items after the check.
        distributeOne(p, load, withFraming(surfaces, sid!, 'simple'), res, surfaceWarned, split);
        const c: LoadResult = { ...res, items: [], warnings: [] };
        distributeOne(p, load, withFraming(surfaces, sid!, 'continuous'), c, surfaceWarned, split);
        envelopeCont = c.items;
      } else if (S && mode === 'simple' && S.s.joistContinuity !== 'simple') distributeOne(p, load, withFraming(surfaces, sid!, 'simple'), res, surfaceWarned, split);
      else distributeOne(p, load, surfaces, res, surfaceWarned, split);
    } catch (err) {
      res.blocked = (err as Error).message;
    }
    if (gen?.notes?.length) res.warnings.push(...gen.notes);
    if (!res.blocked && gen?.slsScale !== undefined && gen.slsScale !== 1) {
      for (const it of res.items) it.slsScale = gen.slsScale;
      if (envelopeCont) for (const it of envelopeCont) it.slsScale = gen.slsScale;
    }
    if (S && !res.blocked && load.pattern === 'S' && S.s.role === 'roof' && S.s.snowCbRule === 'part9') {
      for (const it of res.items) it.noIs = true;
      if (envelopeCont) for (const it of envelopeCont) it.noIs = true;
    }
    if (!res.blocked) {
      res.distributed = itemTotals(res.items, members);
      const ref = Math.max(Math.abs(res.applied.F), 1e-9);
      const forceErr = Math.abs(res.distributed.F - res.applied.F) / ref;
      const mref = Math.max(Math.hypot(res.applied.Mx, res.applied.My), ref * 0.001);
      const momentErr = Math.hypot(res.distributed.Mx - res.applied.Mx, res.distributed.My - res.applied.My) / mref;
      const momentAbs = Math.hypot(res.distributed.Mx - res.applied.Mx, res.distributed.My - res.applied.My);
      const momentOk = momentErr <= CHECK_TOL || (res.momentAllowance !== undefined && momentAbs <= res.momentAllowance + 1e-12);
      res.check = { ok: forceErr <= CHECK_TOL && momentOk, forceErr, momentErr, allowance: res.momentAllowanceNote };
      if (!res.check.ok) res.warnings.push(`Distribution check failed for ${load.label}: force error ${(forceErr * 100).toFixed(3)} %, moment error ${(momentErr * 100).toFixed(3)} %. Some load is not reaching a member.`);
      if (envelopeCont) {
        res.items = envelopeItems(res.items, envelopeCont);
        res.envelope = true;
        res.check.allowance = [res.check.allowance, 'envelope framing: checked on the simple items; the envelope can exceed the applied load by design'].filter(Boolean).join('; ');
      }
    }
  }

  // Self-weight: members outside a surface only (beams, girders, headers, ridge beams). Never joists or rafters.
  for (const e of p.elements) {
    if (e.kind !== 'beam' || opts.selfWeight?.beams === false) continue;
    const d = tables.depths[e.section.size];
    if (!d) continue;
    const w = e.section.plies * tables.plyThickness * d * 1e-6 * density;
    const L = dist(e.a, e.b);
    results.push({
      loadId: `sw:${e.id}`,
      label: `${e.label} self-weight`,
      pattern: 'D',
      generated: true,
      blocked: null,
      items: [{ memberId: e.id, pattern: 'D', shape: 'line', x1: 0, x2: L, w1: w, w2: w, x: 0, P: 0, M: 0, loadId: `sw:${e.id}`, loadLabel: `${e.label} self-weight`, surfaceId: null, method: 'self-weight', view: false, uplift: false }],
      applied: { F: (w * L) / 1000, Mx: 0, My: 0 },
      distributed: { F: (w * L) / 1000, Mx: 0, My: 0 },
      check: null,
      warnings: [],
      needsReview: false,
      unverified: ['loads.woodDensity'],
    });
  }

  // Posts: self-weight as an axial load at the base (A × length × density).
  for (const e of p.elements) {
    if (e.kind !== 'post' || opts.selfWeight?.posts === false) continue;
    const d = tables.depths[e.section.size];
    if (!d) continue;
    const len = Math.max(0, postGeometry(p, e, tables).length);
    const P = e.section.plies * tables.plyThickness * d * 1e-6 * (len / 1000) * density;
    members.set(e.id, { a: e.at, b: e.at });
    results.push({
      loadId: `sw:${e.id}`,
      label: `${e.label} self-weight`,
      pattern: 'D',
      generated: true,
      blocked: null,
      items: [{ memberId: e.id, pattern: 'D', shape: 'point', x1: 0, x2: 0, w1: 0, w2: 0, x: 0, P, M: 0, loadId: `sw:${e.id}`, loadLabel: `${e.label} self-weight (axial, at the base)`, surfaceId: null, method: 'self-weight', view: false, uplift: false }],
      applied: { F: P, Mx: 0, My: 0 },
      distributed: { F: P, Mx: 0, My: 0 },
      check: null,
      warnings: [],
      needsReview: false,
      unverified: ['loads.woodDensity'],
    });
  }

  // Typical rafter: every uniform load over a whole roof, as w = q × spacing on each rafter (a view, not extra load).
  for (const r of p.elements) {
    if (r.kind !== 'rafter') continue;
    const L = dist(r.a, r.b);
    for (const res of results) {
      const src = allLoads.find((x) => x.load.id === res.loadId)?.load;
      if (!src || res.blocked || src.shape !== 'area' || src.surfaceId !== r.surfaceId || src.polygon || src.q2 !== null || src.q1 === null) continue;
      const w = (src.q1 * r.spacing) / 1000;
      res.items.push({ memberId: r.id, pattern: src.pattern, shape: 'line', x1: 0, x2: L, w1: w, w2: w, x: 0, P: 0, M: 0, loadId: src.id, loadLabel: src.label, surfaceId: r.surfaceId, method: 'typical-rafter', view: true, uplift: false });
    }
  }

  // Joist count guard (answer 6), per beam or header and surface.
  for (const { s, segs, info } of surfaces.values()) {
    if (!s.joistSpacing) continue;
    for (const g of segs) {
      if (g.kind === 'wall') continue;
      const n = (g.v1 - g.v0) / s.joistSpacing;
      if (n < MIN_JOISTS_SMEARED)
        info.warnings.push(`${g.member.label} carries about ${n.toFixed(1)} joists of ${s.label} (fewer than ${MIN_JOISTS_SMEARED}). Discrete joist reactions may govern over the uniform load. Check by hand.`);
    }
  }

  const byMember = new Map<string, DistItem[]>();
  for (const r of results) for (const it of r.items) {
    if (!byMember.has(it.memberId)) byMember.set(it.memberId, []);
    byMember.get(it.memberId)!.push(it);
  }
  // Uplift: its own items, never netted; warned on the member (M4 checks it with reduced dead load).
  const memberWarnings = new Map<string, string[]>();
  for (const r of results) for (const it of r.items) {
    if (!it.uplift || it.view) continue;
    const label = p.elements.find((e) => e.id === it.memberId)?.label ?? it.memberId;
    const amount = it.shape === 'point' ? `${Math.abs(it.P).toFixed(3)} kN` : `up to ${Math.max(Math.abs(it.w1), Math.abs(it.w2)).toFixed(3)} kN/m`;
    const msg = `${label} receives uplift (${it.pattern}) from ${it.loadLabel}: ${amount}. Shown separately, not netted against gravity loads. Anchorage is checked in Milestone 4 with reduced dead load.`;
    if (!memberWarnings.has(it.memberId)) memberWarnings.set(it.memberId, []);
    memberWarnings.get(it.memberId)!.push(msg);
    if (!r.warnings.includes(msg)) r.warnings.push(msg);
  }
  return { loads: results, surfaces: [...surfaces.values()].map((x) => x.info), byMember, memberWarnings, generated: gens };
}

/**
 * Compare simple and continuous joists under 1 kPa uniform over the whole surface.
 * Returns each support that would carry more if the joists were continuous (average kN/m over its loaded length).
 */
function continuityIncrease(s: Surface, f: Frame, segs: Seg[]): { label: string; simple: number; cont: number; pct: number }[] {
  const poly = s.polygon.map((q) => toUV(f, q));
  const unit: AreaLoad = { id: 'unit', levelId: s.levelId, pattern: 'D', label: 'unit', status: 'assumed', notes: '', source: { kind: 'code' }, reviewedBasis: null, shape: 'area', surfaceId: s.id, polygon: null, q1: 1, q2: null, varyDirection: null };
  const run = (cont: boolean) => {
    const res: LoadResult = { loadId: 'unit', label: 'unit', pattern: 'D', generated: true, blocked: null, items: [], applied: { F: 0, Mx: 0, My: 0 }, distributed: { F: 0, Mx: 0, My: 0 }, check: null, warnings: [], needsReview: false, unverified: [] };
    const info: SurfaceInfo = { surfaceId: s.id, label: s.label, supports: [], warnings: [], errors: [] };
    distributeArea(unit, { ...s, joistContinuity: cont ? 'continuous' : 'simple' }, f, segs, poly, res, info, new Set([s.id]));
    const per = new Map<string, { F: number; L: number }>();
    for (const it of res.items) {
      if (it.shape !== 'line' || it.uplift) continue;
      const v = per.get(it.memberId) ?? { F: 0, L: 0 };
      v.F += ((it.w1 + it.w2) / 2) * (it.x2 - it.x1);
      v.L += it.x2 - it.x1;
      per.set(it.memberId, v);
    }
    return per;
  };
  try {
    const a = run(false);
    const b = run(true);
    const out: { label: string; simple: number; cont: number; pct: number }[] = [];
    for (const [id, sv] of a) {
      const cv = b.get(id);
      if (!cv || sv.F <= 0) continue;
      const pct = (cv.F / sv.F - 1) * 100;
      if (pct > 0.5) out.push({ label: segs.find((g) => g.member.id === id)!.member.label, simple: sv.F / sv.L, cont: cv.F / cv.L, pct });
    }
    return out;
  } catch {
    return [];
  }
}

type SurfMap = Map<string, { s: Surface; f: Frame; segs: Seg[]; info: SurfaceInfo; blocked: string | null }>;

function pushLine(res: LoadResult, load: Load, g: Seg, f: Frame, va: number, vb: number, wa: number, wb: number, method: Method, surfaceId: string | null) {
  if (Math.abs(wa) < 1e-12 && Math.abs(wb) < 1e-12) return;
  // A piece that changes sign is split, so uplift is never netted against gravity.
  if ((wa > 1e-12 && wb < -1e-12) || (wa < -1e-12 && wb > 1e-12)) {
    const vz = va + ((vb - va) * wa) / (wa - wb);
    pushLine(res, load, g, f, va, vz, wa, 0, method, surfaceId);
    pushLine(res, load, g, f, vz, vb, 0, wb, method, surfaceId);
    return;
  }
  const uplift = wa + wb < 0;
  let x1 = memberX(g.member, fromUV(f, g.u, va));
  let x2 = memberX(g.member, fromUV(f, g.u, vb));
  let w1 = wa;
  let w2 = wb;
  if (x2 < x1) {
    [x1, x2] = [x2, x1];
    [w1, w2] = [w2, w1];
  }
  const prev = res.items[res.items.length - 1];
  // Merge with the previous piece when it continues the same straight line on the same member.
  if (prev && prev.memberId === g.member.id && prev.shape === 'line' && prev.method === method && prev.uplift === uplift && Math.abs(prev.x2 - x1) < 1e-6) {
    const s1 = (prev.w2 - prev.w1) / (prev.x2 - prev.x1);
    const s2 = (w2 - w1) / (x2 - x1);
    if (Math.abs(prev.w2 - w1) < 1e-9 && Math.abs(s1 - s2) < 1e-9) {
      prev.x2 = x2;
      prev.w2 = w2;
      return;
    }
  }
  res.items.push({ memberId: g.member.id, pattern: load.pattern, shape: 'line', x1, x2, w1, w2, x: 0, P: 0, M: 0, loadId: load.id, loadLabel: load.label, surfaceId, method, view: false, uplift });
}

function pushPoint(res: LoadResult, load: Load, g: Seg, f: Frame, v: number, P: number, method: Method, surfaceId: string | null) {
  if (Math.abs(P) < 1e-12) return;
  res.items.push({ memberId: g.member.id, pattern: load.pattern, shape: 'point', x1: 0, x2: 0, w1: 0, w2: 0, x: memberX(g.member, fromUV(f, g.u, v)), P, M: 0, loadId: load.id, loadLabel: load.label, surfaceId, method, view: false, uplift: P < 0 });
}

function supportsAt(segs: Seg[], v: number): Seg[] {
  const at = segs.filter((g) => v >= g.v0 && v <= g.v1).sort((a, b) => a.u - b.u);
  // Two pieces of the same wall line at one v (touching at an opening edge) count once.
  return at.filter((g, i) => i === 0 || Math.abs(g.u - at[i - 1]!.u) > 1);
}

function distributeOne(p: Project, load: Load, surfaces: SurfMap, res: LoadResult, warned: Set<string>, split = false) {
  // ---- Loads directly on a member ----
  const memberId = load.shape === 'area' ? null : load.memberId;
  if (memberId) {
    const m = p.elements.find((e) => e.id === memberId) as (Element & { a: Pt; b: Pt }) | undefined;
    if (!m) throw new Error(`${load.label}: its member is missing.`);
    const L = dist(m.a, m.b);
    const at = (x: number) => ({ x: m.a.x + ((m.b.x - m.a.x) * x) / L, y: m.a.y + ((m.b.y - m.a.y) * x) / L });
    if (load.shape === 'line') {
      if (load.w1 === null || load.w2 === null) throw new Error(`${load.label}: enter w1 and w2.`);
      if (!(load.x2 > load.x1) || load.x1 < -1e-6 || load.x2 > L + 1e-6) throw new Error(`${load.label}: x1 and x2 must lie on the member (0 to ${(L / 1000).toFixed(3)} m) with x2 > x1.`);
      res.items.push({ memberId, pattern: load.pattern, shape: 'line', x1: load.x1, x2: load.x2, w1: load.w1, w2: load.w2, x: 0, P: 0, M: 0, loadId: load.id, loadLabel: load.label, surfaceId: null, method: 'direct', view: false, uplift: load.w1 + load.w2 < 0 });
      const len = (load.x2 - load.x1) / 1000;
      const wm = (load.w1 + load.w2) / 2;
      const p1 = at(load.x1);
      const p2 = at(load.x2);
      const pm = at((load.x1 + load.x2) / 2);
      res.applied = { F: wm * len, Mx: ((len / 6) * (load.w1 * p1.y + 4 * wm * pm.y + load.w2 * p2.y)) / 1000, My: ((len / 6) * (load.w1 * p1.x + 4 * wm * pm.x + load.w2 * p2.x)) / 1000 };
    } else if (load.shape === 'point') {
      if (load.P === null) throw new Error(`${load.label}: enter P.`);
      if (load.x < -1e-6 || load.x > L + 1e-6) throw new Error(`${load.label}: x must lie on the member.`);
      res.items.push({ memberId, pattern: load.pattern, shape: 'point', x1: 0, x2: 0, w1: 0, w2: 0, x: load.x, P: load.P, M: 0, loadId: load.id, loadLabel: load.label, surfaceId: null, method: 'direct', view: false, uplift: load.P < 0 });
      const q = at(load.x);
      res.applied = { F: load.P, Mx: (load.P * q.y) / 1000, My: (load.P * q.x) / 1000 };
    } else if (load.shape === 'moment') {
      if (load.M === null) throw new Error(`${load.label}: enter M.`);
      res.items.push({ memberId, pattern: load.pattern, shape: 'moment', x1: 0, x2: 0, w1: 0, w2: 0, x: load.x, P: 0, M: load.M, loadId: load.id, loadLabel: load.label, surfaceId: null, method: 'direct', view: false, uplift: false });
    }
    return;
  }

  // ---- Loads on a surface ----
  const surfaceId = load.shape === 'area' ? load.surfaceId : load.shape === 'moment' ? null : load.surfaceId;
  const S = surfaceId ? surfaces.get(surfaceId) : undefined;
  if (!S) throw new Error(`${load.label}: put it on a surface or a member.`);
  if (S.blocked) throw new Error(S.blocked);
  const { s, f, segs, info } = S;
  if (segs.length === 0) throw new Error(`${s.label} has no supports (bearing walls, foundation walls or beams across its span). Its loads cannot be distributed.`);
  const poly = s.polygon.map((q) => toUV(f, q));

  if (load.shape === 'area') {
    distributeArea(load, s, f, segs, poly, res, info, warned, split);
    return;
  }
  if (load.shape === 'point') {
    if (load.P === null || !load.at) throw new Error(`${load.label}: enter P and its position.`);
    const q = toUV(f, load.at);
    const at = supportsAt(segs, q.y);
    if (at.length === 0) throw new Error(`${load.label}: no support under its strip.`);
    const R = at.map(() => 0);
    strip(s).point(at.map((g) => g.u), q.x, load.P, R);
    at.forEach((g, i) => pushPoint(res, load, g, f, q.y, R[i]!, 'lever', s.id));
    if (at.length === 1) res.warnings.push(`${load.label}: only one support under its strip; the moment is not balanced.`);
    res.applied = { F: load.P, Mx: (load.P * load.at.y) / 1000, My: (load.P * load.at.x) / 1000 };
    res.warnings.push(`${load.label}: split to the neighbouring members by the lever rule (assumed).`);
    return;
  }
  if (load.shape === 'line') distributeSurfaceLine(load, s, f, segs, res, split);
}

function distributeArea(load: AreaLoad, s: Surface, f: Frame, segs: Seg[], poly: Pt[], res: LoadResult, info: SurfaceInfo, warned: Set<string>, split = false) {
  if (load.q1 === null) throw new Error(`${load.label}: enter q1.`);
  const region = load.polygon ? load.polygon.map((q) => toUV(f, q)) : poly;
  if (load.polygon && load.polygon.length < 3) throw new Error(`${load.label}: a patch needs at least three corners.`);
  const varying = load.q2 !== null && load.varyDirection !== null;
  if (load.q2 !== null && load.varyDirection === null) throw new Error(`${load.label}: a varying load needs a direction from q1 to q2.`);
  // q in plan: linear along the vary direction across the region.
  const planRegion = load.polygon ?? s.polygon;
  let qPlan = (_p: Pt) => load.q1!;
  if (varying) {
    const r = (load.varyDirection! * Math.PI) / 180;
    const d = { x: Math.cos(r), y: Math.sin(r) };
    const ts = planRegion.map((q) => q.x * d.x + q.y * d.y);
    const t0 = Math.min(...ts);
    const t1 = Math.max(...ts);
    qPlan = (pp: Pt) => load.q1! + ((load.q2! - load.q1!) * ((pp.x * d.x + pp.y * d.y - t0) / (t1 - t0 || 1)));
  }
  if (load.polygon) {
    // A corner on the surface edge counts as inside (1 mm tolerance).
    const onEdge = (q: Pt) =>
      s.polygon.some((a, i) => {
        const b = s.polygon[(i + 1) % s.polygon.length]!;
        const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
        const t = Math.max(0, Math.min(1, ((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / L2));
        return Math.hypot(q.x - (a.x + t * (b.x - a.x)), q.y - (a.y + t * (b.y - a.y))) <= 1;
      });
    const outside = load.polygon.filter((q) => !onEdge(q) && !pointInPolygon(q, s.polygon));
    if (outside.length) res.warnings.push(`${load.label}: part of the patch is outside ${s.label}. Only the part on the surface is distributed.`);
  }
  // Applied totals: exact integral over the region (patch assumed inside the surface).
  res.applied = polygonTotals(planRegion, qPlan);

  const vs = [...new Set([...poly.map((q) => q.y), ...region.map((q) => q.y), ...segs.flatMap((g) => [g.v0, g.v1])])].sort((a, b) => a - b);
  const vLo = Math.max(Math.min(...poly.map((q) => q.y)), Math.min(...region.map((q) => q.y)));
  const vHi = Math.min(Math.max(...poly.map((q) => q.y)), Math.max(...region.map((q) => q.y)));
  const breaks = vs.filter((v) => v >= vLo - 1e-9 && v <= vHi + 1e-9);
  const sub = isOblique(poly) || isOblique(region) ? 40 : 1;
  const edgeNotes: { side: 'start' | 'end'; v: number; over: number; next: string }[] = [];
  let missing = 0;
  const wAt = (v: number) => {
    const sup = supportsAt(segs, v);
    const R = sup.map(() => 0);
    const Rn = sup.map(() => 0);
    const intervals = intersect(scan(poly, v), scan(region, v));
    let lost = 0;
    for (const [ua, ub] of intervals) {
      const qa = qPlan(fromUV(f, ua, v));
      const qb = qPlan(fromUV(f, ub, v));
      const us = sup.map((g) => g.u);
      lost += (split ? lineSplit(strip(s).line, us, ua, ub, qa, qb, R, Rn) : strip(s).line(us, ua, ub, qa, qb, R)) / 1000; // kN/m
    }
    for (let i = 0; i < R.length; i++) {
      R[i] = R[i]! / 1000; // kN/m on each support
      Rn[i] = Rn[i]! / 1000;
    }
    // Edge beyond the outermost supports
    const surf = scan(poly, v);
    if (sup.length && surf.length) {
      const first = sup[0]!;
      const last = sup[sup.length - 1]!;
      if (surf[0]![0] < first.u - EDGE_TOL) edgeNotes.push({ side: 'start', v, over: first.u - surf[0]![0], next: first.member.label });
      if (surf[surf.length - 1]![1] > last.u + EDGE_TOL) edgeNotes.push({ side: 'end', v, over: surf[surf.length - 1]![1] - last.u, next: last.member.label });
    }
    return { sup, R, Rn, lost, single: sup.length === 1 && intervals.length > 0 };
  };
  let single = false;
  for (let k = 0; k + 1 < breaks.length; k++) {
    const va = breaks[k]!;
    const vb = breaks[k + 1]!;
    if (vb - va < 1e-6) continue;
    for (let j = 0; j < sub; j++) {
      const c0 = va + ((vb - va) * j) / sub;
      const c1 = va + ((vb - va) * (j + 1)) / sub;
      const eps = (c1 - c0) * 1e-9;
      const A = wAt(c0 + eps);
      const B = wAt(c1 - eps);
      single ||= A.single || B.single;
      if (A.sup.length === 0 && (A.lost > 0 || B.lost > 0)) missing += ((A.lost + B.lost) / 2) * (c1 - c0);
      A.sup.forEach((g, i) => {
        const iB = B.sup.indexOf(g);
        pushLine(res, load, g, f, c0, c1, A.R[i]!, iB >= 0 ? B.R[iB]! : A.R[i]!, 'strip-statics', s.id);
      });
      if (split)
        A.sup.forEach((g, i) => {
          const iB = B.sup.indexOf(g);
          pushLine(res, load, g, f, c0, c1, A.Rn[i]!, iB >= 0 ? B.Rn[iB]! : A.Rn[i]!, 'strip-statics', s.id);
        });
    }
  }
  if (missing > 0) res.warnings.push(`${load.label}: part of the load has no support under it (${(missing / 1000).toFixed(2)} kN). Possible cantilever or missing support.`);
  if (single) res.warnings.push(`${load.label}: part of ${s.label} has only one support across its span. A cantilever needs a back span; the moment is not balanced there.`);
  // Surface edge notes, once per surface.
  if (!warned.has(s.id) && !load.polygon) {
    for (const side of ['start', 'end'] as const) {
      const ns = edgeNotes.filter((n) => n.side === side);
      if (!ns.length) continue;
      const over = Math.max(...ns.map((n) => n.over));
      info.warnings.push(`${s.label}: an edge extends up to ${(over / 1000).toFixed(3)} m beyond support ${ns[0]!.next}. Possible cantilever or missing support.`);
    }
    warned.add(s.id);
  }
}

function distributeSurfaceLine(load: LineLoadM, s: Surface, f: Frame, segs: Seg[], res: LoadResult, split = false) {
  if (!load.a || !load.b || load.w1 === null || load.w2 === null) throw new Error(`${load.label}: enter both ends and w1, w2.`);
  const A = toUV(f, load.a);
  const B = toUV(f, load.b);
  const L = Math.hypot(B.x - A.x, B.y - A.y);
  if (L < 1) throw new Error(`${load.label}: the line has no length.`);
  const along = Math.abs(B.x - A.x) / L; // |cos| with the span direction
  const wmid = (load.w1 + load.w2) / 2;
  const Lm = L / 1000;
  const pm = { x: (load.a.x + load.b.x) / 2, y: (load.a.y + load.b.y) / 2 };
  // Applied: exact for a linear w along the line.
  res.applied = {
    F: wmid * Lm,
    Mx: ((Lm / 6) * (load.w1 * load.a.y + 4 * wmid * pm.y + load.w2 * load.b.y)) / 1000,
    My: ((Lm / 6) * (load.w1 * load.a.x + 4 * wmid * pm.x + load.w2 * load.b.x)) / 1000,
  };
  const wAtV = (v: number) => load.w1! + ((load.w2! - load.w1!) * (v - A.y)) / (B.y - A.y || 1);
  const wAtU = (u: number) => load.w1! + ((load.w2! - load.w1!) * (u - A.x)) / (B.x - A.x || 1);

  if (along <= PERP_SIN) {
    // Across the joists (the line runs parallel to the supports).
    const u = (A.x + B.x) / 2;
    const v0 = Math.min(A.y, B.y);
    const v1 = Math.max(A.y, B.y);
    if (load.across === 'joist-points') {
      if (!s.joistSpacing) throw new Error(`${load.label}: ${s.label} needs a joist spacing to place point loads on each joist.`);
      const poly = s.polygon.map((q) => toUV(f, q));
      const vMin = Math.min(...poly.map((q) => q.y)) + FIRST_JOIST_OFFSET;
      const sp = s.joistSpacing;
      // Each joist takes the line load over its tributary width (half the spacing each side), at its real position.
      
      for (let vj = vMin + Math.ceil((v0 - sp / 2 - vMin) / sp) * sp; vj <= v1 + sp / 2; vj += sp) {
        const lo = Math.max(v0, vj - sp / 2);
        const hi = Math.min(v1, vj + sp / 2);
        if (hi <= lo) continue;
        const P = (((wAtV(lo) + wAtV(hi)) / 2) * (hi - lo)) / 1000;
        const at = supportsAt(segs, vj);
        if (at.length === 0) throw new Error(`${load.label}: no support under the joist at ${(vj / 1000).toFixed(3)} m.`);
        const R = at.map(() => 0);
        strip(s).point(at.map((g) => g.u), u, P, R);
        at.forEach((g, i) => pushPoint(res, load, g, f, vj, R[i]!, 'joist-points', s.id));
      }
      // Checked against the line as drawn: force exactly; moment within F × half a joist spacing,
      // because each piece moves at most half a spacing to its joist.
      res.momentAllowance = (res.applied.F * sp) / 2 / 1000;
      res.momentAllowanceNote = `moment allowance F × s/2 = ${res.applied.F.toFixed(3)} kN × ${(sp / 2000).toFixed(3)} m = ${res.momentAllowance.toFixed(4)} kN·m (lumping to joists)`;
      res.warnings.push(`${load.label}: placed as a point load on each joist it crosses (P = w × spacing at the joist). Checked against the line as drawn; the moment is allowed to differ by up to F × half a joist spacing.`);
    } else {
      const cuts = [...new Set([v0, v1, ...segs.flatMap((g) => [g.v0, g.v1]).filter((v) => v > v0 && v < v1)])].sort((a, b) => a - b);
      for (let k = 0; k + 1 < cuts.length; k++) {
        const c0 = cuts[k]!;
        const c1 = cuts[k + 1]!;
        const at = supportsAt(segs, (c0 + c1) / 2);
        if (at.length === 0) throw new Error(`${load.label}: part of the line has no support under it.`);
        const R = at.map(() => 0);
        strip(s).point(at.map((g) => g.u), u, 1, R);
        at.forEach((g, i) => pushLine(res, load, g, f, c0, c1, wAtV(c0) * R[i]!, wAtV(c1) * R[i]!, 'smeared-line', s.id));
      }
    }
    return;
  }
  if (along >= Math.cos((5 * Math.PI) / 180)) {
    // Parallel to the joists: the engineer chooses one joist, a doubled joist, or n joists.
    if (!load.parallel) throw new Error(`${load.label}: it runs parallel to the joists. Choose: one joist, a doubled joist, or spread over n joists.`);
    const n = load.parallel.option === 'spread' ? Math.max(1, Math.round(load.parallel.n)) : 1;
    if (n > 1 && !s.joistSpacing) throw new Error(`${load.label}: spreading over joists needs ${s.label}'s joist spacing.`);
    const v = (A.y + B.y) / 2;
    const ua = Math.min(A.x, B.x);
    const ub = Math.max(A.x, B.x);
    
    for (let k = 0; k < n; k++) {
      const vk = v + (n > 1 ? (k - (n - 1) / 2) * s.joistSpacing! : 0);
      const at = supportsAt(segs, vk);
      if (at.length === 0) throw new Error(`${load.label}: no support under the joist line at ${(vk / 1000).toFixed(3)} m.`);
      const R = at.map(() => 0);
      const Rn = at.map(() => 0);
      // w in kN/m along u (mm): ∫w du / 1000 = kN
      if (split) lineSplit(strip(s).line, at.map((g) => g.u), ua, ub, wAtU(ua) / n, wAtU(ub) / n, R, Rn);
      else strip(s).line(at.map((g) => g.u), ua, ub, wAtU(ua) / n, wAtU(ub) / n, R);
      at.forEach((g, i) => pushPoint(res, load, g, f, vk, R[i]! / 1000, 'parallel-line', s.id));
      if (split) at.forEach((g, i) => pushPoint(res, load, g, f, vk, Rn[i]! / 1000, 'parallel-line', s.id));
    }
    // Checked against the line as drawn. Spread joists are symmetric about the line, so the resultant does not move.
    if (n > 1) res.warnings.push(`${load.label}: spread over ${n} joists at ${s.joistSpacing} mm, centred on the line. Checked against the line as drawn.`);
    return;
  }
  throw new Error(`${load.label}: draw line loads on a surface parallel or perpendicular to the joists (within 5°).`);
}
