import {
  AbilityMode,
  buildAbilityBatches,
  datasheetToTarget,
  getActiveAbilityEffects,
} from '../analytics/mathhammer';
import {
  CombatContext,
  computeHitProbs,
  computeSaveProbability,
  computeWoundProbs,
  crunchBatches,
  CrunchResult,
  matchesTargetCondition,
  Modifiers,
  resolveTargetInv,
  TargetProfile,
  WeaponEvalBatch,
  WeaponKeyword,
  WeaponProfile,
} from '../engine/crunch';
import { Dist, parseDiceExpr } from '../engine/dice';
import { RulesConfig } from '../engine/rules';
import { mergeUnitBuffsIntoCtx, mergeUnitBuffsIntoMods, unitBuffsToAbilityEffects } from '../engine/unitBuffs';
import { resolvePhaseInv } from '../lib/invFormat';
import {
  aliveModels,
  assignWeapons,
  BattleModel,
  BattleUnit,
  DsMap,
  hasKeyword,
  modelPoly,
  modelProfile,
} from './army';
import { polyDistance } from './geometry';
import { DETECTION_RANGE, LosOptions, makeObserver, Observer, sightBetween, canHide, inDenseArea } from './los';
import { BattleMap } from './maps';

export type Phase = 'ranged' | 'melee';

export const ENGAGEMENT_RANGE = 2;

export function weaponKey(w: WeaponProfile): string {
  return `${w.melee ? 'M' : 'R'}|${w.name}|${w.id ?? ''}`;
}

export function hasWeaponKw(w: WeaponProfile, kw: string): boolean {
  return w.kws.some((k) => k.kw.toLowerCase() === kw);
}

export interface EngagementInput {
  map: BattleMap;
  dsMap: DsMap;
  attackers: Array<{ unit: BattleUnit; modelIds: Set<string> }>;
  target: BattleUnit;
  phase: Phase;
  /** Aktuelle Zug-Nummer, für „Hidden“. */
  turn: number;
  abilityMode: AbilityMode;
  mods: Modifiers;
  ctx: CombatContext;
  rules: RulesConfig;
  los: LosOptions;
  /** Reichweite und Sicht ignorieren (reine Rechnung). */
  ignorePositions: boolean;
  disabledWeapons: Set<string>;
}

export interface EngagementWeapon {
  key: string;
  weapon: WeaponProfile;
  count: number;
  halfRange: number;
  cover: number;
  outOfRange: number;
  noSight: number;
}

export interface Engagement {
  target: TargetProfile;
  result: CrunchResult | null;
  batches: WeaponEvalBatch[];
  weapons: EngagementWeapon[];
  minDistance: number;
  modelsTotal: number;
  modelsActive: number;
  notes: string[];
}

export function isStealthy(unit: BattleUnit, dsMap: DsMap): boolean {
  const ids = [unit.dsId, ...(unit.leaderId ? [unit.leaderId] : [])];
  return ids.every((id) => dsMap.get(id)?.abilities.some((a) => /^stealth$/i.test(a.name.trim())));
}

