// Milestone 4: load path from the roof down to the footings.
// Builds the "rests on" graph from geometry and links, solves members top-down, and passes every reaction
// to the element below with its full source chain. Two tracks (Baher, M4 plan approved 2026-11-29):
//  - design: framing as set (unset = envelope) and, per support, the envelope of every live and snow pattern;
//  - equilibrium: simple framing, every load on every span, for the foundation sum check (Test N).
// Structural numbers come from src/engine (reactionsBySegment, runMember, checkPost, anchorage).
import type { Beam, ModelGate, Opening, Pattern, Post, Project, Pt, Surface, Wall } from './types';
import { dist, levelOf, postGeometry, sortedLevels, type SectionTable } from './geometry';
import { distribute, type DistItem, type Distribution } from './distribute';
import { buildCodeValues, projectDefaults } from './codeValues';
import type { CodeValues, MemberLoad, Support } from '../engine/types';
import { runMember, MemberInputError, type CheckResult, type MemberResult } from '../engine/runMember';
import { checkPost, type PostResult } from '../engine/checks/column';
import { anchorage, reactionsBySegment, type AnchorageResult, type AnchorTerm } from '../engine/transfer';

export const GEOM_TOL = 10; // mm: support search tolerance (approved M4 plan, item 8)
const PARALLEL_SIN = Math.sin((5 * Math.PI) / 180);
const CROSS_SIN = Math.sin((30 * Math.PI) / 180);

export const PERMANENT_OPEN_ITEMS = [
  'Wind uplift not checked (wind is out of scope for M4).',
  'Foundation wall and footing self-weight not included in footing reactions.',
];

// ---------- Types ----------

export interface Hop {
  id: string;
  label: string;
  /** Pattern that produced an envelope reaction, e.g. "max: span 1 loaded". */
  note?: string;
}

export interface PathItem {
  targetId: string;
  pattern: Pattern;
  shape: 'line' | 'point' | 'moment';
  /** Along the target from its start point, mm. */
  x1: number;
  x2: number;
  w1: number; // kN/m
  w2: number;
  x: number;
  P: number; // kN, down positive
  M: number; // kN·m
  noIs: boolean;
  /** Deck live load from snow: SLS = slsScale × this value. */
  slsScale?: number;
  /** The load this came from (load id, or self-weight id). */
  sourceId: string;
  chain: Hop[];
  /** Upward on the target. Travels as its own item, never netted. */
  uplift: boolean;
}

export interface Footing {
  id: string;
  label: string;
  kind: 'pad' | 'strip';
  /** Element it carries (post or wall). */
  underId: string;
  /** Plan position (pad) or line (strip), and the elevation of its top (mm). */
  at: Pt | null;
  a: Pt | null;
  b: Pt | null;
  elevation: number;
}

export interface AnalysisError {
  elementId: string;
  kind: 'no-support' | 'cycle' | 'non-bearing' | 'single-support' | 'zero-length' | 'blank-input' | 'other';
  message: string;
}

export interface BearingInfo {
  supportId: string;
  targetId: string;
  label: string;
  /** Bearing length used, mm, its source, and the full footprint along the beam. */
  length: number;
  footprint: number;
  source: 'geometry' | 'engineer input' | 'header jack stud';
  partial: boolean;
}

export interface PlateBearing {
  supportId: string;
  wallId: string;
  status: 'pass' | 'fail' | 'blocked';
  ratio: number | null;
  Qf: number | null;
  Qr: number | null;
  formula: string;
  message?: string;
  unverified: string[];
}

export interface Connection {
  fromId: string;
  toId: string;
  label: string;
  /** Position on the "from" element, mm, when it is a point connection. */
  x: number | null;
  result: AnchorageResult | null;
  /** The causes of uplift: items with a negative value, and their chains. */
  causes: { value: number; pattern: Pattern; chain: string }[];
}

export type MemberStatus = 'checked' | 'not-checked' | 'blocked';

export interface MemberAnalysis {
  id: string;
  label: string;
  kind: 'wall' | 'beam' | 'post';
  status: MemberStatus;
  /** Highest utilisation over every check, or null when not checked. */
  ratio: number | null;
  pass: boolean | null;
  governing: string;
  message?: string;
  beam?: MemberResult;
  /** Second run with the live and snow uplift items (reverse loading), when there are any. */
  beamReverse?: MemberResult;
  post?: PostResult;
  plate: PlateBearing[];
  bearing: BearingInfo[];
  checks: { id: string; label: string; ratio: number | null; status: string; combination: string; reverse: boolean }[];
  items: PathItem[];
  warnings: string[];
  assumed: string[];
  unverified: string[];
}

export interface FootingResult {
  footing: Footing;
  /** Design track: per type, downward (envelope) and uplift totals, kN. Snow before Is. */
  design: { D: number; L: number; S: number; Lup: number; Sup: number; Dup: number };
  /** Equilibrium track: every load on, simple framing. kN, net. */
  allLoaded: { D: number; L: number; S: number };
  items: PathItem[];
  /** Strip footings: length (mm) for kN/m. */
  length: number | null;
}

export interface Equilibrium {
  applied: Record<Pattern, number>;
  reactions: Record<Pattern, number>;
  error: Record<Pattern, number>;
  ok: boolean;
}

export interface Analysis {
  locked: boolean;
  errors: AnalysisError[];
  warnings: string[];
  openItems: string[];
  members: MemberAnalysis[];
  footings: FootingResult[];
  connections: Connection[];
  equilibrium: Equilibrium | null;
  /** Load id (or self-weight id) → every element and footing its load passes through (design track). */
  pathByLoad: Record<string, string[]>;
  /** Element id → every element and footing below it that its loads reach, itself included. */
  pathByMember: Record<string, string[]>;
  /** Short label for each load or self-weight id that reaches the path. */
  sources: Record<string, string>;
  order: string[];
}

export interface AnalysisOptions {
  selfWeight?: { beams?: boolean; posts?: boolean; walls?: boolean };
}

// ---------- Geometry helpers ----------

type Seg2 = { a: Pt; b: Pt };
const len = (m: Seg2) => dist(m.a, m.b);
const dir = (m: Seg2) => {
  const L = len(m) || 1;
  return { x: (m.b.x - m.a.x) / L, y: (m.b.y - m.a.y) / L };
};
const along = (m: Seg2, p: Pt) => {
  const d = dir(m);
  return (p.x - m.a.x) * d.x + (p.y - m.a.y) * d.y;
};
const offset = (m: Seg2, p: Pt) => {
  const d = dir(m);
  return -(p.x - m.a.x) * d.y + (p.y - m.a.y) * d.x;
};
const pointAt = (m: Seg2, s: number): Pt => {
  const d = dir(m);
  return { x: m.a.x + d.x * s, y: m.a.y + d.y * s };
};
const sinBetween = (m: Seg2, n: Seg2) => {
  const a = dir(m);
  const b = dir(n);
  return Math.abs(a.x * b.y - a.y * b.x);
};
/** Intersection of the infinite lines of m and n: distance along m and along n. */
function crossing(m: Seg2, n: Seg2): { s: number; u: number } | null {
  const d = dir(m);
  const e = dir(n);
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-12) return null;
  const wx = n.a.x - m.a.x;
  const wy = n.a.y - m.a.y;
  const s = (wx * e.y - wy * e.x) / den;
  const u = (wx * d.y - wy * d.x) / den;
  return { s, u };
}

const fmtM = (mm: number) => `${(mm / 1000).toFixed(3)} m`;
const plyT = (t: SectionTable) => t.plyThickness;
const widthOf = (sec: { plies: number }, t: SectionTable) => sec.plies * plyT(t);

// ---------- Rests-on graph ----------

interface BeamSup {
  targetId: string;
  targetKind: 'post' | 'wall' | 'beam';
  x: number; // mm along the beam: centre of the bearing
  bearing: BearingInfo;
  priority: number;
  lo: number;
  hi: number;
}

