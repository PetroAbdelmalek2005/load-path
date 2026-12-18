import { useEffect, useMemo, useState } from 'react';
import { tables, useActiveLevelId, useDistribution, useModel, useUI, type LoadTool } from '../state';
import { sortedLevels } from '../../model/geometry';
import { PlanView } from '../model/PlanView';
import { Viewer3D } from '../model/Viewer3D';
import { NumField, SourcedField } from './fields';
import { QtyField } from './QtyField';
import { LengthField } from '../model/LengthField';
import { OCCUPANCIES, municipalities } from '../../model/loadValues';
import { loadBasis, type LoadResult } from '../../model/distribute';
import { TEMPLATES, applyTemplate, type Rect, type TemplateValues } from '../../model/templates';
import { applyGable } from '../../model/roof';
import { blankSourced } from '../../model/edits';
import type { Load, Pattern, Project, Pt, RidgeType, SectionRef, Surface } from '../../model/types';
import { buildCodeValues } from '../../model/codeValues';

const cv = buildCodeValues();
const SPECIES = Object.keys(cv.strengths.value);
const SIZES = Object.keys(tables.depths);
const PATTERN_NAME: Record<Pattern, string> = { D: 'Dead', L: 'Live', S: 'Snow' };

const TOOLS: { key: LoadTool; label: string; hint: string }[] = [
  { key: 'select', label: 'Select', hint: 'Click a load to edit it, or a surface to set its loads.' },
  { key: 'area', label: 'Area (whole surface)', hint: 'Click inside a surface: a uniform load over all of it.' },
  { key: 'patch', label: 'Patch', hint: 'Click corners (typed lengths work); click the first corner or press Enter to close.' },
  { key: 'line', label: 'Line', hint: 'Click two points. On a member (both ends on it) or on a surface.' },
  { key: 'point', label: 'Point', hint: 'Click on a member or inside a surface.' },
  { key: 'moment', label: 'Moment', hint: 'Click on a beam.' },
  { key: 'arrow', label: 'Varying direction', hint: 'Select an area load, then click the q1 side and the q2 side.' },
];

