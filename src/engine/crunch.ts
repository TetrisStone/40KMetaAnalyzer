import {
  binomialDist,
  compoundDist,
  constDist,
  convolveDist,
  Dist,
  distStats,
  parseDiceExpr,
  repeatDist,
  shiftDist,
} from './dice';
import { DEFAULT_11TH_RULES, RulesConfig } from './rules';

export interface WeaponKeyword {
  kw: string;
  arg?: string | null;
  num?: number | null;
}

export interface WeaponProfile {
  id?: string;
  name: string;
  melee: boolean;
  range_in: number;
  attacks: Dist;
  attacks_raw?: string;
  skill: number | null; // null for Torrent
  s: number;
  ap: number; // positive number: e.g. 2 means AP -2
  damage: Dist;
  damage_raw?: string;
  kws: WeaponKeyword[];
  count: number; // number of weapons of this profile in the unit loadout
}

export interface TargetProfile {
  id?: string;
  label?: string;
  t: number;
  sv: number;
  inv: number | null;
  inv_ranged?: number | null;
  inv_melee?: number | null;
  inv_conditional?: boolean;
  w: number;
  models: number;
  keywords: string[];
  fnp?: number | null;
  damage_reduction?: number;
  halve_damage?: boolean;
  pts_per_model?: number;
}

export interface Modifiers {
  /** BS/WS characteristic mods (stack unlimited, e.g. [-1, -1] = -2 BS; negative worsens BS) */
  bs_mods: number[];
  /** Hit roll mods (summed first, then clamped to ±HIT_WOUND_MOD_CAP) */
  hit_mods: number[];
  /** Wound roll mods (summed first, then clamped to ±HIT_WOUND_MOD_CAP) */
  wound_mods: number[];
  /** AP modifier added to weapon AP (positive = stronger AP, negative = Armor of Contempt) */
  ap_mod: number;
  /** Armor save roll mods (summed unlimited, positive = better save) */
  save_mods: number[];
  /** Flat damage modifier added before damage reduction */
  dmg_mod: number;
  reroll_hits: 'none' | 'ones' | 'fails';
  reroll_wounds: 'none' | 'ones' | 'fails';
  crit_hit_on: number;
  crit_wound_on: number;
  add_lethal: boolean;
  add_sustained: number;
  add_dev: boolean;
}

export interface CombatContext {
  half_range: boolean;
  /** Heavy eligibility in 11th Ed: moved <= 3", not set up this turn, unengaged */
  heavy_eligible: boolean;
  charged: boolean;
  /** Cover in 11th Ed gives -1 BS (not save!) */
  target_in_cover: boolean;
  /** Stealth gives Cover (-1 BS, does not stack with Cover; since Dec 2026 immune to Ignores Cover) */
  target_stealth: boolean;
  /** Plunging Fire: +1 BS */
  plunging_fire: boolean;
  /** Indirect Fire spotter + stationary: fails on 1-3 instead of 1-5 */
  indirect_spotted: boolean;
  /** Activate conditional invulnerable save on target */
  target_inv_active: boolean;
  /** All attacks directed into one unit (required for Cleave X) */
  all_attacks_same_unit: boolean;
}

export interface WeaponBreakdown {
  weaponName: string;
  count: number;
  expectedAttacks: number;
  expectedHits: number;
  expectedWounds: number;
  expectedNormalUnsaved: number;
  expectedDevWounds: number;
  expectedDamage: number;
  expectedModelsKilled: number;
  effectiveSkill: number | null;
  effectiveHitMod: number;
  effectiveWoundNeed: number;
  effectiveWoundMod: number;
  effectiveSaveChance: number;
  lethalUsed: boolean | null;
}

export interface WeaponEvalBatch {
  weapons: WeaponProfile[];
  mods?: Modifiers;
  ctx?: CombatContext;
}

export interface CrunchResult {
  expectedAttacks: number;
  expectedHits: number;
  expectedWounds: number;
  expectedUnsaved: number;
  expectedDevWounds: number;
  expectedDamage: number;
  expectedModelsKilled: number;
  expectedPtsKilled: number;
  killDistribution: number[]; // index k = P(models_killed === k)
  wipeProbability: number;
  weaponBreakdowns: WeaponBreakdown[];
  finalState?: Float64Array;
}

export const EMPTY_MODS: Modifiers = {
  bs_mods: [],
  hit_mods: [],
  wound_mods: [],
  ap_mod: 0,
  save_mods: [],
  dmg_mod: 0,
  reroll_hits: 'none',
  reroll_wounds: 'none',
  crit_hit_on: 6,
  crit_wound_on: 6,
  add_lethal: false,
  add_sustained: 0,
  add_dev: false,
};

export const DEFAULT_CTX: CombatContext = {
  half_range: false,
  heavy_eligible: false,
  charged: false,
  target_in_cover: false,
  target_stealth: false,
  plunging_fire: false,
  indirect_spotted: false,
  target_inv_active: false,
  all_attacks_same_unit: true,
};

