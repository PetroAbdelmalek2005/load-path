// Analyze workspace (Milestone 4): load path, member checks, footing reactions, anchorage and open items.
import { useMemo, useState } from 'react';
import { tables, useModel, useUI } from '../state';
import { analyze, type Analysis, type MemberAnalysis, type PathItem } from '../../model/loadPath';
import { Viewer3D, type AnalysisOverlay } from '../model/Viewer3D';

const COLOR = { g: '#2e9e5b', a: '#e0a100', r: '#d9534f', grey: '#9aa0a6' };
/** Utilisation colour: green below 0.8, amber 0.8 to 1.0, red above 1.0, grey when not checked or blocked. */
export function ratioColor(m: MemberAnalysis): string {
  if (m.status !== 'checked' || m.ratio === null) return COLOR.grey;
  if (m.ratio > 1 + 1e-9 || m.pass === false) return COLOR.r;
  if (m.ratio >= 0.8) return COLOR.a;
  return COLOR.g;
}
const cls = (r: number | null) => (r === null ? '' : r > 1 + 1e-9 ? 'r' : r >= 0.8 ? 'a' : 'g');
/** Three decimals, never rounded so that a failure hides: 1.0004 shows as 1.001. */
export const fmtRatio = (r: number | null) => (r === null ? '—' : (Math.ceil(r * 1000 - 1e-9) / 1000).toFixed(3));
const close = (r: number | null) => r !== null && r >= 0.95 && r <= 1.05;
const kN = (v: number) => v.toFixed(3);
const force = (it: PathItem) => (it.shape === 'point' ? it.P : it.shape === 'line' ? (((it.w1 + it.w2) / 2) * (it.x2 - it.x1)) / 1000 : 0);

