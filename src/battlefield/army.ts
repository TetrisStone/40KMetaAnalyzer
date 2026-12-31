import { DraftListEntry } from '../analytics/listCheck';
import { generateLoadoutVariants, resolveUnitLoadout } from '../analytics/mathhammer';
import { WeaponProfile } from '../engine/crunch';
import { ForceDisposition } from '../engine/rules';
import { UnitBuffs } from '../engine/unitBuffs';
import { DatasheetFull, DatasheetModel } from '../types/domain';
import { baseForModel, BaseShape, compositionLines, placeBase } from './bases';
import { bbox, Box, boxesOverlap, Poly, polyDistance, polysOverlap, polyWithin, Pt } from './geometry';
import { mapSolids, onBoard } from './los';
import { BattleMap } from './maps';

export type SideId = 'own' | 'enemy';

export interface BattleModel {
  id: string;
  dsId: string;
  line: string;
  x: number;
  y: number;
  rot: number;
  /** Position zu Beginn der laufenden Bewegung. */
  sx: number;
  sy: number;
  /** Verbleibende Lebenspunkte, 0 = ausgeschaltet. */
  w: number;
}

export interface BattleUnit {
  id: string;
  side: SideId;
  name: string;
  dsId: string;
  leaderId: string | null;
  size: number;
  variantLabel?: string;
  buffs?: UnitBuffs;
  models: BattleModel[];
  /** Nicht auf dem Tisch (Reserve oder noch nicht aufgestellt). */
  reserve: boolean;
  /** Begründung der automatischen Aufstellung, bis die Einheit von Hand bewegt wird. */
  plan?: string;
  /** Zug-Nummer der letzten Fernkampfattacke (für „Hidden“). */
  shotTurn: number | null;
}

export interface ArmyMeta {
  label: string;
  factionId: string;
  disposition: ForceDisposition;
}

export type DsMap = Map<string, DatasheetFull>;

export function modelProfile(ds: DatasheetFull | undefined, line: string): DatasheetModel | undefined {
  return ds?.models.find((m) => m.line === line) ?? ds?.models[0];
}

export function modelBase(dsMap: DsMap, m: BattleModel): BaseShape {
  const ds = dsMap.get(m.dsId);
  return ds ? baseForModel(ds, modelProfile(ds, m.line)) : FALLBACK_BASE;
}

const FALLBACK_BASE: BaseShape = {
  kind: 'round', w: 1.26, l: 1.26, flying: false, estimated: true, label: '32 mm rund (geschätzt)',
  poly: Array.from({ length: 24 }, (_, i): Pt => {
    const a = (i / 24) * Math.PI * 2;
    return [Math.cos(a) * 0.63, Math.sin(a) * 0.63];
  }),
};

export function modelPoly(dsMap: DsMap, m: BattleModel): Poly {
  return placeBase(modelBase(dsMap, m), m.x, m.y, m.rot);
}

export function hasKeyword(ds: DatasheetFull | undefined, re: RegExp): boolean {
  return Boolean(ds?.keywords.some((k) => re.test(k)));
}

/** Baut aus einer Listen-Check- oder Turnierliste einzelne Modelle. */
export function buildUnits(side: SideId, entries: DraftListEntry[], dsMap: DsMap): BattleUnit[] {
  const units: BattleUnit[] = [];
  const counts = new Map<string, number>();
  for (const e of entries) {
    const ds = dsMap.get(e.datasheetId);
    if (!ds) continue;
    const leader = e.leaderId ? dsMap.get(e.leaderId) ?? null : null;
    for (let q = 0; q < Math.max(1, e.quantity); q++) {
      const { unitSize } = resolveUnitLoadout(ds, 'both', e.unitSize);
      const size = Math.max(1, unitSize);
      const id = `${side}-${units.length + 1}`;
      const models: BattleModel[] = [];
      const push = (d: DatasheetFull, line: string) => {
        models.push({
          id: `${id}-${models.length + 1}`,
          dsId: d.id, line, x: 0, y: 0, rot: 0, sx: 0, sy: 0,
          w: Math.max(1, modelProfile(d, line)?.w ?? 1),
        });
      };
      for (const line of compositionLines(ds, size)) push(ds, line);
      if (leader) {
        const ls = Math.max(1, resolveUnitLoadout(leader, 'both').unitSize);
        for (const line of compositionLines(leader, ls)) push(leader, line);
      }
      const base = leader ? `${ds.name} + ${leader.name}` : ds.name;
      const n = (counts.get(base) ?? 0) + 1;
      counts.set(base, n);
      units.push({
        id, side, name: base, dsId: ds.id, leaderId: leader?.id ?? null, size,
        variantLabel: e.variantLabel, buffs: e.buffs, models, reserve: true, shotTurn: null,
      });
    }
  }
  // Gleiche Einheiten durchnummerieren
  const seen = new Map<string, number>();
  for (const u of units) {
    if ((counts.get(u.name) ?? 0) < 2) continue;
    const n = (seen.get(u.name) ?? 0) + 1;
    seen.set(u.name, n);
    u.name = `${u.name} #${n}`;
  }
  return units;
}

