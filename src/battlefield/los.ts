import { areasTouching, BattleMap, BOARD_H, BOARD_W } from './maps';
import {
  bbox,
  Box,
  boxesOverlap,
  convexHull,
  grow,
  insideIntervals,
  MM_PER_INCH,
  pointInPoly,
  Poly,
  polyDistance,
  segmentHitsBox,
  Pt,
} from './geometry';

/**
 * Sichtlinien nach den Kernregeln der 11. Edition, von oben betrachtet:
 *  - 06.01  Sichtbar, wenn von irgendeinem Punkt zu irgendeinem Punkt eine freie Linie existiert.
 *  - 13.08  Deckung: Infanterie/Bestien/Schwarm in einer Geländezone oder nicht vollständig sichtbar.
 *  - 13.09  Hidden: dieselben Typen in einer Zone mit Dense-Gelände sind nur bis 15″ sichtbar.
 *  - 13.10  Obscuring: Zonen blockieren alles, was durch sie hindurch geht – außer Beobachter
 *           oder Ziel stehen selbst darin.
 *  - 13.11  Solid: Lücken in Dense-Gelände zählen als geschlossen.
 * Annahme: Dense-Wände gelten als höher als jedes Modell, da der offizielle Plan keine Höhen nennt.
 */
export const DETECTION_RANGE = 15;

/** Streifende Berührungen bis zu dieser Länge (Zoll) blockieren nicht. */
const GRAZE = 0.02;

export interface Observer {
  poly: Poly;
  points: Pt[];
  areaIds: Set<number>;
  center: Pt;
}

export function samplePoints(poly: Poly, n: number): Pt[] {
  const hull = convexHull(poly);
  if (hull.length <= n) return hull;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) out.push(hull[Math.floor((i * hull.length) / n)]);
  return out;
}

export function makeObserver(map: BattleMap, poly: Poly, center: Pt, n = 12): Observer {
  return {
    poly,
    center,
    points: [center, ...samplePoints(poly, n)],
    areaIds: new Set(areasTouching(map, poly).map((a) => a.id)),
  };
}

interface Blocker {
  polys: Poly[];
  box: Box;
}

/**
 * Eine Sichtlinie ist 1 mm dick (06.01). Statt der Linie werden die Hindernisse um 0,5 mm
 * verbreitert; so gibt es auch keine Sicht durch die Fuge zweier aneinanderstoßender Zonen.
 */
const HALF_LINE = 0.5 / MM_PER_INCH;

interface LosShapes {
  areas: Array<{ id: number; polys: Poly[]; box: Box }>;
  solids: Array<{ poly: Poly; box: Box }>;
}

const shapeCache = new WeakMap<BattleMap, LosShapes>();

function losShapes(map: BattleMap): LosShapes {
  let s = shapeCache.get(map);
  if (!s) {
    s = {
      areas: map.areas.map((a) => {
        const polys = a.polys.map((p) => grow(p, HALF_LINE));
        return { id: a.id, polys, box: bbox(polys.flat()) };
      }),
      solids: map.parts.flatMap((p) =>
        p.solids.map((w) => {
          const poly = grow(w, HALF_LINE);
          return { poly, box: bbox(poly) };
        })
      ),
    };
    shapeCache.set(map, s);
  }
  return s;
}

const solidCache = new WeakMap<BattleMap, Array<{ poly: Poly; box: Box }>>();

/** Umrisse der Dense-Wände und -Körper in Originalgröße. */
export function mapSolids(map: BattleMap): Array<{ poly: Poly; box: Box }> {
  let s = solidCache.get(map);
  if (!s) {
    s = map.parts.flatMap((p) => p.solids.map((poly) => ({ poly, box: bbox(poly) })));
    solidCache.set(map, s);
  }
  return s;
}

function blocked(a: Pt, b: Pt, blockers: Blocker[]): boolean {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 1e-6) return false;
  for (const bl of blockers) {
    if (!segmentHitsBox(a, b, bl.box)) continue;
    let inside = 0;
    for (const p of bl.polys) {
      for (const [t0, t1] of insideIntervals(a, b, p)) inside += (t1 - t0) * len;
      if (inside > GRAZE) return true;
    }
  }
  return false;
}

