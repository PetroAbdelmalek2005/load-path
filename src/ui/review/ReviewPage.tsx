import { codeValueIndex } from '../../model/codeValues';
import { destination, useVisit } from './navigation';
import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { demoMode, modelStore, useModel, useUI, useDistribution, useLoadPath } from '../state';
import { reviewItems, type ReviewItem } from '../../model/openItems';

const useSeen = create<Set<string>>(() => new Set());
modelStore.subscribe((next, old) => {
  if (next.project !== old.project || next.gate !== old.gate) useSeen.setState(new Set(), true);
});

const references = codeValueIndex();
const steps: Record<ReviewItem['kind'], string> = {
  BLOCKED: 'Enter missing project inputs through the links below. Code limits require a verified reference.',
  FAIL: 'Inspect each failed check in Analyze. Review the load path and change the design where needed. Reconfirm and analyse again.',
  Assumed:
    'Check geometry against drawings and field measurements before using Mark verified. In Loads, check each source. Generated loads retain their assumed status in this version.',
  UNVERIFIED:
    'One value can affect many checks. Select a source to see every affected row. Verify project inputs in Loads. Code data requires a checked edition and reference before the library can be updated.',
  Unchecked: 'Arrange an independent engineering check for effects outside the calculation engine.',
  Review: 'Inspect warnings and connections. Seen records that you read an item. It does not change the calculation.',
};
const guide: Record<ReviewItem['kind'], string> = {
  FAIL: 'Inspect failed checks and revise the design.',
  BLOCKED: 'Supply missing inputs or verify required limits.',
  Assumed: 'Verify geometry and load inputs.',
  UNVERIFIED: 'Verify engineering values and sources.',
  Unchecked: 'Perform outstanding engineering checks.',
  Review: 'Inspect warnings and detailing requirements.',
};
const kinds = Object.keys(steps) as ReviewItem['kind'][];

