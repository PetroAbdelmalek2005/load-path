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
  { key: 'deckPart9', label: 'Deck, Part 9 (serves a single dwelling unit)', codeKey: 'loads.occupancy.deckPart9' },
  { key: 'deckPart4', label: 'Deck or exterior pedestrian area, Part 4', codeKey: 'loads.occupancy.deckPart4' },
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
  if (rule !== 'part4') return null;
  return cvInput('snow.Cb_default');
}

export function part9Cb(): { value: { narrow: number; wide: number; widthLimit: number } | null; source: string; verified: boolean } {
  const e = entries.get('snow.Cb_part9');
  const v = e?.value as { narrow?: number; wide?: number; widthLimit?: number } | null | undefined;
  const ok = v && [v.narrow, v.wide, v.widthLimit].every((x) => typeof x === 'number');
  return { value: ok ? (v as { narrow: number; wide: number; widthLimit: number }) : null, source: 'snow.Cb_part9', verified: !!e?.verified };
}

export function srCap(): { value: boolean | null; source: string; verified: boolean } {
  const e = entries.get('snow.part4SrCap');
  return { value: typeof e?.value === 'boolean' ? e.value : null, source: 'snow.part4SrCap', verified: !!e?.verified };
}

/** Deck live load rule: the greater of min and the snow load. */
export function deckRule(key: string): { min: number; orSnow: boolean; source: string; verified: boolean } | null {
  const e = entries.get(key);
  const v = e?.value as { min?: number; orSnow?: boolean } | null | undefined;
  if (!v || typeof v.min !== 'number') return null;
  return { min: v.min, orSnow: !!v.orSnow, source: key, verified: !!e?.verified };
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
