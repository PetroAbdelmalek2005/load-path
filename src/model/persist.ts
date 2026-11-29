// Save and open project files. A file is only accepted after full validation; a bad file never replaces the model.
import { APP_ID, SCHEMA_VERSION, type ModelGate, type Project, type SavedFile } from './types';
import { validateProject } from './validate';
import { defaultLoadSettings } from './edits';

export function serialize(project: Project, gate: ModelGate): string {
  const file: SavedFile = { app: APP_ID, schemaVersion: SCHEMA_VERSION, savedAt: new Date().toISOString(), gate, project };
  return JSON.stringify(file, null, 1);
}

export type OpenResult = { ok: true; file: SavedFile; notice?: string } | { ok: false; error: string };

/**
 * Format 2 → 3 (M4): M3 stored joistContinuity 'simple' on every new surface, so 'simple' in an older file
 * cannot be told apart from a real choice. It is cleared to unset (envelope), per Baher's option (a), 2026-11-29.
 * Returns the labels of the surfaces that changed, for the notice.
 */
export function clearedSimpleSurfaces(project: unknown, from: number): string[] {
  if (from >= 3) return [];
  const els = ((project as { elements?: Record<string, unknown>[] })?.elements ?? []) as Record<string, unknown>[];
  return els.filter((e) => e.kind === 'surface' && (e.joistContinuity === 'simple' || e.joistContinuity === undefined)).map((e) => String(e.label));
}

/** Convert an older project to the current format. Works on a copy; the input is not changed. */
export function migrate(project: unknown, from: number): unknown {
  const p = JSON.parse(JSON.stringify(project)) as Record<string, unknown> & { elements?: Record<string, unknown>[] };
  if (from < 2) {
    p.loadSettings = defaultLoadSettings();
    p.loads = [];
    for (const e of p.elements ?? []) {
      if (e.kind === 'wall') e.foundation = false;
      if (e.kind === 'beam') e.carries = 'floor';
      if (e.kind === 'surface') {
        e.occupancy = e.role === 'floor' ? 'dwelling' : null;
        e.deadOverride = null;
        e.snowCbRule = null;
        e.slippery = false;
        e.ridgeType = null;
      }
    }
  }
  if (from < 3) {
    for (const e of p.elements ?? []) {
      if (e.kind === 'wall' && !('plateSpecies' in e)) e.plateSpecies = null;
      if (e.kind === 'surface' && e.joistContinuity === 'simple') delete e.joistContinuity;
    }
  }
  return p;
}

export function parseFile(text: string): OpenResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This file is not valid JSON. It may be damaged or not a Spanwise file. Nothing was changed.' };
  }
  const f = data as Partial<SavedFile>;
  if (!f || typeof f !== 'object' || f.app !== APP_ID) return { ok: false, error: 'This is not a Spanwise project file. Nothing was changed.' };
  if (typeof f.schemaVersion !== 'number') return { ok: false, error: 'This file has no format version. Nothing was changed.' };
  if (f.schemaVersion > SCHEMA_VERSION)
    return {
      ok: false,
      error: `This file was saved by a newer version of Spanwise (format ${f.schemaVersion}; this app reads up to ${SCHEMA_VERSION}). Update the app to open it. Nothing was changed.`,
    };
  let notice: string | undefined;
  let project = f.project as unknown;
  if (f.schemaVersion < 1) return { ok: false, error: `This file uses an older format (${f.schemaVersion}) that this version cannot convert. Nothing was changed.` };
  if (f.schemaVersion < SCHEMA_VERSION) {
    const cleared = clearedSimpleSurfaces(project, f.schemaVersion);
    project = migrate(project, f.schemaVersion);
    notice = `Converted from file format ${f.schemaVersion} to ${SCHEMA_VERSION}. Your original file is unchanged; save to keep the new format.`;
    if (cleared.length)
      notice += ` ${cleared.join(', ')} ${cleared.length === 1 ? 'was' : 'were'} simple from an older file; now envelope (the larger of simple and continuous at each support). Re-select simple if you meant it.`;
  }
  const errors = validateProject(project);
  if (errors.length) return { ok: false, error: `The file failed validation, so nothing was changed:\n• ${errors.slice(0, 8).join('\n• ')}` };
  return { ok: true, notice, file: { ...(f as SavedFile), schemaVersion: SCHEMA_VERSION, project: project as SavedFile['project'], gate: f.gate === 'confirmed' ? 'confirmed' : 'unconfirmed' } };
}

// ---------- Browser autosave (IndexedDB). Every call tolerates a blocked or missing database. ----------

const DB = 'spanwise';
const STORE = 'autosave';

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function autosave(text: string): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(text, 'current');
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      resolve(false);
    }
  });
}

export async function loadAutosave(): Promise<string | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get('current');
      req.onsuccess = () => {
        db.close();
        resolve(typeof req.result === 'string' ? req.result : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
}
