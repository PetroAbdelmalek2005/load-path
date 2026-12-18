import { useMemo } from 'react';
import { useDistribution, useLoadPath, useModel, useUI } from '../state';
import { Viewer3D } from '../model/Viewer3D';
import { CheckCard, Ratio, TraceBlock } from '../MemberTestPage';
import { pathDown, type LoadPathResult, type NodeResult } from '../../model/loadpath';

const f3 = (v: number) => (Math.abs(v) < 5e-4 ? '0.000' : v.toFixed(3));

export function AnalyzePage() {
  const gate = useModel((s) => s.gate);
  const r = useLoadPath();
  const ui = useUI();
  if (gate !== 'confirmed' || !r) {
    return (
      <main className="page">
        <section className="panel" data-testid="analysis-locked">
          <h2>Analysis locked: confirm the model</h2>
          <p>Calculations stay locked until the engineer confirms the model (rule 5). Any later geometry change locks them again.</p>
          <a href="#model">Go to the Model workspace</a>
        </section>
      </main>
    );
  }
  const sel = ui.selectedId ? r.nodes.get(ui.selectedId) ?? null : null;
  return (
    <main className="model">
      <div className="model-bar">
        <strong>Analyze</strong>
        <span className="muted small">Design track: framing envelope and every live/snow pattern. All-loaded: simple framing, every load on. Snow: Part 4 before Is (Is = 1.0 at ULS), Part 9 no Is.</span>
        <span className="spacer" />
        {ui.pathHighlight && (
          <button onClick={() => ui.set({ pathHighlight: null })} data-testid="clear-path">
            Clear path highlight
          </button>
        )}
      </div>
      {r.blocked.length > 0 && (
        <div className="flag small" data-testid="incomplete">
          Results are incomplete: {r.blocked.length} load{r.blocked.length > 1 ? 's are' : ' is'} blocked by blank values. {r.blocked.slice(0, 3).join(' · ')}
          {r.blocked.length > 3 ? ' …' : ''}
        </div>
      )}
      {r.errors.length > 0 && (
        <section className="panel" data-testid="analysis-errors">
          <h2>Errors ({r.errors.length})</h2>
          <ul className="items small">
            {r.errors.map((e) => (
              <li key={e} className="blocked">
                {e}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="model-grid ana">
        <div className="canvas">
          <Viewer3D analyze />
        </div>
        <aside className="side">
          <PathPicker />
          {sel ? <NodeDetail n={sel} r={r} /> : <Legend />}
        </aside>
      </div>
      <MemberTable r={r} />
      <Footings r={r} />
      <Anchorages r={r} />
      <Equilibrium r={r} />
      <OpenItems r={r} />
    </main>
  );
}

function PathPicker() {
  const r = useLoadPath();
  const d = useDistribution();
  const ui = useUI();
  const loads = d.loads.filter((x) => !x.blocked && r?.pathOfLoad.has(x.loadId));
  return (
    <section className="panel">
      <h2>Load path</h2>
      <label className="f">
        Highlight a load's path to the foundation
        <select
          data-testid="path-load"
          value=""
          onChange={(e) => {
            const id = e.target.value;
            const set = r?.pathOfLoad.get(id);
            const res = d.loads.find((x) => x.loadId === id);
            const surf = res?.items[0]?.surfaceId;
            if (set) ui.set({ pathHighlight: [...set, ...(surf ? [surf] : [])], selectedId: null });
          }}
        >
          <option value="">Choose a load…</option>
          {loads.map((x) => (
            <option key={x.loadId} value={x.loadId}>
              {x.pattern} · {x.label}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

function Legend() {
  return (
    <section className="panel">
      <h2>Utilisation</h2>
      <p className="small">
        <span className="swatch g" /> below 0.8 <span className="swatch a" /> 0.8 to 1.0 <span className="swatch r" /> above 1.0 <span className="swatch n" /> not checked or blocked
      </p>
      <p className="muted small">Click a member in 3D or in the table for its checks and its path to the foundation.</p>
    </section>
  );
}

function NodeDetail({ n, r }: { n: NodeResult; r: LoadPathResult }) {
  const ui = useUI();
  const project = useModel((s) => s.project);
  const label = (id: string) => project.elements.find((e) => e.id === id)?.label ?? r.footings.find((f) => f.id === id)?.label ?? id;
  const down = pathDown(r, n.id);
  const sum = (p: 'D' | 'L' | 'S', up: boolean) => n.items.filter((i) => i.pattern === p && i.uplift === up).reduce((a, i) => a + (i.shape === 'line' ? (((i.w1 + i.w2) / 2) * (i.x2 - i.x1)) / 1000 : i.P), 0);
  const checks = n.design ? [n.design.checks.bending, n.design.checks.shear, ...n.design.checks.bearing, ...n.design.checks.deflectionLiveSnow, ...n.design.checks.deflectionTotal] : [];
  return (
    <section className="panel" data-testid="node-detail">
      <h2>
        {n.label} <span className="muted small">{n.kind}, {n.levelName}</span> <Ratio r={n.ratio} />
      </h2>
      {n.governing && <p className="small">Governs: {n.governing}.</p>}
      {n.errors.map((e) => (
        <p key={e} className="blocked small">
          {e}
        </p>
      ))}
      {n.warnings.map((e) => (
        <p key={e} className="warn small">
          {e}
        </p>
      ))}
      <div className="btnrow">
        <button data-testid="highlight-down" onClick={() => ui.set({ pathHighlight: [...down] })}>
          Highlight path to foundation
        </button>
      </div>
      <p className="small">
        Below: {[...down].filter((x) => x !== n.id).map(label).join(' → ') || 'nothing'}
      </p>
      <p className="small">
        Loads on it (design): D {f3(sum('D', false))}, L {f3(sum('L', false))}, S {f3(sum('S', false))} kN
        {(sum('D', true) || sum('L', true) || sum('S', true)) && ` · uplift D ${f3(sum('D', true))}, L ${f3(sum('L', true))}, S ${f3(sum('S', true))} kN`}
      </p>
      <h3>Supports</h3>
      <ul className="small items">
        {n.supports.map((s, i) => (
          <li key={i}>
            {s.targetLabel} at {(s.x / 1000).toFixed(3)} m{s.bearing ? `, bearing ${s.bearing.toFixed(0)} mm` : ''}
            {s.partial ? ` (${s.partial})` : ''}
          </li>
        ))}
      </ul>
      {checks.length > 0 && (
        <>
          <h3>Checks</h3>
          {checks.map((c) => (
            <CheckCard key={c.id} c={c} />
          ))}
          {n.design && <ComboTable n={n} />}
        </>
      )}
      {n.post && (
        <>
          <h3 data-testid="post-check">Post check</h3>
          <p className="small">
            <Ratio r={n.post.governing.ratio} /> Pf {f3(n.post.governing.Pf)} kN, Pr {f3(n.post.governing.Pr)} kN under {n.post.governing.combination.name}, KD {n.post.governing.kd.KD.toFixed(4)}.
          </p>
          <TraceBlock t={n.post.resistance} />
        </>
      )}
      {n.plateChecks.map((pc) => (
        <div key={pc.at} className="small">
          {pc.ratio === null ? <span className="blocked">{pc.message}</span> : <>
            Plate bearing {pc.at}: <Ratio r={pc.ratio} />
          </>}
          {pc.resistance && <TraceBlock t={pc.resistance} />}
        </div>
      ))}
      <h3>Where its loads came from</h3>
      <ul className="small items chainlist">
        {n.items.slice(0, 60).map((i, k) => (
          <li key={k}>
            <span className={`tag ${i.pattern}`}>{i.pattern}</span> {i.uplift && <span className="badge fail">UPLIFT</span>} {i.chain.join(' → ')}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Bending ratio for each combination at the governing pattern, so the companion factors are visible (M4-I). */
function ComboTable({ n }: { n: NodeResult }) {
  const d = n.design!;
  const rows = useMemo(() => d.diagrams.combinations.map((c) => ({ name: c.name, Mmax: Math.max(...c.M.map(Math.abs)) })), [d]);
  const Mr1 = d.checks.bending.resistance ? d.checks.bending.resistance.value / (d.checks.bending.kd?.KD ?? 1) : null;
  return (
    <div className="table-wrap">
      <table className="small">
        <thead>
          <tr>
            <th>Combination (all spans loaded)</th>
            <th className="num">Mf (kN·m)</th>
            <th className="num">Mf / Mr at KD 1.0</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.name} className={d.checks.bending.governing?.combination === x.name ? 'on' : ''}>
              <td>{x.name}</td>
              <td className="num">{x.Mmax.toFixed(3)}</td>
              <td className="num">{Mr1 ? (x.Mmax / Mr1).toFixed(3) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">Governing is the highest utilisation with KD per combination and pattern; the open check above shows it. Companion factors come from code-values.json combinations.</p>
    </div>
  );
}

function MemberTable({ r }: { r: LoadPathResult }) {
  const ui = useUI();
  const rows = [...r.nodes.values()].sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1));
  return (
    <section className="panel">
      <h2>Members ({rows.length})</h2>
      <div className="table-wrap">
        <table data-testid="member-table">
          <thead>
            <tr>
              <th>Member</th>
              <th>Level</th>
              <th className="num">Ratio</th>
              <th>Governs</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((n) => (
              <tr key={n.id} className={ui.selectedId === n.id ? 'on' : ''}>
                <td>
                  <button className="link" onClick={() => ui.set({ selectedId: n.id })}>
                    {n.label}
                  </button>{' '}
                  <span className="muted small">{n.kind}</span>
                </td>
                <td>{n.levelName}</td>
                <td className="num">
                  <Ratio r={n.ratio} />
                </td>
                <td className="small">{n.governing || (n.kind === 'wall' ? 'transfers load (stud check later)' : '')}</td>
                <td className="small">{n.errors.length ? <span className="blocked">error</span> : n.warnings.length ? <span className="warn">{n.warnings.length} warning(s)</span> : 'ok'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Footings({ r }: { r: LoadPathResult }) {
  return (
    <section className="panel">
      <h2>Foundation reactions (kN)</h2>
      <div className="table-wrap">
        <table data-testid="footing-table">
          <thead>
            <tr>
              <th>Footing</th>
              <th className="num">D</th>
              <th className="num">L</th>
              <th className="num">S</th>
              <th className="num">Uplift D / L / S</th>
              <th className="num">All loaded D / L / S</th>
            </tr>
          </thead>
          <tbody>
            {r.footings.map((f) => (
              <tr key={f.id}>
                <td>
                  {f.label} <span className="muted small">{f.kind === 'pad' ? 'pad under' : 'strip under'} {f.underLabel}</span>
                </td>
                <td className="num">{f3(f.down.D)}</td>
                <td className="num">{f3(f.down.L)}</td>
                <td className="num">{f3(f.down.S)}</td>
                <td className="num">
                  {f3(f.up.D)} / {f3(f.up.L)} / {f3(f.up.S)}
                </td>
                <td className="num">
                  {f3(f.eq.D)} / {f3(f.eq.L)} / {f3(f.eq.S)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">Specified (unfactored). Design columns: envelope of framing and patterns. Snow: Part 4 before Is; Part 9 no Is. Footings are reported only, not designed.</p>
    </section>
  );
}

function Anchorages({ r }: { r: LoadPathResult }) {
  if (!r.anchorage.length) return null;
  return (
    <section className="panel" data-testid="anchorage">
      <h2>Anchorage required ({r.anchorage.length})</h2>
      <ul className="small items">
        {r.anchorage.map((a) => (
          <li key={a.at}>
            <span className="badge fail">ANCHORAGE</span> {a.at}: {a.force.toFixed(3)} kN uplift under {a.combination} (0.9 on resisting dead, 1.25 on causing dead).
            <div className="muted">{a.chain.join(' · ')}</div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Equilibrium({ r }: { r: LoadPathResult }) {
  return (
    <section className="panel">
      <h2>Whole-model equilibrium (all loaded, simple framing)</h2>
      <table className="small" data-testid="equilibrium">
        <thead>
          <tr>
            <th>Type</th>
            <th className="num">Applied (kN)</th>
            <th className="num">Foundation (kN)</th>
            <th>Check</th>
          </tr>
        </thead>
        <tbody>
          {r.equilibrium.map((e) => (
            <tr key={e.pattern}>
              <td>{e.pattern}</td>
              <td className="num">{f3(e.applied)}</td>
              <td className="num">{f3(e.foundation)}</td>
              <td>{e.ok ? <span className="ok">✓ within 0.01 %</span> : <span className="blocked">✗ does not balance: some load is not reaching a footing</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function OpenItems({ r }: { r: LoadPathResult }) {
  const d = useDistribution();
  void d;
  return (
    <section className="panel">
      <h2>Open items ({r.openItems.length})</h2>
      <ul className="small items" data-testid="analysis-open-items">
        {r.openItems.map((o) => (
          <li key={o}>{o}</li>
        ))}
      </ul>
      <p className="muted small">A report cannot be marked final while any open item remains or any result uses an unverified code value (Milestone 5).</p>
    </section>
  );
}
