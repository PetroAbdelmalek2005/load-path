import { runMember, type CheckResult } from './runMember';
import { plateBearing } from './checks/bearing';
import type { CodeValues, MemberInput, SawnSection } from './types';

export interface Basis {
  verified: boolean;
  minimum: number | null;
  minimumVerified: boolean;
  blocked: string[];
  plates?: { index: number; species?: string | null; length: number; label: string }[];
}

export function assess(input: MemberInput, cv: CodeValues, basis: Basis) {
  const r = runMember(input, cv);
  const c = r.checks;
  const checks: CheckResult[] = [c.bending, c.shear, ...c.bearing, ...c.deflectionLiveSnow, ...c.deflectionTotal];
  const blocked = [...basis.blocked, ...r.equilibrium.filter((e) => !e.ok).map((e) => e.pattern + ' equilibrium')];
  const failed: string[] = [];
  const unverified = new Set(r.unverified);
  if (!basis.minimumVerified) unverified.add('sawnLumber.part9MinBearing');
  if (!basis.verified || r.assumed.length) unverified.add('Member or load inputs');
  if (basis.minimum == null || !(basis.minimum > 0)) blocked.push('Minimum beam bearing missing (A1)');
  else
    for (const s of input.supports) {
      if (s.bearingLength == null) blocked.push(s.id + ' bearing unknown');
      else if (s.bearingLength < basis.minimum) failed.push(s.id + ' below minimum bearing of ' + basis.minimum + ' mm');
    }
  for (const p of basis.plates ?? []) {
    if (!p.species) {
      blocked.push(p.label + ' plate species missing');
      continue;
    }
    const pb = plateBearing(
      {
        species: p.species,
        length: p.length,
        width: r.section.b,
        Qf: r.reactions[p.index]!.factoredMax.value,
        KD: c.bearing[p.index]?.kd?.KD ?? 1,
      },
      cv,
    );
    checks.push({
      id: 'plate-' + p.index,
      label: p.label + ' plate bearing',
      ratio: pb.ratio,
      resistance: pb.resistance,
      clause: pb.resistance.clause,
      status: pb.ratio > 1 ? 'fail' : 'pass',
      unverified: pb.resistance.unverified,
    });
  }
  for (const check of checks) {
    check.unverified.forEach((k) => unverified.add(k));
    if (check.status === 'fail') failed.push(check.label);
    if (check.status === 'refused' || (check.ratio !== null && !Number.isFinite(check.ratio)))
      blocked.push(check.message ?? check.label);
  }
  const status = failed.length ? 'FAIL' : blocked.length ? 'BLOCKED' : unverified.size ? 'PROVISIONAL' : 'PASS';
  const governing = checks.reduce((a, b) => ((a.ratio ?? -1) >= (b.ratio ?? -1) ? a : b));
  return {
    section: input.section,
    props: r.section,
    checks,
    governing,
    status,
    failed,
    blocked,
    unverified: [...unverified],
    warnings: r.warnings,
  };
}
export type Candidate = ReturnType<typeof assess>;

export function screen(input: MemberInput, cv: CodeValues, basis: Basis, speciesKeys = Object.keys(cv.strengths.value)) {
  const rows: Candidate[] = [];
  for (const species of speciesKeys)
    for (const size of Object.keys(cv.depths.value))
      for (let plies = 1; plies <= 4; plies++) {
        const section: SawnSection = { species, size, plies };
        rows.push(assess({ ...input, section }, cv, basis));
      }
  return rows.sort(byDepthAndWeight);
}
export function byDepthAndWeight(a: Candidate, b: Candidate) {
  return a.props.d - b.props.d || a.props.selfWeight - b.props.selfWeight;
}
