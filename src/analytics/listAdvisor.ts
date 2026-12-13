import { CombatContext, Modifiers } from '../engine/crunch';
import { RulesConfig } from '../engine/rules';
import { formatInvShort } from '../lib/invFormat';
import {
  ArmyList,
  DatasheetFull,
  ListUnit,
  TargetArchetype,
} from '../types/domain';
import {
  AbilityMode,
  combineCrunchResults,
  computeMetaArchetypeWeights,
  computeUnitDurability,
  evaluateUnitAcrossArchetypes,
  getActiveAbilityEffects,
  getDatasheetSubFaction,
  matchDatasheetToArchetypeId,
  resolveUnitLoadout,
} from './mathhammer';
import {
  DraftListEntry,
  ListCheckEvaluation,
  ListCheckPhaseMode,
} from './listCheck';

export type AdvisorRoleId =
  | 'all'
  | 'gap'
  | 'anti_tank'
  | 'anti_elite'
  | 'anti_horde'
  | 'anvil'
  | 'screen_scorer'
  | 'obj_stealer'
  | 'efficient';

export interface AdvisorRoleMeta {
  id: AdvisorRoleId;
  label: string;
  shortLabel: string;
  description: string;
  criteriaHint: string;
}

export const ADVISOR_ROLES: AdvisorRoleMeta[] = [
  {
    id: 'all',
    label: 'Alle (Katalog)',
    shortLabel: 'Alle',
    description: 'Alphabetischer Gesamtkatalog der gewählten Fraktion.',
    criteriaHint: 'Alle verfügbaren Einheiten',
  },
  {
    id: 'gap',
    label: 'Lücken füllen',
    shortLabel: 'Lücken',
    description: 'Automatische Empfehlungen für offene oder knappe Säulen deiner aktuellen Liste.',
    criteriaHint: 'Basierend auf deinem 6-Säulen-Check',
  },
  {
    id: 'anti_tank',
    label: 'Anti-Tank / Heavy',
    shortLabel: 'Anti-Tank',
    description: 'Hoher Schaden & Effizienz gegen T10–T12 Panzer, Monster und Knights.',
    criteriaHint: 'Mind. 3,5 W vs. T12 oder 5,5 W vs. T10',
  },
  {
    id: 'anti_elite',
    label: 'Anti-Elite / Termis',
    shortLabel: 'Anti-Elite',
    description: 'Zuverlässige Antworten auf T6/W3/2+ 4++ Terminatoren und T5/W2 Marines.',
    criteriaHint: 'Hohe Kills & Effizienz gegen T6 W3 / T5 W2',
  },
  {
    id: 'anti_horde',
    label: 'Anti-Horde / Clear',
    shortLabel: 'Anti-Horde',
    description: 'Hohes Attacken-Volumen zum Abräumen von T3/W1 Screens und Massen.',
    criteriaHint: 'Mind. 5 ausgeschaltete T3/W1-Modelle pro Aktivierung',
  },
  {
    id: 'anvil',
    label: 'Anvil / Primary-Halter',
    shortLabel: 'Anvil',
    description: 'Echte, schwer knackbare Primary-Blocker mit hoher absoluter Haltbarkeit & Anti-Meta-Profil (keine fragilen Scouts).',
    criteriaHint: 'Mind. 320 Pkt EHP · ≥ 10 W · ≥ 3 OC · T5+/2+/4++',
  },
  {
    id: 'screen_scorer',
    label: 'Screen & Scorer',
    shortLabel: 'Screen/Scorer',
    description: 'Günstige Utility-Trupps, Action-Monkeys, Lone Operatives & Board-Control-Screens.',
    criteriaHint: '≤ 115 Pkt · Infiltrators / Scouts / Lone Op / Deep Strike / günstiger Footprint',
  },
  {
    id: 'obj_stealer',
    label: 'Objective-Stealer',
    shortLabel: 'Obj-Stealer',
    description: 'Schnelle Einheiten mit hohem OC, um gegnerische Missionsziele zu übernehmen.',
    criteriaHint: 'Hohe Bewegung (≥ 9" oder Fly/Deep Strike) + mind. 4 OC',
  },
  {
    id: 'efficient',
    label: 'Punkte-Effizienz',
    shortLabel: 'Effizienz',
    description: 'Beste Preis-Leistungs-Allrounder aus Meta-Schaden und Haltbarkeit pro Punkt.',
    criteriaHint: 'Kombi aus Meta-Schaden-Effizienz × Haltbarkeit/Pkt',
  },
];

