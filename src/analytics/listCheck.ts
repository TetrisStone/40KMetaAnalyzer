import { CombatContext, Modifiers, WeaponProfile } from '../engine/crunch';
import { RulesConfig } from '../engine/rules';
import {
  getUnitBuffChips,
  mergeUnitBuffsIntoCtx,
  mergeUnitBuffsIntoMods,
  UnitBuffs,
  unitBuffsToAbilityEffects,
} from '../engine/unitBuffs';
import {
  ArmyList,
  DatasheetFull,
  ListAttachment,
  ListUnit,
  TargetArchetype,
  TournamentEvent,
  TournamentGame,
} from '../types/domain';
import {
  AbilityMode,
  computeAttachedUnitDurability,
  computeMetaArchetypeWeights,
  computeUnitDurability,
  evaluateUnitAcrossArchetypes,
  generateLoadoutVariants,
  getActiveAbilityEffects,
  getDatasheetBasePts,
  getDatasheetSubFaction,
  matchDatasheetToArchetypeId,
  resolveUnitLoadout,
} from './mathhammer';

export type ListCheckPhaseMode = 'both' | 'ranged' | 'melee';

export interface DraftListEntry {
  uid: string;
  datasheetId: string;
  unitSize: number;
  quantity: number;
  variantLabel?: string;
  leaderId?: string | null;
  buffs?: UnitBuffs;
}

export interface KillPackageItem {
  uid: string;
  name: string;
  count: number; // how many squads of this entry are committed
  committedPts: number;
  damageWounds: number;
  modelsKilled: number;
}

export interface ListArchetypeOutputRow {
  archetype: TargetArchetype;
  metaWeight: number;
  targetTotalPts: number; // arch.pts_per_model * arch.models
  targetTotalWounds: number; // arch.w * arch.models
  // Optimal 1-Turn Kill-Package (how much of YOUR list must commit to kill 1 target unit cleanly)
  killableInOneTurn: boolean;
  killPackagePts: number; // YOUR points committed to kill 1 target unit
  killPackageSquads: number; // number of your squads needed
  killTradeRatio: number; // killPackagePts / targetTotalPts (lower is better; <= 1.6x = strong)
  killPackageWounds: number;
  killPackageModels: number;
  killPackageItems: KillPackageItem[];
  // Total army theoretical capacity across ALL squads (clearly separated from Kill-Package)
  rangedPtsKilled: number;
  meleePtsKilled: number;
  totalPtsKilled: number;
  expectedModelsKilled: number;
  expectedUnitsWiped: number; // totalPtsKilled / targetTotalPts
  coverageStatus: 'strong' | 'solid' | 'gap';
  coverageLabel: string;
}

export interface ListDefenseBucketRow {
  archetype: TargetArchetype;
  ownPts: number;
  ownShare: number;
  unitCount: number;
  units: string[];
  metaOffensiveThreatNote: string;
}

export interface ListPillarCheck {
  id: 'scoring' | 'anti_horde' | 'anti_teq' | 'anti_t12' | 'primary';
  title: string;
  status: 'covered' | 'tight' | 'missing';
  statusLabel: string;
  metricValue: string;
  detail: string;
}

export interface EvaluatedListUnitRow {
  uid: string;
  datasheetId: string;
  name: string;
  subFaction: string;
  unitSize: number;
  quantity: number;
  variantLabel: string;
  leaderId: string | null;
  leaderName: string | null;
  unitPts: number; // single entry pts (incl. leader & wargear)
  totalPts: number; // unitPts * quantity
  modelsTotal: number;
  totalWounds: number;
  totalOC: number;
  moveIn: number;
  metaRangedPts: number; // total across quantity
  metaMeleePts: number;
  metaTotalPts: number;
  metaEfficiency: number; // metaTotalPts / totalPts
  vsTeqModels: number; // models killed vs T6/W3/2+ 4++ (across quantity)
  vsT12Wounds: number; // wounds dealt vs T12/W16/2+ Land Raider (across quantity)
  durabilityPtsToKill: number; // total across quantity
  durabilityPerPt: number;
  defArchetypeId: string;
  primaryRole: string;
  hasUtilityKeyword: boolean;
  activeBuffChips: string[];
}

export interface ListCheckEvaluation {
  totalPts: number;
  ptsLimit: number;
  overLimitPts: number;
  activations: number; // total squads/units on board (leader+bodyguard = 1 activation)
  totalModels: number;
  totalWounds: number;
  totalOC: number;
  avgMoveIn: number;
  utilityUnitsCount: number;
  utilityPts: number;
  metaRangedPtsPerTurn: number;
  metaMeleePtsPerTurn: number;
  metaTotalPtsPerTurn: number;
  metaEfficiencyPct: number;
  totalDurabilityEhp: number;
  avgDurabilityPerPt: number;
  archetypeOutputs: ListArchetypeOutputRow[];
  defenseBuckets: ListDefenseBucketRow[];
  pillars: ListPillarCheck[];
  unitRows: EvaluatedListUnitRow[];
}

export interface TournamentTemplateOption {
  listId: string;
  label: string;
  eventName: string;
  eventDate: string;
  subFaction: string;
  disposition: string;
  wins: number;
  losses: number;
  draws: number;
  totalPts: number;
  entries: DraftListEntry[];
}

