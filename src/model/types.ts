// Building model data. All lengths in mm. Plan coordinates x (east), y (north). Elevations in mm,
// with 0 = top of the ground-floor subfloor (DECISIONS.md 2026-11-25).

export const SCHEMA_VERSION = 3;
export const APP_ID = 'spanwise';

export type Status = 'verified' | 'assumed';
export type Lifecycle = 'existing' | 'new' | 'remove';

export interface Pt {
  x: number;
  y: number;
}

export interface SectionRef {
  species: string;
  size: string; // e.g. "2x10"
  plies: number;
}

export interface Level {
  id: string;
  name: string;
  /** Top of this level's subfloor, mm. */
  elevation: number;
  /** Wall height on this level, mm (bottom of bottom plate to top of top plates). */
  wallHeight: number;
  /** Joists plus subfloor, mm. */
  floorDepth: number;
}

interface ElementBase {
  id: string;
  levelId: string;
  label: string;
  status: Status;
  lifecycle: Lifecycle;
  notes: string;
}

export interface Wall extends ElementBase {
  kind: 'wall';
  /** Centreline end points. */
  a: Pt;
  b: Pt;
  thickness: number;
  height: number;
  studSize: string;
  studSpacing: number;
  plates: number;
  /** Engineer's choice. Never overwritten without asking. */
  bearing: boolean;
  /** Foundation wall: always supports the surface above it. */
  foundation: boolean;
  /** Top plate species (key in the strength table), for the wall-side bearing check. Null = blank: that check is blocked. */
  plateSpecies?: string | null;
}

export type BeamRole = 'beam' | 'header' | 'girder' | 'ridge';
export type ElevationMode = 'flush' | 'dropped' | 'custom';

export interface Beam extends ElementBase {
  kind: 'beam';
  role: BeamRole;
  a: Pt;
  b: Pt;
  section: SectionRef;
  /** How the top-of-beam elevation is set. Flush and dropped are relative to the floor of this beam's level. */
  elevationMode: ElevationMode;
  /** Top of beam, mm. Used when elevationMode is 'custom'; otherwise kept in step by the edit operations. */
  topElevation: number;
  /** Bearing length at each end, mm, if known. */
  bearingA: number | null;
  bearingB: number | null;
  /** For headers created by an opening. */
  openingId: string | null;
  /** What the beam holds up: the floor of its level, or the roof on its level (ridge beams). */
  carries: 'floor' | 'roof';
  /** Compression edge braced (KL = 1.0). Missing = assumed braced by the framing it carries, listed as an open item. */
  compressionEdgeBraced?: boolean;
}

export interface Post extends ElementBase {
  kind: 'post';
  at: Pt;
  section: SectionRef;
  /** Element the post stands on (wall or beam). Null = the floor of the post's level. */
  baseId: string | null;
  /** Beam the post supports. Null = none yet (top defaults to the level's wall height). */
  supportsId: string | null;
}

export type SurfaceRole = 'floor' | 'roof';

export interface Surface extends ElementBase {
  kind: 'surface';
  role: SurfaceRole;
  polygon: Pt[];
  /** Joist span direction in plan, degrees counter-clockwise from east. */
  spanDirection: number;
  joistSize: string | null;
  joistSpacing: number | null;
  /** Roof only. Degrees. */
  pitch: number | null;
  /** Roof only. Ridge direction in plan, degrees counter-clockwise from east. */
  ridgeDirection: number | null;
  /** Floor only: occupancy key in code-values.json (loads.occupancy.*). */
  occupancy: string | null;
  /** Dead load override (kPa). Floor: includes framing. Roof: per sloped area. Null = project default. */
  deadOverride: Sourced | null;
  /** Roof only. */
  snowCbRule: 'part4' | 'part9' | null;
  slippery: boolean;
  ridgeType: RidgeType | null;
  /**
   * Joists over interior supports: stop there (simple), run continuous, or envelope (for each support, the larger of the two).
   * Missing = not chosen: treated as envelope (M4, Baher 2026-11-29). Format 2 files stored 'simple' automatically,
   * so opening one clears 'simple' to unset and lists the surfaces in a notice.
   */
  joistContinuity?: JoistContinuity;
}

export type JoistContinuity = 'simple' | 'continuous' | 'envelope';
/** The framing actually used: the setting, or envelope when unset. */
export const framingOf = (s: { joistContinuity?: JoistContinuity }): JoistContinuity => s.joistContinuity ?? 'envelope';

export type RidgeType = 'ridge-beam' | 'ridge-board-ties' | 'ridge-board-no-ties';

