// Roof snow load S = Is[Ss(Cb·Cw·Cs·Ca) + Sr] (OBC Div. B 4.1.6.2, unverified).
import type { CodeValues } from './types';
import { Uses, round, type Traced } from './trace';

/** Slope factor Cs for non-slippery roofs, from the code-value rule. */
export function slopeFactor(slopeDeg: number, cv: CodeValues, uses: Uses): number {
  const r = uses.cv(cv.snowCsRule);
  if (slopeDeg <= r.flatUpToDeg) return 1.0;
  if (slopeDeg >= r.zeroAtDeg) return 0;
  return (r.zeroAtDeg - slopeDeg) / (r.zeroAtDeg - r.flatUpToDeg);
}

/** Snow before the importance factor, kPa. The engine applies Is (ULS or SLS) per check. */
export function snowBeforeIs(Ss: number, Sr: number, slopeDeg: number, cv: CodeValues): Traced {
  const uses = new Uses();
  const Cb = uses.cv(cv.snowCb);
  const Cw = uses.cv(cv.snowCw);
  const Ca = uses.cv(cv.snowCa);
  const Cs = slopeFactor(slopeDeg, cv, uses);
  const value = Ss * (Cb * Cw * Cs * Ca) + Sr;
  return {
    label: 'Roof snow before importance factor',
    formula: 'S/Is = Ss·(Cb·Cw·Cs·Ca) + Sr',
    inputs: [
      { symbol: 'Ss', value: Ss, units: 'kPa' },
      { symbol: 'Sr', value: Sr, units: 'kPa' },
      { symbol: 'Cb', value: Cb, units: '-', codeKey: cv.snowCb.key, verified: cv.snowCb.verified },
      { symbol: 'Cw', value: Cw, units: '-', codeKey: cv.snowCw.key, verified: cv.snowCw.verified },
      { symbol: 'Cs', value: Cs, units: '-', codeKey: cv.snowCsRule.key, verified: cv.snowCsRule.verified },
      { symbol: 'Ca', value: Ca, units: '-', codeKey: cv.snowCa.key, verified: cv.snowCa.verified },
    ],
    value,
    units: 'kPa',
    clause: cv.snowCb.ref,
    unverified: uses.list(),
  };
}

/** An input value with where it came from. Null value = blank (blocks the result). */
export interface InputValue {
  value: number | null;
  units: string;
  /** Code value key or a description of the source, e.g. "project override: SB-1 2024". */
  source: string;
  verified: boolean;
}

export interface SnowFactors {
  Ss: InputValue;
  Sr: InputValue;
  Cb: InputValue;
  Cw: InputValue;
  Ca: InputValue;
  /** Slope factor rule: 1.0 up to flatUpToDeg, 0 at zeroAtDeg, linear between. Null = blank. */
  csRule: { value: { flatUpToDeg: number; zeroAtDeg: number } | null; source: string; verified: boolean };
  slopeDeg: number;
}

export type BlockedOr<T> = { ok: true; value: T } | { ok: false; blocked: string };

/** S before the importance factor: Ss(Cb·Cw·Cs·Ca) + Sr. Any blank input blocks the result. */
export function snowFromFactors(f: SnowFactors): BlockedOr<Traced> {
  const blanks = (['Ss', 'Sr', 'Cb', 'Cw', 'Ca'] as const).filter((k) => f[k].value === null);
  if (f.csRule.value === null) blanks.push('Cs' as never);
  if (blanks.length) return { ok: false, blocked: `Snow blocked: ${blanks.join(', ')} ${blanks.length > 1 ? 'are' : 'is'} blank.` };
  const r = f.csRule.value!;
  const Cs = f.slopeDeg <= r.flatUpToDeg ? 1.0 : f.slopeDeg >= r.zeroAtDeg ? 0 : (r.zeroAtDeg - f.slopeDeg) / (r.zeroAtDeg - r.flatUpToDeg);
  const v = (k: 'Ss' | 'Sr' | 'Cb' | 'Cw' | 'Ca') => f[k].value!;
  const value = v('Ss') * (v('Cb') * v('Cw') * Cs * v('Ca')) + v('Sr');
  const inp = (sym: string, x: InputValue) => ({ symbol: sym, value: x.value!, units: x.units, codeKey: x.source, verified: x.verified });
  const unverified = [
    ...(['Ss', 'Sr', 'Cb', 'Cw', 'Ca'] as const).filter((k) => !f[k].verified).map((k) => f[k].source),
    ...(f.csRule.verified ? [] : [f.csRule.source]),
  ];
  return {
    ok: true,
    value: {
      label: 'Roof snow before importance factor',
      formula: `S/Is = Ss·(Cb·Cw·Cs·Ca) + Sr; Cs from slope ${round(f.slopeDeg, 2)}°`,
      inputs: [inp('Ss', f.Ss), inp('Sr', f.Sr), inp('Cb', f.Cb), inp('Cw', f.Cw), { symbol: 'Cs', value: round(Cs, 4), units: '-', codeKey: f.csRule.source, verified: f.csRule.verified }, inp('Ca', f.Ca)],
      value,
      units: 'kPa',
      clause: 'OBC Div. B 4.1.6.2 (unverified)',
      unverified: [...new Set(unverified)],
    },
  };
}

/** Load per sloped area converted to horizontal projection: q / cos(slope). */
export function slopeToHorizontal(q: number, slopeDeg: number): Traced {
  const c = Math.cos((slopeDeg * Math.PI) / 180);
  return {
    label: 'Load on horizontal projection',
    formula: 'q_h = q_slope / cos(slope)',
    inputs: [
      { symbol: 'q_slope', value: q, units: 'kPa' },
      { symbol: 'slope', value: round(slopeDeg, 3), units: '°' },
    ],
    value: q / c,
    units: 'kPa',
    clause: 'Geometry (LOADS_SPEC 5.7)',
    unverified: [],
  };
}