interface WallPiece {
  s0: number;
  s1: number;
  targetId: string; // element or footing id
  map: (s: number) => number;
}

interface Rest {
  el: Wall | Beam | Post;
  beamSups?: BeamSup[];
  wallPieces?: WallPiece[];
  post?: { targetId: string; x: number };
}

interface Graph {
  rests: Map<string, Rest>;
  footings: Footing[];
  errors: AnalysisError[];
  warnings: string[];
}

function levelBelow(p: Project, levelId: string) {
  const ls = sortedLevels(p);
  const i = ls.findIndex((l) => l.id === levelId);
  return i > 0 ? ls[i - 1]! : null;
}
const isLowest = (p: Project, levelId: string) => sortedLevels(p)[0]!.id === levelId;

function openingsOf(p: Project, w: Wall): { s0: number; s1: number; headerId: string | null }[] {
  return p.elements
    .filter((o): o is Opening => o.kind === 'opening' && o.wallId === w.id)
    .map((o) => ({ s0: o.offset, s1: o.offset + o.width, headerId: o.headerId }))
    .sort((a, b) => a.s0 - b.s0);
}

/** Where a force at plan point q on wall w goes: the wall, or the header of an opening at that point. */
function onWall(p: Project, w: Wall, q: Pt): { id: string; x: number } {
  const s = along(w, q);
  const o = openingsOf(p, w).find((x) => s > x.s0 + 1e-6 && s < x.s1 - 1e-6 && x.headerId);
  if (o) {
    const h = p.elements.find((e): e is Beam => e.id === o.headerId && e.kind === 'beam');
    if (h) return { id: h.id, x: Math.min(Math.max(along(h, q), 0), len(h)) };
  }
  return { id: w.id, x: Math.min(Math.max(s, 0), len(w)) };
}