/** A value the engineer enters, with its source and verified flag. Null value = blank: blocks every result that uses it. */
export interface Sourced {
  value: number | null;
  source: string;
  verified: boolean;
}

/** Sloped roof member from eave to ridge. Plan points; elevations are top of rafter at each end. */
export interface Rafter extends ElementBase {
  kind: 'rafter';
  a: Pt;
  b: Pt;
  elevA: number;
  elevB: number;
  section: SectionRef;
  spacing: number;
  surfaceId: string;
}

export interface Opening extends ElementBase {
  kind: 'opening';
  wallId: string;
  /** Distance along the wall from end a to the opening's near edge, mm. */
  offset: number;
  width: number;
  height: number;
  sill: number;
  headerId: string | null;
}

export type Element = Wall | Beam | Post | Surface | Opening | Rafter;
export type ElementKind = Element['kind'];

export type BareUnit = 'mm' | 'm' | 'in' | 'ft';

export interface DrawingDefaults {
  mode: 'existing' | 'new';
  bareUnit: BareUnit;
  snapPx: number;
  grid: number; // mm
  studSize: string;
  studSpacing: number;
  plates: number;
  wallThickness: number;
  beamSection: SectionRef;
  postSection: SectionRef;
  headerSection: SectionRef;
  headerBearing: number; // mm, one jack stud
  openingHeight: number;
  plateThickness: number;
}

export interface ProjectInfo {
  name: string;
  address: string;
  municipality: string;
  codeEdition: string;
  engineer: string;
  occupancy: string;
}

export interface LoadSettings {
  /** kPa. Floor includes joists, subfloor and finishes. Roof is per sloped area. Wall is per m² of wall. */
  deadFloor: Sourced;
  deadRoof: Sourced;
  deadWall: Sourced;
  /** Key in code-values.json snow.climateByMunicipality, or null. */
  municipality: string | null;
  /** Project override of Ss and Sr (kPa). Null = use the municipality table. */
  climateOverride: { Ss: Sourced; Sr: Sourced } | null;
}

export type Pattern = 'D' | 'L' | 'S';
export type LoadStatus = 'verified' | 'assumed';
export type LoadSourceKind = 'manual' | 'code' | 'template' | 'reaction' | 'import' | 'ai';

interface LoadBase {
  id: string;
  levelId: string;
  pattern: Pattern;
  label: string;
  status: LoadStatus;
  notes: string;
  source: { kind: LoadSourceKind; ref?: string; inputs?: Record<string, number | string | null> };
  /** Geometry fingerprint when last reviewed. A different current fingerprint = "needs review". */
  reviewedBasis: string | null;
}

/** Area load on a surface: the whole surface (no polygon), a patch, or linearly varying (q2 + direction). kPa. */
export interface AreaLoad extends LoadBase {
  shape: 'area';
  surfaceId: string;
  polygon: Pt[] | null;
  q1: number | null;
  q2: number | null;
  /** Direction in plan, degrees, from the q1 side to the q2 side. */
  varyDirection: number | null;
}

export type ParallelOption = 'one-joist' | 'doubled-joist' | 'spread';
export type AcrossOption = 'joist-points' | 'smeared';

/** Line load on a member (x1..x2 along it) or on a surface (plan polyline a→b). kN/m. */
export interface LineLoadM extends LoadBase {
  shape: 'line';
  memberId: string | null;
  surfaceId: string | null;
  a: Pt | null;
  b: Pt | null;
  x1: number;
  x2: number;
  w1: number | null;
  w2: number | null;
  /** Surface lines parallel to the joists: the engineer must choose. */
  parallel: { option: ParallelOption; n: number } | null;
  /** Surface lines across the joists. Default joist-points. */
  across: AcrossOption;
}

/** Point force on a member (x along it) or on a surface (plan point). kN, down positive. */
export interface PointLoadM extends LoadBase {
  shape: 'point';
  memberId: string | null;
  surfaceId: string | null;
  at: Pt | null;
  x: number;
  P: number | null;
}

/** Point moment on a member. kN·m, counter-clockwise positive looking from the member's left side. */
export interface MomentLoadM extends LoadBase {
  shape: 'moment';
  memberId: string;
  x: number;
  M: number | null;
}

export type Load = AreaLoad | LineLoadM | PointLoadM | MomentLoadM;

export interface Project {
  id: string;
  info: ProjectInfo;
  defaults: DrawingDefaults;
  levels: Level[];
  elements: Element[];
  loadSettings: LoadSettings;
  loads: Load[];
}

export type ModelGate = 'unconfirmed' | 'confirmed';

export interface SavedFile {
  app: typeof APP_ID;
  schemaVersion: number;
  savedAt: string;
  gate: ModelGate;
  project: Project;
}