function hasBoardControlKeyword(ds: DatasheetFull): boolean {
  const kws = ds.keywords.map((k) => k.toLowerCase());
  const abs = ds.abilities.map((a) => a.name.toLowerCase());
  const combined = [...kws, ...abs];
  return combined.some(
    (s) =>
      s.includes('infiltrator') ||
      s.includes('scout') ||
      s.includes('lone operative') ||
      s.includes('deep strike')
  );
}

function getOffensiveThreatHintForArch(archId: string): string {
  switch (archId) {
    case 'horde_t3':
    case 'skirmish_t3':
      return 'Sehr hoher Meta-Druck (~40 % D1-Volumen)';
    case 'meq_t4':
      return 'Hoher Meta-Druck (~32 % D2-Waffen)';
    case 'teq_t5':
    case 'gravis_t6':
    case 'bikes_t5':
      return 'Starker Meta-Fokus (~19 % Anti-T6/D3, v.a. NK)';
    case 'light_veh_t9':
    case 'tank_t10':
    case 'monster_t10':
      return 'Mittlerer Druck (Melta / S9–11 & High-S NK)';
    case 'heavy_t11':
    case 'landraider_t12':
    case 'superheavy_t12':
      return 'Geringerer Meta-Anteil (~6,6 % reines Anti-T12)';
    default:
      return 'Standard-Meta-Druck';
  }
}

function resolveEntryWeaponsAndPts(
  ds: DatasheetFull,
  unitSize: number,
  variantLabel: string | undefined
): {
  weapons: WeaponProfile[];
  pts: number;
  resolvedVariantLabel: string;
  resolvedSize: number;
} {
  const baseLoadout = resolveUnitLoadout(ds, 'both', unitSize);
  const variants = generateLoadoutVariants(ds, 'both', baseLoadout.unitSize, true);
  const chosen =
    (variantLabel ? variants.find((v) => v.variantLabel === variantLabel) : undefined) ??
    variants[0];
  if (chosen) {
    return {
      weapons: chosen.weapons,
      pts: chosen.pts,
      resolvedVariantLabel: chosen.variantLabel,
      resolvedSize: chosen.unitSize,
    };
  }
  return {
    weapons: baseLoadout.weapons,
    pts: baseLoadout.pts,
    resolvedVariantLabel: 'Standard',
    resolvedSize: baseLoadout.unitSize,
  };
}

interface SquadEvalSample {
  uid: string;
  name: string;
  pts: number;
  rangedDmg: number;
  meleeDmg: number;
  combinedDmg: number;
  rangedModels: number;
  meleeModels: number;
  combinedModels: number;
  rangedWipe: number;
  meleeWipe: number;
  combinedWipe: number;
  rangedPtsKilled: number;
  meleePtsKilled: number;
}

/**
 * Computes the minimal/optimal subset of squads from the player's list required
 * to kill 1 full target unit in a single turn (avoiding clapback).
 * - For single-model targets (Tanks/Monsters/Knights): requires cumulative wounds >= target.w
 * - For multi-model squads (Horde/MEQ/Terminators): requires cumulative modelsKilled >= target.models
 * Uses efficiency-first greedy selection + cheapest-finisher optimization so you never overcommit
 * a 250-pt tank to finish the last 1.5 wounds when a 65-pt squad finishes it.
 */
function computeOptimalKillPackage(
  squads: SquadEvalSample[],
  arch: TargetArchetype,
  phaseMode: ListCheckPhaseMode
): {
  killableInOneTurn: boolean;
  committedPts: number;
  squadsCount: number;
  tradeRatio: number;
  totalWounds: number;
  totalModels: number;
  items: KillPackageItem[];
} {
  const isSingleModel = arch.models <= 1;
  const requiredGoal = isSingleModel ? arch.w : arch.models;
  // Markov E[min(M, kills)] has an asymptotic tail slightly below M even at 98%+ wipe (e.g. 19.97 / 20).
  // Use a 2% tail tolerance so a 98%+ wipe never forces a second full squad for 0.03 phantom leftover models.
  const effectiveGoal = requiredGoal * 0.98;
  const targetTotalPts = Math.max(1, arch.pts_per_model * arch.models);

  const candidates = squads
    .map((s) => {
      const dmg =
        phaseMode === 'ranged'
          ? s.rangedDmg
          : phaseMode === 'melee'
          ? s.meleeDmg
          : s.combinedDmg;
      const models =
        phaseMode === 'ranged'
          ? s.rangedModels
          : phaseMode === 'melee'
          ? s.meleeModels
          : s.combinedModels;
      const wipeProb =
        phaseMode === 'ranged'
          ? s.rangedWipe
          : phaseMode === 'melee'
          ? s.meleeWipe
          : s.combinedWipe;
      const progress = isSingleModel ? dmg : models;
      return {
        ...s,
        dmg,
        models,
        wipeProb,
        progress,
        efficiency: progress / Math.max(1, s.pts),
      };
    })
    .filter((c) => c.progress > 0.05)
    .sort((a, b) => b.efficiency - a.efficiency);

  const remaining = [...candidates];
  const picked: typeof candidates = [];
  let cumProgress = 0;
  let singleSquadCleanWipe = false;

  while (remaining.length > 0 && cumProgress < effectiveGoal - 1e-6) {
    const gap = effectiveGoal - cumProgress;
    // Check if any remaining squad can finish the remaining gap on its own; if so, pick the CHEAPEST finisher!
    const finishers = remaining.filter(
      (c) => c.progress >= gap - 1e-6 || (picked.length === 0 && c.wipeProb >= 0.9)
    );
    if (finishers.length > 0) {
      finishers.sort((a, b) => a.pts - b.pts || b.progress - a.progress);
      const chosen = finishers[0];
      picked.push(chosen);
      cumProgress += chosen.progress;
      if (picked.length === 1 && chosen.wipeProb >= 0.9) {
        singleSquadCleanWipe = true;
      }
      const idx = remaining.indexOf(chosen);
      if (idx >= 0) remaining.splice(idx, 1);
      break;
    }

    // Otherwise take the most points-efficient contributor next
    const next = remaining.shift()!;
    picked.push(next);
    cumProgress += next.progress;
  }

  const killableInOneTurn = singleSquadCleanWipe || cumProgress >= effectiveGoal - 1e-6;
  const committedPts = picked.reduce((s, p) => s + p.pts, 0);
  const totalWounds = picked.reduce((s, p) => s + p.dmg, 0);
  const totalModels = picked.reduce((s, p) => s + p.models, 0);

  // Merge duplicate copies of the same entry cleanly for display (e.g. "2× Thunderstrike")
  const merged = new Map<string, KillPackageItem>();
  for (const p of picked) {
    const prev = merged.get(p.uid);
    if (prev) {
      prev.count += 1;
      prev.committedPts += p.pts;
      prev.damageWounds += p.dmg;
      prev.modelsKilled += p.models;
    } else {
      merged.set(p.uid, {
        uid: p.uid,
        name: p.name,
        count: 1,
        committedPts: p.pts,
        damageWounds: p.dmg,
        modelsKilled: p.models,
      });
    }
  }

  return {
    killableInOneTurn,
    committedPts,
    squadsCount: picked.length,
    tradeRatio: committedPts / targetTotalPts,
    totalWounds,
    totalModels,
    items: Array.from(merged.values()),
  };
}

