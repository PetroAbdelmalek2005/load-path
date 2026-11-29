// Load-related code values from code-values.json, read as optional values. Null = blank: blocks results.
import raw from '../data/code-values.json';
import defaults from '../data/project-defaults.json';
import { listEntries, type RawEntry } from './codeValues';
import type { InputValue } from '../engine/snow';

const entries = listEntries(raw);

export function entry(key: string): RawEntry | undefined {
  return entries.get(key);
}

/** Read a numeric code value as an input value with its source. */
export function cvInput(key: string): InputValue {
  const e = entries.get(key);
  return {
    value: e && typeof e.value === 'number' ? e.value : null,
    units: e?.units ?? '',
    source: key,
    verified: !!e?.verified,
  };
}

export interface Occupancy {
  key: string;
  label: string;
  codeKey: string;
}

/** Occupancies, each linked to its code value. */
export const OCCUPANCIES: Occupancy[] = [
  { key: 'dwelling', label: 'Dwelling', codeKey: 'loads.liveResidential' },
  { key: 'atticLimited', label: 'Attic, limited access', codeKey: 'loads.occupancy.atticLimited' },
  { key: 'atticStorage', label: 'Attic with storage', codeKey: 'loads.occupancy.atticStorage' },
  { key: 'balcony', label: 'Balcony', codeKey: 'loads.occupancy.balcony' },
  { key: 'deck', label: 'Deck', codeKey: 'loads.occupancy.deck' },
  { key: 'garage', label: 'Garage', codeKey: 'loads.occupancy.garage' },
  { key: 'stairsDwelling', label: 'Stairs and corridors in a dwelling', codeKey: 'loads.occupancy.stairsDwelling' },
];

export function csRule(slippery: boolean): { value: { flatUpToDeg: number; zeroAtDeg: number } | null; source: string; verified: boolean } {
  const key = slippery ? 'snow.Cs_rule_slippery' : 'snow.Cs_rule';
  const e = entries.get(key);
  const v = e?.value as { flatUpToDeg?: number | null; zeroAtDeg?: number | null } | null | undefined;
  const ok = v && typeof v.flatUpToDeg === 'number' && typeof v.zeroAtDeg === 'number';
  return { value: ok ? { flatUpToDeg: v!.flatUpToDeg!, zeroAtDeg: v!.zeroAtDeg! } : null, source: key, verified: !!e?.verified };
}

export function cbInput(rule: 'part4' | 'part9' | null): InputValue | null {
  if (rule === null) return null;
  return cvInput(rule === 'part4' ? 'snow.Cb_default' : 'snow.Cb_part9');
}

export interface MunicipalityRow {
  Ss: number | null;
  Sr: number | null;
  source: string;
  verified: boolean;
}

export function municipalities(): Record<string, MunicipalityRow> {
  const e = entries.get('snow.climateByMunicipality');
  return (e?.value as Record<string, MunicipalityRow>) ?? {};
}

export const MIN_JOISTS_SMEARED: number = defaults.minJoistsForSmearedLoad.value;
export const FIRST_JOIST_OFFSET: number = defaults.firstJoistOffset.value;