export function buildGraph(p: Project, t: SectionTable): Graph {
  const rests = new Map<string, Rest>();
  const footings: Footing[] = [];
  const errors: AnalysisError[] = [];
  const warnings: string[] = [];
  const els = p.elements;
  const byId = new Map(els.map((e) => [e.id, e]));
  let nPad = 0;
  let nStrip = 0;
  const addFooting = (kind: 'pad' | 'strip', under: Wall | Post, elevation: number): Footing => {
    const f: Footing = {
      id: `ft:${under.id}`,
      label: kind === 'pad' ? `FT${++nPad}` : `SF${++nStrip}`,
      kind,
      underId: under.id,
      at: under.kind === 'post' ? { ...under.at } : null,
      a: under.kind === 'wall' ? { ...under.a } : null,
      b: under.kind === 'wall' ? { ...under.b } : null,
      elevation,
    };
    footings.push(f);
    return f;
  };

  // Posts first, so pad footings are numbered in post order.
  for (const e of els) {
    if (e.kind !== 'post') continue;
    const g = postGeometry(p, e, t);
    if (!(g.length > 1)) errors.push({ elementId: e.id, kind: 'zero-length', message: `${e.label} has zero length (base ${g.baseFrom}, top ${g.topFrom}). Check its links and elevations.` });
    const base = e.baseId ? byId.get(e.baseId) : undefined;
    if (base && (base.kind === 'wall' || base.kind === 'beam')) {
      if (base.kind === 'wall' && !base.bearing && !base.foundation)
        errors.push({ elementId: e.id, kind: 'non-bearing', message: `${e.label}'s load lands on ${base.label}, which is non-bearing. Mark it bearing or add a post.` });
      const tgt = base.kind === 'wall' ? onWall(p, base, e.at) : { id: base.id, x: Math.min(Math.max(along(base, e.at), 0), len(base)) };
      rests.set(e.id, { el: e, post: { targetId: tgt.id, x: tgt.x } });
      continue;
    }
    if (isLowest(p, e.levelId)) {
      const f = addFooting('pad', e, g.base);
      rests.set(e.id, { el: e, post: { targetId: f.id, x: 0 } });
      continue;
    }
    // Geometry: a beam of this level that carries the floor, or a wall on the level below.
    const below = levelBelow(p, e.levelId);
    const bm = els.find((b): b is Beam => b.kind === 'beam' && b.levelId === e.levelId && b.carries === 'floor' && b.role !== 'header' && Math.abs(offset(b, e.at)) <= widthOf(b.section, t) / 2 + GEOM_TOL && along(b, e.at) >= -GEOM_TOL && along(b, e.at) <= len(b) + GEOM_TOL);
    const wl = below && els.find((w): w is Wall => w.kind === 'wall' && w.levelId === below.id && Math.abs(offset(w, e.at)) <= w.thickness / 2 + GEOM_TOL && along(w, e.at) >= -GEOM_TOL && along(w, e.at) <= len(w) + GEOM_TOL);
    if (bm) rests.set(e.id, { el: e, post: { targetId: bm.id, x: Math.min(Math.max(along(bm, e.at), 0), len(bm)) } });
    else if (wl && (wl.bearing || wl.foundation)) {
      const tgt = onWall(p, wl, e.at);
      rests.set(e.id, { el: e, post: { targetId: tgt.id, x: tgt.x } });
    } else if (wl) errors.push({ elementId: e.id, kind: 'non-bearing', message: `${e.label}'s load lands on ${wl.label}, which is non-bearing. Mark it bearing or add a post.` });
    else errors.push({ elementId: e.id, kind: 'no-support', message: `${e.label} has nothing under it at (${fmtM(e.at.x)}, ${fmtM(e.at.y)}).` });
  }

  // Walls: bearing and foundation walls carry load and pass it straight down.
  for (const w of els) {
    if (w.kind !== 'wall' || (!w.bearing && !w.foundation)) continue;
    const Lw = len(w);
    if (w.foundation || isLowest(p, w.levelId)) {
      const f = addFooting('strip', w, levelOf(p, w.levelId).elevation);
      rests.set(w.id, { el: w, wallPieces: [{ s0: 0, s1: Lw, targetId: f.id, map: (s) => s }] });
      continue;
    }
    const below = levelBelow(p, w.levelId)!;
    // Candidates along w: [s0, s1] intervals with a priority (lower wins) and a coordinate map.
    type Cand = { s0: number; s1: number; targetId: string; prio: number; map: (s: number) => number; bearing: boolean; label: string };
    const cands: Cand[] = [];
    const parallelWithin = (m: Seg2, half: number) => {
      if (sinBetween(w, m) > PARALLEL_SIN) return null;
      const o1 = offset(w, m.a);
      const o2 = offset(w, m.b);
      if (Math.abs((o1 + o2) / 2) > half + GEOM_TOL) return null;
      const s0 = Math.max(0, Math.min(along(w, m.a), along(w, m.b)));
      const s1 = Math.min(Lw, Math.max(along(w, m.a), along(w, m.b)));
      return s1 - s0 > 1 ? { s0, s1 } : null;
    };
    const mapTo = (m: Seg2) => (s: number) => Math.min(Math.max(along(m, pointAt(w, s)), 0), len(m));
    for (const c of els) {
      if (c.kind === 'wall' && c.levelId === below.id) {
        const iv = parallelWithin(c, c.thickness / 2);
        if (!iv) continue;
        const bearing = c.bearing || c.foundation;
        // The lower wall's openings are carried by their headers.
        const ops = openingsOf(p, c).map((o) => {
          const a = along(w, pointAt(c, o.s0));
          const b = along(w, pointAt(c, o.s1));
          return { lo: Math.min(a, b), hi: Math.max(a, b), headerId: o.headerId };
        });
        let s = iv.s0;
        for (const o of ops.sort((x, y) => x.lo - y.lo)) {
          if (o.hi <= iv.s0 || o.lo >= iv.s1) continue;
          if (o.lo > s) cands.push({ s0: s, s1: o.lo, targetId: c.id, prio: bearing ? 1 : 9, map: mapTo(c), bearing, label: c.label });
          const h = o.headerId ? (byId.get(o.headerId) as Beam | undefined) : undefined;
          if (h) cands.push({ s0: Math.max(o.lo, iv.s0), s1: Math.min(o.hi, iv.s1), targetId: h.id, prio: bearing ? 2 : 9, map: mapTo(h), bearing, label: h.label });
          s = Math.max(s, o.hi);
        }
        if (s < iv.s1) cands.push({ s0: s, s1: iv.s1, targetId: c.id, prio: bearing ? 1 : 9, map: mapTo(c), bearing, label: c.label });
      }
      if (c.kind === 'beam' && c.levelId === w.levelId && c.carries === 'floor' && c.role !== 'header') {
        const iv = parallelWithin(c, widthOf(c.section, t) / 2);
        if (iv) cands.push({ ...iv, targetId: c.id, prio: 3, map: mapTo(c), bearing: true, label: c.label });
      }
    }
    // Sweep: each part of w goes to the best candidate over it.
    const own = openingsOf(p, w);
    const cuts = [...new Set([0, Lw, ...cands.flatMap((c) => [c.s0, c.s1]), ...own.flatMap((o) => [o.s0, o.s1])])].filter((x) => x >= 0 && x <= Lw).sort((a, b) => a - b);
    const pieces: WallPiece[] = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const s0 = cuts[i]!;
      const s1 = cuts[i + 1]!;
      if (s1 - s0 < 1e-6) continue;
      const mid = (s0 + s1) / 2;
      const over = cands.filter((c) => c.s0 <= mid && c.s1 >= mid).sort((a, b) => a.prio - b.prio);
      const best = over[0];
      if (best && best.bearing) {
        const prev = pieces[pieces.length - 1];
        if (prev && prev.targetId === best.targetId && Math.abs(prev.s1 - s0) < 1e-6) prev.s1 = s1;
        else pieces.push({ s0, s1, targetId: best.targetId, map: best.map });
        continue;
      }
      if (s1 - s0 <= GEOM_TOL) continue;
      if (own.some((o) => o.s0 <= mid && o.s1 >= mid)) continue; // no studs over this wall's own opening
      if (best && !best.bearing)
        errors.push({ elementId: w.id, kind: 'non-bearing', message: `${w.label}'s load lands on ${best.label}, which is non-bearing (${fmtM(s0)} to ${fmtM(s1)} along ${w.label}). Mark it bearing or add a beam.` });
      else errors.push({ elementId: w.id, kind: 'no-support', message: `${w.label} has nothing under it from ${fmtM(s0)} to ${fmtM(s1)} along its length.` });
    }
    rests.set(w.id, { el: w, wallPieces: pieces });
  }

  // Beams, headers, girders and ridge beams.
  for (const b of els) {
    if (b.kind !== 'beam') continue;
    const Lb = len(b);
    const sups: BeamSup[] = [];
    const nonBearing: { label: string; lo: number; hi: number }[] = [];
    const add = (s: BeamSup) => sups.push(s);
    const bearingAt = (lo: number, hi: number, footprint: number, supportId: string, targetId: string, lbl: string, source: BearingInfo['source']): { x: number; info: BearingInfo; lo: number; hi: number } => {
      const a = Math.max(0, lo);
      const c = Math.min(Lb, hi);
      let l = Math.max(0, c - a);
      let src = source;
      const atA = a <= GEOM_TOL;
      const atB = c >= Lb - GEOM_TOL;
      if (source === 'geometry' && atA && b.bearingA !== null && b.bearingA > 0 && b.role !== 'header') {
        l = b.bearingA;
        src = 'engineer input';
      } else if (source === 'geometry' && atB && b.bearingB !== null && b.bearingB > 0 && b.role !== 'header') {
        l = b.bearingB;
        src = 'engineer input';
      }
      const x = src === 'engineer input' ? (atA ? l / 2 : Lb - l / 2) : (a + c) / 2;
      return { x, lo, hi, info: { supportId, targetId, label: lbl, length: l, footprint, source: src, partial: src === 'geometry' && l < footprint - 1 } };
    };
    if (b.role === 'header' && b.openingId) {
      const o = byId.get(b.openingId) as Opening | undefined;
      const w = o ? (byId.get(o.wallId) as Wall | undefined) : undefined;
      if (!w) {
        errors.push({ elementId: b.id, kind: 'no-support', message: `${b.label} has no wall (its opening is missing).` });
        continue;
      }
      const la = b.bearingA ?? p.defaults.headerBearing;
      const lb = b.bearingB ?? p.defaults.headerBearing;
      for (const [x, l, end] of [
        [la / 2, la, 'A'],
        [Lb - lb / 2, lb, 'B'],
      ] as const) {
        add({ targetId: w.id, targetKind: 'wall', x, priority: 0, lo: x - l / 2, hi: x + l / 2, bearing: { supportId: `${w.label}-${end}`, targetId: w.id, label: `${w.label} (jack studs, end ${end})`, length: l, footprint: l, source: 'header jack stud', partial: false } });
      }
      rests.set(b.id, { el: b, beamSups: sups });
      continue;
    }
    const lvl = b.carries === 'roof' ? b.levelId : levelBelow(p, b.levelId)?.id ?? null;
    for (const e of els) {
      if (e.kind === 'post') {
        const linked = e.supportsId === b.id;
        if (!linked && (e.supportsId !== null || e.levelId !== lvl)) continue;
        const pb = widthOf(e.section, t);
        const pd = t.depths[e.section.size] ?? pb;
        const fp = Math.min(pb, pd); // orientation unknown: the smaller side along the beam (conservative)
        const s = along(b, e.at);
        if (!linked && Math.abs(offset(b, e.at)) > Math.max(pb, pd) / 2 + GEOM_TOL) continue;
        if (s < -fp / 2 - GEOM_TOL || s > Lb + fp / 2 + GEOM_TOL) {
          if (linked) warnings.push(`${e.label} is linked to ${b.label} but stands past its end (${fmtM(s)} along it). It is ignored as a support.`);
          continue;
        }
        if (linked && Math.abs(offset(b, e.at)) > Math.max(pb, pd) / 2 + GEOM_TOL) warnings.push(`${e.label} is linked to ${b.label} but is ${fmtM(Math.abs(offset(b, e.at)))} off its line.`);
        const r = bearingAt(s - fp / 2, s + fp / 2, fp, e.label, e.id, e.label, 'geometry');
        add({ targetId: e.id, targetKind: 'post', x: r.x, priority: linked ? 0 : 1, lo: r.lo, hi: r.hi, bearing: r.info });
      }
      if (e.kind === 'wall' && e.levelId === lvl) {
        const sn = sinBetween(b, e);
        if (sn < CROSS_SIN) continue;
        const c = crossing(b, e);
        if (!c || c.u < -GEOM_TOL || c.u > len(e) + GEOM_TOL) continue;
        const fp = e.thickness / sn;
        if (c.s + fp / 2 < -GEOM_TOL || c.s - fp / 2 > Lb + GEOM_TOL) continue;
        if (!e.bearing && !e.foundation) {
          nonBearing.push({ label: e.label, lo: c.s - fp / 2, hi: c.s + fp / 2 });
          continue;
        }
        const q = pointAt(e, c.u);
        const tgt = onWall(p, e, q);
        const r = bearingAt(c.s - fp / 2, c.s + fp / 2, fp, e.label, tgt.id, e.label, 'geometry');
        add({ targetId: tgt.id, targetKind: tgt.id === e.id ? 'wall' : 'beam', x: r.x, priority: 2, lo: r.lo, hi: r.hi, bearing: r.info });
      }
      if (e.kind === 'beam' && e.id !== b.id && e.levelId === b.levelId && e.role !== 'header' && e.carries === b.carries) {
        const sn = sinBetween(b, e);
        if (sn < CROSS_SIN) continue;
        const c = crossing(b, e);
        if (!c || c.u < -GEOM_TOL || c.u > len(e) + GEOM_TOL) continue;
        // Beam on beam (hanger or girder) only at this beam's ends.
        const ew = widthOf(e.section, t) / sn;
        if (!(Math.abs(c.s) <= ew / 2 + GEOM_TOL || Math.abs(c.s - Lb) <= ew / 2 + GEOM_TOL)) continue;
        const r = bearingAt(c.s - ew / 2, c.s + ew / 2, ew, e.label, e.id, e.label, 'geometry');
        add({ targetId: e.id, targetKind: 'beam', x: r.x, priority: 3, lo: r.lo, hi: r.hi, bearing: r.info });
      }
    }
    // Overlapping supports: the explicit one wins (linked post, then post, wall, beam).
    sups.sort((x, y) => x.priority - y.priority || x.x - y.x);
    const kept: BeamSup[] = [];
    for (const s of sups) {
      const clash = kept.find((k) => s.lo < k.hi - 1e-6 && s.hi > k.lo + 1e-6);
      if (clash) {
        if (s.priority !== clash.priority) warnings.push(`${b.label}: ${clash.bearing.label} and ${s.bearing.label} are both under it at ${fmtM(clash.x)}. ${clash.bearing.label} takes the load (explicit link first).`);
        else errors.push({ elementId: b.id, kind: 'other', message: `${b.label}: ${clash.bearing.label} and ${s.bearing.label} overlap under it at ${fmtM(clash.x)}. Remove one.` });
        continue;
      }
      kept.push(s);
    }
    kept.sort((x, y) => x.x - y.x);
    for (const nb of nonBearing) {
      if (!kept.some((k) => nb.lo < k.hi && nb.hi > k.lo))
        errors.push({ elementId: b.id, kind: 'non-bearing', message: `${b.label}'s reaction lands on ${nb.label}, which is non-bearing. Mark it bearing or add a post.` });
    }
    const endCovered = (x: number) => kept.some((k) => k.lo - GEOM_TOL <= x && k.hi + GEOM_TOL >= x);
    const freeEnds: string[] = [];
    if (!endCovered(0)) freeEnds.push(`left end at x = ${fmtM(0)}`);
    if (!endCovered(Lb)) freeEnds.push(`right end at x = ${fmtM(Lb)}`);
    if (kept.length < 2) {
      if (freeEnds.length && !nonBearing.length)
        errors.push({ elementId: b.id, kind: 'no-support', message: `${b.label} has nothing under its ${freeEnds.join(' and its ')}.${kept.length === 1 ? ` It has one support (${kept[0]!.bearing.label}) and no fixity: a member needs two supports.` : ''}` });
      else if (!nonBearing.length) errors.push({ elementId: b.id, kind: 'single-support', message: `${b.label} has only one support (${kept[0]?.bearing.label ?? 'none'}) and no fixity. Add a second support.` });
    } else if (freeEnds.length) warnings.push(`${b.label} cantilevers past its last support at its ${freeEnds.join(' and ')}. Check this is intended.`);
    for (const k of kept) {
      if (k.bearing.partial) warnings.push(`${b.label}: partial bearing on ${k.bearing.label}: ${k.bearing.length.toFixed(0)} mm of ${k.bearing.footprint.toFixed(0)} mm (the beam stops partway across).`);
    }
    rests.set(b.id, { el: b, beamSups: kept });
  }
  return { rests, footings, errors, warnings };
}