export interface CatalogVariantSnapshot {
  datasheet: DatasheetFull;
  subFaction: string;
  unitSize: number;
  pts: number;
  models: number;
  totalWounds: number;
  totalOC: number;
  ocPer100Pts: number;
  moveIn: number;
  t: number;
  sv: number;
  inv: number | null;
  w: number;
  fnp: number | null;
  damageReduction: number;
  hasKnownLoadout: boolean;
  isCharacter: boolean;
  isAttachedLeaderOnly: boolean;
  hasInfiltrator: boolean;
  hasScout: boolean;
  hasDeepStrike: boolean;
  hasLoneOp: boolean;
  hasStealth: boolean;
  hasFly: boolean;
  isDedicatedTransport: boolean;
  // Offense metrics
  metaEfficiency: number;
  metaPtsKilled: number;
  vsHordeModels: number;
  vsHordeEff: number;
  vsMeqModels: number;
  vsMeqEff: number;
  vsTeqModels: number;
  vsTeqEff: number;
  vsT10Wounds: number;
  vsT10Eff: number;
  vsT12Wounds: number;
  vsT12Eff: number;
  // Defense & Meta-Fit metrics
  durabilityPtsToKill: number;
  durabilityPerPt: number;
  defArchetypeId: string;
  defArchetypeLabel: string;
  defArchetypeMetaShare: number;
  metaDefenseFit: number; // 0..1 higher = enemy meta weapons bounce off / rare profile
  metaUsageRate: number; // 0..1 tournament usage in active faction
}

export interface RoleRecommendation {
  datasheet: DatasheetFull;
  subFaction: string;
  recommendedUnitSize: number;
  pts: number;
  roleId: Exclude<AdvisorRoleId, 'all' | 'gap'>;
  gapLabel?: string; // e.g. "Schließt Lücke: Anti-Heavy (T12)"
  score: number; // 0..100 relative fit within role
  tier: 'top' | 'strong' | 'option';
  headlineMetric: string; // e.g. "9,4 W vs. T12" or "780 EHP · 4,4×"
  reasons: string[]; // 2–3 concrete, plain-German reasons why recommended
  metaUsageRate: number;
  snapshot: CatalogVariantSnapshot;
}

function hasTextMatch(ds: DatasheetFull, needle: string): boolean {
  const n = needle.toLowerCase();
  return (
    ds.keywords.some((k) => k.toLowerCase().includes(n)) ||
    ds.abilities.some((a) => a.name.toLowerCase().includes(n))
  );
}

/**
 * Computes how favorable a unit's defensive profile is against the current offensive meta.
 * Higher = enemy meta weapons (~40% D1, ~32% D2, ~19% D3/Anti-T6, only ~6.6% pure Anti-T12)
 * are inefficient against this unit, or the defensive archetype itself is rare in tournament lists.
 */
function computeMetaDefenseFit(
  t: number,
  sv: number,
  inv: number | null,
  w: number,
  models: number,
  fnp: number | null,
  damageReduction: number,
  defArchetypeId: string,
  defArchetypeMetaShare: number
): number {
  let fit = 0.25;

  // Anti-T12 / Heavy Armor asymmetry (least represented offensive profile in the 11th Ed meta)
  if (t >= 12) {
    fit += 0.42;
  } else if (t >= 11) {
    fit += 0.32;
  } else if (t >= 10) {
    fit += 0.22;
  } else if (t >= 6 && sv <= 2 && inv !== null && inv <= 4) {
    fit += 0.16;
  } else if (t >= 5 && sv <= 3 && inv !== null && inv <= 4) {
    fit += 0.12;
  }

  // Damage breakpoint disruption (W4 ruins D3 Anti-Terminator efficiency; −1D ruins D2/D3)
  if (w === 4 && models >= 2) {
    fit += 0.18;
  } else if (w === 3 && t >= 6 && sv <= 2) {
    fit += 0.08;
  }
  if (damageReduction > 0) {
    fit += 0.20;
  }
  if (fnp !== null && fnp <= 5) {
    fit += fnp <= 4 ? 0.16 : 0.10;
  }
  if (sv <= 2 && t >= 10) {
    fit += 0.08;
  }

  // Rarity bonus: profiles underrepresented in the meta catch opponents under-teched
  if (defArchetypeMetaShare > 0 && defArchetypeMetaShare < 0.06) {
    fit += 0.12;
  } else if (defArchetypeMetaShare > 0 && defArchetypeMetaShare < 0.09) {
    fit += 0.06;
  }

  // Slight penalty for heavily countered T3 W1 or plain T5 W2 profiles as Anvils
  if (defArchetypeId === 'horde_t3' || defArchetypeId === 'skirmish_t3') {
    fit -= 0.25;
  }

  return Math.max(0, Math.min(1, fit));
}

