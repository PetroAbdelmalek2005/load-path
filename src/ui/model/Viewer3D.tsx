import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { CameraControls, Edges, Line } from '@react-three/drei';
import * as THREE from 'three';
import { tables, useDistribution, useModel, useUI } from '../state';
import { pointInPolygon } from '../../model/geometry';
import type { Load, Pattern } from '../../model/types';
import { beamTop, lengthOf, levelOf, postGeometry, sortedLevels, wallBase } from '../../model/geometry';
import type { Element, Opening, Project, Pt, Wall } from '../../model/types';
import type { Footing } from '../../model/loadPath';

/** Analyze workspace overlay: utilisation colours, the highlighted load path, UNVERIFIED outlines and footings. */
export interface AnalysisOverlay {
  colors: Record<string, string>;
  lit: Set<string> | null;
  unverified: Set<string>;
  footings: Footing[];
  onPick: (id: string) => void;
}

// Plan (x east, y north, mm) → three.js (x, y up, z south), metres.
const P = (p: Pt, elev: number) => new THREE.Vector3(p.x / 1000, elev / 1000, -p.y / 1000);

interface Box {
  id: string;
  center: THREE.Vector3;
  size: [number, number, number]; // along, up, across (m)
  rotY: number;
  /** Slope about the member's own horizontal axis (rafters). */
  rotZ?: number;
  color: string;
  kind: Element['kind'];
}

const LIFE: Record<string, string> = { existing: '#b9a68a', new: '#4f7fd9', remove: '#d9534f' };
const KIND: Record<string, string> = { beam: '#8a5a2b', header: '#a0522d', girder: '#6b3f1d', post: '#5c4a32' };

function segBox(id: string, kind: Element['kind'], a: Pt, b: Pt, from: number, to: number, width: number, color: string): Box {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return { id, kind, center: P(mid, (from + to) / 2), size: [len / 1000, (to - from) / 1000, width / 1000], rotY: Math.atan2(b.y - a.y, b.x - a.x), color };
}

/** Wall pieces around its openings: full-height piers, plus wall above and below each opening. */
function wallBoxes(p: Project, w: Wall): Box[] {
  const ops = p.elements.filter((e): e is Opening => e.kind === 'opening' && e.wallId === w.id).sort((x, y) => x.offset - y.offset);
  const L = lengthOf(w);
  const z0 = wallBase(p, w);
  const z1 = z0 + w.height;
  const at = (s: number) => ({ x: w.a.x + ((w.b.x - w.a.x) * s) / L, y: w.a.y + ((w.b.y - w.a.y) * s) / L });
  const col = LIFE[w.lifecycle]!;
  const out: Box[] = [];
  let s = 0;
  for (const o of ops) {
    if (o.offset > s) out.push(segBox(w.id, 'wall', at(s), at(o.offset), z0, z1, w.thickness, col));
    const e = o.offset + o.width;
    const top = Math.min(z1, z0 + o.sill + o.height);
    if (top < z1) out.push(segBox(w.id, 'wall', at(o.offset), at(e), top, z1, w.thickness, col));
    if (o.sill > 0) out.push(segBox(w.id, 'wall', at(o.offset), at(e), z0, z0 + o.sill, w.thickness, col));
    s = Math.max(s, e);
  }
  if (s < L) out.push(segBox(w.id, 'wall', at(s), at(L), z0, z1, w.thickness, col));
  return out;
}

