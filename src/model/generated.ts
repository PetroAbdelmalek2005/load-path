// Loads generated from code values and project settings: floor dead and live, roof dead and snow.
// A blank input blocks the load; the reason is reported and nothing is guessed.
import type { AreaLoad, Pattern, Project, Sourced, Surface } from './types';
import { cbInput, csRule, cvInput, municipalities, OCCUPANCIES } from './loadValues';
import { slopeToHorizontal, snowFromFactors, type InputValue } from '../engine/snow';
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
      const cl = climate(p);
      const cb = cbInput(s.snowCbRule);
      const res = cb
        ? snowFromFactors({ Ss: cl.Ss, Sr: cl.Sr, Cb: cb, Cw: cvInput('snow.Cw_default'), Ca: cvInput('snow.Ca_default'), csRule: csRule(s.slippery), slopeDeg: pitch })
        : ({ ok: false, blocked: `Choose the Cb rule set for ${s.label} (Part 4 basic or Part 9).` } as const);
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
