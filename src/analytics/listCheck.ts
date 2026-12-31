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
  Faction,
  ListAttachment,
  ListUnit,
  TargetArchetype,
  TournamentEvent,
  TournamentGame,
  TournamentParticipant,
} from '../types/domain';
import { getEffectiveFaction } from './tournamentLists';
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

export interface ListBenchmarkOptions {
  isCustomTournament: boolean;
  scopedListUnits: ListUnit[];
  scopedListsCount: number;
}

export interface TournamentOpponentMatchupRow {
  listId: string;
  eventId: string;
  eventName: string;
  factionLabel: string;
  placement: number | null;
  recordLabel: string;
  topCut: boolean;
  weightedTradeRatio: number;
  fieldCoveragePct: number;
  verdict: 'favorable' | 'even' | 'tough';
  topTargetArchLabel: string;
  topTargetShare: number;
}

export interface ListBenchmarkComparison {
  isCustomTournament: boolean;
  label: string;
  eventsCount: number;
  listsCount: number;
  benchmarkFitPct: number;
  globalMetaFitPct: number;
  fitDeltaPct: number;
  benchmarkEffPct: number;
  globalMetaEffPct: number;
  effDeltaPct: number;
  topArchetypes: Array<{
    id: string;
    label: string;
    share: number;
    globalShare: number;
    delta: number;
  }>;
  rareArchetypes: Array<{ id: string; label: string; share: number }>;
  favorableListsCount: number;
  evenListsCount: number;
  toughListsCount: number;
  opponentMatchups: TournamentOpponentMatchupRow[];
  factionBreakdown: Array<{ label: string; count: number; share: number }>;
}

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
  globalMetaWeight: number;
  benchmarkListShare: number;
  isRareInBenchmark: boolean;
  targetTotalPts: number; // arch.pts_per_model * arch.models
  targetTotalWounds: number; // arch.w * arch.models
  // Optimal 1-Turn Kill-Package (how much of YOUR list must commit to kill 1 target unit cleanly)
  killableInOneTurn: boolean;
  killPackagePts: number; // YOUR points committed to kill 1 target unit
  killPackageSquads: number; // number of your squads needed
  killTradeRatio: number; // killPackagePts / targetTotalPts
  killPackageEhp: number; // total EHP (pts of enemy fire to wipe) of the committed Kill-Package
  killPackageDurPerPt: number; // weighted average durability/pt of the committed Kill-Package
  isDurableOverkill: boolean; // true when 1-2 tough Anvil/Elite bricks easily wipe a smaller target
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
  effectiveCoverageStatus: 'strong' | 'solid' | 'gap' | 'irrelevant';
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
  id: 'scoring' | 'anti_horde' | 'anti_teq' | 'anti_t12' | 'primary' | 'oc_control';
  category: 'own' | 'target';
  title: string;
  status: 'covered' | 'tight' | 'missing';
  statusLabel: string;
  metricValue: string;
  detail: string;
  subMetrics?: string;
}

export type TacticalUnitRole = 'Hammer & Anvil' | 'Hammer' | 'Anvil' | 'Bruiser' | 'Utility';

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
  bestRoleEff: number; // efficiency against unit's best target archetype
  combatPowerIndex: number; // Off * Dur * structural model-loss factor
  tacticalRole: TacticalUnitRole;
  isAnvil: boolean;
  isHammer: boolean;
  vsTeqModels: number; // models killed vs T6/W3/2+ 4++ (across quantity)
  vsT12Wounds: number; // wounds dealt vs T12/W16/2+ Land Raider (across quantity)
  vsHordePts: number; // points killed vs T3 infantry (across quantity)
  vsTeqPts: number; // points killed vs T6/W3/2+ 4++ (across quantity)
  vsT12Pts: number; // points killed vs T12/W16/2+ (across quantity)
  durabilityPtsToKill: number; // total across quantity
  durabilityPerPt: number;
  defArchetypeId: string;
  primaryRole: string;
  hasUtilityKeyword: boolean;
  activeBuffChips: string[];
}

export interface TournamentProfileAxis {
  id: 'combat_power' | 'offense' | 'anvil_mass' | 'oc_control' | 'mobility' | 'activations';
  label: string;
  valueLabel: string;
  benchmarkLabel: string;
  fillPct: number; // 0..100 position on benchmark scale
  p25Pct: number; // Top-Cut P25 position on scale
  p75Pct: number; // Top-Cut P75 position on scale
  tier: 'top' | 'solid' | 'tight' | 'low';
  tierLabel: string;
}

export interface TournamentListProfile {
  archetypeTag: string;
  archetypeSummary: string;
  axes: TournamentProfileAxis[];
}

