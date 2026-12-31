import { aliveModels, BattleUnit, DsMap, formation, modelBase, SideId } from './army';
import { placeBase } from './bases';
import { bbox, Pt } from './geometry';
import { BOARD_H, BOARD_W } from './maps';

export type BoardRotation = 0 | 90 | 180 | 270;
export type TrayEdge = 'left' | 'right' | 'top' | 'bottom';

export interface TrayRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Ablage neben dem Tisch: nicht aufgestellte Einheiten und Reserven einer Seite. */
export interface Tray {
  edge: TrayEdge;
  /** Fläche in Bildschirmrichtung, in Zoll; der gedrehte Tisch beginnt bei (0, 0). */
  rect: TrayRect;
  /** Positionen in Tischkoordinaten (außerhalb des Tisches). */
  positions: Map<string, { x: number; y: number; rot: number }>;
}

const TABLE_GAP = 0.6;
const UNIT_GAP = 0.7;
const PAD = 0.4;
/** Platz für die Beschriftung. */
const HEADER = 1.6;
const MIN_DEPTH = 5;

/** Tischkoordinaten → gedrehte Bildschirmansicht. */
export function toScreen(rot: BoardRotation, [x, y]: Pt): Pt {
  if (rot === 90) return [y, BOARD_W - x];
  if (rot === 180) return [BOARD_W - x, BOARD_H - y];
  if (rot === 270) return [BOARD_H - y, x];
  return [x, y];
}

export function fromScreen(rot: BoardRotation, [x, y]: Pt): Pt {
  if (rot === 90) return [BOARD_W - y, x];
  if (rot === 180) return [BOARD_W - x, BOARD_H - y];
  if (rot === 270) return [y, BOARD_H - x];
  return [x, y];
}

/** Bildschirmrichtung als Richtung auf dem Tisch. */
export function dirFromScreen(rot: BoardRotation, d: Pt): Pt {
  const o = fromScreen(rot, [0, 0]);
  const p = fromScreen(rot, d);
  return [p[0] - o[0], p[1] - o[1]];
}

export function isOnTable(x: number, y: number): boolean {
  return x >= 0 && x <= BOARD_W && y >= 0 && y <= BOARD_H;
}

/** Einheiten, von denen kein Modell mehr auf dem Tisch steht, gelten als Reserve. */
export function offTableToReserve(units: BattleUnit[]): BattleUnit[] {
  return units.map((u) => {
    const alive = aliveModels(u);
    return !u.reserve && alive.length > 0 && alive.every((m) => !isOnTable(m.x, m.y)) ? { ...u, reserve: true } : u;
  });
}

const TOWARDS_TABLE: Record<TrayEdge, Pt> = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] };

/**
 * Ordnet Einheiten als Blöcke in Spalten entlang der Tischkante an. Jede übergebene Einheit
 * behält ihren Platz, auch wenn sie schon auf dem Tisch steht; so verrutscht beim Aufstellen nichts.
 */
export function layoutTray(units: BattleUnit[], edge: TrayEdge, rot: BoardRotation, dsMap: DsMap): Tray {
  const landscape = rot === 90 || rot === 270;
  const W = landscape ? BOARD_H : BOARD_W;
  const H = landscape ? BOARD_W : BOARD_H;
  const vertical = edge === 'left' || edge === 'right';
  const start = vertical ? HEADER : PAD;
  const length = (vertical ? H : W) - PAD;
  const [dx, dy] = dirFromScreen(rot, TOWARDS_TABLE[edge]);
  const facing = (Math.round((Math.atan2(dy, dx) * 180) / Math.PI) + 450) % 360;
  const origin = toScreen(rot, [0, 0]);

  const blocks = units
    .map((u) => {
      const alive = aliveModels(u);
      const form = formation(u, dsMap, facing);
      const box = bbox(
        alive.flatMap((m, i) =>
          placeBase(modelBase(dsMap, m), form[i].x, form[i].y, facing).map((p): Pt => {
            const s = toScreen(rot, p);
            return [s[0] - origin[0], s[1] - origin[1]];
          })
        )
      );
      const w = box.x1 - box.x0;
      const h = box.y1 - box.y0;
      return { alive, form, box, along: vertical ? h : w, depth: vertical ? w : h };
    })
    .sort((a, b) => b.depth - a.depth);

  const positions: Tray['positions'] = new Map();
  let col = PAD;
  let colDepth = 0;
  let along = start;
  for (const b of blocks) {
    if (along > start && along + b.along > length) {
      col += colDepth + UNIT_GAP;
      colDepth = 0;
      along = start;
    }
    // Ecke des Blocks in Bildschirmrichtung; `col` zählt vom Tisch nach außen
    const out = TABLE_GAP + col;
    const x = edge === 'left' ? -out - b.depth : edge === 'right' ? W + out : along;
    const y = edge === 'top' ? -out - b.depth : edge === 'bottom' ? H + out : along;
    b.alive.forEach((m, i) => {
      const s = toScreen(rot, [b.form[i].x, b.form[i].y]);
      const [bx, by] = fromScreen(rot, [
        x - b.box.x0 + s[0] - origin[0],
        y - b.box.y0 + s[1] - origin[1],
      ]);
      positions.set(m.id, { x: bx, y: by, rot: facing });
    });
    along += b.along + UNIT_GAP;
    colDepth = Math.max(colDepth, b.depth);
  }
  const depth = Math.max(MIN_DEPTH, col + colDepth + PAD) + (vertical ? 0 : HEADER);
  const rect: TrayRect = vertical
    ? { x: edge === 'left' ? -TABLE_GAP - depth : W + TABLE_GAP, y: 0, w: depth, h: H }
    : { x: 0, y: edge === 'top' ? -TABLE_GAP - depth : H + TABLE_GAP, w: W, h: depth };
  return { edge, rect, positions };
}

/**
 * Eigene Ablage links, Gegner rechts. Auf schmalen Bildschirmen im Hochformat liegen sie
 * oben und unten, damit der Tisch die volle Breite behält.
 */
export function trayEdges(perspective: BoardRotation, narrow: boolean): Record<SideId, TrayEdge> {
  if (narrow && (perspective === 0 || perspective === 180)) {
    return perspective === 180 ? { own: 'bottom', enemy: 'top' } : { own: 'top', enemy: 'bottom' };
  }
  return perspective === 270 ? { own: 'right', enemy: 'left' } : { own: 'left', enemy: 'right' };
}
