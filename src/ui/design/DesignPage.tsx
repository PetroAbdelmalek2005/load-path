import { useScreening } from './useScreening';
import { useMemo, useState } from 'react';
import { useModel, useUI, useLoadPath, useDistribution } from '../state';
import { sectionLabel } from '../../model/edits';
import { screeningInput, preview, changeSection, newFailures } from '../../model/design';
import type { Beam } from '../../model/types';
import type { Candidate } from '../../engine/sizing';
import { pathDown, type LoadPathResult } from '../../model/loadpath';
import { CheckCard } from '../MemberTestPage';

export function DesignPage() {
  const project = useModel((s) => s.project);
  const path = useLoadPath();
  const ui = useUI();
  const beams = project.elements.filter((e): e is Beam => e.kind === 'beam');
  const beam = beams.find((b) => b.id === ui.selectedId) ?? beams[0];
  return (
    <main className="page">
      <section className="panel">
        <h2>Design · Sawn lumber</h2>
        <p>CSA O86:24 · UNVERIFIED values remain. Built-up posts excluded pending B10.</p>
        {!path ? (
          <p>
            Design locked. <a href="#model">Confirm the model</a> before sizing.
          </p>
        ) : !beam ? (
          <p>Add a beam or header in Model.</p>
        ) : (
          <label>
            Member{' '}
            <select data-testid="design-member" value={beam.id} onChange={(e) => ui.set({ selectedId: e.target.value })}>
              {beams.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label} · {b.role}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>
      {path && beam && <Options key={beam.id} beam={beam} path={path} />}
    </main>
  );
}
function Options({ beam, path }: { beam: Beam; path: LoadPathResult }) {
  const apply = useModel((s) => s.apply);
  const p = useModel((s) => s.project);
  const d = useDistribution();
  const job = useMemo(() => screeningInput(p, beam, path, d), [p, beam, path, d]);
  const { rows, done, error } = useScreening(p, beam.id, job);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [failed, showFailed] = useState(false);
  const [compare, setCompare] = useState<Candidate[]>([]);
  const [choice, choose] = useState<Candidate>();
  const trial = useMemo(
    () => (choice && rows?.includes(choice) ? preview(p, beam, choice.section) : null),
    [choice, rows, p, beam],
  );
  const n = path.nodes.get(beam.id);
  if (!n || !job)
    return (
      <section className="panel">
        Sizing unavailable. {n?.errors.join(' ') || path.errors.join(' ')} <a href="#analyze">Check supports in Analyze</a>
      </section>
    );
  if (error)
    return (
      <section className="panel" role="alert">
        {error}
      </section>
    );
  if (!rows) {
    const total = Object.keys(job.cv.strengths.value).length * Object.keys(job.cv.depths.value).length * 4;
    return (
      <section className="panel" role="status">
        <h2>
          {beam.label} · {sectionLabel(beam.section)}
        </h2>
        <p>
          Checking sections in the background · {done} of {total}
        </p>
        <progress value={done} max={total} style={{ width: '100%' }} />
      </section>
    );
  }
  const visible = rows.filter((r) => {
    const { species, grade, plies, depth, width } = filters;
    return (
      (failed || r.status !== 'FAIL') &&
      (!species || r.section.species.startsWith(species + ' ')) &&
      (!grade || r.section.species.endsWith(' ' + grade)) &&
      (!plies || r.section.plies === Number(plies)) &&
      (!depth || r.props.d <= Number(depth)) &&
      (!width || r.props.b <= Number(width))
    );
  });
  const current = rows.find((r) => sectionLabel(r.section) === sectionLabel(beam.section));
  return (
    <>
      <section className="panel">
        <h2>
          {beam.label} · {sectionLabel(beam.section)} · {current?.status}
        </h2>
        <p>
          Governing utilisation · {n.governing} {n.ratio?.toFixed(3)}
        </p>
        <details>
          <summary>Loads and checks</summary>
          {n.items.map((i, k) => (
            <p key={k}>
              {i.pattern} · {i.chain.join(' → ')} ·{' '}
              {i.shape === 'line' ? i.w1 + ' → ' + i.w2 + ' kN/m' : i.shape === 'point' ? i.P + ' kN' : i.M + ' kN·m'}
            </p>
          ))}
          {current?.checks.map((c) => (
            <CheckCard key={c.id} c={c} />
          ))}
        </details>
        {current?.blocked.map((s, i) => (
          <p key={i}>BLOCKED · {s}</p>
        ))}
      </section>
      {choice && trial && (
        <section className="panel" data-testid="trial">
          <h2>
            House preview · {sectionLabel(choice.section)} · {choice.status}
          </h2>
          <p>
            {beam.label} · {trial.nodes.get(beam.id)?.governing} {trial.nodes.get(beam.id)?.ratio?.toFixed(3)}
          </p>
          {[...trial.errors, ...choice.blocked, ...choice.failed, ...choice.warnings].map((m, i) => (
            <p key={i}>{m}</p>
          ))}
          <details>
            <summary>Candidate checks · UNVERIFIED {choice.unverified.length}</summary>
            {choice.unverified.join(', ')}
            {choice.checks.map((c) => (
              <CheckCard key={c.id} c={c} />
            ))}
          </details>
          <h3>Supporting members · preview utilisation</h3>
          {Array.from(pathDown(trial, beam.id))
            .filter((id) => id !== beam.id)
            .map((id) => {
              const support = trial.nodes.get(id);
              return (
                support && (
                  <p key={id}>
                    {support.label} · {support.ratio?.toFixed(3) ?? 'No member ratio'} {support.post?.status}{' '}
                    {support.errors.join(' ')} {support.plateChecks.map((pc) => pc.message).join(' ')}
                  </p>
                )
              );
            })}
          <h3>New failures · completed checks only</h3>
          <p>{newFailures(path, trial).join(' · ') || 'None detected'}</p>
          {trial.anchorage.map((a, i) => (
            <p key={i}>
              Anchorage required at {a.at} · {a.force.toFixed(3)} kN
            </p>
          ))}
          <p>
            Applying a section marks it assumed and locks analysis until you confirm the model. Blocked checks remain unresolved.
          </p>
          <button
            className="primary"
            disabled={choice.status === 'FAIL' || sectionLabel(choice.section) === sectionLabel(beam.section)}
            onClick={() => apply('Change section of ' + beam.label, (draft) => changeSection(draft, beam.id, choice.section))}
          >
            {choice.status === 'BLOCKED' ? 'Apply as assumed geometry only' : 'Accept section'}
          </button>{' '}
          <button onClick={() => choose(undefined)}>Close preview</button>
        </section>
      )}
      {compare.length > 0 && (
        <section className="panel">
          <h2>Comparison · utilisation ratios</h2>
          <p>Ratios cover completed checks only. A blocked section still has missing information.</p>
          <table>
            <thead>
              <tr>
                <th>Check</th>
                {compare.map((r) => (
                  <th key={sectionLabel(r.section)}>
                    {sectionLabel(r.section)} · {r.status}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Outstanding checks</th>
                {compare.map((r) => (
                  <td key={sectionLabel(r.section)} style={{ whiteSpace: 'normal', verticalAlign: 'top' }}>
                    {r.blocked.length ? (
                      <details>
                        <summary>BLOCKED · {r.blocked.length} reasons</summary>
                        {r.blocked.map((m, i) => (
                          <p key={i}>{m}</p>
                        ))}
                        <a href="#review">Open Review</a>
                      </details>
                    ) : (
                      'None blocked'
                    )}
                  </td>
                ))}
              </tr>
              {compare[0]!.checks.map((c, i) => (
                <tr key={c.id}>
                  <td>{c.label.replace(/(\d+\.\d{4,}) m/, (_, x) => Number(x).toFixed(3) + ' m')}</td>
                  {compare.map((r) => (
                    <td key={sectionLabel(r.section)}>
                      {r.checks[i]?.ratio?.toFixed(3)} {r.checks[i]?.status}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <button onClick={() => setCompare([])}>Clear comparison</button>
        </section>
      )}
      <section className="panel" style={{ overflowX: 'auto' }}>
        <h2>
          Section search · {visible.length} of {rows.length}
        </h2>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {Object.entries({
            species: [...new Set(rows.map((r) => r.section.species.split(' ')[0]!))],
            grade: [...new Set(rows.map((r) => r.section.species.split(' ').slice(1).join(' ')))],
            plies: ['1', '2', '3', '4'],
          }).map(([key, values]) => (
            <label key={key}>
              {key}{' '}
              <select value={filters[key] ?? ''} onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}>
                <option value="">All</option>
                {values.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          ))}
          {['depth', 'width'].map((key) => (
            <label key={key}>
              Max {key} (mm){' '}
              <input
                type="number"
                min="0"
                style={{ width: 80 }}
                value={filters[key] ?? ''}
                onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
              />
            </label>
          ))}
          <label>
            <input type="checkbox" checked={failed} onChange={(e) => showFailed(e.target.checked)} /> Show failed sections
          </label>
        </div>
        {!visible.some((r) => ['PASS', 'PROVISIONAL'].includes(r.status)) && (
          <p>No qualifying section. Check filters, blocked inputs and failed checks. Show failed sections to inspect failures.</p>
        )}
        <table data-testid="options">
          <thead>
            <tr>
              {['Compare', 'Section', 'b × d (mm)', 'kN/m', 'Governing', 'Status', ''].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={sectionLabel(r.section)}>
                <td>
                  <input
                    aria-label={'Compare ' + sectionLabel(r.section)}
                    type="checkbox"
                    checked={compare.includes(r)}
                    disabled={!compare.includes(r) && compare.length >= 3}
                    onChange={(e) => setCompare(e.target.checked ? [...compare, r] : compare.filter((q) => q !== r))}
                  />
                </td>
                <td>{sectionLabel(r.section)}</td>
                <td>
                  {r.props.b} × {r.props.d}
                </td>
                <td>{r.props.selfWeight.toFixed(3)}</td>
                <td>
                  {r.governing.label} {r.governing.ratio?.toFixed(3)}
                </td>
                <td>
                  {r.status}
                  {r.unverified.length > 0 && <div className="small muted">UNVERIFIED</div>}
                </td>
                <td>
                  <button
                    onClick={() => {
                      choose(r);
                      window.scrollTo(0, 0);
                    }}
                  >
                    Preview
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
