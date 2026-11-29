// Loads generated from code values and project settings: floor dead and live, roof dead and snow.
// A blank input blocks the load; the reason is reported and nothing is guessed.
import type { AreaLoad, Pattern, Project, Pt, Sourced, Surface } from './types';
import { pointInPolygon } from './geometry';
import { cbInput, csRule, cvInput, deckRule, municipalities, OCCUPANCIES, part9Cb, srCap } from './loadValues';
import { slopeToHorizontal, snowFromFactors, snowPart9, type BlockedOr, type InputValue } from '../engine/snow';
import type { Traced } from '../engine/trace';

export interface GeneratedLoad {
  load: AreaLoad;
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

/** Roof surfaces on the same level that touch or overlap this one, directly or through others (the connected roof). */
export function connectedRoof(p: Project, s: Surface): Surface[] {
  const roofs = p.elements.filter((e): e is Surface => e.kind === 'surface' && e.role === 'roof' && e.levelId === s.levelId);
  const group = new Set<string>([s.id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of roofs) {
      if (group.has(r.id)) continue;
      if (roofs.some((g) => group.has(g.id) && polygonsTouch(g.polygon, r.polygon))) {
        group.add(r.id);
        grew = true;
      }
    }
  }
  return roofs.filter((r) => group.has(r.id));
}

/** True when two polygons overlap or touch (within 1 mm). */
export function polygonsTouch(a: Pt[], b: Pt[]): boolean {
  if (a.some((q) => pointInPolygon(q, b)) || b.some((q) => pointInPolygon(q, a))) return true;
  const segD = (p: Pt, s0: Pt, s1: Pt) => {
    const L2 = (s1.x - s0.x) ** 2 + (s1.y - s0.y) ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((p.x - s0.x) * (s1.x - s0.x) + (p.y - s0.y) * (s1.y - s0.y)) / L2));
    return Math.hypot(p.x - (s0.x + t * (s1.x - s0.x)), p.y - (s0.y + t * (s1.y - s0.y)));
  };
  for (const q of a) for (let i = 0; i < b.length; i++) if (segD(q, b[i]!, b[(i + 1) % b.length]!) <= 1) return true;
  for (const q of b) for (let i = 0; i < a.length; i++) if (segD(q, a[i]!, a[(i + 1) % a.length]!) <= 1) return true;
  return false;
}

/**
 * Entire roof width (m) for the Part 9 Cb rule (Baher, 2026-11-29): plan extent across the ridge of the whole
 * connected roof. For a deck: the smaller plan dimension.
 */
export function roofWidth(p: Project, s: Surface): number {
  if (s.role === 'roof') {
    const r = (((s.ridgeDirection ?? 0) + 90) * Math.PI) / 180;
    const c = connectedRoof(p, s).flatMap((x) => x.polygon).map((q) => q.x * Math.cos(r) + q.y * Math.sin(r));
    return (Math.max(...c) - Math.min(...c)) / 1000;
  }
  const xs = s.polygon.map((q) => q.x);
  const ys = s.polygon.map((q) => q.y);
  return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 1000;
}

/** Snow on a surface by its rule set (S before Is). Part 4: 4.1.6.2 with the Sr cap. Part 9: 9.4.2.2. */
export function surfaceSnow(p: Project, s: Surface, rule: 'part4' | 'part9' | null, pitch: number): BlockedOr<Traced> {
  const cl = climate(p);
  if (rule === 'part9') return snowPart9({ Ss: cl.Ss, Sr: cl.Sr, cb: part9Cb(), width: roofWidth(p, s), minimum: cvInput('snow.part9Minimum') });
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
        let qSLS: number | null = null;
        const trace: Traced[] = [];
        const part9 = occ.key === 'deckPart9';
        const IsS = cvInput('snow.Is_SLS_normal');
        if (!blocked) {
          // Part 9 snow has no Is (9.4.2.2). Part 4: Is (ULS) for strength, Is (SLS) for deflection.
          const S = snow.ok ? snow.value.value : 0;
          const Suls = part9 ? S : S * IsU.value!;
          const Ssls = part9 ? S : S * (IsS.value ?? 1);
          q = Math.max(rule!.min, Suls);
          qSLS = Math.max(rule!.min, Ssls);
          if (snow.ok) trace.push(snow.value);
          trace.push({ label: `Deck live load, ${occ.label}`, formula: part9 ? `q = max(${rule!.min}, Part 9 S) = max(${rule!.min}, ${S.toFixed(3)}); same for deflection (no Is)` : `q = max(${rule!.min}, S·Is_ULS) = max(${rule!.min}, ${Suls.toFixed(3)}); deflection uses max(${rule!.min}, S·Is_SLS) = ${qSLS.toFixed(3)}`, inputs: [], value: q, units: 'kPa', clause: occ.codeKey, unverified: rule!.verified ? [] : [occ.codeKey] });
        }
        const unv = [...(rule && !rule.verified ? [occ.codeKey] : []), ...(snow.ok ? snow.value.unverified : [])];
        const load = gen(s, 'L', `${s.label} live (${occ.label})`, q, occ.codeKey);
        if (q !== null && qSLS !== null && q > 0) load.slsScale = qSLS / q;
        out.push({ load, blocked, trace, unverified: unv });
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
      const snowPart9Used = s.snowCbRule === 'part9';
      const snowLoad = snowPart9Used
        ? gen(s, 'S', `${s.label} snow, Part 9 (no Is, horizontal projection)`, res.ok ? res.value.value : null, 'OBC Div. B 9.4.2.2')
        : gen(s, 'S', `${s.label} snow, Part 4, before Is (horizontal projection)`, res.ok ? res.value.value : null, 'OBC Div. B 4.1.6.2');
      if (snowPart9Used) snowLoad.noImportance = true;
      out.push({
        load: snowLoad,
        blocked: res.ok ? null : `${s.label}: ${res.blocked}`,
        trace: res.ok ? [res.value] : [],
        unverified: res.ok ? res.value.unverified : [],
      });
    }
  }
  return out;
}