function sumArr(arr: number[]): number {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function hasKw(kws: WeaponKeyword[], name: string): boolean {
  const target = name.toLowerCase();
  return kws.some((k) => k.kw.toLowerCase() === target);
}

/**
 * Evaluates 11th Edition conditional keyword target clauses like:
 * - "non-MONSTER/VEHICLE" (true iff target has neither MONSTER nor VEHICLE)
 * - "MONSTER/VEHICLE" (true iff target has MONSTER or VEHICLE)
 * - "INFANTRY" / "PSYKER"
 */
export function matchesTargetCondition(
  condition: string | null | undefined,
  targetKeywords: string[]
): boolean {
  if (!condition || !condition.trim()) return true;
  const raw = condition.trim().toLowerCase();
  const negated = raw.startsWith('non-');
  const body = negated ? raw.slice(4).trim() : raw;
  const parts = body
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return true;
  const targetSet = new Set(targetKeywords.map((k) => k.toLowerCase()));
  const anyMatch = parts.some((p) => targetSet.has(p));
  return negated ? !anyMatch : anyMatch;
}

function hasKwForTarget(kws: WeaponKeyword[], name: string, targetKeywords: string[]): boolean {
  const target = name.toLowerCase();
  return kws.some(
    (k) => k.kw.toLowerCase() === target && matchesTargetCondition(k.arg, targetKeywords)
  );
}

function getKwList(kws: WeaponKeyword[], name: string): WeaponKeyword[] {
  const target = name.toLowerCase();
  return kws.filter((k) => k.kw.toLowerCase() === target);
}

/**
 * 11th Edition wound target number table.
 */
export function woundTargetNumber(strength: number, toughness: number): number {
  if (strength >= 2 * toughness) return 2;
  if (strength > toughness) return 3;
  if (strength === toughness) return 4;
  if (strength * 2 <= toughness) return 6;
  return 5;
}

/**
 * Resolves the effective invulnerable save of a target against a specific attack phase (ranged vs melee).
 * - If phase-specific invulns (`inv_ranged` / `inv_melee`) are provided, uses the matching phase value
 *   (e.g. Imperial/Chaos Knights have `inv_ranged: 5, inv_melee: null` -> 5++ vs shooting, no invuln in melee).
 * - Falls back to `target.inv` when phase fields are omitted (e.g. generic TargetArchetypes).
 * - Suppresses truly conditional invulns (`inv_conditional: true`, e.g. Shadowfield) unless `ctx.target_inv_active`.
 */
export function resolveTargetInv(
  target: TargetProfile,
  isMelee: boolean,
  ctx: CombatContext
): number | null {
  if (target.inv_conditional && !ctx.target_inv_active) {
    return null;
  }
  const hasExplicitPhases =
    target.inv_ranged !== undefined || target.inv_melee !== undefined;
  if (hasExplicitPhases) {
    return isMelee ? (target.inv_melee ?? null) : (target.inv_ranged ?? null);
  }
  return target.inv;
}

/**
 * 11th Edition confirmed Armor + Invulnerable save probability.
 * - Datasheet Sv never better than SAVE_CHAR_BEST (2+).
 * - AP and save_mods stack without ±1 cap; 7+/8+ stay mathematically valid.
 * - Unmodified 1 always fails.
 * - Invulnerable save is unaffected by AP.
 */
export function computeSaveProbability(
  sv: number,
  inv: number | null,
  ap: number,
  saveMods: number[],
  rules: RulesConfig = DEFAULT_11TH_RULES
): { pSave: number; needArmour: number } {
  const svChar = Math.max(sv, rules.SAVE_CHAR_BEST);
  let totalSaveMod = sumArr(saveMods);
  if (rules.SAVE_ROLL_MOD_CAP !== null) {
    totalSaveMod = Math.min(totalSaveMod, rules.SAVE_ROLL_MOD_CAP);
  }
  const effectiveAp = Math.max(0, ap);
  const needArmour = svChar + effectiveAp - totalSaveMod;
  const pArmour = Math.max(0, 7 - Math.max(needArmour, 2)) / 6;
  const pInv = inv !== null ? Math.max(0, 7 - Math.max(inv, 2)) / 6 : 0;
  return { pSave: Math.max(pArmour, pInv), needArmour };
}

/**
 * Evaluates hit roll probabilities (normalHit, critHit, miss) with 11th Edition rules.
 */
export function computeHitProbs(
  weapon: WeaponProfile,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig
): {
  pNormalHit: number;
  pCritHit: number;
  effectiveSkill: number | null;
  effectiveHitMod: number;
} {
  if (hasKw(weapon.kws, 'torrent') || weapon.skill === null) {
    // Torrent: auto-hits are NOT critical hits (no Lethal/Sustained)
    return { pNormalHit: 1, pCritHit: 0, effectiveSkill: null, effectiveHitMod: 0 };
  }

  const isPsychic = hasKw(weapon.kws, 'psychic');
  const ignoresCover = hasKw(weapon.kws, 'ignores cover');
  const isIndirect = hasKw(weapon.kws, 'indirect fire');
  const isHeavy = hasKw(weapon.kws, 'heavy');

  // BS/WS characteristic modifiers (negative worsens BS -> higher needed roll)
  const bsModList = [...mods.bs_mods];
  // Dec 2026 Core Rules: Ignores Cover has no effect against a target with Stealth
  // (Stealth grants Benefit of Cover and does not stack with terrain cover: max -1 BS).
  const hasCoverPenalty =
    !weapon.melee &&
    (ctx.target_stealth || (!ignoresCover && (ctx.target_in_cover || isIndirect)));
  if (hasCoverPenalty) {
    bsModList.push(-1);
  }
  if (!weapon.melee && ctx.plunging_fire) {
    bsModList.push(1);
  }

  let totalBsMod = sumArr(bsModList);
  if (rules.SKILL_MOD_CAPPED) {
    totalBsMod = clamp(totalBsMod, -1, 1);
  }
  // Psychic may ignore BS/WS modifiers -> ignore if detrimental
  if (isPsychic && totalBsMod < 0) {
    totalBsMod = 0;
  }

  // Negative bsMod worsens skill (e.g. 3+ with -1 BS -> 4+)
  const effectiveSkill = Math.max(rules.SKILL_BEST, weapon.skill - totalBsMod);

  // Hit roll modifiers: SUM ALL FIRST, then clamp to ±HIT_WOUND_MOD_CAP
  const hitModList = [...mods.hit_mods];
  if (isHeavy && !weapon.melee && ctx.heavy_eligible) {
    hitModList.push(1);
  }
  let effectiveHitMod = clamp(
    sumArr(hitModList),
    -rules.HIT_WOUND_MOD_CAP,
    rules.HIT_WOUND_MOD_CAP
  );
  if (isPsychic && effectiveHitMod < 0) {
    effectiveHitMod = 0;
  }

  const critOn = clamp(mods.crit_hit_on, 2, 6);

  let baseNorm = 0;
  let baseCrit = 0;
  let baseMiss = 0;
  let onesMissed = false;

  for (let d = 1; d <= 6; d++) {
    const indirectFail = isIndirect && (ctx.indirect_spotted ? d <= 3 : d <= 5);
    if (d === 1 || indirectFail) {
      baseMiss += 1 / 6;
      if (d === 1) onesMissed = true;
    } else if (d >= critOn) {
      baseCrit += 1 / 6;
    } else if (d + effectiveHitMod >= effectiveSkill) {
      baseNorm += 1 / 6;
    } else {
      baseMiss += 1 / 6;
    }
  }

  // Rerolls: Indirect Fire forbids hit rerolls
  const reroll = isIndirect ? 'none' : mods.reroll_hits;
  let pNormalHit = baseNorm;
  let pCritHit = baseCrit;

  if (reroll === 'ones' && onesMissed) {
    pNormalHit += (1 / 6) * baseNorm;
    pCritHit += (1 / 6) * baseCrit;
  } else if (reroll === 'fails') {
    pNormalHit += baseMiss * baseNorm;
    pCritHit += baseMiss * baseCrit;
  }

  return { pNormalHit, pCritHit, effectiveSkill, effectiveHitMod };
}

/**
 * Evaluates wound roll probabilities (pNormalWound, pCritWound).
 */
export function computeWoundProbs(
  weapon: WeaponProfile,
  target: TargetProfile,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig
): {
  pNormalWound: number;
  pCritWound: number;
  woundNeed: number;
  effectiveWoundMod: number;
} {
  const woundNeed = woundTargetNumber(weapon.s, target.t);
  const woundModList = [...mods.wound_mods];
  if (hasKw(weapon.kws, 'lance') && ctx.charged) {
    woundModList.push(1);
  }
  const effectiveWoundMod = clamp(
    sumArr(woundModList),
    -rules.HIT_WOUND_MOD_CAP,
    rules.HIT_WOUND_MOD_CAP
  );

  // Check Anti-X N+ keywords against target keywords (supports compound & negated conditions)
  let bestAnti = 7;
  for (const kw of weapon.kws) {
    const lower = kw.kw.toLowerCase();
    if (lower === 'anti' || lower.startsWith('anti-')) {
      const antiTarget = (kw.arg ? kw.arg : lower.replace(/^anti-/, '')).trim();
      if (
        antiTarget &&
        matchesTargetCondition(antiTarget, target.keywords) &&
        kw.num &&
        kw.num >= 2 &&
        kw.num <= 6
      ) {
        bestAnti = Math.min(bestAnti, kw.num);
      }
    }
  }

  const critOn = clamp(Math.min(mods.crit_wound_on, bestAnti), 2, 6);

  let baseNorm = 0;
  let baseCrit = 0;
  let baseFail = 0;

  for (let d = 1; d <= 6; d++) {
    if (d === 1) {
      baseFail += 1 / 6;
    } else if (d >= critOn) {
      baseCrit += 1 / 6;
    } else if (d + effectiveWoundMod >= woundNeed) {
      baseNorm += 1 / 6;
    } else {
      baseFail += 1 / 6;
    }
  }

  const hasTwinLinked = hasKw(weapon.kws, 'twin-linked');
  const reroll = hasTwinLinked ? 'fails' : mods.reroll_wounds;

  let pNormalWound = baseNorm;
  let pCritWound = baseCrit;

  if (reroll === 'ones') {
    pNormalWound += (1 / 6) * baseNorm;
    pCritWound += (1 / 6) * baseCrit;
  } else if (reroll === 'fails') {
    pNormalWound += baseFail * baseNorm;
    pCritWound += baseFail * baseCrit;
  }

  return { pNormalWound, pCritWound, woundNeed, effectiveWoundMod };
}

function resolveKeywordDiceDist(kws: WeaponKeyword[], name: string): Dist | null {
  let bestDist: Dist | null = null;
  let bestMean = -1;
  for (const kw of getKwList(kws, name)) {
    const expr =
      kw.arg && kw.arg.trim()
        ? kw.arg.trim()
        : kw.num !== null && kw.num !== undefined
        ? String(kw.num)
        : '1';
    const parsed = parseDiceExpr(expr);
    if (parsed.valid && parsed.mean > bestMean) {
      bestMean = parsed.mean;
      bestDist = parsed.dist;
    }
  }
  return bestDist;
}

/**
 * Effective single-wound damage distribution after Melta, dmg_mod, Damage Reduction (min 1), and FNP.
 */
function buildEffectiveDamageDist(
  baseDamage: Dist,
  meltaDist: Dist | null,
  dmgMod: number,
  damageReduction: number,
  halveDamage: boolean,
  fnp: number | null,
  applyDr: boolean,
  rules: RulesConfig
): Dist {
  // Step 1: exact 40k modifier order: halve (rounding up) first, then Melta, then add/subtract, then clamp to DAMAGE_MIN
  const halvedDist: Dist = {};
  for (const [dStr, p] of Object.entries(baseDamage)) {
    if (p <= 1e-15) continue;
    const baseVal = Number(dStr);
    const afterHalve = applyDr && halveDamage ? Math.ceil(baseVal / 2) : baseVal;
    halvedDist[afterHalve] = (halvedDist[afterHalve] ?? 0) + p;
  }

  const withMelta = meltaDist ? convolveDist(halvedDist, meltaDist, 250) : halvedDist;

  const preFnp: Dist = {};
  const delta = dmgMod - (applyDr ? damageReduction : 0);
  for (const [dStr, p] of Object.entries(withMelta)) {
    if (p <= 1e-15) continue;
    const val = Math.max(rules.DAMAGE_MIN, Number(dStr) + delta);
    preFnp[val] = (preFnp[val] ?? 0) + p;
  }

  if (!fnp || fnp > 6 || fnp < 2) {
    return preFnp;
  }

  // Step 2: Feel No Pain per point of damage
  const pDamageThrough = (fnp - 1) / 6;
  const postFnp: Dist = {};
  for (const [dStr, p] of Object.entries(preFnp)) {
    const dmg = Number(dStr);
    const bin = binomialDist(dmg, pDamageThrough, dmg);
    for (let k = 0; k < bin.length; k++) {
      if (bin[k] > 1e-15) {
        postFnp[k] = (postFnp[k] ?? 0) + p * bin[k];
      }
    }
  }
  return postFnp;
}

/**
 * Target state encoding for Markov chain:
 * State 0 = unit wiped (0 models left).
 * For m in 1..M, w in 1..W: index = (m - 1) * W + w.
 */
function createInitialTargetState(models: number, woundsPerModel: number): Float64Array {
  const numStates = models * woundsPerModel + 1;
  const state = new Float64Array(numStates);
  if (models > 0 && woundsPerModel > 0) {
    state[(models - 1) * woundsPerModel + woundsPerModel] = 1;
  } else {
    state[0] = 1;
  }
  return state;
}

function advanceMarkovOneWound(
  state: Float64Array,
  models: number,
  W: number,
  dmgPairs: Array<[number, number]>,
  spill: boolean
): Float64Array {
  const next = new Float64Array(state.length);
  next[0] = state[0];

  for (let idx = 1; idx < state.length; idx++) {
    const pState = state[idx];
    if (pState <= 1e-15) continue;
    const m = Math.floor((idx - 1) / W) + 1;
    const w = ((idx - 1) % W) + 1;

    for (let j = 0; j < dmgPairs.length; j++) {
      const [dmg, pDmg] = dmgPairs[j];
      const mass = pState * pDmg;
      if (dmg <= 0) {
        next[idx] += mass;
      } else if (!spill) {
        if (dmg < w) {
          next[(m - 1) * W + (w - dmg)] += mass;
        } else if (m > 1) {
          next[(m - 2) * W + W] += mass;
        } else {
          next[0] += mass;
        }
      } else {
        // Spillover (only when DEV_WOUNDS_SPILL is toggled true)
        const totalHpLeft = (m - 1) * W + w;
        const newTotalHp = totalHpLeft - dmg;
        if (newTotalHp <= 0) {
          next[0] += mass;
        } else {
          const newM = Math.ceil(newTotalHp / W);
          const newW = newTotalHp - (newM - 1) * W;
          next[(newM - 1) * W + newW] += mass;
        }
      }
    }
  }
  return next;
}

function applyWoundCountDist(
  initialState: Float64Array,
  woundCountDist: Float64Array,
  models: number,
  W: number,
  dmgDist: Dist,
  spill: boolean
): Float64Array {
  let maxK = 0;
  for (let k = woundCountDist.length - 1; k >= 0; k--) {
    if (woundCountDist[k] > 1e-12) {
      maxK = k;
      break;
    }
  }
  const clone = new Float64Array(initialState.length);
  clone.set(initialState);
  if (maxK === 0) return clone;

  const dmgPairs: Array<[number, number]> = [];
  for (const [dStr, p] of Object.entries(dmgDist)) {
    if (p > 1e-15) dmgPairs.push([Number(dStr), p]);
  }

  const finalState = new Float64Array(initialState.length);
  let cur: Float64Array = clone;

  for (let k = 0; k <= maxK; k++) {
    const pk = woundCountDist[k];
    if (pk > 1e-15) {
      for (let s = 0; s < cur.length; s++) {
        if (cur[s] > 1e-15) finalState[s] += pk * cur[s];
      }
    }
    if (k < maxK) {
      cur = advanceMarkovOneWound(cur, models, W, dmgPairs, spill);
    }
  }
  return finalState;
}

/**
 * Exact 2D joint compound distribution of (K_normal, K_dev) over N ~ nDist attacks,
 * preserving mutual exclusivity per attack and exact normal-before-devastating ordering via Horner's method.
 */
function applyJointNormalAndDev(
  initialState: Float64Array,
  nDist: Dist,
  singleJoint: Array<{ n: number; d: number; p: number }>,
  models: number,
  W: number,
  normDmgDist: Dist,
  devDmgDist: Dist,
  devSpill: boolean,
  maxCap: number
): Float64Array {
  let maxAttacks = 0;
  for (const [kStr, p] of Object.entries(nDist)) {
    if (p > 1e-15) maxAttacks = Math.max(maxAttacks, Number(kStr));
  }
  const initClone = new Float64Array(initialState.length);
  initClone.set(initialState);
  if (maxAttacks === 0) return initClone;

  const capN = Math.min(maxCap, 120);
  const capD = Math.min(maxCap, 60);
  const stride = capD + 1;

  // Compute exact 2D joint distribution joint[n * stride + d]
  let curJoint = new Float64Array((capN + 1) * stride);
  curJoint[0] = 1;
  const totalJoint = new Float64Array((capN + 1) * stride);

  const p0 = nDist[0] ?? 0;
  if (p0 > 0) totalJoint[0] += p0;

  let curMaxN = 0;
  let curMaxD = 0;

  for (let step = 1; step <= maxAttacks; step++) {
    const nextJoint = new Float64Array((capN + 1) * stride);
    let nextMaxN = 0;
    let nextMaxD = 0;

    for (let n = 0; n <= curMaxN; n++) {
      const rowOff = n * stride;
      for (let d = 0; d <= curMaxD; d++) {
        const prob = curJoint[rowOff + d];
        if (prob <= 1e-13) continue;
        for (let j = 0; j < singleJoint.length; j++) {
          const entry = singleJoint[j];
          const nn = Math.min(capN, n + entry.n);
          const nd = Math.min(capD, d + entry.d);
          nextJoint[nn * stride + nd] += prob * entry.p;
          if (nn > nextMaxN) nextMaxN = nn;
          if (nd > nextMaxD) nextMaxD = nd;
        }
      }
    }

    curJoint = nextJoint;
    curMaxN = nextMaxN;
    curMaxD = nextMaxD;

    const pn = nDist[step] ?? 0;
    if (pn > 1e-15) {
      for (let n = 0; n <= curMaxN; n++) {
        const rowOff = n * stride;
        for (let d = 0; d <= curMaxD; d++) {
          const val = curJoint[rowOff + d];
          if (val > 1e-15) totalJoint[rowOff + d] += pn * val;
        }
      }
    }
  }

  // Find actual maxN and maxD with non-negligible probability
  let maxN = 0;
  let maxD = 0;
  for (let n = 0; n <= capN; n++) {
    const rowOff = n * stride;
    for (let d = 0; d <= capD; d++) {
      if (totalJoint[rowOff + d] > 1e-12) {
        if (n > maxN) maxN = n;
        if (d > maxD) maxD = d;
      }
    }
  }

  const normPairs: Array<[number, number]> = [];
  for (const [kStr, p] of Object.entries(normDmgDist)) {
    if (p > 1e-15) normPairs.push([Number(kStr), p]);
  }
  const devPairs: Array<[number, number]> = [];
  for (const [kStr, p] of Object.entries(devDmgDist)) {
    if (p > 1e-15) devPairs.push([Number(kStr), p]);
  }

  // Step 1: Precompute afterNormalStates[n] for n = 0..maxN in O(maxN) steps
  const numStates = initialState.length;
  const afterNormal: Float64Array[] = new Array(maxN + 1);
  afterNormal[0] = initClone;
  for (let n = 1; n <= maxN; n++) {
    afterNormal[n] = advanceMarkovOneWound(afterNormal[n - 1], models, W, normPairs, false);
  }

  // Step 2: Bucket weighted states B[d] = sum_n joint[n][d] * afterNormal[n]
  const buckets: Float64Array[] = Array.from({ length: maxD + 1 }, () => new Float64Array(numStates));
  for (let n = 0; n <= maxN; n++) {
    const rowOff = n * stride;
    const stN = afterNormal[n];
    for (let d = 0; d <= maxD; d++) {
      const pnd = totalJoint[rowOff + d];
      if (pnd <= 1e-15) continue;
      const b = buckets[d];
      for (let s = 0; s < numStates; s++) {
        if (stN[s] > 1e-15) b[s] += pnd * stN[s];
      }
    }
  }

  // Step 3: Horner's method for Devastating Wounds AFTER normal damage in O(maxD) steps!
  let acc = buckets[maxD];
  for (let d = maxD - 1; d >= 0; d--) {
    const stepped = advanceMarkovOneWound(acc, models, W, devPairs, devSpill);
    const bd = buckets[d];
    for (let s = 0; s < numStates; s++) {
      stepped[s] += bd[s];
    }
    acc = stepped;
  }

  return acc;
}

function summarizeTargetState(
  state: Float64Array,
  initialModels: number,
  W: number
): { killDist: number[]; expectedKills: number; expectedWoundsLost: number } {
  const killDist = new Array<number>(initialModels + 1).fill(0);
  killDist[initialModels] += state[0];
  let expectedWoundsLost = state[0] * initialModels * W;

  for (let idx = 1; idx < state.length; idx++) {
    const p = state[idx];
    if (p <= 1e-15) continue;
    const m = Math.floor((idx - 1) / W) + 1;
    const w = ((idx - 1) % W) + 1;
    const killed = initialModels - m;
    killDist[killed] += p;
    const hpLost = initialModels * W - ((m - 1) * W + w);
    expectedWoundsLost += p * hpLost;
  }

  let expectedKills = 0;
  for (let k = 0; k <= initialModels; k++) {
    expectedKills += k * killDist[k];
  }
  return { killDist, expectedKills, expectedWoundsLost };
}

/**
 * Resolves Sustained Hits distribution for one Critical Hit (supports numbers, dice like "D3",
 * and 11th Ed conditional syntax "2|non-MONSTER/VEHICLE").
 */
function getSustainedDist(weapon: WeaponProfile, target: TargetProfile, mods: Modifiers): Dist {
  let bestDist: Dist | null = null;
  let bestMean = 0;

  for (const kw of getKwList(weapon.kws, 'sustained hits')) {
    let valPart: string | number = kw.num ?? 1;
    let condPart: string | null = null;
    if (kw.arg) {
      const pipeIdx = kw.arg.indexOf('|');
      if (pipeIdx >= 0) {
        valPart = kw.arg.slice(0, pipeIdx).trim() || (kw.num ?? 1);
        condPart = kw.arg.slice(pipeIdx + 1).trim();
      } else {
        valPart = kw.arg;
      }
    }
    if (!matchesTargetCondition(condPart, target.keywords)) continue;
    const parsed = parseDiceExpr(valPart);
    if (parsed.valid && parsed.mean > bestMean) {
      bestMean = parsed.mean;
      bestDist = parsed.dist;
    }
  }

  if (mods.add_sustained > 0 && mods.add_sustained > bestMean) {
    bestDist = constDist(mods.add_sustained);
  }

  return bestDist ?? { 0: 1 };
}

interface SingleWeaponEval {
  nextState: Float64Array;
  breakdown: WeaponBreakdown;
}

function evaluateSingleWeaponVariant(
  weapon: WeaponProfile,
  target: TargetProfile,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig,
  startState: Float64Array,
  useLethal: boolean
): SingleWeaponEval {
  const M = Math.max(1, target.models);
  const W = Math.max(1, target.w);

  // 1. Attacks per weapon + Blast X / Cleave X / Rapid Fire X (supports dice expressions like Rapid Fire D6+3)
  let singleWeaponAttacks: Dist = weapon.attacks;
  const attackCap = rules.MAX_MARKOV_WOUNDS * 2;
  const modelBrackets = Math.floor(M / 5);
  if (!weapon.melee) {
    if (modelBrackets > 0) {
      const blastDist = resolveKeywordDiceDist(weapon.kws, 'blast');
      if (blastDist) {
        const totalBlast = repeatDist(blastDist, modelBrackets, attackCap);
        singleWeaponAttacks = convolveDist(singleWeaponAttacks, totalBlast, attackCap);
      }
    }
    if (ctx.half_range) {
      const rfDist = resolveKeywordDiceDist(weapon.kws, 'rapid fire');
      if (rfDist) {
        singleWeaponAttacks = convolveDist(singleWeaponAttacks, rfDist, attackCap);
      }
    }
  } else if (ctx.all_attacks_same_unit && modelBrackets > 0) {
    const cleaveDist = resolveKeywordDiceDist(weapon.kws, 'cleave');
    if (cleaveDist) {
      const totalCleave = repeatDist(cleaveDist, modelBrackets, attackCap);
      singleWeaponAttacks = convolveDist(singleWeaponAttacks, totalCleave, attackCap);
    }
  }
  const totalAttacksDist = repeatDist(singleWeaponAttacks, weapon.count, attackCap);
  const expectedAttacks = distStats(totalAttacksDist).mean;

  // 2. Hit probabilities
  const { pNormalHit, pCritHit, effectiveSkill, effectiveHitMod } = computeHitProbs(
    weapon,
    mods,
    ctx,
    rules
  );

  const sustainedDist = getSustainedDist(weapon, target, mods);
  const meanSustained = distStats(sustainedDist).mean;

  // 3. Wound probabilities
  const { pNormalWound, pCritWound, woundNeed, effectiveWoundMod } = computeWoundProbs(
    weapon,
    target,
    mods,
    ctx,
    rules
  );

  const hasDev = hasKwForTarget(weapon.kws, 'devastating wounds', target.keywords) || mods.add_dev;
  const pWoundNormalRoll = hasDev ? pNormalWound : pNormalWound + pCritWound;
  const pDevRoll = hasDev ? pCritWound : 0;

  // 4. Save probability (phase-aware: ranged-only / melee-only / split invulns)
  const activeInv = resolveTargetInv(target, weapon.melee, ctx);
  const { pSave } = computeSaveProbability(
    target.sv,
    activeInv,
    weapon.ap + mods.ap_mod,
    mods.save_mods,
    rules
  );
  const pUnsaved = 1 - pSave;

  // 5. Effective single-wound damage distributions
  const meltaDist = ctx.half_range ? resolveKeywordDiceDist(weapon.kws, 'melta') : null;

  const effNormDmgDist = buildEffectiveDamageDist(
    weapon.damage,
    meltaDist,
    mods.dmg_mod,
    target.damage_reduction ?? 0,
    Boolean(target.halve_damage),
    target.fnp ?? null,
    true,
    rules
  );

  const effDevDmgDist = buildEffectiveDamageDist(
    weapon.damage,
    meltaDist,
    mods.dmg_mod,
    target.damage_reduction ?? 0,
    Boolean(target.halve_damage),
    target.fnp ?? null,
    rules.DR_APPLIES_TO_DEV_WOUNDS,
    rules
  );

  // 6. Advance target Markov state (exact 1D when pDevRoll === 0; exact 2D joint when pDevRoll > 0)
  const pMiss = Math.max(0, 1 - pNormalHit - pCritHit);
  const pHitNorm = pWoundNormalRoll * pUnsaved;
  const pHitDev = pDevRoll;
  const pHitNone = Math.max(0, 1 - pHitNorm - pHitDev);

  let afterDev: Float64Array;

  if (pDevRoll <= 1e-15) {
    // Fast exact 1D path (no Devastating Wounds)
    const singleAtkNormUnsaved: Dist = {};
    const addMass = (dist: Dist, k: number, prob: number) => {
      if (prob <= 1e-15) return;
      dist[k] = (dist[k] ?? 0) + prob;
    };
    addMass(singleAtkNormUnsaved, 0, pMiss);
    addMass(singleAtkNormUnsaved, 0, pNormalHit * (1 - pHitNorm));
    addMass(singleAtkNormUnsaved, 1, pNormalHit * pHitNorm);

    const pOrigCritNorm = useLethal ? pUnsaved : pHitNorm;
    for (const [sStr, pS] of Object.entries(sustainedDist)) {
      if (pS <= 1e-15) continue;
      const sExtra = Number(sStr);
      const binExtra = binomialDist(sExtra, pHitNorm, sExtra);
      for (let kExtra = 0; kExtra < binExtra.length; kExtra++) {
        const pk = binExtra[kExtra];
        if (pk <= 1e-15) continue;
        addMass(singleAtkNormUnsaved, kExtra, pCritHit * pS * pk * (1 - pOrigCritNorm));
        addMass(singleAtkNormUnsaved, kExtra + 1, pCritHit * pS * pk * pOrigCritNorm);
      }
    }

    const normalUnsavedDist = compoundDist(
      totalAttacksDist,
      singleAtkNormUnsaved,
      rules.MAX_MARKOV_WOUNDS
    );
    afterDev = applyWoundCountDist(
      startState,
      normalUnsavedDist,
      M,
      W,
      effNormDmgDist,
      false
    );
  } else {
    // Exact 2D joint single-attack distribution over (n_normal, n_dev)
    const jointMap = new Map<string, number>();
    const addJ = (n: number, d: number, prob: number) => {
      if (prob <= 1e-15) return;
      const k = `${n},${d}`;
      jointMap.set(k, (jointMap.get(k) ?? 0) + prob);
    };

    // Miss -> (0, 0)
    addJ(0, 0, pMiss);

    // Non-crit hit -> trinomial (0,0), (1,0), (0,1)
    addJ(0, 0, pNormalHit * pHitNone);
    addJ(1, 0, pNormalHit * pHitNorm);
    addJ(0, 1, pNormalHit * pHitDev);

    // Crit hit -> original hit + S extra hits from Sustained
    const origOutcomes: Array<[number, number, number]> = useLethal
      ? [
          [0, 0, 1 - pUnsaved],
          [1, 0, pUnsaved],
        ]
      : [
          [0, 0, pHitNone],
          [1, 0, pHitNorm],
          [0, 1, pHitDev],
        ];

    for (const [sStr, pS] of Object.entries(sustainedDist)) {
      if (pS <= 1e-15) continue;
      const sExtra = Number(sStr);
      // Convolve sExtra independent rolled hits (small: usually sExtra <= 3)
      let extraMap = new Map<string, number>([['0,0', 1]]);
      for (let i = 0; i < sExtra; i++) {
        const nextMap = new Map<string, number>();
        for (const [key, pm] of extraMap.entries()) {
          const [en, ed] = key.split(',').map(Number);
          if (pHitNone > 1e-15) nextMap.set(`${en},${ed}`, (nextMap.get(`${en},${ed}`) ?? 0) + pm * pHitNone);
          if (pHitNorm > 1e-15) nextMap.set(`${en + 1},${ed}`, (nextMap.get(`${en + 1},${ed}`) ?? 0) + pm * pHitNorm);
          if (pHitDev > 1e-15) nextMap.set(`${en},${ed + 1}`, (nextMap.get(`${en},${ed + 1}`) ?? 0) + pm * pHitDev);
        }
        extraMap = nextMap;
      }

      for (const [key, pm] of extraMap.entries()) {
        const [en, ed] = key.split(',').map(Number);
        for (const [on, od, po] of origOutcomes) {
          addJ(en + on, ed + od, pCritHit * pS * pm * po);
        }
      }
    }

    const singleJoint = Array.from(jointMap.entries()).map(([k, p]) => {
      const [n, d] = k.split(',').map(Number);
      return { n, d, p };
    });

    afterDev = applyJointNormalAndDev(
      startState,
      totalAttacksDist,
      singleJoint,
      M,
      W,
      effNormDmgDist,
      effDevDmgDist,
      rules.DEV_WOUNDS_SPILL,
      rules.MAX_MARKOV_WOUNDS
    );
  }

  // Expected values for breakdown
  const startSummary = summarizeTargetState(startState, M, W);
  const endSummary = summarizeTargetState(afterDev, M, W);

  const expectedHits = expectedAttacks * (pNormalHit + pCritHit * (1 + meanSustained));
  const expectedAutoWounds = useLethal ? expectedAttacks * pCritHit : 0;
  const expectedRolledHits = expectedHits - expectedAutoWounds;
  const expectedWounds = expectedAutoWounds + expectedRolledHits * (pNormalWound + pCritWound);
  const expectedNormalUnsaved =
    (expectedAutoWounds + expectedRolledHits * pWoundNormalRoll) * pUnsaved;
  const expectedDevWounds = expectedRolledHits * pDevRoll;
  const expectedDamage = endSummary.expectedWoundsLost - startSummary.expectedWoundsLost;
  const expectedModelsKilled = endSummary.expectedKills - startSummary.expectedKills;

  return {
    nextState: afterDev,
    breakdown: {
      weaponName: weapon.name,
      count: weapon.count,
      expectedAttacks,
      expectedHits,
      expectedWounds,
      expectedNormalUnsaved,
      expectedDevWounds,
      expectedDamage,
      expectedModelsKilled,
      effectiveSkill,
      effectiveHitMod,
      effectiveWoundNeed: woundNeed,
      effectiveWoundMod,
      effectiveSaveChance: pSave,
      lethalUsed: hasKwForTarget(weapon.kws, 'lethal hits', target.keywords) || mods.add_lethal ? useLethal : null,
    },
  };
}

/**
 * Evaluates multiple weapon batches sequentially against a single target Markov state,
 * preserving exact partial-wound carryover across phases or attached leaders.
 */
export function crunchBatches(
  batches: WeaponEvalBatch[],
  target: TargetProfile,
  rules: RulesConfig = DEFAULT_11TH_RULES,
  preserveOrder = false,
  initialState?: Float64Array
): CrunchResult {
  const M = Math.max(1, target.models);
  const W = Math.max(1, target.w);

  let state: Float64Array = initialState
    ? new Float64Array(initialState)
    : createInitialTargetState(M, W);
  const breakdowns: WeaponBreakdown[] = [];

  for (const batch of batches) {
    const mods = batch.mods ?? EMPTY_MODS;
    const ctx = batch.ctx ?? DEFAULT_CTX;
    const activeWeapons = batch.weapons.filter((w) => w.count > 0);
    const orderedWeapons = preserveOrder
      ? activeWeapons
      : [...activeWeapons].sort((a, b) => distStats(b.damage).mean - distStats(a.damage).mean);

    for (const weapon of orderedWeapons) {
      const hasLethal = hasKwForTarget(weapon.kws, 'lethal hits', target.keywords) || mods.add_lethal;

      if (hasLethal && rules.LETHAL_HITS_OPTIONAL) {
        const withLethal = evaluateSingleWeaponVariant(
          weapon,
          target,
          mods,
          ctx,
          rules,
          state,
          true
        );
        const withoutLethal = evaluateSingleWeaponVariant(
          weapon,
          target,
          mods,
          ctx,
          rules,
          state,
          false
        );

        const chooseLethal =
          withLethal.breakdown.expectedModelsKilled >
            withoutLethal.breakdown.expectedModelsKilled + 1e-9 ||
          (Math.abs(
            withLethal.breakdown.expectedModelsKilled -
              withoutLethal.breakdown.expectedModelsKilled
          ) <= 1e-9 &&
            withLethal.breakdown.expectedDamage >= withoutLethal.breakdown.expectedDamage);

        const chosen = chooseLethal ? withLethal : withoutLethal;
        state = chosen.nextState;
        breakdowns.push(chosen.breakdown);
      } else {
        const evaluated = evaluateSingleWeaponVariant(
          weapon,
          target,
          mods,
          ctx,
          rules,
          state,
          hasLethal
        );
        state = evaluated.nextState;
        breakdowns.push(evaluated.breakdown);
      }
    }
  }

  const finalSummary = summarizeTargetState(state, M, W);
  const ptsPerModel = target.pts_per_model ?? 0;
  const expectedPtsKilled =
    M === 1
      ? Math.min(1, finalSummary.expectedWoundsLost / W) * ptsPerModel
      : finalSummary.expectedKills * ptsPerModel;

  return {
    expectedAttacks: breakdowns.reduce((s, b) => s + b.expectedAttacks, 0),
    expectedHits: breakdowns.reduce((s, b) => s + b.expectedHits, 0),
    expectedWounds: breakdowns.reduce((s, b) => s + b.expectedWounds, 0),
    expectedUnsaved: breakdowns.reduce(
      (s, b) => s + b.expectedNormalUnsaved + b.expectedDevWounds,
      0
    ),
    expectedDevWounds: breakdowns.reduce((s, b) => s + b.expectedDevWounds, 0),
    expectedDamage: finalSummary.expectedWoundsLost,
    expectedModelsKilled: finalSummary.expectedKills,
    expectedPtsKilled,
    killDistribution: finalSummary.killDist,
    wipeProbability: finalSummary.killDist[M] ?? 0,
    weaponBreakdowns: breakdowns,
    finalState: state,
  };
}

/**
 * Main deterministic Mathhammer entry point.
 * Evaluates a list of weapons sequentially against a target, carrying forward
 * the exact target wound/model state distribution (default order: highest expected damage first).
 */
export function crunch(
  weapons: WeaponProfile[],
  target: TargetProfile,
  mods: Modifiers = EMPTY_MODS,
  ctx: CombatContext = DEFAULT_CTX,
  rules: RulesConfig = DEFAULT_11TH_RULES,
  preserveOrder = false
): CrunchResult {
  return crunchBatches([{ weapons, mods, ctx }], target, rules, preserveOrder);
}
