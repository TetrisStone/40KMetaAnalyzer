import {
  CombatContext,
  crunch,
  crunchBatches,
  CrunchResult,
  DEFAULT_CTX,
  EMPTY_MODS,
  Modifiers,
  resolveTargetInv,
  TargetProfile,
  WeaponEvalBatch,
  WeaponProfile,
} from '../engine/crunch';
import { resolvePhaseInv } from '../lib/invFormat';
import { constDist, distStats, parseDiceExpr, shiftDist } from '../engine/dice';
import { DEFAULT_11TH_RULES, RulesConfig } from '../engine/rules';
import {
  getUnitBuffChips,
  hasAnyUnitBuff,
  hasDefensiveUnitBuff,
  mergeUnitBuffsIntoCtx,
  mergeUnitBuffsIntoMods,
  UnitBuffs,
  unitBuffsToAbilityEffects,
} from '../engine/unitBuffs';
import {
  AbilityEffect,
  DatasheetAbility,
  DatasheetFull,
  DatasheetWeapon,
  ListUnit,
  LoadoutSource,
  TargetArchetype,
} from '../types/domain';

export type WeaponModeFilter = 'both' | 'ranged' | 'melee';
export type UnitSizeMode = 'min' | 'max' | 'all';
export type TargetScopeMode = 'all' | 'keyword' | 'archetype' | 'datasheet';
export type WeightingMode = 'equal' | 'meta' | 'manual';
export type AbilityMode = 'off' | 'passive' | 'all';

export interface RankingTargetSpec {
  scope: TargetScopeMode;
  weighting: WeightingMode;
  keyword?: string;
  archetypeId?: string;
  datasheetId?: string;
  manualWeights?: Record<string, number>;
}

export interface WeightedTarget {
  target: TargetProfile;
  weight: number;
  id: string;
  label: string;
}

export interface ResolvedLoadout {
  unitSize: number;
  basePts: number;
  wargearExtraPts: number;
  pts: number;
  source: LoadoutSource;
  weapons: WeaponProfile[];
}

export interface ResolvedLoadoutVariant extends ResolvedLoadout {
  variantId: string;
  variantLabel: string;
  isCustomVariant: boolean;
}

export interface UnitRankingRow {
  rowId: string; // `${datasheetId}:${unitSize}:${variantId}` or with `:L:${leaderId}`
  datasheetId: string;
  variantId: string;
  variantLabel: string;
  isCustomVariant: boolean;
  leaderId: string | null;
  leaderName: string | null;
  leaderPts: number;
  leaderOc: number;
  availableLeaderIds: string[];
  activeAbilityBadges: string[];
  activeUnitBuffChips?: string[];
  name: string;
  factionId: string;
  factionName: string;
  subFaction: string;
  role: string;
  unitSize: number;
  availableSizesCount: number;
  pts: number;
  wargearExtraPts: number;
  loadoutSource: LoadoutSource;
  hasKnownLoadout: boolean;
  evaluatedWeapons: Array<{ name: string; count: number; melee: boolean }>;
  variantWeapons: WeaponProfile[];
  // Offense (modified)
  expectedDamage: number;
  expectedModelsKilled: number;
  expectedPtsKilled: number;
  efficiency: number; // E[pts_killed] / unitPts
  // Offense baseline & deltas
  baselineDamage: number;
  baselineModelsKilled: number;
  baselineExpectedPtsKilled: number;
  baselineEfficiency: number;
  damageDelta: number;
  efficiencyDelta: number;
  baselineRank: number | null;
  modifiedRank: number | null;
  rankDelta: number; // positive = moved UP in rank (e.g. from #5 to #2 = +3)
  // Defense (Gegenrichtung: Durability)
  durabilityPtsToKill: number; // expected pts of reference attacker needed to wipe unit
  baselineDurabilityPtsToKill: number;
  durabilityPtsDelta: number;
  durabilityPerPt: number; // durabilityPtsToKill / unitPts
  baselineDurabilityPerPt: number;
  durabilityDelta: number;
  baselineDefRank: number | null;
  modifiedDefRank: number | null;
  defRankDelta: number;
  // Stats summary
  m: number;
  t: number;
  sv: number;
  inv: number | null;
  invRanged: number | null;
  invMelee: number | null;
  invConditional: boolean;
  w: number;
  oc: number;
  fnp: number | null;
  damageReduction: number;
  keywords: string[];
}

/**
 * Reference attackers for Gegenrichtung (Durability / Haltbarkeit).
 * Each represents a standardized 100-pt offensive package across the 4 primary combat profiles.
 */
export interface ReferenceAttacker {
  id: string;
  label: string;
  pts: number;
  weight: number;
  weapons: WeaponProfile[];
}

export const REFERENCE_ATTACKERS: ReferenceAttacker[] = [
  {
    id: 'ref_anti_horde',
    label: 'Anti-Infantry (20× S4 AP−1 D1, BS 3+)',
    pts: 100,
    weight: 0.25,
    weapons: [
      {
        name: 'Ref Rapid Bolter Battery',
        melee: false,
        range_in: 24,
        attacks: constDist(20),
        skill: 3,
        s: 4,
        ap: 1,
        damage: constDist(1),
        kws: [],
        count: 1,
      },
    ],
  },
  {
    id: 'ref_anti_elite',
    label: 'Anti-Elite (8× S8 AP−2 D2, BS 3+)',
    pts: 100,
    weight: 0.25,
    weapons: [
      {
        name: 'Ref Plasma / Autocannon',
        melee: false,
        range_in: 24,
        attacks: constDist(8),
        skill: 3,
        s: 8,
        ap: 2,
        damage: constDist(2),
        kws: [],
        count: 1,
      },
    ],
  },
  {
    id: 'ref_anti_tank',
    label: 'Anti-Tank (3× S12 AP−3 D6+1, BS 3+)',
    pts: 100,
    weight: 0.25,
    weapons: [
      {
        name: 'Ref Lascannon Battery',
        melee: false,
        range_in: 48,
        attacks: constDist(3),
        skill: 3,
        s: 12,
        ap: 3,
        damage: parseDiceExpr('D6+1').dist,
        kws: [],
        count: 1,
      },
    ],
  },
  {
    id: 'ref_melee',
    label: 'Heavy Melee (12× S6 AP−2 D2, WS 3+)',
    pts: 100,
    weight: 0.25,
    weapons: [
      {
        name: 'Ref Power Weapons',
        melee: true,
        range_in: 0,
        attacks: constDist(12),
        skill: 3,
        s: 6,
        ap: 2,
        damage: constDist(2),
        kws: [],
        count: 1,
      },
    ],
  },
];

export function datasheetWeaponToProfile(
  w: DatasheetWeapon,
  count: number
): WeaponProfile {
  return {
    id: `${w.line}:${w.line_in_wargear}`,
    name: w.name,
    melee: w.melee,
    range_in: w.range_in,
    attacks: w.a_dist,
    attacks_raw: w.a_raw,
    skill: w.bs_ws,
    s: w.s,
    ap: w.ap,
    damage: w.d_dist,
    damage_raw: w.d_raw,
    kws: w.keywords,
    count,
  };
}