function buildBoxes(p: Project, hidden: string[]): { boxes: Box[]; surfaces: { id: string; shape: THREE.Shape; z0: number; z1: number; role: string; color: string }[] } {
  const boxes: Box[] = [];
  const surfaces: { id: string; shape: THREE.Shape; z0: number; z1: number; role: string; color: string }[] = [];
  for (const e of p.elements) {
    if (hidden.includes(e.levelId)) continue;
    if (e.kind === 'wall') boxes.push(...wallBoxes(p, e));
    else if (e.kind === 'beam') {
      const top = beamTop(p, e, tables);
      const d = tables.depths[e.section.size] ?? 235;
      boxes.push(segBox(e.id, 'beam', e.a, e.b, top - d, top, e.section.plies * tables.plyThickness, e.lifecycle === 'existing' ? KIND[e.role]! : LIFE[e.lifecycle]!));
    } else if (e.kind === 'post') {
      const g = postGeometry(p, e, tables);
      const b = e.section.plies * tables.plyThickness;
      const d = tables.depths[e.section.size] ?? 140;
      boxes.push({ id: e.id, kind: 'post', center: P(e.at, (g.base + g.top) / 2), size: [b / 1000, Math.max(0.01, g.length / 1000), d / 1000], rotY: 0, color: e.lifecycle === 'existing' ? KIND.post! : LIFE[e.lifecycle]! });
    } else if (e.kind === 'rafter') {
      const d = tables.depths[e.section.size] ?? 184;
      const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
      const mid = { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 };
      const slope = Math.atan2(e.elevB - e.elevA, len);
      boxes.push({ id: e.id, kind: 'rafter', center: P(mid, (e.elevA + e.elevB) / 2 - d / 2), size: [Math.hypot(len, e.elevB - e.elevA) / 1000, d / 1000, (e.section.plies * tables.plyThickness) / 1000], rotY: Math.atan2(e.b.y - e.a.y, e.b.x - e.a.x), rotZ: slope, color: KIND.beam! });
    } else if (e.kind === 'surface') {
      const lvl = levelOf(p, e.levelId);
      const shape = new THREE.Shape(e.polygon.map((q) => new THREE.Vector2(q.x / 1000, q.y / 1000)));
      if (e.role === 'floor') surfaces.push({ id: e.id, shape, z0: lvl.elevation - lvl.floorDepth, z1: lvl.elevation, role: 'floor', color: '#c8b98f' });
      else surfaces.push({ id: e.id, shape, z0: lvl.elevation + lvl.wallHeight, z1: lvl.elevation + lvl.wallHeight + 20, role: 'roof', color: '#7d8fa6' });
    }
  }
  return { boxes, surfaces };
}

