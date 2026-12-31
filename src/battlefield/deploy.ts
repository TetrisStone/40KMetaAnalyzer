import { ListCheckEvaluation, TacticalUnitRole } from '../analytics/listCheck';
import {
  aliveModels, autoDeploy, BattleUnit, DsMap, footprint, formation, modelBase, modelPoly, modelProfile,
  Placement, zoneFacing,
} from './army';
import { bbox, pointInPoly, pointSegDist, Poly, polyDistance, polyWithin, Pt } from './geometry';
import { canHide, DETECTION_RANGE, mapSolids, visibilityPolygon } from './los';
import { areasTouching, BattleMap, BOARD_H, BOARD_W, TerrainArea } from './maps';
import { UnitTraits, unitTraits } from './traits';

/** Werte je Einheit aus dem Listen-Check (dieselben Rollen wie dort). */
export interface UnitRating {
  role: TacticalUnitRole;
  ranged: number;
  melee: number;
  pts: number;
}

export function ratingsFrom(evaluation: ListCheckEvaluation): Map<string, UnitRating> {
  return new Map(
    evaluation.unitRows.map((r) => [
      r.uid,
      { role: r.tacticalRole, ranged: r.metaRangedPts, melee: r.metaMeleePts, pts: r.unitPts },
    ])
  );
}

/** Was vom Gegner zu erwarten ist; bestimmt, wie viel Sichtschutz und Abstand zählen. */
export interface Threat {
  /** 0,4 (kaum Beschuss) bis 1 (Beschussarmee oder unbekannt). */
  shooting: number;
  /** Reichweite von Bewegung + gutem Charge der schnellsten Nahkampfeinheit, 0 = unbekannt. */
  charge: number;
  deepStrike: boolean;
}

export const UNKNOWN_THREAT: Threat = { shooting: 1, charge: 0, deepStrike: false };

export function threatOf(units: BattleUnit[], ratings: Map<string, UnitRating>, dsMap: DsMap): Threat {
  let ranged = 0;
  let melee = 0;
  let charge = 0;
  let deepStrike = false;
  for (const u of units) {
    const r = ratings.get(u.id);
    if (!r) continue;
    ranged += r.ranged;
    melee += r.melee;
    if (r.role !== 'Utility' && r.melee > r.ranged) {
      charge = Math.max(charge, (modelProfile(dsMap.get(u.dsId), aliveModels(u)[0]?.line ?? '1')?.m ?? 6) + 9);
    }
    if (unitTraits(u, dsMap).deepStrike) deepStrike = true;
  }
  if (ranged + melee === 0) return UNKNOWN_THREAT;
  return { shooting: Math.min(1, Math.max(0.4, (1.6 * ranged) / (ranged + melee))), charge, deepStrike };
}

// --- Einsehbarkeit -----------------------------------------------------------------

/** Je Quadratzoll: welcher Anteil der gegnerischen Standorte sieht hierher? */
interface ViewGrid {
  /** aus der gegnerischen Zone */
  start: Float32Array;
  /** nach einer gegnerischen Bewegung (8″ vor die Zone) */
  moved: Float32Array;
  /** wie oben, aber nur Standorte innerhalb von 15″ (für „Hidden“) */
  startNear: Float32Array;
  movedNear: Float32Array;
  dense: Uint8Array;
  enemyDist: Float32Array;
}

const gridCache = new WeakMap<BattleMap, Partial<Record<'attacker' | 'defender', ViewGrid>>>();
const VIEW_STEP = 4;
const ENEMY_MOVE = 8;

const cellOf = (x: number, y: number): number =>
  Math.min(BOARD_H - 1, Math.max(0, Math.floor(y))) * BOARD_W + Math.min(BOARD_W - 1, Math.max(0, Math.floor(x)));

function distToPoly(p: Pt, poly: Poly): number {
  if (pointInPoly(p, poly)) return 0;
  return Math.min(...poly.map((a, i) => pointSegDist(p, a, poly[(i + 1) % poly.length])));
}

