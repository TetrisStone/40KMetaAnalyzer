import { CombatContext, Modifiers, WeaponProfile } from '../engine/crunch';
import { RulesConfig } from '../engine/rules';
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

export interface DraftListEntry {
  uid: string;
  datasheetId: string;
  unitSize: number;
  quantity: number;
  variantLabel?: string;
  leaderId?: string | null;
}

export interface ListArchetypeOutputRow {
  archetype: TargetArchetype;
  metaWeight: number;
  rangedPtsKilled: number;
  meleePtsKilled: number;
  totalPtsKilled: number;
  expectedModelsKilled: number;
  expectedUnitsWiped: number; // totalPtsKilled / (arch.pts_per_model * arch.models)
  topContributors: Array<{
    uid: string;
    name: string;
    ptsKilled: number;
    rangedPts: number;
    meleePts: number;
  }>;
  coverageStatus: 'strong' | 'solid' | 'gap';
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
  vsTeqPts: number; // vs T6/W3/2+ 4++
  vsT12Pts: number; // vs T12/W16/2+ Land Raider (fallback superheavy_t12)
  durabilityPtsToKill: number; // total across quantity
  durabilityPerPt: number;
  defArchetypeId: string;
  primaryRole: string;
  hasUtilityKeyword: boolean;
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
  utilityUnitsCount: number; // units <= 100 pts or with Scout/Infiltrators/Deep Strike/Lone Operative
  utilityPts: number;
  metaRangedPtsPerTurn: number;
  metaMeleePtsPerTurn: number;
  metaTotalPtsPerTurn: number;
  metaEfficiencyPct: number; // metaTotalPtsPerTurn / totalPts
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
    (variantLabel ? variants.find((v) => v.variantLabel === variantLabel) : undefined) ?? variants[0];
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

/**
 * Evaluates a user-built army list across all target archetypes (ranged & melee),
 * computes meta-weighted offense & durability, defensive profile distribution,
 * and checks the 5 competitive list-building pillars.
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
  ptsLimit = 2000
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

  const archAccum = new Map<
    string,
    {
      rangedPts: number;
      meleePts: number;
      modelsKilled: number;
      contributors: Array<{
        uid: string;
        name: string;
        ptsKilled: number;
        rangedPts: number;
        meleePts: number;
      }>;
    }
  >();
  for (const a of archetypes) {
    archAccum.set(a.id, { rangedPts: 0, meleePts: 0, modelsKilled: 0, contributors: [] });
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
    const bgEffects = getActiveAbilityEffects(ds, abilityMode);

    const leaderDs = entry.leaderId ? dsMap.get(entry.leaderId) ?? null : null;
    let leaderPts = 0;
    let leaderRanged: WeaponProfile[] = [];
    let leaderMelee: WeaponProfile[] = [];
    let leaderEffects = leaderDs ? getActiveAbilityEffects(leaderDs, abilityMode) : [];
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
      mods,
      ctx,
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
      mods,
      ctx,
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

    let unitMetaRanged = 0;
    let unitMetaMelee = 0;
    let vsTeqPts = 0;
    let vsT12Pts = 0;
    let vsHordePts = 0;

    const displayName = leaderDs ? `${ds.name} + ${leaderDs.name}` : ds.name;

    for (let i = 0; i < archetypes.length; i++) {
      const arch = archetypes[i];
      const w = metaWeights[arch.id] ?? 1 / Math.max(1, archetypes.length);
      const rRes = rangedEval[i].result;
      const mRes = meleeEval[i].result;
      const rPts = rRes.expectedPtsKilled * qty;
      const mPts = mRes.expectedPtsKilled * qty;
      const totPts = rPts + mPts;

      unitMetaRanged += rPts * w;
      unitMetaMelee += mPts * w;

      if (arch.id === teqArch?.id) vsTeqPts = totPts;
      if (arch.id === t12Arch?.id) vsT12Pts = totPts;
      if (arch.id === 'horde_t3' || arch.id === 'skirmish_t3') vsHordePts = Math.max(vsHordePts, totPts);

      const acc = archAccum.get(arch.id)!;
      acc.rangedPts += rPts;
      acc.meleePts += mPts;
      acc.modelsKilled += (rRes.expectedModelsKilled + mRes.expectedModelsKilled) * qty;
      if (totPts >= 12) {
        acc.contributors.push({
          uid: entry.uid,
          name: qty > 1 ? `${qty}× ${displayName}` : displayName,
          ptsKilled: totPts,
          rangedPts: rPts,
          meleePts: mPts,
        });
      }
    }

    // Durability (weighted across all reference meta attackers)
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

    // Models, Wounds, OC, Move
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

    const unitMetaTotal = unitMetaRanged + unitMetaMelee;
    const eff = entryTotalPts > 0 ? unitMetaTotal / entryTotalPts : 0;

    // Determine clear primary role label
    let primaryRole = 'Allrounder';
    if (vsT12Pts >= entryTotalPts * 0.48 && vsT12Pts >= vsTeqPts * 1.1) {
      primaryRole = 'Anti-T12 / Panzer';
    } else if (vsTeqPts >= entryTotalPts * 0.42 && vsTeqPts >= vsHordePts * 0.65) {
      primaryRole = 'Anti-T6 / Elite';
    } else if (vsHordePts >= entryTotalPts * 0.58 && vsHordePts > vsTeqPts * 1.5) {
      primaryRole = 'Anti-Horde / Clear';
    } else if (dur.durabilityPerPt >= 3.8 && unitOcCount >= 4) {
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
      vsTeqPts,
      vsT12Pts,
      durabilityPtsToKill: entryDurEhp,
      durabilityPerPt: dur.durabilityPerPt,
      defArchetypeId: defArchId,
      primaryRole,
      hasUtilityKeyword: isUtility,
    });

    totalPts += entryTotalPts;
    activations += qty;
    totalModels += unitModelsCount * qty;
    totalWounds += unitWoundsCount * qty;
    totalOC += unitOcCount * qty;
    moveWeightedSum += moveIn * entryTotalPts;
    metaRangedPtsPerTurn += unitMetaRanged;
    metaMeleePtsPerTurn += unitMetaMelee;
    totalDurabilityEhp += entryDurEhp;
  }

  const metaTotalPtsPerTurn = metaRangedPtsPerTurn + metaMeleePtsPerTurn;
  const scaleFactor = totalPts > 0 ? Math.max(0.5, totalPts / ptsLimit) : 1;

  // Build archetype output rows
  const archetypeOutputs: ListArchetypeOutputRow[] = archetypes.map((arch) => {
    const acc = archAccum.get(arch.id)!;
    const totalOut = acc.rangedPts + acc.meleePts;
    const unitPts = Math.max(1, arch.pts_per_model * arch.models);
    const unitsWiped = totalOut / unitPts;

    // Thresholds scaled to list size (for a 2000-pt list, killing >= 650 pts vs an archetype is strong, 400..650 solid, < 400 gap)
    const strongThr = 620 * scaleFactor;
    const solidThr = 380 * scaleFactor;
    const coverageStatus: 'strong' | 'solid' | 'gap' =
      totalOut >= strongThr ? 'strong' : totalOut >= solidThr ? 'solid' : 'gap';

    return {
      archetype: arch,
      metaWeight: metaWeights[arch.id] ?? 0,
      rangedPtsKilled: acc.rangedPts,
      meleePtsKilled: acc.meleePts,
      totalPtsKilled: totalOut,
      expectedModelsKilled: acc.modelsKilled,
      expectedUnitsWiped: unitsWiped,
      topContributors: acc.contributors
        .sort((a, b) => b.ptsKilled - a.ptsKilled)
        .slice(0, 3),
      coverageStatus,
    };
  });

  // Build own defensive profile distribution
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

  // Build 5-Pillar Diagnostics (grounded strictly in real measured metrics)
  const hordeRow = archetypeOutputs.find((r) => r.archetype.id === 'horde_t3');
  const skirmishRow = archetypeOutputs.find((r) => r.archetype.id === 'skirmish_t3');
  const hordeOut = Math.max(hordeRow?.totalPtsKilled ?? 0, skirmishRow?.totalPtsKilled ?? 0);

  const teqRow = archetypeOutputs.find((r) => r.archetype.id === teqArch?.id);
  const teqOut = teqRow?.totalPtsKilled ?? 0;
  const teqKills = teqRow?.expectedModelsKilled ?? 0;

  const t12Row = archetypeOutputs.find((r) => r.archetype.id === t12Arch?.id);
  const knightRow = archetypeOutputs.find((r) => r.archetype.id === 'superheavy_t12');
  const t12Out = t12Row?.totalPtsKilled ?? knightRow?.totalPtsKilled ?? 0;
  const t12Units = t12Row?.expectedUnitsWiped ?? knightRow?.expectedUnitsWiped ?? 0;

  const avgDur = totalPts > 0 ? totalDurabilityEhp / totalPts : 0;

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
      title: 'Anti-Horde / Skirmisher (T3 / W1)',
      status: hordeOut >= 650 * scaleFactor ? 'covered' : hordeOut >= 420 * scaleFactor ? 'tight' : 'missing',
      statusLabel:
        hordeOut >= 650 * scaleFactor ? 'Abgedeckt' : hordeOut >= 420 * scaleFactor ? 'Knapp' : 'Lücke',
      metricValue: `${Math.round(hordeOut)} Pkt / Runde`,
      detail: `Erwarteter Output gegen T3/W1-Masse (FK ${Math.round(
        Math.max(hordeRow?.rangedPtsKilled ?? 0, skirmishRow?.rangedPtsKilled ?? 0)
      )} / NK ${Math.round(
        Math.max(hordeRow?.meleePtsKilled ?? 0, skirmishRow?.meleePtsKilled ?? 0)
      )} Pkt).`,
    },
    {
      id: 'anti_teq',
      title: 'Anti-Terminator / Elite (T6 / W3 / 2+ 4++)',
      status: teqOut >= 460 * scaleFactor ? 'covered' : teqOut >= 280 * scaleFactor ? 'tight' : 'missing',
      statusLabel:
        teqOut >= 460 * scaleFactor ? 'Abgedeckt' : teqOut >= 280 * scaleFactor ? 'Knapp' : 'Lücke',
      metricValue: `${Math.round(teqOut)} Pkt (${teqKills.toFixed(1)} Modelle)`,
      detail: `Stärkstes Defensiv-Segment im Meta (~18 % Anteil). FK ${Math.round(
        teqRow?.rangedPtsKilled ?? 0
      )} / NK ${Math.round(teqRow?.meleePtsKilled ?? 0)} Pkt Output.`,
    },
    {
      id: 'anti_t12',
      title: 'Anti-Heavy / T12 (Land Raider & Knights)',
      status: t12Out >= 480 * scaleFactor ? 'covered' : t12Out >= 300 * scaleFactor ? 'tight' : 'missing',
      statusLabel:
        t12Out >= 480 * scaleFactor ? 'Abgedeckt' : t12Out >= 300 * scaleFactor ? 'Knapp' : 'Lücke',
      metricValue: `${Math.round(t12Out)} Pkt (${t12Units.toFixed(1)}× T12/Rd)`,
      detail: `Wichtig gegen T12 Land Raider, Tyrannofex & Knights. FK ${Math.round(
        t12Row?.rangedPtsKilled ?? 0
      )} / NK ${Math.round(t12Row?.meleePtsKilled ?? 0)} Pkt Output.`,
    },
    {
      id: 'primary',
      title: 'Primary-Haltbarkeit & OC',
      status:
        avgDur >= 2.75 && totalOC >= 42
          ? 'covered'
          : avgDur >= 2.15 && totalOC >= 28
          ? 'tight'
          : 'missing',
      statusLabel:
        avgDur >= 2.75 && totalOC >= 42
          ? 'Abgedeckt'
          : avgDur >= 2.15 && totalOC >= 28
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

  // Group games by event+player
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

  // Group list_units and list_attachments by list_id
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

    // Reconstruct DraftListEntry[] consuming attached leaders cleanly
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

    // 1. Pair attached leaders with bodyguards first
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

    // 2. Group remaining standalone units by (datasheetId, unitSize)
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
