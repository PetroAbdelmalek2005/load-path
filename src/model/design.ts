import raw from '../data/code-values.json';
import { screen, type Basis } from '../engine/sizing';
import { buildCodeValues, sectionTables } from './codeValues';
import type { Project, Beam } from './types';
import type { LoadPathResult } from './loadpath';
import type { Distribution } from './distribute';

const cv = buildCodeValues();
const tables = sectionTables();
export function candidates(p: Project, beam: Beam, path: LoadPathResult, d: Distribution) {
  const node = path.nodes.get(beam.id);
  if (!node?.screening || node.errors.length) return [];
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
  return screen(node.screening, cv, { verified, plates, minimum: min.value.beams, minimumVerified: min.verified, blocked });
}

import { updateElement } from './edits';
import { distribute } from './distribute';
import { solveLoadPath } from './loadpath';

export function preview(p: Project, beam: Beam, section: Beam['section']) {
  const copy = structuredClone(p);
  updateElement(copy, beam.id, { section: { ...section }, status: 'assumed' }, tables);
  return solveLoadPath(copy, tables, cv, distribute(copy, tables, cv.woodDensity.value));
}