function fmtDe1(v: number): string {
  return v.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/**
 * Precomputes evaluation snapshots for all datasheets in the active faction/chapter
 * (min size + optionally max size for multi-size squads) so role filtering is instantaneous.
 */
export function buildCatalogAdvisorIndex(
  activeFactionId: string,
  factionDatasheets: DatasheetFull[],
  allDatasheets: DatasheetFull[],
  archetypes: TargetArchetype[],
  lists: ArmyList[],
  listUnits: ListUnit[],
  allowedSubFactions: string[] | undefined,
  abilityMode: AbilityMode,
  phaseMode: ListCheckPhaseMode,
  mods: Modifiers,
  ctx: CombatContext,
  rules: RulesConfig
): CatalogVariantSnapshot[] {
  const metaWeights = computeMetaArchetypeWeights(archetypes, allDatasheets, listUnits);
  const archMap = new Map(archetypes.map((a) => [a.id, a]));

  // Identify pure attached leaders (characters referenced in any datasheet's leaderIds)
  const leaderTargetIds = new Set<string>();
  for (const ds of allDatasheets) {
    for (const lid of ds.leaderIds) {
      leaderTargetIds.add(lid);
    }
  }

  // Compute tournament usage rate per datasheet within active faction (or global if ALL)
  const scopedListIds = new Set<string>();
  for (const l of lists) {
    if (activeFactionId === 'ALL' || l.faction_id === activeFactionId) {
      scopedListIds.add(l.id);
    }
  }
  const usageListsByDs = new Map<string, Set<string>>();
  for (const lu of listUnits) {
    if (!scopedListIds.has(lu.list_id)) continue;
    let s = usageListsByDs.get(lu.datasheet_id);
    if (!s) {
      s = new Set();
      usageListsByDs.set(lu.datasheet_id, s);
    }
    s.add(lu.list_id);
  }
  const totalScopedLists = Math.max(1, scopedListIds.size);

  const hordeIdx = archetypes.findIndex((a) => a.id === 'horde_t3');
  const skirmishIdx = archetypes.findIndex((a) => a.id === 'skirmish_t3');
  const meqIdx = archetypes.findIndex((a) => a.id === 'meq_t4');
  const teqIdx = archetypes.findIndex((a) => a.id === 'teq_t5');
  const gravisIdx = archetypes.findIndex((a) => a.id === 'gravis_t6');
  const tankIdx = archetypes.findIndex((a) => a.id === 'tank_t10');
  const monsterIdx = archetypes.findIndex((a) => a.id === 'monster_t10');
  const landRaiderIdx = archetypes.findIndex((a) => a.id === 'landraider_t12');
  const knightIdx = archetypes.findIndex((a) => a.id === 'superheavy_t12');

  const snapshots: CatalogVariantSnapshot[] = [];

  for (const ds of factionDatasheets) {
    const sf = getDatasheetSubFaction(ds);
    if (allowedSubFactions && !allowedSubFactions.includes(sf)) continue;

    const validCosts = [...ds.costs].filter((c) => c.pts > 0).sort((a, b) => a.models - b.models);
    if (validCosts.length === 0) continue;

    const sizesToEval: number[] = [validCosts[0].models];
    // Also evaluate the largest squad size for multi-size non-character units (Anvil / Obj-Stealer / Kill-Unit scaling)
    const maxCost = validCosts[validCosts.length - 1];
    if (maxCost.models > validCosts[0].models && maxCost.pts <= 460) {
      sizesToEval.push(maxCost.models);
    }

    const m = ds.models[0];
    const t = m?.t ?? 4;
    const sv = m?.sv ?? 3;
    const inv = m?.inv ?? null;
    const w = m?.w ?? 1;
    const moveIn = m?.m ?? 6;
    const ocPerModel = m?.oc ?? 1;

    const isCharacter = ds.keywords.some((k) => k.toLowerCase() === 'character');
    const hasInfiltrator = hasTextMatch(ds, 'infiltrator');
    const hasScout = hasTextMatch(ds, 'scout');
    const hasDeepStrike = hasTextMatch(ds, 'deep strike');
    const hasLoneOp = hasTextMatch(ds, 'lone operative');
    const hasStealth = hasTextMatch(ds, 'stealth');
    const hasFly = ds.keywords.some((k) => k.toLowerCase() === 'fly');
    const isDedicatedTransport = ds.keywords.some(
      (k) => k.toLowerCase() === 'dedicated transport'
    );
    const isAttachedLeaderOnly = isCharacter && leaderTargetIds.has(ds.id) && !hasLoneOp;

    const defArchetypeId = matchDatasheetToArchetypeId(ds, archetypes);
    const defArch = archMap.get(defArchetypeId);
    const defArchetypeMetaShare = metaWeights[defArchetypeId] ?? 0;

    const effects = getActiveAbilityEffects(ds, abilityMode);
    let fnp = ds.defenseOverride?.fnp ?? ds.inferredFnp;
    let dr = ds.defenseOverride?.damage_reduction ?? ds.inferredDr;
    for (const ef of effects) {
      if (ef.defFnpOverride !== undefined) {
        fnp = fnp === null ? ef.defFnpOverride : Math.min(fnp, ef.defFnpOverride);
      }
      if (ef.defDamageReduction !== undefined) {
        dr += ef.defDamageReduction;
      }
    }

    const metaUsageRate = (usageListsByDs.get(ds.id)?.size ?? 0) / totalScopedLists;

    for (const sz of sizesToEval) {
      const loadout = resolveUnitLoadout(ds, 'both', sz);
      const pts = Math.max(1, loadout.pts);
      const rangedWeapons = loadout.weapons.filter((wp) => !wp.melee);
      const meleeWeapons = loadout.weapons.filter((wp) => wp.melee);

      const rangedEval = evaluateUnitAcrossArchetypes(
        ds,
        archetypes,
        'ranged',
        mods,
        ctx,
        rules,
        rangedWeapons,
        false,
        loadout.unitSize,
        pts,
        effects,
        null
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
        loadout.unitSize,
        pts,
        effects,
        null
      );

      let metaPtsKilled = 0;
      const getArchRes = (idx: number) => {
        if (idx < 0 || idx >= archetypes.length) {
          return { dmg: 0, models: 0, ptsKilled: 0 };
        }
        const arch = archetypes[idx];
        const r = rangedEval[idx].result;
        const ml = meleeEval[idx].result;
        if (phaseMode === 'ranged') {
          return { dmg: r.expectedDamage, models: r.expectedModelsKilled, ptsKilled: r.expectedPtsKilled };
        }
        if (phaseMode === 'melee') {
          return { dmg: ml.expectedDamage, models: ml.expectedModelsKilled, ptsKilled: ml.expectedPtsKilled };
        }
        const comb = combineCrunchResults(r, ml, {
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
        });
        return { dmg: comb.expectedDamage, models: comb.expectedModelsKilled, ptsKilled: comb.expectedPtsKilled };
      };

      for (let i = 0; i < archetypes.length; i++) {
        const wArch = metaWeights[archetypes[i].id] ?? 1 / Math.max(1, archetypes.length);
        metaPtsKilled += getArchRes(i).ptsKilled * wArch;
      }

      const hordeA = getArchRes(hordeIdx);
      const hordeB = getArchRes(skirmishIdx);
      const vsHordeModels = Math.max(hordeA.models, hordeB.models);
      const vsHordeEff = Math.max(hordeA.ptsKilled, hordeB.ptsKilled) / pts;

      const meqR = getArchRes(meqIdx);
      const vsMeqModels = meqR.models;
      const vsMeqEff = meqR.ptsKilled / pts;

      const teqR = getArchRes(teqIdx);
      const gravR = getArchRes(gravisIdx);
      const vsTeqModels = teqR.models;
      const vsTeqEff = (teqR.ptsKilled * 0.7 + gravR.ptsKilled * 0.3) / pts;

      const tankR = getArchRes(tankIdx);
      const monR = getArchRes(monsterIdx);
      const vsT10Wounds = Math.max(tankR.dmg, monR.dmg);
      const vsT10Eff = Math.max(tankR.ptsKilled, monR.ptsKilled) / pts;

      const lrR = getArchRes(landRaiderIdx);
      const knR = getArchRes(knightIdx);
      const vsT12Wounds = Math.max(lrR.dmg, knR.dmg);
      const vsT12Eff = Math.max(lrR.ptsKilled, knR.ptsKilled) / pts;

      const dur = computeUnitDurability(ds, mods, ctx, rules, 'all', loadout.unitSize, pts, effects);
      const totalWounds = w * loadout.unitSize;
      const totalOC = ocPerModel * loadout.unitSize;
      const ocPer100Pts = (totalOC / pts) * 100;

      const metaDefenseFit = computeMetaDefenseFit(
        t,
        sv,
        inv,
        w,
        loadout.unitSize,
        fnp,
        dr,
        defArchetypeId,
        defArchetypeMetaShare
      );

      snapshots.push({
        datasheet: ds,
        subFaction: sf,
        unitSize: loadout.unitSize,
        pts,
        models: loadout.unitSize,
        totalWounds,
        totalOC,
        ocPer100Pts,
        moveIn,
        t,
        sv,
        inv,
        w,
        fnp,
        damageReduction: dr,
        hasKnownLoadout: loadout.weapons.length > 0 && loadout.source !== 'unknown',
        isCharacter,
        isAttachedLeaderOnly,
        hasInfiltrator,
        hasScout,
        hasDeepStrike,
        hasLoneOp,
        hasStealth,
        hasFly,
        isDedicatedTransport,
        metaEfficiency: metaPtsKilled / pts,
        metaPtsKilled,
        vsHordeModels,
        vsHordeEff,
        vsMeqModels,
        vsMeqEff,
        vsTeqModels,
        vsTeqEff,
        vsT10Wounds,
        vsT10Eff,
        vsT12Wounds,
        vsT12Eff,
        durabilityPtsToKill: dur.ptsToKill,
        durabilityPerPt: dur.durabilityPerPt,
        defArchetypeId,
        defArchetypeLabel: defArch?.label ?? defArchetypeId,
        defArchetypeMetaShare,
        metaDefenseFit,
        metaUsageRate,
      });
    }
  }

  return snapshots;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function scoreSingleRole(
  snapshots: CatalogVariantSnapshot[],
  roleId: Exclude<AdvisorRoleId, 'all' | 'gap'>,
  maxBudgetPts?: number
): RoleRecommendation[] {
  const bestPerDatasheet = new Map<string, RoleRecommendation>();

  for (const s of snapshots) {
    if (maxBudgetPts !== undefined && s.pts > maxBudgetPts) continue;

    let eligible = false;
    let rawScore = 0;
    let headlineMetric = '';
    const reasons: string[] = [];

    if (roleId === 'anti_tank') {
      eligible =
        s.hasKnownLoadout &&
        (!s.isAttachedLeaderOnly || s.vsT12Wounds >= 6) &&
        (s.vsT12Wounds >= 3.5 || s.vsT10Wounds >= 5.5) &&
        (s.vsT12Eff >= 0.22 || s.vsT10Eff >= 0.30);
      if (eligible) {
        const effT12 = clamp01(s.vsT12Eff / 0.85);
        const effT10 = clamp01(s.vsT10Eff / 0.95);
        const punchT12 = clamp01(s.vsT12Wounds / 14);
        const usage = clamp01(s.metaUsageRate / 0.35);
        rawScore = effT12 * 0.44 + effT10 * 0.20 + punchT12 * 0.26 + usage * 0.10;
        headlineMetric = `${fmtDe1(s.vsT12Wounds)} W vs. T12`;

        reasons.push(
          `${fmtDe1(s.vsT12Wounds)} W vs. T12 Land Raider (${Math.round(s.vsT12Eff * 100)} % Eff.)`
        );
        if (s.vsT10Wounds >= 6.5) {
          reasons.push(`${fmtDe1(s.vsT10Wounds)} W vs. T10 Panzer/Monster`);
        }
        if (s.pts <= 135) {
          reasons.push(`Günstiger Panzerjäger (${s.pts} Pkt)`);
        }
        if (s.metaUsageRate >= 0.10) {
          reasons.push(`Turnier-bewährt (${Math.round(s.metaUsageRate * 100)} % Usage)`);
        }
      }
    } else if (roleId === 'anti_elite') {
      eligible =
        s.hasKnownLoadout &&
        !s.isAttachedLeaderOnly &&
        (s.vsTeqModels >= 1.5 || s.vsMeqModels >= 3.2) &&
        (s.vsTeqEff >= 0.28 || s.vsMeqEff >= 0.38);
      if (eligible) {
        const effTeq = clamp01(s.vsTeqEff / 0.90);
        const effMeq = clamp01(s.vsMeqEff / 0.95);
        const punchTeq = clamp01(s.vsTeqModels / 4.5);
        const usage = clamp01(s.metaUsageRate / 0.35);
        rawScore = effTeq * 0.45 + effMeq * 0.20 + punchTeq * 0.25 + usage * 0.10;
        headlineMetric = `${fmtDe1(s.vsTeqModels)} Termis / Rd.`;

        reasons.push(
          `${fmtDe1(s.vsTeqModels)} Termis (T6/W3) pro Aktivierung (${Math.round(s.vsTeqEff * 100)} % Eff.)`
        );
        if (s.vsMeqModels >= 3.5) {
          reasons.push(`Räumt auch ${fmtDe1(s.vsMeqModels)} T5-Marines`);
        }
        if (s.metaUsageRate >= 0.10) {
          reasons.push(`Turnier-bewährt (${Math.round(s.metaUsageRate * 100)} % Usage)`);
        }
      }
    } else if (roleId === 'anti_horde') {
      eligible =
        s.hasKnownLoadout &&
        !s.isAttachedLeaderOnly &&
        s.vsHordeModels >= 6.0 &&
        s.vsHordeEff >= 0.35;
      if (eligible) {
        const effH = clamp01(s.vsHordeEff / 1.15);
        const punchH = clamp01(s.vsHordeModels / 18);
        const usage = clamp01(s.metaUsageRate / 0.35);
        rawScore = effH * 0.55 + punchH * 0.35 + usage * 0.10;
        headlineMetric = `${fmtDe1(s.vsHordeModels)} Horde / Rd.`;

        reasons.push(
          `${fmtDe1(s.vsHordeModels)} T3/W1-Modelle pro Aktivierung (${Math.round(s.vsHordeEff * 100)} % Eff.)`
        );
        if (s.pts <= 115) {
          reasons.push(`Günstiger Screen-Clear (${s.pts} Pkt)`);
        }
        if (s.metaUsageRate >= 0.10) {
          reasons.push(`Turnier-bewährt (${Math.round(s.metaUsageRate * 100)} % Usage)`);
        }
      }
    } else if (roleId === 'anvil') {
      // Strict Anvil gate: must actually hold Primary & tank serious enemy focus (no fragile Scouts or OC-0 units!)
      const hasRealArmorOrToughness =
        s.t >= 5 || s.sv <= 2 || (s.inv !== null && s.inv <= 4);
      const isCenterpieceHero = s.isCharacter && s.totalWounds >= 8 && s.durabilityPtsToKill >= 450;
      eligible =
        (!s.isAttachedLeaderOnly || isCenterpieceHero) &&
        s.pts >= 110 &&
        s.totalOC >= 3 &&
        s.totalWounds >= 10 &&
        s.durabilityPtsToKill >= 320 &&
        hasRealArmorOrToughness;

      if (eligible) {
        const durPerPtN = clamp01(s.durabilityPerPt / 5.2);
        const absEhpN = clamp01(s.durabilityPtsToKill / 1050);
        const ocN = clamp01(s.totalOC / 12);
        const usage = clamp01(s.metaUsageRate / 0.35);
        rawScore =
          durPerPtN * 0.33 +
          absEhpN * 0.30 +
          s.metaDefenseFit * 0.22 +
          ocN * 0.10 +
          usage * 0.05;
        headlineMetric = `${Math.round(s.durabilityPtsToKill)} EHP · ${fmtDe1(s.durabilityPerPt)}×`;

        if (s.t >= 12) {
          reasons.push('Anti-Meta-Profil: T12 (nur ~6,6 % echte Konter im Meta)');
        } else if (s.w === 4 && s.models >= 2) {
          reasons.push('Anti-Meta-Profil: W4 (D3-Waffen verschwenden Schaden)');
        } else if (s.damageReduction > 0) {
          reasons.push(`Anti-Meta-Profil: −${s.damageReduction} Schaden bremst D2/D3`);
        } else if (s.defArchetypeMetaShare > 0 && s.defArchetypeMetaShare < 0.075 && s.t >= 9) {
          reasons.push(`Seltenes Meta-Profil (T${s.t}, nur ${(s.defArchetypeMetaShare * 100).toFixed(1)} % Meta-Anteil)`);
        }

        if (s.durabilityPtsToKill >= 620) {
          reasons.push(`Extrem haltbar (${Math.round(s.durabilityPtsToKill)} Pkt EHP · ${fmtDe1(s.durabilityPerPt)}×/Pkt)`);
        } else {
          reasons.push(`Zäh für Punkte (${fmtDe1(s.durabilityPerPt)}× · ${s.totalWounds} W)`);
        }

        if (s.totalOC >= 6) {
          reasons.push(`Starkes Primary-OC (${s.totalOC} OC)`);
        } else {
          const invLabel = formatInvShort(s.datasheet.models[0]);
          reasons.push(`Hält Primary (${s.totalOC} OC · T${s.t} ${s.sv}+${invLabel ? `/${invLabel}` : ''})`);
        }

        if (s.metaUsageRate >= 0.12) {
          reasons.push(`Turnier-bewährt (${Math.round(s.metaUsageRate * 100)} % Usage)`);
        }
      }
    } else if (roleId === 'screen_scorer') {
      // Must be genuinely cheap (<= 115 pts) and not a pure buff character without Lone Op
      const hasUsefulUtility =
        s.hasInfiltrator ||
        s.hasScout ||
        s.hasLoneOp ||
        s.hasDeepStrike ||
        s.isDedicatedTransport ||
        s.models >= 4 ||
        s.moveIn >= 10;
      eligible =
        s.pts <= 115 &&
        s.moveIn >= 4 &&
        s.totalOC >= 1 &&
        (!s.isAttachedLeaderOnly || s.hasLoneOp) &&
        hasUsefulUtility;

      if (eligible) {
        const cheapN = clamp01((125 - s.pts) / 70);
        let kwScore = 0;
        const kwLabels: string[] = [];
        if (s.hasInfiltrator) {
          kwScore += 0.36;
          kwLabels.push('Infiltrators');
        }
        if (s.hasScout) {
          kwScore += 0.30;
          kwLabels.push('Scouts');
        }
        if (s.hasLoneOp) {
          kwScore += 0.42;
          kwLabels.push('Lone Operative');
        }
        if (s.hasDeepStrike) {
          kwScore += 0.24;
          kwLabels.push('Deep Strike');
        }
        if (s.hasStealth) {
          kwScore += 0.12;
          kwLabels.push('Stealth');
        }
        if (s.isDedicatedTransport) {
          kwScore += 0.25;
          kwLabels.push('Transport');
        }
        const kwN = clamp01(kwScore);
        const mobOrFootprintN = clamp01(
          Math.max(s.models / 10, s.moveIn / 14, s.hasLoneOp ? 0.75 : 0)
        );
        const usage = clamp01(s.metaUsageRate / 0.40);
        rawScore = cheapN * 0.36 + kwN * 0.36 + mobOrFootprintN * 0.16 + usage * 0.12;
        headlineMetric = `${s.pts} Pkt · ${kwLabels[0] ?? `${s.models} Mod.`}`;

        reasons.push(`Günstige Aktivierung (${s.pts} Pkt)`);
        if (kwLabels.length > 0) {
          reasons.push(kwLabels.slice(0, 3).join(' + '));
        } else if (s.models >= 5) {
          reasons.push(`Breiter Screen (${s.models} Modelle)`);
        }
        if (s.moveIn >= 10) {
          reasons.push(`Hohe Reichweite (${s.moveIn}" M) für Aktionen`);
        }
        if (s.metaUsageRate >= 0.12) {
          reasons.push(`Turnier-Staple (${Math.round(s.metaUsageRate * 100)} % Usage)`);
        }
      }
    } else if (roleId === 'obj_stealer') {
      // Must be fast AND carry real OC (never 0-OC units!)
      const isFastEnough =
        s.moveIn >= 9 ||
        (s.moveIn >= 7 && (s.hasFly || s.hasDeepStrike || s.hasScout || s.hasInfiltrator));
      eligible = !s.isAttachedLeaderOnly && s.totalOC >= 4 && isFastEnough;

      if (eligible) {
        const ocPer100N = clamp01(s.ocPer100Pts / 10.5);
        const totalOcN = clamp01(s.totalOC / 14);
        const speedN = clamp01(
          (s.moveIn + (s.hasFly ? 2 : 0) + (s.hasDeepStrike ? 1.5 : 0) + (s.hasScout ? 1.5 : 0)) /
            15
        );
        const durN = clamp01(s.durabilityPerPt / 4.2);
        const usage = clamp01(s.metaUsageRate / 0.35);
        rawScore = ocPer100N * 0.30 + totalOcN * 0.27 + speedN * 0.27 + durN * 0.10 + usage * 0.06;
        headlineMetric = `${s.moveIn}" M · ${s.totalOC} OC`;

        reasons.push(`Schnell (${s.moveIn}" M) mit ${s.totalOC} OC (${fmtDe1(s.ocPer100Pts)} OC/100 Pkt)`);
        const mobTags = [
          s.hasFly ? 'Fly' : null,
          s.hasDeepStrike ? 'Deep Strike' : null,
          s.hasScout ? 'Scouts' : null,
          s.hasInfiltrator ? 'Infiltrators' : null,
        ].filter(Boolean);
        if (mobTags.length > 0) {
          reasons.push(`${mobTags.join(' / ')} für direkten Objective-Flip`);
        }
        if (s.durabilityPerPt >= 3.0) {
          reasons.push(`Steht auch Gegenfeuer stand (${fmtDe1(s.durabilityPerPt)}× Haltb.)`);
        }
        if (s.metaUsageRate >= 0.12) {
          reasons.push(`Turnier-bewährt (${Math.round(s.metaUsageRate * 100)} % Usage)`);
        }
      }
    } else if (roleId === 'efficient') {
      eligible =
        s.hasKnownLoadout &&
        !s.isAttachedLeaderOnly &&
        s.metaEfficiency >= 0.30 &&
        s.durabilityPerPt >= 1.8;

      if (eligible) {
        const kombi = Math.sqrt(s.metaEfficiency * s.durabilityPerPt);
        const kombiN = clamp01(kombi / 2.2);
        const offN = clamp01(s.metaEfficiency / 0.95);
        const usage = clamp01(s.metaUsageRate / 0.35);
        rawScore = kombiN * 0.65 + offN * 0.25 + usage * 0.10;
        headlineMetric = `${Math.round(s.metaEfficiency * 100)} % Eff. · ${fmtDe1(s.durabilityPerPt)}×`;

        reasons.push(
          `Starke Meta-Schaden-Effizienz (${Math.round(s.metaEfficiency * 100)} % für ${s.pts} Pkt)`
        );
        reasons.push(`Gute Haltbarkeit (${fmtDe1(s.durabilityPerPt)}× · ${Math.round(s.durabilityPtsToKill)} EHP)`);
        if (s.metaUsageRate >= 0.10) {
          reasons.push(`Turnier-bewährt (${Math.round(s.metaUsageRate * 100)} % Usage)`);
        }
      }
    }

    if (!eligible) continue;

    const score = Math.round(clamp01(rawScore) * 100);
    const tier: RoleRecommendation['tier'] =
      score >= 68 ? 'top' : score >= 50 ? 'strong' : 'option';

    const candidate: RoleRecommendation = {
      datasheet: s.datasheet,
      subFaction: s.subFaction,
      recommendedUnitSize: s.unitSize,
      pts: s.pts,
      roleId,
      score,
      tier,
      headlineMetric,
      reasons: reasons.slice(0, 3),
      metaUsageRate: s.metaUsageRate,
      snapshot: s,
    };

    const existing = bestPerDatasheet.get(s.datasheet.id);
    // Keep whichever squad size fits this role best (for screen_scorer prefer smaller size on tie)
    if (
      !existing ||
      candidate.score > existing.score ||
      (candidate.score === existing.score &&
        (roleId === 'screen_scorer' ? candidate.pts < existing.pts : candidate.pts > existing.pts))
    ) {
      bestPerDatasheet.set(s.datasheet.id, candidate);
    }
  }

  return Array.from(bestPerDatasheet.values()).sort(
    (a, b) => b.score - a.score || b.metaUsageRate - a.metaUsageRate || a.pts - b.pts
  );
}

export function mapPillarToAdvisorRole(
  pillarId: ListCheckEvaluation['pillars'][number]['id']
): Exclude<AdvisorRoleId, 'all' | 'gap'> {
  switch (pillarId) {
    case 'scoring':
      return 'screen_scorer';
    case 'anti_horde':
      return 'anti_horde';
    case 'anti_teq':
      return 'anti_elite';
    case 'anti_t12':
      return 'anti_tank';
    case 'primary':
      return 'anvil';
    case 'oc_control':
      return 'obj_stealer';
  }
}

/**
 * Returns ranked recommendations for the chosen role (or automatic gap-filling recommendations
 * based on the current list's 6-Pillar evaluation).
 */
export function getRoleRecommendations(
  snapshots: CatalogVariantSnapshot[],
  roleId: Exclude<AdvisorRoleId, 'all'>,
  evaluation: ListCheckEvaluation,
  currentEntries: DraftListEntry[],
  maxBudgetPts?: number
): RoleRecommendation[] {
  if (roleId !== 'gap') {
    return scoreSingleRole(snapshots, roleId, maxBudgetPts);
  }

  // Count how many copies of each datasheet are already in the list (avoid recommending maxed 3x units)
  const countByDs = new Map<string, number>();
  for (const e of currentEntries) {
    countByDs.set(e.datasheetId, (countByDs.get(e.datasheetId) ?? 0) + e.quantity);
  }

  // Prioritize missing pillars first, then tight pillars
  const openPillars = [...evaluation.pillars]
    .filter((p) => p.status !== 'covered')
    .sort((a, b) => {
      const rank = (s: string) => (s === 'missing' ? 0 : s === 'tight' ? 1 : 2);
      return rank(a.status) - rank(b.status);
    });

  const targetBuckets: Array<{
    role: Exclude<AdvisorRoleId, 'all' | 'gap'>;
    gapLabel: string;
    limit: number;
  }> = [];

  if (openPillars.length === 0) {
    // All 6 pillars covered -> suggest top upgrades across efficient allrounders & obj-stealers
    targetBuckets.push(
      { role: 'efficient', gapLabel: 'Upgrade: Punkte-Effizienz', limit: 5 },
      { role: 'obj_stealer', gapLabel: 'Upgrade: Objective-Stealer', limit: 4 },
      { role: 'anvil', gapLabel: 'Upgrade: Anti-Meta-Anvil', limit: 4 }
    );
  } else {
    for (const p of openPillars) {
      const mappedRole = mapPillarToAdvisorRole(p.id);
      const shortName =
        p.id === 'scoring'
          ? 'Scoring & Screens'
          : p.id === 'anti_horde'
          ? 'Anti-Horde & Skirm.'
          : p.id === 'anti_teq'
          ? 'Anti-Elite (T6–T8)'
          : p.id === 'anti_t12'
          ? 'Anti-Armor / Knights'
          : p.id === 'oc_control'
          ? 'Marker-Kontrolle (OC)'
          : 'Primary-Haltbarkeit';
      targetBuckets.push({
        role: mappedRole,
        gapLabel: `${p.status === 'missing' ? 'Lücke' : 'Knapp'}: ${shortName}`,
        limit: p.status === 'missing' ? 4 : 3,
      });
    }
  }

  const seenDs = new Set<string>();
  const combined: RoleRecommendation[] = [];

  for (const bucket of targetBuckets) {
    const recs = scoreSingleRole(snapshots, bucket.role, maxBudgetPts);
    let added = 0;
    for (const r of recs) {
      if (seenDs.has(r.datasheet.id)) continue;
      if ((countByDs.get(r.datasheet.id) ?? 0) >= 3) continue;
      seenDs.add(r.datasheet.id);
      combined.push({
        ...r,
        gapLabel: bucket.gapLabel,
      });
      added += 1;
      if (added >= bucket.limit) break;
    }
  }

  return combined;
}
