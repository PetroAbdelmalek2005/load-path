// Loads generated from code values and project settings: floor dead and live, roof dead and snow.
// A blank input blocks the load; the reason is reported and nothing is guessed.
import type { AreaLoad, Pattern, Project, Sourced, Surface } from './types';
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

/** Entire roof width (m) for the Part 9 Cb rule: plan extent across the ridge for roofs; the smaller plan dimension for decks. */
export function roofWidth(s: Surface): number {
  if (s.role === 'roof') {
    const r = (((s.ridgeDirection ?? 0) + 90) * Math.PI) / 180;
    const c = s.polygon.map((q) => q.x * Math.cos(r) + q.y * Math.sin(r));
    return (Math.max(...c) - Math.min(...c)) / 1000;
  }
  const xs = s.polygon.map((q) => q.x);
  const ys = s.polygon.map((q) => q.y);
  return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 1000;
}

/** Snow on a surface by its rule set (S before Is). Part 4: 4.1.6.2 with the Sr cap. Part 9: 9.4.2.2. */
export function surfaceSnow(p: Project, s: Surface, rule: 'part4' | 'part9' | null, pitch: number): BlockedOr<Traced> {
  const cl = climate(p);
  if (rule === 'part9') return snowPart9({ Ss: cl.Ss, Sr: cl.Sr, cb: part9Cb(), width: roofWidth(s), minimum: cvInput('snow.part9Minimum') });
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
        out.push({ load: gen(s, 'L', `${s.label} live (${occ.label})`, q, occ.codeKey), blocked, trace, unverified: unv });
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
      out.push({
        load: gen(s, 'S', `${s.label} snow before Is (horizontal projection)`, res.ok ? res.value.value : null, 'OBC Div. B 4.1.6.2'),
        blocked: res.ok ? null : `${s.label}: ${res.blocked}`,
        trace: res.ok ? [res.value] : [],
        unverified: res.ok ? res.value.unverified : [],
      });
    }
  }
  return out;
}