export interface ListCheckEvaluation {
  totalPts: number;
  ptsLimit: number;
  overLimitPts: number;
  activations: number; // total squads/units on board (leader+bodyguard = 1 activation)
  totalModels: number;
  totalWounds: number;
  totalOC: number;
  maxUnitOC: number; // highest OC of any single unit/activation
  highOcUnitsCount: number; // activations with >= 8 OC
  anvilOC: number; // total OC across Anvil/Bruiser blocks
  avgMoveIn: number;
  utilityUnitsCount: number;
  utilityPts: number;
  metaRangedPtsPerTurn: number;
  metaMeleePtsPerTurn: number;
  metaTotalPtsPerTurn: number;
  metaEfficiencyPct: number;
  globalMetaTotalPtsPerTurn: number;
  globalMetaEfficiencyPct: number;
  benchmarkFitPct: number;
  globalMetaFitPct: number;
  isCustomBenchmark: boolean;
  totalDurabilityEhp: number;
  avgDurabilityPerPt: number;
  combatPowerIndex: number; // Army-wide weighted Off * Dur * attrition
  anvilBlocksCount: number; // activations with dur >= 2.75x and single-unit EHP >= 500
  anvilPts: number;
  hammerCount: number;
  tournamentProfile: TournamentListProfile;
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
    case 'elite_t7':
    case 'custodes_term_t8':
      return 'Extrem zäh gegen D2/S6 – erfordert S8+ / D3+ & High-AP';
    case 'wardog_t9':
      return 'Knight-Spam-Profil (T9/W14 5++) – erfordert S10+ / Melta & Volumen';
    case 'light_veh_t9':
    case 'tank_t10':
    case 'monster_t10':
      return 'Mittlerer Druck (Melta / S9–11 & High-S NK)';
    case 'heavy_t11':
    case 'knight_t11':
    case 'landraider_t12':
    case 'superheavy_t12':
      return 'Geringerer Meta-Anteil (~6,6 % reines Anti-T11/T12)';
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
  ehp: number;
  durPerPt: number;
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
  pkgTotalEhp: number;
  pkgDurPerPt: number;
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
  const pkgTotalEhp = picked.reduce((s, p) => s + p.ehp, 0);
  const pkgDurPerPt = committedPts > 0 ? pkgTotalEhp / committedPts : 0;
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
    pkgTotalEhp,
    pkgDurPerPt,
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
  phaseMode: ListCheckPhaseMode = 'both',
  benchmarkOptions?: ListBenchmarkOptions
): ListCheckEvaluation {
  const dsMap = new Map(allDatasheets.map((d) => [d.id, d]));
  const globalMetaWeights = computeMetaArchetypeWeights(archetypes, allDatasheets, listUnits);
  const isCustomBenchmark = Boolean(
    benchmarkOptions?.isCustomTournament && benchmarkOptions.scopedListUnits.length > 0
  );
  const activeListUnits = isCustomBenchmark ? benchmarkOptions!.scopedListUnits : listUnits;
  const metaWeights = isCustomBenchmark
    ? computeMetaArchetypeWeights(archetypes, allDatasheets, activeListUnits)
    : globalMetaWeights;

  // Track how many distinct lists in the active benchmark contain >= 1 unit of each archetype
  const benchListSets = new Map<string, Set<string>>();
  for (const a of archetypes) benchListSets.set(a.id, new Set());
  const allActiveListIds = new Set<string>();
  for (const lu of activeListUnits) {
    const ds = dsMap.get(lu.datasheet_id);
    if (!ds) continue;
    allActiveListIds.add(lu.list_id);
    const archId = matchDatasheetToArchetypeId(ds, archetypes);
    benchListSets.get(archId)?.add(lu.list_id);
  }
  const activeListsDenom = Math.max(
    1,
    isCustomBenchmark ? benchmarkOptions?.scopedListsCount || allActiveListIds.size : allActiveListIds.size
  );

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
  let maxUnitOC = 0;
  let highOcUnitsCount = 0;
  let anvilOC = 0;
  let moveWeightedSum = 0;
  let utilityUnitsCount = 0;
  let utilityPts = 0;
  let metaRangedPtsPerTurn = 0;
  let metaMeleePtsPerTurn = 0;
  let metaCombinedPtsPerTurn = 0;
  let totalDurabilityEhp = 0;
  let combatPowerWeightedSum = 0;
  let anvilBlocksCount = 0;
  let anvilPts = 0;
  let hammerCount = 0;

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

    let unitMetaRanged = 0;
    let unitMetaMelee = 0;
    let unitMetaCombined = 0;
    let bestArchPtsKilled = 0;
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
      if (totPts > bestArchPtsKilled) bestArchPtsKilled = totPts;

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
          ehp: dur.ptsToKill,
          durPerPt: dur.durabilityPerPt,
        });
      }
    }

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

    const unitMetaTotal =
      phaseMode === 'ranged'
        ? unitMetaRanged
        : phaseMode === 'melee'
        ? unitMetaMelee
        : unitMetaCombined;
    const eff = entryTotalPts > 0 ? unitMetaTotal / entryTotalPts : 0;
    const bestRoleEff = entryTotalPts > 0 ? bestArchPtsKilled / entryTotalPts : 0;
    const singleMetaDmg = qty > 0 ? unitMetaTotal / qty : unitMetaTotal;
    const singleBestArchDmg = qty > 0 ? bestArchPtsKilled / qty : bestArchPtsKilled;
    const singleVsT12Pts = qty > 0 ? vsT12Pts / qty : vsT12Pts;
    const singleVsTeqPts = qty > 0 ? vsTeqPts / qty : vsTeqPts;

    const isDedicatedTransport = ds.keywords.some(
      (k) => k.toLowerCase() === 'dedicated transport'
    );
    const hasLoneOp =
      ds.keywords.some((k) => k.toLowerCase().includes('lone operative')) ||
      ds.abilities.some((a) => /lone\s+operative/i.test(a.name));
    const hasBoardControl = hasBoardControlKeyword(ds);

    // Structural attrition factor: single-model vehicles/monsters fire at full strength until death;
    // multi-model squads lose models & output gradually as they take fire.
    const attritionFactor = unitModelsCount <= 1 ? 1.0 : 0.72;
    const unitCombatPower = eff * dur.durabilityPerPt * attritionFactor;

    // 1. Anvil: true Primary/Centerpiece tank (high efficient EHP >= 600 OR massive absolute EHP >= 850)
    const isAnvil =
      !isDedicatedTransport &&
      ((dur.durabilityPerPt >= 2.75 && dur.ptsToKill >= 600) ||
        (dur.ptsToKill >= 850 && dur.durabilityPerPt >= 2.2));

    // 2. Utility-only: genuine cheap scoring/action/Lone-Op/support units & transports (NEVER a catch-all for heavy combat units)
    const isUtilityOnly =
      (isDedicatedTransport && singleMetaDmg < 55) ||
      (singleEntryPts <= 115 &&
        !leaderDs &&
        (singleMetaDmg < 55 || (hasLoneOp && singleMetaDmg < 70))) ||
      (singleEntryPts <= 150 && !leaderDs && singleMetaDmg < 30 && dur.ptsToKill < 350);

    // 3. Hammer: genuine damage dealer / heavy anti-tank or anti-elite threat (requires meaningful absolute output)
    const isDedicatedHeavyPlatform =
      singleEntryPts >= 150 &&
      (singleVsT12Pts >= singleEntryPts * 0.34 || singleVsTeqPts >= singleEntryPts * 0.36);
    const isHammer =
      !isUtilityOnly &&
      (singleMetaDmg >= 90 ||
        (eff >= 0.32 && singleMetaDmg >= 55) ||
        (bestRoleEff >= 0.48 && singleBestArchDmg >= 85) ||
        isDedicatedHeavyPlatform);

    // 4. Five clear tactical roles:
    //    - Hammer & Anvil: centerpiece / heavy brick that both tanks and hits hard
    //    - Hammer: high-output damage dealer / specialist killer
    //    - Anvil: durable primary holder / blocker
    //    - Bruiser: mid-weight combat & trade units (e.g. Armigers, medium tanks/squads)
    //    - Utility: cheap scoring, screening, Lone-Op action monkeys & transports
    const tacticalRole: TacticalUnitRole =
      isAnvil && isHammer
        ? 'Hammer & Anvil'
        : isAnvil
        ? 'Anvil'
        : isHammer
        ? 'Hammer'
        : isUtilityOnly
        ? 'Utility'
        : 'Bruiser';

    const isUtility =
      tacticalRole === 'Utility' ||
      (singleEntryPts <= 125 && !leaderDs && (hasBoardControl || isDedicatedTransport));

    if (isUtility) {
      utilityUnitsCount += qty;
      utilityPts += entryTotalPts;
    }

    if (unitOcCount > maxUnitOC) {
      maxUnitOC = unitOcCount;
    }
    if (unitOcCount >= 8) {
      highOcUnitsCount += qty;
    }
    if (isAnvil) {
      anvilBlocksCount += qty;
      anvilPts += entryTotalPts;
      anvilOC += unitOcCount * qty;
    }
    if (isHammer) {
      hammerCount += qty;
    }

    let primaryRole = 'Allrounder';
    if (vsT12Pts >= entryTotalPts * 0.48 && vsT12Pts >= vsTeqPts * 1.1) {
      primaryRole = 'Anti-T12 / Panzer';
    } else if (vsTeqPts >= entryTotalPts * 0.42 && vsTeqPts >= vsHordePts * 0.65) {
      primaryRole = 'Anti-T6 / Elite';
    } else if (vsHordePts >= entryTotalPts * 0.58 && vsHordePts > vsTeqPts * 1.5) {
      primaryRole = 'Anti-Horde / Clear';
    } else if (isAnvil || (dur.durabilityPerPt >= 3.0 && unitOcCount >= 4 && dur.ptsToKill >= 600)) {
      primaryRole = 'Primary / Anvil';
    } else if (tacticalRole === 'Bruiser') {
      primaryRole = 'Trade / Druck';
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
      bestRoleEff,
      combatPowerIndex: unitCombatPower,
      tacticalRole,
      isAnvil,
      isHammer,
      vsTeqModels,
      vsT12Wounds,
      vsHordePts,
      vsTeqPts,
      vsT12Pts,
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
    combatPowerWeightedSum += unitCombatPower * entryTotalPts;
  }

  const metaTotalPtsPerTurn =
    phaseMode === 'ranged'
      ? metaRangedPtsPerTurn
      : phaseMode === 'melee'
      ? metaMeleePtsPerTurn
      : metaCombinedPtsPerTurn;

  // Build archetype output rows with REAL 1-Turn Kill-Packages + Durable-Brick Overkill Correction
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

    const activeWeight = metaWeights[arch.id] ?? 0;
    const globalWeight = globalMetaWeights[arch.id] ?? 0;
    const benchmarkListShare = (benchListSets.get(arch.id)?.size ?? 0) / activeListsDenom;
    const isRareInBenchmark = isCustomBenchmark && activeWeight < 0.025;

    // 11th-Ed calibrated coverage rating:
    // - Truly efficient kills (<= 1.85x trade, <= 3 squads) -> Stark
    // - 1 durable Elite/Anvil brick (>= 2.6x dur/pt & >= 500 EHP) wiping a smaller target single-handedly
    //   is NOT a suicide trade ("Zu teuer") -> Stark (1 Brick) / Solide (Anvil) because it survives clapback!
    // - 2 durable bricks (>= 2.75x dur/pt) wiping a target within <= 3.1x -> Solide (Anvil)
    // - Fragile or multi-squad expensive trades (> 2.55x) or unkillable targets -> Lücke / Zu teuer
    let coverageStatus: 'strong' | 'solid' | 'gap';
    let coverageLabel: string;
    let isDurableOverkill = false;

    if (!kp.killableInOneTurn) {
      coverageStatus = 'gap';
      coverageLabel = 'Nicht killbar';
    } else if (kp.tradeRatio <= 1.85 && kp.squadsCount <= 3) {
      coverageStatus = 'strong';
      coverageLabel = 'Stark';
    } else if (kp.squadsCount === 1 && kp.pkgDurPerPt >= 2.6 && kp.pkgTotalEhp >= 500) {
      isDurableOverkill = true;
      if (kp.pkgDurPerPt >= 2.85) {
        coverageStatus = 'strong';
        coverageLabel = 'Stark (1 Brick)';
      } else {
        coverageStatus = 'solid';
        coverageLabel = 'Solide (1 Brick)';
      }
    } else if (kp.tradeRatio <= 2.55 && kp.squadsCount <= 5) {
      coverageStatus = 'solid';
      coverageLabel = 'Solide';
    } else if (kp.squadsCount <= 2 && kp.pkgDurPerPt >= 2.75 && kp.pkgTotalEhp >= 900 && kp.tradeRatio <= 3.25) {
      isDurableOverkill = true;
      coverageStatus = 'solid';
      coverageLabel = 'Solide (Anvil)';
    } else {
      coverageStatus = 'gap';
      coverageLabel = 'Zu teuer';
    }

    const effectiveCoverageStatus: 'strong' | 'solid' | 'gap' | 'irrelevant' = isRareInBenchmark
      ? 'irrelevant'
      : coverageStatus;

    return {
      archetype: arch,
      metaWeight: activeWeight,
      globalMetaWeight: globalWeight,
      benchmarkListShare,
      isRareInBenchmark,
      targetTotalPts,
      targetTotalWounds,
      killableInOneTurn: kp.killableInOneTurn,
      killPackagePts: kp.committedPts,
      killPackageSquads: kp.squadsCount,
      killTradeRatio: kp.tradeRatio,
      killPackageEhp: kp.pkgTotalEhp,
      killPackageDurPerPt: kp.pkgDurPerPt,
      isDurableOverkill,
      killPackageWounds: kp.totalWounds,
      killPackageModels: kp.totalModels,
      killPackageItems: kp.items,
      rangedPtsKilled: acc.rangedPts,
      meleePtsKilled: acc.meleePts,
      totalPtsKilled: totalOut,
      expectedModelsKilled: acc.modelsKilled,
      expectedUnitsWiped: unitsWiped,
      coverageStatus,
      effectiveCoverageStatus,
      coverageLabel: isRareInBenchmark ? `Selten (${(activeWeight * 100).toFixed(1)} %)` : coverageLabel,
    };
  });

  // Compute Field-Fit scores (0..100%) weighted by active benchmark vs Global Meta
  let benchmarkFitSum = 0;
  let globalFitSum = 0;
  let globalMetaTotalPtsPerTurn = 0;
  for (const row of archetypeOutputs) {
    const score = entries.length > 0 ? computeArchetypeReadinessScore(row) : 0;
    benchmarkFitSum += row.metaWeight * score;
    globalFitSum += row.globalMetaWeight * score;
    globalMetaTotalPtsPerTurn += row.totalPtsKilled * row.globalMetaWeight;
  }
  const benchmarkFitPct = entries.length > 0 ? benchmarkFitSum * 100 : 0;
  const globalMetaFitPct = entries.length > 0 ? globalFitSum * 100 : 0;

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

  // Build 5-Pillar Diagnostics grounded in REAL Kill-Package trade ratios & active benchmark shares!
  const hordeRow = archetypeOutputs.find((r) => r.archetype.id === 'horde_t3');
  const skirmishRow = archetypeOutputs.find((r) => r.archetype.id === 'skirmish_t3');
  const teqRow = archetypeOutputs.find((r) => r.archetype.id === teqArch?.id);
  const eliteT7Row = archetypeOutputs.find((r) => r.archetype.id === 'elite_t7');
  const custodesTermT8Row = archetypeOutputs.find((r) => r.archetype.id === 'custodes_term_t8');
  const wardogT9Row = archetypeOutputs.find((r) => r.archetype.id === 'wardog_t9');
  const knightT11Row = archetypeOutputs.find((r) => r.archetype.id === 'knight_t11');
  const t12Row = archetypeOutputs.find((r) => r.archetype.id === t12Arch?.id);
  const knightRow = archetypeOutputs.find((r) => r.archetype.id === 'superheavy_t12');
  const avgDur = totalPts > 0 ? totalDurabilityEhp / totalPts : 0;

  const formatPillarFromRow = (
    row: ListArchetypeOutputRow | undefined,
    fallbackName: string,
    overrideRareShare?: number,
    comparisonSuffix?: string
  ): {
    status: 'covered' | 'tight' | 'missing';
    statusLabel: string;
    metric: string;
    detail: string;
    subMetrics?: string;
  } => {
    if (!row || entries.length === 0) {
      return {
        status: 'missing',
        statusLabel: 'Lücke',
        metric: '—',
        detail: `Noch keine Einheiten in der Liste gegen ${fallbackName}.`,
      };
    }

    const sharePct = ((overrideRareShare ?? row.metaWeight) * 100).toFixed(1);
    const fieldNote = isCustomBenchmark
      ? ` Turnier-Anteil: ${sharePct} % (${Math.round(row.benchmarkListShare * 100)} % der Listen).`
      : '';

    if (isCustomBenchmark && (overrideRareShare ?? row.metaWeight) < 0.025) {
      return {
        status: 'covered',
        statusLabel: 'Kaum im Turnier',
        metric: `${sharePct} % im Turnier`,
        detail: `${fallbackName} ist im gewählten Turnier kaum/nicht vertreten – keine kritische Lücke für dieses Feld.`,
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
        detail: `Selbst deine ganze Liste schafft in 1 Runde keinen vollen Kill gegen ${row.archetype.label}.${fieldNote}`,
        subMetrics: comparisonSuffix || undefined,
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
      }.${fieldNote}`,
      subMetrics: comparisonSuffix || undefined,
    };
  };

  /**
   * Picks the strictest bottleneck row among a group of related target profiles (e.g. T6/T7/T8 Elite
   * or T9 War Dog / T12 Land Raider / T12 Knight), respecting tournament share in custom benchmark mode.
   */
  const pickPillarGroupBottleneck = (
    candidates: Array<{ row: ListArchetypeOutputRow | undefined; shortTag: string }>
  ): {
    chosen: { row: ListArchetypeOutputRow; shortTag: string } | undefined;
    combinedRareShare: number | undefined;
    comparisonSummary: string;
  } => {
    const valid = candidates.filter(
      (c): c is { row: ListArchetypeOutputRow; shortTag: string } => Boolean(c.row)
    );
    if (valid.length === 0) {
      return { chosen: undefined, combinedRareShare: undefined, comparisonSummary: '' };
    }

    const combinedShare = valid.reduce((s, c) => s + c.row.metaWeight, 0);
    const activePool = isCustomBenchmark
      ? valid.filter((c) => c.row.metaWeight >= 0.02)
      : valid;

    if (isCustomBenchmark && combinedShare < 0.025) {
      const topByShare = [...valid].sort((a, b) => b.row.metaWeight - a.row.metaWeight)[0];
      return {
        chosen: topByShare,
        combinedRareShare: combinedShare,
        comparisonSummary: '',
      };
    }

    const pool = activePool.length > 0 ? activePool : valid;
    const rankRisk = (r: ListArchetypeOutputRow): number => {
      if (!r.killableInOneTurn) return 1000;
      const statusPenalty =
        r.coverageStatus === 'gap' ? 100 : r.coverageStatus === 'solid' ? 10 : 0;
      return statusPenalty + r.killTradeRatio;
    };
    const chosen = [...pool].sort((a, b) => rankRisk(b.row) - rankRisk(a.row))[0];
    const comparisonSummary =
      entries.length > 0 && valid.length > 1
        ? valid
            .map((c) =>
              c.row.killableInOneTurn
                ? `${c.shortTag}: ${c.row.killTradeRatio.toFixed(1)}:1`
                : `${c.shortTag}: kein Kill`
            )
            .join(' · ')
        : '';

    return { chosen, combinedRareShare: undefined, comparisonSummary };
  };

  // Säule 2: Anti-Horde & Skirmisher (20× T3 5+ Horde + 10× T3 4+ Skirmisher)
  const hordeGroup = pickPillarGroupBottleneck([
    { row: hordeRow, shortTag: 'T3 Horde' },
    { row: skirmishRow, shortTag: 'Skirmisher' },
  ]);
  const hordeCheck = formatPillarFromRow(
    hordeGroup.chosen?.row,
    'T3 Horde / Skirmisher',
    hordeGroup.combinedRareShare,
    hordeGroup.comparisonSummary
  );

  // Säule 3: Anti-Elite across T6 Terminators, T7 Custodes/Death Guard (W5 2+/4++), and T8 Custodes Termis (W6 2+/4++)
  const eliteGroup = pickPillarGroupBottleneck([
    { row: teqRow, shortTag: 'T6 Termi' },
    { row: eliteT7Row, shortTag: 'T7 Cust./DG' },
    { row: custodesTermT8Row, shortTag: 'T8 Cust. Termi' },
  ]);
  const teqCheck = formatPillarFromRow(
    eliteGroup.chosen?.row,
    'T6–T8 Elite (Termis / Custodes / Death Guard)',
    eliteGroup.combinedRareShare,
    eliteGroup.comparisonSummary
  );

  // Säule 4: Anti-Armor / Knights across T9 War Dog / Armiger, T11 Big Knight (W26 3+/5++), T12 Land Raider, and T12 Dominus Super-Heavy (W28)
  const heavyGroup = pickPillarGroupBottleneck([
    { row: wardogT9Row, shortTag: 'T9 War Dog' },
    { row: knightT11Row, shortTag: 'T11 Knight' },
    { row: t12Row, shortTag: 'T12 LR' },
    { row: knightRow, shortTag: 'T12 Dominus' },
  ]);
  const t12Check = formatPillarFromRow(
    heavyGroup.chosen?.row,
    'T9 War Dog / T11–T12 Panzer & Knights',
    heavyGroup.combinedRareShare,
    heavyGroup.comparisonSummary
  );

  const pillars: ListPillarCheck[] = [
    {
      id: 'scoring',
      category: 'own',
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
      category: 'target',
      title: `Anti-Horde & Skirm. (${hordeGroup.chosen?.shortTag ?? 'T3'})`,
      status: hordeCheck.status,
      statusLabel: hordeCheck.statusLabel,
      metricValue: hordeCheck.metric,
      detail: hordeCheck.detail,
      subMetrics: hordeCheck.subMetrics,
    },
    {
      id: 'anti_teq',
      category: 'target',
      title: `Anti-Elite (${eliteGroup.chosen?.shortTag ?? 'T6–T8 Termi / Cust. / DG'})`,
      status: teqCheck.status,
      statusLabel: teqCheck.statusLabel,
      metricValue: teqCheck.metric,
      detail: teqCheck.detail,
      subMetrics: teqCheck.subMetrics,
    },
    {
      id: 'anti_t12',
      category: 'target',
      title: `Anti-Armor / Knights (${heavyGroup.chosen?.shortTag ?? 'T9 War Dog / T12'})`,
      status: t12Check.status,
      statusLabel: t12Check.statusLabel,
      metricValue: t12Check.metric,
      detail: t12Check.detail,
      subMetrics: t12Check.subMetrics,
    },
    {
      id: 'primary',
      category: 'own',
      title: 'Primary-Haltbarkeit',
      status:
        (avgDur >= 2.35 && totalDurabilityEhp >= 4800 * Math.max(0.5, ptsLimit / 2000)) ||
        anvilBlocksCount >= 2
          ? 'covered'
          : avgDur >= 1.95 && totalDurabilityEhp >= 3800 * Math.max(0.5, ptsLimit / 2000)
          ? 'tight'
          : 'missing',
      statusLabel:
        (avgDur >= 2.35 && totalDurabilityEhp >= 4800 * Math.max(0.5, ptsLimit / 2000)) ||
        anvilBlocksCount >= 2
          ? 'Abgedeckt'
          : avgDur >= 1.95 && totalDurabilityEhp >= 3800 * Math.max(0.5, ptsLimit / 2000)
          ? 'Knapp'
          : 'Lücke',
      metricValue: `${avgDur.toFixed(2)}× Haltb./Pkt · ${Math.round(totalDurabilityEhp)} EHP`,
      detail: `${anvilBlocksCount} Anvil-Blöcke (${anvilPts} Pkt) · ${totalWounds} Wunden gegen das Offensiv-Meta.`,
    },
    (() => {
      const s = Math.max(0.5, ptsLimit / 2000);
      const ocGood = Math.round(58 * s);
      const ocTight = Math.round(45 * s);
      const ocP25 = Math.round(59 * s);
      const ocP75 = Math.round(92 * s);
      const isCovered = totalOC >= ocGood && maxUnitOC >= 8;
      const isTight = !isCovered && totalOC >= ocTight && maxUnitOC >= 6;
      const status: ListPillarCheck['status'] = isCovered
        ? 'covered'
        : isTight
        ? 'tight'
        : 'missing';
      const statusLabel = isCovered
        ? 'Abgedeckt'
        : isTight
        ? 'Knapp'
        : entries.length > 0 && maxUnitOC < 6
        ? 'Marker-Klau-Risiko'
        : 'Lücke';
      const detail =
        entries.length === 0
          ? 'Noch keine Einheiten in der Liste.'
          : maxUnitOC < 8
          ? `Anfällig für Marker-Klau: stärkster Trupp hat nur ${maxUnitOC} OC (Top-Cut: Max 10–20 OC).`
          : totalOC < ocGood
          ? `Gute Einzel-OC (Max ${maxUnitOC}), aber Gesamt-OC liegt unter dem Top-Cut-Korridor.`
          : `Stabile Marker-Kontrolle (${highOcUnitsCount} Trupps ≥ 8 OC · ${anvilOC} OC auf Anvils).`;
      return {
        id: 'oc_control' as const,
        category: 'own' as const,
        title: 'Marker-Kontrolle (OC)',
        status,
        statusLabel,
        metricValue: `${totalOC} OC · Max ${maxUnitOC}/Trupp`,
        detail,
        subMetrics:
          entries.length > 0
            ? `Top-Cut: ${ocP25}–${ocP75} OC · Anvil-OC: ${anvilOC}`
            : undefined,
      };
    })(),
  ];

  const avgMoveIn = totalPts > 0 ? moveWeightedSum / totalPts : 0;
  const metaEfficiencyPct = totalPts > 0 ? (metaTotalPtsPerTurn / totalPts) * 100 : 0;
  const combatPowerIndex = totalPts > 0 ? combatPowerWeightedSum / totalPts : 0;
  const ptsScale = Math.max(0.5, ptsLimit / 2000);

  const buildProfileAxis = (
    id: TournamentProfileAxis['id'],
    label: string,
    value: number,
    valueLabel: string,
    p10: number,
    p25: number,
    p50: number,
    p75: number,
    p90: number,
    benchmarkLabel: string
  ): TournamentProfileAxis => {
    const scaleMax = Math.max(p90 * 1.15, p75 * 1.25, 1e-6);
    const fillPct = entries.length > 0 ? Math.max(0, Math.min(100, (value / scaleMax) * 100)) : 0;
    const p25Pct = Math.max(0, Math.min(100, (p25 / scaleMax) * 100));
    const p75Pct = Math.max(0, Math.min(100, (p75 / scaleMax) * 100));
    let tier: TournamentProfileAxis['tier'];
    let tierLabel: string;
    if (entries.length === 0) {
      tier = 'low';
      tierLabel = '—';
    } else if (value >= p75) {
      tier = 'top';
      tierLabel = 'Top-Cut+';
    } else if (value >= p25) {
      tier = 'solid';
      tierLabel = value >= p50 ? 'Über Schnitt' : 'Turnier-Schnitt';
    } else if (value >= p10) {
      tier = 'tight';
      tierLabel = 'Knapp';
    } else {
      tier = 'low';
      tierLabel = 'Schwach';
    }
    return {
      id,
      label,
      valueLabel,
      benchmarkLabel,
      fillPct,
      p25Pct,
      p75Pct,
      tier,
      tierLabel,
    };
  };

  // Empirical 11th-Ed Top-Cut benchmarks (calibrated across 193 real Top-Cut lists)
  const profileAxes: TournamentProfileAxis[] = [
    buildProfileAxis(
      'combat_power',
      'Kampfkraft (Off × Dur)',
      combatPowerIndex,
      combatPowerIndex.toFixed(2),
      0.43,
      0.6,
      0.79,
      0.93,
      1.02,
      'Top-Cut: 0,60 – 0,93'
    ),
    buildProfileAxis(
      'offense',
      'Schadensdruck (1 Rd.)',
      metaEfficiencyPct,
      `${metaEfficiencyPct.toFixed(1)} %`,
      20.2,
      27.8,
      33.4,
      37.6,
      42.0,
      'Top-Cut: 28 – 38 %'
    ),
    buildProfileAxis(
      'anvil_mass',
      'Anvil-Masse (EHP)',
      totalDurabilityEhp,
      `${Math.round(totalDurabilityEhp)} Pkt`,
      4590 * ptsScale,
      5000 * ptsScale,
      5550 * ptsScale,
      6040 * ptsScale,
      6470 * ptsScale,
      `Top-Cut: ${Math.round(5000 * ptsScale)}–${Math.round(6040 * ptsScale)}`
    ),
    buildProfileAxis(
      'oc_control',
      'Marker-OC (Gesamt)',
      totalOC,
      `${totalOC} OC (Max ${maxUnitOC})`,
      50 * ptsScale,
      59 * ptsScale,
      73 * ptsScale,
      92 * ptsScale,
      122 * ptsScale,
      `Top-Cut: ${Math.round(59 * ptsScale)}–${Math.round(92 * ptsScale)} OC`
    ),
    buildProfileAxis(
      'mobility',
      'Tempo (Ø Bewegung)',
      avgMoveIn,
      `${avgMoveIn.toFixed(1)}"`,
      6.9,
      7.6,
      8.4,
      9.5,
      10.9,
      'Top-Cut: 7,6" – 9,5"'
    ),
    buildProfileAxis(
      'activations',
      'Aktivierungen',
      activations,
      `${activations} Einh.`,
      9 * ptsScale,
      10 * ptsScale,
      12 * ptsScale,
      14 * ptsScale,
      16 * ptsScale,
      `Top-Cut: ${Math.round(10 * ptsScale)}–${Math.round(14 * ptsScale)}`
    ),
  ];

  // Classify list tactical archetype cleanly from its strengths
  let archetypeTag = 'Noch keine Liste';
  let archetypeSummary = 'Füge Einheiten hinzu, um das Turnier-Profil deiner Liste zu sehen.';
  if (entries.length > 0) {
    const highAnvil = avgDur >= 2.85 || anvilBlocksCount >= 3;
    const highOff = metaEfficiencyPct >= 33.4;
    const highPower = combatPowerIndex >= 0.78;
    const highSpeed = avgMoveIn >= 9.0;
    const highMsu = activations >= Math.round(13 * ptsScale);

    if (highAnvil && highPower) {
      archetypeTag = 'Elite-Anvil / Stat-Check';
      archetypeSummary = `${anvilBlocksCount} Anvil-Blöcke (${Math.round(totalDurabilityEhp)} EHP) mit starker Kampfkraft – gewinnt über Standfestigkeit und Mehr-Runden-Druck.`;
    } else if (highOff && !highAnvil && (highSpeed || highMsu)) {
      archetypeTag = 'Offensiv / Trading-MSU';
      archetypeSummary = `Hoher 1-Runden-Schaden (${metaEfficiencyPct.toFixed(1)} %) mit ${activations} Aktivierungen – gewinnt über Tempo, Winkel und gezielte Trades.`;
    } else if (highOff && highAnvil) {
      archetypeTag = 'Allrounder (Hammer + Anvil)';
      archetypeSummary = `Ausgewogene Turnier-Substanz aus ${hammerCount} Hammern und ${anvilBlocksCount} Anvil-Blöcken.`;
    } else if (highAnvil) {
      archetypeTag = 'Primary-Anvil / Tank-Liste';
      archetypeSummary = `Sehr zähe Linie (${avgDur.toFixed(2)}× Haltb./Pkt), gewinnt über Board-Kontrolle und Überleben – auf genug Durchschlag gegen Kernziele achten.`;
    } else if (highOff || highPower) {
      archetypeTag = 'Schlagkräftige Druck-Liste';
      archetypeSummary = `Guter Output (${metaEfficiencyPct.toFixed(1)} % / Rd.), aber moderates EHP – saubere Positionierung ist entscheidend.`;
    } else {
      archetypeTag = 'Unter Turnier-Schnitt';
      archetypeSummary = `Sowohl Offensiv-Druck als auch Haltbarkeit liegen ungebufft unter dem Top-Cut-Schnitt (Detachment-/Stratagem-Buffs ggf. per ⚡ prüfen).`;
    }
  }

  const tournamentProfile: TournamentListProfile = {
    archetypeTag,
    archetypeSummary,
    axes: profileAxes,
  };

  return {
    totalPts,
    ptsLimit,
    overLimitPts: Math.max(0, totalPts - ptsLimit),
    activations,
    totalModels,
    totalWounds,
    totalOC,
    maxUnitOC,
    highOcUnitsCount,
    anvilOC,
    avgMoveIn,
    utilityUnitsCount,
    utilityPts,
    metaRangedPtsPerTurn,
    metaMeleePtsPerTurn,
    metaTotalPtsPerTurn,
    metaEfficiencyPct,
    globalMetaTotalPtsPerTurn,
    globalMetaEfficiencyPct: totalPts > 0 ? (globalMetaTotalPtsPerTurn / totalPts) * 100 : 0,
    benchmarkFitPct,
    globalMetaFitPct,
    isCustomBenchmark,
    totalDurabilityEhp,
    avgDurabilityPerPt: avgDur,
    combatPowerIndex,
    anvilBlocksCount,
    anvilPts,
    hammerCount,
    tournamentProfile,
    archetypeOutputs,
    defenseBuckets,
    pillars,
    unitRows,
  };
}

