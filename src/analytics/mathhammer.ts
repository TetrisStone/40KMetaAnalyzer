import {
  CombatContext,
  crunch,
  CrunchResult,
  DEFAULT_CTX,
  EMPTY_MODS,
  Modifiers,
  TargetProfile,
  WeaponProfile,
} from '../engine/crunch';
import { constDist, parseDiceExpr } from '../engine/dice';
import { DEFAULT_11TH_RULES, RulesConfig } from '../engine/rules';
import {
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
  rowId: string; // `${datasheetId}:${unitSize}:${variantId}`
  datasheetId: string;
  variantId: string;
  variantLabel: string;
  isCustomVariant: boolean;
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
export function computeWargearExtraPts(
  ds: DatasheetFull,
  weapons: WeaponProfile[]
): number {
  const wgCosts = ds.wargearCosts ?? [];
  if (wgCosts.length === 0 || weapons.length === 0) return 0;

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
    for (const cnt of maxCountByBase.values()) {
      extra += cnt * wc.pts;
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
    if (scaleFromSize && scaleFromSize > 0 && entry.count >= scaleFromSize) {
      count = Math.max(1, Math.round((entry.count * unitSize) / scaleFromSize));
    }

    const prof = datasheetWeaponToProfile(w, count);
    allActiveWeapons.push(prof);
    if (weaponMode === 'ranged' && w.melee) continue;
    if (weaponMode === 'melee' && !w.melee) continue;
    filteredWeapons.push(prof);
  }

  const wargearExtraPts = computeWargearExtraPts(ds, allActiveWeapons);
  return {
    unitSize,
    basePts,
    wargearExtraPts,
    pts: basePts + wargearExtraPts,
    source: chosenSource,
    weapons: filteredWeapons,
  };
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
    const sig = weaponListSignature(allVarWeapons);
    if (seenFullSigs.has(sig)) return;
    seenFullSigs.add(sig);
    const wgExtra = computeWargearExtraPts(ds, allVarWeapons);
    results.push({
      unitSize: baseFull.unitSize,
      basePts: baseFull.basePts,
      wargearExtraPts: wgExtra,
      pts: baseFull.basePts + wgExtra,
      source: baseFull.source,
      weapons: filterWeaponsByMode(allVarWeapons, weaponMode),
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

/**
 * Converts a Datasheet into a TargetProfile for single-datasheet targeting or durability evaluation.
 */
export function datasheetToTarget(ds: DatasheetFull, selectedSize?: number): TargetProfile {
  const m = ds.models[0] ?? {
    t: 4,
    sv: 3,
    inv: null,
    inv_conditional: false,
    w: 2,
    m: 6,
    oc: 1,
    ld: 6,
  };
  const validCosts = [...ds.costs].filter((c) => c.pts > 0).sort((a, b) => a.models - b.models);
  const cost =
    (selectedSize ? validCosts.find((c) => c.models === selectedSize) : undefined) ??
    validCosts[0] ??
    ds.costs[0];
  const models = cost?.models ?? 1;
  const pts = cost?.pts && cost.pts > 0 ? cost.pts : 100;
  const fnp = ds.defenseOverride?.fnp ?? ds.inferredFnp ?? null;
  const dr = ds.defenseOverride?.damage_reduction ?? ds.inferredDr ?? 0;

  return {
    id: ds.id,
    label: ds.name,
    t: m.t,
    sv: m.sv,
    inv: m.inv,
    inv_conditional: m.inv_conditional,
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
 */
export function computeUnitDurability(
  ds: DatasheetFull,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig,
  refAttackerId?: string,
  selectedUnitSize?: number,
  overrideUnitPts?: number
): { ptsToKill: number; durabilityPerPt: number } {
  const target = datasheetToTarget(ds, selectedUnitSize);
  const unitPts = Math.max(
    1,
    overrideUnitPts && overrideUnitPts > 0 ? overrideUnitPts : target.models * (target.pts_per_model ?? 1)
  );

  // Incorporate datasheet defense overrides (e.g. built-in -1 to hit or -1 to wound)
  const effectiveMods: Modifiers = {
    ...mods,
    hit_mods: [
      ...mods.hit_mods,
      ...(ds.defenseOverride?.hit_mod ? [ds.defenseOverride.hit_mod] : []),
    ],
    wound_mods: [
      ...mods.wound_mods,
      ...(ds.defenseOverride?.wound_mod ? [ds.defenseOverride.wound_mod] : []),
    ],
  };

  const attackers =
    refAttackerId && refAttackerId !== 'all'
      ? REFERENCE_ATTACKERS.filter((a) => a.id === refAttackerId)
      : REFERENCE_ATTACKERS;
  const totalWeight = attackers.reduce((s, a) => s + a.weight, 0) || 1;

  let weightedPtsToKill = 0;
  for (const attacker of attackers) {
    const res = crunch(attacker.weapons, target, effectiveMods, ctx, rules);
    const totalUnitWounds = target.models * target.w;
    // Fraction of unit destroyed per 100 pts of attacker (blend killed models & wound attrition for high-W single models)
    const fracDestroyed =
      target.models === 1
        ? res.expectedDamage / Math.max(1, totalUnitWounds)
        : Math.max(
            res.expectedModelsKilled / target.models,
            (res.expectedDamage / Math.max(1, totalUnitWounds)) * 0.85
          );
    const ptsNeeded =
      fracDestroyed > 1e-4 ? attacker.pts / fracDestroyed : attacker.pts * 50;
    weightedPtsToKill += (attacker.weight / totalWeight) * Math.min(ptsNeeded, unitPts * 25);
  }

  return {
    ptsToKill: weightedPtsToKill,
    durabilityPerPt: weightedPtsToKill / unitPts,
  };
}

/**
 * Computes full Faction Rankings (Offense, Durability & Combined Allrounder) with Baseline vs. Modified Rank Deltas.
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
  includeAutoVariants = true
): UnitRankingRow[] {
  const rows: UnitRankingRow[] = [];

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
      w: 2,
      oc: 1,
    };

    for (const chosenSize of sizesToEval) {
      const variants = generateLoadoutVariants(ds, weaponMode, chosenSize, includeAutoVariants);

      // Compute durability once per datasheet+size (same defensive profile, scaled by each variant's exact pts!)
      const baseDurMod = computeUnitDurability(ds, mods, ctx, rules, refAttackerId, variants[0]?.unitSize);
      const baseDurBase = computeUnitDurability(
        ds,
        EMPTY_MODS,
        DEFAULT_CTX,
        rules,
        refAttackerId,
        variants[0]?.unitSize
      );

      for (const loadout of variants) {
        const hasKnownLoadout = loadout.source !== 'unknown';
        let modDamage = 0;
        let modKills = 0;
        let modPtsKilled = 0;
        let baseDamage = 0;
        let baseKills = 0;
        let basePtsKilled = 0;

        if (hasKnownLoadout && loadout.weapons.length > 0 && weightedTargets.length > 0) {
          for (const wt of weightedTargets) {
            const resMod = crunch(loadout.weapons, wt.target, mods, ctx, rules);
            const resBase = crunch(loadout.weapons, wt.target, EMPTY_MODS, DEFAULT_CTX, rules);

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

        const durPtsMod = baseDurMod.ptsToKill;
        const durPtsBase = baseDurBase.ptsToKill;
        const durPerPtMod = durPtsMod / safePts;
        const durPerPtBase = durPtsBase / safePts;

        rows.push({
          rowId: `${ds.id}:${loadout.unitSize}:${loadout.variantId}`,
          datasheetId: ds.id,
          variantId: loadout.variantId,
          variantLabel: loadout.variantLabel,
          isCustomVariant: loadout.isCustomVariant,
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
          w: m.w,
          oc: m.oc,
          fnp: ds.defenseOverride?.fnp ?? ds.inferredFnp ?? null,
          damageReduction: ds.defenseOverride?.damage_reduction ?? ds.inferredDr ?? 0,
          keywords: ds.keywords,
        });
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
 * Evaluates a single unit across all archetypes for the Unit Detail view.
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
  overridePts?: number
): Array<{
  archetype: TargetArchetype;
  result: CrunchResult;
  efficiency: number;
}> {
  const loadout = resolveUnitLoadout(ds, weaponMode, selectedUnitSize);
  const weapons = customWeapons ?? loadout.weapons;
  const effectivePts =
    overridePts && overridePts > 0
      ? overridePts
      : customWeapons
      ? loadout.basePts + computeWargearExtraPts(ds, customWeapons)
      : loadout.pts;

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
    const result = crunch(weapons, target, mods, ctx, rules, preserveOrder);
    return {
      archetype: arch,
      result,
      efficiency: effectivePts > 0 ? result.expectedPtsKilled / effectivePts : 0,
    };
  });
}