export function LoadsPage() {
  const project = useModel((s) => s.project);
  const { past, future, undo, redo, apply } = useModel((s) => s);
  const ui = useUI();
  const levelId = useActiveLevelId();
  const dist = useDistribution();
  const levels = sortedLevels(project).reverse();
  const selLoad = project.loads.find((l) => l.id === ui.selectedLoadId) ?? null;
  const selSurface = project.elements.find((e): e is Surface => e.id === ui.selectedId && e.kind === 'surface') ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && ui.selectedLoadId) {
        e.preventDefault();
        const id = ui.selectedLoadId;
        apply('Delete load', (d) => void (d.loads = d.loads.filter((l) => l.id !== id)), { geometry: false });
        ui.set({ selectedLoadId: null });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const levelResults = dist.loads.filter((r) => {
    const l = project.loads.find((x) => x.id === r.loadId);
    if (l) return l.levelId === levelId;
    const g = dist.generated.find((x) => x.load.id === r.loadId);
    if (g) return g.load.levelId === levelId;
    const m = project.elements.find((e) => `sw:${e.id}` === r.loadId);
    return m?.levelId === levelId;
  });
  const surfInfo = dist.surfaces.filter((s) => project.elements.find((e) => e.id === s.surfaceId)?.levelId === levelId);
  const issues = [...surfInfo.flatMap((s) => s.errors.map((x) => ({ x, err: true }))), ...surfInfo.flatMap((s) => s.warnings.filter((w) => !s.errors.includes(w)).map((x) => ({ x, err: false })))];

  return (
    <main className="model">
      <div className="model-bar">
        <label className="f inline">
          Level
          <select data-testid="level-select" value={levelId} onChange={(e) => ui.set({ levelId: e.target.value, selectedId: null, selectedLoadId: null })}>
            {levels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({(l.elevation / 1000).toFixed(3)} m)
              </option>
            ))}
          </select>
        </label>
        <label className="f inline">
          New loads are
          <select data-testid="load-pattern" value={ui.loadPattern} onChange={(e) => ui.set({ loadPattern: e.target.value as Pattern })}>
            <option value="D">Dead (D)</option>
            <option value="L">Live (L)</option>
            <option value="S">Snow (S)</option>
          </select>
        </label>
        <div className="seg">
          <button className={ui.view === 'plan' ? 'on' : ''} onClick={() => ui.set({ view: 'plan' })} data-testid="view-plan">
            Plan
          </button>
          <button className={ui.view === '3d' ? 'on' : ''} onClick={() => ui.set({ view: '3d' })} data-testid="view-3d">
            3D
          </button>
        </div>
        {(['D', 'L', 'S'] as const).map((p) => (
          <label key={p} className={`check pat pat-${p}`}>
            <input type="checkbox" checked={ui.showPatterns[p]} onChange={(e) => ui.set({ showPatterns: { ...ui.showPatterns, [p]: e.target.checked } })} /> {PATTERN_NAME[p]}
          </label>
        ))}
        <button onClick={undo} disabled={!past.length}>
          Undo
        </button>
        <button onClick={redo} disabled={!future.length}>
          Redo
        </button>
      </div>
      <div className="model-grid">
        <div className="tools" role="toolbar" aria-label="Load tools">
          {TOOLS.map((t) => (
            <button key={t.key} className={ui.loadTool === t.key ? 'on' : ''} onClick={() => ui.set({ loadTool: t.key })} title={t.hint} data-testid={`ltool-${t.key}`}>
              {t.label}
            </button>
          ))}
          <p className="muted small">{TOOLS.find((t) => t.key === ui.loadTool)?.hint}</p>
          <p className="muted small">Loads are specified (unfactored). Down is positive. Snow is entered before Is.</p>
        </div>
        <div className="canvas">{ui.view === 'plan' ? <PlanView readOnly={false} mode="loads" /> : <Viewer3D showLoads />}</div>
        <aside className="side">
          {selLoad && <LoadEditor load={selLoad} result={dist.loads.find((r) => r.loadId === selLoad.id) ?? null} project={project} />}
          {!selLoad && selSurface && <SurfaceLoads s={selSurface} />}
          {!selLoad && !selSurface && (
            <section className="panel">
              <h2>Loads</h2>
              <p className="muted">Pick a tool to add a load, or select a surface to set its occupancy, dead load and roof data.</p>
            </section>
          )}
          {issues.length > 0 && (
            <section className="panel">
              <h2>Warnings ({issues.length})</h2>
              <ul className="small items" data-testid="load-warnings">
                {issues.map((i) => (
                  <li key={i.x} className={i.err ? 'blocked' : ''}>
                    {i.x}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <LoadList results={levelResults} />
          <Templates levelId={levelId} />
          <ProjectLoads />
        </aside>
      </div>
    </main>
  );
}

function fmt(v: number, d = 3) {
  return Number.isFinite(v) ? (Math.round(v * 10 ** d) / 10 ** d).toString() : '—';
}

function LoadList({ results }: { results: LoadResult[] }) {
  const ui = useUI();
  const project = useModel((s) => s.project);
  const memberLabel = (id: string) => project.elements.find((e) => e.id === id)?.label ?? id;
  return (
    <section className="panel">
      <h2>Loads on this level ({results.length})</h2>
      <ul className="loadlist" data-testid="load-list">
        {results.map((r) => {
          const manual = project.loads.some((l) => l.id === r.loadId);
          const reach = [...new Set(r.items.filter((i) => !i.view).map((i) => memberLabel(i.memberId)))];
          return (
            <li key={r.loadId} className={ui.selectedLoadId === r.loadId ? 'on' : ''}>
              <button className="link" disabled={!manual} onClick={() => ui.set({ selectedLoadId: r.loadId, selectedId: null })}>
                <span className={`tag ${r.pattern}`}>{r.pattern}</span> {r.label}
              </button>
              {r.generated && <span className="muted small"> generated</span>}
              {r.needsReview && <span className="badge assumed">NEEDS REVIEW</span>}
              {r.unverified.length > 0 && !r.blocked && <span className="badge unv" title={r.unverified.join('\n')}>UNVERIFIED</span>}
              {r.blocked ? (
                <div className="blocked small">Blocked: {r.blocked}</div>
              ) : (
                <div className="small muted">
                  {fmt(r.applied.F, 2)} kN → {reach.length ? reach.join(', ') : 'no member'}
                  {r.check && (r.check.ok ? <span className="ok"> ✓ check</span> : <span className="blocked"> ✗ check failed</span>)}
                </div>
              )}
              {r.warnings.map((w) => (
                <div key={w} className="small warn">
                  {w}
                </div>
              ))}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function LoadEditor({ load, result, project }: { load: Load; result: LoadResult | null; project: Project }) {
  const apply = useModel((s) => s.apply);
  const ui = useUI();
  const bu = project.defaults.bareUnit;
  const upd = (patch: Partial<Load>, label = 'Edit load') =>
    apply(label, (d) => {
      const l = d.loads.find((x) => x.id === load.id);
      if (l) Object.assign(l, patch);
    }, { geometry: false });
  const targetId = load.shape === 'area' ? load.surfaceId : load.shape === 'moment' ? load.memberId : (load.memberId ?? load.surfaceId ?? '');
  const target = project.elements.find((e) => e.id === targetId);
  return (
    <section className="panel" data-testid="load-editor">
      <h2>
        <span className={`tag ${load.pattern}`}>{load.pattern}</span> {load.label} <span className={`badge ${load.status === 'verified' ? 'pass' : 'assumed'}`}>{load.status.toUpperCase()}</span>
      </h2>
      {result?.needsReview && (
        <div className="warn">
          The geometry this load uses has changed. Check the load, then{' '}
          <button className="link" onClick={() => upd({ reviewedBasis: loadBasis(project, load) }, 'Mark load reviewed')}>
            mark it reviewed
          </button>
          .
        </div>
      )}
      <div className="grid2">
        <label className="f">
          Label
          <input value={load.label} onChange={(e) => upd({ label: e.target.value })} />
        </label>
        <label className="f">
          Type
          <select value={load.pattern} onChange={(e) => upd({ pattern: e.target.value as Pattern })}>
            <option value="D">Dead</option>
            <option value="L">Live</option>
            <option value="S">Snow (before Is)</option>
          </select>
        </label>
      </div>
      <p className="small muted">
        On {target ? `${target.label} (${target.kind})` : 'missing element'} · source: {load.source.kind}
        {load.source.ref ? ` (${load.source.ref})` : ''}
      </p>
      {load.shape === 'area' && (
        <>
          <div className="grid2">
            <QtyField label="q1" kind="pressure" value={load.q1} onCommit={(v) => upd({ q1: v })} testId="q1" />
            <QtyField label="q2 (blank = uniform)" kind="pressure" value={load.q2} onCommit={(v) => upd({ q2: v })} testId="q2" />
          </div>
          {load.q2 !== null && (
            <div className="grid2">
              <NumField label="Direction q1 → q2 (° from east)" units="°" value={load.varyDirection} onCommit={(v) => upd({ varyDirection: v })} />
              <button style={{ alignSelf: 'end' }} onClick={() => ui.set({ loadTool: 'arrow', view: 'plan' })}>
                Draw direction arrow
              </button>
            </div>
          )}
          <p className="small muted">{load.polygon ? `Patch, ${load.polygon.length} corners.` : 'Whole surface.'}</p>
        </>
      )}
      {load.shape === 'line' && (
        <>
          {load.memberId && (
            <div className="grid2">
              <LengthField label="x1 along member" value={load.x1} bareUnit={bu} onCommit={(v) => v !== null && upd({ x1: v })} />
              <LengthField label="x2 along member" value={load.x2} bareUnit={bu} onCommit={(v) => v !== null && upd({ x2: v })} />
            </div>
          )}
          <div className="grid2">
            <QtyField label="w1" kind="line" value={load.w1} onCommit={(v) => upd({ w1: v, ...(load.w2 === null || load.w2 === load.w1 ? { w2: v } : {}) })} testId="w1" />
            <QtyField label="w2" kind="line" value={load.w2} onCommit={(v) => upd({ w2: v })} testId="w2" />
          </div>
          {load.surfaceId && (
            <div className="grid2">
              <label className="f">
                If parallel to the joists
                <select data-testid="parallel" value={load.parallel?.option ?? ''} onChange={(e) => upd({ parallel: e.target.value ? { option: e.target.value as 'one-joist', n: load.parallel?.n ?? 2 } : null })}>
                  <option value="">Not chosen (required)</option>
                  <option value="one-joist">On one joist</option>
                  <option value="doubled-joist">On a doubled joist</option>
                  <option value="spread">Spread over n joists</option>
                </select>
              </label>
              {load.parallel?.option === 'spread' && <NumField label="n joists" units="-" step="1" value={load.parallel.n} onCommit={(v) => upd({ parallel: { option: 'spread', n: Math.max(1, Math.round(v ?? 2)) } })} />}
              <label className="f">
                If across the joists
                <select value={load.across} onChange={(e) => upd({ across: e.target.value as 'joist-points' })}>
                  <option value="joist-points">Point load on each joist (P = w × spacing)</option>
                  <option value="smeared">Line load on the joist system</option>
                </select>
              </label>
            </div>
          )}
        </>
      )}
      {load.shape === 'point' && (
        <>
          <QtyField label="P (down +)" kind="force" value={load.P} onCommit={(v) => upd({ P: v })} testId="P" />
          {load.memberId && <LengthField label="x along member" value={load.x} bareUnit={bu} onCommit={(v) => v !== null && upd({ x: v })} />}
          {load.at && <p className="small muted">At ({(load.at.x / 1000).toFixed(3)}, {(load.at.y / 1000).toFixed(3)}) m. Split to the neighbouring members by the lever rule (assumed).</p>}
        </>
      )}
      {load.shape === 'moment' && (
        <>
          <QtyField label="M (counter-clockwise +)" kind="moment" value={load.M} onCommit={(v) => upd({ M: v })} testId="M" />
          <LengthField label="x along member" value={load.x} bareUnit={bu} onCommit={(v) => v !== null && upd({ x: v })} />
        </>
      )}
      <label className="f" style={{ marginTop: 6 }}>
        Notes
        <textarea rows={2} value={load.notes} onChange={(e) => upd({ notes: e.target.value })} />
      </label>
      {result && (
        <div className="small" style={{ marginTop: 6 }}>
          {result.blocked ? (
            <div className="blocked">Blocked: {result.blocked}</div>
          ) : (
            <>
              <div>
                Applied {fmt(result.applied.F, 3)} kN; reaches{' '}
                {[...new Set(result.items.filter((i) => !i.view).map((i) => project.elements.find((e) => e.id === i.memberId)?.label))].join(', ') || 'no member'}.
              </div>
              {result.check && (
                <div className={result.check.ok ? 'ok' : 'blocked'}>
                  Check: force {(result.check.forceErr * 100).toFixed(4)} %, moment {(result.check.momentErr * 100).toFixed(4)} % (limit 0.01 %
                  {result.check.allowance ? `; ${result.check.allowance}` : ''})
                </div>
              )}
            </>
          )}
        </div>
      )}
      <div className="btnrow" style={{ marginTop: 8 }}>
        {load.status === 'assumed' ? <button onClick={() => upd({ status: 'verified' }, 'Verify load')}>Mark verified</button> : <button onClick={() => upd({ status: 'assumed' }, 'Unverify load')}>Mark assumed</button>}
        <button
          className="danger"
          onClick={() => {
            apply('Delete load', (d) => void (d.loads = d.loads.filter((l) => l.id !== load.id)), { geometry: false });
            ui.set({ selectedLoadId: null });
          }}
        >
          Delete load
        </button>
      </div>
    </section>
  );
}

function SurfaceLoads({ s }: { s: Surface }) {
  const apply = useModel((st) => st.apply);
  const upd = (patch: Partial<Surface>, geometry = false) =>
    apply('Edit surface loads', (d) => {
      const x = d.elements.find((e) => e.id === s.id);
      if (x) Object.assign(x, patch);
    }, { geometry });
  const [gable, setGable] = useState<{ ridgeType: RidgeType | null; rafter: SectionRef; spacing: number | null; ridgeBeam: SectionRef }>({
    ridgeType: s.ridgeType,
    rafter: { species: SPECIES[0]!, size: '2x8', plies: 1 },
    spacing: null,
    ridgeBeam: { species: SPECIES[0]!, size: '2x12', plies: 3 },
  });
  const [err, setErr] = useState<string | null>(null);
  return (
    <section className="panel" data-testid="surface-loads">
      <h2>
        {s.label} <span className="muted small">{s.role} surface</span>
      </h2>
      {s.role === 'floor' && (
        <label className="f">
          Occupancy (live load from code-values.json)
          <select data-testid="occupancy" value={s.occupancy ?? ''} onChange={(e) => upd({ occupancy: e.target.value || null })}>
            <option value="">Not set</option>
            {OCCUPANCIES.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="f" style={{ marginTop: 6 }}>
        Framing over interior supports ({s.role === 'roof' ? 'rafters' : 'joists'})
        <select data-testid="framing" value={s.framing ?? 'envelope'} onChange={(e) => upd({ framing: e.target.value as 'simple' | 'continuous' | 'envelope' })}>
          <option value="envelope">Envelope of simple and continuous (default)</option>
          <option value="simple">Simple: stop at interior supports</option>
          <option value="continuous">Continuous over interior supports</option>
        </select>
      </label>
      <label className="check" style={{ marginTop: 6 }}>
        <input type="checkbox" checked={s.deadOverride !== null} onChange={(e) => upd({ deadOverride: e.target.checked ? blankSourced() : null })} /> Override the project {s.role} dead load
      </label>
      {s.deadOverride && (
        <SourcedField testId="dead-override" label={s.role === 'floor' ? 'Dead load (includes framing)' : 'Dead load per sloped area'} units="kPa" value={s.deadOverride} onChange={(v) => upd({ deadOverride: v })} />
      )}
      {s.role === 'roof' && (
        <>
          <div className="grid2">
            <label className="f">
              Snow factor Cb rule set
              <select data-testid="cb-rule" value={s.snowCbRule ?? ''} onChange={(e) => upd({ snowCbRule: (e.target.value || null) as Surface['snowCbRule'] })}>
                <option value="">Not chosen (snow blocked)</option>
                <option value="part4">Part 4 basic</option>
                <option value="part9">Part 9</option>
              </select>
            </label>
            <label className="check" style={{ alignSelf: 'end' }}>
              <input type="checkbox" checked={s.slippery} onChange={(e) => upd({ slippery: e.target.checked })} /> Slippery roof (Cs rule for slippery roofs)
            </label>
            <NumField label="Pitch" units="°" value={s.pitch} onCommit={(v) => upd({ pitch: v ?? 0 }, true)} />
            <NumField label="Ridge direction (° from east)" units="°" value={s.ridgeDirection} onCommit={(v) => upd({ ridgeDirection: v ?? 0 }, true)} />
          </div>
          <p className="warn small">Thrust not checked. Rafters carry gravity loads on horizontal projection only.</p>
          <h3>Gable roof template</h3>
          <div className="grid2">
            <label className="f">
              Ridge type (no default)
              <select data-testid="ridge-type" value={gable.ridgeType ?? ''} onChange={(e) => setGable({ ...gable, ridgeType: (e.target.value || null) as RidgeType | null })}>
                <option value="">Choose…</option>
                <option value="ridge-beam">Structural ridge beam</option>
                <option value="ridge-board-ties">Ridge board with ceiling joists or rafter ties</option>
                <option value="ridge-board-no-ties">Ridge board, no ties (error)</option>
              </select>
            </label>
            <LengthField label="Rafter spacing" value={gable.spacing} bareUnit="mm" onCommit={(v) => setGable({ ...gable, spacing: v })} />
            <SectionPick label="Rafter" value={gable.rafter} onChange={(v) => setGable({ ...gable, rafter: v })} />
            {gable.ridgeType === 'ridge-beam' && <SectionPick label="Ridge beam" value={gable.ridgeBeam} onChange={(v) => setGable({ ...gable, ridgeBeam: v })} />}
          </div>
          <button
            onClick={() => {
              try {
                apply('Gable roof', (d) => applyGable(d, s.id, gable));
                setErr(null);
              } catch (e) {
                setErr((e as Error).message);
              }
            }}
          >
            Create rafters
          </button>
          {err && <p className="error small">{err}</p>}
        </>
      )}
      <p className="muted small">Span direction {s.spanDirection}°{s.joistSize ? `, joists ${s.joistSize}` : ''}{s.joistSpacing ? ` at ${s.joistSpacing} mm` : ', joist spacing not set'}. Edit geometry in the Model workspace.</p>
    </section>
  );
}

function SectionPick({ label, value, onChange }: { label: string; value: SectionRef; onChange: (v: SectionRef) => void }) {
  return (
    <label className="f">
      {label}
      <span className="lenrow">
        <select value={value.plies} onChange={(e) => onChange({ ...value, plies: Number(e.target.value) })} aria-label={`${label} plies`}>
          {[1, 2, 3, 4].map((n) => (
            <option key={n} value={n}>
              {n}-ply
            </option>
          ))}
        </select>
        <select value={value.size} onChange={(e) => onChange({ ...value, size: e.target.value })} aria-label={`${label} size`}>
          {SIZES.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </span>
    </label>
  );
}

function ProjectLoads() {
  const ls = useModel((s) => s.project.loadSettings);
  const apply = useModel((s) => s.apply);
  const set = (patch: Partial<Project['loadSettings']>) => apply('Edit project loads', (d) => void Object.assign(d.loadSettings, patch), { geometry: false });
  const munis = useMemo(() => Object.keys(municipalities()), []);
  return (
    <section className="panel" data-testid="project-loads">
      <h2>Project loads</h2>
      <SourcedField label="Floor dead load (includes framing)" units="kPa" value={ls.deadFloor} onChange={(v) => set({ deadFloor: v })} hint="Includes framing: joists, subfloor and finishes. No joist self-weight is added on top." testId="dead-floor" />
      <SourcedField label="Roof dead load (per sloped area)" units="kPa" value={ls.deadRoof} onChange={(v) => set({ deadRoof: v })} hint="Converted to horizontal projection by the roof pitch." testId="dead-roof" />
      <SourcedField testId="dead-wall" label="Wall dead load (per m² of wall)" units="kPa" value={ls.deadWall} onChange={(v) => set({ deadWall: v })} />
      <h3>Climate</h3>
      <label className="f">
        Municipality (code-values.json table)
        <select data-testid="climate-city" value={ls.municipality ?? ''} onChange={(e) => set({ municipality: e.target.value || null })}>
          <option value="">{munis.length ? 'Not chosen' : 'Table is empty: use a project override'}</option>
          {munis.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={ls.climateOverride !== null} onChange={(e) => set({ climateOverride: e.target.checked ? { Ss: blankSourced(), Sr: blankSourced() } : null })} /> Project override of Ss and Sr
      </label>
      {ls.climateOverride && (
        <>
          <SourcedField testId="climate-ss" label="Ss" units="kPa" value={ls.climateOverride.Ss} onChange={(v) => set({ climateOverride: { ...ls.climateOverride!, Ss: v } })} hint="Source: OBC SB-1 table and edition." />
          <SourcedField testId="climate-sr" label="Sr" units="kPa" value={ls.climateOverride.Sr} onChange={(v) => set({ climateOverride: { ...ls.climateOverride!, Sr: v } })} />
        </>
      )}
    </section>
  );
}

function Templates({ levelId }: { levelId: string }) {
  const project = useModel((s) => s.project);
  const apply = useModel((s) => s.apply);
  const ui = useUI();
  const [key, setKey] = useState('');
  const [vals, setVals] = useState<TemplateValues>({});
  const [surfaceId, setSurfaceId] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const t = TEMPLATES.find((x) => x.key === key);
  const surfaces = project.elements.filter((e): e is Surface => e.kind === 'surface' && e.levelId === levelId);
  const rectOf = (k: string) => (vals[k] as Rect | undefined) ?? { x: NaN, y: NaN, width: NaN, depth: NaN };
  const ptsText = (k: string) => ((vals[`${k}_text`] as string | undefined) ?? '');
  const parsePts = (txt: string): Pt[] =>
    txt
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const [x, y] = s.split(',').map((v) => Number(v.trim()) * 1000);
        return { x: x!, y: y! };
      });
  return (
    <section className="panel" data-testid="templates">
      <h2>Templates</h2>
      <label className="f">
        Template
        <select data-testid="template" value={key} onChange={(e) => { setKey(e.target.value); setVals({}); setErr(null); }}>
          <option value="">Choose…</option>
          {TEMPLATES.map((x) => (
            <option key={x.key} value={x.key}>
              {x.title}
            </option>
          ))}
        </select>
      </label>
      {t && (
        <>
          <p className="muted small">Creates: {t.creates}. Enter every value; there are no defaults.</p>
          <label className="f">
            On surface
            <select data-testid="template-surface" value={surfaceId} onChange={(e) => setSurfaceId(e.target.value)}>
              <option value="">Choose…</option>
              {surfaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({s.role})
                </option>
              ))}
            </select>
          </label>
          {t.inputs.map((i) => {
            if (i.kind === 'kN' || i.kind === 'kPa' || i.kind === 'kN/m') return <QtyField key={i.key} label={i.label} kind={i.kind === 'kN' ? 'force' : i.kind === 'kPa' ? 'pressure' : 'line'} value={(vals[i.key] as number | undefined) ?? null} onCommit={(v) => setVals({ ...vals, [i.key]: v })} testId={`t-${i.key}`} />;
            if (i.kind === 'length') return <LengthField key={i.key} label={i.label} value={(vals[i.key] as number | undefined) ?? null} bareUnit={project.defaults.bareUnit} onCommit={(v) => setVals({ ...vals, [i.key]: v })} />;
            if (i.kind === 'pattern')
              return (
                <label key={i.key} className="f">
                  {i.label}
                  <select value={(vals.pattern as string) ?? ''} onChange={(e) => setVals({ ...vals, pattern: e.target.value || null })}>
                    <option value="">Choose…</option>
                    <option value="D">Dead</option>
                    <option value="L">Live</option>
                  </select>
                </label>
              );
            if (i.kind === 'rect') {
              const r = rectOf(i.key);
              const setR = (k: keyof Rect, v: number | null) => setVals({ ...vals, [i.key]: { ...r, [k]: v ?? NaN } });
              return (
                <div key={i.key} className="grid2">
                  {(['x', 'y', 'width', 'depth'] as const).map((k) => (
                    <LengthField key={k} label={`${i.label} ${k === 'x' || k === 'y' ? `corner ${k}` : k}`} value={Number.isFinite(r[k]) ? r[k] : null} bareUnit={project.defaults.bareUnit} onCommit={(v) => setR(k, v)} />
                  ))}
                </div>
              );
            }
            if (i.kind === 'points')
              return (
                <label key={i.key} className="f">
                  {i.label} (x,y in m; separate with ;)
                  <input value={ptsText(i.key)} placeholder="1.2,0.8; 2.4,0.8; 1.8,1.6" onChange={(e) => setVals({ ...vals, [`${i.key}_text`]: e.target.value, [i.key]: parsePts(e.target.value) })} />
                </label>
              );
            if (i.kind === 'line')
              return (
                <label key={i.key} className="f">
                  {i.label} (x1,y1; x2,y2 in m)
                  <input value={ptsText(i.key)} placeholder="0.5,1.0; 3.5,1.0" onChange={(e) => {
                    const pts = parsePts(e.target.value);
                    setVals({ ...vals, [`${i.key}_text`]: e.target.value, [i.key]: pts.length === 2 ? { a: pts[0]!, b: pts[1]! } : null });
                  }} />
                </label>
              );
            return null;
          })}
          <button
            className="primary"
            data-testid="apply-template"
            onClick={() => {
              try {
                const clean: TemplateValues = Object.fromEntries(Object.entries(vals).filter(([k]) => !k.endsWith('_text')));
                for (const i of t.inputs) if (i.kind === 'rect') { const r = clean[i.key] as Rect | undefined; if (!r || ![r.x, r.y, r.width, r.depth].every(Number.isFinite)) clean[i.key] = null; }
                const loads = applyTemplate(project, t.key, clean, { levelId, surfaceId: surfaceId || null });
                apply(`Template: ${t.title}`, (d) => void d.loads.push(...loads), { geometry: false });
                ui.set({ selectedLoadId: loads[0]?.id ?? null });
                setErr(null);
              } catch (e) {
                setErr((e as Error).message);
              }
            }}
          >
            Add {t.title.toLowerCase()}
          </button>
          {err && <p className="error small">{err}</p>}
        </>
      )}
    </section>
  );
}
