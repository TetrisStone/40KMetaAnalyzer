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
  ListUnit,
  LoadoutSource,
  TargetArchetype,
} from '../types/domain';

export type WeaponModeFilter = 'both' | 'ranged' | 'melee';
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
  pts: number;
  source: LoadoutSource;
  weapons: WeaponProfile[];
}

export interface UnitRankingRow {
  datasheetId: string;
  name: string;
  factionId: string;
  factionName: string;
  role: string;
  unitSize: number;
  pts: number;
  loadoutSource: LoadoutSource;
  hasKnownLoadout: boolean;
  // Offense (modified)
  expectedDamage: number;
  expectedModelsKilled: number;
  expectedPtsKilled: number;
  efficiency: number; // E[pts_killed] / unitPts
  // Offense baseline & deltas
  baselineDamage: number;
  baselineModelsKilled: number;
  baselineEfficiency: number;
  damageDelta: number;
  efficiencyDelta: number;
  baselineRank: number | null;
  modifiedRank: number | null;
  rankDelta: number; // positive = moved UP in rank (e.g. from #5 to #2 = +3)
  // Defense (Gegenrichtung: Durability)
  durabilityPtsToKill: number; // expected pts of reference attacker needed to wipe unit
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

/**
 * Resolves unit loadout following the user-confirmed priority (O6):
 * 1. list-derived (most common tournament loadout)
 * 2. 40kdc (standard loadout)
 * 3. manual (user override)
 * Returns 'unknown' if no loadout exists (grayed out in UI, never guessed).
 */
export function resolveUnitLoadout(
  ds: DatasheetFull,
  weaponMode: WeaponModeFilter,
  selectedUnitSize?: number
): ResolvedLoadout {
  const validCosts = ds.costs.filter((c) => c.pts > 0);
  const defaultCost =
    (selectedUnitSize
      ? validCosts.find((c) => c.models === selectedUnitSize)
      : undefined) ?? validCosts[0] ?? ds.costs[0];
  const unitSize = defaultCost?.models ?? 1;
  const pts = defaultCost?.pts && defaultCost.pts > 0 ? defaultCost.pts : 100;

  const priorityOrder: Array<Exclude<LoadoutSource, 'unknown'>> = [
    'list-derived',
    '40kdc',
    'manual',
  ];

  let chosenSource: LoadoutSource = 'unknown';
  let entries = ds.loadouts.filter((l) => l.unit_size === unitSize);
  if (entries.length === 0) {
    entries = ds.loadouts;
  }

  let matchedEntries: typeof entries = [];
  for (const src of priorityOrder) {
    const bySrc = entries.filter((l) => l.source === src);
    if (bySrc.length > 0) {
      chosenSource = src;
      matchedEntries = bySrc;
      break;
    }
  }

  if (chosenSource === 'unknown' || matchedEntries.length === 0) {
    return { unitSize, pts, source: 'unknown', weapons: [] };
  }

  const weapons: WeaponProfile[] = [];
  for (const entry of matchedEntries) {
    const w = ds.weapons.find(
      (item) =>
        item.line === entry.weapon_line &&
        item.line_in_wargear === entry.weapon_line_in_wargear
    );
    if (!w) continue;
    if (weaponMode === 'ranged' && w.melee) continue;
    if (weaponMode === 'melee' && !w.melee) continue;

    weapons.push({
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
      count: entry.count,
    });
  }

  return { unitSize, pts, source: chosenSource, weapons };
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
  const cost =
    (selectedSize ? ds.costs.find((c) => c.models === selectedSize) : undefined) ??
    ds.costs[0];
  const models = cost?.models ?? 1;
  const pts = cost?.pts ?? 100;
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
  refAttackerId?: string
): { ptsToKill: number; durabilityPerPt: number } {
  const target = datasheetToTarget(ds);
  const unitPts = Math.max(1, target.models * (target.pts_per_model ?? 1));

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
 * Computes full Faction Rankings (both Offense & Durability) with Baseline vs. Modified Rank Deltas.
 */
export function computeFactionRankings(
  datasheets: DatasheetFull[],
  weightedTargets: WeightedTarget[],
  weaponMode: WeaponModeFilter,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig = DEFAULT_11TH_RULES,
  refAttackerId = 'all'
): UnitRankingRow[] {
  const rows: UnitRankingRow[] = [];

  for (const ds of datasheets) {
    const loadout = resolveUnitLoadout(ds, weaponMode);
    const m = ds.models[0] ?? {
      m: 6,
      t: 4,
      sv: 3,
      inv: null,
      w: 2,
      oc: 1,
    };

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

    const effMod = loadout.pts > 0 ? modPtsKilled / loadout.pts : 0;
    const effBase = loadout.pts > 0 ? basePtsKilled / loadout.pts : 0;

    const durMod = computeUnitDurability(ds, mods, ctx, rules, refAttackerId);
    const durBase = computeUnitDurability(ds, EMPTY_MODS, DEFAULT_CTX, rules, refAttackerId);

    rows.push({
      datasheetId: ds.id,
      name: ds.name,
      factionId: ds.faction_id,
      factionName: ds.faction_name,
      role: ds.role,
      unitSize: loadout.unitSize,
      pts: loadout.pts,
      loadoutSource: loadout.source,
      hasKnownLoadout,
      expectedDamage: modDamage,
      expectedModelsKilled: modKills,
      expectedPtsKilled: modPtsKilled,
      efficiency: effMod,
      baselineDamage: baseDamage,
      baselineModelsKilled: baseKills,
      baselineEfficiency: effBase,
      damageDelta: modDamage - baseDamage,
      efficiencyDelta: effMod - effBase,
      baselineRank: null,
      modifiedRank: null,
      rankDelta: 0,
      durabilityPtsToKill: durMod.ptsToKill,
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
      w: m.w,
      oc: m.oc,
      fnp: ds.defenseOverride?.fnp ?? ds.inferredFnp ?? null,
      damageReduction: ds.defenseOverride?.damage_reduction ?? ds.inferredDr ?? 0,
      keywords: ds.keywords,
    });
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
  preserveOrder = false
): Array<{
  archetype: TargetArchetype;
  result: CrunchResult;
  efficiency: number;
}> {
  const loadout = resolveUnitLoadout(ds, weaponMode);
  const weapons = customWeapons ?? loadout.weapons;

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
      efficiency: loadout.pts > 0 ? result.expectedPtsKilled / loadout.pts : 0,
    };
  });
}
