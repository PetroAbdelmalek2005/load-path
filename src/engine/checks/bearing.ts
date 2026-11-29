// Bearing perpendicular to grain on a supporting member (e.g. a wall's top plate under a beam), CSA O86 6.5.7 (unverified).
import type { CodeValues, ServiceFactors } from '../types';
import { Uses, type Traced } from '../trace';

export interface PlateBearingInput {
  species: string;
  /** Bearing width across the plate (the beam's width), mm. */
  width: number;
  /** Bearing length along the plate (the plate width, e.g. the stud depth), mm. */
  length: number;
  /** Factored reaction, kN. */
  Qf: number;
  KD: number;
  KS?: Partial<ServiceFactors>;
  KT?: number;
}

export function plateBearing(i: PlateBearingInput, cv: CodeValues): { ratio: number; resistance: Traced } {
  const u = new Uses();
  const sp = u.cv(cv.strengths)[i.species];
  if (!sp) throw new Error(`Unknown species "${i.species}" for the plate.`);
  const KS = { ...u.cv(cv.KS), ...(i.KS ?? {}) };
  const KT = i.KT ?? u.cv(cv.KT);
  const phi = u.cv(cv.phiBearing);
  const KB = u.cv(cv.KB);
  const KZcp = u.cv(cv.KZcp);
  const Fcp = sp.fcp * i.KD * KS.fcp * KT;
  const Qr = (phi * Fcp * i.width * i.length * KB * KZcp) / 1000;
  return {
    ratio: i.Qf / Qr,
    resistance: {
      label: 'Plate bearing resistance Qr',
      formula: 'Qr = φ·Fcp·Ab·KB·KZcp, Fcp = fcp·(KD·KScp·KT), Ab = beam width × plate width',
      inputs: [
        { symbol: 'φ', value: phi, units: '-', codeKey: cv.phiBearing.key, verified: cv.phiBearing.verified },
        { symbol: 'fcp', value: sp.fcp, units: 'MPa', codeKey: cv.strengths.key, verified: cv.strengths.verified },
        { symbol: 'KD', value: Math.round(i.KD * 10000) / 10000, units: '-' },
        { symbol: 'Ab', value: Math.round(i.width * i.length), units: 'mm²' },
        { symbol: 'KB', value: KB, units: '-', codeKey: cv.KB.key, verified: cv.KB.verified },
        { symbol: 'KZcp', value: KZcp, units: '-', codeKey: cv.KZcp.key, verified: cv.KZcp.verified },
      ],
      value: Qr,
      units: 'kN',
      clause: cv.phiBearing.ref,
      unverified: u.list(),
    },
  };
}
