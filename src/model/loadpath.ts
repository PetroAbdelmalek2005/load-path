// Milestone 4: load path. Members are solved top-down; each reaction becomes a load on the member below,
// keeping its source chain, down to the footings (DECISIONS.md 2026-11-29).
import type { Beam, Element, Pattern, Post, Project, Pt, Wall } from './types';
import { dist, levelOf, postGeometry, sortedLevels, type SectionTable } from './geometry';
import type { DistItem, Distribution } from './distribute';
import type { CodeValues, MemberLoad, Support } from '../engine/types';
import { buildMesh, solveLoadSet } from '../engine/solver/beam';
import { clipLoad } from '../engine/loads';
import { runMember, type MemberResult } from '../engine/runMember';
import { checkPost, type PostResult } from '../engine/checks/column';
import { plateBearing } from '../engine/checks/bearing';
import type { Traced } from '../engine/trace';

export const SUPPORT_TOL = 10; // mm: "under a beam end" tolerance (DECISIONS.md)
const PARALLEL_COS = Math.cos((5 * Math.PI) / 180);

/** A load on a member (or footing) on its way down. Lengths mm along the member, kN, kN/m. */
export interface PathItem {
  pattern: Pattern;
  shape: 'line' | 'point' | 'moment';
  x1: number;
  x2: number;
  w1: number;
  w2: number;
  x: number;
  P: number;
  M: number;
  uplift: boolean;
  /** Dead load only: resists uplift (downward) or causes it (upward). */
  deadRole?: 'resists' | 'causes';
  noImportance?: boolean;
  slsScale?: number;
  /** Source chain, top first, e.g. ["R1 snow", "W2 → B1", "B1 → P1 (max: snow on span 1)"]. */
  chain: string[];
  /** Original loads this item carries. */
  loadIds: string[];
  /** Kind of member this point reaction came from (a stud pack is needed in a wall unless it is a header). */
  via?: 'beam' | 'header' | 'post';
}

export interface SupportFound {
  /** Member or footing id. */
  targetId: string;
  targetLabel: string;
  targetKind: 'beam' | 'wall' | 'post' | 'footing';
  /** Along this member, mm. */
  x: number;
  bearing: number;
  plan: Pt;
  partial: string | null;
}

export interface Footing {
  id: string;
  label: string;
  kind: 'pad' | 'strip';
  underId: string;
  underLabel: string;
  /** Design track: downward per type; uplift per type (negative numbers). kN. */
  down: Record<Pattern, number>;
  up: Record<Pattern, number>;
  /** Equilibrium track (all loaded, simple framing). kN. */
  eq: Record<Pattern, number>;
  items: PathItem[];
}

export interface Anchorage {
  at: string;
  force: number;
  combination: string;
  chain: string[];
}

export interface NodeResult {
  screening?: import("../engine/types").MemberInput;
  id: string;
  label: string;
  kind: 'beam' | 'wall' | 'post';
  levelName: string;
  supports: SupportFound[];
  design: MemberResult | null;
  post: PostResult | null;
  /** Highest utilisation over all checks. Null = not checked or blocked. */
  ratio: number | null;
  governing: string;
  errors: string[];
  warnings: string[];
  items: PathItem[];
  plateChecks: { at: string; ratio: number | null; message: string; resistance?: Traced }[];
}

export interface LoadPathResult {
  order: string[];
  nodes: Map<string, NodeResult>;
  footings: Footing[];
  errors: string[];
  openItems: string[];
  anchorage: Anchorage[];
  equilibrium: { pattern: Pattern; applied: number; foundation: number; ok: boolean }[];
  /** Members and footings each source load passes through. */
  pathOfLoad: Map<string, Set<string>>;
  /** Supports of each node (for highlight down to the foundation). */
  below: Map<string, string[]>;
  blocked: string[];
}

const ZERO = (): Record<Pattern, number> => ({ D: 0, L: 0, S: 0 });

function unit(a: Pt, b: Pt) {
  const L = dist(a, b) || 1;
  return { x: (b.x - a.x) / L, y: (b.y - a.y) / L, L };
}
const along = (a: Pt, b: Pt, q: Pt) => {
  const u = unit(a, b);
  return (q.x - a.x) * u.x + (q.y - a.y) * u.y;
};
const atX = (a: Pt, b: Pt, x: number): Pt => {
  const u = unit(a, b);
  return { x: a.x + u.x * x, y: a.y + u.y * x };
};