export interface LosOptions {
  /** Dense-Wände innerhalb der Zonen berücksichtigen. */
  walls: boolean;
}

function relevantBlockers(
  map: BattleMap,
  o: Observer,
  t: Observer,
  opts: LosOptions
): Blocker[] {
  const span = bbox([...o.points, ...t.points]);
  const out: Blocker[] = [];
  const shapes = losShapes(map);
  for (const a of shapes.areas) {
    if (o.areaIds.has(a.id) || t.areaIds.has(a.id)) continue;
    if (boxesOverlap(a.box, span)) out.push({ polys: a.polys, box: a.box });
  }
  if (opts.walls) {
    for (const s of shapes.solids) {
      if (!boxesOverlap(s.box, span)) continue;
      // Steht ein Modell auf dem Geländestück, verdeckt es sich nicht selbst.
      if (pointInPoly(o.center, s.poly) || pointInPoly(t.center, s.poly)) continue;
      out.push({ polys: [s.poly], box: s.box });
    }
  }
  return out;
}

export interface Sight {
  visible: boolean;
  full: boolean;
}

/** Freie Sichtlinie zwischen zwei Modellen (ohne Reichweite und Hidden). */
export function sightBetween(
  map: BattleMap,
  o: Observer,
  t: Observer,
  opts: LosOptions
): Sight {
  const blockers = relevantBlockers(map, o, t, opts);
  if (blockers.length === 0) return { visible: true, full: true };
  let seen = 0;
  for (const tp of t.points) {
    if (o.points.some((op) => !blocked(op, tp, blockers))) seen++;
  }
  return { visible: seen > 0, full: seen === t.points.length };
}

export function canHide(keywords: string[]): boolean {
  return keywords.some((k) => /^(infantry|beasts?|swarms?)$/i.test(k));
}

export function inDenseArea(map: BattleMap, areaIds: Set<number>): boolean {
  return map.areas.some((a) => a.dense && areaIds.has(a.id));
}

export type SightStatus = 'visible' | 'cover' | 'hidden' | 'blocked';

/** Sicht inkl. Hidden und Deckung für ein einzelnes Zielmodell. */
export function sightStatus(
  map: BattleMap,
  o: Observer,
  t: Observer,
  target: { keywords: string[]; shotRecently: boolean },
  opts: LosOptions
): { status: SightStatus; distance: number } {
  const distance = polyDistance(o.poly, t.poly);
  const s = sightBetween(map, o, t, opts);
  if (!s.visible) return { status: 'blocked', distance };
  const small = canHide(target.keywords);
  if (
    small &&
    !target.shotRecently &&
    distance > DETECTION_RANGE &&
    inDenseArea(map, t.areaIds)
  ) {
    return { status: 'hidden', distance };
  }
  return { status: (small && t.areaIds.size > 0) || !s.full ? 'cover' : 'visible', distance };
}

/** Abschnitte des Strahls p→end innerhalb einer Zone (Entfernungen, anstoßende Teile vereinigt). */
function rayIntervals(p: Pt, end: Pt, len: number, polys: Poly[]): Array<[number, number]> {
  const iv: Array<[number, number]> = [];
  for (const poly of polys) {
    for (const [a, b] of insideIntervals(p, end, poly)) {
      if ((b - a) * len > 1e-3) iv.push([a * len, b * len]);
    }
  }
  iv.sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of iv) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 0.05) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export interface VisibleRegion {
  main: Poly;
  /** Weitere Teile einer gewinkelten Zone, die über deren Einschnitt hinweg einsehbar sind. */
  extra: Poly[];
}

/**
 * Von `p` aus einsehbare Fläche. Fremde Zonen sind bis zu ihrer Rückseite einsehbar,
 * alles dahinter nicht. `ownAreas` (Zonen des Beobachters) blockieren nicht.
 */
