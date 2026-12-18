// Shared UI state: the one model store, view settings, and browser autosave.
import { gableDemo } from '../model/sample';
import { useStore } from 'zustand';
import { create } from 'zustand';
import { createModelStore, type ModelState } from '../model/store';
import { autosave, loadAutosave, parseFile, serialize } from '../model/persist';
import { sectionTables } from '../model/codeValues';
import type { MemberForm } from '../model/memberForm';
import { distribute, type Distribution } from '../model/distribute';
import { solveLoadPath, type LoadPathResult } from '../model/loadpath';
import { buildCodeValues } from '../model/codeValues';
import { useMemo } from 'react';

const density = buildCodeValues().woodDensity.value;

/** Load distribution for the current model, recalculated when the project changes. */
export function useDistribution(): Distribution {
  const project = useModel((s) => s.project);
  return useMemo(() => distribute(project, tables, density), [project]);
}

const codeValues = buildCodeValues();

/** Load path for the current model (Milestone 4). Null while the model is unconfirmed (rule 5). */
export function useLoadPath(): LoadPathResult | null {
  const project = useModel((s) => s.project);
  const gate = useModel((s) => s.gate);
  const d = useDistribution();
  return useMemo(() => (gate === 'confirmed' ? solveLoadPath(project, tables, codeValues, d) : null), [project, gate, d]);
}

export const tables = sectionTables();
export const demoMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('demo') === 'gable';
export const modelStore = createModelStore(demoMode ? gableDemo(tables) : undefined);

export function useModel<T>(sel: (s: ModelState) => T): T {
  return useStore(modelStore, sel);
}

export type Tool = 'select' | 'wall' | 'beam' | 'post' | 'floor' | 'roof' | 'opening';
export type LoadTool = 'select' | 'area' | 'patch' | 'line' | 'point' | 'moment' | 'arrow';
export type WallRef = 'centre' | 'left' | 'right';

interface UIState {
  tool: Tool;
  wallRef: WallRef;
  ortho: boolean;
  selectedId: string | null;
  levelId: string | null;
  view: 'plan' | '3d';
  hiddenLevels: string[];
  engineSeed: MemberForm | null;
  notice: string | null;
  loadTool: LoadTool;
  loadPattern: 'D' | 'L' | 'S';
  selectedLoadId: string | null;
  showPatterns: { D: boolean; L: boolean; S: boolean };
  /** Members and footings to highlight (load path). */
  pathHighlight: string[] | null;
  set: (p: Partial<UIState>) => void;
}

export const useUI = create<UIState>((set) => ({
  tool: 'select',
  wallRef: 'centre',
  ortho: true,
  selectedId: null,
  levelId: null,
  view: demoMode ? '3d' : 'plan',
  hiddenLevels: [],
  engineSeed: null,
  notice: null,
  loadTool: 'select',
  loadPattern: 'D',
  selectedLoadId: null,
  showPatterns: { D: true, L: true, S: true },
  pathHighlight: null,
  set: (p) => set(p),
}));

/** The level being drawn on; falls back to the first level. */
export function useActiveLevelId(): string {
  const levels = useModel((s) => s.project.levels);
  const id = useUI((s) => s.levelId);
  return levels.some((l) => l.id === id) ? id! : levels[0]!.id;
}

// ---------- Autosave ----------

let timer: ReturnType<typeof setTimeout> | null = null;
let started = false;

export async function startAutosave(): Promise<void> {
  if (started) return;
  started = true;
  const text = demoMode ? null : await loadAutosave();
  if (text) {
    const r = parseFile(text);
    // Restore only if nothing has been edited since the page opened.
    if (r.ok && modelStore.getState().past.length === 0) {
      modelStore.getState().load(r.file.project, r.file.gate);
      useUI.getState().set({ notice: `Restored your last project from this browser.${r.notice ? ` ${r.notice}` : ''}` });
    }
  }
  if (typeof window !== 'undefined') (window as unknown as { __spanwiseReady: boolean }).__spanwiseReady = true;
  if (demoMode) return;
  modelStore.subscribe((s, prev) => {
    if (s.project === prev.project && s.gate === prev.gate) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void autosave(serialize(s.project, s.gate)), 600);
  });
}

// Test hook: lets end-to-end tests read the model. Read-only use only.
if (typeof window !== 'undefined') (window as unknown as { __spanwise: typeof modelStore }).__spanwise = modelStore;
