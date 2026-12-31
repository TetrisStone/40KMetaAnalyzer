import { FORCE_DISPOSITIONS, ForceDisposition } from '../engine/rules';
import rawData from './data/layouts.json';
import { bbox, Box, centroid, place, Poly, polysOverlap, Pt } from './geometry';

/**
 * Die 45 offiziellen Turnier-Layouts der 11. Edition (Event Companion v1.4, S. 9–53).
 * Koordinaten in Zoll, Hochformat 44″ × 60″ wie im PDF gedruckt, Ursprung oben links.
 */
export const BOARD_W = 44;
export const BOARD_H = 60;

export type ObjectiveKind = 'attacker-home' | 'defender-home' | 'central' | 'expansion';
export type Density = 'dense' | 'light';
export type DeploymentId =
  | 'tipping-point'
  | 'dawn-of-war'
  | 'sweeping-engagement'
  | 'hammer-and-anvil'
  | 'crucible-of-battle'
  | 'search-and-destroy';

interface RawPiece {
  shape: string;
  x: number;
  y: number;
  rot: number;
  flip: number;
  area: number;
  parts: Array<[string, number, number, number, number]>;
  objective?: ObjectiveKind;
}

export interface Layout {
  id: string;
  page: number;
  dispositions: string[];
  letter: string;
  deployment: DeploymentId;
  pieces: RawPiece[];
  dims: Array<[number, number, string, number]>;
}

interface RawData {
  source: string;
  footprints: Record<string, Poly>;
  corners: Record<string, Poly>;
  parts: Record<string, { density: Density; outline: Poly; walls?: Poly[] }>;
  matchups: Array<{ dispositions: string[]; missions: string[]; texts: string[] }>;
  layouts: Layout[];
}

const DATA = rawData as unknown as RawData;

export const MAP_SOURCE = DATA.source;
export const LAYOUTS: Layout[] = DATA.layouts;

export interface MapPiece {
  poly: Poly;
  area: number;
  shape: string;
}

export interface MapPart {
  name: string;
  label: string;
  density: Density;
  poly: Poly;
  /** Umrisse, die eine Sichtlinie wirklich stoppen (Wände bzw. ganzer Körper). Leer bei „light“. */
  solids: Poly[];
  area: number;
}

/** Eine Geländezone (terrain area). Zusammengelegte Grundflächen teilen sich eine Zone. */
export interface TerrainArea {
  id: number;
  polys: Poly[];
  box: Box;
  dense: boolean;
  objective: ObjectiveKind | null;
  center: Pt;
}

export interface BattleMap {
  layout: Layout;
  pieces: MapPiece[];
  parts: MapPart[];
  areas: TerrainArea[];
  zones: { attacker: Poly; defender: Poly };
  /** Gestrichelte Grenze zwischen den beiden Territorien. */
  territory: [Pt, Pt];
}

const PART_LABELS: Record<string, string> = {
  AB: 'Ruinenwand',
  CD: 'Ruinenwand',
  EF: 'Ruinenwand',
  GH: 'Ruinenwand',
  tower: 'Turm',
  generator: 'Generator',
  'gen-side': 'Generator-Anbau',
  pipes: 'Rohrleitungen',
  corner: 'Mauerecke',
  'ruin-l': 'Niedrige Ruine',
  'ruin-s1': 'Trümmer',
  'ruin-s2': 'Trümmer',
  'barrier-long': 'Barrikade',
  'barrier-short': 'Barrikade',
};

export const DEPLOYMENT_LABELS: Record<DeploymentId, string> = {
  'tipping-point': 'Tipping Point',
  'dawn-of-war': 'Dawn of War',
  'sweeping-engagement': 'Sweeping Engagement',
  'hammer-and-anvil': 'Hammer and Anvil',
  'crucible-of-battle': 'Crucible of Battle',
  'search-and-destroy': 'Search and Destroy',
};

function attackerZone(id: DeploymentId): Poly {
  switch (id) {
    case 'tipping-point':
      return [[0, 0], [44, 0], [44, 12], [22, 12], [22, 20], [0, 20]];
    case 'dawn-of-war':
      return [[0, 0], [12, 0], [12, 60], [0, 60]];
    case 'sweeping-engagement':
      return [[0, 0], [14, 0], [14, 30], [8, 30], [8, 60], [0, 60]];
    case 'hammer-and-anvil':
      return [[0, 0], [44, 0], [44, 18], [0, 18]];
    case 'crucible-of-battle':
      return [[0, 0], [44, 0], [0, 30]];
    case 'search-and-destroy': {
      const arc: Poly = [];
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * (Math.PI / 2);
        arc.push([22 - 9 * Math.sin(a), 30 - 9 * Math.cos(a)]);
      }
      return [[0, 0], [22, 0], ...arc, [0, 30]];
    }
  }
}

