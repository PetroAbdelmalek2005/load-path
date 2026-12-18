import raw from '../data/code-values.json';
import type { Basis } from '../engine/sizing';
import { buildCodeValues, sectionTables } from './codeValues';
import type { Project, Beam } from './types';
import { solveLoadPath, type LoadPathResult } from './loadpath';
import { distribute, type Distribution } from './distribute';

const cv = buildCodeValues();
const tables = sectionTables();
export type Screening = NonNullable<ReturnType<typeof screeningInput>>;
export function screeningInput(p: Project, beam: Beam, path: LoadPathResult, d: Distribution) {
  const node = path.nodes.get(beam.id);
  if (!node?.screening || node.errors.length) return null;
  const plates: Basis['plates'] = [];
  node.supports.forEach((s, index) => {
    const w = p.elements.find((e) => e.id === s.targetId);
    if (w?.kind === 'wall' && beam.role !== 'header')
      plates.push({ index, label: w.label, species: w.plateSpecies, length: tables.depths[w.studSize] ?? w.thickness });
  });
  const min = raw.sawnLumber.part9MinBearing;
  const verified =
    p.elements.every((e) => e.status === 'verified' && (e.kind !== 'beam' || e.braced !== undefined)) &&
    p.loads.every((l) => l.status === 'verified') &&
    d.generated.every((g) => g.load.status === 'verified') &&
    d.loads.every((l) => !l.needsReview && !l.unverified.length) &&
    [
      p.loadSettings.deadFloor,
      p.loadSettings.deadRoof,
      p.loadSettings.deadWall,
      ...Object.values(p.loadSettings.climateOverride ?? {}),
      ...p.elements.flatMap((e) => (e.kind === 'surface' && e.deadOverride ? [e.deadOverride] : [])),
    ].every((v) => v.value === null || v.verified);
  const blocked = [...path.errors, ...path.blocked];
  if (path.equilibrium.some((e) => !e.ok) || d.loads.some((l) => l.check && !l.check.ok)) blocked.push('Check equilibrium');
  return {
    input: node.screening,
    cv,
    basis: { verified, plates, minimum: min.value.beams, minimumVerified: min.verified, blocked },
  };
}

export function preview(p: Project, beam: Beam, section: Beam['section']) {
  const copy = structuredClone(p);
  changeSection(copy, beam.id, section);
  return solveLoadPath(copy, tables, cv, distribute(copy, tables, cv.woodDensity.value));
}

export function changeSection(p: Project, id: string, section: Beam['section']) {
  const beam = p.elements.find((e) => e.id === id);
  if (beam?.kind !== 'beam') throw new Error('Select a beam or header.');
  beam.section = { ...section };
  beam.status = 'assumed';
}

export function failures(path: LoadPathResult) {
  const list = new Map<string, string>();
  for (const n of path.nodes.values()) {
    if (n.design)
      for (const check of Object.values(n.design.checks).flat()) {
        if (check.status === 'fail') list.set(n.id + '/' + check.id, n.label + ' · ' + check.label);
      }
    if (n.post?.status === 'fail') list.set(n.id + '/post', n.label + ' · Post');
    n.plateChecks.forEach((pc, i) => {
      if (pc.ratio !== null && pc.ratio > 1) list.set(n.id + '/plate/' + i, pc.at + ' · Plate bearing');
    });
  }
  return list;
}
export function newFailures(before: LoadPathResult, after: LoadPathResult) {
  const old = failures(before);
  return [...failures(after)].filter(([id]) => !old.has(id)).map(([, label]) => label);
}
