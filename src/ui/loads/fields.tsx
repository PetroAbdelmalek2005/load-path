import { useEffect, useId, useState } from 'react';
import type { Sourced } from '../../model/types';

/** Number input that allows blank (null). Commits on Enter or when leaving the field. */
export function NumField({ label, value, units, onCommit, testId, step = 'any' }: { label: string; value: number | null; units: string; onCommit: (v: number | null) => void; testId?: string; step?: string }) {
  const id = useId();
  const [text, setText] = useState(value === null ? '' : String(value));
  useEffect(() => setText(value === null ? '' : String(value)), [value]);
  const commit = () => {
    const t = text.trim();
    if (t === '') return onCommit(null);
    const v = Number(t);
    if (Number.isFinite(v)) onCommit(v);
    else setText(value === null ? '' : String(value));
  };
  return (
    <label className="f" htmlFor={id}>
      {label} ({units})
      <input id={id} data-testid={testId} type="number" step={step} value={text} placeholder="blank" onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
    </label>
  );
}

/** A value with its source and verified flag. Blank value blocks every result that uses it. */
export function SourcedField({ label, value, units, onChange, hint, testId }: { label: string; value: Sourced; units: string; onChange: (v: Sourced) => void; hint?: string; testId?: string }) {
  return (
    <div className="sourced">
      <div className="grid3">
        <NumField label={label} value={value.value} units={units} onCommit={(v) => onChange({ ...value, value: v, verified: v === null ? false : value.verified })} testId={testId} />
        <label className="f">
          Source
          <input value={value.source} placeholder="e.g. own takeoff, 2026-11" onChange={(e) => onChange({ ...value, source: e.target.value })} />
        </label>
        <label className="check" style={{ alignSelf: 'end' }}>
          <input type="checkbox" checked={value.verified} disabled={value.value === null} onChange={(e) => onChange({ ...value, verified: e.target.checked })} /> Verified
        </label>
      </div>
      {hint && <p className="muted small">{hint}</p>}
      {value.value === null && <p className="blocked small">Blank: results that use this are blocked.</p>}
    </div>
  );
}
