// Milestone 4: load transfer between members, and the anchorage (uplift) check.
// Pure: no model, no geometry. Units: m, kN, kN/m.
import type { Combination, MemberLoad, Pattern, Support } from './types';
import { clipLoad, discontinuities } from './loads';
import { buildMesh, solveLoadSet } from './solver/beam';
import { round } from './trace';

/**
 * Reaction at every support from every load, split by span segment.
 * out[loadIndex][segment][support] = kN, positive = pressing down on the support.
 * The beam is linear, so each load and each segment can be solved alone and the parts add up exactly.
 * EI does not change reactions of a prismatic member, so a unit EI is used.
 */
export function reactionsBySegment(length: number, supports: Support[], loads: MemberLoad[]): { segments: { a: number; b: number }[]; R: number[][][] } {
  const mesh = buildMesh(length, supports, discontinuities(loads), 1, 1);
  const segs = mesh.segments;
  const R = loads.map((l) =>
    segs.map((sg, k) => {
      const part = clipLoad(l, sg.a, sg.b, k === segs.length - 1);
      if (!part) return supports.map(() => 0);
      return solveLoadSet(mesh, [part]).reactions.map((r) => r.V);
    }),
  );
  return { segments: segs.map((s) => ({ a: s.a, b: s.b })), R };
}

/** One force crossing a connection, by type. value: kN, positive = downward (pressing on the support). */
export interface AnchorTerm {
  pattern: Pattern;
  value: number;
  /** Part 9 snow: no Is. */
  noIs?: boolean;
  label: string;
}

export interface AnchorageResult {
  /** Most negative net factored force over all combinations (kN). Negative = net uplift. */
  net: number;
  combination: string;
  uplift: boolean;
  formula: string;
  /** The factors used: resisting dead, causing dead, live, snow. */
  factors: { resistingD: number; causingD: number; L: number; S: number };
  parts: { resistingD: number; causingD: number; L: number; S: number };
}

/**
 * Anchorage at one connection (Baher's rule, M4, 2026-11-29): in each combination, dead load that resists uplift
 * takes that combination's dead factor (0.9 in the 0.9D cases); dead load that causes uplift takes the larger dead
 * factor of the same case (the combination with the same live and snow factors). Live and snow count only where they
 * cause uplift: their downward parts are patterned off. Factors come from the combinations code value.
 */
export function anchorage(terms: AnchorTerm[], combos: Combination[], IsU: number): AnchorageResult | null {
  const sum = (f: (t: AnchorTerm) => boolean) => terms.filter(f).reduce((s, t) => s + t.value, 0);
  const Dres = sum((t) => t.pattern === 'D' && t.value > 0);
  const Dcau = sum((t) => t.pattern === 'D' && t.value < 0);
  const Lup = sum((t) => t.pattern === 'L' && t.value < 0);
  const Sup4 = sum((t) => t.pattern === 'S' && t.value < 0 && !t.noIs);
  const Sup9 = sum((t) => t.pattern === 'S' && t.value < 0 && !!t.noIs);
  if (Dcau === 0 && Lup === 0 && Sup4 === 0 && Sup9 === 0) return null;
  let best: AnchorageResult | null = null;
  for (const c of combos) {
    const sameCase = combos.filter((o) => o.L === c.L && o.S === c.S);
    const causingD = Math.max(...sameCase.map((o) => o.D));
    const S = IsU * Sup4 + Sup9;
    const net = c.D * Dres + causingD * Dcau + c.L * Lup + c.S * S;
    if (!best || net < best.net) {
      best = {
        net,
        combination: c.name,
        uplift: net < -1e-6,
        formula: `${c.D}·${round(Dres)} + ${causingD}·(${round(Dcau)}) + ${c.L}·(${round(Lup)}) + ${c.S}·(${round(S)}) = ${round(net)} kN`,
        factors: { resistingD: c.D, causingD, L: c.L, S: c.S },
        parts: { resistingD: Dres, causingD: Dcau, L: Lup, S },
      };
    }
  }
  return best;
}