export function visibilityPolygon(
  map: BattleMap,
  p: Pt,
  ownAreas: Set<number>,
  opts: LosOptions,
  maxDist = 90
): VisibleRegion {
  const near = (b: Box) =>
    b.x0 <= p[0] + maxDist && b.x1 >= p[0] - maxDist && b.y0 <= p[1] + maxDist && b.y1 >= p[1] - maxDist;
  const areas = losShapes(map).areas.filter((a) => !ownAreas.has(a.id) && near(a.box));
  const solids = opts.walls
    ? losShapes(map).solids.filter((s) => near(s.box) && !pointInPoly(p, s.poly))
    : [];
  const angles: number[] = [];
  const angleTo = (v: Pt) => Math.atan2(v[1] - p[1], v[0] - p[0]);
  // Nur an Silhouetten-Ecken springt die Sichtgrenze; dort wird knapp links und rechts geworfen.
  const addPoly = (poly: Poly) => {
    for (let i = 0; i < poly.length; i++) {
      const v = poly[i];
      const side = (q: Pt) => (v[0] - p[0]) * (q[1] - p[1]) - (v[1] - p[1]) * (q[0] - p[0]);
      const a = side(poly[(i + poly.length - 1) % poly.length]);
      const b = side(poly[(i + 1) % poly.length]);
      const ang = angleTo(v);
      if (a * b >= 0) angles.push(ang - 2e-4, ang + 2e-4);
      else angles.push(ang);
    }
  };
  for (const a of areas) a.polys.forEach(addPoly);
  for (const s of solids) addPoly(s.poly);
  for (const c of [[0, 0], [BOARD_W, 0], [BOARD_W, BOARD_H], [0, BOARD_H]] as Pt[]) angles.push(angleTo(c));
  for (let i = 0; i < 120; i++) angles.push((i / 120) * Math.PI * 2 - Math.PI);
  angles.sort((a, b) => a - b);
  // Praktisch gleiche Richtungen (z. B. Ecken derselben Wand) nur einmal werfen
  const rays = angles.filter((a, i) => i === 0 || a - angles[i - 1] > 2e-5);

  const main: Poly = [];
  const extra: Poly[] = [];
  let prev = new Map<string, [Pt, Pt]>();
  for (const ang of rays) {
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    let reach = maxDist;
    if (dx > 1e-9) reach = Math.min(reach, (BOARD_W - p[0]) / dx);
    else if (dx < -1e-9) reach = Math.min(reach, -p[0] / dx);
    if (dy > 1e-9) reach = Math.min(reach, (BOARD_H - p[1]) / dy);
    else if (dy < -1e-9) reach = Math.min(reach, -p[1] / dy);
    reach = Math.max(0, reach);
    const end: Pt = [p[0] + dx * reach, p[1] + dy * reach];
    let wall = reach;
    for (const s of solids) {
      if (!segmentHitsBox(p, end, s.box)) continue;
      const iv = insideIntervals(p, end, s.poly)[0];
      if (iv && (iv[1] - iv[0]) * reach > 1e-4) wall = Math.min(wall, iv[0] * reach);
    }
    const hits = areas
      .filter((a) => segmentHitsBox(p, end, a.box))
      .map((a) => ({ id: a.id, iv: rayIntervals(p, end, reach, a.polys) }))
      .filter((h) => h.iv.length > 0);
    const best = Math.min(wall, ...hits.map((h) => h.iv[0][1]));
    main.push([p[0] + dx * best, p[1] + dy * best]);

    const cur = new Map<string, [Pt, Pt]>();
    for (const h of hits) {
      if (h.iv.length < 2) continue;
      const limit = Math.min(wall, ...hits.filter((o) => o.id !== h.id).map((o) => o.iv[0][1]));
      for (let i = 1; i < h.iv.length; i++) {
        const from = h.iv[i][0];
        const to = Math.min(h.iv[i][1], limit);
        if (to <= from) continue;
        const key = `${h.id}|${i}`;
        const seg: [Pt, Pt] = [
          [p[0] + dx * from, p[1] + dy * from],
          [p[0] + dx * to, p[1] + dy * to],
        ];
        cur.set(key, seg);
        const before = prev.get(key);
        if (before) extra.push([before[0], before[1], seg[1], seg[0]]);
      }
    }
    prev = cur;
  }
  return { main, extra };
}

/** Steht ein Umriss vollständig auf dem Tisch? */
export function onBoard(poly: Poly): boolean {
  return poly.every(([x, y]) => x >= -1e-6 && y >= -1e-6 && x <= BOARD_W + 1e-6 && y <= BOARD_H + 1e-6);
}