export function solveLoadPath(p: Project, tables: SectionTable, cv: CodeValues, d: Distribution): LoadPathResult {
  const levels = sortedLevels(p);
  const below = (levelId: string) => {
    const i = levels.findIndex((l) => l.id === levelId);
    return i > 0 ? levels[i - 1]! : null;
  };
  const lowestId = levels[0]!.id;
  const els = new Map(p.elements.map((e) => [e.id, e]));
  const errors: string[] = [];
  const openItems: string[] = ['Wind uplift not checked.', 'Foundation wall and footing self-weight not included in footing reactions.'];
  const bandHalf = (w: Wall) => (w.foundation ? w.thickness / 2 : (tables.depths[w.studSize] ?? w.thickness) / 2);
  const beamHalf = (b: Beam) => (b.section.plies * tables.plyThickness) / 2;

  // ---------- Footings (derived) ----------
  const footings = new Map<string, Footing>();
  const posts = p.elements.filter((e): e is Post => e.kind === 'post').sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const walls = p.elements.filter((e): e is Wall => e.kind === 'wall').sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  let ft = 0;
  let sf = 0;
  const padFor = new Map<string, string>();
  const stripFor = new Map<string, string>();
  for (const q of posts) if (q.baseId === null && q.levelId === lowestId) {
    const id = `FT:${q.id}`;
    padFor.set(q.id, id);
    footings.set(id, { id, label: `FT${++ft}`, kind: 'pad', underId: q.id, underLabel: q.label, down: ZERO(), up: ZERO(), eq: ZERO(), items: [] });
  }
  for (const w of walls) if (w.foundation || (w.bearing && w.levelId === lowestId)) {
    const id = `SF:${w.id}`;
    stripFor.set(w.id, id);
    footings.set(id, { id, label: `SF${++sf}`, kind: 'strip', underId: w.id, underLabel: w.label, down: ZERO(), up: ZERO(), eq: ZERO(), items: [] });
  }

  // ---------- Supports ----------
  const nodes = new Map<string, NodeResult>();
  const nodeEls = p.elements.filter((e) => (e.kind === 'beam') || e.kind === 'post' || (e.kind === 'wall' && (e.bearing || e.foundation)));
  for (const e of nodeEls) {
    nodes.set(e.id, { id: e.id, label: e.label, kind: e.kind as NodeResult['kind'], levelName: levelOf(p, e.levelId).name, supports: [], design: null, post: null, ratio: null, governing: '', errors: [], warnings: [], items: [], plateChecks: [] });
  }

  const crossing = (a: Pt, b: Pt, wa: Pt, wb: Pt, half: number) => {
    // Where the axis a→b crosses a band of half-width `half` about the line wa→wb. Returns t-range along a→b (mm) or null.
    const u = unit(a, b);
    const v = unit(wa, wb);
    const cos = Math.abs(u.x * v.x + u.y * v.y);
    if (cos > PARALLEL_COS) return null;
    const nx = -v.y;
    const ny = v.x;
    const da = (a.x - wa.x) * nx + (a.y - wa.y) * ny;
    const rate = u.x * nx + u.y * ny; // d(distance)/dt
    const t0 = -da / rate;
    const pt = { x: a.x + u.x * t0, y: a.y + u.y * t0 };
    const s0 = along(wa, wb, pt);
    if (s0 < -SUPPORT_TOL || s0 > v.L + SUPPORT_TOL) return null;
    const dt = half / Math.abs(rate);
    return { t0, lo: t0 - dt, hi: t0 + dt, plan: pt };
  };

  for (const e of nodeEls) {
    const n = nodes.get(e.id)!;
    if (e.kind === 'beam') {
      const L = dist(e.a, e.b);
      if (e.role === 'header') {
        const o = e.openingId ? (els.get(e.openingId) as { wallId?: string } | undefined) : undefined;
        const w = o?.wallId ? (els.get(o.wallId) as Wall | undefined) : undefined;
        if (!w) {
          n.errors.push(`${e.label} has no wall under it.`);
          continue;
        }
        const ba = e.bearingA ?? p.defaults.headerBearing;
        const bb = e.bearingB ?? p.defaults.headerBearing;
        for (const [x, brg] of [
          [ba / 2, ba],
          [L - bb / 2, bb],
        ] as const)
          n.supports.push({ targetId: w.id, targetLabel: w.label, targetKind: 'wall', x, bearing: brg, plan: atX(e.a, e.b, x), partial: null });
        continue;
      }
      const lvl = e.carries === 'roof' ? e.levelId : (below(e.levelId)?.id ?? e.levelId);
      for (const w of walls) {
        if (w.levelId !== lvl) continue;
        const half = bandHalf(w);
        const c = crossing(e.a, e.b, w.a, w.b, half + SUPPORT_TOL);
        if (!c || c.hi < 0 || c.lo > L) continue;
        const full = crossing(e.a, e.b, w.a, w.b, half)!;
        const o0 = Math.max(0, full.lo);
        const o1 = Math.min(L, full.hi);
        const brg = Math.max(0, o1 - o0);
        const partial = brg < full.hi - full.lo - 1 && (o0 === 0 || o1 === L) ? `partial bearing on ${w.label}: ${brg.toFixed(0)} mm of ${(full.hi - full.lo).toFixed(0)} mm` : null;
        if (!w.bearing && !w.foundation) {
          n.errors.push(`${e.label}'s reaction lands on ${w.label}, which is non-bearing. Mark it bearing or add a post.`);
          continue;
        }
        n.supports.push({ targetId: w.id, targetLabel: w.label, targetKind: 'wall', x: (o0 + o1) / 2, bearing: brg, plan: atX(e.a, e.b, (o0 + o1) / 2), partial });
      }
      for (const q of posts) {
        if (q.supportsId !== e.id) continue;
        const x = Math.min(L, Math.max(0, along(e.a, e.b, q.at)));
        n.supports.push({ targetId: q.id, targetLabel: q.label, targetKind: 'post', x, bearing: q.section.plies * tables.plyThickness, plan: q.at, partial: null });
      }
      // Beam on beam: only where this beam's end lands on the other beam (a hanger), to avoid mutual support.
      for (const o of p.elements) {
        if (o.kind !== 'beam' || o.id === e.id || o.role === 'header' || o.levelId !== e.levelId || o.carries !== e.carries) continue;
        const c = crossing(e.a, e.b, o.a, o.b, beamHalf(o) + SUPPORT_TOL);
        if (!c) continue;
        for (const end of [0, L]) {
          if (end >= c.lo && end <= c.hi) {
            n.supports.push({ targetId: o.id, targetLabel: o.label, targetKind: 'beam', x: end === 0 ? Math.max(0, c.t0) : Math.min(L, c.t0), bearing: 0, plan: atX(e.a, e.b, end), partial: null });
          }
        }
      }
      n.supports.sort((a, b) => a.x - b.x);
      n.supports = n.supports.filter((s, i) => i === 0 || Math.abs(s.x - n.supports[i - 1]!.x) > 1);
      if (n.supports.length < 2) {
        const ends = [0, L].filter((x) => !n.supports.some((s) => Math.abs(s.x - x) <= SUPPORT_TOL + 200));
        n.errors.push(`${e.label} has ${n.supports.length === 0 ? 'no support' : 'only one support'} below${ends.length ? ` (nothing under its ${ends.map((x) => (x === 0 ? 'start' : 'end')).join(' and ')})` : ''}. A beam needs two supports, or fixity, which is not modelled.`);
      }
      for (const s of n.supports) if (s.partial) n.warnings.push(`${e.label}: ${s.partial}. Minimum bearing length is blank (sawnLumber.part9MinBearing).`);
      if (e.braced === undefined) openItems.push(`${e.label}: compression edge assumed braced (KL = 1.0). Confirm.`);
    } else if (e.kind === 'post') {
      if (e.baseId) {
        const b = els.get(e.baseId);
        if (b && (b.kind === 'beam' || b.kind === 'wall'))
          n.supports.push({ targetId: b.id, targetLabel: b.label, targetKind: b.kind, x: along(b.a, b.b, e.at), bearing: 0, plan: e.at, partial: null });
      } else if (padFor.has(e.id)) {
        const f = footings.get(padFor.get(e.id)!)!;
        n.supports.push({ targetId: f.id, targetLabel: f.label, targetKind: 'footing', x: 0, bearing: 0, plan: e.at, partial: null });
      } else {
        n.errors.push(`${e.label} stands on the floor of ${levelOf(p, e.levelId).name} with nothing under it. Link it to the beam or wall below.`);
      }
      if (postGeometry(p, e, tables).length <= 0) n.errors.push(`${e.label} has no length.`);
    } else if (e.kind === 'wall') {
      if (stripFor.has(e.id)) {
        const f = footings.get(stripFor.get(e.id)!)!;
        n.supports.push({ targetId: f.id, targetLabel: f.label, targetKind: 'footing', x: 0, bearing: 0, plan: e.a, partial: null });
        continue;
      }
      const lb = below(e.levelId);
      const L = dist(e.a, e.b);
      const v = unit(e.a, e.b);
      const ranges: { r0: number; r1: number; target: Element }[] = [];
      const parallelRange = (oa: Pt, ob: Pt, half: number) => {
        const u = unit(oa, ob);
        if (Math.abs(u.x * v.x + u.y * v.y) < PARALLEL_COS) return null;
        const nx = -v.y;
        const ny = v.x;
        const off = Math.abs(((oa.x + ob.x) / 2 - e.a.x) * nx + ((oa.y + ob.y) / 2 - e.a.y) * ny);
        if (off > half + bandHalf(e) + SUPPORT_TOL) return null;
        const s0 = Math.max(0, Math.min(along(e.a, e.b, oa), along(e.a, e.b, ob)));
        const s1 = Math.min(L, Math.max(along(e.a, e.b, oa), along(e.a, e.b, ob)));
        return s1 - s0 > 1 ? { r0: s0, r1: s1 } : null;
      };
      if (lb) for (const w of walls) if (w.levelId === lb.id) {
        const r = parallelRange(w.a, w.b, bandHalf(w));
        if (r) ranges.push({ ...r, target: w });
      }
      for (const b of p.elements) if (b.kind === 'beam' && b.role !== 'header' && b.levelId === e.levelId && b.carries === 'floor') {
        const r = parallelRange(b.a, b.b, beamHalf(b));
        if (r) ranges.push({ ...r, target: b });
      }
      ranges.sort((a, b) => a.r0 - b.r0);
      let cur = 0;
      for (const r of ranges) {
        if (r.r0 > cur + SUPPORT_TOL) n.errors.push(`${e.label} has nothing under it from ${(cur / 1000).toFixed(3)} m to ${(r.r0 / 1000).toFixed(3)} m along it.`);
        cur = Math.max(cur, r.r1);
      }
      if (cur < L - SUPPORT_TOL) n.errors.push(`${e.label} has nothing under it from ${(cur / 1000).toFixed(3)} m to ${(L / 1000).toFixed(3)} m along it.`);
      for (const r of ranges) {
        const t = r.target;
        if (t.kind === 'wall' && !t.bearing && !t.foundation) n.errors.push(`${e.label} sits on ${t.label}, which is non-bearing. Mark it bearing.`);
        n.supports.push({ targetId: t.id, targetLabel: t.label, targetKind: t.kind as 'wall' | 'beam', x: r.r0, bearing: r.r1 - r.r0, plan: atX(e.a, e.b, r.r0), partial: null });
      }
    }
  }

  // ---------- Order (top-down) and cycles ----------
  const supportsOf = new Map<string, string[]>();
  for (const [id, n] of nodes) supportsOf.set(id, n.supports.filter((s) => s.targetKind !== 'footing').map((s) => s.targetId).filter((t) => nodes.has(t)));
  const pending = new Map<string, number>();
  for (const id of nodes.keys()) pending.set(id, 0);
  for (const [, sups] of supportsOf) for (const t of sups) pending.set(t, (pending.get(t) ?? 0) + 1);
  const queue = [...nodes.keys()].filter((id) => pending.get(id) === 0);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const t of supportsOf.get(id) ?? []) {
      pending.set(t, pending.get(t)! - 1);
      if (pending.get(t) === 0) queue.push(t);
    }
  }
  if (order.length < nodes.size) {
    const left = [...nodes.keys()].filter((id) => !order.includes(id));
    // Walk one loop for a readable message.
    const start = left[0]!;
    const loop = [start];
    let cur = start;
    for (let k = 0; k < left.length + 1; k++) {
      const nxt = (supportsOf.get(cur) ?? []).find((t) => left.includes(t));
      if (!nxt) break;
      if (loop.includes(nxt)) {
        loop.push(nxt);
        break;
      }
      loop.push(nxt);
      cur = nxt;
    }
    errors.push(`Cycle in the load path: ${loop.map((id) => nodes.get(id)!.label).join(' rests on ')}. Remove one of these supports.`);
  }

  // ---------- Incoming loads from the distribution ----------
  const fromDist = (it: DistItem): PathItem => ({
    pattern: it.pattern,
    shape: it.shape,
    x1: it.x1,
    x2: it.x2,
    w1: it.w1,
    w2: it.w2,
    x: it.x,
    P: it.P,
    M: it.M,
    uplift: it.uplift,
    ...(it.pattern === 'D' ? { deadRole: (it.shape === 'point' ? it.P : it.w1 + it.w2) < 0 ? ('causes' as const) : ('resists' as const) } : {}),
    noImportance: it.noImportance,
    slsScale: it.slsScale,
    chain: [it.loadLabel],
    loadIds: [it.loadId],
  });
  const designIn = new Map<string, PathItem[]>();
  const eqIn = new Map<string, PathItem[]>();
  for (const id of nodes.keys()) {
    designIn.set(id, []);
    eqIn.set(id, []);
  }
  const pathOfLoad = new Map<string, Set<string>>();
  const mark = (ids: string[], at: string) => {
    for (const id of ids) {
      if (!pathOfLoad.has(id)) pathOfLoad.set(id, new Set());
      pathOfLoad.get(id)!.add(at);
    }
  };
  for (const r of d.loads) {
    if (r.blocked) continue;
    for (const it of r.items)
      if (!it.view && designIn.has(it.memberId)) {
        designIn.get(it.memberId)!.push(fromDist(it));
        mark([it.loadId], it.memberId);
      }
    for (const it of r.eqItems ?? r.items) if (!it.view && eqIn.has(it.memberId)) eqIn.get(it.memberId)!.push(fromDist(it));
  }

  // Wall self-weight (stud walls only): project wall dead load × height.
  const wallDead = p.loadSettings.deadWall;
  const blocked: string[] = d.loads.filter((r) => r.blocked).map((r) => `${r.label}: ${r.blocked}`);
  let wallSW = 0;
  for (const w of walls) {
    if (!nodes.has(w.id) || w.foundation) continue;
    if (wallDead.value === null) continue;
    const q = (wallDead.value * w.height) / 1000;
    const L = dist(w.a, w.b);
    const item: PathItem = { pattern: 'D', shape: 'line', x1: 0, x2: L, w1: q, w2: q, x: 0, P: 0, M: 0, uplift: false, deadRole: 'resists', chain: [`${w.label} self-weight`], loadIds: [`wsw:${w.id}`] };
    designIn.get(w.id)!.push(item);
    eqIn.get(w.id)!.push({ ...item });
    wallSW += (q * L) / 1000;
  }
  if (wallDead.value === null && walls.some((w) => nodes.has(w.id) && !w.foundation)) blocked.push('Wall self-weight: the project wall dead load is blank.');

  // ---------- Transfer ----------
  const comboList = cv.combinations.value;
  const IsU = cv.IsULS.value;
  const deadCause = Math.max(...comboList.filter((c) => c.L !== 0 || c.S !== 0).map((c) => c.D));
  const anchorage: Anchorage[] = [];

  const deliver = (from: NodeResult, s: SupportFound, item: PathItem, track: 'design' | 'eq') => {
    if (s.targetKind === 'footing') {
      const f = footings.get(s.targetId)!;
      const F = item.shape === 'line' ? (((item.w1 + item.w2) / 2) * (item.x2 - item.x1)) / 1000 : item.P;
      if (track === 'eq') f.eq[item.pattern] += F;
      else {
        if (F >= 0) f.down[item.pattern] += F;
        else f.up[item.pattern] += F;
        f.items.push(item);
        mark(item.loadIds, f.id);
      }
      return;
    }
    const t = els.get(s.targetId)!;
    let moved: PathItem;
    if (item.shape === 'line' && from.kind === 'wall') {
      // Straight down: same plan line, mapped onto the member below.
      const w = els.get(from.id) as Wall;
      const ta = t as Element & { a: Pt; b: Pt };
      const p1 = atX(w.a, w.b, item.x1);
      const p2 = atX(w.a, w.b, item.x2);
      let x1 = along(ta.a, ta.b, p1);
      let x2 = along(ta.a, ta.b, p2);
      let w1 = item.w1;
      let w2 = item.w2;
      if (x2 < x1) {
        [x1, x2] = [x2, x1];
        [w1, w2] = [w2, w1];
      }
      moved = { ...item, x1, x2, w1, w2 };
    } else {
      const x = t.kind === 'post' ? 0 : along((t as Element & { a: Pt; b: Pt }).a, (t as Element & { a: Pt; b: Pt }).b, s.plan);
      moved = { ...item, shape: 'point', x, x1: 0, x2: 0, w1: 0, w2: 0 };
    }
    if (track === 'eq') eqIn.get(t.id)!.push(moved);
    else {
      designIn.get(t.id)!.push(moved);
      mark(item.loadIds, t.id);
    }
  };

  /** Anchorage at a connection: 0.9 on dead load that resists, 1.25 on dead load that causes uplift (Baher, 2026-11-29). */
  const checkAnchorage = (at: string, items: PathItem[]) => {
    let Dres = 0;
    let Dcause = 0;
    const up = ZERO();
    const sum = (it: PathItem) => (it.shape === 'line' ? (((it.w1 + it.w2) / 2) * (it.x2 - it.x1)) / 1000 : it.P);
    for (const it of items) {
      const F = sum(it);
      if (it.pattern === 'D') {
        if (F >= 0) Dres += F;
        else Dcause += F;
      } else if (F < 0) up[it.pattern] += it.pattern === 'S' && !it.noImportance ? F * IsU : F;
    }
    if (up.L === 0 && up.S === 0 && Dcause === 0) return;
    let worst: { net: number; c: string } | null = null;
    for (const c of comboList) {
      if (c.D >= 1) continue; // the reduced dead load cases
      const net = c.D * Dres + deadCause * Dcause + c.L * up.L + c.S * up.S;
      if (!worst || net < worst.net) worst = { net, c: c.name };
    }
    if (worst && worst.net < -1e-9) {
      const chains = [...new Set(items.filter((i) => i.uplift || i.deadRole === 'causes').map((i) => i.chain.join(' → ')))];
      anchorage.push({ at, force: -worst.net, combination: worst.c, chain: chains });
    }
  };

  const toEngine = (it: PathItem, k: number): MemberLoad => {
    const base = { id: `i${k}`, pattern: it.pattern, label: it.chain[0] ?? '', noImportance: it.noImportance, slsScale: it.slsScale };
    if (it.shape === 'line') return { ...base, shape: 'line', x1: it.x1 / 1000, x2: it.x2 / 1000, w1: it.w1, w2: it.w2 };
    if (it.shape === 'point') return { ...base, shape: 'point', x: it.x / 1000, P: it.P };
    return { ...base, shape: 'moment', x: it.x / 1000, M: it.M };
  };

  const settings = { cantileverDeflectionMultiplier: 2, defaultBearingLength: 89, maxSpans: 6 };

  for (const id of order) {
    const n = nodes.get(id)!;
    const e = els.get(id)!;
    const items = designIn.get(id)!;
    n.items = items;
    if (n.errors.length) continue;
    const connItems = new Map<number, PathItem[]>(); // per support index, items delivered (for anchorage)
    const send = (si: number, it: PathItem, track: 'design' | 'eq') => {
      if (track === 'design') {
        if (!connItems.has(si)) connItems.set(si, []);
        connItems.get(si)!.push(it);
      }
      deliver(n, n.supports[si]!, it, track);
    };

    if (e.kind === 'beam') {
      const L = dist(e.a, e.b);
      const sups: Support[] = n.supports.map((s, i) => ({ id: `S${i}`, x: s.x / 1000, type: i === 0 ? 'pin' : 'roller', bearingLength: s.bearing > 0 ? s.bearing : null }));
      const all = items.map(toEngine);
      const eqAll = eqIn.get(id)!.map(toEngine);
      const xs = [...all, ...eqAll].flatMap((l) => (l.shape === 'line' ? [l.x1, l.x2] : [l.x]));
      let mesh;
      try {
        mesh = buildMesh(L / 1000, sups, xs, 1000, 1);
      } catch (err) {
        n.errors.push(`${e.label}: ${(err as Error).message}`);
        continue;
      }
      // Segment edges for patterns.
      const segs = mesh.segments;
      // Design track: per item, per segment → reactions; envelope per item (down and up separately).
      items.forEach((it, k) => {
        const load = all[k]!;
        const down = sups.map(() => 0);
        const upv = sups.map(() => 0);
        const onSpans = sups.map(() => new Set<number>());
        segs.forEach((sg, si) => {
          const piece = clipLoad(load, sg.a, sg.b, si === segs.length - 1);
          if (!piece) return;
          const r = solveLoadSet(mesh!, [piece]).reactions;
          r.forEach((rx, j) => {
            if (rx.V >= 0) {
              down[j]! += rx.V;
              if (rx.V > 1e-12) onSpans[j]!.add(si + 1);
            } else upv[j]! += rx.V;
          });
        });
        n.supports.forEach((s, j) => {
          const spans = it.pattern === 'D' ? '' : segs.length > 1 ? ` (max: ${it.pattern === 'L' ? 'live' : 'snow'} on span${onSpans[j]!.size > 1 ? 's' : ''} ${[...onSpans[j]!].join(', ')})` : '';
          const via = e.role === 'header' ? ('header' as const) : ('beam' as const);
          if (down[j]! > 1e-12) send(j, { ...it, via, shape: 'point', P: down[j]!, uplift: false, ...(it.pattern === 'D' ? { deadRole: 'resists' as const } : {}), chain: [...it.chain, `${e.label} → ${s.targetLabel}${spans}`] }, 'design');
          if (upv[j]! < -1e-12) send(j, { ...it, via, shape: 'point', P: upv[j]!, uplift: true, ...(it.pattern === 'D' ? { deadRole: 'causes' as const } : {}), chain: [...it.chain, `${e.label} → ${s.targetLabel} (uplift)`] }, 'design');
        });
      });
      // Equilibrium track: all loaded.
      eqIn.get(id)!.forEach((it, k) => {
        const r = solveLoadSet(mesh!, [eqAll[k]!]).reactions;
        r.forEach((rx, j) => {
          if (Math.abs(rx.V) > 1e-12) send(j, { ...it, shape: 'point', P: rx.V, chain: [...it.chain, e.label] }, 'eq');
        });
      });
      // Strength and deflection checks with the downward design loads (uplift items drive anchorage only).
      const downLoads = items.filter((i) => !i.uplift).map(toEngine);
      try {
        n.design = runMember({ length: L / 1000, supports: sups, section: e.section, compressionEdgeBraced: e.braced ?? true, wetOrExterior: false, includeSelfWeight: false, loads: downLoads, settings }, cv);
        // Replace only this beam’s distributed weight. Preserve reactions from every member above.
        n.screening = { length: L / 1000, supports: sups, section: e.section, compressionEdgeBraced: e.braced ?? true, wetOrExterior: false, settings, includeSelfWeight: e.includeSelfWeight !== false,
          loads: items.filter(i => !i.uplift && !i.loadIds.includes("sw:" + e.id)).map(toEngine) };
        const checks = [n.design.checks.bending, n.design.checks.shear, ...n.design.checks.bearing, ...n.design.checks.deflectionLiveSnow, ...n.design.checks.deflectionTotal];
        const g = checks.reduce((w, c) => (c.ratio !== null && (w === null || c.ratio > w.ratio!) ? c : w), null as (typeof checks)[number] | null);
        n.ratio = g?.ratio ?? null;
        n.governing = g ? `${g.label}${g.governing ? `, ${g.governing.combination}` : ''}` : '';
        if (items.some((i) => i.uplift)) n.warnings.push(`${e.label} receives uplift; stress reversal is not checked.`);
        // Bearing on the wall plate under each wall support.
        n.supports.forEach((s, j) => {
          if (s.targetKind !== 'wall' || e.role === 'header') return; // headers bear on jack studs
          const w = els.get(s.targetId) as Wall;
          const rf = n.design!.reactions[j]!.factoredMax.value;
          const kd = n.design!.checks.bearing[j]?.kd?.KD ?? 1;
          if (!w.plateSpecies) {
            n.plateChecks.push({ at: `${e.label} on ${w.label}`, ratio: null, message: `Plate bearing on ${w.label} blocked: plate species is blank.` });
            return;
          }
          const pb = plateBearing({ species: w.plateSpecies, width: e.section.plies * tables.plyThickness, length: (tables.depths[w.studSize] ?? w.thickness), Qf: rf, KD: kd }, cv);
          n.plateChecks.push({ at: `${e.label} on ${w.label}`, ratio: pb.ratio, message: `Plate bearing on ${w.label}: ${pb.ratio.toFixed(3)}`, resistance: pb.resistance });
        });
      } catch (err) {
        n.errors.push(`${e.label}: ${(err as Error).message}`);
      }
    } else if (e.kind === 'post') {
      const sum = ZERO();
      for (const it of items) if (!it.uplift) sum[it.pattern] += it.P;
      const g = postGeometry(p, e, tables);
      try {
        n.post = checkPost({ section: e.section, height: g.length / 1000, Ke: 1.0, loads: { D: sum.D, L: sum.L, S: sum.S }, includeSelfWeight: false, wetOrExterior: false }, cv);
        n.ratio = n.post.slendernessOK ? n.post.governing.ratio : Infinity;
        n.governing = `Axial compression, ${n.post.governing.combination.name}`;
      } catch (err) {
        n.errors.push(`${e.label}: ${(err as Error).message}`);
      }
      for (const it of items) send(0, { ...it, via: 'post', chain: [...it.chain, `${e.label} → ${n.supports[0]!.targetLabel}`] }, 'design');
      for (const it of eqIn.get(id)!) send(0, { ...it }, 'eq');
    } else if (e.kind === 'wall') {
      // Straight down. A point from a beam or post above needs a stud pack or post in the wall.
      for (const it of items) {
        if (it.shape === 'point' && (it.via === 'beam' || it.via === 'post') && !it.uplift) {
          // One item per wall and location; the source member is the last step of the chain.
          const from = (it.chain[it.chain.length - 1] ?? '').split(' → ')[0];
          const msg = `${e.label}: stud pack / post in wall required at ${(it.x / 1000).toFixed(3)} m (under ${from}).`;
          if (!openItems.includes(msg)) openItems.push(msg);
        }
      }
      const route = (it: PathItem, track: 'design' | 'eq') => {
        if (n.supports.length === 1 && n.supports[0]!.targetKind === 'footing') return send(0, { ...it, chain: track === 'design' ? [...it.chain, `${e.label} → ${n.supports[0]!.targetLabel}`] : it.chain }, track);
        n.supports.forEach((s, j) => {
          const r0 = s.x;
          const r1 = s.x + s.bearing;
          if (it.shape === 'point') {
            if (it.x >= r0 - SUPPORT_TOL && it.x <= r1 + SUPPORT_TOL && !n.supports.slice(0, j).some((o) => it.x >= o.x - SUPPORT_TOL && it.x <= o.x + o.bearing + SUPPORT_TOL))
              send(j, { ...it, chain: track === 'design' ? [...it.chain, `${e.label} → ${s.targetLabel}`] : it.chain }, track);
          } else if (it.shape === 'line') {
            const a = Math.max(it.x1, r0);
            const b = Math.min(it.x2, r1);
            if (b - a < 1e-6) return;
            const wAt = (x: number) => it.w1 + ((it.w2 - it.w1) * (x - it.x1)) / (it.x2 - it.x1 || 1);
            send(j, { ...it, x1: a, x2: b, w1: wAt(a), w2: wAt(b), chain: track === 'design' ? [...it.chain, `${e.label} → ${s.targetLabel}`] : it.chain }, track);
          }
        });
      };
      for (const it of items) route(it, 'design');
      for (const it of eqIn.get(id)!) route(it, 'eq');
    }
    // Anchorage at each connection of this node.
    for (const [si, its] of connItems) checkAnchorage(`${n.label} → ${n.supports[si]!.targetLabel}`, its);
  }

  // ---------- Equilibrium (forces per type) ----------
  const applied = ZERO();
  for (const r of d.loads) if (!r.blocked) applied[r.pattern] += r.applied.F;
  applied.D += wallSW;
  const foundation = ZERO();
  for (const f of footings.values()) for (const k of ['D', 'L', 'S'] as const) foundation[k] += f.eq[k];
  const equilibrium = (['D', 'L', 'S'] as const).map((k) => ({
    pattern: k,
    applied: applied[k],
    foundation: foundation[k],
    ok: Math.abs(applied[k] - foundation[k]) <= 1e-4 * Math.max(1e-9, Math.abs(applied[k])) || (Math.abs(applied[k]) < 1e-9 && Math.abs(foundation[k]) < 1e-9),
  }));

  // ---------- Open items ----------
  for (const n of nodes.values()) for (const er of n.errors) errors.push(er);
  for (const s of d.surfaces) for (const w of s.warnings) if (/thrust not checked|drift and sliding|Cb 0\.45 used/i.test(w) && !openItems.includes(w)) openItems.push(w);
  for (const a of anchorage) openItems.push(`Anchorage required at ${a.at}: ${a.force.toFixed(3)} kN uplift under ${a.combination}.`);
  for (const n of nodes.values()) for (const pc of n.plateChecks) if (pc.ratio === null && !openItems.includes(pc.message)) openItems.push(pc.message);

  const belowMap = new Map<string, string[]>();
  for (const [id, n] of nodes) belowMap.set(id, n.supports.map((s) => s.targetId));
  return { order, nodes, footings: [...footings.values()], errors, openItems, anchorage, equilibrium, pathOfLoad, below: belowMap, blocked };
}

/** Everything under a member, down to the footings. */
export function pathDown(r: LoadPathResult, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const x = stack.pop()!;
    if (out.has(x)) continue;
    out.add(x);
    for (const t of r.below.get(x) ?? []) stack.push(t);
  }
  return out;
}