/**
 * Evaluates a user-built army list across all target archetypes (ranged & melee),
 * computes exact 1-turn Kill-Packages (how many points & squads you must commit for 1 kill),
 * meta-weighted offense & durability, defensive profile distribution, and 5-pillar diagnostics.
 */
export function evaluateArmyList(
  entries: DraftListEntry[],
  allDatasheets: DatasheetFull[],
  archetypes: TargetArchetype[],
  listUnits: ListUnit[],
  abilityMode: AbilityMode,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig,
  ptsLimit = 2000,
  phaseMode: ListCheckPhaseMode = 'both'
): ListCheckEvaluation {
  const dsMap = new Map(allDatasheets.map((d) => [d.id, d]));
  const metaWeights = computeMetaArchetypeWeights(archetypes, allDatasheets, listUnits);

  const teqArch =
    archetypes.find((a) => a.id === 'teq_t5') ??
    archetypes.find((a) => a.t === 6 && a.inv !== null) ??
    archetypes[0];
  const t12Arch =
    archetypes.find((a) => a.id === 'landraider_t12') ??
    archetypes.find((a) => a.id === 'superheavy_t12') ??
    archetypes.find((a) => a.t >= 12) ??
    archetypes[archetypes.length - 1];

  const archSquadSamples = new Map<string, SquadEvalSample[]>();
  const archAccum = new Map<
    string,
    { rangedPts: number; meleePts: number; combinedPts: number; modelsKilled: number }
  >();
  for (const a of archetypes) {
    archSquadSamples.set(a.id, []);
    archAccum.set(a.id, { rangedPts: 0, meleePts: 0, combinedPts: 0, modelsKilled: 0 });
  }

  const defBucketAccum = new Map<string, { pts: number; count: number; units: string[] }>();
  for (const a of archetypes) {
    defBucketAccum.set(a.id, { pts: 0, count: 0, units: [] });
  }

  const unitRows: EvaluatedListUnitRow[] = [];
  let totalPts = 0;
  let activations = 0;
  let totalModels = 0;
  let totalWounds = 0;
  let totalOC = 0;
  let moveWeightedSum = 0;
  let utilityUnitsCount = 0;
  let utilityPts = 0;
  let metaRangedPtsPerTurn = 0;
  let metaMeleePtsPerTurn = 0;
  let metaCombinedPtsPerTurn = 0;
  let totalDurabilityEhp = 0;

  for (const entry of entries) {
    const ds = dsMap.get(entry.datasheetId);
    if (!ds) continue;
    const qty = Math.max(1, entry.quantity);

    const { weapons, pts: bgPts, resolvedVariantLabel, resolvedSize } = resolveEntryWeaponsAndPts(
      ds,
      entry.unitSize,
      entry.variantLabel
    );
    const rangedWeapons = weapons.filter((w) => !w.melee);
    const meleeWeapons = weapons.filter((w) => w.melee);
    const entryMods = mergeUnitBuffsIntoMods(mods, entry.buffs);
    const entryCtx = mergeUnitBuffsIntoCtx(ctx, entry.buffs);
    const entryBuffEffects = unitBuffsToAbilityEffects(entry.buffs);
    const baseBgEffects = getActiveAbilityEffects(ds, abilityMode);
    const bgEffects =
      entryBuffEffects.length > 0 ? [...baseBgEffects, ...entryBuffEffects] : baseBgEffects;

    const leaderDs = entry.leaderId ? dsMap.get(entry.leaderId) ?? null : null;
    let leaderPts = 0;
    let leaderRanged: WeaponProfile[] = [];
    let leaderMelee: WeaponProfile[] = [];
    const baseLeaderEffects = leaderDs ? getActiveAbilityEffects(leaderDs, abilityMode) : [];
    const leaderEffects =
      leaderDs && entryBuffEffects.length > 0
        ? [...baseLeaderEffects, ...entryBuffEffects]
        : baseLeaderEffects;
    if (leaderDs) {
      const ldLoadout = resolveUnitLoadout(leaderDs, 'both');
      leaderPts = ldLoadout.pts;
      leaderRanged = ldLoadout.weapons.filter((w) => !w.melee);
      leaderMelee = ldLoadout.weapons.filter((w) => w.melee);
    }

    const singleEntryPts = bgPts + leaderPts;
    const entryTotalPts = singleEntryPts * qty;

    const rangedEval = evaluateUnitAcrossArchetypes(
      ds,
      archetypes,
      'ranged',
      entryMods,
      entryCtx,
      rules,
      rangedWeapons,
      false,
      resolvedSize,
      bgPts,
      bgEffects,
      leaderDs
        ? { ds: leaderDs, weapons: leaderRanged, pts: leaderPts, effects: leaderEffects }
        : null
    );

    const meleeEval = evaluateUnitAcrossArchetypes(
      ds,
      archetypes,
      'melee',
      entryMods,
      entryCtx,
      rules,
      meleeWeapons,
      false,
      resolvedSize,
      bgPts,
      bgEffects,
      leaderDs
        ? { ds: leaderDs, weapons: leaderMelee, pts: leaderPts, effects: leaderEffects }
        : null
    );

    const hasRanged = rangedWeapons.length > 0 || leaderRanged.length > 0;
    const hasMelee = meleeWeapons.length > 0 || leaderMelee.length > 0;
    const combinedEval =
      hasRanged && hasMelee
        ? evaluateUnitAcrossArchetypes(
            ds,
            archetypes,
            'both',
            entryMods,
            entryCtx,
            rules,
            weapons,
            false,
            resolvedSize,
            bgPts,
            bgEffects,
            leaderDs
              ? {
                  ds: leaderDs,
                  weapons: [...leaderRanged, ...leaderMelee],
                  pts: leaderPts,
                  effects: leaderEffects,
                }
              : null
          )
        : hasMelee
        ? meleeEval
        : rangedEval;

    let unitMetaRanged = 0;
    let unitMetaMelee = 0;
    let unitMetaCombined = 0;
    let vsTeqPts = 0;
    let vsTeqModels = 0;
    let vsT12Pts = 0;
    let vsT12Wounds = 0;
    let vsHordePts = 0;

    const displayName = leaderDs ? `${ds.name} + ${leaderDs.name}` : ds.name;

    for (let i = 0; i < archetypes.length; i++) {
      const arch = archetypes[i];
      const w = metaWeights[arch.id] ?? 1 / Math.max(1, archetypes.length);
      const rRes = rangedEval[i].result;
      const mRes = meleeEval[i].result;
      const cRes = combinedEval[i].result;

      const rPts = rRes.expectedPtsKilled * qty;
      const mPts = mRes.expectedPtsKilled * qty;
      const cPts = cRes.expectedPtsKilled * qty;
      const totPts =
        phaseMode === 'ranged' ? rPts : phaseMode === 'melee' ? mPts : cPts;

      unitMetaRanged += rPts * w;
      unitMetaMelee += mPts * w;
      unitMetaCombined += cPts * w;

      if (arch.id === teqArch?.id) {
        vsTeqPts = totPts;
        vsTeqModels =
          (phaseMode === 'ranged'
            ? rRes.expectedModelsKilled
            : phaseMode === 'melee'
            ? mRes.expectedModelsKilled
            : cRes.expectedModelsKilled) * qty;
      }
      if (arch.id === t12Arch?.id) {
        vsT12Pts = totPts;
        vsT12Wounds =
          (phaseMode === 'ranged'
            ? rRes.expectedDamage
            : phaseMode === 'melee'
            ? mRes.expectedDamage
            : cRes.expectedDamage) * qty;
      }
      if (arch.id === 'horde_t3' || arch.id === 'skirmish_t3') {
        vsHordePts = Math.max(vsHordePts, totPts);
      }

      const acc = archAccum.get(arch.id)!;
      acc.rangedPts += rPts;
      acc.meleePts += mPts;
      acc.combinedPts += cPts;
      acc.modelsKilled +=
        (phaseMode === 'ranged'
          ? rRes.expectedModelsKilled
          : phaseMode === 'melee'
          ? mRes.expectedModelsKilled
          : cRes.expectedModelsKilled) * qty;

      // Expand individual squad activations so the Kill-Package solver picks 1, 2, or 3 squads accurately
      const sampleList = archSquadSamples.get(arch.id)!;
      for (let q = 0; q < qty; q++) {
        sampleList.push({
          uid: entry.uid,
          name: displayName,
          pts: singleEntryPts,
          rangedDmg: rRes.expectedDamage,
          meleeDmg: mRes.expectedDamage,
          combinedDmg: cRes.expectedDamage,
          rangedModels: rRes.expectedModelsKilled,
          meleeModels: mRes.expectedModelsKilled,
          combinedModels: cRes.expectedModelsKilled,
          rangedWipe: rRes.wipeProbability,
          meleeWipe: mRes.wipeProbability,
          combinedWipe: cRes.wipeProbability,
          rangedPtsKilled: rRes.expectedPtsKilled,
          meleePtsKilled: mRes.expectedPtsKilled,
        });
      }
    }

    // Durability (weighted across all reference meta attackers; unit's own defensive buffs live in bgEffects/leaderEffects)
    const dur = leaderDs
      ? computeAttachedUnitDurability(
          ds,
          leaderDs,
          mods,
          ctx,
          rules,
          'all',
          resolvedSize,
          singleEntryPts,
          bgEffects,
          leaderEffects
        )
      : computeUnitDurability(ds, mods, ctx, rules, 'all', resolvedSize, bgPts, bgEffects);

    const entryDurEhp = dur.ptsToKill * qty;

    const mProfile = ds.models[0];
    const ldProfile = leaderDs?.models[0];
    const unitModelsCount = resolvedSize + (leaderDs ? 1 : 0);
    const unitWoundsCount =
      (mProfile?.w ?? 1) * resolvedSize + (leaderDs ? ldProfile?.w ?? 4 : 0);
    const unitOcCount =
      (mProfile?.oc ?? 1) * resolvedSize + (leaderDs ? ldProfile?.oc ?? 1 : 0);
    const moveIn = mProfile?.m ?? 6;

    const defArchId = matchDatasheetToArchetypeId(ds, archetypes);
    const defBucket = defBucketAccum.get(defArchId);
    if (defBucket) {
      defBucket.pts += entryTotalPts;
      defBucket.count += qty;
      defBucket.units.push(qty > 1 ? `${qty}× ${displayName}` : displayName);
    }

    const isUtility =
      (singleEntryPts <= 105 && !leaderDs) ||
      hasBoardControlKeyword(ds) ||
      ds.keywords.some((k) => k.toLowerCase() === 'dedicated transport');

    if (isUtility) {
      utilityUnitsCount += qty;
      utilityPts += entryTotalPts;
    }

    const unitMetaTotal =
      phaseMode === 'ranged'
        ? unitMetaRanged
        : phaseMode === 'melee'
        ? unitMetaMelee
        : unitMetaCombined;
    const eff = entryTotalPts > 0 ? unitMetaTotal / entryTotalPts : 0;

    let primaryRole = 'Allrounder';
    if (vsT12Pts >= entryTotalPts * 0.48 && vsT12Pts >= vsTeqPts * 1.1) {
      primaryRole = 'Anti-T12 / Panzer';
    } else if (vsTeqPts >= entryTotalPts * 0.42 && vsTeqPts >= vsHordePts * 0.65) {
      primaryRole = 'Anti-T6 / Elite';
    } else if (vsHordePts >= entryTotalPts * 0.58 && vsHordePts > vsTeqPts * 1.5) {
      primaryRole = 'Anti-Horde / Clear';
    } else if (dur.durabilityPerPt >= 3.0 && unitOcCount >= 4) {
      primaryRole = 'Primary / Tank';
    } else if (isUtility) {
      primaryRole = 'Scoring / Utility';
    }

    unitRows.push({
      uid: entry.uid,
      datasheetId: ds.id,
      name: ds.name,
      subFaction: getDatasheetSubFaction(ds),
      unitSize: resolvedSize,
      quantity: qty,
      variantLabel: resolvedVariantLabel,
      leaderId: leaderDs?.id ?? null,
      leaderName: leaderDs?.name ?? null,
      unitPts: singleEntryPts,
      totalPts: entryTotalPts,
      modelsTotal: unitModelsCount * qty,
      totalWounds: unitWoundsCount * qty,
      totalOC: unitOcCount * qty,
      moveIn,
      metaRangedPts: unitMetaRanged,
      metaMeleePts: unitMetaMelee,
      metaTotalPts: unitMetaTotal,
      metaEfficiency: eff,
      vsTeqModels,
      vsT12Wounds,
      durabilityPtsToKill: entryDurEhp,
      durabilityPerPt: dur.durabilityPerPt,
      defArchetypeId: defArchId,
      primaryRole,
      hasUtilityKeyword: isUtility,
      activeBuffChips: getUnitBuffChips(entry.buffs),
    });

    totalPts += entryTotalPts;
    activations += qty;
    totalModels += unitModelsCount * qty;
    totalWounds += unitWoundsCount * qty;
    totalOC += unitOcCount * qty;
    moveWeightedSum += moveIn * entryTotalPts;
    metaRangedPtsPerTurn += unitMetaRanged;
    metaMeleePtsPerTurn += unitMetaMelee;
    metaCombinedPtsPerTurn += unitMetaCombined;
    totalDurabilityEhp += entryDurEhp;
  }

  const metaTotalPtsPerTurn =
    phaseMode === 'ranged'
      ? metaRangedPtsPerTurn
      : phaseMode === 'melee'
      ? metaMeleePtsPerTurn
      : metaCombinedPtsPerTurn;

  // Build archetype output rows with REAL 1-Turn Kill-Packages
  const archetypeOutputs: ListArchetypeOutputRow[] = archetypes.map((arch) => {
    const acc = archAccum.get(arch.id)!;
    const samples = archSquadSamples.get(arch.id)!;
    const targetTotalPts = Math.max(1, arch.pts_per_model * arch.models);
    const targetTotalWounds = arch.w * arch.models;

    const kp = computeOptimalKillPackage(samples, arch, phaseMode);

    const totalOut =
      phaseMode === 'ranged'
        ? acc.rangedPts
        : phaseMode === 'melee'
        ? acc.meleePts
        : acc.combinedPts;
    const unitsWiped = totalOut / targetTotalPts;

    // Honest tabletop coverage rating based on actual Kill-Package trade ratio & squad commitment
    let coverageStatus: 'strong' | 'solid' | 'gap';
    let coverageLabel: string;
    if (!kp.killableInOneTurn) {
      coverageStatus = 'gap';
      coverageLabel = 'Nicht killbar';
    } else if (kp.tradeRatio <= 1.65 && kp.squadsCount <= 3) {
      coverageStatus = 'strong';
      coverageLabel = 'Stark';
    } else if (kp.tradeRatio <= 2.4 && kp.squadsCount <= 5) {
      coverageStatus = 'solid';
      coverageLabel = 'Solide';
    } else {
      coverageStatus = 'gap';
      coverageLabel = 'Zu teuer';
    }

    return {
      archetype: arch,
      metaWeight: metaWeights[arch.id] ?? 0,
      targetTotalPts,
      targetTotalWounds,
      killableInOneTurn: kp.killableInOneTurn,
      killPackagePts: kp.committedPts,
      killPackageSquads: kp.squadsCount,
      killTradeRatio: kp.tradeRatio,
      killPackageWounds: kp.totalWounds,
      killPackageModels: kp.totalModels,
      killPackageItems: kp.items,
      rangedPtsKilled: acc.rangedPts,
      meleePtsKilled: acc.meleePts,
      totalPtsKilled: totalOut,
      expectedModelsKilled: acc.modelsKilled,
      expectedUnitsWiped: unitsWiped,
      coverageStatus,
      coverageLabel,
    };
  });

  const defenseBuckets: ListDefenseBucketRow[] = archetypes
    .map((arch) => {
      const b = defBucketAccum.get(arch.id)!;
      return {
        archetype: arch,
        ownPts: b.pts,
        ownShare: totalPts > 0 ? b.pts / totalPts : 0,
        unitCount: b.count,
        units: b.units,
        metaOffensiveThreatNote: getOffensiveThreatHintForArch(arch.id),
      };
    })
    .filter((b) => b.ownPts > 0)
    .sort((a, b) => b.ownPts - a.ownPts);

  // Build 5-Pillar Diagnostics grounded in REAL Kill-Package trade ratios!
  const hordeRow = archetypeOutputs.find((r) => r.archetype.id === 'horde_t3');
  const teqRow = archetypeOutputs.find((r) => r.archetype.id === teqArch?.id);
  const t12Row = archetypeOutputs.find((r) => r.archetype.id === t12Arch?.id);
  const knightRow = archetypeOutputs.find((r) => r.archetype.id === 'superheavy_t12');
  const avgDur = totalPts > 0 ? totalDurabilityEhp / totalPts : 0;

  const formatPillarFromRow = (
    row: ListArchetypeOutputRow | undefined,
    fallbackName: string
  ): { status: 'covered' | 'tight' | 'missing'; statusLabel: string; metric: string; detail: string } => {
    if (!row || entries.length === 0) {
      return {
        status: 'missing',
        statusLabel: 'Lücke',
        metric: '—',
        detail: `Noch keine Einheiten in der Liste gegen ${fallbackName}.`,
      };
    }
    if (!row.killableInOneTurn) {
      const isSingle = row.archetype.models <= 1;
      const done = isSingle
        ? `${row.killPackageWounds.toFixed(1)} / ${row.targetTotalWounds} W`
        : `${row.killPackageModels.toFixed(1)} / ${row.archetype.models} Mod.`;
      return {
        status: 'missing',
        statusLabel: 'Lücke',
        metric: `Kein 1-Rd.-Kill (${done})`,
        detail: `Selbst deine ganze Liste schafft in 1 Runde keinen vollen Kill gegen ${row.archetype.label}.`,
      };
    }
    const status =
      row.coverageStatus === 'strong'
        ? 'covered'
        : row.coverageStatus === 'solid'
        ? 'tight'
        : 'missing';
    const statusLabel =
      row.coverageStatus === 'strong'
        ? 'Abgedeckt'
        : row.coverageStatus === 'solid'
        ? 'Machbar'
        : 'Teuer / Lücke';
    const pkgSummary = row.killPackageItems
      .slice(0, 3)
      .map((it) => (it.count > 1 ? `${it.count}× ${it.name}` : it.name))
      .join(' + ');
    return {
      status,
      statusLabel,
      metric: `${row.killPackagePts} Pkt (${row.killPackageSquads} Einh. · Trade ${row.killTradeRatio.toFixed(2)}:1)`,
      detail: `1 Kill (${row.targetTotalPts} Pkt Ziel) benötigt: ${pkgSummary}${
        row.killPackageItems.length > 3 ? ' + …' : ''
      }.`,
    };
  };

  const hordeCheck = formatPillarFromRow(hordeRow, 'T3 Horde');
  const teqCheck = formatPillarFromRow(teqRow, 'T6 Elite Terminator');
  // For Anti-Heavy / T12 pillar, take the stricter of T12 Land Raider & T12 Knight
  const t12CheckRow =
    t12Row && knightRow
      ? !t12Row.killableInOneTurn || (knightRow.killableInOneTurn && t12Row.killTradeRatio >= knightRow.killTradeRatio)
        ? t12Row
        : knightRow
      : t12Row ?? knightRow;
  const t12Check = formatPillarFromRow(t12CheckRow, 'T12 Land Raider / Knight');

  const pillars: ListPillarCheck[] = [
    {
      id: 'scoring',
      title: 'Scoring, Screens & Aktivierungen',
      status:
        activations >= 10 && utilityUnitsCount >= 3
          ? 'covered'
          : activations >= 7 && utilityUnitsCount >= 2
          ? 'tight'
          : 'missing',
      statusLabel:
        activations >= 10 && utilityUnitsCount >= 3
          ? 'Abgedeckt'
          : activations >= 7 && utilityUnitsCount >= 2
          ? 'Knapp'
          : 'Lücke',
      metricValue: `${activations} Aktivierungen · ${utilityUnitsCount} Utility (${utilityPts} Pkt)`,
      detail:
        activations >= 10 && utilityUnitsCount >= 3
          ? 'Genug eigenständige Einheiten für Aktionen, Screens und Board-Kontrolle.'
          : 'Wenig günstige Utility-/Screen-Einheiten – Gefahr, teure Kampftrupps für Aktionen abstellen zu müssen.',
    },
    {
      id: 'anti_horde',
      title: 'Anti-Horde (20× T3 / W1 / 5+)',
      status: hordeCheck.status,
      statusLabel: hordeCheck.statusLabel,
      metricValue: hordeCheck.metric,
      detail: hordeCheck.detail,
    },
    {
      id: 'anti_teq',
      title: 'Anti-Terminator (5× T6 / W3 / 2+ 4++)',
      status: teqCheck.status,
      statusLabel: teqCheck.statusLabel,
      metricValue: teqCheck.metric,
      detail: teqCheck.detail,
    },
    {
      id: 'anti_t12',
      title: `Anti-Heavy (${t12CheckRow?.archetype.id === 'superheavy_t12' ? 'Knight T12 W22' : 'Land Raider T12 W16 2+'})`,
      status: t12Check.status,
      statusLabel: t12Check.statusLabel,
      metricValue: t12Check.metric,
      detail: t12Check.detail,
    },
    {
      id: 'primary',
      title: 'Primary-Haltbarkeit & OC',
      status:
        avgDur >= 2.35 && totalOC >= 42
          ? 'covered'
          : avgDur >= 1.85 && totalOC >= 28
          ? 'tight'
          : 'missing',
      statusLabel:
        avgDur >= 2.35 && totalOC >= 42
          ? 'Abgedeckt'
          : avgDur >= 1.85 && totalOC >= 28
          ? 'Knapp'
          : 'Lücke',
      metricValue: `${avgDur.toFixed(2)}× Haltb./Pkt · ${totalOC} OC · ${totalWounds} W`,
      detail: `Meta-EHP gesamt: ${Math.round(totalDurabilityEhp)} Pkt gegen das gemischte Offensiv-Meta.`,
    },
  ];

  return {
    totalPts,
    ptsLimit,
    overLimitPts: Math.max(0, totalPts - ptsLimit),
    activations,
    totalModels,
    totalWounds,
    totalOC,
    avgMoveIn: totalPts > 0 ? moveWeightedSum / totalPts : 0,
    utilityUnitsCount,
    utilityPts,
    metaRangedPtsPerTurn,
    metaMeleePtsPerTurn,
    metaTotalPtsPerTurn,
    metaEfficiencyPct: totalPts > 0 ? (metaTotalPtsPerTurn / totalPts) * 100 : 0,
    totalDurabilityEhp,
    avgDurabilityPerPt: avgDur,
    archetypeOutputs,
    defenseBuckets,
    pillars,
    unitRows,
  };
}