function normWeaponName(s: string): string {
  return s
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function weaponBaseName(name: string): string {
  const idx = name.search(/\s[-–—]\s/);
  return idx > 0 ? name.slice(0, idx).trim() : name.trim();
}

function weaponMatchesCostName(weaponName: string, costName: string): boolean {
  const wn = normWeaponName(weaponName);
  const wBase = normWeaponName(weaponBaseName(weaponName));
  const cn = normWeaponName(costName);
  if (!cn) return false;
  return (
    wn === cn ||
    wBase === cn ||
    wn === cn.replace(/s$/, '') ||
    wBase === cn.replace(/s$/, '') ||
    cn === wn.replace(/s$/, '') ||
    cn === wBase.replace(/s$/, '')
  );
}

/**
 * Computes 11th Edition extra points cost from wargear_costs ("per <WeaponName> | +X pts").
 * Avoids double-charging if two firing profiles of the same multi-profile weapon are active.
 */
/**
 * Returns priced 11th-Edition wargear upgrades on a datasheet that are NOT weapon profiles
 * (e.g. Storm Shield +10 pts, Praesidium Shield +35 pts, Orbital Comms Array +10 pts).
 */
export function getNonWeaponWargearCosts(ds: DatasheetFull): Array<{ name: string; pts: number }> {
  const wgCosts = ds.wargearCosts ?? [];
  if (wgCosts.length === 0) return [];
  return wgCosts.filter((wc) => {
    if (wc.pts <= 0) return false;
    return !ds.weapons.some((w) => weaponMatchesCostName(w.name, wc.name));
  });
}

export function computeWargearExtraPts(
  ds: DatasheetFull,
  weapons: WeaponProfile[],
  extraWargearCounts?: Record<string, number>
): number {
  const wgCosts = ds.wargearCosts ?? [];
  if (wgCosts.length === 0) return 0;

  let extra = 0;
  for (const wc of wgCosts) {
    if (wc.pts <= 0) continue;
    // Group matching active weapons by base name (so Standard + Supercharge don't double-charge)
    const maxCountByBase = new Map<string, number>();
    for (const w of weapons) {
      if (w.count <= 0) continue;
      if (weaponMatchesCostName(w.name, wc.name)) {
        const base = normWeaponName(weaponBaseName(w.name));
        maxCountByBase.set(base, Math.max(maxCountByBase.get(base) ?? 0, w.count));
      }
    }
    if (maxCountByBase.size > 0) {
      for (const cnt of maxCountByBase.values()) {
        extra += cnt * wc.pts;
      }
    } else if (extraWargearCounts) {
      const nonWeaponCount = Math.max(0, Math.round(extraWargearCounts[wc.name] ?? 0));
      if (nonWeaponCount > 0) {
        extra += nonWeaponCount * wc.pts;
      }
    }
  }
  return extra;
}

/**
 * Resolves the sub-faction / chapter label for a datasheet.
 * For Space Marines (SM), returns the specific chapter (e.g. "Dark Angels", "Blood Angels")
 * or "Adeptus Astartes" for generic codex units. For other factions, returns faction_name.
 */
export function getDatasheetSubFaction(ds: DatasheetFull): string {
  if (ds.faction_id === 'SM') {
    const fkws = ds.factionKeywords ?? [];
    const chapter = fkws.find((k) => k.toLowerCase() !== 'adeptus astartes');
    return chapter ?? 'Adeptus Astartes';
  }
  return ds.faction_name;
}

/**
 * Resolves unit loadout following priority:
 * 1. manual (explicit user override)
 * 2. list-derived (most common tournament loadout)
 * 3. 40kdc (standard loadout)
 * Returns 'unknown' if no loadout exists (grayed out in UI, never guessed).
 */
export function resolveUnitLoadout(
  ds: DatasheetFull,
  weaponMode: WeaponModeFilter,
  selectedUnitSize?: number
): ResolvedLoadout {
  const validCosts = [...ds.costs].filter((c) => c.pts > 0).sort((a, b) => a.models - b.models);
  const defaultCost =
    (selectedUnitSize
      ? validCosts.find((c) => c.models === selectedUnitSize)
      : undefined) ?? validCosts[0] ?? ds.costs[0];
  const unitSize = defaultCost?.models ?? 1;
  const basePts = defaultCost?.pts && defaultCost.pts > 0 ? defaultCost.pts : 100;

  const priorityOrder: Array<Exclude<LoadoutSource, 'unknown'>> = [
    'manual',
    'list-derived',
    '40kdc',
  ];

  let chosenSource: LoadoutSource = 'unknown';
  let exactEntries = ds.loadouts.filter((l) => l.unit_size === unitSize);
  let scaleFromSize: number | null = null;
  if (exactEntries.length === 0 && ds.loadouts.length > 0) {
    // Fallback to closest saved unit_size and scale non-leader weapons proportionally
    const baseSize = ds.loadouts[0].unit_size;
    exactEntries = ds.loadouts.filter((l) => l.unit_size === baseSize);
    if (baseSize > 0 && baseSize !== unitSize) {
      scaleFromSize = baseSize;
    }
  }

  let matchedEntries: typeof exactEntries = [];
  for (const src of priorityOrder) {
    const bySrc = exactEntries.filter((l) => l.source === src);
    if (bySrc.length > 0) {
      chosenSource = src;
      matchedEntries = bySrc;
      break;
    }
  }

  if (chosenSource === 'unknown' || matchedEntries.length === 0) {
    return { unitSize, basePts, wargearExtraPts: 0, pts: basePts, source: 'unknown', weapons: [] };
  }

  // Always resolve full weapons first so wargear extra pts remain consistent across ranged/melee filter
  const allActiveWeapons: WeaponProfile[] = [];
  const filteredWeapons: WeaponProfile[] = [];
  for (const entry of matchedEntries) {
    const w = ds.weapons.find(
      (item) =>
        item.line === entry.weapon_line &&
        item.line_in_wargear === entry.weapon_line_in_wargear
    );
    if (!w) continue;

    let count = entry.count;
    if (scaleFromSize && scaleFromSize > 0) {
      if (entry.count >= scaleFromSize) {
        count = Math.max(1, Math.round((entry.count * unitSize) / scaleFromSize));
      } else if (scaleFromSize >= 3 && entry.count === scaleFromSize - 1) {
        count = Math.max(1, unitSize - 1);
      }
    }

    const prof = datasheetWeaponToProfile(w, count);
    allActiveWeapons.push(prof);
    if (weaponMode === 'ranged' && w.melee) continue;
    if (weaponMode === 'melee' && !w.melee) continue;
    filteredWeapons.push(prof);
  }

  const wargearExtraPts = computeWargearExtraPts(ds, allActiveWeapons);
  const legalWeapons = excludeRedundantCloseQuarters(ds, filteredWeapons, unitSize);
  return {
    unitSize,
    basePts,
    wargearExtraPts,
    pts: basePts + wargearExtraPts,
    source: chosenSource,
    weapons: legalWeapons,
  };
}

function isCloseQuartersOrPistol(w: WeaponProfile): boolean {
  return w.kws.some((k) => {
    const kw = k.kw.toLowerCase();
    return kw === 'pistol' || kw === 'close-quarters';
  });
}

function isMonsterOrVehicle(ds: DatasheetFull): boolean {
  return ds.keywords.some((k) => {
    const low = k.toLowerCase();
    return low === 'vehicle' || low === 'monster';
  });
}

/**
 * 11th/10th Edition Shooting rule: non-Vehicle / non-Monster models cannot fire
 * Close-Quarters (Pistol) weapons in the same phase as non-Close-Quarters ranged weapons.
 * Models without a main ranged weapon (e.g. a Sergeant/Champion carrying only a pistol + melee)
 * keep their Close-Quarters weapon; redundant pistols carried alongside rifles are excluded.
 */
function excludeRedundantCloseQuarters(
  ds: DatasheetFull,
  weapons: WeaponProfile[],
  unitSize: number
): WeaponProfile[] {
  if (isMonsterOrVehicle(ds)) return weapons;

  const rangedNonCQ = weapons.filter((w) => !w.melee && w.count > 0 && !isCloseQuartersOrPistol(w));
  const rangedCQ = weapons.filter((w) => !w.melee && w.count > 0 && isCloseQuartersOrPistol(w));
  if (rangedNonCQ.length === 0 || rangedCQ.length === 0) return weapons;

  const nonCQCount = rangedNonCQ.reduce((s, w) => s + w.count, 0);
  let remainingFreeModels = Math.max(0, unitSize - nonCQCount);

  // Prefer keeping the strongest Close-Quarters weapon first for any models without a main gun (e.g. Sergeant)
  const cqRanked = [...rangedCQ].sort((a, b) => {
    const dmgA = Object.entries(a.damage).reduce((s, [k, p]) => s + Number(k) * p, 0);
    const dmgB = Object.entries(b.damage).reduce((s, [k, p]) => s + Number(k) * p, 0);
    return b.s * dmgB - a.s * dmgA;
  });

  const keepCountByRef = new Map<WeaponProfile, number>();
  for (const w of cqRanked) {
    const take = Math.min(w.count, remainingFreeModels);
    keepCountByRef.set(w, take);
    remainingFreeModels -= take;
  }

  const out: WeaponProfile[] = [];
  for (const w of weapons) {
    if (!w.melee && isCloseQuartersOrPistol(w)) {
      const keep = keepCountByRef.get(w) ?? 0;
      if (keep > 0) {
        out.push(keep === w.count ? w : { ...w, count: keep });
      }
    } else {
      out.push(w);
    }
  }
  return out;
}

function weaponListSignature(weapons: WeaponProfile[]): string {
  return weapons
    .filter((w) => w.count > 0)
    .map((w) => `${w.id ?? w.name}:${w.count}`)
    .sort()
    .join('|');
}

function filterWeaponsByMode(weapons: WeaponProfile[], mode: WeaponModeFilter): WeaponProfile[] {
  if (mode === 'ranged') return weapons.filter((w) => !w.melee);
  if (mode === 'melee') return weapons.filter((w) => w.melee);
  return weapons;
}

/**
 * Generates the base loadout plus user-saved custom variants and (optionally) smart automatic
 * weapon variants (alternate profiles like Frag/Krak or Standard/Supercharge, 11th-Ed priced
 * wargear swaps like Redemptor Macro Plasma +10 Pkt or Repulsor Laser vs Plasma, and pure-melee swaps).
 */
export function generateLoadoutVariants(
  ds: DatasheetFull,
  weaponMode: WeaponModeFilter,
  selectedUnitSize?: number,
  includeAutoVariants = true
): ResolvedLoadoutVariant[] {
  const baseFull = resolveUnitLoadout(ds, 'both', selectedUnitSize);
  const results: ResolvedLoadoutVariant[] = [
    {
      ...baseFull,
      weapons: filterWeaponsByMode(baseFull.weapons, weaponMode),
      variantId: 'base',
      variantLabel: '',
      isCustomVariant: false,
    },
  ];

  const seenFullSigs = new Set<string>([weaponListSignature(baseFull.weapons)]);

  // 1. Always include user-saved custom variants matching this unit size
  const savedVariants = (ds.variants ?? []).filter((v) => v.unit_size === baseFull.unitSize);
  for (const v of savedVariants) {
    const allVarWeapons: WeaponProfile[] = [];
    for (const e of v.entries) {
      const w = ds.weapons.find(
        (item) => item.line === e.weapon_line && item.line_in_wargear === e.weapon_line_in_wargear
      );
      if (w && e.count > 0) {
        allVarWeapons.push(datasheetWeaponToProfile(w, e.count));
      }
    }
    if (allVarWeapons.length === 0) continue;
    const wgExtra = computeWargearExtraPts(ds, allVarWeapons);
    const pts = v.pts_override !== null && v.pts_override > 0 ? v.pts_override : baseFull.basePts + wgExtra;
    const sig = weaponListSignature(allVarWeapons);
    seenFullSigs.add(sig);
    results.push({
      unitSize: baseFull.unitSize,
      basePts: baseFull.basePts,
      wargearExtraPts: pts - baseFull.basePts,
      pts,
      source: 'manual',
      weapons: filterWeaponsByMode(allVarWeapons, weaponMode),
      variantId: v.id,
      variantLabel: v.label,
      isCustomVariant: true,
    });
  }

  if (!includeAutoVariants || baseFull.source === 'unknown' || baseFull.weapons.length === 0) {
    return results;
  }

  const activeIds = new Set(baseFull.weapons.map((w) => w.id));
  const unusedWeapons = ds.weapons.filter((w) => !activeIds.has(`${w.line}:${w.line_in_wargear}`));
  if (unusedWeapons.length === 0) return results;

  let autoAdded = 0;
  const MAX_AUTO_VARIANTS = 4;

  const pushAutoVariant = (label: string, allVarWeapons: WeaponProfile[]) => {
    if (autoAdded >= MAX_AUTO_VARIANTS) return;
    const legalVarWeapons = excludeRedundantCloseQuarters(ds, allVarWeapons, baseFull.unitSize);
    const sig = weaponListSignature(legalVarWeapons);
    if (seenFullSigs.has(sig)) return;
    seenFullSigs.add(sig);
    const wgExtra = computeWargearExtraPts(ds, allVarWeapons);
    results.push({
      unitSize: baseFull.unitSize,
      basePts: baseFull.basePts,
      wargearExtraPts: wgExtra,
      pts: baseFull.basePts + wgExtra,
      source: baseFull.source,
      weapons: filterWeaponsByMode(legalVarWeapons, weaponMode),
      variantId: `auto_${autoAdded + 1}`,
      variantLabel: label,
      isCustomVariant: false,
    });
    autoAdded++;
  };

  // Pattern A: Alternate firing/melee profiles of an already-equipped weapon
  // (e.g. Standard ↔ Supercharge, Strike ↔ Sweep, Superfrag ↔ Superkrak, Frag ↔ Krak)
  for (const activeW of baseFull.weapons) {
    const activeBase = normWeaponName(weaponBaseName(activeW.name));
    const activeNorm = normWeaponName(activeW.name);

    for (const cand of unusedWeapons) {
      if (cand.melee !== activeW.melee) continue;
      const candBase = normWeaponName(weaponBaseName(cand.name));
      const candNorm = normWeaponName(cand.name);

      const sameMultiProfile = activeBase === candBase && activeNorm !== candNorm;
      const fragToKrak =
        activeNorm.includes('frag') &&
        candNorm === activeNorm.replace(/frag/g, 'krak');
      const krakToFrag =
        activeNorm.includes('krak') &&
        candNorm === activeNorm.replace(/krak/g, 'frag');

      if (sameMultiProfile || fragToKrak || krakToFrag) {
        const swapped = baseFull.weapons.map((w) =>
          w.id === activeW.id ? datasheetWeaponToProfile(cand, activeW.count) : w
        );
        const shortLabel = sameMultiProfile
          ? cand.name.replace(/^.+?\s[-–—]\s/, '').trim()
          : cand.name.replace(/\s*rocket launcher$/i, '').trim();
        pushAutoVariant(shortLabel || cand.name, swapped);
      }
    }
  }

  // Pattern B: Priced 11th-Edition wargear options (from Datasheets_models_cost.csv)
  const wgCosts = ds.wargearCosts ?? [];
  for (const wc of wgCosts) {
    const matchingActive = baseFull.weapons.filter((w) => weaponMatchesCostName(w.name, wc.name));
    const matchingUnused = unusedWeapons.filter((w) => weaponMatchesCostName(w.name, wc.name));

    // Case B1: Priced weapon is NOT in default loadout (e.g. Redemptor Macro Plasma +10, Desolation Vengor +5)
    if (matchingActive.length === 0 && matchingUnused.length > 0) {
      for (const cand of matchingUnused) {
        const sameModeActive = baseFull.weapons.filter((w) => w.melee === cand.melee);
        if (sameModeActive.length === 0) continue;

        let swapped: WeaponProfile[] | null = null;
        if (baseFull.unitSize === 1) {
          // Single-model vehicle/monster: replace main gun (highest S * meanDmg among count === 1)
          const singleCandidates = sameModeActive.filter((w) => w.count === 1);
          const targetPool = singleCandidates.length > 0 ? singleCandidates : sameModeActive;
          const toReplace = [...targetPool].sort((a, b) => {
            const scoreA = a.s * Object.entries(a.damage).reduce((s, [k, p]) => s + Number(k) * p, 0);
            const scoreB = b.s * Object.entries(b.damage).reduce((s, [k, p]) => s + Number(k) * p, 0);
            return scoreB - scoreA;
          })[0];
          if (toReplace) {
            swapped = baseFull.weapons.map((w) =>
              w.id === toReplace.id ? datasheetWeaponToProfile(cand, toReplace.count) : w
            );
          }
        } else {
          // Multi-model squad: upgrade 1 model (decrement full-squad main gun by 1, add 1x priced weapon)
          const fullSquadWeapon = [...sameModeActive]
            .filter((w) => w.count >= baseFull.unitSize)
            .sort((a, b) => b.range_in - a.range_in || b.s - a.s)[0];
          if (fullSquadWeapon) {
            swapped = [
              ...baseFull.weapons.map((w) =>
                w.id === fullSquadWeapon.id ? { ...w, count: w.count - 1 } : w
              ),
              datasheetWeaponToProfile(cand, 1),
            ];
          } else {
            const leaderWeapon = sameModeActive.find((w) => w.count === 1);
            if (leaderWeapon) {
              swapped = baseFull.weapons.map((w) =>
                w.id === leaderWeapon.id ? datasheetWeaponToProfile(cand, 1) : w
              );
            }
          }
        }

        if (swapped) {
          pushAutoVariant(cand.name, swapped);
        }
      }
    }

    // Case B2: Priced weapon IS ALREADY in default loadout (e.g. Repulsor Executioner Heavy Laser Destroyer +10)
    // Offer swapping it for the unit's major unpriced alternative weapon(s) (e.g. Macro Plasma Incinerator)
    if (matchingActive.length > 0) {
      const pricedActive = matchingActive[0];
      const majorAlts = unusedWeapons.filter(
        (u) =>
          u.melee === pricedActive.melee &&
          !wgCosts.some((otherWc) => weaponMatchesCostName(u.name, otherWc.name)) &&
          (u.s >= 7 || u.d_mean >= 2)
      );
      for (const alt of majorAlts) {
        const swapped = baseFull.weapons.map((w) =>
          w.id === pricedActive.id ? datasheetWeaponToProfile(alt, pricedActive.count) : w
        );
        pushAutoVariant(alt.name, swapped);
      }
    }
  }

  // Pattern C: Pure-melee multi-model elite squads with an alternative primary melee weapon
  // (e.g. Deathwing Knights: 4x Mace of Absolution ↔ 4x Power Weapon)
  const hasAnyRanged = baseFull.weapons.some((w) => !w.melee);
  if (!hasAnyRanged && baseFull.unitSize > 1) {
    const squadMelee = [...baseFull.weapons]
      .filter((w) => w.melee && w.count >= Math.max(2, baseFull.unitSize - 1))
      .sort((a, b) => b.count - a.count)[0];
    if (squadMelee) {
      const altMelee = unusedWeapons.filter((u) => u.melee && u.s >= 5 && u.d_mean >= 2);
      for (const alt of altMelee) {
        // Avoid swapping for a single-model character relic weapon if name says "Relic"
        if (/relic/i.test(alt.name) && squadMelee.count > 1) continue;
        const swapped = baseFull.weapons.map((w) =>
          w.id === squadMelee.id ? datasheetWeaponToProfile(alt, squadMelee.count) : w
        );
        pushAutoVariant(alt.name, swapped);
      }
    }
  }

  return results;
}

export function getAbilityKey(ab: DatasheetAbility): string {
  return `${ab.datasheet_id}:${ab.line}:${ab.name}`;
}

export function getActiveAbilityEffects(
  ds: DatasheetFull,
  abilityMode: AbilityMode,
  customEnabledKeys?: Set<string> | null,
  scopeFilter?: 'unit' | 'all'
): AbilityEffect[] {
  const out: AbilityEffect[] = [];
  for (const ab of ds.abilities) {
    const eff = ab.effect;
    if (!eff) continue;
    if (scopeFilter === 'unit' && eff.scope !== 'unit') continue;
    if (customEnabledKeys) {
      if (!customEnabledKeys.has(getAbilityKey(ab))) continue;
    } else {
      if (abilityMode === 'off') continue;
      if (eff.requiresDamagedState) continue;
      if (abilityMode === 'passive' && eff.timing !== 'always') continue;
    }
    out.push(eff);
  }
  return out;
}

export function getLeaderUnitBuffBadges(
  leader: DatasheetFull,
  abilityMode: AbilityMode = 'all'
): string[] {
  const effects = getActiveAbilityEffects(leader, abilityMode === 'off' ? 'passive' : abilityMode, null, 'unit');
  return Array.from(new Set(effects.map((e) => e.summary).filter(Boolean)));
}

export function getDatasheetBasePts(ds: DatasheetFull, selectedSize?: number): number {
  const validCosts = [...ds.costs].filter((c) => c.pts > 0).sort((a, b) => a.models - b.models);
  const cost =
    (selectedSize ? validCosts.find((c) => c.models === selectedSize) : undefined) ??
    validCosts[0] ??
    ds.costs[0];
  return cost?.pts && cost.pts > 0 ? cost.pts : 100;
}

function matchesOffensiveTargetCond(eff: AbilityEffect, target: TargetProfile): boolean {
  if (!eff.targetCond || eff.targetCond === 'any' || eff.targetCond === 's_gt_t') return true;
  const kws = new Set(target.keywords.map((k) => k.toLowerCase()));
  const isMV = kws.has('monster') || kws.has('vehicle');
  if (eff.targetCond === 'monster_vehicle') return isMV;
  if (eff.targetCond === 'non_monster_vehicle') return !isMV;
  if (eff.targetCond === 'infantry') return kws.has('infantry');
  return true;
}

function mergeReroll(a: 'none' | 'ones' | 'fails', b?: 'ones' | 'fails'): 'none' | 'ones' | 'fails' {
  if (!b) return a;
  if (a === 'fails' || b === 'fails') return 'fails';
  return 'ones';
}

function applyEffectsToWeaponBatch(
  weapons: WeaponProfile[],
  target: TargetProfile,
  baseMods: Modifiers,
  effects: AbilityEffect[]
): { weapons: WeaponProfile[]; mods: Modifiers } {
  if (effects.length === 0 || weapons.length === 0) {
    return { weapons, mods: baseMods };
  }

  let hitModSum = 0;
  let woundModSum = 0;
  let bsModSum = 0;
  let apModSum = 0;
  let dmgModSum = 0;
  let extraA = 0;
  let extraS = 0;
  let rrHit = baseMods.reroll_hits;
  let rrWound = baseMods.reroll_wounds;
  let addLethal = baseMods.add_lethal;
  let addSustained = baseMods.add_sustained;
  let addDev = baseMods.add_dev;
  let addTwinLinked = false;
  let addIgnoresCover = false;
  let addLance = false;

  for (const eff of effects) {
    if (!matchesOffensiveTargetCond(eff, target)) continue;
    if (eff.hitMod) hitModSum += eff.hitMod;
    if (eff.woundMod) woundModSum += eff.woundMod;
    if (eff.bsMod) bsModSum += eff.bsMod;
    if (eff.apMod) apModSum += eff.apMod;
    if (eff.dmgMod) dmgModSum += eff.dmgMod;
    if (eff.extraAttacks) extraA += eff.extraAttacks;
    if (eff.extraStrength) extraS += eff.extraStrength;
    rrHit = mergeReroll(rrHit, eff.rerollHits);
    rrWound = mergeReroll(rrWound, eff.rerollWounds);
    if (eff.addLethal) addLethal = true;
    if (eff.addSustained) addSustained = Math.max(addSustained, eff.addSustained);
    if (eff.addDev) addDev = true;
    if (eff.addTwinLinked) addTwinLinked = true;
    if (eff.ignoresCover) addIgnoresCover = true;
    if (eff.addLance) addLance = true;
  }

  const nextMods: Modifiers = {
    ...baseMods,
    bs_mods: bsModSum !== 0 ? [...baseMods.bs_mods, bsModSum] : baseMods.bs_mods,
    hit_mods: hitModSum !== 0 ? [...baseMods.hit_mods, hitModSum] : baseMods.hit_mods,
    wound_mods: woundModSum !== 0 ? [...baseMods.wound_mods, woundModSum] : baseMods.wound_mods,
    ap_mod: baseMods.ap_mod + apModSum,
    dmg_mod: baseMods.dmg_mod + dmgModSum,
    reroll_hits: rrHit,
    reroll_wounds: rrWound,
    add_lethal: addLethal,
    add_sustained: addSustained,
    add_dev: addDev,
  };

  if (extraA === 0 && extraS === 0 && !addTwinLinked && !addIgnoresCover && !addLance) {
    return { weapons, mods: nextMods };
  }

  const nextWeapons = weapons.map((w) => {
    let kws = w.kws;
    const hasKwCi = (name: string) => kws.some((k) => k.kw.toLowerCase() === name);
    if (addTwinLinked && !hasKwCi('twin-linked')) {
      kws = [...kws, { kw: 'twin-linked' }];
    }
    if (addIgnoresCover && !hasKwCi('ignores cover')) {
      kws = [...kws, { kw: 'ignores cover' }];
    }
    if (addLance && !hasKwCi('lance')) {
      kws = [...kws, { kw: 'lance' }];
    }
    const isExtraAttacksWeapon = hasKwCi('extra attacks');
    return {
      ...w,
      attacks: extraA > 0 && !isExtraAttacksWeapon ? shiftDist(w.attacks, extraA) : w.attacks,
      s: extraS > 0 ? w.s + extraS : w.s,
      kws,
    };
  });

  return { weapons: nextWeapons, mods: nextMods };
}

function hasAnyOffensiveEffect(effects: AbilityEffect[]): AbilityEffect[] {
  return effects.filter(
    (e) =>
      e.hitMod ||
      e.woundMod ||
      e.bsMod ||
      e.apMod ||
      e.dmgMod ||
      e.extraAttacks ||
      e.extraStrength ||
      e.rerollHits ||
      e.rerollWounds ||
      e.addLethal ||
      e.addSustained ||
      e.addDev ||
      e.addTwinLinked ||
      e.ignoresCover ||
      e.addLance
  );
}

export function buildAbilityBatches(
  weapons: WeaponProfile[],
  target: TargetProfile,
  mods: Modifiers,
  ctx: CombatContext,
  effects: AbilityEffect[],
  preserveOrder = false
): WeaponEvalBatch[] {
  const activeWeps = weapons.filter((w) => w.count > 0);
  if (activeWeps.length === 0) return [];

  const offensiveEffects = hasAnyOffensiveEffect(effects);
  if (offensiveEffects.length === 0) {
    return [{ weapons: activeWeps, mods, ctx }];
  }

  const hasPhaseSpecific = offensiveEffects.some((e) => e.phase !== 'all');
  if (!hasPhaseSpecific) {
    const batch = applyEffectsToWeaponBatch(activeWeps, target, mods, offensiveEffects);
    return [{ weapons: batch.weapons, mods: batch.mods, ctx }];
  }

  if (preserveOrder) {
    // Keep 1-to-1 breakdown index alignment with activeWeps when preserveOrder is true
    return activeWeps.map((w) => {
      const phase = w.melee ? 'melee' : 'ranged';
      const wEffs = offensiveEffects.filter((e) => e.phase === 'all' || e.phase === phase);
      const batch = applyEffectsToWeaponBatch([w], target, mods, wEffs);
      return { weapons: batch.weapons, mods: batch.mods, ctx };
    });
  }

  const rangedWeps = activeWeps.filter((w) => !w.melee);
  const meleeWeps = activeWeps.filter((w) => w.melee);
  const batches: WeaponEvalBatch[] = [];

  if (rangedWeps.length > 0) {
    const rEffs = offensiveEffects.filter((e) => e.phase === 'all' || e.phase === 'ranged');
    const rBatch = applyEffectsToWeaponBatch(rangedWeps, target, mods, rEffs);
    batches.push({ weapons: rBatch.weapons, mods: rBatch.mods, ctx });
  }
  if (meleeWeps.length > 0) {
    const mEffs = offensiveEffects.filter((e) => e.phase === 'all' || e.phase === 'melee');
    const mBatch = applyEffectsToWeaponBatch(meleeWeps, target, mods, mEffs);
    batches.push({ weapons: mBatch.weapons, mods: mBatch.mods, ctx });
  }
  return batches;
}

/**
 * Evaluates a weapon set against a target with structured offensive AbilityEffects cleanly applied per phase,
 * preserving exact Markov wound-state carryover across ranged and melee phases.
 */
export function crunchWithAbilityEffects(
  weapons: WeaponProfile[],
  target: TargetProfile,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig,
  effects: AbilityEffect[],
  preserveOrder = false
): CrunchResult {
  const batches = buildAbilityBatches(weapons, target, mods, ctx, effects, preserveOrder);
  return crunchBatches(batches, target, rules, preserveOrder);
}

/**
 * Evaluates an attached unit (Bodyguard + Leader) sequentially against a single target Markov state
 * so partial wounds carry over cleanly between Bodyguard and Leader weapons.
 */
export function crunchAttachedWithAbilityEffects(
  bgWeapons: WeaponProfile[],
  bgEffects: AbilityEffect[],
  leaderWeapons: WeaponProfile[],
  leaderEffects: AbilityEffect[],
  target: TargetProfile,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig,
  preserveOrder = false
): CrunchResult {
  const batches = [
    ...buildAbilityBatches(bgWeapons, target, mods, ctx, bgEffects, preserveOrder),
    ...buildAbilityBatches(leaderWeapons, target, mods, ctx, leaderEffects, preserveOrder),
  ];
  return crunchBatches(batches, target, rules, preserveOrder);
}

export function combineCrunchResults(a: CrunchResult, b: CrunchResult, target: TargetProfile): CrunchResult {
  const models = Math.max(1, target.models);
  const killDist = new Array(models + 1).fill(0);
  for (let i = 0; i < a.killDistribution.length; i++) {
    const pa = a.killDistribution[i] ?? 0;
    if (pa <= 1e-12) continue;
    for (let j = 0; j < b.killDistribution.length; j++) {
      const pb = b.killDistribution[j] ?? 0;
      if (pb <= 1e-12) continue;
      const tot = Math.min(models, i + j);
      killDist[tot] += pa * pb;
    }
  }
  const expectedModelsKilled = killDist.reduce((s, p, k) => s + k * p, 0);
  const expectedDamage = Math.min(
    models * Math.max(1, target.w),
    a.expectedDamage + b.expectedDamage
  );
  const ppm = target.pts_per_model ?? 0;
  const expectedPtsKilled =
    models === 1
      ? Math.min(1, expectedDamage / Math.max(1, target.w)) * ppm
      : expectedModelsKilled * ppm;

  return {
    expectedAttacks: a.expectedAttacks + b.expectedAttacks,
    expectedHits: a.expectedHits + b.expectedHits,
    expectedWounds: a.expectedWounds + b.expectedWounds,
    expectedUnsaved: a.expectedUnsaved + b.expectedUnsaved,
    expectedDevWounds: a.expectedDevWounds + b.expectedDevWounds,
    expectedDamage,
    expectedModelsKilled,
    expectedPtsKilled,
    killDistribution: killDist,
    wipeProbability: killDist[models] ?? 0,
    weaponBreakdowns: [...a.weaponBreakdowns, ...b.weaponBreakdowns],
  };
}

/**
 * Converts a Datasheet into a TargetProfile for single-datasheet targeting or durability evaluation.
 */
export function datasheetToTarget(
  ds: DatasheetFull,
  selectedSize?: number,
  includeInferredAbilities = true
): TargetProfile {
  const m = ds.models[0] ?? {
    t: 4,
    sv: 3,
    inv: null,
    inv_ranged: null,
    inv_melee: null,
    inv_conditional: false,
    w: 2,
    m: 6,
    oc: 1,
    ld: 6,
  };
  const { invRanged, invMelee, invConditional } = resolvePhaseInv(m);
  const validCosts = [...ds.costs].filter((c) => c.pts > 0).sort((a, b) => a.models - b.models);
  const cost =
    (selectedSize ? validCosts.find((c) => c.models === selectedSize) : undefined) ??
    validCosts[0] ??
    ds.costs[0];
  const models = cost?.models ?? 1;
  const pts = cost?.pts && cost.pts > 0 ? cost.pts : 100;
  const fnp = ds.defenseOverride?.fnp ?? (includeInferredAbilities ? ds.inferredFnp : null) ?? null;
  const dr = ds.defenseOverride?.damage_reduction ?? (includeInferredAbilities ? ds.inferredDr : 0) ?? 0;

  return {
    id: ds.id,
    label: ds.name,
    t: m.t,
    sv: m.sv,
    inv: m.inv,
    inv_ranged: invRanged,
    inv_melee: invMelee,
    inv_conditional: invConditional,
    w: m.w,
    models,
    keywords: ds.keywords,
    fnp,
    damage_reduction: dr,
    pts_per_model: models > 0 ? pts / models : pts,
  };
}

/**
 * Classifies a datasheet into the closest TargetArchetype ID to compute Meta weights from tournament lists.
 */
export function matchDatasheetToArchetypeId(
  ds: DatasheetFull,
  archetypes: TargetArchetype[]
): string {
  const m = ds.models[0];
  if (!m || archetypes.length === 0) return archetypes[0]?.id ?? 'meq';
  const dsKws = new Set(ds.keywords.map((k) => k.toLowerCase()));

  let bestId = archetypes[0].id;
  let bestDist = Infinity;

  for (const arch of archetypes) {
    const tDiff = Math.abs(m.t - arch.t) * 2.2;
    const wDiff = Math.abs(Math.log2(Math.max(1, m.w)) - Math.log2(Math.max(1, arch.w))) * 3.0;
    const svDiff = Math.abs(m.sv - arch.sv) * 1.1;
    const invDiff =
      m.inv !== null && arch.inv !== null
        ? Math.abs(m.inv - arch.inv) * 0.8
        : m.inv !== null || arch.inv !== null
        ? 1.5
        : 0;
    const kwMatch = arch.keywords.some((k) => dsKws.has(k.toLowerCase())) ? 0 : 2.5;
    const score = tDiff + wDiff + svDiff + invDiff + kwMatch;
    if (score < bestDist) {
      bestDist = score;
      bestId = arch.id;
    }
  }
  return bestId;
}

/**
 * Computes normalized Meta weights across target archetypes based on played list_units.
 */
export function computeMetaArchetypeWeights(
  archetypes: TargetArchetype[],
  datasheets: DatasheetFull[],
  listUnits: ListUnit[]
): Record<string, number> {
  const dsMap = new Map(datasheets.map((d) => [d.id, d]));
  const counts: Record<string, number> = {};
  for (const a of archetypes) counts[a.id] = 0;

  let totalPts = 0;
  for (const lu of listUnits) {
    const ds = dsMap.get(lu.datasheet_id);
    if (!ds) continue;
    const archId = matchDatasheetToArchetypeId(ds, archetypes);
    const weightContribution = Math.max(1, lu.pts);
    counts[archId] = (counts[archId] ?? 0) + weightContribution;
    totalPts += weightContribution;
  }

  const weights: Record<string, number> = {};
  if (totalPts <= 0) {
    const eq = archetypes.length > 0 ? 1 / archetypes.length : 1;
    for (const a of archetypes) weights[a.id] = eq;
    return weights;
  }

  for (const a of archetypes) {
    weights[a.id] = (counts[a.id] ?? 0) / totalPts;
  }
  return weights;
}

/**
 * Resolves the list of weighted TargetProfiles for a given target selection.
 */
export function buildWeightedTargets(
  spec: RankingTargetSpec,
  archetypes: TargetArchetype[],
  allDatasheets: DatasheetFull[],
  metaWeights: Record<string, number>
): WeightedTarget[] {
  if (spec.scope === 'archetype' && spec.archetypeId) {
    const arch = archetypes.find((a) => a.id === spec.archetypeId) ?? archetypes[0];
    if (!arch) return [];
    return [
      {
        id: arch.id,
        label: arch.label,
        weight: 1,
        target: {
          id: arch.id,
          label: arch.label,
          t: arch.t,
          sv: arch.sv,
          inv: arch.inv,
          w: arch.w,
          fnp: arch.fnp,
          damage_reduction: arch.damage_reduction,
          models: arch.models,
          keywords: arch.keywords,
          pts_per_model: arch.pts_per_model,
        },
      },
    ];
  }

  if (spec.scope === 'datasheet' && spec.datasheetId) {
    const ds = allDatasheets.find((d) => d.id === spec.datasheetId);
    if (!ds) return [];
    return [
      {
        id: ds.id,
        label: ds.name,
        weight: 1,
        target: datasheetToTarget(ds),
      },
    ];
  }

  let pool = archetypes;
  if (spec.scope === 'keyword' && spec.keyword) {
    const kwLower = spec.keyword.toLowerCase();
    const filtered = archetypes.filter((a) =>
      a.keywords.some((k) => k.toLowerCase() === kwLower)
    );
    if (filtered.length > 0) {
      pool = filtered;
    } else {
      // Fallback: build targets directly from datasheets carrying that keyword
      const matchingDs = allDatasheets.filter((d) =>
        d.keywords.some((k) => k.toLowerCase() === kwLower)
      );
      if (matchingDs.length > 0) {
        const w = 1 / matchingDs.length;
        return matchingDs.map((d) => ({
          id: d.id,
          label: d.name,
          weight: w,
          target: datasheetToTarget(d),
        }));
      }
    }
  }

  const rawWeights = pool.map((a) => {
    if (spec.weighting === 'equal') return 1;
    if (spec.weighting === 'meta') return Math.max(0.001, metaWeights[a.id] ?? 0);
    return Math.max(0, spec.manualWeights?.[a.id] ?? a.weight_manual);
  });

  const sumW = rawWeights.reduce((s, v) => s + v, 0);
  const normDiv = sumW > 0 ? sumW : pool.length || 1;

  return pool.map((arch, idx) => ({
    id: arch.id,
    label: arch.label,
    weight: sumW > 0 ? rawWeights[idx] / normDiv : 1 / normDiv,
    target: {
      id: arch.id,
      label: arch.label,
      t: arch.t,
      sv: arch.sv,
      inv: arch.inv,
      w: arch.w,
      fnp: arch.fnp,
      damage_reduction: arch.damage_reduction,
      models: arch.models,
      keywords: arch.keywords,
      pts_per_model: arch.pts_per_model,
    },
  }));
}

/**
 * Computes durability (Gegenrichtung): expected points of reference attacker needed to wipe the unit.
 * Supports structured defensive AbilityEffects (DR, Halve D, -1 Wound if S>T, Stealth, 4++ InSv, FNP, -1 AP, etc.).
 */
export function computeUnitDurability(
  ds: DatasheetFull,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig,
  refAttackerId?: string,
  selectedUnitSize?: number,
  overrideUnitPts?: number,
  activeDefensiveEffects?: AbilityEffect[]
): { ptsToKill: number; durabilityPerPt: number } {
  const useExplicitEffects = activeDefensiveEffects !== undefined;
  const baseTarget = datasheetToTarget(ds, selectedUnitSize, !useExplicitEffects);
  const unitPts = Math.max(
    1,
    overrideUnitPts && overrideUnitPts > 0
      ? overrideUnitPts
      : baseTarget.models * (baseTarget.pts_per_model ?? 1)
  );
  const effects = activeDefensiveEffects ?? [];

  const attackers =
    refAttackerId && refAttackerId !== 'all'
      ? REFERENCE_ATTACKERS.filter((a) => a.id === refAttackerId)
      : REFERENCE_ATTACKERS;
  const totalWeight = attackers.reduce((s, a) => s + a.weight, 0) || 1;

  let weightedLethalityPerPt = 0;
  for (const attacker of attackers) {
    const isMeleeAtk = Boolean(attacker.weapons[0]?.melee);
    const atkS = attacker.weapons[0]?.s ?? 4;

    let extraBsMod = 0;
    let extraHitMod = 0;
    let extraWoundMod = 0;
    let extraApMod = 0;
    let extraSaveMod = 0;
    let extraDr = 0;
    let extraWounds = 0;
    let halveDamage = false;
    let bestInv = resolveTargetInv(baseTarget, isMeleeAtk, ctx);
    let bestFnp = baseTarget.fnp ?? null;
    let hasStealth = false;

    for (const eff of effects) {
      if (eff.phase === 'ranged' && isMeleeAtk) continue;
      if (eff.phase === 'melee' && !isMeleeAtk) continue;
      if (eff.targetCond === 's_gt_t' && !(atkS > baseTarget.t)) continue;

      if (eff.defBsMod) {
        if (eff.summary.toLowerCase().includes('stealth')) {
          hasStealth = true;
        } else {
          extraBsMod += eff.defBsMod;
        }
      }
      if (eff.defHitMod) extraHitMod += eff.defHitMod;
      if (eff.defWoundMod) extraWoundMod += eff.defWoundMod;
      if (eff.defApMod) extraApMod += eff.defApMod;
      if (eff.defSaveMod) extraSaveMod += eff.defSaveMod;
      if (eff.defDamageReduction) extraDr = Math.max(extraDr, eff.defDamageReduction);
      if (eff.defExtraWounds) extraWounds += eff.defExtraWounds;
      if (eff.defHalveDamage) halveDamage = true;
      if (eff.defInvOverride) {
        bestInv = bestInv === null ? eff.defInvOverride : Math.min(bestInv, eff.defInvOverride);
      }
      if (eff.defFnpOverride) {
        bestFnp = bestFnp === null ? eff.defFnpOverride : Math.min(bestFnp, eff.defFnpOverride);
      }
    }

    // Non-saturating probe pool: enough models so a 100-pt reference salvo never caps out on cheap units
    const maxPossibleAttacks = attacker.weapons.reduce(
      (s, w) => s + distStats(w.attacks).max * w.count,
      0
    );
    const probeModels = Math.max(baseTarget.models, maxPossibleAttacks + 1);
    const effectiveW = Math.max(1, baseTarget.w + extraWounds);

    const target: TargetProfile = {
      ...baseTarget,
      w: effectiveW,
      models: probeModels,
      inv: bestInv,
      inv_ranged: bestInv,
      inv_melee: bestInv,
      inv_conditional: false,
      fnp: bestFnp,
      damage_reduction: Math.max(baseTarget.damage_reduction ?? 0, extraDr),
      halve_damage: halveDamage,
    };

    const effectiveMods: Modifiers = {
      ...mods,
      bs_mods: extraBsMod !== 0 ? [...mods.bs_mods, extraBsMod] : mods.bs_mods,
      hit_mods: [
        ...mods.hit_mods,
        ...(ds.defenseOverride?.hit_mod ? [ds.defenseOverride.hit_mod] : []),
        ...(extraHitMod !== 0 ? [extraHitMod] : []),
      ],
      wound_mods: [
        ...mods.wound_mods,
        ...(ds.defenseOverride?.wound_mod ? [ds.defenseOverride.wound_mod] : []),
        ...(extraWoundMod !== 0 ? [extraWoundMod] : []),
      ],
      ap_mod: mods.ap_mod + extraApMod,
      save_mods: extraSaveMod !== 0 ? [...mods.save_mods, extraSaveMod] : mods.save_mods,
    };

    const effectiveCtx: CombatContext = hasStealth ? { ...ctx, target_stealth: true } : ctx;

    const res = crunch(attacker.weapons, target, effectiveMods, effectiveCtx, rules);
    const totalUnitWounds = Math.max(1, baseTarget.models * effectiveW);
    const fracDestroyed = res.expectedDamage / totalUnitWounds;
    weightedLethalityPerPt +=
      (attacker.weight / totalWeight) * (fracDestroyed / Math.max(1, attacker.pts));
  }

  const ptsToKill =
    weightedLethalityPerPt > 1e-6
      ? Math.min(1 / weightedLethalityPerPt, unitPts * 25)
      : unitPts * 25;

  return {
    ptsToKill,
    durabilityPerPt: ptsToKill / unitPts,
  };
}

/**
 * Two-stage 11th Edition Attached Unit durability:
 * Stage 1: Enemy must wipe Bodyguard (with Bodyguard abilities + Leader unit-wide defensive buffs).
 * Stage 2: Remaining attacks then kill the Leader against the Leader's own profile + abilities.
 */
export function computeAttachedUnitDurability(
  bodyguard: DatasheetFull,
  leader: DatasheetFull,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig,
  refAttackerId: string,
  bodyguardUnitSize: number | undefined,
  totalCombinedPts: number,
  bodyguardEffects: AbilityEffect[],
  leaderEffects: AbilityEffect[]
): { ptsToKill: number; durabilityPerPt: number } {
  const leaderUnitEffects = leaderEffects.filter((e) => e.scope === 'unit');
  const bgDur = computeUnitDurability(
    bodyguard,
    mods,
    ctx,
    rules,
    refAttackerId,
    bodyguardUnitSize,
    undefined,
    [...bodyguardEffects, ...leaderUnitEffects]
  );
  const leaderDur = computeUnitDurability(
    leader,
    mods,
    ctx,
    rules,
    refAttackerId,
    1,
    undefined,
    leaderEffects
  );
  const totalPtsToKill = bgDur.ptsToKill + leaderDur.ptsToKill;
  return {
    ptsToKill: totalPtsToKill,
    durabilityPerPt: totalPtsToKill / Math.max(1, totalCombinedPts),
  };
}

/**
 * Computes full Faction Rankings (Offense, Durability & Combined Allrounder) with:
 * - Baseline vs. Modified Rank Deltas
 * - Toggleable AbilityMode ('off' | 'passive' | 'all')
 * - Automatic weapon variants + custom saved variants (incl. saved leader combos)
 * - Per-unit inline Leader multi-select (`selectedLeadersByUnit`) & faction-wide `+ Alle Leader` (`expandAllLeaders`)
 */
export function computeFactionRankings(
  datasheets: DatasheetFull[],
  weightedTargets: WeightedTarget[],
  weaponMode: WeaponModeFilter,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig = DEFAULT_11TH_RULES,
  refAttackerId = 'all',
  unitSizeMode: UnitSizeMode = 'min',
  includeAutoVariants = true,
  abilityMode: AbilityMode = 'passive',
  allDatasheetsForLookup?: DatasheetFull[],
  selectedLeadersByUnit?: Record<string, string[]>,
  expandAllLeaders = false,
  unitBuffsByRow?: Record<string, UnitBuffs>
): UnitRankingRow[] {
  const rows: UnitRankingRow[] = [];
  const lookupList = allDatasheetsForLookup ?? datasheets;
  const dsById = new Map(lookupList.map((d) => [d.id, d]));

  // Cache leader durability & weapon loadouts so faction-wide leader expansion stays blazing fast!
  const leaderDurCache = new Map<
    string,
    { mod: { ptsToKill: number }; base: { ptsToKill: number } }
  >();
  const leaderLoadoutCache = new Map<string, ResolvedLoadout>();
  const leaderEffectsCache = new Map<string, AbilityEffect[]>();

  const getLeaderData = (leader: DatasheetFull) => {
    let effs = leaderEffectsCache.get(leader.id);
    if (!effs) {
      effs = getActiveAbilityEffects(leader, abilityMode);
      leaderEffectsCache.set(leader.id, effs);
    }
    let lLoadout = leaderLoadoutCache.get(leader.id);
    if (!lLoadout) {
      lLoadout = resolveUnitLoadout(leader, weaponMode, 1);
      leaderLoadoutCache.set(leader.id, lLoadout);
    }
    let dur = leaderDurCache.get(leader.id);
    if (!dur) {
      dur = {
        mod: computeUnitDurability(leader, mods, ctx, rules, refAttackerId, 1, undefined, effs),
        base: computeUnitDurability(
          leader,
          EMPTY_MODS,
          DEFAULT_CTX,
          rules,
          refAttackerId,
          1,
          undefined,
          effs
        ),
      };
      leaderDurCache.set(leader.id, dur);
    }
    return { effects: effs, loadout: lLoadout, dur };
  };

  for (const ds of datasheets) {
    const sortedCosts = [...ds.costs].filter((c) => c.pts > 0).sort((a, b) => a.models - b.models);
    const availableSizesCount = Math.max(1, sortedCosts.length);
    const sizesToEval: Array<number | undefined> =
      sortedCosts.length === 0
        ? [undefined]
        : unitSizeMode === 'all'
        ? sortedCosts.map((c) => c.models)
        : unitSizeMode === 'max'
        ? [sortedCosts[sortedCosts.length - 1].models]
        : [sortedCosts[0].models];

    const m = ds.models[0] ?? {
      m: 6,
      t: 4,
      sv: 3,
      inv: null,
      inv_ranged: null,
      inv_melee: null,
      inv_conditional: false,
      w: 2,
      oc: 1,
    };
    const mInv = resolvePhaseInv(m);

    const dsEffects = getActiveAbilityEffects(ds, abilityMode);
    const availableLeaderIds = (ds.leaderIds ?? []).filter((lid) => dsById.has(lid));

    // Determine which leaders should generate attached rows for THIS datasheet
    const leadersToExpandIds = new Set<string>();
    if (expandAllLeaders) {
      for (const lid of availableLeaderIds) leadersToExpandIds.add(lid);
    }
    const inlineSelected = selectedLeadersByUnit?.[ds.id] ?? [];
    for (const lid of inlineSelected) {
      if (dsById.has(lid)) leadersToExpandIds.add(lid);
    }

    for (const chosenSize of sizesToEval) {
      const variants = generateLoadoutVariants(ds, weaponMode, chosenSize, includeAutoVariants);

      // Compute solo durability once per datasheet+size (scaled by each variant's exact pts!)
      const baseDurMod = computeUnitDurability(
        ds,
        mods,
        ctx,
        rules,
        refAttackerId,
        variants[0]?.unitSize,
        undefined,
        dsEffects
      );
      const baseDurBase = computeUnitDurability(
        ds,
        EMPTY_MODS,
        DEFAULT_CTX,
        rules,
        refAttackerId,
        variants[0]?.unitSize,
        undefined,
        dsEffects
      );

      for (const loadout of variants) {
        // Check if this is a custom saved variant that has a saved leader_id attached
        const savedVariantMeta = loadout.isCustomVariant
          ? ds.variants.find((v) => v.id === loadout.variantId)
          : undefined;
        const savedLeader = savedVariantMeta?.leader_id
          ? dsById.get(savedVariantMeta.leader_id) ?? null
          : null;

        const hasKnownLoadout = loadout.source !== 'unknown';

        if (savedLeader) {
          const savedRowId = `${ds.id}:${loadout.unitSize}:${loadout.variantId}:L:${savedLeader.id}`;
          const savedRowBuffs = unitBuffsByRow?.[savedRowId];
          const savedRowMods = mergeUnitBuffsIntoMods(mods, savedRowBuffs);
          const savedRowCtx = mergeUnitBuffsIntoCtx(ctx, savedRowBuffs);
          const savedRowBuffEffects = unitBuffsToAbilityEffects(savedRowBuffs);

          const lData = getLeaderData(savedLeader);
          const leaderUnitEffects = lData.effects.filter((e) => e.scope === 'unit');
          const bgUnitEffects = dsEffects.filter((e) => e.scope === 'unit');
          const bgCombinedEffects = [...dsEffects, ...leaderUnitEffects];
          const lCombinedEffects = [...lData.effects, ...bgUnitEffects];
          const bgModEffects =
            savedRowBuffEffects.length > 0
              ? [...bgCombinedEffects, ...savedRowBuffEffects]
              : bgCombinedEffects;
          const lModEffects =
            savedRowBuffEffects.length > 0
              ? [...lCombinedEffects, ...savedRowBuffEffects]
              : lCombinedEffects;

          let modDamage = 0;
          let modKills = 0;
          let modPtsKilled = 0;
          let baseDamage = 0;
          let baseKills = 0;
          let basePtsKilled = 0;

          if (hasKnownLoadout && weightedTargets.length > 0) {
            for (const wt of weightedTargets) {
              const combMod =
                loadout.weapons.length > 0 || lData.loadout.weapons.length > 0
                  ? crunchAttachedWithAbilityEffects(
                      loadout.weapons,
                      bgModEffects,
                      lData.loadout.weapons,
                      lModEffects,
                      wt.target,
                      savedRowMods,
                      savedRowCtx,
                      rules
                    )
                  : null;
              const combBase =
                loadout.weapons.length > 0 || lData.loadout.weapons.length > 0
                  ? crunchAttachedWithAbilityEffects(
                      loadout.weapons,
                      bgCombinedEffects,
                      lData.loadout.weapons,
                      lCombinedEffects,
                      wt.target,
                      EMPTY_MODS,
                      DEFAULT_CTX,
                      rules
                    )
                  : null;

              modDamage += wt.weight * (combMod?.expectedDamage ?? 0);
              modKills += wt.weight * (combMod?.expectedModelsKilled ?? 0);
              modPtsKilled += wt.weight * (combMod?.expectedPtsKilled ?? 0);
              baseDamage += wt.weight * (combBase?.expectedDamage ?? 0);
              baseKills += wt.weight * (combBase?.expectedModelsKilled ?? 0);
              basePtsKilled += wt.weight * (combBase?.expectedPtsKilled ?? 0);
            }
          }

          const totalPts = savedVariantMeta?.pts_override
            ? loadout.pts
            : loadout.pts + lData.loadout.pts;
          const safePts = Math.max(1, totalPts);
          const durMod = computeAttachedUnitDurability(
            ds,
            savedLeader,
            mods,
            ctx,
            rules,
            refAttackerId,
            loadout.unitSize,
            safePts,
            savedRowBuffEffects.length > 0 ? [...dsEffects, ...savedRowBuffEffects] : dsEffects,
            savedRowBuffEffects.length > 0 ? [...lData.effects, ...savedRowBuffEffects] : lData.effects
          );
          const durBase = computeAttachedUnitDurability(
            ds,
            savedLeader,
            EMPTY_MODS,
            DEFAULT_CTX,
            rules,
            refAttackerId,
            loadout.unitSize,
            safePts,
            dsEffects,
            lData.effects
          );

          const badges = Array.from(
            new Set([...dsEffects, ...leaderUnitEffects].map((e) => e.summary).filter(Boolean))
          );

          rows.push({
            rowId: savedRowId,
            datasheetId: ds.id,
            variantId: loadout.variantId,
            variantLabel: loadout.variantLabel,
            isCustomVariant: true,
            leaderId: savedLeader.id,
            leaderName: savedLeader.name,
            leaderPts: lData.loadout.pts,
            leaderOc: savedLeader.models[0]?.oc ?? 1,
            availableLeaderIds,
            activeAbilityBadges: badges,
            activeUnitBuffChips: getUnitBuffChips(savedRowBuffs),
            name: ds.name,
            factionId: ds.faction_id,
            factionName: ds.faction_name,
            subFaction: getDatasheetSubFaction(ds),
            role: ds.role,
            unitSize: loadout.unitSize,
            availableSizesCount,
            pts: totalPts,
            wargearExtraPts: loadout.wargearExtraPts,
            loadoutSource: loadout.source,
            hasKnownLoadout,
            evaluatedWeapons: [
              ...loadout.weapons.filter((w) => w.count > 0).map((w) => ({ name: w.name, count: w.count, melee: w.melee })),
              ...lData.loadout.weapons.filter((w) => w.count > 0).map((w) => ({ name: `${w.name} (L)`, count: w.count, melee: w.melee })),
            ],
            variantWeapons: loadout.weapons,
            expectedDamage: modDamage,
            expectedModelsKilled: modKills,
            expectedPtsKilled: modPtsKilled,
            efficiency: modPtsKilled / safePts,
            baselineDamage: baseDamage,
            baselineModelsKilled: baseKills,
            baselineExpectedPtsKilled: basePtsKilled,
            baselineEfficiency: basePtsKilled / safePts,
            damageDelta: modDamage - baseDamage,
            efficiencyDelta: modPtsKilled / safePts - basePtsKilled / safePts,
            baselineRank: null,
            modifiedRank: null,
            rankDelta: 0,
            durabilityPtsToKill: durMod.ptsToKill,
            baselineDurabilityPtsToKill: durBase.ptsToKill,
            durabilityPtsDelta: durMod.ptsToKill - durBase.ptsToKill,
            durabilityPerPt: durMod.durabilityPerPt,
            baselineDurabilityPerPt: durBase.durabilityPerPt,
            durabilityDelta: durMod.durabilityPerPt - durBase.durabilityPerPt,
            baselineDefRank: null,
            modifiedDefRank: null,
            defRankDelta: 0,
            m: m.m,
            t: m.t,
            sv: m.sv,
            inv: m.inv,
            invRanged: mInv.invRanged,
            invMelee: mInv.invMelee,
            invConditional: mInv.invConditional,
            w: m.w,
            oc: m.oc,
            fnp: ds.defenseOverride?.fnp ?? (abilityMode !== 'off' ? ds.inferredFnp : null) ?? null,
            damageReduction: ds.defenseOverride?.damage_reduction ?? (abilityMode !== 'off' ? ds.inferredDr : 0) ?? 0,
            keywords: ds.keywords,
          });
          continue;
        }

        // Standard / Auto-variant / Custom-solo row
        const soloRowId = `${ds.id}:${loadout.unitSize}:${loadout.variantId}`;
        const soloRowBuffs = unitBuffsByRow?.[soloRowId];
        const soloHasRowBuff = hasAnyUnitBuff(soloRowBuffs);
        const soloRowMods = mergeUnitBuffsIntoMods(mods, soloRowBuffs);
        const soloRowCtx = mergeUnitBuffsIntoCtx(ctx, soloRowBuffs);
        const soloRowBuffEffects = unitBuffsToAbilityEffects(soloRowBuffs);
        const soloRowModEffects =
          soloRowBuffEffects.length > 0 ? [...dsEffects, ...soloRowBuffEffects] : dsEffects;

        let modDamage = 0;
        let modKills = 0;
        let modPtsKilled = 0;
        let baseDamage = 0;
        let baseKills = 0;
        let basePtsKilled = 0;

        const soloModResults: Array<CrunchResult | null> = [];
        const soloBaseResults: Array<CrunchResult | null> = [];

        if (hasKnownLoadout && loadout.weapons.length > 0 && weightedTargets.length > 0) {
          for (const wt of weightedTargets) {
            const resMod = crunchWithAbilityEffects(
              loadout.weapons,
              wt.target,
              soloRowMods,
              soloRowCtx,
              rules,
              soloRowModEffects
            );
            const resBase = crunchWithAbilityEffects(
              loadout.weapons,
              wt.target,
              EMPTY_MODS,
              DEFAULT_CTX,
              rules,
              dsEffects
            );
            soloModResults.push(soloHasRowBuff ? null : resMod);
            soloBaseResults.push(resBase);

            modDamage += wt.weight * resMod.expectedDamage;
            modKills += wt.weight * resMod.expectedModelsKilled;
            modPtsKilled += wt.weight * resMod.expectedPtsKilled;

            baseDamage += wt.weight * resBase.expectedDamage;
            baseKills += wt.weight * resBase.expectedModelsKilled;
            basePtsKilled += wt.weight * resBase.expectedPtsKilled;
          }
        }

        const safePts = Math.max(1, loadout.pts);
        const effMod = modPtsKilled / safePts;
        const effBase = basePtsKilled / safePts;

        const soloDurMod = hasDefensiveUnitBuff(soloRowBuffs)
          ? computeUnitDurability(
              ds,
              mods,
              ctx,
              rules,
              refAttackerId,
              loadout.unitSize,
              undefined,
              soloRowModEffects
            )
          : baseDurMod;

        const durPtsMod = soloDurMod.ptsToKill;
        const durPtsBase = baseDurBase.ptsToKill;
        const durPerPtMod = durPtsMod / safePts;
        const durPerPtBase = durPtsBase / safePts;

        const badges = Array.from(new Set(dsEffects.map((e) => e.summary).filter(Boolean)));

        rows.push({
          rowId: soloRowId,
          datasheetId: ds.id,
          variantId: loadout.variantId,
          variantLabel: loadout.variantLabel,
          isCustomVariant: loadout.isCustomVariant,
          leaderId: null,
          leaderName: null,
          leaderPts: 0,
          leaderOc: 0,
          availableLeaderIds,
          activeAbilityBadges: badges,
          activeUnitBuffChips: getUnitBuffChips(soloRowBuffs),
          name: ds.name,
          factionId: ds.faction_id,
          factionName: ds.faction_name,
          subFaction: getDatasheetSubFaction(ds),
          role: ds.role,
          unitSize: loadout.unitSize,
          availableSizesCount,
          pts: loadout.pts,
          wargearExtraPts: loadout.wargearExtraPts,
          loadoutSource: loadout.source,
          hasKnownLoadout,
          evaluatedWeapons: loadout.weapons
            .filter((w) => w.count > 0)
            .map((w) => ({ name: w.name, count: w.count, melee: w.melee })),
          variantWeapons: loadout.weapons,
          expectedDamage: modDamage,
          expectedModelsKilled: modKills,
          expectedPtsKilled: modPtsKilled,
          efficiency: effMod,
          baselineDamage: baseDamage,
          baselineModelsKilled: baseKills,
          baselineExpectedPtsKilled: basePtsKilled,
          baselineEfficiency: effBase,
          damageDelta: modDamage - baseDamage,
          efficiencyDelta: effMod - effBase,
          baselineRank: null,
          modifiedRank: null,
          rankDelta: 0,
          durabilityPtsToKill: durPtsMod,
          baselineDurabilityPtsToKill: durPtsBase,
          durabilityPtsDelta: durPtsMod - durPtsBase,
          durabilityPerPt: durPerPtMod,
          baselineDurabilityPerPt: durPerPtBase,
          durabilityDelta: durPerPtMod - durPerPtBase,
          baselineDefRank: null,
          modifiedDefRank: null,
          defRankDelta: 0,
          m: m.m,
          t: m.t,
          sv: m.sv,
          inv: m.inv,
          invRanged: mInv.invRanged,
          invMelee: mInv.invMelee,
          invConditional: mInv.invConditional,
          w: m.w,
          oc: m.oc,
          fnp: ds.defenseOverride?.fnp ?? (abilityMode !== 'off' ? ds.inferredFnp : null) ?? null,
          damageReduction: ds.defenseOverride?.damage_reduction ?? (abilityMode !== 'off' ? ds.inferredDr : 0) ?? 0,
          keywords: ds.keywords,
        });

        // Expand Attached Leader rows on the base loadout (so each selected leader creates a dedicated row!)
        if (loadout.variantId === 'base' && leadersToExpandIds.size > 0) {
          const bgUnitEffects = dsEffects.filter((e) => e.scope === 'unit');
          for (const lid of leadersToExpandIds) {
            const leader = dsById.get(lid);
            if (!leader) continue;
            const leaderRowId = `${ds.id}:${loadout.unitSize}:base:L:${leader.id}`;
            const lRowBuffs = unitBuffsByRow?.[leaderRowId];
            const lRowHasBuff = hasAnyUnitBuff(lRowBuffs);
            const lRowMods = mergeUnitBuffsIntoMods(mods, lRowBuffs);
            const lRowCtx = mergeUnitBuffsIntoCtx(ctx, lRowBuffs);
            const lRowBuffEffects = unitBuffsToAbilityEffects(lRowBuffs);

            const lData = getLeaderData(leader);
            const leaderUnitEffects = lData.effects.filter((e) => e.scope === 'unit');
            const bgCombinedEffects = [...dsEffects, ...leaderUnitEffects];
            const lCombinedEffects = [...lData.effects, ...bgUnitEffects];
            const bgModCombined =
              lRowBuffEffects.length > 0
                ? [...bgCombinedEffects, ...lRowBuffEffects]
                : bgCombinedEffects;
            const lModCombined =
              lRowBuffEffects.length > 0
                ? [...lCombinedEffects, ...lRowBuffEffects]
                : lCombinedEffects;

            let lModDamage = 0;
            let lModKills = 0;
            let lModPtsKilled = 0;
            let lBaseDamage = 0;
            let lBaseKills = 0;
            let lBasePtsKilled = 0;

            if (hasKnownLoadout && weightedTargets.length > 0) {
              // Fast path: if leader has NO unit-scoped offensive buffs and neither row has custom unit buffs, reuse base bodyguard offense!
              const leaderHasUnitOffBuff = leaderUnitEffects.some(
                (e) =>
                  e.hitMod ||
                  e.woundMod ||
                  e.bsMod ||
                  e.apMod ||
                  e.dmgMod ||
                  e.extraAttacks ||
                  e.extraStrength ||
                  e.rerollHits ||
                  e.rerollWounds ||
                  e.addLethal ||
                  e.addSustained ||
                  e.addDev ||
                  e.addTwinLinked ||
                  e.ignoresCover ||
                  e.addLance
              );

              for (let wtIdx = 0; wtIdx < weightedTargets.length; wtIdx++) {
                const wt = weightedTargets[wtIdx];
                let combMod: CrunchResult | null = null;
                let combBase: CrunchResult | null = null;

                if (leaderHasUnitOffBuff || lRowHasBuff || soloHasRowBuff) {
                  if (loadout.weapons.length > 0 || lData.loadout.weapons.length > 0) {
                    combMod = crunchAttachedWithAbilityEffects(
                      loadout.weapons,
                      bgModCombined,
                      lData.loadout.weapons,
                      lModCombined,
                      wt.target,
                      lRowMods,
                      lRowCtx,
                      rules
                    );
                    combBase = crunchAttachedWithAbilityEffects(
                      loadout.weapons,
                      bgCombinedEffects,
                      lData.loadout.weapons,
                      lCombinedEffects,
                      wt.target,
                      EMPTY_MODS,
                      DEFAULT_CTX,
                      rules
                    );
                  }
                } else {
                  const soloM = soloModResults[wtIdx] ?? null;
                  const soloB = soloBaseResults[wtIdx] ?? null;
                  if (lData.loadout.weapons.length > 0) {
                    const lBatchesMod = buildAbilityBatches(
                      lData.loadout.weapons,
                      wt.target,
                      mods,
                      ctx,
                      lCombinedEffects,
                      false
                    );
                    const lBatchesBase = buildAbilityBatches(
                      lData.loadout.weapons,
                      wt.target,
                      EMPTY_MODS,
                      DEFAULT_CTX,
                      lCombinedEffects,
                      false
                    );
                    combMod = crunchBatches(
                      lBatchesMod,
                      wt.target,
                      rules,
                      false,
                      soloM?.finalState
                    );
                    combBase = crunchBatches(
                      lBatchesBase,
                      wt.target,
                      rules,
                      false,
                      soloB?.finalState
                    );
                  } else {
                    combMod = soloM;
                    combBase = soloB;
                  }
                }

                lModDamage += wt.weight * (combMod?.expectedDamage ?? 0);
                lModKills += wt.weight * (combMod?.expectedModelsKilled ?? 0);
                lModPtsKilled += wt.weight * (combMod?.expectedPtsKilled ?? 0);
                lBaseDamage += wt.weight * (combBase?.expectedDamage ?? 0);
                lBaseKills += wt.weight * (combBase?.expectedModelsKilled ?? 0);
                lBasePtsKilled += wt.weight * (combBase?.expectedPtsKilled ?? 0);
              }
            }

            const totalPts = loadout.pts + lData.loadout.pts;
            const safeComboPts = Math.max(1, totalPts);

            // Fast path for durability: if leader has no unit-scoped defensive buffs and row has no defensive unit buffs, sum cached bodyguard + leader durability!
            const leaderHasUnitDefBuff = leaderUnitEffects.some(
              (e) =>
                e.defBsMod ||
                e.defHitMod ||
                e.defWoundMod ||
                e.defApMod ||
                e.defSaveMod ||
                e.defDamageReduction ||
                e.defHalveDamage ||
                e.defInvOverride ||
                e.defFnpOverride
            );

            let comboDurPtsMod: number;
            let comboDurPtsBase: number;
            if (hasDefensiveUnitBuff(lRowBuffs)) {
              const attachedMod = computeAttachedUnitDurability(
                ds,
                leader,
                mods,
                ctx,
                rules,
                refAttackerId,
                loadout.unitSize,
                safeComboPts,
                lRowBuffEffects.length > 0 ? [...dsEffects, ...lRowBuffEffects] : dsEffects,
                lRowBuffEffects.length > 0 ? [...lData.effects, ...lRowBuffEffects] : lData.effects
              );
              const attachedBase = computeAttachedUnitDurability(
                ds,
                leader,
                EMPTY_MODS,
                DEFAULT_CTX,
                rules,
                refAttackerId,
                loadout.unitSize,
                safeComboPts,
                dsEffects,
                lData.effects
              );
              comboDurPtsMod = attachedMod.ptsToKill;
              comboDurPtsBase = attachedBase.ptsToKill;
            } else if (leaderHasUnitDefBuff) {
              const bgBoostedMod = computeUnitDurability(
                ds,
                mods,
                ctx,
                rules,
                refAttackerId,
                loadout.unitSize,
                undefined,
                bgCombinedEffects
              );
              const bgBoostedBase = computeUnitDurability(
                ds,
                EMPTY_MODS,
                DEFAULT_CTX,
                rules,
                refAttackerId,
                loadout.unitSize,
                undefined,
                bgCombinedEffects
              );
              comboDurPtsMod = bgBoostedMod.ptsToKill + lData.dur.mod.ptsToKill;
              comboDurPtsBase = bgBoostedBase.ptsToKill + lData.dur.base.ptsToKill;
            } else {
              comboDurPtsMod = baseDurMod.ptsToKill + lData.dur.mod.ptsToKill;
              comboDurPtsBase = baseDurBase.ptsToKill + lData.dur.base.ptsToKill;
            }

            const comboDurPerPtMod = comboDurPtsMod / safeComboPts;
            const comboDurPerPtBase = comboDurPtsBase / safeComboPts;
            const comboEffMod = lModPtsKilled / safeComboPts;
            const comboEffBase = lBasePtsKilled / safeComboPts;

            const comboBadges = Array.from(
              new Set([...dsEffects, ...leaderUnitEffects].map((e) => e.summary).filter(Boolean))
            );

            rows.push({
              rowId: leaderRowId,
              datasheetId: ds.id,
              variantId: `leader_${leader.id}`,
              variantLabel: `+ ${leader.name}`,
              isCustomVariant: false,
              leaderId: leader.id,
              leaderName: leader.name,
              leaderPts: lData.loadout.pts,
              leaderOc: leader.models[0]?.oc ?? 1,
              availableLeaderIds,
              activeAbilityBadges: comboBadges,
              activeUnitBuffChips: getUnitBuffChips(lRowBuffs),
              name: ds.name,
              factionId: ds.faction_id,
              factionName: ds.faction_name,
              subFaction: getDatasheetSubFaction(ds),
              role: ds.role,
              unitSize: loadout.unitSize,
              availableSizesCount,
              pts: totalPts,
              wargearExtraPts: loadout.wargearExtraPts,
              loadoutSource: loadout.source,
              hasKnownLoadout,
              evaluatedWeapons: [
                ...loadout.weapons
                  .filter((w) => w.count > 0)
                  .map((w) => ({ name: w.name, count: w.count, melee: w.melee })),
                ...lData.loadout.weapons
                  .filter((w) => w.count > 0)
                  .map((w) => ({ name: `${w.name} (L)`, count: w.count, melee: w.melee })),
              ],
              variantWeapons: loadout.weapons,
              expectedDamage: lModDamage,
              expectedModelsKilled: lModKills,
              expectedPtsKilled: lModPtsKilled,
              efficiency: comboEffMod,
              baselineDamage: lBaseDamage,
              baselineModelsKilled: lBaseKills,
              baselineExpectedPtsKilled: lBasePtsKilled,
              baselineEfficiency: comboEffBase,
              damageDelta: lModDamage - lBaseDamage,
              efficiencyDelta: comboEffMod - comboEffBase,
              baselineRank: null,
              modifiedRank: null,
              rankDelta: 0,
              durabilityPtsToKill: comboDurPtsMod,
              baselineDurabilityPtsToKill: comboDurPtsBase,
              durabilityPtsDelta: comboDurPtsMod - comboDurPtsBase,
              durabilityPerPt: comboDurPerPtMod,
              baselineDurabilityPerPt: comboDurPerPtBase,
              durabilityDelta: comboDurPerPtMod - comboDurPerPtBase,
              baselineDefRank: null,
              modifiedDefRank: null,
              defRankDelta: 0,
              m: m.m,
              t: m.t,
              sv: m.sv,
              inv: m.inv,
              invRanged: mInv.invRanged,
              invMelee: mInv.invMelee,
              invConditional: mInv.invConditional,
              w: m.w,
              oc: m.oc,
              fnp: ds.defenseOverride?.fnp ?? (abilityMode !== 'off' ? ds.inferredFnp : null) ?? null,
              damageReduction:
                ds.defenseOverride?.damage_reduction ?? (abilityMode !== 'off' ? ds.inferredDr : 0) ?? 0,
              keywords: ds.keywords,
            });
          }
        }
      }
    }
  }

  // Assign offensive ranks (only for units with known loadouts & weapons)
  const rankableOff = rows.filter((r) => r.hasKnownLoadout);
  const byBaseOff = [...rankableOff].sort((a, b) => b.baselineEfficiency - a.baselineEfficiency);
  const byModOff = [...rankableOff].sort((a, b) => b.efficiency - a.efficiency);

  byBaseOff.forEach((r, idx) => {
    r.baselineRank = idx + 1;
  });
  byModOff.forEach((r, idx) => {
    r.modifiedRank = idx + 1;
    r.rankDelta = (r.baselineRank ?? idx + 1) - (idx + 1);
  });

  // Assign defensive ranks
  const byBaseDef = [...rows].sort((a, b) => b.baselineDurabilityPerPt - a.baselineDurabilityPerPt);
  const byModDef = [...rows].sort((a, b) => b.durabilityPerPt - a.durabilityPerPt);

  byBaseDef.forEach((r, idx) => {
    r.baselineDefRank = idx + 1;
  });
  byModDef.forEach((r, idx) => {
    r.modifiedDefRank = idx + 1;
    r.defRankDelta = (r.baselineDefRank ?? idx + 1) - (idx + 1);
  });

  return rows;
}

/**
 * Evaluates a single unit (optionally with an attached leader & custom active ability effects) across all archetypes.
 */
export function evaluateUnitAcrossArchetypes(
  ds: DatasheetFull,
  archetypes: TargetArchetype[],
  weaponMode: WeaponModeFilter,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig,
  customWeapons?: WeaponProfile[],
  preserveOrder = false,
  selectedUnitSize?: number,
  overridePts?: number,
  activeUnitEffects: AbilityEffect[] = [],
  attachedLeader?: {
    ds: DatasheetFull;
    weapons: WeaponProfile[];
    pts: number;
    effects: AbilityEffect[];
  } | null
): Array<{
  archetype: TargetArchetype;
  result: CrunchResult;
  efficiency: number;
}> {
  const loadout = resolveUnitLoadout(ds, weaponMode, selectedUnitSize);
  const weapons = customWeapons ?? loadout.weapons;
  const baseUnitPts =
    overridePts && overridePts > 0
      ? overridePts
      : customWeapons
      ? loadout.basePts + computeWargearExtraPts(ds, customWeapons)
      : loadout.pts;
  const effectivePts = baseUnitPts + (attachedLeader ? attachedLeader.pts : 0);

  const leaderUnitEffects = attachedLeader
    ? attachedLeader.effects.filter((e) => e.scope === 'unit')
    : [];
  const bgUnitEffects = activeUnitEffects.filter((e) => e.scope === 'unit');
  const bgAllEffects = [...activeUnitEffects, ...leaderUnitEffects];
  const leaderAllEffects = attachedLeader ? [...attachedLeader.effects, ...bgUnitEffects] : [];

  return archetypes.map((arch) => {
    const target: TargetProfile = {
      id: arch.id,
      label: arch.label,
      t: arch.t,
      sv: arch.sv,
      inv: arch.inv,
      w: arch.w,
      fnp: arch.fnp,
      damage_reduction: arch.damage_reduction,
      models: arch.models,
      keywords: arch.keywords,
      pts_per_model: arch.pts_per_model,
    };
    const finalRes =
      attachedLeader && attachedLeader.weapons.length > 0
        ? crunchAttachedWithAbilityEffects(
            weapons,
            bgAllEffects,
            attachedLeader.weapons,
            leaderAllEffects,
            target,
            mods,
            ctx,
            rules,
            preserveOrder
          )
        : crunchWithAbilityEffects(
            weapons,
            target,
            mods,
            ctx,
            rules,
            bgAllEffects,
            preserveOrder
          );
    return {
      archetype: arch,
      result: finalRes,
      efficiency: effectivePts > 0 ? finalRes.expectedPtsKilled / effectivePts : 0,
    };
  });
}
