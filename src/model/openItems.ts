import type { Project } from './types';
import type { Distribution } from './distribute';
import type { LoadPathResult } from './loadpath';
import raw from '../data/code-values.json';

export interface ReviewItem {
  kind: 'Assumed' | 'UNVERIFIED' | 'BLOCKED' | 'FAIL' | 'Review' | 'Unchecked';
  message: string;
  route: 'model' | 'loads' | 'analyze' | 'design';
  element?: string;
  load?: string;
  sources?: string[];
  check?: string;
}
export function reviewItems(p: Project, d: Distribution, path: LoadPathResult | null) {
  const items: ReviewItem[] = [];
  const add = (
    kind: ReviewItem['kind'],
    message: string,
    route: ReviewItem['route'],
    element?: string,
    load?: string,
    sources?: string[],
    check?: string,
  ) => {
    items.push({ kind, message, route, element, load, sources, check });
  };
  if (!path) add('BLOCKED', 'Confirm model to review analysis', 'model');
  for (const e of p.elements) if (e.status === 'assumed') add('Assumed', e.label + ' · ' + e.kind, 'model', e.id);
  for (const l of [...p.loads, ...d.generated.map((g) => g.load)])
    if (l.status === 'assumed')
      add('Assumed', l.label, 'loads', l.shape === 'moment' ? undefined : (l.surfaceId ?? undefined), l.id);
  for (const s of d.surfaces) {
    for (const m of s.errors) add('BLOCKED', m, 'loads', s.surfaceId);
    for (const m of s.warnings) add('Review', m, 'loads', s.surfaceId);
  }
  for (const l of d.loads) {
    const target =
      d.generated.find((g) => g.load.id === l.loadId)?.load.surfaceId ?? p.elements.find((e) => 'sw:' + e.id === l.loadId)?.id;
    const issue = (kind: ReviewItem['kind'], m: string) =>
      add(kind, l.label + ' · ' + m, 'loads', target ?? undefined, l.loadId, kind === 'UNVERIFIED' ? l.unverified : undefined);
    if (l.needsReview) issue('Review', 'Geometry changed');
    if (l.blocked) issue('BLOCKED', l.blocked);
    if (l.check && !l.check.ok) issue('FAIL', 'Distribution equilibrium');
    for (const m of l.warnings) issue('Review', m);
    if (l.unverified.length) {
      const affected = [...(path?.pathOfLoad.get(l.loadId) ?? [])].map((id) => path?.nodes.get(id)?.label).filter(Boolean);
      issue('UNVERIFIED', l.unverified.join(', ') + (affected.length ? ' · Check loads on ' + affected.join(', ') : ''));
    }
  }
  if (!path) return items;
  if (
    p.loadSettings.deadWall.value !== null &&
    !p.loadSettings.deadWall.verified &&
    p.elements.some((e) => e.kind === 'wall' && !e.foundation && path.nodes.has(e.id))
  )
    add('UNVERIFIED', 'Wall dead load · verify source in project loads', 'loads');
  for (const m of path.blocked) if (!d.loads.some((l) => l.blocked && m.includes(l.blocked))) add('BLOCKED', m, 'loads');
  for (const m of path.errors) if (![...path.nodes.values()].some((n) => n.errors.includes(m))) add('BLOCKED', m, 'analyze');
  for (const e of path.equilibrium) if (!e.ok) add('FAIL', e.pattern + ' foundation equilibrium', 'analyze');
  for (const m of path.openItems) {
    const node = [...path.nodes.values()].find((n) => m.startsWith(n.label + ':') || m.includes(' ' + n.label + ' '));
    if (!m.startsWith('Plate bearing') && !d.surfaces.some((s) => s.warnings.includes(m))) add('Review', m, 'analyze', node?.id);
  }
  for (const n of path.nodes.values()) {
    const issue = (kind: ReviewItem['kind'], m: string, sources?: string[], check?: string) =>
      add(kind, n.label + ' · ' + m, 'analyze', n.id, undefined, sources, check);
    for (const m of n.errors) issue('BLOCKED', m);
    for (const m of [
      ...n.warnings,
      ...(n.design?.warnings ?? []),
      ...(n.post?.warnings ?? []),
      ...(d.memberWarnings.get(n.id) ?? []),
    ])
      if (!m.includes('stress reversal')) issue('Review', m);
    if (n.items.some((i) => i.uplift)) issue('Unchecked', 'stress reversal not checked');
    if (n.kind === 'beam' && raw.sawnLumber.part9MinBearing.value.beams === null)
      add('BLOCKED', n.label + ' · Minimum beam bearing missing (A1)', 'design', n.id);
    if (n.design) {
      for (const m of n.design.assumed) issue('Assumed', m);
      for (const check of Object.values(n.design.checks).flat()) {
        if (check.status === 'fail') issue('FAIL', check.label, undefined, check.id);
        if (check.status === 'refused') issue('BLOCKED', check.label + ' · ' + check.message, undefined, check.id);
        if (check.unverified.length)
          issue('UNVERIFIED', check.label + ' · ' + check.unverified.join(', '), check.unverified, check.id);
      }
    }
    if (n.post?.status === 'fail') issue('FAIL', 'Post compression or slenderness');
    if (n.post?.unverified.length) issue('UNVERIFIED', 'Post · ' + n.post.unverified.join(', '), n.post.unverified);
    for (const pc of n.plateChecks) {
      if (pc.ratio === null) {
        const walls = n.supports.filter((s) => s.targetKind === 'wall' && pc.at === n.label + ' on ' + s.targetLabel);
        if (walls.length === 1) add('BLOCKED', pc.message, 'model', walls[0]!.targetId);
        else issue('BLOCKED', pc.message);
      } else if (pc.ratio > 1) issue('FAIL', pc.message);
      if (pc.resistance?.unverified.length)
        issue('UNVERIFIED', pc.at + ' · ' + pc.resistance.unverified.join(', '), pc.resistance.unverified);
    }
  }
  return items;
}
