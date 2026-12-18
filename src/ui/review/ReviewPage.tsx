import { useMemo, useState } from 'react';
import { create } from 'zustand';
import { modelStore, useModel, useUI, useDistribution, useLoadPath } from '../state';
import { reviewItems } from '../../model/openItems';

const useSeen = create<Set<string>>(() => new Set());
modelStore.subscribe((next, old) => {
  if (next.project !== old.project || next.gate !== old.gate) useSeen.setState(new Set(), true);
});

export function ReviewPage() {
  const p = useModel((s) => s.project);
  const path = useLoadPath();
  const d = useDistribution();
  const set = useUI((s) => s.set);
  const items = useMemo(() => reviewItems(p, d, path), [p, d, path]);
  const [filter, select] = useState('');
  const seen = useSeen();
  const kinds = ['FAIL', 'BLOCKED', 'Unchecked', 'Assumed', 'UNVERIFIED', 'Review'];
  return (
    <main className="page">
      <section className="panel">
        <h2>Review · {items.length} open items</h2>
        <p>
          Start with <strong>BLOCKED</strong>. Follow the link to enter missing loads or member properties. A1 needs a verified
          code limit. Then review failures, confirm assumptions and check the unverified values.
        </p>
        <p>
          Acknowledgement records that you saw the item. It leaves checks and verification unchanged. Edits and reloads clear
          acknowledgements.
        </p>
        <label>
          Category{' '}
          <select value={filter} onChange={(e) => select(e.target.value)}>
            <option value="">All items</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k} ({items.filter((i) => i.kind === k).length})
              </option>
            ))}
          </select>
        </label>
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
              if (filter && i.kind !== filter) return null;
              const key = JSON.stringify([index, i]);
              const el = p.elements.find((e) => e.id === i.element);
              const load = p.loads.find((l) => l.id === i.load);
              return (
                <tr key={key}>
                  <td>
                    <span className={'badge ' + (i.kind === 'FAIL' ? 'fail' : 'assumed')}>{i.kind}</span>
                  </td>
                  <td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{i.message}</td>
                  <td>
                    <a
                      href={'#' + i.route}
                      onClick={() =>
                        set({
                          selectedId: el?.id ?? null,
                          selectedLoadId: load?.id ?? null,
                          levelId: load?.levelId ?? el?.levelId ?? null,
                          tool: 'select',
                          loadTool: 'select',
                          pathHighlight: null,
                        })
                      }
                    >
                      {i.route}
                    </a>
                  </td>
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
