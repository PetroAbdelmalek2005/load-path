// Loads generated from code values and project settings: floor dead and live, roof dead and snow.
// A blank input blocks the load; the reason is reported and nothing is guessed.
import type { AreaLoad, Pattern, Project, Sourced, Surface } from './types';
import { cbInput, csRule, cvInput, deckRule, municipalities, OCCUPANCIES, part9Cb, srCap } from './loadValues';
import { slopeToHorizontal, snowFromFactors, snowPart9, type BlockedOr, type InputValue } from '../engine/snow';
import type { Traced } from '../engine/trace';

export interface GeneratedLoad {
  load: AreaLoad;
  /** Deck live load from snow: SLS value / ULS value (Is(SLS)/Is(ULS) on a Part 4 deck where snow governs). Default 1. */
  slsScale?: number;
  /** Plain-language notes to show with the load, e.g. "Cb 0.45 used: confirm roof width". */
  notes?: string[];
  /** Null when the load could be generated. */
  blocked: string | null;
  trace: Traced[];
  unverified: string[];
}

const sourcedInput = (s: Sourced, label: string): InputValue => ({ value: s.value, units: 'kPa', source: s.source ? `${label}: ${s.source}` : label, verified: s.verified });

function gen(surface: Surface, pattern: Pattern, label: string, q: number | null, ref: string): AreaLoad {
  return {
    id: `gen:${surface.id}:${pattern}`,
    levelId: surface.levelId,
    pattern,
    label,
    status: 'assumed',
    notes: '',
    source: { kind: 'code', ref },
    reviewedBasis: null,
    shape: 'area',
    surfaceId: surface.id,
    polygon: null,
    q1: q,
    q2: null,
    varyDirection: null,
  };
}

/** Climate values for the project: the project override if set, else the municipality table. */
export function climate(p: Project): { Ss: InputValue; Sr: InputValue } {
  const o = p.loadSettings.climateOverride;
  if (o) return { Ss: sourcedInput(o.Ss, 'project Ss'), Sr: sourcedInput(o.Sr, 'project Sr') };
  const m = p.loadSettings.municipality;
  const row = m ? municipalities()[m] : undefined;
  const src = m ? `snow.climateByMunicipality.${m}` : 'municipality not chosen';
  return {
    Ss: { value: row?.Ss ?? null, units: 'kPa', source: src, verified: !!row?.verified },
    Sr: { value: row?.Sr ?? null, units: 'kPa', source: src, verified: !!row?.verified },
  };
}

/** Roof surfaces on the same level that touch s (within 10 mm), s included, found transitively: the "whole connected roof". */
export function connectedRoof(p: Project | null, s: Surface): Surface[] {
  if (!p || s.role !== 'roof') return [s];
  const roofs = p.elements.filter((e): e is Surface => e.kind === 'surface' && e.role === 'roof' && e.levelId === s.levelId);
  const box = (r: Surface) => ({ x0: Math.min(...r.polygon.map((q) => q.x)), x1: Math.max(...r.polygon.map((q) => q.x)), y0: Math.min(...r.polygon.map((q) => q.y)), y1: Math.max(...r.polygon.map((q) => q.y)) });
  const touch = (a: Surface, b: Surface) => {
    const A = box(a);
    const B = box(b);
    return A.x0 <= B.x1 + 10 && B.x0 <= A.x1 + 10 && A.y0 <= B.y1 + 10 && B.y0 <= A.y1 + 10;
  };
  const out = [s];
  for (let i = 0; i < out.length; i++) for (const r of roofs) if (!out.includes(r) && touch(out[i]!, r)) out.push(r);
  return out;
}

/**
 * Entire roof width (m) for the Part 9 Cb rule. Roofs: the plan extent across the ridge of the whole connected roof
 * (Baher, 2026-11-29: 0.45 only when the whole connected roof is no wider than 4.3 m). Decks: the smaller plan dimension.
 */
export function roofWidth(s: Surface, p: Project | null = null): number {
  if (s.role === 'roof') {
    const pts = connectedRoof(p, s).flatMap((r) => r.polygon);
    const r = (((s.ridgeDirection ?? 0) + 90) * Math.PI) / 180;
    const c = pts.map((q) => q.x * Math.cos(r) + q.y * Math.sin(r));
    return (Math.max(...c) - Math.min(...c)) / 1000;
  }
  const xs = s.polygon.map((q) => q.x);
  const ys = s.polygon.map((q) => q.y);
  return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 1000;
}

/** Snow on a surface by its rule set (S before Is). Part 4: 4.1.6.2 with the Sr cap. Part 9: 9.4.2.2. */
export function surfaceSnow(p: Project, s: Surface, rule: 'part4' | 'part9' | null, pitch: number): BlockedOr<Traced> {
  const cl = climate(p);
  if (rule === 'part9') return snowPart9({ Ss: cl.Ss, Sr: cl.Sr, cb: part9Cb(), width: roofWidth(s, p), minimum: cvInput('snow.part9Minimum') });
  const cb = cbInput(rule);
  if (!cb) return { ok: false, blocked: `Choose the Cb rule set for ${s.label} (Part 4 basic or Part 9).` };
  return snowFromFactors({ Ss: cl.Ss, Sr: cl.Sr, Cb: cb, Cw: cvInput('snow.Cw_default'), Ca: cvInput('snow.Ca_default'), csRule: csRule(s.slippery), slopeDeg: pitch, srCap: srCap() });
}