/** Markiert alle Felder, deren Mittelpunkt im Polygon liegt (zeilenweise, daher schnell). */
function fillCells(poly: Poly, cells: Uint8Array): void {
  const rows: number[][] = Array.from({ length: BOARD_H }, () => []);
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    if (ay === by) continue;
    const from = Math.max(0, Math.ceil(Math.min(ay, by) - 0.5));
    const to = Math.min(BOARD_H - 1, Math.ceil(Math.max(ay, by) - 0.5) - 1);
    for (let row = from; row <= to; row++) rows[row].push(ax + ((row + 0.5 - ay) / (by - ay)) * (bx - ax));
  }
  rows.forEach((xs, row) => {
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const to = Math.min(BOARD_W - 1, Math.floor(xs[k + 1] - 0.5));
      for (let col = Math.max(0, Math.ceil(xs[k] - 0.5)); col <= to; col++) cells[row * BOARD_W + col] = 1;
    }
  });
}

/** `role` ist die Rolle der Seite, die sich verstecken will. */
export function viewGrid(map: BattleMap, role: 'attacker' | 'defender'): ViewGrid {
  const cached = gridCache.get(map)?.[role];
  if (cached) return cached;
  const own = map.zones[role];
  const enemy = map.zones[role === 'attacker' ? 'defender' : 'attacker'];
  const n = BOARD_W * BOARD_H;
  const g: ViewGrid = {
    start: new Float32Array(n), moved: new Float32Array(n),
    startNear: new Float32Array(n), movedNear: new Float32Array(n),
    dense: new Uint8Array(n), enemyDist: new Float32Array(n),
  };
  const solids = mapSolids(map);
  const inSolid = (p: Pt) => solids.some((s) => pointInPoly(p, s.poly));
  const denseAreas = map.areas.filter((a) => a.dense);
  for (let i = 0; i < n; i++) {
    const c: Pt = [(i % BOARD_W) + 0.5, Math.floor(i / BOARD_W) + 0.5];
    g.enemyDist[i] = distToPoly(c, enemy);
    g.dense[i] = denseAreas.some((a) => a.polys.some((p) => pointInPoly(c, p))) ? 1 : 0;
  }
  const counts = { start: 0, moved: 0 };
  const seen = new Uint8Array(n);
  for (let vx = VIEW_STEP / 2; vx < BOARD_W; vx += VIEW_STEP) {
    for (let vy = VIEW_STEP / 2; vy < BOARD_H; vy += VIEW_STEP) {
      const v: Pt = [vx, vy];
      const d = distToPoly(v, enemy);
      if (d > ENEMY_MOVE || pointInPoly(v, own) || inSolid(v)) continue;
      const kind = d === 0 ? 'start' : 'moved';
      counts[kind]++;
      const far = g[kind];
      const near = kind === 'start' ? g.startNear : g.movedNear;
      const e = 0.01;
      const standing = new Set(
        areasTouching(map, [[vx - e, vy - e], [vx + e, vy - e], [vx, vy + e]]).map((a) => a.id)
      );
      const region = visibilityPolygon(map, v, standing, { walls: true });
      seen.fill(0);
      for (const poly of [region.main, ...region.extra]) fillCells(poly, seen);
      for (let i = 0; i < n; i++) {
        if (!seen[i]) continue;
        const x = (i % BOARD_W) + 0.5;
        const y = Math.floor(i / BOARD_W) + 0.5;
        far[i]++;
        if (Math.hypot(x - vx, y - vy) <= DETECTION_RANGE) near[i]++;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    g.start[i] /= Math.max(1, counts.start);
    g.startNear[i] /= Math.max(1, counts.start);
    g.moved[i] /= Math.max(1, counts.moved);
    g.movedNear[i] /= Math.max(1, counts.moved);
  }
  gridCache.set(map, { ...gridCache.get(map), [role]: g });
  return g;
}

export interface Exposure {
  start: number;
  moved: number;
  hidden: boolean;
}

/** Einsehbarkeit einer Einheit: das auffälligste Modell zählt halb, der Durchschnitt halb. */
function exposureAt(
  g: ViewGrid, form: Array<{ x: number; y: number }>, radii: number[], cx: number, cy: number, small: boolean
): Exposure {
  let maxS = 0, sumS = 0, maxM = 0, sumM = 0;
  let hidden = small;
  form.forEach((f, i) => {
    const x = cx + f.x;
    const y = cy + f.y;
    const r = radii[i] * 0.8;
    const inDense = small && g.dense[cellOf(x, y)] === 1;
    if (!inDense) hidden = false;
    const S = inDense ? g.startNear : g.start;
    const M = inDense ? g.movedNear : g.moved;
    let s = 0;
    let m = 0;
    for (const [ox, oy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
      const c = cellOf(x + ox, y + oy);
      s = Math.max(s, S[c]);
      m = Math.max(m, M[c]);
    }
    maxS = Math.max(maxS, s);
    maxM = Math.max(maxM, m);
    sumS += s;
    sumM += m;
  });
  const n = Math.max(1, form.length);
  return { start: (maxS + sumS / n) / 2, moved: (maxM + sumM / n) / 2, hidden };
}

/** Einsehbarkeit der Einheit an ihrer aktuellen Position. */
export function unitExposure(u: BattleUnit, map: BattleMap, role: 'attacker' | 'defender', dsMap: DsMap): Exposure {
  const alive = aliveModels(u);
  const radii = alive.map((m) => Math.max(modelBase(dsMap, m).w, modelBase(dsMap, m).l) / 2);
  return exposureAt(viewGrid(map, role), alive, radii, 0, 0, canHide(dsMap.get(u.dsId)?.keywords ?? []));
}

// --- Aufträge ------------------------------------------------------------------------

type Job = 'home' | 'infiltrate' | 'scout' | 'shoot' | 'melee' | 'hold' | 'support' | 'screen';

const ORDER: Job[] = ['home', 'infiltrate', 'shoot', 'melee', 'hold', 'scout', 'support', 'screen'];
const RESERVE_LIMIT = 0.5;
/** Ab dieser Einsehbarkeit gilt ein Platz nicht mehr als sicher. */
const UNSAFE = 0.2;

export interface DeployInput {
  /** Alle Einheiten der Seite. */
  units: BattleUnit[];
  /** Modelle auf dem Tisch, die nicht zur Seite gehören. */
  enemyOnTable: Poly[];
  role: 'attacker' | 'defender';
  map: BattleMap;
  dsMap: DsMap;
  ratings: Map<string, UnitRating>;
  threat: Threat;
}

function describe(e: Exposure): string {
  if (e.start < 0.005 && e.moved < 0.005) return e.hidden ? 'Hidden' : 'nicht einsehbar';
  if (e.start < 0.005) return 'erst nach einer gegnerischen Bewegung zu sehen';
  return `aus ${Math.max(1, Math.round(e.start * 100))} % der Gegnerzone zu sehen`;
}

/**
 * Taktische Grundaufstellung. Sie rechnet immer damit, den zweiten Zug zu haben, weil der erste
 * Zug erst nach der Aufstellung ausgewürfelt wird. Einheiten, die schon stehen, bleiben stehen.
 */
export function tacticalDeploy(input: DeployInput): BattleUnit[] {
  const { map, dsMap, role, ratings, threat } = input;
  const zone = map.zones[role];
  const enemyZone = map.zones[role === 'attacker' ? 'defender' : 'attacker'];
  const grid = viewGrid(map, role);
  const waiting = input.units.filter((u) => u.reserve && aliveModels(u).length > 0);
  const standing = input.units.filter((u) => !u.reserve).flatMap((u) => aliveModels(u).map((m) => modelPoly(dsMap, m)));
  const placement = new Placement(map, dsMap, [...standing, ...input.enemyOnTable]);
  const traits = new Map<string, UnitTraits>(waiting.map((u) => [u.id, unitTraits(u, dsMap)]));
  const rating = (u: BattleUnit): UnitRating =>
    ratings.get(u.id) ?? { role: 'Bruiser', ranged: 1, melee: 1, pts: 100 };
  const move = (u: BattleUnit) => modelProfile(dsMap.get(u.dsId), aliveModels(u)[0].line)?.m ?? 6;
  const oc = (u: BattleUnit) =>
    aliveModels(u).reduce((s, m) => s + (modelProfile(dsMap.get(m.dsId), m.line)?.oc ?? 0), 0);

  const result = new Map<string, BattleUnit>();
  const totalPts = input.units.reduce((s, u) => s + rating(u).pts, 0);
  let reservePts = 0;
  const toReserve = (u: BattleUnit, why: string): boolean => {
    if (reservePts + rating(u).pts > totalPts * RESERVE_LIMIT) return false;
    reservePts += rating(u).pts;
    result.set(u.id, { ...u, reserve: true, plan: `Reserve: ${why}` });
    return true;
  };

  // 1. Reserven: Flugzeuge immer, langsame Einheiten mit Deep Strike
  for (const u of waiting) {
    const t = traits.get(u.id)!;
    if (t.aircraft) result.set(u.id, { ...u, reserve: true, plan: 'Reserve: Aircraft starten immer dort' });
    else if (t.deepStrike && move(u) <= 5 && rating(u).role !== 'Utility') {
      toReserve(u, `Deep Strike, mit ${move(u)}″ zu Fuß zu langsam`);
    }
  }

  // 2. Aufträge verteilen
  const open = waiting.filter((u) => !result.has(u.id));
  const jobs = new Map<string, Job>();
  // Eine vorgeschobene Einheit bleibt immer für die Expansion übrig, weitere dürfen das Home-Ziel halten
  const isForward = (u: BattleUnit) => traits.get(u.id)!.infiltrators || traits.get(u.id)!.scouts > 0;
  const forwardCount = open.filter(isForward).length;
  const homeCandidates = open
    .filter((u) => oc(u) > 0 && (!isForward(u) || forwardCount > 1) && canHide(dsMap.get(u.dsId)?.keywords ?? []))
    .map((u) => {
      const r = rating(u);
      const heavy = r.role === 'Utility' ? 0 : r.role === 'Bruiser' ? 60 : 200;
      return { u, cost: r.pts + heavy + (isForward(u) ? 40 : 0) - (traits.get(u.id)!.secures ? 80 : 0) };
    })
    .sort((a, b) => a.cost - b.cost);
  const homeArea = map.areas.find((a) => a.objective === `${role}-home`);
  const homeHeld = standing.some((p) => areasTouching(map, p).some((a) => a === homeArea));
  if (homeArea && !homeHeld && homeCandidates.length > 0) jobs.set(homeCandidates[0].u.id, 'home');
  let screens = threat.deepStrike ? 1 : 0;
  for (const u of [...open].sort((a, b) => rating(a).pts - rating(b).pts)) {
    if (jobs.has(u.id)) continue;
    const t = traits.get(u.id)!;
    const r = rating(u);
    if (t.infiltrators) jobs.set(u.id, 'infiltrate');
    else if (t.scouts > 0 && (r.role === 'Utility' || r.role === 'Bruiser')) jobs.set(u.id, 'scout');
    else if (r.role === 'Utility') {
      jobs.set(u.id, screens > 0 ? 'screen' : 'support');
      if (screens > 0) screens--;
    } else if (r.ranged >= r.melee) jobs.set(u.id, 'shoot');
    else jobs.set(u.id, r.role === 'Anvil' || r.role === 'Hammer & Anvil' ? 'hold' : 'melee');
  }

  // 3. Ziele: zuerst die natürliche Expansion, dann das Zentrum, dann die zweite Expansion
  const zb = bbox(zone);
  const distToZone = (a: TerrainArea) => distToPoly(a.center, zone);
  const expansions = map.areas.filter((a) => a.objective === 'expansion').sort((a, b) => distToZone(a) - distToZone(b));
  const centers = map.areas.filter((a) => a.objective === 'central').sort((a, b) => distToZone(a) - distToZone(b));
  const goals = [...expansions.slice(0, 1), ...centers.slice(0, 1), ...expansions.slice(1)];
  let nextGoal = 0;
  const centerDist = (x: number, y: number) =>
    centers.length > 0 ? Math.min(...centers.map((a) => Math.hypot(a.center[0] - x, a.center[1] - y))) : Math.hypot(22 - x, 30 - y);

  /** Beste Sicht auf gegnerische Standorte, die nach einer normalen Bewegung erreichbar ist. */
  const laneCache = new Map<string, number>();
  const lane = (x: number, y: number, m: number): number => {
    const key = `${cellOf(x, y)}|${m}`;
    let best = laneCache.get(key);
    if (best === undefined) {
      best = 0;
      const r = Math.min(12, m);
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          const px = x + dx;
          const py = y + dy;
          if (dx * dx + dy * dy > r * r || px < 1 || py < 1 || px > BOARD_W - 1 || py > BOARD_H - 1) continue;
          const c = cellOf(px, py);
          best = Math.max(best, 0.6 * grid.start[c] + 0.4 * grid.moved[c]);
        }
      }
      laneCache.set(key, best);
    }
    return best;
  };

  const facing = zoneFacing(zone);
  const placedCenters: Pt[] = [];
  const queue = [...open].sort(
    (a, b) => ORDER.indexOf(jobs.get(a.id)!) - ORDER.indexOf(jobs.get(b.id)!) || footprint(b, dsMap) - footprint(a, dsMap)
  );

  for (const u of queue) {
    const job = jobs.get(u.id)!;
    const t = traits.get(u.id)!;
    const alive = aliveModels(u);
    const radii = alive.map((m) => Math.max(modelBase(dsMap, m).w, modelBase(dsMap, m).l) / 2);
    const small = canHide(dsMap.get(u.dsId)?.keywords ?? []);
    const m = move(u);
    const goal = ['infiltrate', 'scout', 'support'].includes(job) && goals.length > 0 ? goals[nextGoal++ % goals.length] : null;
    const range = Math.max(
      0, ...[u.dsId, u.leaderId].flatMap((id) => (id ? dsMap.get(id)?.weapons ?? [] : [])).filter((w) => !w.melee).map((w) => w.range_in)
    );
    const goalDist = (x: number, y: number) => (goal ? Math.hypot(goal.center[0] - x, goal.center[1] - y) : centerDist(x, y));

    const score = (cx: number, cy: number, e: Exposure): number => {
      // Wurzel, damit schon wenig Einsicht deutlich zählt: Was gesehen wird, wird beschossen
      const danger = Math.min(1, 1.8 * Math.sqrt(0.75 * e.start + 0.25 * e.moved)) * threat.shooting;
      const front = grid.enemyDist[cellOf(cx, cy)];
      switch (job) {
        case 'home': {
          const inside = homeArea ? homeArea.polys.some((p) => pointInPoly([cx, cy], p)) : false;
          return (inside ? 12 : 0) - 0.3 * Math.hypot(homeArea!.center[0] - cx, homeArea!.center[1] - cy) - 5 * danger;
        }
        case 'infiltrate':
          return -0.5 * goalDist(cx, cy) - 8 * danger;
        case 'scout':
          return -0.5 * Math.max(0, goalDist(cx, cy) - t.scouts) - 7 * danger;
        case 'melee':
          return -0.35 * centerDist(cx, cy) - 8 * danger;
        case 'hold':
          return -0.4 * centerDist(cx, cy) - 5 * danger;
        case 'support':
          return -0.25 * goalDist(cx, cy) - 8 * danger;
        case 'screen': {
          const gap = Math.min(14, ...placedCenters.map((p) => Math.hypot(p[0] - cx, p[1] - cy)));
          return 0.3 * gap + 0.15 * front - 3 * danger;
        }
        case 'shoot':
          return (
            6 * lane(cx, cy, m) - 10 * danger -
            0.3 * Math.max(0, front + 4 - (range + m)) -
            0.4 * Math.max(0, threat.charge - front)
          );
      }
    };

    const infiltrating = job === 'infiltrate';
    const box = infiltrating ? { x0: 0, y0: 0, x1: BOARD_W, y1: BOARD_H } : zb;
    const step = infiltrating ? 1 : 0.75;
    const allowed = infiltrating
      ? (p: Poly) => polyDistance(p, enemyZone) > 8 && input.enemyOnTable.every((q) => polyDistance(p, q) > 8)
      : (p: Poly) => polyWithin(p, zone);
    const spots: Array<{ x: number; y: number; f: number; s: number; e: Exposure }> = [];
    const forms = new Map([facing, facing + 90].map((f) => [f, formation(u, dsMap, f)]));
    for (const [f, form] of forms) {
      for (let x = box.x0 + step; x < box.x1; x += step) {
        for (let y = box.y0 + step; y < box.y1; y += step) {
          if (!infiltrating && !pointInPoly([x, y], zone)) continue;
          if (infiltrating && grid.enemyDist[cellOf(x, y)] < 8) continue;
          const e = exposureAt(grid, form, radii, x, y, small);
          spots.push({ x, y, f, s: score(x, y, e), e });
        }
      }
    }
    spots.sort((a, b) => b.s - a.s);
    let done: BattleUnit | null = null;
    for (const c of spots) {
      done = placement.fit(u, forms.get(c.f)!, c.x, c.y, c.f, allowed);
      if (!done) continue;
      // Kein sicherer Platz mehr: Einheiten mit Deep Strike lieber zurückhalten
      if (
        t.deepStrike && c.e.start * threat.shooting > UNSAFE && job !== 'home' && job !== 'infiltrate' &&
        toReserve(u, 'Deep Strike, kein Platz außer Sicht frei')
      ) {
        done = null;
        break;
      }
      placement.occupy(done);
      const reasons: Record<Job, string> = {
        home: t.secures ? 'Hält das Home-Ziel und kann es dauerhaft sichern' : 'Hält das Home-Ziel',
        infiltrate: goal?.objective === 'central' ? 'Infiltrator Richtung Zentrum' : 'Infiltrator sichert die Expansion',
        scout: `Scout ${t.scouts}″ Richtung ${goal?.objective === 'central' ? 'Zentrum' : 'Expansion'}`,
        shoot: lane(c.x, c.y, m) > 0.1 ? 'Fernkampf mit Schusslinie nach normaler Bewegung' : 'Fernkampf',
        melee: 'Nahkampf, wartet nah am Zentrum',
        hold: 'Zäh, soll das Zentrum halten',
        support: `Für Aktionen, nah ${goal?.objective === 'central' ? 'am Zentrum' : 'an der Expansion'}`,
        screen: 'Sichert das Hinterland gegen Deep Strike',
      };
      done = { ...done, plan: `${reasons[job]} · ${describe(c.e)}` };
      placedCenters.push([c.x, c.y]);
      break;
    }
    if (done) result.set(u.id, done);
  }

  // 4. Was taktisch keinen Platz fand, irgendwo in die Zone; sonst bleibt es neben dem Tisch
  const rest = waiting.filter((u) => !result.has(u.id));
  for (const u of autoDeploy(rest, zone, map, dsMap, placement)) {
    result.set(u.id, { ...u, plan: u.reserve ? 'Kein Platz mehr in der Zone' : 'Restplatz in der Zone' });
  }
  return input.units.map((u) => result.get(u.id) ?? u);
}