function unitWeapons(ds: DatasheetFull, size: number, variantLabel?: string): WeaponProfile[] {
  if (variantLabel) {
    const v = generateLoadoutVariants(ds, 'both', size, true).find((x) => x.variantLabel === variantLabel);
    if (v) return v.weapons;
  }
  return resolveUnitLoadout(ds, 'both', size).weapons;
}

/**
 * Verteilt die Waffen der Einheit auf ihre Modelle. Die Datenbasis kennt nur Stückzahlen je
 * Einheit; Waffen gehen zuerst an passende Modell-Zeilen und an Modelle ohne Waffe derselben Phase.
 */
export function assignWeapons(unit: BattleUnit, dsMap: DsMap): Map<string, WeaponProfile[]> {
  const out = new Map<string, WeaponProfile[]>(unit.models.map((m) => [m.id, []]));
  const give = (weapons: WeaponProfile[], models: BattleModel[]) => {
    if (models.length === 0) return;
    const lineCount = new Map<string, number>();
    for (const m of models) lineCount.set(m.line, (lineCount.get(m.line) ?? 0) + 1);
    for (const melee of [false, true]) {
      const load = new Map<string, number>(models.map((m) => [m.id, 0]));
      const list = weapons.filter((w) => w.melee === melee && w.count > 0);
      list.sort((a, b) => b.count - a.count);
      for (const w of list) {
        const per = Math.floor(w.count / models.length);
        const rest = w.count % models.length;
        const order = models
          .map((m, i) => ({
            m, i, load: load.get(m.id)!, match: lineCount.get(m.line) === rest ? 0 : 1,
          }))
          .sort((a, b) => a.load - b.load || a.match - b.match || b.i - a.i);
        order.forEach(({ m }, idx) => {
          const n = per + (idx < rest ? 1 : 0);
          if (n === 0) return;
          out.get(m.id)!.push({ ...w, count: n });
          load.set(m.id, load.get(m.id)! + n);
        });
      }
    }
  };
  const ds = dsMap.get(unit.dsId);
  if (ds) {
    give(unitWeapons(ds, unit.size, unit.variantLabel), unit.models.slice(0, unit.size));
  }
  const leader = unit.leaderId ? dsMap.get(unit.leaderId) : undefined;
  if (leader) {
    const lm = unit.models.slice(unit.size);
    give(unitWeapons(leader, lm.length), lm);
  }
  return out;
}

export function aliveModels(u: BattleUnit): BattleModel[] {
  return u.models.filter((m) => m.w > 0);
}

/** Kohärenz (03.03): ≤ 2″ zu einem und ≤ 9″ zu jedem anderen Modell der Einheit. */
export function isCoherent(u: BattleUnit, dsMap: DsMap): boolean {
  const polys = aliveModels(u).map((m) => modelPoly(dsMap, m));
  if (polys.length < 2) return true;
  return polys.every((p, i) => {
    let near = false;
    for (let j = 0; j < polys.length; j++) {
      if (i === j) continue;
      const d = polyDistance(p, polys[j]);
      if (d > 9 + 1e-3) return false;
      if (d <= 2 + 1e-3) near = true;
    }
    return near;
  });
}

/** Aufstellung einer Einheit als Block um den Nullpunkt, Front zeigt nach `facing`. */
export function formation(unit: BattleUnit, dsMap: DsMap, facing: number): Array<{ x: number; y: number }> {
  const alive = aliveModels(unit);
  const bases = alive.map((m) => modelBase(dsMap, m));
  const n = alive.length;
  const gap = 0.12;
  const cols = n <= 3 ? n : n <= 6 ? 3 : n <= 12 ? 5 : 6;
  const rows: number[][] = [];
  for (let i = 0; i < n; i += cols) rows.push(Array.from({ length: Math.min(cols, n - i) }, (_, k) => i + k));
  const rowLen = rows.map((r) => Math.max(...r.map((i) => bases[i].l)) + gap);
  const a = (facing * Math.PI) / 180;
  const out: Array<{ x: number; y: number }> = new Array(n);
  let y = -rowLen.reduce((s, l) => s + l, 0) / 2;
  rows.forEach((r, ri) => {
    let x = -r.reduce((s, i) => s + bases[i].w + gap, 0) / 2;
    for (const i of r) {
      const w = bases[i].w + gap;
      const px = x + w / 2;
      const py = y + rowLen[ri] / 2;
      out[i] = { x: px * Math.cos(a) - py * Math.sin(a), y: px * Math.sin(a) + py * Math.cos(a) };
      x += w;
    }
    y += rowLen[ri];
  });
  return out;
}