export function AnalyzePage() {
  const project = useModel((s) => s.project);
  const gate = useModel((s) => s.gate);
  const selectedId = useUI((s) => s.selectedId);
  const setUI = useUI((s) => s.set);
  const [loadId, setLoadId] = useState<string | null>(null);
  const [tab, setTab] = useState<'members' | 'footings' | 'anchorage' | 'open'>('members');
  const a: Analysis = useMemo(() => analyze(project, gate, tables), [project, gate]);

  const overlay: AnalysisOverlay | undefined = useMemo(() => {
    if (a.locked) return undefined;
    const colors: Record<string, string> = {};
    for (const m of a.members) colors[m.id] = ratioColor(m);
    const lit = loadId ? new Set(a.pathByLoad[loadId] ?? []) : selectedId ? new Set(a.pathByMember[selectedId] ?? [selectedId]) : null;
    const unverified = new Set(a.members.filter((m) => m.unverified.length).map((m) => m.id));
    return { colors, lit, unverified, footings: a.footings.map((f) => f.footing), onPick: (id) => { setLoadId(null); setUI({ selectedId: id }); } };
  }, [a, loadId, selectedId, setUI]);

  if (a.locked)
    return (
      <main className="placeholder">
        <section className="panel" data-testid="analysis-locked">
          <h2>Analyze</h2>
          <p className="blocked">Analysis locked: confirm the model.</p>
          <p className="small muted">Go to Model and click "Confirm model". Any geometry change locks the analysis again.</p>
        </section>
      </main>
    );

  const sel = a.members.find((m) => m.id === selectedId) ?? null;
  const selFooting = a.footings.find((f) => f.footing.id === selectedId) ?? null;
  const sorted = [...a.members].sort((x, y) => (y.ratio ?? -1) - (x.ratio ?? -1));
  const loadList = Object.entries(a.sources).sort((x, y) => x[1].localeCompare(y[1]));

  return (
    <main className="analyze" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(360px, 1fr)', gap: 12, padding: 12 }}>
      <section>
        <div className="panel" style={{ marginBottom: 8 }}>
          <label className="f">
            Show the path of a load
            <select data-testid="path-load" value={loadId ?? ''} onChange={(e) => { setLoadId(e.target.value || null); setUI({ selectedId: null }); }}>
              <option value="">None (click a member to see its path down)</option>
              {loadList.map(([id, lbl]) => (
                <option key={id} value={id}>{lbl}</option>
              ))}
            </select>
          </label>
          <div className="small muted" style={{ marginTop: 4 }}>
            <span style={{ color: COLOR.g }}>■</span> below 0.8 · <span style={{ color: COLOR.a }}>■</span> 0.8 to 1.0 · <span style={{ color: COLOR.r }}>■</span> above 1.0 · <span style={{ color: COLOR.grey }}>■</span> not checked or blocked · <span style={{ color: '#c77700' }}>□</span> outline: uses an UNVERIFIED value
          </div>
        </div>
        <Viewer3D overlay={overlay} />
        {loadId && <PathList a={a} loadId={loadId} />}
      </section>
      <section>
        {a.errors.length > 0 && (
          <div className="panel" data-testid="analysis-errors">
            <h3 className="blocked">The analysis is blocked</h3>
            <ul>{a.errors.map((e, i) => <li key={i}>{e.message}</li>)}</ul>
          </div>
        )}
        {a.equilibrium && (
          <div className={`panel ${a.equilibrium.ok ? 'ok' : 'blocked'}`} data-testid="equilibrium">
            Equilibrium (Test N, all loads on, simple framing): applied D {kN(a.equilibrium.applied.D)} / L {kN(a.equilibrium.applied.L)} / S {kN(a.equilibrium.applied.S)} kN; footings D {kN(a.equilibrium.reactions.D)} / L {kN(a.equilibrium.reactions.L)} / S {kN(a.equilibrium.reactions.S)} kN. {a.equilibrium.ok ? '✓ within 0.01 %' : '✗ FAILED: do not use these results'}
          </div>
        )}
        <div className="ws-tabs" style={{ margin: '8px 0' }}>
          {(['members', 'footings', 'anchorage', 'open'] as const).map((k) => (
            <button key={k} className={`ws ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
              {k === 'members' ? 'Members' : k === 'footings' ? 'Footing reactions' : k === 'anchorage' ? `Anchorage (${a.connections.filter((c) => c.result?.uplift).length})` : `Open items (${a.openItems.length})`}
            </button>
          ))}
        </div>
        {tab === 'members' && (
          <table className="tbl" data-testid="member-table">
            <thead><tr><th>Member</th><th>Ratio</th><th>Governs</th></tr></thead>
            <tbody>
              {sorted.map((m) => (
                <tr key={m.id} className={m.id === selectedId ? 'sel' : ''} onClick={() => { setLoadId(null); setUI({ selectedId: m.id }); }} style={{ cursor: 'pointer' }}>
                  <td>{m.label} <span className="muted small">{m.kind}</span></td>
                  <td><span className={`ratio ${cls(m.ratio)}`}>{fmtRatio(m.ratio)}</span> {close(m.ratio) && <span className="badge assumed" title="Ratio between 0.95 and 1.05">CLOSE TO LIMIT</span>} {m.unverified.length > 0 && <span className="badge unv">UNVERIFIED</span>}</td>
                  <td className="small">{m.status === 'checked' ? m.governing : m.status === 'blocked' ? `Blocked: ${m.message}` : m.governing}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'footings' && <FootingTable a={a} onPick={(id) => setUI({ selectedId: id })} />}
        {tab === 'anchorage' && (
          <table className="tbl">
            <thead><tr><th>Connection</th><th>Net factored (kN)</th><th>Combination</th></tr></thead>
            <tbody>
              {a.connections.map((c, i) => (
                <tr key={i}>
                  <td>{c.label} {c.result?.uplift && <span className="badge fail">ANCHORAGE REQUIRED</span>}</td>
                  <td className="small">{c.result?.formula}</td>
                  <td className="small">{c.result?.combination}<div className="muted">{c.causes.map((x) => `${kN(x.value)} kN ${x.pattern}: ${x.chain}`).join('; ')}</div></td>
                </tr>
              ))}
              {a.connections.length === 0 && <tr><td colSpan={3} className="muted">No connection carries uplift.</td></tr>}
            </tbody>
          </table>
        )}
        {tab === 'open' && (
          <div className="panel">
            <ul>{a.openItems.map((o, i) => <li key={i}>{o}</li>)}</ul>
            {a.warnings.length > 0 && (<><h4>Warnings</h4><ul>{a.warnings.map((w, i) => <li key={i} className="warn">{w}</li>)}</ul></>)}
          </div>
        )}
        {sel && <MemberDetail m={sel} />}
        {selFooting && (
          <div className="panel">
            <h3>{selFooting.footing.label} <span className="muted small">{selFooting.footing.kind} footing (report only, not designed)</span></h3>
            <ul className="small">{selFooting.items.map((it, i) => <li key={i}>{it.pattern} {kN(force(it))} kN{it.noIs ? ' (Part 9 snow, no Is)' : ''}: {[...it.chain.map((h) => h.label + (h.note ? ` (${h.note})` : '')), selFooting.footing.label].join(' → ')}</li>)}</ul>
          </div>
        )}
      </section>
    </main>
  );
}

function FootingTable({ a, onPick }: { a: Analysis; onPick: (id: string) => void }) {
  return (
    <table className="tbl" data-testid="footing-table">
      <thead>
        <tr><th>Footing</th><th>Design D / L / S (kN)</th><th>Uplift L / S (kN)</th><th>All loaded D / L / S (kN)</th></tr>
      </thead>
      <tbody>
        {a.footings.map((f) => (
          <tr key={f.footing.id} onClick={() => onPick(f.footing.id)} style={{ cursor: 'pointer' }}>
            <td>{f.footing.label} <span className="muted small">under {f.footing.underId && a.members.find((m) => m.id === f.footing.underId)?.label}{f.length ? `, ${(f.length / 1000).toFixed(3)} m` : ''}</span></td>
            <td>{kN(f.design.D)} / {kN(f.design.L)} / {kN(f.design.S)}{f.length ? <div className="muted small">per m: {kN(f.design.D / (f.length / 1000))} / {kN(f.design.L / (f.length / 1000))} / {kN(f.design.S / (f.length / 1000))}</div> : null}</td>
            <td>{kN(f.design.Lup)} / {kN(f.design.Sup)}</td>
            <td>{kN(f.allLoaded.D)} / {kN(f.allLoaded.L)} / {kN(f.allLoaded.S)}</td>
          </tr>
        ))}
      </tbody>
      <caption className="small muted">Snow before Is. Design = per-support envelope of every live and snow pattern (conservative: the sum can exceed the load). All loaded = simple framing, every load on. Footings are reported only, not designed.</caption>
    </table>
  );
}

function PathList({ a, loadId }: { a: Analysis; loadId: string }) {
  const rows = a.footings.flatMap((f) => f.items.filter((it) => it.sourceId === loadId).map((it) => ({ f, it })));
  return (
    <div className="panel small" data-testid="path-list" style={{ marginTop: 8 }}>
      <h4>{a.sources[loadId]}: where it goes</h4>
      <ul>{rows.map(({ f, it }, i) => <li key={i}>{kN(force(it))} kN{it.uplift ? ' uplift' : ''}: {[...it.chain.map((h) => h.label + (h.note ? ` (${h.note})` : '')), f.footing.label].join(' → ')}</li>)}</ul>
    </div>
  );
}

function MemberDetail({ m }: { m: MemberAnalysis }) {
  const byCombo = m.beam?.byCombination ?? [];
  return (
    <div className="panel" data-testid="member-detail">
      <h3>{m.label} <span className={`ratio ${cls(m.ratio)}`}>{fmtRatio(m.ratio)}</span> {m.unverified.length > 0 && <span className="badge unv">UNVERIFIED</span>}</h3>
      <p>{m.governing}</p>
      {m.status === 'checked' && (
        <table className="tbl">
          <thead><tr><th>Check</th><th>Ratio</th><th>Combination and pattern</th></tr></thead>
          <tbody>
            {m.checks.map((c) => (
              <tr key={c.id}>
                <td>{c.label}</td>
                <td><span className={`ratio ${cls(c.ratio)}`}>{fmtRatio(c.ratio)}</span> {close(c.ratio) && <span className="badge assumed">CLOSE</span>} {c.status !== 'pass' && <span className={`badge ${c.status === 'fail' ? 'fail' : 'refused'}`}>{c.status.toUpperCase()}</span>}</td>
                <td className="small">{c.combination}{c.reverse ? ' (reverse loading)' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {byCombo.length > 0 && (
        <>
          <h4>Every combination (largest ratio over all patterns)</h4>
          <table className="tbl small">
            <thead><tr><th>Combination</th><th>Bending</th><th>Shear</th><th>Bearing</th></tr></thead>
            <tbody>{byCombo.map((c) => <tr key={c.name}><td>{c.name}</td><td>{fmtRatio(c.bending)}</td><td>{fmtRatio(c.shear)}</td><td>{fmtRatio(c.bearing)}</td></tr>)}</tbody>
          </table>
          <CompanionNote rows={byCombo.map((c) => ({ name: c.name, r: Math.max(c.bending ?? 0, c.shear) }))} />
        </>
      )}
      {m.plate.map((pl) => <p key={pl.supportId} className={`small ${pl.status === 'blocked' ? 'warn' : ''}`}>Plate bearing on {pl.supportId}: {pl.status === 'blocked' ? pl.message : `${fmtRatio(pl.ratio)}. ${pl.formula}`}</p>)}
      {m.bearing.length > 0 && <p className="small">Bearing lengths: {m.bearing.map((b) => `${b.label} ${b.length.toFixed(0)} mm (${b.source}${b.partial ? `, partial: footprint ${b.footprint.toFixed(0)} mm` : ''})`).join('; ')}</p>}
      {m.post && <p className="small">{m.post.resistance.formula} = {m.post.resistance.value.toFixed(2)} kN. Self-weight is in the D items.</p>}
      <h4>Loads on this member ({m.items.length})</h4>
      <ul className="small">{m.items.map((it, i) => <li key={i}>{it.pattern}{it.uplift ? ' uplift' : ''} {it.shape === 'line' ? `${it.w1.toFixed(3)}→${it.w2.toFixed(3)} kN/m from ${(it.x1 / 1000).toFixed(3)} to ${(it.x2 / 1000).toFixed(3)} m` : `${kN(force(it))} kN at ${(it.x / 1000).toFixed(3)} m`}: {it.chain.map((h) => h.label + (h.note ? ` (${h.note})` : '')).join(' → ')}</li>)}</ul>
      {[...m.warnings, ...m.assumed].length > 0 && <ul className="small warn">{[...m.warnings, ...m.assumed].map((w, i) => <li key={i}>{w}</li>)}</ul>}
      {m.unverified.length > 0 && <p className="small muted">Unverified inputs: {m.unverified.join(', ')}</p>}
    </div>
  );
}

/** One plain sentence when the top two combinations are within 2 %: the result then rests on the companion factors. */
function CompanionNote({ rows }: { rows: { name: string; r: number }[] }) {
  const s = [...rows].sort((x, y) => y.r - x.r);
  if (s.length < 2 || s[0]!.r <= 0) return null;
  const gap = s[0]!.r / Math.max(s[1]!.r, 1e-12) - 1;
  if (gap > 0.02) return null;
  return <p className="small warn">{s[0]!.name} beats {s[1]!.name} by only {(gap * 100).toFixed(1)} %. The governing case depends on the companion load factors in code-values.json (combinations).</p>;
}