/** Top-down order (Kahn). Elements left over are on a cycle; the loop is reported in full. */
export function solveOrder(g: Graph, labelOf: (id: string) => string): { order: string[]; cycle: AnalysisError | null } {
  const targets = (r: Rest): string[] => [...(r.beamSups?.map((s) => s.targetId) ?? []), ...(r.wallPieces?.map((s) => s.targetId) ?? []), ...(r.post ? [r.post.targetId] : [])].filter((id) => g.rests.has(id));
  const indeg = new Map<string, number>([...g.rests.keys()].map((k) => [k, 0]));
  for (const r of g.rests.values()) for (const tid of new Set(targets(r))) indeg.set(tid, indeg.get(tid)! + 1);
  const q = [...indeg].filter(([, d]) => d === 0).map(([k]) => k);
  const order: string[] = [];
  while (q.length) {
    const id = q.shift()!;
    order.push(id);
    for (const tid of new Set(targets(g.rests.get(id)!))) {
      indeg.set(tid, indeg.get(tid)! - 1);
      if (indeg.get(tid) === 0) q.push(tid);
    }
  }
  if (order.length === g.rests.size) return { order, cycle: null };
  // Walk "rests on" links among the leftovers until one repeats.
  const left = new Set([...g.rests.keys()].filter((k) => !order.includes(k)));
  let cur = [...left][0]!;
  const path: string[] = [];
  while (!path.includes(cur)) {
    path.push(cur);
    cur = targets(g.rests.get(cur)!).find((t) => left.has(t))!;
  }
  const loop = [...path.slice(path.indexOf(cur)), cur].map(labelOf);
  const msg = loop.slice(0, -1).map((l, i) => (i === 0 ? `${l} rests on ${loop[i + 1]}` : `which rests on ${loop[i + 1]}`)).join(', ');
  return { order, cycle: { elementId: cur, kind: 'cycle', message: `Load path loop: ${msg}. Break the loop.` } };
}

// ---------- Tracks ----------

const ftId = (id: string) => id.startsWith('ft:');

function shortSource(p: Project, loadId: string, label: string): Hop {
  const gen = /^gen:(.+):([DLS])$/.exec(loadId);
  if (gen) {
    const s = p.elements.find((e) => e.id === gen[1]);
    const kind = gen[2] === 'D' ? 'dead' : gen[2] === 'L' ? 'live' : 'snow';
    return { id: gen[1]!, label: `${s?.label ?? '?'} ${kind}` };
  }
  const sw = /^(w?sw):(.+)$/.exec(loadId);
  if (sw) {
    const e = p.elements.find((x) => x.id === sw[2]);
    return { id: sw[2]!, label: `${e?.label ?? '?'} self-weight` };
  }
  const l = p.loads.find((x) => x.id === loadId);
  const sid = l && l.shape !== 'moment' ? (l.shape === 'area' ? l.surfaceId : l.surfaceId) : null;
  return { id: sid ?? loadId, label };
}

interface TrackOut {
  inbox: Map<string, PathItem[]>;
  footings: Map<string, PathItem[]>;
  connections: Map<string, { fromId: string; toId: string; label: string; x: number | null; items: PathItem[] }>;
  sources: Record<string, string>;
  lost: string[];
}

function itemForce(it: PathItem): number {
  if (it.shape === 'point') return it.P;
  if (it.shape === 'line') return (((it.w1 + it.w2) / 2) * (it.x2 - it.x1)) / 1000;
  return 0;
}

function seedItems(p: Project, d: Distribution, wallSW: PathItem[]): PathItem[] {
  const out: PathItem[] = [];
  for (const r of d.loads) {
    if (r.blocked) continue;
    for (const it of r.items) {
      if (it.view) continue;
      const src = shortSource(p, it.loadId, it.loadLabel);
      out.push(fromDist(it, src));
    }
  }
  return [...out, ...wallSW];
}

function fromDist(it: DistItem, src: Hop): PathItem {
  return {
    targetId: it.memberId,
    pattern: it.pattern,
    shape: it.shape,
    x1: it.x1,
    x2: it.x2,
    w1: it.w1,
    w2: it.w2,
    x: it.x,
    P: it.P,
    M: it.M,
    noIs: !!it.noIs,
    ...(it.slsScale !== undefined ? { slsScale: it.slsScale } : {}),
    sourceId: it.loadId,
    chain: [src],
    uplift: it.uplift,
  };
}