function Scene({ onSelect, showLoads, overlay }: { onSelect: (id: string | null) => void; showLoads: boolean; overlay?: AnalysisOverlay }) {
  const project = useModel((s) => s.project);
  const { hiddenLevels, selectedId } = useUI();
  const controls = useRef<CameraControls>(null);
  const { boxes, surfaces } = useMemo(() => buildBoxes(project, hiddenLevels), [project, hiddenLevels]);

  const bbox = useMemo(() => {
    const b = new THREE.Box3();
    for (const x of boxes) {
      const r = Math.max(x.size[0], x.size[2]) / 2;
      b.expandByPoint(x.center.clone().add(new THREE.Vector3(r, x.size[1] / 2, r)));
      b.expandByPoint(x.center.clone().sub(new THREE.Vector3(r, x.size[1] / 2, r)));
    }
    for (const s of surfaces) for (const v of s.shape.getPoints()) b.expandByPoint(new THREE.Vector3(v.x, s.z1 / 1000, -v.y));
    if (b.isEmpty()) b.set(new THREE.Vector3(0, 0, 0), new THREE.Vector3(8, 3, -6));
    return b;
  }, [boxes, surfaces]);

  // Start from an angled view, then zoom to the selection or to everything. fitToSphere keeps the viewing angle.
  const first = useRef(true);
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    if (first.current) {
      first.current = false;
      void c.rotateTo(Math.PI / 4, Math.PI / 3, false);
    }
    const sel = boxes.filter((b) => b.id === selectedId);
    const target = new THREE.Box3();
    if (sel.length) {
      for (const x of sel) {
        const r = Math.max(x.size[0], x.size[2]) / 2;
        target.expandByPoint(x.center.clone().add(new THREE.Vector3(r, x.size[1] / 2, r)));
        target.expandByPoint(x.center.clone().sub(new THREE.Vector3(r, x.size[1] / 2, r)));
      }
    } else target.copy(bbox);
    const sphere = target.getBoundingSphere(new THREE.Sphere());
    sphere.radius = Math.max(sphere.radius * 1.15, 0.5);
    void c.fitToSphere(sphere, true);
  }, [selectedId, boxes, bbox]);

  // Test hook: screen position of an element's centre, for end-to-end tests.
  const { camera, size } = useThree();
  useEffect(() => {
    (window as unknown as { __spanwise3d?: (id: string) => { x: number; y: number } | null }).__spanwise3d = (id: string) => {
      const b = boxes.find((x) => x.id === id);
      if (!b) return null;
      const v = b.center.clone().project(camera);
      return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height };
    };
  }, [boxes, camera, size]);

  const selectedLoadId = useUI((s) => s.selectedLoadId);
  const showPatterns = useUI((s) => s.showPatterns);
  const setUI = useUI((s) => s.set);
  const distr = useDistribution();
  // Members a selected load reaches (highlighted).
  const reached = useMemo(() => {
    if (!showLoads || !selectedLoadId) return null;
    const r = distr.loads.find((x) => x.loadId === selectedLoadId);
    return new Set(r ? r.items.map((i) => i.memberId) : []);
  }, [showLoads, selectedLoadId, distr]);

  useEffect(() => {
    (window as unknown as { __spanwiseReached?: string[] }).__spanwiseReached = reached ? [...reached] : [];
  }, [reached]);
  const lit = overlay?.lit ?? null;
  const fade = overlay ? lit !== null : selectedId !== null || reached !== null;
  const footBoxes = useMemo(() => (overlay?.footings ?? []).map((f) => {
    const z = f.elevation;
    if (f.kind === 'pad' && f.at) return { id: f.id, center: P(f.at, z - 150), size: [0.6, 0.3, 0.6] as [number, number, number], rotY: 0 };
    const a = f.a!;
    const b = f.b!;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    return { id: f.id, center: P({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, z - 150), size: [L / 1000 + 0.4, 0.3, 0.5] as [number, number, number], rotY: Math.atan2(b.y - a.y, b.x - a.x) };
  }), [overlay?.footings]);
  const levels = sortedLevels(project).filter((l) => !hiddenLevels.includes(l.id));
  return (
    <>
      <ambientLight intensity={0.6} />
      <directionalLight position={[10, 20, 10]} intensity={1.1} />
      <directionalLight position={[-10, 8, -6]} intensity={0.4} />
      <CameraControls ref={controls} makeDefault />
      <gridHelper args={[60, 60, '#888888', '#cccccc']} position={[bbox.getCenter(new THREE.Vector3()).x, Math.min(sortedLevels(project)[0]!.elevation / 1000, bbox.min.y) - 0.01, bbox.getCenter(new THREE.Vector3()).z]} />
      {footBoxes.map((f) => {
        const on = lit?.has(f.id) ?? false;
        return (
          <mesh key={f.id} position={f.center} rotation={new THREE.Euler(0, f.rotY, 0, 'YXZ')} userData={{ id: f.id }} onClick={(e) => { e.stopPropagation(); overlay?.onPick(f.id); }}>
            <boxGeometry args={f.size} />
            <meshStandardMaterial color={on ? '#f0a020' : '#9aa0a6'} transparent opacity={fade && !on ? 0.15 : 1} />
          </mesh>
        );
      })}
      {boxes.map((b, i) => {
        const on = overlay ? (lit?.has(b.id) ?? false) || b.id === selectedId : b.id === selectedId || (reached?.has(b.id) ?? false);
        const col = overlay ? (overlay.colors[b.id] ?? (b.kind === 'surface' ? b.color : '#c4c7cc')) : b.color;
        return (
          <mesh
            key={`${b.id}-${i}`}
            position={b.center}
            rotation={new THREE.Euler(0, b.rotY, b.rotZ ?? 0, 'YXZ')}
            onClick={(e) => {
              e.stopPropagation();
              if (overlay) overlay.onPick(b.id);
              else onSelect(b.id);
            }}
            raycast={showLoads && b.kind === 'wall' ? () => null : undefined}
            userData={{ id: b.id }}
          >
            <boxGeometry args={b.size} />
            <meshStandardMaterial color={overlay ? (on && lit ? col : on ? '#f0a020' : col) : on ? '#f0a020' : b.color} emissive={overlay && on && lit ? '#f0a020' : '#000000'} emissiveIntensity={overlay && on && lit ? 0.45 : 0} transparent opacity={fade && !on ? 0.15 : showLoads && b.kind === 'wall' ? 0.3 : 1} depthWrite={(!fade || on) && !(showLoads && b.kind === 'wall')} />
            {overlay?.unverified.has(b.id) && <Edges color="#c77700" />}
          </mesh>
        );
      })}
      {surfaces.map((s) => {
        const on = s.id === selectedId;
        return (
          <mesh
            key={s.id}
            position={[0, s.z0 / 1000, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            raycast={showLoads ? () => null : undefined}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(s.id);
            }}
          >
            <extrudeGeometry args={[s.shape, { depth: (s.z1 - s.z0) / 1000, bevelEnabled: false }]} />
            <meshStandardMaterial color={on ? '#f0a020' : s.color} transparent opacity={fade && !on ? 0.08 : s.role === 'roof' ? 0.35 : 0.45} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
        );
      })}
      {showLoads && <LoadArrows project={project} hidden={hiddenLevels} show={showPatterns} selected={selectedLoadId} generated={distr.generated.map((g) => ({ load: g.load as Load, blocked: g.blocked }))} onPick={(id) => setUI({ selectedLoadId: id, selectedId: null })} />}
      {levels.map((l) => (
        <Line
          key={l.id}
          points={[
            [bbox.min.x - 1, l.elevation / 1000, bbox.max.z + 1],
            [bbox.min.x - 0.2, l.elevation / 1000, bbox.max.z + 1],
          ]}
          color="#888"
          lineWidth={1}
        />
      ))}
    </>
  );
}

