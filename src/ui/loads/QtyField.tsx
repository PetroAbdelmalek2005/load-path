import { useEffect, useId, useState } from 'react';
import { parseQty, type QtyKind } from '../../model/units';

const SI: Record<QtyKind, string> = { force: 'kN', pressure: 'kPa', line: 'kN/m', moment: 'kN·m' };
const ALT: Record<QtyKind, string> = { force: 'lb, kip', pressure: 'psf', line: 'plf, lb/ft', moment: 'lb-ft' };

/** Load value in SI or imperial. Blank allowed (null). Shows the SI value before it is accepted (Enter or ✓). */
export function QtyField({ label, kind, value, onCommit, testId }: { label: string; kind: QtyKind; value: number | null; onCommit: (v: number | null) => void; testId?: string }) {
  const id = useId();
  const shown = value === null ? '' : String(Math.round(value * 1e6) / 1e6);
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(shown);
  }, [shown, editing]);
  const dirty = editing && text !== shown;
  const parsed = text.trim() === '' ? null : parseQty(text, kind);
  const commit = () => {
    if (text.trim() === '') onCommit(null);
    else if (parsed?.ok) onCommit(parsed.mm);
    else return;
    setEditing(false);
  };
  return (
    <label className="f" htmlFor={id}>
      {label} ({SI[kind]}; {ALT[kind]} accepted)
      <span className="lenrow">
        <input
          id={id}
          data-testid={testId}
          value={text}
          placeholder="blank"
          onFocus={() => setEditing(true)}
          onChange={(e) => {
            setEditing(true);
            setText(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              setText(shown);
              setEditing(false);
            }
          }}
          onBlur={() => {
            if (!dirty) setEditing(false);
          }}
        />
        {dirty && (
          <button type="button" className="ok-btn" onClick={commit} disabled={!(parsed === null || parsed.ok)} title="Accept">
            ✓
          </button>
        )}
      </span>
      {dirty && <span className={`preview ${parsed && !parsed.ok ? 'bad' : ''}`} data-testid={testId ? `${testId}-preview` : undefined}>{parsed === null ? 'Empty: blank (blocks results)' : parsed.ok ? `${parsed.explain}. Press Enter to accept.` : parsed.error}</span>}
    </label>
  );
}