/**
 * Smooth 0..1 readiness score for an archetype row based on its 1-turn Kill-Package
 * AND durable-brick overkill awareness (1 tough Anvil brick wiping a small target is NOT a failed trade).
 */
export function computeArchetypeReadinessScore(row: ListArchetypeOutputRow): number {
  if (!row.killableInOneTurn) {
    const frac =
      row.archetype.models <= 1
        ? row.killPackageWounds / Math.max(1, row.targetTotalWounds)
        : row.killPackageModels / Math.max(1, row.archetype.models);
    return Math.max(0, Math.min(0.25, frac * 0.25));
  }
  if (row.isDurableOverkill) {
    return row.coverageStatus === 'strong' ? 0.92 : 0.76;
  }
  const tr = row.killTradeRatio;
  if (tr <= 1.85) return 1.0;
  if (tr <= 2.55) {
    // 1.85 -> 0.88, 2.55 -> 0.60
    return 0.88 - ((tr - 1.85) / 0.7) * 0.28;
  }
  // 2.55 -> 0.50, 4.00+ -> 0.15
  const clamped = Math.min(4.0, tr);
  return 0.5 - ((clamped - 2.55) / 1.45) * 0.35;
}

/**
 * Compares the evaluated army list against a selected set of tournaments (or Global Meta),
 * breaking down real tournament opponent lists by how well this list matches their unit composition.
 */