/**
 * Extracts top-performing real tournament lists for the active faction (and optional SM subfactions)
 * so the user can load a proven list into the Listen-Check with one click and iterate on it.
 */
export function buildTournamentTemplates(
  activeFactionId: string,
  allowedSubFactions: string[] | undefined,
  events: TournamentEvent[],
  lists: ArmyList[],
  listUnits: ListUnit[],
  listAttachments: ListAttachment[],
  games: TournamentGame[],
  datasheets: DatasheetFull[]
): TournamentTemplateOption[] {
  const dsMap = new Map(datasheets.map((d) => [d.id, d]));
  const evMap = new Map(events.map((e) => [e.id, e]));

  const gamesByKey = new Map<string, TournamentGame[]>();
  for (const g of games) {
    const key = `${g.event_id}:${g.player_hash}`;
    let arr = gamesByKey.get(key);
    if (!arr) {
      arr = [];
      gamesByKey.set(key, arr);
    }
    arr.push(g);
  }

  const unitsByList = new Map<string, ListUnit[]>();
  for (const lu of listUnits) {
    let arr = unitsByList.get(lu.list_id);
    if (!arr) {
      arr = [];
      unitsByList.set(lu.list_id, arr);
    }
    arr.push(lu);
  }

  const attByList = new Map<string, ListAttachment[]>();
  for (const att of listAttachments) {
    let arr = attByList.get(att.list_id);
    if (!arr) {
      arr = [];
      attByList.set(att.list_id, arr);
    }
    arr.push(att);
  }

  const allowedSfSet =
    activeFactionId === 'SM' && allowedSubFactions && allowedSubFactions.length > 0
      ? new Set(allowedSubFactions)
      : null;

  const scored: Array<{
    list: ArmyList;
    wins: number;
    losses: number;
    draws: number;
    wr: number;
    eventName: string;
    eventDate: string;
    entries: DraftListEntry[];
    totalPts: number;
  }> = [];

  for (const l of lists) {
    if (activeFactionId !== 'ALL' && l.faction_id !== activeFactionId) continue;
    if (allowedSfSet) {
      const sf = l.sub_faction || 'Adeptus Astartes';
      if (!allowedSfSet.has(sf) && !(sf === 'Codex SM' && allowedSfSet.has('Adeptus Astartes'))) {
        continue;
      }
    }
    const lus = unitsByList.get(l.id);
    if (!lus || lus.length < 5) continue;

    const lg = gamesByKey.get(`${l.event_id}:${l.player_hash}`) ?? [];
    if (lg.length < 3) continue;
    let wins = 0;
    let losses = 0;
    let draws = 0;
    for (const g of lg) {
      if (g.result === 'WIN') wins += 1;
      else if (g.result === 'LOSS') losses += 1;
      else draws += 1;
    }
    const wr = (wins + draws * 0.5) / lg.length;
    if (wr < 0.6) continue;

    const rawUnits = lus
      .map((lu) => ({
        ds: dsMap.get(lu.datasheet_id),
        lu,
        used: false,
      }))
      .filter((x): x is { ds: DatasheetFull; lu: ListUnit; used: boolean } => Boolean(x.ds));

    const atts = attByList.get(l.id) ?? [];
    const entries: DraftListEntry[] = [];
    let uidSeq = 1;

    for (const att of atts) {
      const bg = rawUnits.find((x) => !x.used && x.ds.id === att.bodyguard_id);
      const ld = rawUnits.find((x) => !x.used && x.ds.id === att.leader_id);
      if (bg && ld) {
        bg.used = true;
        ld.used = true;
        const unitSize = inferClosestUnitSize(bg.ds, bg.lu.pts);
        entries.push({
          uid: `tpl-${l.id}-${uidSeq++}`,
          datasheetId: bg.ds.id,
          unitSize,
          quantity: 1,
          leaderId: ld.ds.id,
        });
      }
    }

    const grouped = new Map<string, DraftListEntry>();
    for (const item of rawUnits) {
      if (item.used) continue;
      const unitSize = inferClosestUnitSize(item.ds, item.lu.pts);
      const key = `${item.ds.id}|${unitSize}`;
      const prev = grouped.get(key);
      if (prev) {
        prev.quantity += 1;
      } else {
        const entry: DraftListEntry = {
          uid: `tpl-${l.id}-${uidSeq++}`,
          datasheetId: item.ds.id,
          unitSize,
          quantity: 1,
          leaderId: null,
        };
        grouped.set(key, entry);
        entries.push(entry);
      }
    }

    const totalPts = entries.reduce((sum, e) => {
      const ds = dsMap.get(e.datasheetId);
      if (!ds) return sum;
      const bgPts = getDatasheetBasePts(ds, e.unitSize);
      const ldPts = e.leaderId ? getDatasheetBasePts(dsMap.get(e.leaderId)!, undefined) : 0;
      return sum + (bgPts + ldPts) * e.quantity;
    }, 0);

    if (totalPts < 1500 || totalPts > 2250) continue;

    const ev = evMap.get(l.event_id);
    scored.push({
      list: l,
      wins,
      losses,
      draws,
      wr,
      eventName: ev?.name ?? l.event_id,
      eventDate: ev?.start_date ?? '',
      entries,
      totalPts,
    });
  }

  return scored
    .sort((a, b) => {
      const aUndef = a.losses === 0 ? 1 : 0;
      const bUndef = b.losses === 0 ? 1 : 0;
      if (bUndef !== aUndef) return bUndef - aUndef;
      if (b.wr !== a.wr) return b.wr - a.wr;
      if (b.wins !== a.wins) return b.wins - a.wins;
      return b.eventDate.localeCompare(a.eventDate);
    })
    .slice(0, 15)
    .map((s) => {
      const sf = s.list.sub_faction || (activeFactionId === 'SM' ? 'Codex SM' : s.list.faction_id);
      const rec = s.draws > 0 ? `${s.wins}-${s.losses}-${s.draws}` : `${s.wins}-${s.losses}`;
      return {
        listId: s.list.id,
        label: `${sf} · ${rec} · ${s.list.disposition || 'Turnierliste'} (${s.totalPts} Pkt)`,
        eventName: s.eventName,
        eventDate: s.eventDate,
        subFaction: sf,
        disposition: s.list.disposition || 'Unbekannt',
        wins: s.wins,
        losses: s.losses,
        draws: s.draws,
        totalPts: s.totalPts,
        entries: s.entries,
      };
    });
}

function inferClosestUnitSize(ds: DatasheetFull, recordedPts: number): number {
  const valid = [...ds.costs].filter((c) => c.pts > 0).sort((a, b) => a.models - b.models);
  if (valid.length === 0) return ds.costs[0]?.models ?? 1;
  if (!recordedPts || recordedPts <= 0) return valid[0].models;
  let best = valid[0];
  let bestDiff = Math.abs(valid[0].pts - recordedPts);
  for (const c of valid) {
    const diff = Math.abs(c.pts - recordedPts);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = c;
    }
  }
  return best.models;
}