/** Zielprofil aus den noch lebenden Modellen; der angeschlossene Charakter fällt zuletzt. */
export function targetProfile(
  unit: BattleUnit,
  dsMap: DsMap,
  buffs = unit.buffs
): { target: TargetProfile; initialState?: Float64Array; models: BattleModel[] } | null {
  const alive = aliveModels(unit);
  const body = alive.filter((m) => m.dsId === unit.dsId);
  const pool = body.length > 0 ? body : alive;
  if (pool.length === 0) return null;
  const ds = dsMap.get(pool[0].dsId);
  if (!ds) return null;
  const base = datasheetToTarget(ds, unit.size);
  const lines = new Map<string, number>();
  for (const m of pool) lines.set(m.line, (lines.get(m.line) ?? 0) + 1);
  const line = [...lines.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const target: TargetProfile = { ...base, models: pool.length };
  const prof = modelProfile(ds, line);
  if (prof && prof.line !== ds.models[0]?.line) {
    const inv = resolvePhaseInv(prof);
    Object.assign(target, {
      t: prof.t, sv: prof.sv, w: prof.w, inv: prof.inv,
      inv_ranged: inv.invRanged, inv_melee: inv.invMelee, inv_conditional: inv.invConditional,
    });
  }
  if (buffs?.defInvOverride) {
    const better = (v: number | null | undefined) => (v ? Math.min(v, buffs.defInvOverride!) : buffs.defInvOverride!);
    target.inv = better(target.inv);
    target.inv_ranged = better(target.inv_ranged);
    target.inv_melee = better(target.inv_melee);
    target.inv_conditional = false;
  }
  if (buffs?.defFnpOverride) target.fnp = Math.min(target.fnp ?? 7, buffs.defFnpOverride);
  if (buffs?.defDamageReduction) {
    target.damage_reduction = Math.max(target.damage_reduction ?? 0, buffs.defDamageReduction);
  }
  // Bereits verwundetes Modell als Startzustand übernehmen
  const W = Math.max(1, target.w);
  const wounded = Math.min(W, ...pool.map((m) => m.w));
  let initialState: Float64Array | undefined;
  if (wounded < W) {
    initialState = new Float64Array(pool.length * W + 1);
    initialState[(pool.length - 1) * W + wounded] = 1;
  }
  return { target, initialState, models: pool };
}

export function computeEngagement(input: EngagementInput): Engagement | null {
  const { map, dsMap, phase, rules } = input;
  const tp = targetProfile(input.target, dsMap);
  if (!tp) return null;
  const targetUnit = input.target;
  const targetModels = aliveModels(targetUnit);
  const onTable = !targetUnit.reserve;
  const targetObs = onTable
    ? targetModels.map((m) => ({
        m,
        obs: makeObserver(map, modelPoly(dsMap, m), [m.x, m.y]),
        small: canHide(dsMap.get(m.dsId)?.keywords ?? []),
      }))
    : [];
  const hiddenPossible = targetUnit.shotTurn === null || input.turn - targetUnit.shotTurn > 1;
  const stealth = input.ctx.target_stealth || isStealthy(targetUnit, dsMap);
  const notes: string[] = [];

  const stats = new Map<string, EngagementWeapon>();
  const groups = new Map<
    string,
    { unit: BattleUnit; dsId: string; ctx: CombatContext; weapons: Map<string, WeaponProfile> }
  >();
  let minDistance = Infinity;
  let modelsTotal = 0;
  let modelsActive = 0;
  let plungeUsed = false;

  for (const { unit, modelIds } of input.attackers) {
    const assigned = assignWeapons(unit, dsMap);
    for (const m of aliveModels(unit)) {
      if (!modelIds.has(m.id)) continue;
      modelsTotal++;
      const ds = dsMap.get(m.dsId);
      const positions = !input.ignorePositions && onTable && !unit.reserve;
      let distance = Infinity;
      let visibleDistance = Infinity;
      let cover = targetObs.length > 0;
      if (onTable && !unit.reserve) {
        const obs: Observer = makeObserver(map, modelPoly(dsMap, m), [m.x, m.y]);
        for (const t of targetObs) {
          const d = polyDistance(obs.poly, t.obs.poly);
          distance = Math.min(distance, d);
          if (phase === 'melee') continue;
          const s = sightBetween(map, obs, t.obs, input.los);
          const hidden =
            t.small && hiddenPossible && d > DETECTION_RANGE && inDenseArea(map, t.obs.areaIds);
          if (s.visible && !hidden) visibleDistance = Math.min(visibleDistance, d);
          if (!((t.small && t.obs.areaIds.size > 0) || !s.full)) cover = false;
        }
        minDistance = Math.min(minDistance, distance);
      }
      const plunging = hasKeyword(ds, /^towering$/i) && distance <= 12;
      let active = false;
      for (const w of assigned.get(m.id) ?? []) {
        if (w.melee !== (phase === 'melee')) continue;
        const key = weaponKey(w);
        let st = stats.get(key);
        if (!st) {
          st = { key, weapon: { ...w, count: 0 }, count: 0, halfRange: 0, cover: 0, outOfRange: 0, noSight: 0 };
          stats.set(key, st);
        }
        const indirect = hasWeaponKw(w, 'indirect fire');
        const reach = indirect ? distance : visibleDistance;
        if (positions && phase === 'ranged') {
          if (distance > w.range_in + 1e-3) {
            st.outOfRange += w.count;
            continue;
          }
          if (reach > w.range_in + 1e-3) {
            st.noSight += w.count;
            continue;
          }
        }
        if (input.disabledWeapons.has(key)) continue;
        const half = positions && phase === 'ranged' && reach <= w.range_in / 2 + 1e-3;
        const inCover = positions && phase === 'ranged' && cover;
        st.count += w.count;
        if (half) st.halfRange += w.count;
        if (inCover) st.cover += w.count;
        active = true;
        const plunge = positions && phase === 'ranged' && plunging;
        if (plunge) plungeUsed = true;
        const gk = `${unit.id}|${m.dsId}|${half}|${inCover}|${plunge}`;
        let g = groups.get(gk);
        if (!g) {
          const own = mergeUnitBuffsIntoCtx(input.ctx, unit.buffs);
          g = {
            unit, dsId: m.dsId, weapons: new Map(),
            ctx: {
              ...own,
              half_range: positions ? half : own.half_range,
              target_in_cover: input.ctx.target_in_cover || inCover,
              target_stealth: stealth,
              plunging_fire: input.ctx.plunging_fire || plunge,
            },
          };
          groups.set(gk, g);
        }
        const prev = g.weapons.get(key);
        g.weapons.set(key, { ...w, count: (prev?.count ?? 0) + w.count });
      }
      if (active) modelsActive++;
    }
  }

  const def = targetUnit.buffs;
  const batches: WeaponEvalBatch[] = [];
  for (const g of groups.values()) {
    const ds = dsMap.get(g.dsId);
    if (!ds) continue;
    let mods = mergeUnitBuffsIntoMods(input.mods, g.unit.buffs);
    if (def) {
      mods = {
        ...mods,
        hit_mods: def.defHitMod ? [...mods.hit_mods, def.defHitMod] : mods.hit_mods,
        wound_mods: def.defWoundMod ? [...mods.wound_mods, def.defWoundMod] : mods.wound_mods,
        ap_mod: mods.ap_mod + (def.defApMod ?? 0),
        save_mods: def.defSaveMod ? [...mods.save_mods, def.defSaveMod] : mods.save_mods,
      };
    }
    const effects = [
      ...getActiveAbilityEffects(ds, input.abilityMode),
      ...unitBuffsToAbilityEffects(g.unit.buffs),
    ];
    batches.push(...buildAbilityBatches([...g.weapons.values()], tp.target, mods, g.ctx, effects));
  }

  if (plungeUsed) notes.push('Plunging Fire (Towering ≤ 12″): +1 BS');
  if (stealth && phase === 'ranged') notes.push('Ziel hat Stealth: −1 BS');
  if (targetUnit.leaderId && tp.models.some((m) => m.dsId === targetUnit.dsId)) {
    notes.push('Gerechnet gegen den Trupp ohne angeschlossenen Charakter');
  }
  if (new Set(tp.models.map((m) => m.line)).size > 1) {
    notes.push('Gemischte Einheit: gerechnet mit dem häufigsten Modellprofil');
  }

  return {
    target: tp.target,
    result: batches.length > 0 ? crunchBatches(batches, tp.target, rules, false, tp.initialState) : null,
    batches,
    weapons: [...stats.values()],
    minDistance,
    modelsTotal,
    modelsActive,
    notes,
  };
}

// ---------------------------------------------------------------------------
// Würfel
// ---------------------------------------------------------------------------

export type Rng = () => number;

export function d6(rng: Rng = Math.random): number {
  return 1 + Math.floor(rng() * 6);
}

function sample(dist: Dist, rng: Rng): number {
  let r = rng();
  let last = 0;
  for (const [k, p] of Object.entries(dist)) {
    last = Number(k);
    r -= p;
    if (r <= 0) return last;
  }
  return last;
}

export interface RollStep {
  label: string;
  need: string;
  dice: Array<{ v: number; ok: boolean; crit?: boolean; rerolled?: boolean }>;
}

export interface WeaponRoll {
  name: string;
  count: number;
  attacks: number;
  steps: RollStep[];
  damage: number[];
}

export interface AttackRoll {
  weapons: WeaponRoll[];
  kills: number;
  damage: number;
  /** Verbleibende Lebenspunkte des angeschlagenen Modells nach dem Angriff (0 = keins). */
  woundsLeft: number;
  modelsLeft: number;
}

function kwDist(w: WeaponProfile, name: string, keywords: string[]): Dist | null {
  const list = w.kws.filter((k: WeaponKeyword) => k.kw.toLowerCase() === name);
  let best: Dist | null = null;
  let mean = -1;
  for (const k of list) {
    let expr = k.arg?.trim() || String(k.num ?? 1);
    const pipe = expr.indexOf('|');
    if (pipe >= 0) {
      if (!matchesTargetCondition(expr.slice(pipe + 1), keywords)) continue;
      expr = expr.slice(0, pipe).trim() || String(k.num ?? 1);
    }
    const p = parseDiceExpr(expr);
    if (p.valid && p.mean > mean) {
      mean = p.mean;
      best = p.dist;
    }
  }
  return best;
}

function kwFor(w: WeaponProfile, name: string, keywords: string[]): boolean {
  return w.kws.some((k) => k.kw.toLowerCase() === name && matchesTargetCondition(k.arg, keywords));
}

/**
 * Würfelt einen Angriff einmal komplett aus (Treffer, Verwundung, Rettung, Schaden) – mit denselben
 * Modifikatoren und Sonderregeln wie die Wahrscheinlichkeitsrechnung.
 */
export function rollAttack(
  batches: WeaponEvalBatch[],
  target: TargetProfile,
  rules: RulesConfig,
  startWounds: number,
  rng: Rng = Math.random
): AttackRoll {
  let models = target.models;
  let w = Math.min(target.w, startWounds);
  let total = 0;
  const out: WeaponRoll[] = [];
  const hurt = (dmg: number, spill: boolean) => {
    if (models <= 0 || dmg <= 0) return;
    let left = dmg;
    while (left > 0 && models > 0) {
      const d = Math.min(left, w);
      total += d;
      w -= d;
      left -= d;
      if (w <= 0) {
        models--;
        w = models > 0 ? target.w : 0;
        if (!spill) break;
      }
    }
  };

  for (const b of batches) {
    const mods = b.mods!;
    const ctx = b.ctx!;
    for (const wp of [...b.weapons].sort((p, q) => mean(q.damage) - mean(p.damage))) {
      if (wp.count <= 0) continue;
      const kws = target.keywords;
      const brackets = Math.floor(target.models / 5);
      let attacks = 0;
      const rapid = !wp.melee && ctx.half_range ? kwDist(wp, 'rapid fire', kws) : null;
      const perFive = wp.melee
        ? ctx.all_attacks_same_unit ? kwDist(wp, 'cleave', kws) : null
        : kwDist(wp, 'blast', kws);
      for (let i = 0; i < wp.count; i++) {
        attacks += sample(wp.attacks, rng);
        if (rapid) attacks += sample(rapid, rng);
        if (perFive) for (let j = 0; j < brackets; j++) attacks += sample(perFive, rng);
      }
      const steps: RollStep[] = [];

      // Treffer
      const hp = computeHitProbs(wp, mods, ctx, rules);
      const indirect = hasWeaponKw(wp, 'indirect fire');
      const lethal = kwFor(wp, 'lethal hits', kws) || mods.add_lethal;
      const sustained = mods.add_sustained > 0
        ? { [mods.add_sustained]: 1 } as Dist
        : kwDist(wp, 'sustained hits', kws);
      let rolledHits = 0;
      let autoWounds = 0;
      if (hp.effectiveSkill === null) {
        rolledHits = attacks;
      } else {
        const critOn = Math.max(2, Math.min(6, mods.crit_hit_on));
        const judge = (v: number) => {
          const fail = v === 1 || (indirect && (ctx.indirect_spotted ? v <= 3 : v <= 5));
          const crit = !fail && v >= critOn;
          return { v, crit, ok: crit || (!fail && v + hp.effectiveHitMod >= hp.effectiveSkill!) };
        };
        const dice = Array.from({ length: attacks }, () => {
          let r = judge(d6(rng));
          const rr = indirect ? 'none' : mods.reroll_hits;
          if (!r.ok && (rr === 'fails' || (rr === 'ones' && r.v === 1))) {
            r = { ...judge(d6(rng)), rerolled: true } as typeof r;
          }
          return r;
        });
        steps.push({ label: 'Treffer', need: fmtNeed(hp.effectiveSkill, hp.effectiveHitMod), dice });
        for (const r of dice) {
          if (!r.ok) continue;
          if (r.crit) {
            if (sustained) rolledHits += sample(sustained, rng);
            if (lethal) autoWounds++;
            else rolledHits++;
          } else rolledHits++;
        }
      }

      // Verwundung
      const wpb = computeWoundProbs(wp, target, mods, ctx, rules);
      const dev = kwFor(wp, 'devastating wounds', kws) || mods.add_dev;
      const critWound = woundCritOn(wp, target, mods);
      const twin = hasWeaponKw(wp, 'twin-linked');
      const judgeW = (v: number) => {
        const crit = v !== 1 && v >= critWound;
        return { v, crit, ok: crit || (v !== 1 && v + wpb.effectiveWoundMod >= wpb.woundNeed) };
      };
      const wd = Array.from({ length: rolledHits }, () => {
        let r = judgeW(d6(rng));
        const rr = twin ? 'fails' : mods.reroll_wounds;
        if (!r.ok && (rr === 'fails' || (rr === 'ones' && r.v === 1))) {
          r = { ...judgeW(d6(rng)), rerolled: true } as typeof r;
        }
        return r;
      });
      if (wd.length > 0) {
        steps.push({ label: 'Verwundung', need: fmtNeed(wpb.woundNeed, wpb.effectiveWoundMod), dice: wd });
      }
      let devs = 0;
      let saves = autoWounds;
      for (const r of wd) {
        if (!r.ok) continue;
        if (r.crit && dev) devs++;
        else saves++;
      }

      // Rettungswürfe
      const inv = resolveTargetInv(target, wp.melee, ctx);
      const { pSave } = computeSaveProbability(target.sv, inv, wp.ap + mods.ap_mod, mods.save_mods, rules);
      const need = 7 - Math.round(pSave * 6);
      const sd = Array.from({ length: saves }, () => {
        const v = d6(rng);
        return { v, ok: v >= need };
      });
      if (sd.length > 0) steps.push({ label: 'Rettung', need: need > 6 ? 'keine' : `${need}+`, dice: sd });

      // Schaden
      const melta = ctx.half_range ? kwDist(wp, 'melta', kws) : null;
      const dmgOnce = (isDev: boolean) => {
        const dr = !isDev || rules.DR_APPLIES_TO_DEV_WOUNDS;
        let d = sample(wp.damage, rng);
        if (dr && target.halve_damage) d = Math.ceil(d / 2);
        if (melta) d += sample(melta, rng);
        d = Math.max(rules.DAMAGE_MIN, d + mods.dmg_mod - (dr ? target.damage_reduction ?? 0 : 0));
        if (target.fnp && target.fnp >= 2 && target.fnp <= 6) {
          let through = 0;
          for (let i = 0; i < d; i++) if (d6(rng) < target.fnp) through++;
          d = through;
        }
        return d;
      };
      const damage: number[] = [];
      for (const r of sd) {
        if (r.ok) continue;
        const d = dmgOnce(false);
        damage.push(d);
        hurt(d, false);
      }
      for (let i = 0; i < devs; i++) {
        const d = dmgOnce(true);
        damage.push(d);
        hurt(d, rules.DEV_WOUNDS_SPILL);
      }
      out.push({ name: wp.name, count: wp.count, attacks, steps, damage });
    }
  }
  return { weapons: out, kills: target.models - models, damage: total, woundsLeft: w, modelsLeft: models };
}

function mean(d: Dist): number {
  return Object.entries(d).reduce((s, [k, p]) => s + Number(k) * p, 0);
}

function fmtNeed(need: number, mod: number): string {
  return `${need}+${mod ? ` (Wurf ${mod > 0 ? '+' : '−'}${Math.abs(mod)})` : ''}`;
}

function woundCritOn(w: WeaponProfile, target: TargetProfile, mods: Modifiers): number {
  let best = mods.crit_wound_on;
  for (const k of w.kws) {
    const l = k.kw.toLowerCase();
    if (l !== 'anti' && !l.startsWith('anti-')) continue;
    const cond = (k.arg ? k.arg : l.replace(/^anti-/, '')).trim();
    if (cond && k.num && k.num >= 2 && matchesTargetCondition(cond, target.keywords)) best = Math.min(best, k.num);
  }
  return Math.max(2, Math.min(6, best));
}

// ---------------------------------------------------------------------------
// Bewegungs- und Bedrohungsreichweiten
// ---------------------------------------------------------------------------

export interface ReachInput {
  move: number;
  /** Eingerechneter Advance-Wurf, 0 = kein Advance. */
  advance: number;
  /** Angenommener Charge-Wurf (2–12). */
  charge: number;
  /** Einheit darf nach einem Advance noch chargen (Sonderregel). */
  advanceAndCharge: boolean;
  weapons: WeaponProfile[];
}

export interface Reach {
  move: number;
  moveAdvance: number;
  /** Größte Reichweite ohne Bewegung. */
  shoot: number;
  /** Bewegung + Schuss. Mit Advance zählen nur [ASSAULT]-Waffen. */
  threatShoot: number;
  threatShootAdvance: number;
  /** Bewegung + Charge-Wurf (ein Ziel muss innerhalb des Charge-Wurfs liegen, 11.02). */
  threatCharge: number;
  threatChargeMax: number;
}

export function computeReach(i: ReachInput): Reach {
  const ranged = i.weapons.filter((w) => !w.melee);
  const shoot = Math.max(0, ...ranged.map((w) => w.range_in));
  const assault = Math.max(0, ...ranged.filter((w) => hasWeaponKw(w, 'assault')).map((w) => w.range_in));
  const extra = i.advanceAndCharge ? i.advance : 0;
  return {
    move: i.move,
    moveAdvance: i.move + i.advance,
    shoot,
    threatShoot: shoot > 0 ? i.move + shoot : 0,
    threatShootAdvance: i.advance > 0 && assault > 0 ? i.move + i.advance + assault : 0,
    threatCharge: i.move + extra + i.charge,
    threatChargeMax: i.move + extra + 12,
  };
}

/** P(2W6 ≥ n) */
export function chargeChance(n: number): number {
  let ok = 0;
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) if (a + b >= n) ok++;
  return ok / 36;
}
