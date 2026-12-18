import { useEffect } from 'react';
import { create } from 'zustand';
import type { ReviewItem } from '../../model/openItems';
import type { Distribution } from '../../model/distribute';
import type { Project } from '../../model/types';

interface Destination {
  route: ReviewItem['route'];
  field: string;
  action: string;
}
interface Visit extends Destination {
  message: string;
  filter: ReviewItem['kind'] | '';
  source: string;
}
export const useVisit = create<{ visit?: Visit }>(() => ({}));

export function destination(item: ReviewItem, p: Project, d: Distribution): Destination {
  const { route, message, element, load, check } = item;
  const el = p.elements.find((e) => e.id === element);
  const target = (field: string, action: string, to = route) => ({ route: to, field, action });
  if (route === 'design')
    return target(
      'design-member',
      'A1 needs a verified minimum bearing length from the applicable code. You can inspect the member here. Changing its size cannot supply the missing limit.',
    );
  if (route === 'model') {
    if (!element) return target('confirm', 'Check geometry and supports before confirming the model.');
    if (item.kind === 'BLOCKED' && el?.kind === 'wall')
      return target('plate-species', 'Select the actual top plate species and grade from the project information.');
    return target(
      'member-panel',
      'Check the selected element against the drawings and site measurements. Only mark it verified once confirmed.',
    );
  }
  if (route === 'loads') {
    const manual = p.loads.find((l) => l.id === load);
    if (manual)
      return target(
        manual.shape === 'line' && !manual.parallel && /parallel/i.test(message) ? 'parallel' : 'load-editor',
        'Check the selected load, its source and placement. Correct missing inputs before marking it reviewed.',
      );
    if (/wall (self-weight|dead load)/i.test(message))
      return target('dead-wall', 'Check the wall dead load per square metre and record its source.');
    if (el?.kind === 'surface') {
      const generated = d.generated.find((g) => g.load.id === load)?.load;
      if (/ridge board|ridge type/i.test(message))
        return target('ridge-type', 'Check the ridge support and ties before updating the roof.');
      if (/joist|continu/i.test(message)) return target('framing', 'Check the actual framing continuity over interior supports.');
      if (generated?.pattern === 'D')
        return target(
          el.deadOverride ? 'dead-override' : 'dead-' + el.role,
          'Check the dead load and its source. Roof values apply to the sloped area.',
        );
      if (generated?.pattern === 'L' && !/needs the snow/i.test(message))
        return target('occupancy', 'Confirm the surface occupancy and verify the applicable live load.');
      if (generated?.pattern === 'S' || /needs the snow/i.test(message)) {
        if (el.role === 'roof' && !el.snowCbRule) return target('cb-rule', 'Select the snow rule that applies to this roof.');
        const climate = p.loadSettings.climateOverride;
        if (climate && (climate.Ss.value === null || climate.Sr.value === null))
          return target(climate.Ss.value === null ? 'climate-ss' : 'climate-sr', 'Confirm the climate override and its source.');
        if (!climate && !p.loadSettings.municipality)
          return target('climate-city', 'Choose the municipality or enter a sourced climate override.');
      }
      return target(
        'surface-loads',
        /thrust|drift|large-roof|sliding/i.test(message)
          ? 'This check needs separate engineering review. Inspect the roof inputs here.'
          : 'Review the selected surface and its load settings.',
      );
    }
    if (el)
      return target(
        'member-panel',
        'Check the section used for self-weight. Density verification requires a separate source check.',
        'model',
      );
    return target('project-loads', 'Check the project load inputs and their sources.');
  }
  if (check)
    return target(
      'check-' + check,
      item.kind === 'UNVERIFIED'
        ? 'Inspect the calculation inputs and references. Code values require separate verification in the library.'
        : 'Inspect demand, resistance and the governing case. Correct the inputs or redesign the member.',
    );
  if (/assumed braced|compression edge|bracing/i.test(message) && el?.kind === 'beam')
    return target(
      'beam-braced',
      'Check the actual bracing at every compression edge, including negative moment regions.',
      'model',
    );
  if (/foundation equilibrium/.test(message))
    return target('equilibrium', 'Compare applied loads with the foundation reactions.');
  if (/Anchorage required/.test(message))
    return target('anchorage', 'Review the uplift force and design the connection separately.');
  if (el?.kind === 'post' && /Post ·|Post compression/.test(message))
    return target('post-check', 'Inspect compression, slenderness and the resistance factors for this post.');
  if (element)
    return target(
      'node-detail',
      item.kind === 'Unchecked'
        ? 'Complete this engineering check separately. Inspect the load path here.'
        : 'Inspect the member, supports and load path. Correct the model if needed.',
    );
  return target(
    item.kind === 'BLOCKED' ? 'analysis-errors' : 'analysis-open-items',
    'Review this issue separately. Acknowledgement does not perform a missing check.',
  );
}

export function ReviewHelp({ route }: { route: string }) {
  const visit = useVisit((s) => s.visit);
  useEffect(() => {
    if (!visit || visit.route !== route) return;
    const field = document.querySelector<HTMLElement>('[data-testid="' + CSS.escape(visit.field) + '"]');
    if (!field) return;
    if (field instanceof HTMLDetailsElement) field.open = true;
    field.classList.add('review-focus');
    const control = field.querySelector('summary') ?? field;
    if (control.tabIndex < 0) control.tabIndex = -1;
    control.focus({ preventScroll: true });
    control.scrollIntoView({ block: 'center' });
    return () => field.classList.remove('review-focus');
  }, [route, visit]);
  if (!visit || visit.route !== route) return null;
  return (
    <aside className="notice review-help">
      <a href="#review">← Back to Review</a> <strong>{visit.message.split(' · ')[0]}</strong> · {visit.action}
    </aside>
  );
}