function runTrack(p: Project, g: Graph, order: string[], seed: PathItem[], mode: 'design' | 'equilibrium'): TrackOut {
  const inbox = new Map<string, PathItem[]>();
  const footings = new Map<string, PathItem[]>(g.footings.map((f) => [f.id, []]));
  const connections: TrackOut['connections'] = new Map();
  const sources: Record<string, string> = {};
  const lost: string[] = [];
  const push = (it: PathItem) => {
    if (ftId(it.targetId)) footings.get(it.targetId)?.push(it);
    else {
      if (!inbox.has(it.targetId)) inbox.set(it.targetId, []);
      inbox.get(it.targetId)!.push(it);
    }
  };
  for (const it of seed) {
    sources[it.sourceId] = it.chain[0]!.label;
    push(it);
  }
  const conn = (fromId: string, toId: string, lbl: string, x: number | null, it: PathItem) => {
    const k = `${fromId}|${toId}|${x === null ? '' : x.toFixed(1)}`;
    if (!connections.has(k)) connections.set(k, { fromId, toId, label: lbl, x, items: [] });
    connections.get(k)!.items.push(it);
  };
  const labelOf = (id: string) => p.elements.find((e) => e.id === id)?.label ?? g.footings.find((f) => f.id === id)?.label ?? id;

  for (const id of order) {
    const r = g.rests.get(id)!;
    const el = r.el;
    const items = (inbox.get(id) ?? []).filter((it) => Math.abs(itemForce(it)) > 1e-12 || it.shape === 'moment');
    const hop = (note?: string): Hop => ({ id: el.id, label: el.label, ...(note ? { note } : {}) });
    if (r.post) {
      const { targetId, x } = r.post;
      for (const it of items) {
        const n: PathItem = { ...it, targetId, shape: 'point', x, P: itemForce(it), x1: 0, x2: 0, w1: 0, w2: 0, chain: [...it.chain, hop()] };
        push(n);
        conn(el.id, targetId, `${el.label}–${labelOf(targetId)}`, null, n);
      }
      continue;
    }
    if (r.wallPieces) {
      for (const it of items) {
        if (it.shape === 'moment') {
          lost.push(`${el.label}: a point moment on a wall is not passed down (${it.chain[0]?.label}).`);
          continue;
        }
        if (it.shape === 'point') {
          const pc = r.wallPieces.find((pc) => it.x >= pc.s0 - 1e-6 && it.x <= pc.s1 + 1e-6);
          if (!pc) {
            lost.push(`${el.label}: a point load at ${fmtM(it.x)} has nothing under it (${it.chain[0]?.label}).`);
            continue;
          }
          const n: PathItem = { ...it, targetId: pc.targetId, x: pc.map(it.x), chain: [...it.chain, hop()] };
          push(n);
          conn(el.id, pc.targetId, `${el.label}–${labelOf(pc.targetId)}`, null, n);
          continue;
        }
        const slope = (it.w2 - it.w1) / (it.x2 - it.x1 || 1);
        let covered = 0;
        for (const pc of r.wallPieces) {
          const a = Math.max(it.x1, pc.s0);
          const b = Math.min(it.x2, pc.s1);
          if (b - a < 1e-6) continue;
          covered += b - a;
          const wa = it.w1 + slope * (a - it.x1);
          const wb = it.w1 + slope * (b - it.x1);
          let x1 = pc.map(a);
          let x2 = pc.map(b);
          let w1 = wa;
          let w2 = wb;
          if (x2 < x1) {
            [x1, x2] = [x2, x1];
            [w1, w2] = [w2, w1];
          }
          const n: PathItem = { ...it, targetId: pc.targetId, x1, x2, w1, w2, chain: [...it.chain, hop()] };
          push(n);
          conn(el.id, pc.targetId, `${el.label}–${labelOf(pc.targetId)}`, null, n);
        }
        if (covered < it.x2 - it.x1 - 1) lost.push(`${el.label}: part of a line load (${it.chain[0]?.label}) has nothing under it.`);
      }
      continue;
    }
    if (r.beamSups) {
      if (!items.length || r.beamSups.length < 2) continue;
      const bmod = beamModel(el as Beam, r.beamSups, items);
      let Rl: number[][][];
      let segs: { a: number; b: number }[];
      try {
        ({ R: Rl, segments: segs } = reactionsBySegment(bmod.length, bmod.supports, bmod.loads));
      } catch (e) {
        lost.push(`${el.label}: ${(e as Error).message}`);
        continue;
      }
      const nSeg = segs.length;
      // Reactions per original item: sum its pieces (an item over a bearing becomes a point at that support).
      const R = items.map(() => segs.map(() => r.beamSups!.map(() => 0)));
      Rl.forEach((m, li) => m.forEach((row, k) => row.forEach((v, j) => (R[bmod.owner[li]!]![k]![j]! += v))));
      items.forEach((it, i) => {
        r.beamSups!.forEach((s, j) => {
          const parts = R[i]!.map((row) => row[j]!);
          const emit = (value: number, uplift: boolean, note?: string) => {
            if (Math.abs(value) < 1e-12) return;
            const n: PathItem = { ...it, targetId: s.targetId, shape: 'point', x: deliverX(p, s, el as Beam), P: value, x1: 0, x2: 0, w1: 0, w2: 0, M: 0, uplift, chain: [...it.chain, hop(note)] };
            push(n);
            conn(el.id, s.targetId, `${el.label}–${s.bearing.label}`, s.x, n);
          };
          if (mode === 'equilibrium') {
            const v = parts.reduce((a, b) => a + b, 0);
            emit(v, v < 0);
            return;
          }
          const loaded = parts.map((v, k) => ({ v, k })).filter((o) => Math.abs(o.v) > 1e-12);
          const pos = loaded.filter((o) => o.v > 0);
          const neg = loaded.filter((o) => o.v < 0);
          const spans = (os: { k: number }[]) => os.map((o) => o.k + 1).join(' + ');
          const patterned = it.pattern !== 'D' && nSeg > 1;
          const note = (os: { k: number }[], what: string) => (patterned && os.length < loaded.length ? `${what}: span${os.length > 1 ? 's' : ''} ${spans(os)} loaded` : undefined);
          emit(pos.reduce((a, o) => a + o.v, 0), false, note(pos, 'max'));
          emit(neg.reduce((a, o) => a + o.v, 0), true, note(neg, 'uplift'));
        });
      });
      continue;
    }
  }
  return { inbox, footings, connections, sources, lost };
}

/**
 * The beam as solved: its span runs between the bearing centres of the end supports when the beam ends on them
 * (the reaction acts at the centre of the bearing, approved M4 plan item 8). Load over the end bearing goes straight
 * into that support as a point load there, so the bearing never becomes a false cantilever. A beam that runs past
 * its last support keeps that overhang as a real cantilever.
 */