export function computeTournamentFieldComparison(
  evaluation: ListCheckEvaluation,
  selectedEventIds: string[],
  events: TournamentEvent[],
  participants: TournamentParticipant[],
  lists: ArmyList[],
  listUnits: ListUnit[],
  factions: Faction[],
  allDatasheets: DatasheetFull[],
  archetypes: TargetArchetype[]
): ListBenchmarkComparison {
  const isCustomTournament = selectedEventIds.length > 0;
  const selectedSet = new Set(selectedEventIds);
  const scopedEvents = isCustomTournament
    ? events.filter((e) => selectedSet.has(e.id))
    : events;
  const eventMap = new Map(events.map((e) => [e.id, e]));
  const factionNameMap = new Map(factions.map((f) => [f.id, f.name]));
  const dsMap = new Map(allDatasheets.map((d) => [d.id, d]));

  const scopedLists = isCustomTournament
    ? lists.filter((l) => selectedSet.has(l.event_id))
    : lists;
  const scopedListIds = new Set(scopedLists.map((l) => l.id));

  const label = !isCustomTournament
    ? `Gesamt-Meta (${events.length} Turniere)`
    : scopedEvents.length === 1
    ? scopedEvents[0].name.trim()
    : `${scopedEvents.length} ausgewählte Turniere`;

  const scoreByArch = new Map<string, number>();
  const tradeByArch = new Map<string, number>();
  const labelByArch = new Map<string, string>();
  for (const r of evaluation.archetypeOutputs) {
    scoreByArch.set(r.archetype.id, computeArchetypeReadinessScore(r));
    tradeByArch.set(r.archetype.id, r.killableInOneTurn ? Math.min(4.0, r.killTradeRatio) : 4.0);
    labelByArch.set(r.archetype.id, r.archetype.label.replace(/\s*\([^)]*\)/g, ''));
  }

  const topArchetypes = [...evaluation.archetypeOutputs]
    .sort((a, b) => b.metaWeight - a.metaWeight)
    .slice(0, 4)
    .map((r) => ({
      id: r.archetype.id,
      label: r.archetype.label.replace(/\s*\([^)]*\)/g, ''),
      share: r.metaWeight,
      globalShare: r.globalMetaWeight,
      delta: r.metaWeight - r.globalMetaWeight,
    }));

  const rareArchetypes = evaluation.archetypeOutputs
    .filter((r) => r.metaWeight < 0.025)
    .sort((a, b) => a.metaWeight - b.metaWeight)
    .map((r) => ({
      id: r.archetype.id,
      label: r.archetype.label.replace(/\s*\([^)]*\)/g, ''),
      share: r.metaWeight,
    }));

  // Faction breakdown in selected benchmark
  const factionCounts = new Map<string, number>();
  for (const l of scopedLists) {
    const fLabel = getEffectiveFaction(l.faction_id, l.sub_faction, factionNameMap).label;
    factionCounts.set(fLabel, (factionCounts.get(fLabel) ?? 0) + 1);
  }
  const totalScopedLists = Math.max(1, scopedLists.length);
  const factionBreakdown = Array.from(factionCounts.entries())
    .map(([lbl, count]) => ({ label: lbl, count, share: count / totalScopedLists }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'de'));

  // Group list_units by list_id for scoped lists
  const unitsByList = new Map<string, ListUnit[]>();
  for (const lu of listUnits) {
    if (!scopedListIds.has(lu.list_id)) continue;
    const arr = unitsByList.get(lu.list_id);
    if (arr) arr.push(lu);
    else unitsByList.set(lu.list_id, [lu]);
  }

  const partMap = new Map<string, TournamentParticipant>();
  for (const p of participants) {
    if (isCustomTournament && !selectedSet.has(p.event_id)) continue;
    partMap.set(`${p.event_id}|${p.player_hash}`, p);
  }

  // Evaluate our list against EVERY real parsed list in the selected benchmark
  const opponentMatchups: TournamentOpponentMatchupRow[] = [];
  let favorableListsCount = 0;
  let evenListsCount = 0;
  let toughListsCount = 0;

  if (evaluation.unitRows.length > 0) {
    for (const l of scopedLists) {
      const lus = unitsByList.get(l.id);
      if (!lus || lus.length === 0) continue;

      const ptsByArch = new Map<string, number>();
      let listTotalPts = 0;
      for (const lu of lus) {
        const ds = dsMap.get(lu.datasheet_id);
        if (!ds) continue;
        const archId = matchDatasheetToArchetypeId(ds, archetypes);
        const pts = Math.max(1, lu.pts);
        ptsByArch.set(archId, (ptsByArch.get(archId) ?? 0) + pts);
        listTotalPts += pts;
      }
      if (listTotalPts <= 0) continue;

      let weightedScore = 0;
      let weightedTrade = 0;
      let topArchId = '';
      let topArchPts = 0;

      for (const [archId, pts] of ptsByArch.entries()) {
        const share = pts / listTotalPts;
        weightedScore += share * (scoreByArch.get(archId) ?? 0);
        weightedTrade += share * (tradeByArch.get(archId) ?? 4.0);
        if (pts > topArchPts) {
          topArchPts = pts;
          topArchId = archId;
        }
      }

      const fieldCoveragePct = weightedScore * 100;
      const verdict: 'favorable' | 'even' | 'tough' =
        fieldCoveragePct >= 75 ? 'favorable' : fieldCoveragePct >= 55 ? 'even' : 'tough';

      if (verdict === 'favorable') favorableListsCount++;
      else if (verdict === 'even') evenListsCount++;
      else toughListsCount++;

      // Only keep detailed per-list rows in memory when custom tournament(s) selected
      if (isCustomTournament) {
        const part = partMap.get(`${l.event_id}|${l.player_hash}`);
        const ev = eventMap.get(l.event_id);
        const placement = part && part.placement > 0 ? part.placement : null;
        const recordLabel = part
          ? part.draws > 0
            ? `${part.wins}-${part.losses}-${part.draws}`
            : `${part.wins}-${part.losses}`
          : '—';
        opponentMatchups.push({
          listId: l.id,
          eventId: l.event_id,
          eventName: ev?.name.trim() ?? l.event_id,
          factionLabel: getEffectiveFaction(l.faction_id, l.sub_faction, factionNameMap).label,
          placement,
          recordLabel,
          topCut: Boolean(part?.top_cut),
          weightedTradeRatio: weightedTrade,
          fieldCoveragePct,
          verdict,
          topTargetArchLabel: labelByArch.get(topArchId) ?? topArchId,
          topTargetShare: topArchPts / listTotalPts,
        });
      }
    }
  }

  opponentMatchups.sort((a, b) => {
    const evDiff = a.eventName.localeCompare(b.eventName, 'de');
    if (evDiff !== 0) return evDiff;
    const pa = a.placement ?? Number.MAX_SAFE_INTEGER;
    const pb = b.placement ?? Number.MAX_SAFE_INTEGER;
    if (pa !== pb) return pa - pb;
    return b.fieldCoveragePct - a.fieldCoveragePct;
  });

  return {
    isCustomTournament,
    label,
    eventsCount: scopedEvents.length,
    listsCount: scopedLists.length,
    benchmarkFitPct: evaluation.benchmarkFitPct,
    globalMetaFitPct: evaluation.globalMetaFitPct,
    fitDeltaPct: evaluation.benchmarkFitPct - evaluation.globalMetaFitPct,
    benchmarkEffPct: evaluation.metaEfficiencyPct,
    globalMetaEffPct: evaluation.globalMetaEfficiencyPct,
    effDeltaPct: evaluation.metaEfficiencyPct - evaluation.globalMetaEfficiencyPct,
    topArchetypes,
    rareArchetypes,
    favorableListsCount,
    evenListsCount,
    toughListsCount,
    opponentMatchups,
    factionBreakdown,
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

export interface DirectListMatchupResult {
  coveragePct: number;
  weightedTradeRatio: number;
  verdict: 'favorable' | 'even' | 'tough';
  verdictLabel: string;
  easiestTargetLabel: string;
  easiestTradeRatio: number;
  hardestTargetLabel: string;
  hardestTradeRatio: number;
  hardestKillable: boolean;
}

/**
 * Reconstructs DraftListEntry[] from stored tournament list_units + list_attachments
 * so any tournament list can be evaluated or compared 1:1 with the user's list.
 */
export function buildDraftEntriesFromTournamentList(
  listId: string,
  allDatasheets: DatasheetFull[],
  listUnits: ListUnit[],
  listAttachments: ListAttachment[]
): DraftListEntry[] {
  const dsMap = new Map(allDatasheets.map((d) => [d.id, d]));
  const lus = listUnits.filter((lu) => lu.list_id === listId);
  if (lus.length === 0) return [];

  const rawUnits = lus
    .map((lu) => ({
      ds: dsMap.get(lu.datasheet_id),
      lu,
      used: false,
    }))
    .filter((x): x is { ds: DatasheetFull; lu: ListUnit; used: boolean } => Boolean(x.ds));

  const atts = listAttachments.filter((att) => att.list_id === listId);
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
        uid: `cmp-${listId}-${uidSeq++}`,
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
        uid: `cmp-${listId}-${uidSeq++}`,
        datasheetId: item.ds.id,
        unitSize,
        quantity: 1,
        leaderId: null,
      };
      grouped.set(key, entry);
      entries.push(entry);
    }
  }

  return entries;
}