const PCOL: Record<Pattern, string> = { D: '#6b7280', L: '#2f6fd6', S: '#1aa3b8' };

function Arrow({ at, len, color, onClick }: { at: THREE.Vector3; len: number; color: string; onClick?: () => void }) {
  const head = Math.min(0.15, len * 0.35);
  return (
    <group position={at} onClick={(e) => { if (onClick) { e.stopPropagation(); onClick(); } }}>
      <mesh position={[0, head + (len - head) / 2, 0]}>
        <cylinderGeometry args={[0.012, 0.012, Math.max(0.01, len - head), 6]} />
        <meshBasicMaterial color={color} />
      </mesh>
      <mesh position={[0, head / 2, 0]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[0.045, head, 10]} />
        <meshBasicMaterial color={color} />
      </mesh>
      {onClick && (
        <mesh position={[0, len / 2, 0]}>
          <cylinderGeometry args={[0.12, 0.12, len, 8]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}

/** Loads drawn as arrows above where they act. Length scales with magnitude, with a minimum visible size. */
function LoadArrows({ project, hidden, show, selected, generated, onPick }: { project: Project; hidden: string[]; show: Record<Pattern, boolean>; selected: string | null; generated: { load: Load; blocked: string | null }[]; onPick: (id: string) => void }) {
  const items = useMemo(() => {
    const out: { key: string; at: THREE.Vector3; len: number; color: string; loadId: string; pick: boolean }[] = [];
    const scale = (v: number) => Math.min(1.4, 0.25 + Math.abs(v) * 0.12);
    const elevOf = (surfaceId: string | null, memberId: string | null): number => {
      const s = surfaceId ? project.elements.find((e) => e.id === surfaceId) : null;
      if (s && s.kind === 'surface') {
        const l = levelOf(project, s.levelId);
        return s.role === 'roof' ? l.elevation + l.wallHeight : l.elevation;
      }
      const m = memberId ? project.elements.find((e) => e.id === memberId) : null;
      if (m?.kind === 'beam') return beamTop(project, m, tables);
      if (m?.kind === 'wall') return wallBase(project, m) + m.height;
      if (m?.kind === 'rafter') return (m.elevA + m.elevB) / 2;
      return 0;
    };
    const memberPt = (id: string, x: number): Pt | null => {
      const m = project.elements.find((e) => e.id === id) as { a?: Pt; b?: Pt } | undefined;
      if (!m?.a || !m.b) return null;
      const L = Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y) || 1;
      return { x: m.a.x + ((m.b.x - m.a.x) * x) / L, y: m.a.y + ((m.b.y - m.a.y) * x) / L };
    };
    const all = [...generated.filter((g) => !g.blocked).map((g) => ({ load: g.load, pick: false })), ...project.loads.map((l) => ({ load: l, pick: true }))];
    for (const { load: l, pick } of all) {
      if (hidden.includes(l.levelId) || !show[l.pattern]) continue;
      const color = l.id === selected ? '#f0a020' : PCOL[l.pattern];
      if (l.shape === 'area') {
        if (l.q1 === null) continue;
        const s = project.elements.find((e) => e.id === l.surfaceId);
        if (!s || s.kind !== 'surface') continue;
        const poly = l.polygon ?? s.polygon;
        const xs = poly.map((q) => q.x);
        const ys = poly.map((q) => q.y);
        const w = Math.max(...xs) - Math.min(...xs);
        const h = Math.max(...ys) - Math.min(...ys);
        const step = Math.max(400, Math.sqrt((w * h) / 80));
        const z = elevOf(l.surfaceId, null) + 30;
        const r = ((l.varyDirection ?? 0) * Math.PI) / 180;
        const ts = poly.map((q) => q.x * Math.cos(r) + q.y * Math.sin(r));
        for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step)
          for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) {
            if (!pointInPolygon({ x, y }, poly)) continue;
            const t = l.q2 !== null ? ((x * Math.cos(r) + y * Math.sin(r)) - Math.min(...ts)) / (Math.max(...ts) - Math.min(...ts) || 1) : 0;
            const q = l.q1 + (l.q2 !== null ? (l.q2 - l.q1) * t : 0);
            out.push({ key: `${l.id}-${x}-${y}`, at: P({ x, y }, z), len: scale(q), color, loadId: l.id, pick });
          }
      } else if (l.shape === 'line') {
        if (l.w1 === null) continue;
        const a = l.a ?? (l.memberId ? memberPt(l.memberId, l.x1) : null);
        const b = l.b ?? (l.memberId ? memberPt(l.memberId, l.x2) : null);
        if (!a || !b) continue;
        const z = elevOf(l.surfaceId, l.memberId) + 30;
        const n = Math.max(2, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 400));
        for (let k = 0; k <= n; k++) {
          const t = k / n;
          const w = l.w1 + ((l.w2 ?? l.w1) - l.w1) * t;
          out.push({ key: `${l.id}-${k}`, at: P({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, z), len: scale(w), color, loadId: l.id, pick });
        }
      } else if (l.shape === 'point') {
        if (l.P === null) continue;
        const at = l.at ?? (l.memberId ? memberPt(l.memberId, l.x) : null);
        if (!at) continue;
        out.push({ key: l.id, at: P(at, elevOf(l.surfaceId, l.memberId) + 30), len: Math.max(0.6, Math.min(2, 0.4 + Math.abs(l.P) * 0.1)), color, loadId: l.id, pick });
      } else if (l.shape === 'moment') {
        if (l.M === null) continue;
        const at = memberPt(l.memberId, l.x);
        if (at) out.push({ key: l.id, at: P(at, elevOf(null, l.memberId) + 30), len: 0.5, color, loadId: l.id, pick });
      }
    }
    return out;
  }, [project, hidden, show, selected, generated]);
  // Test hook: screen position of a load's first arrow.
  const { camera, size } = useThree();
  useEffect(() => {
    (window as unknown as { __spanwiseLoad3d?: (id: string) => { x: number; y: number } | null }).__spanwiseLoad3d = (id: string) => {
      const it = items.find((x) => x.loadId === id);
      if (!it) return null;
      const v = it.at.clone().add(new THREE.Vector3(0, it.len * 0.6, 0)).project(camera);
      return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height };
    };
  }, [items, camera, size]);
  return (
    <>
      {items.map((it) => (
        <Arrow key={it.key} at={it.at} len={it.len} color={it.color} onClick={it.pick ? () => onPick(it.loadId) : undefined} />
      ))}
    </>
  );
}

export function Viewer3D({ showLoads = false, overlay }: { showLoads?: boolean; overlay?: AnalysisOverlay } = {}) {
  const set = useUI((s) => s.set);
  const bg = (typeof document !== 'undefined' && getComputedStyle(document.documentElement).getPropertyValue('--plan-bg').trim()) || '#eef1f5';
  return (
    <div className="viewer3d" data-testid="viewer3d">
      <Canvas camera={{ position: [12, 10, 12], fov: 45, near: 0.05, far: 500 }} onPointerMissed={() => set({ selectedId: null, selectedLoadId: null })} gl={{ preserveDrawingBuffer: true }}>
        <color attach="background" args={[bg]} />
        <Scene onSelect={(id) => set({ selectedId: id, selectedLoadId: null })} showLoads={showLoads} overlay={overlay} />
      </Canvas>
      <div className="viewer-hint small muted">Drag to orbit, right-drag to pan, scroll to zoom. Click a member to zoom to it; click empty space to see everything.</div>
    </div>
  );
}