export function beamModel(bm: Beam, sups: BeamSup[], items: PathItem[]): { length: number; trimA: number; supports: Support[]; loads: MemberLoad[]; owner: number[] } {
  const Lb = len(bm);
  const first = sups[0]!;
  const last = sups[sups.length - 1]!;
  const tA = first.lo <= GEOM_TOL && first.x > 0 ? first.x : 0;
  const tB = last.hi >= Lb - GEOM_TOL && last.x < Lb ? last.x : Lb;
  const supports: Support[] = sups.map((s, j) => ({ id: `s${j}`, x: (s.x - tA) / 1000, type: 'pin', bearingLength: s.bearing.length }));
  const loads: MemberLoad[] = [];
  const owner: number[] = [];
  const add = (l: MemberLoad, i: number) => {
    loads.push(l);
    owner.push(i);
  };
  items.forEach((it, i) => {
    const base = toMemberLoad(it, i);
    if (it.shape === 'line') {
      const slope = (it.w2 - it.w1) / (it.x2 - it.x1 || 1);
      const w = (x: number) => it.w1 + slope * (x - it.x1);
      const piece = (a: number, b: number) => (b - a > 1e-9 ? (((w(a) + w(b)) / 2) * (b - a)) / 1000 : 0);
      const a = Math.max(it.x1, tA);
      const b = Math.min(it.x2, tB);
      if (b - a > 1e-9) add({ ...base, shape: 'line', x1: (a - tA) / 1000, x2: (b - tA) / 1000, w1: w(a), w2: w(b) } as MemberLoad, i);
      const fa = piece(it.x1, Math.min(it.x2, tA));
      const fb = piece(Math.max(it.x1, tB), it.x2);
      if (Math.abs(fa) > 1e-15) add({ ...base, shape: 'point', x: 0, P: fa } as MemberLoad, i);
      if (Math.abs(fb) > 1e-15) add({ ...base, shape: 'point', x: (tB - tA) / 1000, P: fb } as MemberLoad, i);
    } else {
      const x = Math.min(Math.max(it.x, tA), tB);
      add(it.shape === 'point' ? ({ ...base, x: (x - tA) / 1000 } as MemberLoad) : ({ ...base, x: (x - tA) / 1000 } as MemberLoad), i);
    }
  });
  return { length: (tB - tA) / 1000, trimA: tA, supports, loads, owner };
}

/** Position on the support element where a beam reaction lands (mm along it). Posts: 0 (axial). */
function deliverX(p: Project, s: BeamSup, bm: Beam): number {
  const tgt = p.elements.find((e) => e.id === s.targetId);
  if (!tgt || (tgt.kind !== 'wall' && tgt.kind !== 'beam')) return 0;
  const q = pointAt(bm, s.x);
  return Math.min(Math.max(along(tgt, q), 0), len(tgt));
}

function toMemberLoad(it: PathItem, i: number): MemberLoad {
  const base = { id: `i${i}`, pattern: it.pattern, label: it.chain.map((h) => h.label).join(' → '), noIs: it.noIs, ...(it.slsScale !== undefined ? { slsScale: it.slsScale } : {}) };
  if (it.shape === 'line') return { ...base, shape: 'line', x1: it.x1 / 1000, x2: it.x2 / 1000, w1: it.w1, w2: it.w2 };
  if (it.shape === 'point') return { ...base, shape: 'point', x: it.x / 1000, P: it.P };
  return { ...base, shape: 'moment', x: it.x / 1000, M: it.M };
}

// ---------- Main ----------