/**
 * Computes how well attackerEval cracks defenderEval's actual defensive unit composition.
 */
export function computeDirectListMatchup(
  attackerEval: ListCheckEvaluation,
  defenderEval: ListCheckEvaluation
): DirectListMatchupResult | null {
  if (attackerEval.unitRows.length === 0 || defenderEval.defenseBuckets.length === 0) {
    return null;
  }
  const activeBuckets = defenderEval.defenseBuckets.filter((b) => b.ownPts > 0);
  const totalDefPts = activeBuckets.reduce((s, b) => s + b.ownPts, 0);
  if (totalDefPts <= 0) return null;

  const rowByArch = new Map(attackerEval.archetypeOutputs.map((r) => [r.archetype.id, r]));

  let weightedScore = 0;
  let weightedTrade = 0;
  let easiestTargetLabel = '';
  let easiestTradeRatio = Number.POSITIVE_INFINITY;
  let hardestTargetLabel = '';
  let hardestTradeRatio = -1;
  let hardestKillable = true;

  for (const b of activeBuckets) {
    const share = b.ownPts / totalDefPts;
    const row = rowByArch.get(b.archetype.id);
    const score = row ? computeArchetypeReadinessScore(row) : 0;
    const trade = row && row.killableInOneTurn ? Math.min(4.0, row.killTradeRatio) : 4.0;
    const shortLabel = b.archetype.label.replace(/\s*\([^)]*\)/g, '');

    weightedScore += share * score;
    weightedTrade += share * trade;

    if (row && row.killableInOneTurn && row.killTradeRatio < easiestTradeRatio) {
      easiestTradeRatio = row.killTradeRatio;
      easiestTargetLabel = shortLabel;
    }
    const hardRank = row && row.killableInOneTurn ? row.killTradeRatio : 99;
    if (hardRank > hardestTradeRatio) {
      hardestTradeRatio = hardRank;
      hardestTargetLabel = shortLabel;
      hardestKillable = Boolean(row?.killableInOneTurn);
    }
  }

  const coveragePct = weightedScore * 100;
  const verdict: 'favorable' | 'even' | 'tough' =
    coveragePct >= 75 ? 'favorable' : coveragePct >= 55 ? 'even' : 'tough';
  const verdictLabel =
    verdict === 'favorable' ? 'Passend' : verdict === 'even' ? 'Ausgeglichen' : 'Schwer';

  return {
    coveragePct,
    weightedTradeRatio: weightedTrade,
    verdict,
    verdictLabel,
    easiestTargetLabel: easiestTargetLabel || '—',
    easiestTradeRatio: Number.isFinite(easiestTradeRatio) ? easiestTradeRatio : 0,
    hardestTargetLabel: hardestTargetLabel || '—',
    hardestTradeRatio: hardestKillable ? hardestTradeRatio : 0,
    hardestKillable,
  };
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