const TERRITORY: Record<DeploymentId, [Pt, Pt]> = {
  'tipping-point': [[0, 34], [44, 26]],
  'dawn-of-war': [[22, 0], [22, 60]],
  'sweeping-engagement': [[25, 0], [19, 60]],
  'hammer-and-anvil': [[0, 30], [44, 30]],
  'crucible-of-battle': [[0, 45], [44, 15]],
  'search-and-destroy': [[0, 60], [44, 0]],
};

export function dispositionSlug(d: string): string {
  return d.trim().toLowerCase().replace(/\s+/g, '-');
}

export function parseDispositions(raw: string): ForceDisposition[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is ForceDisposition => (FORCE_DISPOSITIONS as readonly string[]).includes(s));
}

/** Genau die drei Layouts (A, B, C), die zu den beiden Dispositionen gehören. */
export function layoutsFor(a: ForceDisposition, b: ForceDisposition): Layout[] {
  const want = [dispositionSlug(a), dispositionSlug(b)].sort().join('|');
  return LAYOUTS.filter((l) => [...l.dispositions].sort().join('|') === want).sort((p, q) =>
    p.letter.localeCompare(q.letter)
  );
}

export interface MissionInfo {
  name: string;
  text: string;
}

/** Missionen beider Seiten: jede Seite spielt die Mission ihrer Disposition gegen die andere. */
export function missionFor(own: ForceDisposition, enemy: ForceDisposition): MissionInfo | null {
  const o = dispositionSlug(own);
  const e = dispositionSlug(enemy);
  for (const m of DATA.matchups) {
    const [a, b] = m.dispositions;
    if (a === o && b === e) return { name: m.missions[0], text: m.texts[0] };
    if (b === o && a === e) return { name: m.missions[1], text: m.texts[1] };
  }
  return null;
}

export function pieceCorners(p: RawPiece): Poly {
  return place(DATA.corners[p.shape], p.x, p.y, p.rot, p.flip ? [-1, 1] : [1, 1]);
}

const cache = new Map<string, BattleMap>();

export function buildMap(layout: Layout): BattleMap {
  const hit = cache.get(layout.id);
  if (hit) return hit;

  const pieces: MapPiece[] = [];
  const parts: MapPart[] = [];
  const areas = new Map<number, TerrainArea>();
  for (const p of layout.pieces) {
    const poly = place(DATA.footprints[p.shape], p.x, p.y, p.rot, p.flip ? [-1, 1] : [1, 1]);
    pieces.push({ poly, area: p.area, shape: p.shape });
    let area = areas.get(p.area);
    if (!area) {
      area = { id: p.area, polys: [], box: bbox(poly), dense: false, objective: null, center: [0, 0] };
      areas.set(p.area, area);
    }
    area.polys.push(poly);
    if (p.objective) area.objective = p.objective;
    for (const [name, x, y, rot, flip] of p.parts) {
      const def = DATA.parts[name];
      const mirror: Pt = flip ? [1, -1] : [1, 1];
      const outline = place(def.outline, x, y, rot, mirror);
      const dense = def.density === 'dense';
      if (dense) area.dense = true;
      parts.push({
        name,
        label: PART_LABELS[name] ?? name,
        density: def.density,
        poly: outline,
        solids: dense ? (def.walls ? def.walls.map((w) => place(w, x, y, rot, mirror)) : [outline]) : [],
        area: p.area,
      });
    }
  }
  for (const a of areas.values()) {
    a.box = bbox(a.polys.flat());
    const cs = a.polys.map(centroid);
    a.center = [
      cs.reduce((s, c) => s + c[0], 0) / cs.length,
      cs.reduce((s, c) => s + c[1], 0) / cs.length,
    ];
  }

  const attacker = attackerZone(layout.deployment);
  const map: BattleMap = {
    layout,
    pieces,
    parts,
    areas: [...areas.values()],
    zones: { attacker, defender: attacker.map(([x, y]) => [BOARD_W - x, BOARD_H - y] as Pt) },
    territory: TERRITORY[layout.deployment],
  };
  cache.set(layout.id, map);
  return map;
}

/** Geländezonen, in denen ein Umriss (auch nur teilweise) steht. */
export function areasTouching(map: BattleMap, poly: Poly): TerrainArea[] {
  return map.areas.filter((a) => a.polys.some((p) => polysOverlap(p, poly)));
}