export function analyze(p: Project, gate: ModelGate, t: SectionTable, opts: AnalysisOptions = {}, cvIn?: CodeValues): Analysis {
  const empty: Analysis = { locked: true, errors: [], warnings: [], openItems: [], members: [], footings: [], connections: [], equilibrium: null, pathByLoad: {}, pathByMember: {}, sources: {}, order: [] };
  if (gate !== 'confirmed') return empty;
  const cv = cvIn ?? buildCodeValues();
  const density = cv.woodDensity.value;
  const sw = { beams: opts.selfWeight?.beams !== false, posts: opts.selfWeight?.posts !== false, walls: opts.selfWeight?.walls !== false };
  const errors: AnalysisError[] = [];
  const warnings: string[] = [];
  const g = buildGraph(p, t);
  errors.push(...g.errors);
  warnings.push(...g.warnings);
  const labelOf = (id: string) => p.elements.find((e) => e.id === id)?.label ?? g.footings.find((f) => f.id === id)?.label ?? id;
  const { order, cycle } = solveOrder(g, labelOf);
  if (cycle) errors.push(cycle);

  // Wall self-weight: wall dead load × height, on bearing stud walls, except over openings.
  const wallSW: PathItem[] = [];
  if (sw.walls) {
    const dw = p.loadSettings.deadWall;
    const studWalls = p.elements.filter((e): e is Wall => e.kind === 'wall' && e.bearing && !e.foundation);
    if (studWalls.length && dw.value === null)
      errors.push({ elementId: studWalls[0]!.id, kind: 'blank-input', message: 'Wall dead load is blank. Enter it in Loads → Project loads (kPa per m² of wall). Wall self-weight is part of the load path.' });
    else
      for (const w of studWalls) {
        const q = (dw.value! * w.height) / 1000; // kN/m
        const L = len(w);
        let s = 0;
        const pieces: [number, number][] = [];
        for (const o of openingsOf(p, w)) {
          if (o.s0 > s) pieces.push([s, o.s0]);
          s = Math.max(s, o.s1);
        }
        if (s < L) pieces.push([s, L]);
        for (const [a, b] of pieces)
          wallSW.push({ targetId: w.id, pattern: 'D', shape: 'line', x1: a, x2: b, w1: q, w2: q, x: 0, P: 0, M: 0, noIs: false, sourceId: `wsw:${w.id}`, chain: [{ id: w.id, label: `${w.label} self-weight` }], uplift: false });
      }
  }
  // Loads on non-bearing walls cannot be passed down.
  const dDesign = distribute(p, t, density, { framing: 'as-set', splitSign: true, selfWeight: { beams: sw.beams, posts: sw.posts } });
  const dEq = distribute(p, t, density, { framing: 'simple', splitSign: true, selfWeight: { beams: sw.beams, posts: sw.posts } });
  for (const r of dDesign.loads)
    for (const it of r.items) {
      const e = p.elements.find((x) => x.id === it.memberId);
      if (e?.kind === 'wall' && !e.bearing && !e.foundation && !it.view)
        errors.push({ elementId: e.id, kind: 'non-bearing', message: `${r.label} lands on ${e.label}, which is non-bearing. Mark it bearing or move the load.` });
    }
  if (errors.length) return { ...empty, locked: false, errors: dedupe(errors), warnings };

  const run = (d: Distribution, mode: 'design' | 'equilibrium') => runTrack(p, g, order, seedItems(p, d, wallSW), mode);
  const des = run(dDesign, 'design');
  const eq = run(dEq, 'equilibrium');
  for (const l of [...des.lost]) warnings.push(l);

  // ---------- Equilibrium (Test N) ----------
  const applied: Record<Pattern, number> = { D: 0, L: 0, S: 0 };
  for (const r of dEq.loads) if (!r.blocked) applied[r.pattern] += r.applied.F;
  for (const it of wallSW) applied.D += itemForce(it);
  const reactions: Record<Pattern, number> = { D: 0, L: 0, S: 0 };
  for (const items of eq.footings.values()) for (const it of items) reactions[it.pattern] += itemForce(it);
  const error = { D: 0, L: 0, S: 0 } as Record<Pattern, number>;
  let ok = true;
  for (const k of ['D', 'L', 'S'] as Pattern[]) {
    error[k] = Math.abs(applied[k] - reactions[k]) / Math.max(Math.abs(applied[k]), 1e-9);
    if (Math.abs(applied[k]) < 1e-9 && Math.abs(reactions[k]) < 1e-9) error[k] = 0;
    if (error[k] > 1e-4) ok = false;
  }
  if (!ok) warnings.push(`Equilibrium check failed (Test N): applied D/L/S ${fmt3(applied)} kN, foundation ${fmt3(reactions)} kN. Do not use these results.`);

  // ---------- Member checks (design track) ----------
  const members: MemberAnalysis[] = [];
  const settings = (() => {
    const d = projectDefaults();
    return { cantileverDeflectionMultiplier: d.cantileverDeflectionMultiplier, defaultBearingLength: d.defaultBearingLength, maxSpans: d.maxSpans, postKe: d.postKe };
  })();
  const openItems: string[] = [...PERMANENT_OPEN_ITEMS];
  for (const id of order) {
    const r = g.rests.get(id)!;
    const el = r.el;
    const items = des.inbox.get(id) ?? [];
    const m: MemberAnalysis = { id, label: el.label, kind: el.kind, status: 'not-checked', ratio: null, pass: null, governing: '', plate: [], bearing: r.beamSups?.map((s) => s.bearing) ?? [], checks: [], items, warnings: [], assumed: [], unverified: [] };
    members.push(m);
    if (el.kind === 'wall') {
      m.governing = 'Stud walls are not checked yet. Loads pass straight down.';
      const pts = items.filter((it) => it.shape === 'point' && !it.chain.some((h) => isOwnHeader(p, h.id, el.id)));
      const xs = [...new Set(pts.map((it) => Math.round(it.x)))].sort((a, b) => a - b);
      // Name where each point load comes from: the last beam or post it passed through, and the wall above if any.
      const origin = (it: PathItem) => {
        const hops = it.chain.slice(1);
        const k = [...hops].reverse().find((h) => { const e = p.elements.find((x) => x.id === h.id); return e?.kind === 'beam' || e?.kind === 'post'; });
        const last = hops[hops.length - 1];
        if (!k) return last?.label ?? it.chain[0]!.label;
        return last && last.id !== k.id ? `${k.label} via ${last.label}` : k.label;
      };
      for (const x of xs) openItems.push(`Stud pack / post in wall required at x = ${fmtM(x)} along ${el.label} (point load from ${[...new Set(pts.filter((it) => Math.round(it.x) === x).map(origin))].join(', ')}).`);
      continue;
    }
    if (el.kind === 'post') {
      const D = items.filter((i) => i.pattern === 'D').reduce((a, i) => a + itemForce(i), 0);
      const L = items.filter((i) => i.pattern === 'L' && !i.uplift).reduce((a, i) => a + itemForce(i), 0);
      const S = items.filter((i) => i.pattern === 'S' && !i.uplift && !i.noIs).reduce((a, i) => a + itemForce(i), 0);
      const S9 = items.filter((i) => i.pattern === 'S' && !i.uplift && i.noIs).reduce((a, i) => a + itemForce(i), 0);
      const geo = postGeometry(p, el, t);
      try {
        const res = checkPost({ section: el.section, height: geo.length / 1000, Ke: settings.postKe, loads: { D, L, S, S9 }, includeSelfWeight: false, wetOrExterior: false }, cv);
        m.post = res;
        m.status = 'checked';
        m.ratio = res.governing.ratio;
        m.pass = res.status === 'pass';
        m.unverified = res.unverified;
        m.warnings.push(...res.warnings);
        m.checks = res.cases.map((c) => ({ id: `post-${c.combination.name}`, label: `Compression, ${c.combination.name}`, ratio: c.ratio, status: c.ratio <= 1 + 1e-9 ? 'pass' : 'fail', combination: c.combination.name, reverse: false }));
        m.governing = `Compression governs at ${res.governing.ratio.toFixed(3)} under ${res.governing.combination.name} (${res.governing.resistance.governing.axis} axis).`;
      } catch (e) {
        m.status = 'blocked';
        m.message = (e as Error).message;
      }
      continue;
    }
    // Beam
    const bm = el as Beam;
    if (!items.length) {
      m.governing = 'No load reaches this member.';
      continue;
    }
    const caseA = items.filter((i) => i.pattern === 'D' || !i.uplift);
    const caseB = items.filter((i) => i.pattern === 'D' || i.uplift);
    const input = (its: PathItem[]) => {
      const mod = beamModel(bm, r.beamSups!, its);
      return {
      length: mod.length,
      supports: mod.supports.map((s, j) => ({ ...s, id: r.beamSups![j]!.bearing.label })),
      section: { ...bm.section },
      compressionEdgeBraced: bm.compressionEdgeBraced ?? true,
      wetOrExterior: false,
      includeSelfWeight: false,
      loads: mod.loads,
      settings: { cantileverDeflectionMultiplier: settings.cantileverDeflectionMultiplier, defaultBearingLength: settings.defaultBearingLength, maxSpans: settings.maxSpans },
      };
    };
    try {
      const A = runMember(input(caseA), cv);
      const B = caseB.length > caseA.filter((i) => i.pattern === 'D').length && caseB.some((i) => i.pattern !== 'D') ? runMember(input(caseB), cv) : null;
      m.beam = A;
      if (B) m.beamReverse = B;
      m.status = 'checked';
      const list = (res: MemberResult, reverse: boolean) =>
        [res.checks.bending, res.checks.shear, ...res.checks.bearing, ...res.checks.deflectionLiveSnow, ...res.checks.deflectionTotal].map((c: CheckResult) => ({ id: c.id, label: c.label, ratio: c.ratio, status: c.status, combination: c.governing?.combination ?? '', reverse }));
      const la = list(A, false);
      const lb = B ? list(B, true) : [];
      m.checks = la.map((c) => {
        const o = lb.find((x) => x.id === c.id);
        return o && (o.ratio ?? -1) > (c.ratio ?? -1) ? o : c;
      });
      m.unverified = [...new Set([...A.unverified, ...(B?.unverified ?? [])])];
      m.warnings.push(...A.warnings, ...(B?.warnings ?? []).map((w) => `Reverse loading (live and snow uplift items): ${w}`));
      m.assumed.push(...A.assumed);
      if (bm.compressionEdgeBraced === undefined) m.assumed.push(`${bm.label}: compression edge assumed braced (KL = 1.0) by the framing it carries.`);
      // Wall-side bearing on the top plate.
      r.beamSups!.forEach((s) => {
        const w = p.elements.find((e) => e.id === s.targetId);
        if (!w || w.kind !== 'wall') return;
        const bc = A.checks.bearing.find((c) => c.id === `bearing-${s.bearing.label}`);
        m.plate.push(plateBearing(cv, bm, w, s, bc, t));
      });
      for (const pl of m.plate) m.checks.push({ id: `plate-${pl.supportId}`, label: `Plate bearing on ${pl.supportId}`, ratio: pl.ratio, status: pl.status, combination: '', reverse: false });
      const rated = m.checks.filter((c) => c.ratio !== null && c.status !== 'refused' && c.status !== 'not-applicable' && c.status !== 'blocked');
      const top = rated.reduce<(typeof rated)[number] | null>((a, c) => (!a || c.ratio! > a.ratio! ? c : a), null);
      m.ratio = top?.ratio ?? null;
      m.pass = m.checks.every((c) => c.status !== 'fail') && !m.checks.some((c) => c.status === 'refused');
      m.governing = top ? `${top.label} governs at ${top.ratio!.toFixed(3)}${top.combination ? ` under ${top.combination}` : ''}${top.reverse ? ' (reverse loading from uplift)' : ''}.` : 'No rated check.';
      if (m.checks.some((c) => c.status === 'refused')) m.governing += ' Bending refused: compression edge not braced.';
      if (m.plate.some((x) => x.status === 'blocked')) m.governing += ' Plate bearing blocked: plate species blank.';
    } catch (e) {
      m.status = 'blocked';
      m.message = e instanceof MemberInputError ? e.message : (e as Error).message;
      m.governing = `Blocked: ${m.message}`;
    }
  }

  // ---------- Anchorage at every connection (design track) ----------
  const IsU = cv.IsULS.value;
  const combos = cv.combinations.value;
  const connections: Connection[] = [];
  for (const c of des.connections.values()) {
    const terms: AnchorTerm[] = c.items.map((it) => ({ pattern: it.pattern, value: itemForce(it), noIs: it.noIs, label: it.chain.map((h) => h.label).join(' → ') }));
    const res = anchorage(terms, combos, IsU);
    if (!res) continue;
    connections.push({ fromId: c.fromId, toId: c.toId, label: c.label, x: c.x, result: res, causes: c.items.filter((it) => itemForce(it) < 0).map((it) => ({ value: itemForce(it), pattern: it.pattern, chain: [...it.chain.map((h) => h.label), labelOf(c.toId)].join(' → ') })) });
  }
  // Joists to the first member (surface → member): uplift items from the distribution.
  const bySurf = new Map<string, PathItem[]>();
  for (const r of dDesign.loads)
    for (const it of r.items) {
      if (it.view || !it.surfaceId) continue;
      const k = `${it.surfaceId}|${it.memberId}`;
      if (!bySurf.has(k)) bySurf.set(k, []);
      bySurf.get(k)!.push(fromDist(it, shortSource(p, it.loadId, it.loadLabel)));
    }
  for (const [k, its] of bySurf) {
    if (!its.some((i) => itemForce(i) < 0)) continue;
    const [sid, mid] = k.split('|') as [string, string];
    const res = anchorage(its.map((it) => ({ pattern: it.pattern, value: itemForce(it), noIs: it.noIs, label: it.chain[0]!.label })), combos, IsU);
    if (res) connections.push({ fromId: sid, toId: mid, label: `${labelOf(sid)} joists–${labelOf(mid)}`, x: null, result: res, causes: its.filter((it) => itemForce(it) < 0).map((it) => ({ value: itemForce(it), pattern: it.pattern, chain: `${it.chain[0]!.label} → ${labelOf(mid)}` })) });
  }
  for (const c of connections)
    if (c.result?.uplift) openItems.push(`Anchorage required at ${c.label}: net ${(-c.result.net).toFixed(3)} kN uplift under ${c.result.combination}.${c.fromId.startsWith('surface') || p.elements.find((e) => e.id === c.fromId)?.kind === 'surface' ? ' (Joists: checked in M5.)' : ''}`);

  // ---------- Footings ----------
  const footings: FootingResult[] = g.footings.map((f) => {
    const di = des.footings.get(f.id) ?? [];
    const ei = eq.footings.get(f.id) ?? [];
    const sum = (its: PathItem[], pat: Pattern, up?: boolean) => its.filter((i) => i.pattern === pat && (up === undefined || (itemForce(i) < 0) === up)).reduce((a, i) => a + itemForce(i), 0);
    const under = p.elements.find((e) => e.id === f.underId);
    return {
      footing: f,
      design: { D: sum(di, 'D'), L: sum(di, 'L', false), S: sum(di, 'S', false), Dup: sum(di, 'D', true), Lup: sum(di, 'L', true), Sup: sum(di, 'S', true) },
      allLoaded: { D: sum(ei, 'D'), L: sum(ei, 'L'), S: sum(ei, 'S') },
      items: di,
      length: under?.kind === 'wall' ? len(under) : null,
    };
  });

  // ---------- Paths for the 3D highlight ----------
  const pathByLoad: Record<string, Set<string>> = {};
  const pathByMember: Record<string, Set<string>> = {};
  const record = (it: PathItem, endId: string) => {
    const ids = [...it.chain.map((h) => h.id), endId];
    (pathByLoad[it.sourceId] ??= new Set()).add(endId);
    for (const h of it.chain) pathByLoad[it.sourceId]!.add(h.id);
    ids.forEach((id, i) => {
      if (!p.elements.some((e) => e.id === id) && !ftId(id)) return;
      const s = (pathByMember[id] ??= new Set());
      for (const j of ids.slice(i)) s.add(j);
    });
  };
  for (const [fid, its] of des.footings) for (const it of its) record(it, fid);
  for (const [mid, its] of des.inbox) for (const it of its) record(it, mid);

  // ---------- Open items ----------
  for (const s of p.elements) {
    if (s.kind === 'surface' && s.role === 'roof' && (s.pitch ?? 0) > 0) openItems.push(`Thrust not checked on ${s.label}.`);
  }
  openItems.push(...driftItems(p));
  for (const m of members) for (const a of m.assumed) openItems.push(a);
  for (const r of dDesign.loads) if (r.blocked) openItems.push(`Load blocked: ${r.label}: ${r.blocked}`);

  return {
    locked: false,
    errors: [],
    warnings: [...new Set(warnings)],
    openItems: [...new Set(openItems)],
    members,
    footings,
    connections,
    equilibrium: { applied, reactions, error, ok },
    pathByLoad: Object.fromEntries(Object.entries(pathByLoad).map(([k, v]) => [k, [...v]])),
    pathByMember: Object.fromEntries(Object.entries(pathByMember).map(([k, v]) => [k, [...v]])),
    sources: des.sources,
    order,
  };
}