/** Blick von der Zone zur Tischmitte, auf 90° gerundet. */
export function zoneFacing(zone: Poly): number {
  const zb = bbox(zone);
  const dx = 22 - (zb.x0 + zb.x1) / 2;
  const dy = 30 - (zb.y0 + zb.y1) / 2;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 90 : 270) : dy > 0 ? 180 : 0;
}

/** Bereits belegte Fläche beim Aufstellen; prüft und belegt Plätze für ganze Einheiten. */
export class Placement {
  private taken: Array<{ poly: Poly; box: Box }>;
  private solids: Array<{ poly: Poly; box: Box }>;

  constructor(private map: BattleMap, private dsMap: DsMap, occupied: Poly[] = []) {
    this.taken = occupied.map((poly) => ({ poly, box: bbox(poly) }));
    this.solids = mapSolids(map);
  }

  /** Die Einheit an (cx, cy), falls jedes Modell dort erlaubt ist; sonst null. Belegt noch nichts. */
  fit(
    u: BattleUnit,
    form: Array<{ x: number; y: number }>,
    cx: number,
    cy: number,
    facing: number,
    allowed: (base: Poly) => boolean
  ): BattleUnit | null {
    const bases = aliveModels(u).map((m) => modelBase(this.dsMap, m));
    const blocksTerrain = !hasKeyword(this.dsMap.get(u.dsId), /^(infantry|beasts?|swarms?|mobile)$/i);
    const rad = Math.max(...form.map((p, i) => Math.hypot(p.x, p.y) + Math.max(bases[i].w, bases[i].l) / 2));
    const area: Box = { x0: cx - rad, y0: cy - rad, x1: cx + rad, y1: cy + rad };
    const nearT = this.taken.filter((t) => boxesOverlap(t.box, area));
    const nearS = this.solids.filter((s) => boxesOverlap(s.box, area));
    for (let i = 0; i < form.length; i++) {
      const p = placeBase(bases[i], cx + form[i].x, cy + form[i].y, facing);
      if (
        !onBoard(p) ||
        !allowed(p) ||
        nearT.some((t) => polysOverlap(t.poly, p)) ||
        nearS.some((s) => polysOverlap(s.poly, p)) ||
        (blocksTerrain && this.map.parts.some((q) => q.density === 'dense' && polysOverlap(q.poly, p)))
      ) {
        return null;
      }
    }
    let k = 0;
    return {
      ...u,
      reserve: false,
      models: u.models.map((m) => {
        if (m.w <= 0) return m;
        const p = form[k++];
        const x = cx + p.x;
        const y = cy + p.y;
        return { ...m, x, y, sx: x, sy: y, rot: ((facing % 360) + 360) % 360 };
      }),
    };
  }

  occupy(u: BattleUnit): void {
    for (const m of aliveModels(u)) {
      const poly = modelPoly(this.dsMap, m);
      this.taken.push({ poly, box: bbox(poly) });
    }
  }
}

/**
 * Stellt Einheiten ohne Taktik in ihrer Zone auf (große zuerst, möglichst nah an der Zonenmitte).
 * Was nicht passt, bleibt in Reserve.
 */
export function autoDeploy(
  units: BattleUnit[],
  zone: Poly,
  map: BattleMap,
  dsMap: DsMap,
  occupied: Poly[] | Placement = []
): BattleUnit[] {
  const zb = bbox(zone);
  const mid: Pt = [(zb.x0 + zb.x1) / 2, (zb.y0 + zb.y1) / 2];
  const facing = zoneFacing(zone);
  const placement = occupied instanceof Placement ? occupied : new Placement(map, dsMap, occupied);
  const spots: Pt[] = [];
  for (let x = zb.x0 + 0.75; x < zb.x1; x += 0.75) {
    for (let y = zb.y0 + 0.75; y < zb.y1; y += 0.75) spots.push([x, y]);
  }
  spots.sort((a, b) => Math.hypot(a[0] - mid[0], a[1] - mid[1]) - Math.hypot(b[0] - mid[0], b[1] - mid[1]));
  const placed = new Map<string, BattleUnit>();
  for (const u of [...units].sort((a, b) => footprint(b, dsMap) - footprint(a, dsMap))) {
    let done: BattleUnit | null = null;
    for (const f of [facing, facing + 90]) {
      const form = formation(u, dsMap, f);
      for (const [cx, cy] of spots) {
        done = placement.fit(u, form, cx, cy, f, (p) => polyWithin(p, zone));
        if (done) break;
      }
      if (done) break;
    }
    if (done) placement.occupy(done);
    placed.set(u.id, done ?? { ...u, reserve: true });
  }
  return units.map((u) => placed.get(u.id)!);
}

/** Summe der Base-Flächen, für die Reihenfolge beim Aufstellen. */
export function footprint(u: BattleUnit, dsMap: DsMap): number {
  return aliveModels(u).reduce((s, m) => {
    const b = modelBase(dsMap, m);
    return s + b.w * b.l;
  }, 0);
}