export function generatedLoads(p: Project): GeneratedLoad[] {
  const out: GeneratedLoad[] = [];
  for (const s of p.elements) {
    if (s.kind !== 'surface') continue;
    if (s.role === 'floor') {
      const d = s.deadOverride ?? p.loadSettings.deadFloor;
      const dIn = sourcedInput(d, s.deadOverride ? `${s.label} dead override` : 'project floor dead load');
      out.push({
        load: gen(s, 'D', `${s.label} floor dead (includes framing)`, d.value, dIn.source),
        blocked: d.value === null ? `Floor dead load for ${s.label} is blank. Enter it in Loads → Project loads${s.deadOverride ? ' or on the surface' : ''}.` : null,
        trace: d.value === null ? [] : [{ label: 'Floor dead load', formula: 'entered by the engineer (includes joists, subfloor and finishes)', inputs: [], value: d.value, units: 'kPa', clause: dIn.source, unverified: d.verified ? [] : [dIn.source] }],
        unverified: d.verified ? [] : [dIn.source],
      });
      const occ = OCCUPANCIES.find((o) => o.key === s.occupancy);
      if (occ && (occ.key === 'deckPart9' || occ.key === 'deckPart4')) {
        // Deck: the greater of the minimum and the snow load on the deck (treated as a flat roof under its rule set).
        const rule = deckRule(occ.codeKey);
        const snow = surfaceSnow(p, s, occ.key === 'deckPart9' ? 'part9' : 'part4', 0);
        const IsU = cvInput('snow.Is_ULS_normal');
        const blocked = !rule ? `Deck rule ${occ.codeKey} is blank.` : !snow.ok ? `${s.label} deck live load needs the snow load: ${snow.blocked}` : IsU.value === null ? 'Is (ULS) is blank.' : null;
        let q: number | null = null;
        const trace: Traced[] = [];
        if (!blocked) {
          const Sload = snow.ok ? snow.value.value * IsU.value! : 0;
          q = Math.max(rule!.min, Sload);
          if (snow.ok) trace.push(snow.value);
          trace.push({ label: `Deck live load, ${occ.label}`, formula: `q = max(${rule!.min}, S·Is) = max(${rule!.min}, ${Sload.toFixed(3)})`, inputs: [], value: q, units: 'kPa', clause: occ.codeKey, unverified: rule!.verified ? [] : [occ.codeKey] });
        }
        const unv = [...(rule && !rule.verified ? [occ.codeKey] : []), ...(snow.ok ? snow.value.unverified : [])];
        // SLS: a Part 4 deck where snow governs uses S·Is(SLS) for deflection; a Part 9 deck has no Is (Baher, 2026-11-29).
        let slsScale = 1;
        if (!blocked && occ.key === 'deckPart4' && snow.ok) {
          const IsS = cvInput('snow.Is_SLS_normal').value;
          const Sls = IsS === null ? null : snow.value.value * IsS;
          if (Sls !== null && q !== null && q > 0) slsScale = Math.max(rule!.min, Sls) / q;
          if (slsScale !== 1) trace.push({ label: 'Deck live load, SLS', formula: `q(SLS) = max(${rule!.min}, S·Is(SLS)) = ${(q! * slsScale).toFixed(3)} kPa`, inputs: [], value: q! * slsScale, units: 'kPa', clause: occ.codeKey, unverified: [] });
        }
        out.push({ load: gen(s, 'L', `${s.label} live (${occ.label})`, q, occ.codeKey), blocked, trace, unverified: unv, slsScale });
        continue;
      }
      const lv = occ ? cvInput(occ.codeKey) : null;
      out.push({
        load: gen(s, 'L', `${s.label} live (${occ?.label ?? 'no occupancy'})`, lv?.value ?? null, occ?.codeKey ?? ''),
        blocked: !occ ? `${s.label} has no occupancy. Choose one on the surface.` : lv!.value === null ? `Live load for "${occ.label}" is blank in code-values.json (${occ.codeKey}).` : null,
        trace: lv && lv.value !== null ? [{ label: `Live load, ${occ!.label}`, formula: 'from code-values.json', inputs: [], value: lv.value, units: 'kPa', clause: occ!.codeKey, unverified: lv.verified ? [] : [occ!.codeKey] }] : [],
        unverified: lv && !lv.verified ? [occ!.codeKey] : [],
      });
    } else {
      const pitch = s.pitch ?? 0;
      const d = s.deadOverride ?? p.loadSettings.deadRoof;
      const dIn = sourcedInput(d, s.deadOverride ? `${s.label} dead override` : 'project roof dead load');
      const tr = d.value !== null ? slopeToHorizontal(d.value, pitch) : null;
      out.push({
        load: gen(s, 'D', `${s.label} roof dead (on horizontal projection)`, tr?.value ?? null, dIn.source),
        blocked: d.value === null ? `Roof dead load for ${s.label} is blank. Enter it in Loads → Project loads.` : null,
        trace: tr ? [tr] : [],
        unverified: d.verified ? [] : [dIn.source],
      });
      const res = surfaceSnow(p, s, s.snowCbRule, pitch);
      const cb9 = part9Cb().value;
      const notes = s.snowCbRule === 'part9' && res.ok && cb9 && roofWidth(s, p) <= cb9.widthLimit + 1e-9 ? [`${s.label}: Cb ${cb9.narrow} used: confirm roof width (the whole connected roof is ${roofWidth(s, p).toFixed(3)} m across the ridge, limit ${cb9.widthLimit} m).`] : [];
      out.push({
        notes,
        load: gen(s, 'S', `${s.label} snow before Is (horizontal projection)`, res.ok ? res.value.value : null, 'OBC Div. B 4.1.6.2'),
        blocked: res.ok ? null : `${s.label}: ${res.blocked}`,
        trace: res.ok ? [res.value] : [],
        unverified: res.ok ? res.value.unverified : [],
      });
    }
  }
  return out;
}