export function ReviewPage() {
  const p = useModel((s) => s.project);
  const path = useLoadPath();
  const d = useDistribution();
  const set = useUI((s) => s.set);
  const items = useMemo(() => reviewItems(p, d, path), [p, d, path]);
  const [previous] = useState(() => useVisit.getState().visit);
  useEffect(() => {
    useVisit.setState({ visit: undefined });
    if (previous) {
      const issue = document.querySelector<HTMLElement>('[data-return-issue] a');
      issue?.focus({ preventScroll: true });
      issue?.scrollIntoView({ block: 'center' });
    }
  }, [previous]);
  const [filter, select] = useState<ReviewItem['kind'] | ''>(
    () => previous?.filter ?? kinds.find((k) => items.some((i) => i.kind === k)) ?? '',
  );
  const [source, choose] = useState(previous?.source ?? '');
  const seen = useSeen();
  const counts = new Map<string, number>();
  for (const item of items) for (const key of new Set(item.sources)) counts.set(key, (counts.get(key) ?? 0) + 1);
  const reference = counts.has(source) ? references.get(source) : undefined;
  const bearing = items.filter((i) => i.kind === 'BLOCKED' && i.message.includes('(A1)'));
  const matches = (item: ReviewItem) =>
    (!filter || item.kind === filter) && (!source || !counts.has(source) || item.sources?.includes(source));
  return (
    <main className="page">
      <section className="panel">
        <h2>Review · {items.length} open items</h2>
        {demoMode && <p>Practice data stays assumed. Use this list to explore the checks. Leave test inputs unverified.</p>}
        <table className="review-guide" aria-label="Review guide">
          <thead>
            <tr>
              <th>Category</th>
              <th>Items</th>
              <th>What to do</th>
            </tr>
          </thead>
          <tbody>
            {(['FAIL', 'BLOCKED', 'Assumed', 'UNVERIFIED', 'Unchecked', 'Review'] as const).map((k) => {
              const count = items.filter((i) => i.kind === k).length;
              const open = () => {
                select(k);
                choose('');
              };
              return (
                <tr key={k} data-active={filter === k} onClick={open}>
                  <td>
                    <button className="link" aria-pressed={filter === k}>
                      <span className={'review-dot kind-' + k} />
                      {k}
                    </button>
                  </td>
                  <td className="num">{count}</td>
                  <td>
                    {k === 'FAIL' && !count
                      ? path
                        ? 'No completed checks failed.'
                        : 'Confirm the model to run checks.'
                      : k === 'BLOCKED' && count && bearing.length === count
                        ? 'Verify minimum beam bearing (A1).'
                        : count
                          ? guide[k]
                          : 'No current items.'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <button
          className="link"
          onClick={() => {
            select('');
            choose('');
          }}
        >
          Show all {items.length} items
        </button>
        <p>{filter ? steps[filter] : 'Select a category to work through one group at a time.'}</p>
        {(!filter || filter === 'BLOCKED') && bearing.length > 0 && (
          <div className="notice">
            <strong>
              A1 · One missing minimum bearing limit affects {bearing.length} {bearing.length === 1 ? 'member' : 'members'}.
            </strong>{' '}
            The required code value is blank. Changing sections or marking items seen cannot clear it.
          </div>
        )}
        {filter === 'UNVERIFIED' && (
          <label>
            Shared sources · {counts.size} distinct references
            <select value={source} onChange={(e) => choose(e.target.value)}>
              <option value="">All unverified items</option>
              {[...counts]
                .sort((a, b) => b[1] - a[1])
                .map(([key, count]) => (
                  <option key={key} value={key}>
                    {key} · {count} affected rows
                  </option>
                ))}
            </select>
          </label>
        )}
        {filter === 'UNVERIFIED' && reference && (
          <p>
            <strong>Reference to verify</strong> · {reference.source.document} · {reference.source.edition} ·{' '}
            {reference.source.ref}. {reference.note}
          </p>
        )}
        <p className="muted small">
          Showing {items.filter(matches).length} of {items.length}. Seen only records acknowledgement until an edit or reload.
        </p>
      </section>
      <section className="panel" style={{ overflowX: 'auto' }}>
        <table data-testid="review">
          <thead>
            <tr>
              <th>Status</th>
              <th>Item</th>
              <th>Open</th>
              <th>Seen</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i, index) => {
              if (!matches(i)) return null;
              const key = JSON.stringify([index, i]);
              const el = p.elements.find((e) => e.id === i.element);
              const load = p.loads.find((l) => l.id === i.load);
              const dest = destination(i, p, d);
              function open() {
                useVisit.setState({ visit: { ...dest, message: i.message, filter, source } });
                set({
                  selectedId: el?.id ?? null,
                  selectedLoadId: load?.id ?? null,
                  levelId: load?.levelId ?? el?.levelId ?? null,
                  tool: 'select',
                  loadTool: 'select',
                  pathHighlight: null,
                });
                location.hash = dest.route;
              }
              return (
                <tr
                  key={key}
                  className="review-issue"
                  data-return-issue={previous?.message === i.message ? true : undefined}
                  onClick={(event) => {
                    if (!(event.target as HTMLElement).closest('td:last-child')) open();
                  }}
                >
                  <td>
                    <span className={'badge ' + (i.kind === 'FAIL' ? 'fail' : 'assumed')}>{i.kind}</span>
                  </td>
                  <td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                    <a href={'#' + dest.route} onClick={(e) => e.preventDefault()}>
                      {i.message}
                    </a>
                  </td>
                  <td>{dest.route} →</td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={'Acknowledge ' + i.message}
                      checked={seen.has(key)}
                      onChange={(e) => {
                        const copy = new Set(seen);
                        if (e.target.checked) copy.add(key);
                        else copy.delete(key);
                        useSeen.setState(copy, true);
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!items.some((i) => !filter || filter === i.kind) && <p>No items in this category.</p>}
      </section>
    </main>
  );
}