const fmt3 = (r: Record<Pattern, number>) => `${r.D.toFixed(3)} / ${r.L.toFixed(3)} / ${r.S.toFixed(3)}`;

function dedupe(errs: AnalysisError[]): AnalysisError[] {
  const seen = new Set<string>();
  return errs.filter((e) => (seen.has(e.message) ? false : (seen.add(e.message), true)));
}

function isOwnHeader(p: Project, id: string, wallId: string): boolean {
  const h = p.elements.find((e) => e.id === id);
  if (!h || h.kind !== 'beam' || !h.openingId) return false;
  const o = p.elements.find((e) => e.id === h.openingId);
  return o?.kind === 'opening' && o.wallId === wallId;
}

function plateBearing(cv: CodeValues, bm: Beam, w: Wall, s: BeamSup, bc: CheckResult | undefined, t: SectionTable): PlateBearing {
  const base = { supportId: s.bearing.label, wallId: w.id };
  const sp = w.plateSpecies ?? null;
  if (!sp) return { ...base, status: 'blocked', ratio: null, Qf: null, Qr: null, formula: '', message: `Plate species of ${w.label} is blank. Enter it on the wall to run the plate bearing check.`, unverified: [] };
  const str = cv.strengths.value[sp];
  if (!str) return { ...base, status: 'blocked', ratio: null, Qf: null, Qr: null, formula: '', message: `Unknown plate species "${sp}".`, unverified: [] };
  if (!bc || bc.status === 'not-applicable' || !bc.demand || !bc.kd) return { ...base, status: 'blocked', ratio: null, Qf: null, Qr: null, formula: '', message: 'No downward reaction at this support.', unverified: [] };
  const KD = bc.kd.KD;
  const KS = cv.KS.value.fcp;
  const KT = cv.KT.value;
  const b = widthOf(bm.section, t);
  const lb = s.bearing.length;
  const Fcp = str.fcp * KD * KS * KT;
  const Qr = (cv.phiBearing.value * Fcp * b * lb * cv.KB.value * cv.KZcp.value) / 1000;
  const Qf = bc.demand.value;
  const ratio = Qf / Qr;
  const unverified = [cv.strengths, cv.phiBearing, cv.KB, cv.KZcp, cv.KS, cv.KT].filter((c) => !c.verified).map((c) => c.key);
  return {
    ...base,
    status: ratio <= 1 + 1e-9 ? 'pass' : 'fail',
    ratio,
    Qf,
    Qr,
    formula: `Qr = φ·fcp·KD·KScp·KT·(b·lb)·KB·KZcp = ${cv.phiBearing.value}·${str.fcp}·${KD.toFixed(3)}·${KS}·${KT}·(${b}·${lb.toFixed(0)})·${cv.KB.value}·${cv.KZcp.value} / 1000 = ${Qr.toFixed(2)} kN (${sp} plate, ${bc.governing?.combination ?? ''})`,
    unverified,
  };
}

/** Roofs and decks below or next to a higher roof: drift and sliding snow are not checked (Baher, 2026-11-29). */
function driftItems(p: Project): string[] {
  const height = (s: Surface) => {
    const l = levelOf(p, s.levelId);
    return s.role === 'roof' ? l.elevation + l.wallHeight : l.elevation;
  };
  const surfs = p.elements.filter((e): e is Surface => e.kind === 'surface');
  const roofs = surfs.filter((s) => s.role === 'roof');
  const out: string[] = [];
  for (const s of surfs) {
    const isDeck = s.role === 'floor' && (s.occupancy === 'deckPart9' || s.occupancy === 'deckPart4');
    if (s.role !== 'roof' && !isDeck) continue;
    if (roofs.some((r) => r.id !== s.id && height(r) > height(s) + 1)) out.push(`Drift and sliding snow not checked on ${s.label} (below or next to a higher roof).`);
  }
  return out;
}

