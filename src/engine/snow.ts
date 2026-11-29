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
  /** Part 4: cap Sr at Ss(Cb·Cw·Cs·Ca). */
  srCap?: { value: boolean | null; source: string; verified: boolean };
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
  const ssPart = v('Ss') * (v('Cb') * v('Cw') * Cs * v('Ca'));
  const capped = f.srCap?.value === true && v('Sr') > ssPart;
  const SrEff = capped ? ssPart : v('Sr');
  const value = ssPart + SrEff;
  const inp = (sym: string, x: InputValue) => ({ symbol: sym, value: x.value!, units: x.units, codeKey: x.source, verified: x.verified });
  const unverified = [
    ...(['Ss', 'Sr', 'Cb', 'Cw', 'Ca'] as const).filter((k) => !f[k].verified).map((k) => f[k].source),
    ...(f.csRule.verified ? [] : [f.csRule.source]),
    ...(f.srCap && !f.srCap.verified ? [f.srCap.source] : []),
  ];
  return {
    ok: true,
    value: {
      label: 'Roof snow before importance factor',
      formula: `S/Is = Ss·(Cb·Cw·Cs·Ca) + Sr; Cs from slope ${round(f.slopeDeg, 2)}°${f.srCap?.value ? `; Sr capped at Ss·(Cb·Cw·Cs·Ca)${capped ? ` = ${round(ssPart, 4)} (cap applies)` : ' (cap does not apply)'}` : ''}`,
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

export interface Part9SnowInputs {
  Ss: InputValue;
  Sr: InputValue;
  /** Cb by roof width: narrow if the entire roof width <= widthLimit (m). */
  cb: { value: { narrow: number; wide: number; widthLimit: number } | null; source: string; verified: boolean };
  /** Entire roof width, m. */
  width: number;
  minimum: InputValue;
}

/** Part 9 snow: S = Cb·Ss + Sr, not less than the minimum. No Cs, no Sr cap. Any blank input blocks the result. */
export function snowPart9(f: Part9SnowInputs): BlockedOr<Traced> {
  const blanks: string[] = [];
  if (f.Ss.value === null) blanks.push('Ss');
  if (f.Sr.value === null) blanks.push('Sr');
  if (f.cb.value === null) blanks.push('Cb (Part 9)');
  if (f.minimum.value === null) blanks.push('Part 9 minimum');
  if (blanks.length) return { ok: false, blocked: `Part 9 snow blocked: ${blanks.join(', ')} ${blanks.length > 1 ? 'are' : 'is'} blank.` };
  const cb = f.cb.value!;
  const Cb = f.width <= cb.widthLimit + 1e-9 ? cb.narrow : cb.wide;
  const raw = Cb * f.Ss.value! + f.Sr.value!;
  const value = Math.max(raw, f.minimum.value!);
  const inp = (sym: string, x: InputValue) => ({ symbol: sym, value: x.value!, units: x.units, codeKey: x.source, verified: x.verified });
  const unverified = [f.Ss, f.Sr, f.minimum].filter((x) => !x.verified).map((x) => x.source).concat(f.cb.verified ? [] : [f.cb.source]);
  return {
    ok: true,
    value: {
      label: 'Roof snow, Part 9',
      formula: `S = Cb·Ss + Sr, not less than ${f.minimum.value} kPa; Cb = ${Cb} (entire roof width ${round(f.width, 3)} m ${f.width <= cb.widthLimit + 1e-9 ? '<=' : '>'} ${cb.widthLimit} m); Cb·Ss + Sr = ${round(raw, 4)} kPa${raw < f.minimum.value! ? ' (minimum governs)' : ''}`,
      inputs: [inp('Ss', f.Ss), inp('Sr', f.Sr), { symbol: 'Cb', value: Cb, units: '-', codeKey: f.cb.source, verified: f.cb.verified }, { symbol: 'width', value: round(f.width, 3), units: 'm' }, inp('S min', f.minimum)],
      value,
      units: 'kPa',
      clause: 'OBC Div. B 9.4.2.2',
      unverified: [...new Set(unverified)],
    },
  };
}
