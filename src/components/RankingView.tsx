import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronRight,
  Info,
  Plus,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { CombatContext, DEFAULT_CTX, EMPTY_MODS, Modifiers, WeaponProfile } from '../engine/crunch';
import { RulesConfig } from '../engine/rules';
import { countUnitBuffs, UnitBuffs } from '../engine/unitBuffs';
import {
  AbilityMode,
  buildWeightedTargets,
  computeFactionRankings,
  computeMetaArchetypeWeights,
  getDatasheetBasePts,
  getDatasheetSubFaction,
  getLeaderUnitBuffBadges,
  RankingTargetSpec,
  REFERENCE_ATTACKERS,
  TargetScopeMode,
  UnitRankingRow,
  UnitSizeMode,
  WeaponModeFilter,
  WeightingMode,
} from '../analytics/mathhammer';
import { DatasheetFull, ListUnit, LoadoutSource, TargetArchetype } from '../types/domain';
import { AddToListPayload } from '../lib/draftListStore';
import { formatInvShort, formatInvTooltip } from '../lib/invFormat';
import { getActiveModifierChips, ModifierPanel } from './ModifierPanel';
import { SearchableUnitSelect } from './SearchableUnitSelect';
import { SlideOverDrawer } from './SlideOverDrawer';
import { UnitBuffModal } from './UnitBuffModal';

export type RankingDirection = 'offense' | 'defense' | 'combined';

export interface RankingViewState {
  direction: RankingDirection;
  metricScale: 'per_pt' | 'absolute';
  offenseWeight: number; // relative weight for combined mode (normalized to 100%)
  defenseWeight: number;
  moveWeight: number;
  ocWeight: number;
  showVariants: boolean; // show automatic & custom weapon variants simultaneously
  abilityMode: AbilityMode; // 'off' | 'passive' | 'all'
  expandAllLeaders: boolean; // faction-wide all legal Unit × Leader combinations
  selectedLeadersByUnit: Record<string, string[]>; // inline per-unit multi-select leaders
  unitBuffsByRow: Record<string, UnitBuffs>; // inline per-unit offensive & defensive buffs
  weaponMode: WeaponModeFilter;
  unitSizeMode: UnitSizeMode;
  refAttackerId: string;
  scope: TargetScopeMode;
  weighting: WeightingMode;
  selectedKeyword: string;
  selectedArchetypeId: string;
  selectedTargetDsId: string;
  selectedUnitKeywords: string[];
  selectedSubFactions: string[];
  sortCol: string;
  sortAsc: boolean;
  searchQuery: string;
  showManualSliders: boolean;
}

export const DEFAULT_RANKING_VIEW_STATE: RankingViewState = {
  direction: 'offense',
  metricScale: 'per_pt',
  offenseWeight: 0.4,
  defenseWeight: 0.35,
  moveWeight: 0.15,
  ocWeight: 0.1,
  showVariants: true,
  abilityMode: 'passive',
  expandAllLeaders: false,
  selectedLeadersByUnit: {},
  unitBuffsByRow: {},
  weaponMode: 'both',
  unitSizeMode: 'min',
  refAttackerId: 'all',
  scope: 'all',
  weighting: 'meta',
  selectedKeyword: 'Infantry',
  selectedArchetypeId: '',
  selectedTargetDsId: '',
  selectedUnitKeywords: [],
  selectedSubFactions: [],
  sortCol: 'primary',
  sortAsc: false,
  searchQuery: '',
  showManualSliders: false,
};

interface RankingViewProps {
  activeFactionId: string;
  factionDatasheets: DatasheetFull[];
  allDatasheets: DatasheetFull[];
  archetypes: TargetArchetype[];
  listUnits: ListUnit[];
  mods: Modifiers;
  ctx: CombatContext;
  rules: RulesConfig;
  viewState: RankingViewState;
  onChangeViewState: (patch: Partial<RankingViewState>) => void;
  onChangeMods: (m: Modifiers) => void;
  onChangeCtx: (c: CombatContext) => void;
  onSelectUnit: (
    datasheetId: string,
    unitSize?: number,
    initialWeapons?: WeaponProfile[],
    initialVariantLabel?: string,
    initialLeaderId?: string | null
  ) => void;
  onSaveManualWeights: (weights: Record<string, number>) => Promise<void>;
  onAddToList?: (payload: AddToListPayload) => void;
}

const KEYWORD_GROUPS = ['Infantry', 'Monster', 'Vehicle', 'Mounted', 'Character', 'Beast', 'Fly'];
const UNIT_FILTER_KEYWORDS = [
  'Infantry',
  'Mounted',
  'Vehicle',
  'Monster',
  'Character',
  'Beast',
  'Fly',
  'Battleline',
  'Walker',
];

function loadoutSourceLabel(src: LoadoutSource): string {
  switch (src) {
    case 'list-derived':
      return 'Turnierlisten';
    case '40kdc':
      return 'Standard';
    case 'manual':
      return 'Manuell';
    default:
      return 'Unbekannt';
  }
}

function fmtDe(val: number, digits = 2): string {
  return val.toLocaleString('de-DE', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export const RankingView: React.FC<RankingViewProps> = ({
  activeFactionId,
  factionDatasheets,
  allDatasheets,
  archetypes,
  listUnits,
  mods,
  ctx,
  rules,
  viewState,
  onChangeViewState,
  onChangeMods,
  onChangeCtx,
  onSelectUnit,
  onSaveManualWeights,
  onAddToList,
}) => {
  const {
    direction,
    metricScale,
    offenseWeight,
    defenseWeight,
    moveWeight,
    ocWeight,
    showVariants,
    abilityMode,
    expandAllLeaders,
    selectedLeadersByUnit,
    unitBuffsByRow: rawUnitBuffsByRow,
    weaponMode,
    unitSizeMode,
    refAttackerId,
    scope,
    weighting,
    selectedKeyword,
    selectedUnitKeywords,
    selectedSubFactions,
    sortCol,
    sortAsc,
    searchQuery,
    showManualSliders,
  } = viewState;
  const unitBuffsByRow = rawUnitBuffsByRow ?? {};

  const isAllFactions = activeFactionId === 'ALL';
  const isSpaceMarines = activeFactionId === 'SM';
  const showFactionColumn = isAllFactions || isSpaceMarines;

  const [showAllFactionsFilter, setShowAllFactionsFilter] = useState(false);
  const [showFiltersPanel, setShowFiltersPanel] = useState(false);
  const [showModifierPanel, setShowModifierPanel] = useState(false);
  const [showReadingGuide, setShowReadingGuide] = useState(false);
  const [leaderPickerUnitId, setLeaderPickerUnitId] = useState<string | null>(null);
  const [leaderPickerQuery, setLeaderPickerQuery] = useState('');
  const [buffPickerRowId, setBuffPickerRowId] = useState<string | null>(null);
  const [justAddedRowId, setJustAddedRowId] = useState<string | null>(null);

  const buffedUnitsCount = useMemo(
    () => Object.values(unitBuffsByRow).filter((b) => countUnitBuffs(b) > 0).length,
    [unitBuffsByRow]
  );

  const handleUpdateRowBuffs = (rowId: string, next: UnitBuffs | undefined) => {
    const copy = { ...unitBuffsByRow };
    if (next && countUnitBuffs(next) > 0) {
      copy[rowId] = next;
    } else {
      delete copy[rowId];
    }
    onChangeViewState({ unitBuffsByRow: copy });
  };

  const dsById = useMemo(
    () => new Map(allDatasheets.map((d) => [d.id, d])),
    [allDatasheets]
  );

  const inlineLeaderSelectionsCount = useMemo(
    () => Object.values(selectedLeadersByUnit).reduce((s, arr) => s + arr.length, 0),
    [selectedLeadersByUnit]
  );

  const toggleInlineLeader = (unitId: string, leaderId: string) => {
    const current = selectedLeadersByUnit[unitId] ?? [];
    const next = current.includes(leaderId)
      ? current.filter((id) => id !== leaderId)
      : [...current, leaderId];
    const updated = { ...selectedLeadersByUnit };
    if (next.length === 0) delete updated[unitId];
    else updated[unitId] = next;
    onChangeViewState({ selectedLeadersByUnit: updated });
  };

  const setUnitLeaders = (unitId: string, leaderIds: string[]) => {
    const updated = { ...selectedLeadersByUnit };
    if (leaderIds.length === 0) delete updated[unitId];
    else updated[unitId] = leaderIds;
    onChangeViewState({ selectedLeadersByUnit: updated });
  };

  const selectedArchetypeId =
    viewState.selectedArchetypeId && archetypes.some((a) => a.id === viewState.selectedArchetypeId)
      ? viewState.selectedArchetypeId
      : archetypes[2]?.id ?? archetypes[0]?.id ?? '';

  const selectedTargetDsId =
    viewState.selectedTargetDsId && allDatasheets.some((d) => d.id === viewState.selectedTargetDsId)
      ? viewState.selectedTargetDsId
      : allDatasheets[0]?.id ?? '';

  const [manualWeights, setManualWeights] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const a of archetypes) init[a.id] = a.weight_manual;
    return init;
  });
  const [savingWeights, setSavingWeights] = useState(false);

  const metaWeights = useMemo(
    () => computeMetaArchetypeWeights(archetypes, allDatasheets, listUnits),
    [archetypes, allDatasheets, listUnits]
  );

  const targetSpec: RankingTargetSpec = useMemo(
    () => ({
      scope,
      weighting,
      keyword: selectedKeyword,
      archetypeId: selectedArchetypeId,
      datasheetId: selectedTargetDsId,
      manualWeights,
    }),
    [scope, weighting, selectedKeyword, selectedArchetypeId, selectedTargetDsId, manualWeights]
  );

  const weightedTargets = useMemo(
    () => buildWeightedTargets(targetSpec, archetypes, allDatasheets, metaWeights),
    [targetSpec, archetypes, allDatasheets, metaWeights]
  );

  const includeAutoVariants = direction !== 'defense' && showVariants;
  const effectiveExpandAllLeaders = !isAllFactions && expandAllLeaders;

  const rows = useMemo(
    () =>
      computeFactionRankings(
        factionDatasheets,
        weightedTargets,
        weaponMode,
        mods,
        ctx,
        rules,
        refAttackerId,
        unitSizeMode,
        includeAutoVariants,
        abilityMode,
        allDatasheets,
        selectedLeadersByUnit,
        effectiveExpandAllLeaders,
        unitBuffsByRow
      ),
    [
      factionDatasheets,
      weightedTargets,
      weaponMode,
      mods,
      ctx,
      rules,
      refAttackerId,
      unitSizeMode,
      includeAutoVariants,
      abilityMode,
      allDatasheets,
      selectedLeadersByUnit,
      effectiveExpandAllLeaders,
      unitBuffsByRow,
    ]
  );

  const hasActiveMods = useMemo(
    () =>
      buffedUnitsCount > 0 ||
      mods.bs_mods.length > 0 ||
      mods.hit_mods.length > 0 ||
      mods.wound_mods.length > 0 ||
      mods.save_mods.length > 0 ||
      mods.ap_mod !== 0 ||
      mods.dmg_mod !== 0 ||
      mods.reroll_hits !== 'none' ||
      mods.reroll_wounds !== 'none' ||
      mods.crit_hit_on !== 6 ||
      mods.crit_wound_on !== 6 ||
      mods.add_lethal ||
      mods.add_sustained > 0 ||
      mods.add_dev ||
      ctx.half_range ||
      ctx.heavy_eligible ||
      ctx.charged ||
      ctx.target_in_cover ||
      ctx.target_stealth ||
      ctx.plunging_fire ||
      ctx.indirect_spotted ||
      ctx.target_inv_active,
    [buffedUnitsCount, mods, ctx]
  );

  const availableSubFactions = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      set.add(isSpaceMarines ? r.subFaction : r.factionName);
    }
    const list = Array.from(set).sort((a, b) => a.localeCompare(b));
    if (isSpaceMarines) {
      const idx = list.indexOf('Adeptus Astartes');
      if (idx > 0) {
        list.splice(idx, 1);
        list.unshift('Adeptus Astartes');
      }
    }
    return list;
  }, [rows, isSpaceMarines]);

  const getRowFactionDisplay = (r: UnitRankingRow): string => {
    if (isSpaceMarines) return r.subFaction;
    if (r.factionId === 'SM' && r.subFaction !== 'Adeptus Astartes') {
      return `${r.factionName} (${r.subFaction})`;
    }
    return r.factionName;
  };

  // Allowed leader chapters when Space Marines sub-faction filter is active:
  // - No filter ('Alle Orden') -> all leaders allowed
  // - Only 'Adeptus Astartes' -> strictly generic Adeptus Astartes leaders
  // - Specific chapter(s) (e.g. Dark Angels, or Dark Angels + Adeptus Astartes) ->
  //   selected chapter(s) + generic Adeptus Astartes leaders (hides other chapters like UM/BA/SW/BT/Sal!)
  const allowedLeaderSubFactions = useMemo(() => {
    if (!isSpaceMarines || selectedSubFactions.length === 0) return null;
    const set = new Set(selectedSubFactions);
    if (selectedSubFactions.some((s) => s !== 'Adeptus Astartes')) {
      set.add('Adeptus Astartes');
    }
    return set;
  }, [isSpaceMarines, selectedSubFactions]);

  const isLeaderAllowedForChapter = (leaderId: string): boolean => {
    if (!allowedLeaderSubFactions) return true;
    const lDs = dsById.get(leaderId);
    if (!lDs) return false;
    return allowedLeaderSubFactions.has(getDatasheetSubFaction(lDs));
  };

  // Multi-select sub-faction / chapter + unit keyword filtering
  const filteredBaseRows = useMemo(() => {
    let list = rows;
    if (showFactionColumn && selectedSubFactions.length > 0) {
      const allowed = new Set(selectedSubFactions);
      list = list.filter((r) => {
        if (!allowed.has(isSpaceMarines ? r.subFaction : r.factionName)) return false;
        if (r.leaderId && !isLeaderAllowedForChapter(r.leaderId)) return false;
        return true;
      });
    }
    if (selectedUnitKeywords.length > 0) {
      const wanted = new Set(selectedUnitKeywords.map((k) => k.toLowerCase()));
      list = list.filter((r) => r.keywords.some((k) => wanted.has(k.toLowerCase())));
    }
    return list;
  }, [
    rows,
    showFactionColumn,
    isSpaceMarines,
    selectedSubFactions,
    selectedUnitKeywords,
    allowedLeaderSubFactions,
    dsById,
  ]);

  const weightNorm = useMemo(() => {
    const rawSum = offenseWeight + defenseWeight + moveWeight + ocWeight;
    if (rawSum <= 0) return { off: 0.5, def: 0.5, move: 0, oc: 0 };
    return {
      off: offenseWeight / rawSum,
      def: defenseWeight / rawSum,
      move: moveWeight / rawSum,
      oc: ocWeight / rawSum,
    };
  }, [offenseWeight, defenseWeight, moveWeight, ocWeight]);

  const hasMoveOrOcWeight = weightNorm.move > 0 || weightNorm.oc > 0;

  const getTotalOc = (r: UnitRankingRow) => r.oc * r.unitSize + (r.leaderOc ?? (r.leaderId ? 1 : 0));
  const getOcPer100Pts = (r: UnitRankingRow) => (getTotalOc(r) / Math.max(1, r.pts)) * 100;

  const computeCombinedScore = (
    r: UnitRankingRow,
    offPerPt: number,
    offAbs: number,
    defPerPt: number,
    defAbs: number
  ) => {
    const { off: wOff, def: wDef, move: wMove, oc: wOc } = weightNorm;
    const offVal = metricScale === 'per_pt' ? offPerPt : offAbs;
    const defVal = metricScale === 'per_pt' ? defPerPt : defAbs;
    if ((wOff > 0 && offVal <= 0) || (wDef > 0 && defVal <= 0)) return 0;

    // Movement relative to 6" standard infantry baseline (M6" = 1.0x, M12" = 2.0x)
    const moveVal = Math.max(1, r.m) / 6;
    // OC: in per_pt mode OC per 100 pts (floor 0.2 for OC 0); in absolute mode total squad OC (floor 0.25)
    const ocVal =
      metricScale === 'per_pt'
        ? Math.max(0.2, getOcPer100Pts(r))
        : Math.max(0.25, getTotalOc(r));

    return (
      (wOff > 0 ? Math.pow(offVal, wOff) : 1) *
      (wDef > 0 ? Math.pow(defVal, wDef) : 1) *
      (wMove > 0 ? Math.pow(moveVal, wMove) : 1) *
      (wOc > 0 ? Math.pow(ocVal, wOc) : 1)
    );
  };

  const computeCombinedMod = (r: UnitRankingRow) =>
    computeCombinedScore(
      r,
      r.efficiency,
      r.expectedPtsKilled,
      r.durabilityPerPt,
      r.durabilityPtsToKill
    );

  const computeCombinedBase = (r: UnitRankingRow) =>
    computeCombinedScore(
      r,
      r.baselineEfficiency,
      r.baselineExpectedPtsKilled,
      r.baselineDurabilityPerPt,
      r.baselineDurabilityPtsToKill
    );

  // Compute exact rank and rank delta matching the ACTIVE direction + metricScale + filters
  const rankInfoById = useMemo(() => {
    const getModMetric = (r: UnitRankingRow) => {
      if (direction === 'offense') {
        return metricScale === 'per_pt' ? r.efficiency : r.expectedDamage;
      }
      if (direction === 'combined') {
        return computeCombinedMod(r);
      }
      return metricScale === 'per_pt' ? r.durabilityPerPt : r.durabilityPtsToKill;
    };
    const getBaseMetric = (r: UnitRankingRow) => {
      if (direction === 'offense') {
        return metricScale === 'per_pt' ? r.baselineEfficiency : r.baselineDamage;
      }
      if (direction === 'combined') {
        return computeCombinedBase(r);
      }
      return metricScale === 'per_pt' ? r.baselineDurabilityPerPt : r.baselineDurabilityPtsToKill;
    };

    const rankable =
      direction === 'defense'
        ? filteredBaseRows
        : filteredBaseRows.filter((r) => r.hasKnownLoadout);
    const sortedBase = [...rankable].sort(
      (a, b) => getBaseMetric(b) - getBaseMetric(a) || a.name.localeCompare(b.name) || a.unitSize - b.unitSize
    );
    const sortedMod = [...rankable].sort(
      (a, b) => getModMetric(b) - getModMetric(a) || a.name.localeCompare(b.name) || a.unitSize - b.unitSize
    );

    const baseRankMap = new Map<string, number>();
    sortedBase.forEach((r, idx) => baseRankMap.set(r.rowId, idx + 1));

    const map = new Map<string, { rank: number; rankDelta: number }>();
    sortedMod.forEach((r, idx) => {
      const modRank = idx + 1;
      const baseRank = baseRankMap.get(r.rowId) ?? modRank;
      map.set(r.rowId, { rank: modRank, rankDelta: baseRank - modRank });
    });
    return map;
  }, [filteredBaseRows, direction, metricScale, weightNorm]);

  const sortedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? filteredBaseRows.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            r.variantLabel.toLowerCase().includes(q) ||
            r.factionName.toLowerCase().includes(q) ||
            r.subFaction.toLowerCase().includes(q) ||
            r.keywords.some((k) => k.toLowerCase().includes(q)) ||
            r.evaluatedWeapons.some((w) => w.name.toLowerCase().includes(q))
        )
      : filteredBaseRows;

    const getPrimary = (r: UnitRankingRow) => {
      if (direction === 'offense') {
        return metricScale === 'per_pt' ? r.efficiency : r.expectedDamage;
      }
      if (direction === 'combined') {
        return computeCombinedMod(r);
      }
      return metricScale === 'per_pt' ? r.durabilityPerPt : r.durabilityPtsToKill;
    };

    const getSecondary = (r: UnitRankingRow) => {
      if (direction === 'offense') {
        return metricScale === 'per_pt' ? r.expectedDamage : r.efficiency;
      }
      if (direction === 'combined') {
        return metricScale === 'per_pt' ? r.efficiency : r.expectedPtsKilled;
      }
      return metricScale === 'per_pt' ? r.durabilityPtsToKill : r.durabilityPerPt;
    };

    const getTertiary = (r: UnitRankingRow) => {
      if (direction === 'combined') {
        return metricScale === 'per_pt' ? r.durabilityPerPt : r.durabilityPtsToKill;
      }
      return r.expectedModelsKilled;
    };

    return [...filtered].sort((a, b) => {
      // Push unknown loadout units to bottom in offense & combined mode
      if (direction !== 'defense' && a.hasKnownLoadout !== b.hasKnownLoadout) {
        return a.hasKnownLoadout ? -1 : 1;
      }
      let va = 0;
      let vb = 0;
      if (sortCol === 'name') {
        const cmp = sortAsc ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
        return cmp !== 0 ? cmp : a.variantLabel.localeCompare(b.variantLabel);
      } else if (sortCol === 'faction') {
        const fa = isSpaceMarines ? a.subFaction : a.factionName;
        const fb = isSpaceMarines ? b.subFaction : b.factionName;
        const cmp = sortAsc ? fa.localeCompare(fb) : fb.localeCompare(fa);
        return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
      } else if (sortCol === 'pts') {
        va = a.pts;
        vb = b.pts;
      } else if (sortCol === 'secondary') {
        va = getSecondary(a);
        vb = getSecondary(b);
      } else if (sortCol === 'kills') {
        va = getTertiary(a);
        vb = getTertiary(b);
      } else if (sortCol === 'move') {
        va = a.m;
        vb = b.m;
      } else if (sortCol === 'oc') {
        va = metricScale === 'per_pt' ? getOcPer100Pts(a) : getTotalOc(a);
        vb = metricScale === 'per_pt' ? getOcPer100Pts(b) : getTotalOc(b);
      } else if (sortCol === 'delta') {
        va = rankInfoById.get(a.rowId)?.rankDelta ?? 0;
        vb = rankInfoById.get(b.rowId)?.rankDelta ?? 0;
      } else {
        va = getPrimary(a);
        vb = getPrimary(b);
      }
      const diff = sortAsc ? va - vb : vb - va;
      return diff !== 0 ? diff : a.name.localeCompare(b.name) || a.unitSize - b.unitSize;
    });
  }, [
    filteredBaseRows,
    searchQuery,
    direction,
    metricScale,
    weightNorm,
    sortCol,
    sortAsc,
    rankInfoById,
    isSpaceMarines,
  ]);

  const toggleSort = (col: string) => {
    if (sortCol === col) {
      onChangeViewState({ sortAsc: !sortAsc });
    } else {
      onChangeViewState({ sortCol: col, sortAsc: col === 'name' || col === 'faction' });
    }
  };

  const toggleUnitKeyword = (kw: string) => {
    const exists = selectedUnitKeywords.includes(kw);
    const next = exists
      ? selectedUnitKeywords.filter((k) => k !== kw)
      : [...selectedUnitKeywords, kw];
    onChangeViewState({ selectedUnitKeywords: next });
  };

  const toggleSubFaction = (sf: string) => {
    const exists = selectedSubFactions.includes(sf);
    const next = exists
      ? selectedSubFactions.filter((item) => item !== sf)
      : [...selectedSubFactions, sf];
    onChangeViewState({ selectedSubFactions: next });
  };

  const handleSaveWeights = async () => {
    setSavingWeights(true);
    try {
      await onSaveManualWeights(manualWeights);
    } finally {
      setSavingWeights(false);
    }
  };

  const activeModifierChips = useMemo(() => getActiveModifierChips(mods, ctx), [mods, ctx]);

  const activeFilterCount = useMemo(() => {
    let count = selectedSubFactions.length + selectedUnitKeywords.length;
    if (inlineLeaderSelectionsCount > 0) count += 1;
    if (effectiveExpandAllLeaders) count += 1;
    if (direction !== 'defense' && scope !== 'all') count += 1;
    if (direction !== 'defense' && scope === 'all' && weighting !== 'meta') count += 1;
    if (unitSizeMode !== 'min') count += 1;
    if (direction !== 'defense' && weaponMode !== 'both') count += 1;
    if (direction !== 'offense' && refAttackerId !== 'all') count += 1;
    if (abilityMode !== 'passive') count += 1;
    if (direction !== 'defense' && !showVariants) count += 1;
    return count;
  }, [
    selectedSubFactions.length,
    selectedUnitKeywords.length,
    inlineLeaderSelectionsCount,
    effectiveExpandAllLeaders,
    direction,
    scope,
    weighting,
    unitSizeMode,
    weaponMode,
    refAttackerId,
    abilityMode,
    showVariants,
  ]);

  const rolePresets = useMemo(() => {
    const tankArch =
      archetypes.find((a) => a.t >= 11 && a.keywords.some((k) => /vehicle|monster/i.test(k))) ??
      archetypes.find((a) => a.t >= 10);
    const termArch =
      archetypes.find((a) => a.t >= 5 && a.t <= 7 && (a.sv <= 2 || (a.inv != null && a.inv <= 4))) ??
      archetypes.find((a) => a.w >= 3 && a.sv <= 2);
    const hordeArch =
      archetypes.find((a) => a.t <= 4 && a.w === 1 && a.sv >= 5) ??
      archetypes.find((a) => a.t <= 4 && a.w === 1);

    return [
      {
        id: 'allrounder',
        label: 'Allrounder',
        hint: 'Ausgewogener Gesamtwert (Schaden + Haltbarkeit + M + OC)',
        patch: {
          direction: 'combined' as RankingDirection,
          metricScale: 'per_pt' as const,
          offenseWeight: 0.4,
          defenseWeight: 0.35,
          moveWeight: 0.15,
          ocWeight: 0.1,
          scope: 'all' as TargetScopeMode,
          weighting: 'meta' as WeightingMode,
          sortCol: 'primary',
          sortAsc: false,
        },
      },
      {
        id: 'damage',
        label: 'Bester Schaden',
        hint: 'Maximale Offensiv-Effizienz gegen alle Meta-Ziele',
        patch: {
          direction: 'offense' as RankingDirection,
          metricScale: 'per_pt' as const,
          scope: 'all' as TargetScopeMode,
          weighting: 'meta' as WeightingMode,
          sortCol: 'primary',
          sortAsc: false,
        },
      },
      {
        id: 'antitank',
        label: 'Anti-Tank (T12)',
        hint: tankArch ? `Schaden gegen ${tankArch.label}` : 'Schaden gegen Vehicles',
        patch: {
          direction: 'offense' as RankingDirection,
          metricScale: 'per_pt' as const,
          scope: (tankArch ? 'archetype' : 'keyword') as TargetScopeMode,
          selectedArchetypeId: tankArch?.id ?? selectedArchetypeId,
          selectedKeyword: tankArch ? selectedKeyword : 'Vehicle',
          sortCol: 'primary',
          sortAsc: false,
        },
      },
      {
        id: 'antiterm',
        label: 'Anti-Terminator',
        hint: termArch ? `Schaden gegen ${termArch.label}` : 'Schaden gegen Elite-Infanterie',
        patch: {
          direction: 'offense' as RankingDirection,
          metricScale: 'per_pt' as const,
          scope: (termArch ? 'archetype' : 'keyword') as TargetScopeMode,
          selectedArchetypeId: termArch?.id ?? selectedArchetypeId,
          selectedKeyword: termArch ? selectedKeyword : 'Infantry',
          sortCol: 'primary',
          sortAsc: false,
        },
      },
      {
        id: 'antihorde',
        label: 'Anti-Horde',
        hint: hordeArch ? `Schaden gegen ${hordeArch.label}` : 'Schaden gegen Infanterie-Masse',
        patch: {
          direction: 'offense' as RankingDirection,
          metricScale: 'per_pt' as const,
          scope: (hordeArch ? 'archetype' : 'keyword') as TargetScopeMode,
          selectedArchetypeId: hordeArch?.id ?? selectedArchetypeId,
          selectedKeyword: hordeArch ? selectedKeyword : 'Infantry',
          sortCol: 'primary',
          sortAsc: false,
        },
      },
      {
        id: 'tank',
        label: 'Primary-Tank',
        hint: 'Höchste Haltbarkeit pro Punkt für Primary-Marker',
        patch: {
          direction: 'defense' as RankingDirection,
          metricScale: 'per_pt' as const,
          refAttackerId: 'all',
          sortCol: 'primary',
          sortAsc: false,
        },
      },
      {
        id: 'utility',
        label: 'Scoring & Utility',
        hint: 'Bewegung, OC und Standfestigkeit für Secondaries & Screening',
        patch: {
          direction: 'combined' as RankingDirection,
          metricScale: 'per_pt' as const,
          offenseWeight: 0.15,
          defenseWeight: 0.35,
          moveWeight: 0.25,
          ocWeight: 0.25,
          scope: 'all' as TargetScopeMode,
          weighting: 'meta' as WeightingMode,
          sortCol: 'primary',
          sortAsc: false,
        },
      },
    ];
  }, [archetypes, selectedArchetypeId, selectedKeyword]);

  const activePresetId = useMemo(() => {
    for (const p of rolePresets) {
      const pt = p.patch;
      if (pt.direction !== direction || pt.metricScale !== metricScale) continue;
      if (p.id === 'allrounder') {
        if (
          scope === 'all' &&
          weighting === 'meta' &&
          Math.abs(offenseWeight - 0.4) < 0.01 &&
          Math.abs(moveWeight - 0.15) < 0.01 &&
          Math.abs(ocWeight - 0.1) < 0.01
        ) {
          return p.id;
        }
      } else if (p.id === 'utility') {
        if (Math.abs(offenseWeight - 0.15) < 0.01 && Math.abs(moveWeight - 0.25) < 0.01) {
          return p.id;
        }
      } else if (p.id === 'damage') {
        if (scope === 'all' && weighting === 'meta') return p.id;
      } else if (p.id === 'tank') {
        if (refAttackerId === 'all') return p.id;
      } else if (pt.scope === scope) {
        if (pt.scope === 'archetype' && pt.selectedArchetypeId === selectedArchetypeId) return p.id;
        if (pt.scope === 'keyword' && pt.selectedKeyword === selectedKeyword) return p.id;
      }
    }
    return null;
  }, [
    rolePresets,
    direction,
    metricScale,
    scope,
    weighting,
    offenseWeight,
    moveWeight,
    ocWeight,
    refAttackerId,
    selectedArchetypeId,
    selectedKeyword,
  ]);

  const maxPrimaryVal = useMemo(() => {
    let max = 0;
    for (const r of sortedRows) {
      if (direction !== 'defense' && !r.hasKnownLoadout) continue;
      const val =
        direction === 'offense'
          ? metricScale === 'per_pt'
            ? r.efficiency
            : r.expectedDamage
          : direction === 'combined'
          ? computeCombinedMod(r)
          : metricScale === 'per_pt'
          ? r.durabilityPerPt
          : r.durabilityPtsToKill;
      if (val > max) max = val;
    }
    return max;
  }, [sortedRows, direction, metricScale, weightNorm]);

  const handleQuickAddRow = (e: React.MouseEvent, row: UnitRankingRow) => {
    e.stopPropagation();
    if (!onAddToList) return;
    onAddToList({
      datasheetId: row.datasheetId,
      unitSize: row.unitSize,
      variantLabel: row.variantLabel || undefined,
      leaderId: row.leaderId ?? null,
      displayName: row.leaderName ? `${row.name} + ${row.leaderName}` : row.name,
      buffs: unitBuffsByRow[row.rowId],
    });
    setJustAddedRowId(row.rowId);
    window.setTimeout(() => {
      setJustAddedRowId((prev) => (prev === row.rowId ? null : prev));
    }, 1200);
  };

  return (
    <div className="space-y-4">
      {/* Compact Command Bar: 1-Click Role Presets + Main Controls + Slide-Over Drawers */}
      <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl p-3 sm:p-4 space-y-3 shadow-sm">
        {/* 1-Click Tactical Role Presets */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6E8099] shrink-0 mr-1 hidden sm:inline">
            Rollen-Fokus:
          </span>
          {rolePresets.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChangeViewState(preset.patch)}
                title={preset.hint}
                className={`px-2.5 py-1 text-xs rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-amber-500/20 border-amber-400/70 text-amber-200 font-semibold shadow-xs'
                    : 'bg-[#0A0F1A] border-[#1E2B3E] text-[#94A3B8] hover:text-[#E6EDF5] hover:border-[#334663]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {/* Main Always-Visible Row */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#1A2434]">
          <div className="flex flex-wrap items-center gap-2">
            {/* Direction toggle: Offense vs Defense vs Combined */}
            <div className="inline-flex bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]">
              <button
                type="button"
                onClick={() => onChangeViewState({ direction: 'offense' })}
                className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  direction === 'offense'
                    ? 'bg-amber-500 text-[#0A0F1A] font-semibold'
                    : 'text-[#94A3B8] hover:text-[#E6EDF5]'
                }`}
              >
                Schaden
              </button>
              <button
                type="button"
                onClick={() => onChangeViewState({ direction: 'defense' })}
                className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  direction === 'defense'
                    ? 'bg-amber-500 text-[#0A0F1A] font-semibold'
                    : 'text-[#94A3B8] hover:text-[#E6EDF5]'
                }`}
              >
                Haltbarkeit
              </button>
              <button
                type="button"
                onClick={() => onChangeViewState({ direction: 'combined' })}
                className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  direction === 'combined'
                    ? 'bg-amber-500 text-[#0A0F1A] font-semibold'
                    : 'text-[#94A3B8] hover:text-[#E6EDF5]'
                }`}
                title="Multiplikativer Allrounder-Score aus Angriff × Haltbarkeit (belohnt Einheiten, die beides stark können)"
              >
                Gesamt
              </button>
            </div>

            {/* Metric scale */}
            <div className="inline-flex bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]">
              <button
                type="button"
                onClick={() => onChangeViewState({ metricScale: 'per_pt' })}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  metricScale === 'per_pt'
                    ? 'bg-[#1E2B3E] text-[#E6EDF5]'
                    : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                }`}
              >
                Pro Punkt
              </button>
              <button
                type="button"
                onClick={() => onChangeViewState({ metricScale: 'absolute' })}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  metricScale === 'absolute'
                    ? 'bg-[#1E2B3E] text-[#E6EDF5]'
                    : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                }`}
              >
                Absolut
              </button>
            </div>
          </div>

          {/* Search + Drawer Toggles */}
          <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
            <div className="relative flex-1 sm:w-56 sm:flex-initial min-w-[150px]">
              <Search className="w-3.5 h-3.5 text-[#6E8099] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onChangeViewState({ searchQuery: e.target.value })}
                placeholder={showFactionColumn ? 'Einheit, Fraktion, Waffe…' : 'Einheit, Waffe, Keyword…'}
                className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg pl-8 pr-7 py-1.5 text-xs text-[#E6EDF5] placeholder:text-[#5B6E87] focus:outline-none focus:border-amber-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onChangeViewState({ searchQuery: '' })}
                  aria-label="Suche leeren"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6E8099] hover:text-[#E6EDF5] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowFiltersPanel(true)}
              aria-expanded={showFiltersPanel}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                showFiltersPanel || activeFilterCount > 0
                  ? 'bg-[#1B273A] border-amber-500/50 text-amber-200'
                  : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
              <span>Filter</span>
              {activeFilterCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-300 font-mono text-[10px]">
                  {activeFilterCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowModifierPanel(true)}
              aria-expanded={showModifierPanel}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                showModifierPanel || hasActiveMods
                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
                  : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Buffs</span>
              {activeModifierChips.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-[#0A0F1A] font-mono text-[10px] font-bold">
                  {activeModifierChips.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Compact Active-Filter & Modifier Summary Strip */}
        {(activeFilterCount > 0 || activeModifierChips.length > 0 || direction !== 'defense') && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#1A2434] text-[11px]">
            {direction !== 'defense' && (
              <span className="px-2 py-0.5 rounded bg-[#0A0F1A] border border-[#1E2B3E] text-[#94A3B8]">
                Ziel:{' '}
                <strong className="text-[#E6EDF5] font-medium">
                  {scope === 'all'
                    ? weighting === 'meta'
                      ? 'Alle (Meta)'
                      : weighting === 'equal'
                      ? 'Alle (Gleich)'
                      : 'Alle (Manuell)'
                    : scope === 'keyword'
                    ? selectedKeyword
                    : weightedTargets[0]?.label ?? '—'}
                </strong>
              </span>
            )}
            {direction !== 'defense' && (
              <span className="px-2 py-0.5 rounded bg-[#0A0F1A] border border-[#1E2B3E] text-[#94A3B8]">
                Phase:{' '}
                <strong className="text-[#E6EDF5] font-medium">
                  {weaponMode === 'both' ? 'FK + NK' : weaponMode === 'ranged' ? 'Fernkampf' : 'Nahkampf'}
                </strong>
              </span>
            )}
            <span className="px-2 py-0.5 rounded bg-[#0A0F1A] border border-[#1E2B3E] text-[#94A3B8]">
              Abilities:{' '}
              <strong className="text-amber-300 font-medium">
                {abilityMode === 'off' ? 'Aus' : abilityMode === 'passive' ? 'Immer aktiv' : 'Alle'}
              </strong>
            </span>
            {unitSizeMode !== 'min' && (
              <span className="px-2 py-0.5 rounded bg-[#0A0F1A] border border-[#1E2B3E] text-amber-300">
                Größe: {unitSizeMode === 'max' ? 'Größte' : 'Alle'}
              </span>
            )}
            {effectiveExpandAllLeaders && (
              <span className="px-2 py-0.5 rounded bg-violet-500/15 border border-violet-500/40 text-violet-200">
                + Alle Leader
              </span>
            )}
            {selectedSubFactions.map((sf) => (
              <button
                key={sf}
                type="button"
                onClick={() => toggleSubFaction(sf)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-200 hover:bg-amber-500/25 cursor-pointer"
              >
                {sf}
                <X className="w-3 h-3" />
              </button>
            ))}
            {selectedUnitKeywords.map((kw) => (
              <button
                key={kw}
                type="button"
                onClick={() => toggleUnitKeyword(kw)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-200 hover:bg-amber-500/25 cursor-pointer"
              >
                {kw}
                <X className="w-3 h-3" />
              </button>
            ))}
            {activeModifierChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setShowModifierPanel(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-sky-200 hover:bg-sky-500/25 cursor-pointer"
                title="Im Buff-Drawer anpassen"
              >
                <Sparkles className="w-2.5 h-2.5" />
                {chip}
              </button>
            ))}
            {buffedUnitsCount > 0 && (
              <button
                type="button"
                onClick={() => onChangeViewState({ unitBuffsByRow: {} })}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 cursor-pointer"
                title="Alle individuellen Einheiten-Buffs zurücksetzen"
              >
                <Zap className="w-2.5 h-2.5 text-amber-300" />
                {buffedUnitsCount} Einheit{buffedUnitsCount > 1 ? 'en' : ''} gebufft
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Filter & Optionen Slide-Over Drawer */}
      <SlideOverDrawer
        open={showFiltersPanel}
        onClose={() => setShowFiltersPanel(false)}
        title="Filter & Ranking-Optionen"
        subtitle={`${sortedRows.length} angezeigte Einträge`}
        footerText="Änderungen wirken sofort live"
        headerActions={
          activeFilterCount > 0 ? (
            <button
              type="button"
              onClick={() =>
                onChangeViewState({
                  showVariants: true,
                  abilityMode: 'passive',
                  expandAllLeaders: false,
                  selectedLeadersByUnit: {},
                  weaponMode: 'both',
                  unitSizeMode: 'min',
                  refAttackerId: 'all',
                  scope: 'all',
                  weighting: 'meta',
                  selectedUnitKeywords: [],
                  selectedSubFactions: [],
                })
              }
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-[#253347] bg-[#0A0F1A] text-[#94A3B8] hover:text-amber-300 hover:border-amber-500/40 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          ) : null
        }
      >
        <div className="space-y-4">
            {/* Sub-block 1: Darstellung & Trupp-Optionen */}
            <div className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E8099]">
                Darstellung &amp; Trupp-Optionen
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {/* Unit size selector: min / max / all sizes */}
                <div
                  className="inline-flex bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]"
                  title="Wähle, ob Einheiten mit mehreren Truppgrößen (z. B. 3 vs. 6 Aggressors) in kleinster, größter oder allen Größen einzeln bewertet werden"
                >
                  {(
                    [
                      ['min', 'Kleinste Gr.'],
                      ['max', 'Größte Gr.'],
                      ['all', 'Alle Größen'],
                    ] as Array<[UnitSizeMode, string]>
                  ).map(([sz, label]) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => onChangeViewState({ unitSizeMode: sz })}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        unitSizeMode === sz
                          ? 'bg-[#1E2B3E] text-amber-300'
                          : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Weapon variants toggle */}
                {direction !== 'defense' && (
                  <div
                    className="inline-flex bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]"
                    title="Zeigt zusätzlich automatische Waffen-Varianten (z. B. Superfrag vs. Superkrak, Redemptor Plasma +10 Pkt, Repulsor Laser vs. Plasma) gleichzeitig im Ranking"
                  >
                    <button
                      type="button"
                      onClick={() => onChangeViewState({ showVariants: false })}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        !showVariants
                          ? 'bg-[#1E2B3E] text-[#E6EDF5]'
                          : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                      }`}
                    >
                      Standard
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeViewState({ showVariants: true })}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        showVariants
                          ? 'bg-[#1E2B3E] text-amber-300'
                          : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                      }`}
                    >
                      + Varianten
                    </button>
                  </div>
                )}

                {/* Abilities Mode toggle */}
                <div
                  className="inline-flex items-center bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]"
                  title="Datasheet- & Leader-Abilities (offensiv & defensiv): Immer aktiv = dauerhaft gültige Fähigkeiten, Alle (+ bedingt) = zusätzlich situative & 1×/Spiel-Fähigkeiten"
                >
                  <span className="px-2 text-[11px] text-[#6E8099] inline-flex items-center gap-1 whitespace-nowrap">
                    <Sparkles className="w-3 h-3 text-amber-400/80" />
                    Abilities:
                  </span>
                  {(
                    [
                      ['off', 'Aus'],
                      ['passive', 'Immer aktiv'],
                      ['all', 'Alle (+ bedingt)'],
                    ] as Array<[AbilityMode, string]>
                  ).map(([mode, lbl]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onChangeViewState({ abilityMode: mode })}
                      className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        abilityMode === mode
                          ? mode === 'off'
                            ? 'bg-[#1E2B3E] text-[#E6EDF5]'
                            : 'bg-amber-500/20 text-amber-300'
                          : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {/* Faction-wide + Alle Leader toggle */}
                <button
                  type="button"
                  disabled={isAllFactions}
                  onClick={() => onChangeViewState({ expandAllLeaders: !expandAllLeaders })}
                  title={
                    isAllFactions
                      ? 'Wähle zuerst eine einzelne Fraktion, um alle Leader-Kombinationen gleichzeitig zu berechnen.'
                      : 'Erzeugt für alle legalen Einheiten × Leader dieser Fraktion eigene Zeilen direkt in der Rangliste'
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    isAllFactions
                      ? 'bg-[#0A0F1A] border-[#1E2B3E] text-[#54647B] cursor-not-allowed'
                      : effectiveExpandAllLeaders
                      ? 'bg-violet-500/20 border-violet-400/60 text-violet-200 cursor-pointer'
                      : 'bg-[#0A0F1A] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5] hover:border-violet-500/40 cursor-pointer'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  {effectiveExpandAllLeaders ? 'Alle Leader aktiv' : '+ Alle Leader'}
                </button>

                {inlineLeaderSelectionsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onChangeViewState({ selectedLeadersByUnit: {} })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg bg-violet-500/15 border border-violet-500/40 text-violet-200 hover:bg-violet-500/25 cursor-pointer whitespace-nowrap"
                    title="Alle manuell pro Zeile gewählten Leader wieder entfernen"
                  >
                    {inlineLeaderSelectionsCount} Leader-Kombi{inlineLeaderSelectionsCount > 1 ? 's' : ''}
                    <X className="w-3 h-3" />
                  </button>
                )}

                {direction !== 'defense' ? (
                  <div className="inline-flex bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]">
                    {(
                      [
                        ['both', 'Beides'],
                        ['ranged', 'Fernkampf'],
                        ['melee', 'Nahkampf'],
                      ] as Array<[WeaponModeFilter, string]>
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => onChangeViewState({ weaponMode: m })}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          weaponMode === m
                            ? 'bg-[#1E2B3E] text-[#E6EDF5]'
                            : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <select
                    value={refAttackerId}
                    onChange={(e) => onChangeViewState({ refAttackerId: e.target.value })}
                    className="bg-[#0A0F1A] border border-[#253347] rounded-lg px-3 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
                  >
                    <option value="all">Referenz-Angreifer: Alle 4 Profile (gemischt)</option>
                    {REFERENCE_ATTACKERS.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {/* Sub-block 2: Combined Mode 4-Factor Weight Sliders + Reference Attacker */}
            {direction === 'combined' && (
              <div className="pt-3 border-t border-[#1E2B3E] space-y-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E8099]">
                  Kombi-Gewichtung &amp; Gegenrichtung
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-[#8C9DB5] mr-1">Kombi-Profil:</span>
                    {(
                      [
                        { label: 'Allround + M/OC', off: 0.4, def: 0.35, move: 0.15, oc: 0.1 },
                        { label: '50/50 Kampf', off: 0.5, def: 0.5, move: 0, oc: 0 },
                        { label: 'Mission / Scoring', off: 0.2, def: 0.3, move: 0.25, oc: 0.25 },
                        { label: 'Tanky', off: 0.25, def: 0.65, move: 0.05, oc: 0.05 },
                        { label: 'Aggro', off: 0.65, def: 0.25, move: 0.1, oc: 0 },
                      ] as const
                    ).map((preset) => {
                      const isActive =
                        Math.abs(weightNorm.off - preset.off) < 0.02 &&
                        Math.abs(weightNorm.def - preset.def) < 0.02 &&
                        Math.abs(weightNorm.move - preset.move) < 0.02 &&
                        Math.abs(weightNorm.oc - preset.oc) < 0.02;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            onChangeViewState({
                              offenseWeight: preset.off,
                              defenseWeight: preset.def,
                              moveWeight: preset.move,
                              ocWeight: preset.oc,
                            })
                          }
                          className={`px-2.5 py-1 text-[11px] rounded-md border cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-amber-500/20 border-amber-500/60 text-amber-300 font-medium'
                              : 'bg-[#0A0F1A] border-[#253347] text-[#8C9DB5] hover:text-[#E6EDF5]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="w-full sm:w-auto sm:min-w-[280px]">
                    <select
                      value={refAttackerId}
                      onChange={(e) => onChangeViewState({ refAttackerId: e.target.value })}
                      className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-3 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
                    >
                      <option value="all">Haltbarkeit gegen: Alle 4 Referenz-Angreifer (gemischt)</option>
                      {REFERENCE_ATTACKERS.map((a) => (
                        <option key={a.id} value={a.id}>
                          Haltbarkeit gegen: {a.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 bg-[#0A0F1A] border border-[#1A2434] rounded-lg p-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#CBD5E1]">Schaden</span>
                      <strong className="font-mono text-amber-300">
                        {Math.round(weightNorm.off * 100)} %
                      </strong>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(offenseWeight * 100)}
                      onChange={(e) =>
                        onChangeViewState({ offenseWeight: Number(e.target.value) / 100 })
                      }
                      className="w-full accent-amber-500 h-1.5 bg-[#1F2A3C] rounded-lg cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#CBD5E1]">Haltbarkeit</span>
                      <strong className="font-mono text-sky-300">
                        {Math.round(weightNorm.def * 100)} %
                      </strong>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(defenseWeight * 100)}
                      onChange={(e) =>
                        onChangeViewState({ defenseWeight: Number(e.target.value) / 100 })
                      }
                      className="w-full accent-sky-400 h-1.5 bg-[#1F2A3C] rounded-lg cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#CBD5E1]">Bewegung (M)</span>
                      <strong className="font-mono text-emerald-300">
                        {Math.round(weightNorm.move * 100)} %
                      </strong>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(moveWeight * 100)}
                      onChange={(e) =>
                        onChangeViewState({ moveWeight: Number(e.target.value) / 100 })
                      }
                      className="w-full accent-emerald-400 h-1.5 bg-[#1F2A3C] rounded-lg cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#CBD5E1]">OC (Kontrolle)</span>
                      <strong className="font-mono text-violet-300">
                        {Math.round(weightNorm.oc * 100)} %
                      </strong>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(ocWeight * 100)}
                      onChange={(e) =>
                        onChangeViewState({ ocWeight: Number(e.target.value) / 100 })
                      }
                      className="w-full accent-violet-400 h-1.5 bg-[#1F2A3C] rounded-lg cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Sub-block 3: Target Selection */}
            {direction !== 'defense' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-3 border-t border-[#1E2B3E]">
                <div className="lg:col-span-5 space-y-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6E8099] block">
                    Ziel-Auswahl
                  </span>
                  <div className="grid grid-cols-4 gap-1 bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]">
                    {(
                      [
                        ['all', 'Alle'],
                        ['keyword', 'Keyword'],
                        ['archetype', 'Archetyp'],
                        ['datasheet', 'Datasheet'],
                      ] as Array<[TargetScopeMode, string]>
                    ).map(([sc, lbl]) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => onChangeViewState({ scope: sc })}
                        className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          scope === sc
                            ? 'bg-[#1E2B3E] text-amber-300'
                            : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-7 space-y-1">
                  {scope === 'all' && (
                    <>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6E8099] block">
                        Gewichtung über alle Profile
                      </span>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 grid grid-cols-3 gap-1 bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]">
                          {(
                            [
                              ['meta', 'Nach Meta'],
                              ['equal', 'Gleich'],
                              ['manual', 'Manuell'],
                            ] as Array<[WeightingMode, string]>
                          ).map(([wm, lbl]) => (
                            <button
                              key={wm}
                              type="button"
                              onClick={() =>
                                onChangeViewState({
                                  weighting: wm,
                                  ...(wm === 'manual' ? { showManualSliders: true } : {}),
                                })
                              }
                              className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                                weighting === wm
                                  ? 'bg-[#1E2B3E] text-[#E6EDF5]'
                                  : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                        {weighting === 'manual' && (
                          <button
                            type="button"
                            onClick={() =>
                              onChangeViewState({ showManualSliders: !showManualSliders })
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs bg-[#161F2E] hover:bg-[#1E2A3D] border border-[#253347] rounded-lg text-[#E6EDF5] whitespace-nowrap cursor-pointer"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            Regler
                          </button>
                        )}
                      </div>
                    </>
                  )}

                  {scope === 'keyword' && (
                    <>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6E8099] block">
                        Ziel-Keyword-Gruppe
                      </span>
                      <select
                        value={selectedKeyword}
                        onChange={(e) => onChangeViewState({ selectedKeyword: e.target.value })}
                        className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-3 py-2 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
                      >
                        {KEYWORD_GROUPS.map((kw) => (
                          <option key={kw} value={kw}>
                            {kw}
                          </option>
                        ))}
                      </select>
                    </>
                  )}

                  {scope === 'archetype' && (
                    <>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6E8099] block">
                        Ziel-Archetyp
                      </span>
                      <select
                        value={selectedArchetypeId}
                        onChange={(e) => onChangeViewState({ selectedArchetypeId: e.target.value })}
                        className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-3 py-2 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
                      >
                        {archetypes.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label} ({a.pts_per_model} Pkt/Mod)
                          </option>
                        ))}
                      </select>
                    </>
                  )}

                  {scope === 'datasheet' && (
                    <>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6E8099] block">
                        Konkretes Ziel-Datasheet
                      </span>
                      <SearchableUnitSelect
                        datasheets={allDatasheets}
                        value={selectedTargetDsId}
                        onChange={(id) => onChangeViewState({ selectedTargetDsId: id })}
                        ariaLabel="Konkretes Ziel-Datasheet auswählen"
                        placeholder="Ziel-Datasheet, Fraktion oder Keyword suchen…"
                      />
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Sub-block 4: Orden / Fraktionen & Einheiten-Keywords */}
            {isSpaceMarines && availableSubFactions.length > 1 && (
              <div className="pt-3 border-t border-[#1E2B3E] flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-[#8C9DB5] mr-1">
                  Orden / Sub-Fraktion:
                </span>
                <button
                  type="button"
                  onClick={() => onChangeViewState({ selectedSubFactions: [] })}
                  className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                    selectedSubFactions.length === 0
                      ? 'bg-amber-500/20 border-amber-500/60 text-amber-300 font-medium'
                      : 'bg-[#0A0F1A] border-[#253347] text-[#8C9DB5] hover:text-[#E6EDF5]'
                  }`}
                >
                  Alle
                </button>
                {availableSubFactions.map((sf) => {
                  const active = selectedSubFactions.includes(sf);
                  return (
                    <button
                      key={sf}
                      type="button"
                      onClick={() => toggleSubFaction(sf)}
                      className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                        active
                          ? 'bg-amber-500 text-[#0A0F1A] border-amber-400 font-semibold'
                          : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B] hover:text-white'
                      }`}
                    >
                      {sf}
                    </button>
                  );
                })}
              </div>
            )}

            {isAllFactions && availableSubFactions.length > 1 && (
              <div className="pt-3 border-t border-[#1E2B3E] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAllFactionsFilter((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-amber-500/60 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                      Fraktionen filtern
                      {selectedSubFactions.length > 0 && (
                        <span className="text-amber-300 font-semibold">
                          ({selectedSubFactions.length} aktiv)
                        </span>
                      )}
                    </button>
                    {selectedSubFactions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onChangeViewState({ selectedSubFactions: [] })}
                        className="text-xs text-[#8C9DB5] hover:text-amber-300 cursor-pointer"
                      >
                        Zurücksetzen
                      </button>
                    )}
                  </div>
                </div>
                {showAllFactionsFilter && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onChangeViewState({ selectedSubFactions: [] })}
                      className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                        selectedSubFactions.length === 0
                          ? 'bg-amber-500/20 border-amber-500/60 text-amber-300 font-medium'
                          : 'bg-[#0A0F1A] border-[#253347] text-[#8C9DB5] hover:text-[#E6EDF5]'
                      }`}
                    >
                      Alle
                    </button>
                    {availableSubFactions.map((sf) => {
                      const active = selectedSubFactions.includes(sf);
                      return (
                        <button
                          key={sf}
                          type="button"
                          onClick={() => toggleSubFaction(sf)}
                          className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                            active
                              ? 'bg-amber-500 text-[#0A0F1A] border-amber-400 font-semibold'
                              : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B] hover:text-white'
                          }`}
                        >
                          {sf}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-[#1E2B3E] flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-[#8C9DB5] mr-1">
                Einheiten-Keywords:
              </span>
              <button
                type="button"
                onClick={() => onChangeViewState({ selectedUnitKeywords: [] })}
                className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                  selectedUnitKeywords.length === 0
                    ? 'bg-amber-500/20 border-amber-500/60 text-amber-300 font-medium'
                    : 'bg-[#0A0F1A] border-[#253347] text-[#8C9DB5] hover:text-[#E6EDF5]'
                }`}
              >
                Alle
              </button>
              {UNIT_FILTER_KEYWORDS.map((kw) => {
                const active = selectedUnitKeywords.includes(kw);
                return (
                  <button
                    key={kw}
                    type="button"
                    onClick={() => toggleUnitKeyword(kw)}
                    className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500 text-[#0A0F1A] border-amber-400 font-semibold'
                        : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B] hover:text-white'
                    }`}
                  >
                    {kw}
                  </button>
                );
              })}
            </div>

            {/* Manual archetype weighting sliders */}
            {direction !== 'defense' && scope === 'all' && weighting === 'manual' && showManualSliders && (
              <div className="pt-3 border-t border-[#1E2B3E] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#CBD5E1]">
                    Manuelle Archetyp-Gewichte (werden automatisch auf 100 % normiert)
                  </span>
                  <button
                    type="button"
                    disabled={savingWeights}
                    onClick={handleSaveWeights}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-500 hover:bg-amber-400 text-[#0A0F1A] rounded-md transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingWeights ? 'Speichere...' : 'Gewichte speichern'}
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-2.5">
                  {archetypes.map((a) => (
                    <div key={a.id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#CBD5E1] truncate pr-2">{a.label}</span>
                        <span className="font-mono tabular-nums text-amber-300 shrink-0">
                          {manualWeights[a.id] ?? a.weight_manual}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={40}
                        value={manualWeights[a.id] ?? a.weight_manual}
                        onChange={(e) =>
                          setManualWeights((prev) => ({ ...prev, [a.id]: Number(e.target.value) }))
                        }
                        className="w-full accent-amber-500 h-1.5 bg-[#1F2A3C] rounded-lg cursor-pointer"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
        </div>
      </SlideOverDrawer>

      {/* 11th Edition Modifier & Context Slide-Over Drawer */}
      <SlideOverDrawer
        open={showModifierPanel}
        onClose={() => setShowModifierPanel(false)}
        title="11. Edition · Buffs & Kampf-Kontext"
        subtitle="Vergleicht Ränge mit/ohne aktive Modifikatoren (Δ-Rang)"
        footerText={
          activeModifierChips.length > 0
            ? `${activeModifierChips.length} Modifikator(en) aktiv`
            : 'Keine Modifikatoren aktiv'
        }
        headerActions={
          activeModifierChips.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                onChangeMods(EMPTY_MODS);
                onChangeCtx(DEFAULT_CTX);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-[#253347] bg-[#0A0F1A] text-[#94A3B8] hover:text-red-300 hover:border-red-500/40 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          ) : null
        }
      >
        <ModifierPanel
          mods={mods}
          ctx={ctx}
          rules={rules}
          onChangeMods={onChangeMods}
          onChangeCtx={onChangeCtx}
          open={true}
          onOpenChange={() => {}}
        />
      </SlideOverDrawer>

      {/* High-Density Ranking Table */}
      <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl overflow-hidden shadow-sm">
        <div className="px-4 py-3 border-b border-[#1E2B3E] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#E6EDF5]">
                {direction === 'offense'
                  ? metricScale === 'per_pt'
                    ? 'Fraktions-Ranking: Beste Punkte-Effizienz (Angriff)'
                    : 'Fraktions-Ranking: Höchster Gesamtschaden (Absolut)'
                  : direction === 'combined'
                  ? metricScale === 'per_pt'
                    ? hasMoveOrOcWeight
                      ? 'Fraktions-Ranking: Gesamt-Effizienz (Schaden × Haltbarkeit × M × OC pro Punkt)'
                      : 'Fraktions-Ranking: Gesamt-Effizienz (Schaden × Haltbarkeit pro Punkt)'
                    : hasMoveOrOcWeight
                    ? 'Fraktions-Ranking: Gesamt-Kampfwert (Schaden × Haltbarkeit × M × OC absolut)'
                    : 'Fraktions-Ranking: Gesamt-Kampfwert (Schaden × Haltbarkeit absolut)'
                  : metricScale === 'per_pt'
                  ? 'Fraktions-Ranking: Beste Haltbarkeit pro Punkt (Gegenrichtung)'
                  : 'Fraktions-Ranking: Höchste Gesamthaltbarkeit (Absolut)'}
              </h2>
              <p className="text-xs text-[#8C9DB5] mt-0.5">
                {sortedRows.length} Einträge ·{' '}
                {direction === 'defense'
                  ? 'Referenz-Angreifer-Punkte bis Wipe'
                  : `Ziel: ${
                      scope === 'all'
                        ? `Alle Archetypen (${weighting === 'meta' ? 'Meta' : weighting === 'equal' ? 'Gleich' : 'Manuell'})`
                        : scope === 'keyword'
                        ? `Keyword ${selectedKeyword}`
                        : weightedTargets[0]?.label ?? '—'
                    }`}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowReadingGuide((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border transition-colors cursor-pointer ${
                  showReadingGuide
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                    : 'bg-[#0A0F1A] border-[#1E2B3E] text-[#8C9DB5] hover:text-[#E6EDF5]'
                }`}
              >
                <Info className="w-3 h-3" />
                Lesehilfe
              </button>
              <span className="hidden sm:inline text-xs text-[#8C9DB5]">
                Zeile anklicken → Detail
              </span>
            </div>
          </div>

          {showReadingGuide && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#8C9DB5] bg-[#0A0F1A] border border-[#1E2B3E] rounded-lg px-3 py-2">
              {direction === 'offense' ? (
                <>
                  <span>
                    <strong className="text-[#CBD5E1] font-medium">Punkte-Effizienz</strong> = wie viel % der eigenen Punkte in 1 Aktivierung am Ziel ausgeschaltet werden
                  </span>
                  <span>
                    <strong className="text-[#CBD5E1] font-medium">Ø Schaden (Wounds)</strong> = verlorene Lebenspunkte nach Rüstung/FNP/Overkill
                  </span>
                  <span>
                    <strong className="text-[#CBD5E1] font-medium">Ø tote Modelle</strong> = komplett ausgeschaltete Modelle
                  </span>
                </>
              ) : direction === 'combined' ? (
                <>
                  <span>
                    <strong className="text-[#CBD5E1] font-medium">Kombi-Score</strong> = geometrisches Mittel aus Schaden ({Math.round(weightNorm.off * 100)} %) · Haltbarkeit ({Math.round(weightNorm.def * 100)} %)
                    {weightNorm.move > 0 ? ` · Bewegung (${Math.round(weightNorm.move * 100)} %)` : ''}
                    {weightNorm.oc > 0 ? ` · OC (${Math.round(weightNorm.oc * 100)} %)` : ''}
                  </span>
                  <span>
                    <strong className="text-[#CBD5E1] font-medium">M / OC</strong> = Bewegung in Zoll &amp; Trupp-OC
                  </span>
                </>
              ) : (
                <>
                  <span>
                    <strong className="text-[#CBD5E1] font-medium">Haltbarkeit / Pkt</strong> = benötigte Angreifer-Punkte ÷ eigene Punkte (höher = zäher)
                  </span>
                  <span>
                    <strong className="text-[#CBD5E1] font-medium">Angreifer-Pkt bis Wipe</strong> = erwartete Punkte des Referenz-Angreifers zur Auslöschung
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                <th
                  className="py-2.5 px-3 w-14 text-right font-mono"
                  title="Platzierung nach der aktuell gewählten Hauptmetrik (1 = bester Wert)"
                >
                  <button
                    type="button"
                    onClick={() => toggleSort('primary')}
                    className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                  >
                    Rang
                  </button>
                </th>
                {hasActiveMods && (
                  <th
                    className="py-2.5 px-2 w-20 text-center"
                    title="Rang-Verschiebung durch die aktiven Modifikatoren im Vergleich zum Grundprofil (z. B. +3 = 3 Plätze aufgestiegen)"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort('delta')}
                      className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                    >
                      Δ-Rang <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                )}
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                  >
                    Einheit <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                {showFactionColumn && (
                  <th className="hidden md:table-cell py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('faction')}
                      className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                    >
                      {isSpaceMarines ? 'Fraktion / Orden' : 'Fraktion'}{' '}
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                )}
                <th
                  className="py-2.5 px-3 text-right"
                  title="Punktekosten der Einheit in der Standard-Truppgröße"
                >
                  <button
                    type="button"
                    onClick={() => toggleSort('pts')}
                    className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                  >
                    Pkt <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th
                  className="py-2.5 px-3 text-right"
                  title={
                    direction === 'offense'
                      ? metricScale === 'per_pt'
                        ? 'Erwartete ausgeschaltete Ziel-Punkte geteilt durch eigene Punktekosten (100 % = holt eigene Punkte in 1 Aktivierung rein)'
                        : 'Durchschnittlich verursachte verlorene Lebenspunkte (Wounds) beim Ziel nach Rüstungswurf, Retter, FNP und Overkill'
                      : direction === 'combined'
                      ? metricScale === 'per_pt'
                        ? 'Multiplikativer Allrounder-Score: (Angriffs-Effizienz)^w × (Haltbarkeit/Pkt)^(1−w) × 100'
                        : 'Multiplikativer Gesamtwert in Punkten: (Ø ausgeschaltete Pkt)^w × (Angreifer-Pkt bis Wipe)^(1−w)'
                      : metricScale === 'per_pt'
                      ? 'Wie viele Punkte an Referenz-Angreifern nötig sind, um 1 Punkt dieser Einheit auszulöschen (höher = haltbarer pro Punkt)'
                      : 'Erwartete Punktekosten des Referenz-Angreifers, um die gesamte Einheit auszulöschen'
                  }
                >
                  <button
                    type="button"
                    onClick={() => toggleSort('primary')}
                    className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 cursor-pointer"
                  >
                    {direction === 'offense'
                      ? metricScale === 'per_pt'
                        ? 'Punkte-Effizienz'
                        : 'Ø Schaden (Wounds)'
                      : direction === 'combined'
                      ? metricScale === 'per_pt'
                        ? 'Kombi-Score'
                        : 'Kombi-Wert'
                      : metricScale === 'per_pt'
                      ? 'Haltbarkeit / Pkt'
                      : 'Angreifer-Pkt bis Wipe'}
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                {hasActiveMods && (
                  <th
                    className="py-2.5 px-3 text-right"
                    title="Veränderung der Hauptmetrik durch die aktuell aktivierten Modifikatoren im Vergleich zum Grundprofil"
                  >
                    Δ durch Mods
                  </th>
                )}
                <th
                  className="hidden sm:table-cell py-2.5 px-3 text-right"
                  title={
                    direction === 'offense'
                      ? metricScale === 'per_pt'
                        ? 'Durchschnittlich verursachte verlorene Lebenspunkte (Wounds) beim Ziel nach Rüstungswurf, Retter, FNP und Overkill'
                        : 'Erwartete ausgeschaltete Ziel-Punkte geteilt durch eigene Punktekosten'
                      : direction === 'combined'
                      ? metricScale === 'per_pt'
                        ? 'Angriffs-Effizienz (ausgeschaltete Ziel-Punkte pro eigenem Punkt)'
                        : 'Erwartete ausgeschaltete Ziel-Punkte in 1 Aktivierung'
                      : metricScale === 'per_pt'
                      ? 'Erwartete Punktekosten des Referenz-Angreifers, um die gesamte Einheit auszulöschen'
                      : 'Benötigte Angreifer-Punkte geteilt durch eigene Punktekosten'
                  }
                >
                  <button
                    type="button"
                    onClick={() => toggleSort('secondary')}
                    className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                  >
                    {direction === 'offense'
                      ? metricScale === 'per_pt'
                        ? 'Ø Schaden (Wounds)'
                        : 'Punkte-Effizienz'
                      : direction === 'combined'
                      ? metricScale === 'per_pt'
                        ? 'Angriff (Eff.)'
                        : 'Angriff (Pkt)'
                      : metricScale === 'per_pt'
                      ? 'Angreifer-Pkt bis Wipe'
                      : 'Haltbarkeit / Pkt'}
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                {direction === 'offense' ? (
                  <th
                    className="hidden lg:table-cell py-2.5 px-3 text-right"
                    title="Durchschnittliche Anzahl vollständig ausgeschalteter gegnerischer Modelle pro Aktivierung"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort('kills')}
                      className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                    >
                      Ø tote Modelle <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                ) : direction === 'combined' ? (
                  <th
                    className="hidden lg:table-cell py-2.5 px-3 text-right"
                    title="Haltbarkeit gegen die gewählten Referenz-Angreifer"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort('kills')}
                      className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                    >
                      {metricScale === 'per_pt' ? 'Haltbarkeit / Pkt' : 'Haltbarkeit (Pkt)'}{' '}
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                ) : (
                  <th className="hidden lg:table-cell py-2.5 px-3 text-right">Defensiv-Profil</th>
                )}
                <th
                  className="hidden md:table-cell py-2.5 px-2 text-right whitespace-nowrap"
                  title="Bewegung (Move in Zoll)"
                >
                  <button
                    type="button"
                    onClick={() => toggleSort('move')}
                    className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                  >
                    M <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th
                  className="hidden md:table-cell py-2.5 px-2 text-right whitespace-nowrap"
                  title={
                    metricScale === 'per_pt'
                      ? 'Trupp-OC (Sortierung nach OC pro 100 Punkte)'
                      : 'Gesamter OC des Trupps (Modelle × OC pro Modell)'
                  }
                >
                  <button
                    type="button"
                    onClick={() => toggleSort('oc')}
                    className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                  >
                    OC <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th
                  className="hidden xl:table-cell py-2.5 px-3"
                  title="Exakte Waffen und Anzahlen, die in dieser Zeile gewertet werden (zum Anpassen Zeile anklicken)"
                >
                  Gewertete Bewaffnung
                </th>
                <th className="py-2.5 px-2 w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2434] text-sm">
              {sortedRows.map((row) => {
                const disabled = direction !== 'defense' && !row.hasKnownLoadout;
                const rankInfo = rankInfoById.get(row.rowId);
                const rank = rankInfo?.rank ?? null;
                const rankDelta = rankInfo?.rankDelta ?? 0;

                const primaryVal =
                  direction === 'offense'
                    ? metricScale === 'per_pt'
                      ? row.efficiency
                      : row.expectedDamage
                    : direction === 'combined'
                    ? computeCombinedMod(row)
                    : metricScale === 'per_pt'
                    ? row.durabilityPerPt
                    : row.durabilityPtsToKill;

                const modDeltaVal =
                  direction === 'offense'
                    ? metricScale === 'per_pt'
                      ? row.efficiencyDelta
                      : row.damageDelta
                    : direction === 'combined'
                    ? computeCombinedMod(row) - computeCombinedBase(row)
                    : metricScale === 'per_pt'
                    ? row.durabilityDelta
                    : row.durabilityPtsDelta;

                return (
                  <tr
                    key={row.rowId}
                    onClick={() =>
                      onSelectUnit(
                        row.datasheetId,
                        row.unitSize,
                        row.variantId !== 'base' && !row.leaderId ? row.variantWeapons : undefined,
                        row.variantLabel || undefined,
                        row.leaderId
                      )
                    }
                    className={`h-10 transition-colors cursor-pointer ${
                      disabled
                        ? 'opacity-45 bg-[#0D131F] hover:bg-[#131C2D]'
                        : row.leaderId
                        ? 'bg-violet-950/15 hover:bg-violet-950/30'
                        : 'hover:bg-[#162033]'
                    }`}
                  >
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-xs">
                      <span
                        className={
                          rank === 1
                            ? 'text-amber-300 font-bold'
                            : rank === 2
                            ? 'text-slate-200 font-semibold'
                            : rank === 3
                            ? 'text-amber-500 font-semibold'
                            : 'text-[#8C9DB5]'
                        }
                      >
                        {rank !== null ? `#${rank}` : '—'}
                      </span>
                    </td>

                    {hasActiveMods && (
                      <td className="py-2 px-2 text-center font-mono tabular-nums text-xs">
                        {rankDelta > 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-emerald-400 font-medium">
                            <ArrowUp className="w-3 h-3" />+{rankDelta}
                          </span>
                        ) : rankDelta < 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-red-400 font-medium">
                            <ArrowDown className="w-3 h-3" />
                            {rankDelta}
                          </span>
                        ) : (
                          <span className="text-[#54647B]">0</span>
                        )}
                      </td>
                    )}

                    <td className="py-2 px-3">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium text-[#E6EDF5]">{row.name}</span>
                        {row.leaderName ? (
                          <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded border bg-violet-500/15 border-violet-400/50 text-violet-200 font-medium">
                            <Users className="w-3 h-3" />+ {row.leaderName}
                          </span>
                        ) : row.variantLabel ? (
                          <span
                            className={`text-[11px] px-1.5 py-0.2 rounded border ${
                              row.isCustomVariant
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                : 'bg-sky-500/10 border-sky-500/30 text-sky-300'
                            }`}
                          >
                            {row.variantLabel}
                          </span>
                        ) : null}
                        <span className="text-xs text-[#6E8099]">
                          {row.unitSize} Mod. · {row.role}
                        </span>
                        {!row.leaderId &&
                          row.variantId === 'base' &&
                          (() => {
                            const visibleAvailableIds = row.availableLeaderIds.filter(
                              isLeaderAllowedForChapter
                            );
                            if (visibleAvailableIds.length === 0) return null;
                            const activeSelectedCount = (
                              selectedLeadersByUnit[row.datasheetId] ?? []
                            ).filter(isLeaderAllowedForChapter).length;
                            return (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLeaderPickerQuery('');
                                  setLeaderPickerUnitId(row.datasheetId);
                                }}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] rounded border transition-colors cursor-pointer ${
                                  activeSelectedCount > 0
                                    ? 'bg-violet-500/20 border-violet-400/60 text-violet-200 font-medium'
                                    : 'bg-[#0B111B] border-[#253347] text-[#8C9DB5] hover:text-violet-200 hover:border-violet-400/50'
                                }`}
                                title="Leader für diese Einheit auswählen — jede Auswahl erzeugt eine eigene Zeile in der Rangliste"
                              >
                                <Users className="w-3 h-3" />
                                {activeSelectedCount > 0
                                  ? `${activeSelectedCount} Leader`
                                  : `+ Leader (${visibleAvailableIds.length})`}
                              </button>
                            );
                          })()}
                      </div>
                      {(row.activeAbilityBadges.length > 0 ||
                        (row.activeUnitBuffChips && row.activeUnitBuffChips.length > 0)) && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {(row.activeUnitBuffChips ?? []).map((chip) => (
                            <button
                              key={`ub-${chip}`}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setBuffPickerRowId(row.rowId);
                              }}
                              title="Individuellen Einheiten-Buff bearbeiten"
                              className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.2 rounded bg-cyan-500/15 border border-cyan-400/45 text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                            >
                              <Zap className="w-2.5 h-2.5 text-amber-300" />
                              {chip}
                            </button>
                          ))}
                          {row.activeAbilityBadges.slice(0, 2).map((b, i) => (
                            <span
                              key={i}
                              className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/10 border border-amber-500/25 text-amber-200/90"
                            >
                              {b}
                            </span>
                          ))}
                          {row.activeAbilityBadges.length > 2 && (
                            <span className="text-[10px] text-[#6E8099]">
                              +{row.activeAbilityBadges.length - 2}
                            </span>
                          )}
                        </div>
                      )}
                    </td>

                    {showFactionColumn && (
                      <td className="hidden md:table-cell py-2 px-3 text-xs whitespace-nowrap">
                        <span
                          className={
                            isSpaceMarines && row.subFaction !== 'Adeptus Astartes'
                              ? 'text-amber-200/90 font-medium'
                              : 'text-[#94A3B8]'
                          }
                        >
                          {getRowFactionDisplay(row)}
                        </span>
                      </td>
                    )}

                    <td
                      className="py-2 px-3 text-right font-mono tabular-nums text-xs text-[#CBD5E1] whitespace-nowrap"
                      title={
                        row.leaderPts > 0
                          ? `Trupp ${row.pts - row.leaderPts} Pkt + Leader ${row.leaderPts} Pkt`
                          : row.wargearExtraPts > 0
                          ? `Basis ${row.pts - row.wargearExtraPts} Pkt + ${row.wargearExtraPts} Pkt Ausrüstung`
                          : undefined
                      }
                    >
                      {row.pts}
                      {row.leaderPts > 0 ? (
                        <span className="text-[10px] text-violet-300/90 ml-1">
                          +{row.leaderPts}L
                        </span>
                      ) : row.wargearExtraPts > 0 ? (
                        <span className="text-[10px] text-amber-300/90 ml-1">
                          +{row.wargearExtraPts}
                        </span>
                      ) : null}
                    </td>

                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-[#E6EDF5] min-w-[106px]">
                      <div>
                        {disabled
                          ? '—'
                          : direction === 'offense'
                          ? metricScale === 'per_pt'
                            ? `${fmtDe(primaryVal * 100, 1)} %`
                            : `${fmtDe(primaryVal, 2)} W`
                          : direction === 'combined'
                          ? metricScale === 'per_pt'
                            ? `${fmtDe(primaryVal * 100, 1)}`
                            : hasMoveOrOcWeight
                            ? `${fmtDe(primaryVal, 1)}`
                            : `${fmtDe(primaryVal, 0)} Pkt`
                          : metricScale === 'per_pt'
                          ? `${fmtDe(primaryVal, 2)}×`
                          : `${fmtDe(primaryVal, 0)} Pkt`}
                      </div>
                      {!disabled && maxPrimaryVal > 0 && (
                        <div className="mt-1 h-1 w-full bg-[#0A0F1A] rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              direction === 'defense'
                                ? 'bg-sky-400/80'
                                : direction === 'combined'
                                ? 'bg-emerald-400/80'
                                : 'bg-amber-400/85'
                            }`}
                            style={{
                              width: `${Math.max(4, Math.min(100, Math.round((primaryVal / maxPrimaryVal) * 100)))}%`,
                            }}
                          />
                        </div>
                      )}
                    </td>

                    {hasActiveMods && (
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-xs">
                        {disabled || Math.abs(modDeltaVal) < 1e-4 ? (
                          <span className="text-[#54647B]">0,00</span>
                        ) : (
                          <span className={modDeltaVal > 0 ? 'text-emerald-400' : 'text-red-400'}>
                            {modDeltaVal > 0 ? '+' : ''}
                            {direction === 'offense'
                              ? metricScale === 'per_pt'
                                ? `${fmtDe(modDeltaVal * 100, 1)} pp`
                                : `${fmtDe(modDeltaVal, 2)} W`
                              : direction === 'combined'
                              ? metricScale === 'per_pt'
                                ? `${fmtDe(modDeltaVal * 100, 1)}`
                                : hasMoveOrOcWeight
                                ? `${fmtDe(modDeltaVal, 1)}`
                                : `${fmtDe(modDeltaVal, 0)} Pkt`
                              : metricScale === 'per_pt'
                              ? `${fmtDe(modDeltaVal, 2)}×`
                              : `${fmtDe(modDeltaVal, 0)} Pkt`}
                          </span>
                        )}
                      </td>
                    )}

                    <td className="hidden sm:table-cell py-2 px-3 text-right font-mono tabular-nums text-xs text-[#CBD5E1]">
                      {disabled
                        ? '—'
                        : direction === 'offense'
                        ? metricScale === 'per_pt'
                          ? `${fmtDe(row.expectedDamage, 2)} W`
                          : `${fmtDe(row.efficiency * 100, 1)} %`
                        : direction === 'combined'
                        ? metricScale === 'per_pt'
                          ? `${fmtDe(row.efficiency * 100, 1)} %`
                          : `${fmtDe(row.expectedPtsKilled, 0)} Pkt`
                        : metricScale === 'per_pt'
                        ? `${fmtDe(row.durabilityPtsToKill, 0)} Pkt`
                        : `${fmtDe(row.durabilityPerPt, 2)}×`}
                    </td>

                    {direction === 'offense' ? (
                      <td className="hidden lg:table-cell py-2 px-3 text-right font-mono tabular-nums text-xs text-[#CBD5E1]">
                        {disabled ? '—' : `${fmtDe(row.expectedModelsKilled, 2)} Mod.`}
                      </td>
                    ) : direction === 'combined' ? (
                      <td className="hidden lg:table-cell py-2 px-3 text-right font-mono tabular-nums text-xs text-sky-300/90">
                        {metricScale === 'per_pt'
                          ? `${fmtDe(row.durabilityPerPt, 2)}×`
                          : `${fmtDe(row.durabilityPtsToKill, 0)} Pkt`}
                      </td>
                    ) : (
                      <td
                        className="hidden lg:table-cell py-2 px-3 text-right font-mono tabular-nums text-xs text-[#94A3B8]"
                        title={formatInvTooltip({
                          inv: row.inv,
                          inv_ranged: row.invRanged,
                          inv_melee: row.invMelee,
                          inv_conditional: row.invConditional,
                        })}
                      >
                        {(() => {
                          const invLabel = formatInvShort({
                            inv: row.inv,
                            inv_ranged: row.invRanged,
                            inv_melee: row.invMelee,
                            inv_conditional: row.invConditional,
                          });
                          return (
                            <>
                              T{row.t} · {row.sv}+{invLabel ? `/${invLabel}` : ''} · W{row.w}
                              {row.fnp ? ` · FNP ${row.fnp}+` : ''}
                              {row.damageReduction > 0 ? ` · −${row.damageReduction}D` : ''}
                            </>
                          );
                        })()}
                      </td>
                    )}

                    <td className="hidden md:table-cell py-2 px-2 text-right font-mono tabular-nums text-xs text-emerald-300/90 whitespace-nowrap">
                      {row.m}&quot;
                    </td>

                    <td
                      className="hidden md:table-cell py-2 px-2 text-right font-mono tabular-nums text-xs whitespace-nowrap"
                      title={`${getTotalOc(row)} Trupp-OC (${row.oc}/Mod.) · ${fmtDe(getOcPer100Pts(row), 1)} OC pro 100 Pkt`}
                    >
                      <div className="text-violet-300/90">{getTotalOc(row)}</div>
                      {metricScale === 'per_pt' && (
                        <div className="text-[10px] text-[#6E8099]">
                          {fmtDe(getOcPer100Pts(row), 1)}/100P
                        </div>
                      )}
                    </td>

                    <td
                      className="hidden xl:table-cell py-2 px-3 text-xs max-w-[260px]"
                      title={
                        row.evaluatedWeapons.length > 0
                          ? `${row.evaluatedWeapons
                              .map((w) => `${w.count}× ${w.name}`)
                              .join(' · ')} (Quelle: ${loadoutSourceLabel(row.loadoutSource)})`
                          : `Quelle: ${loadoutSourceLabel(row.loadoutSource)}`
                      }
                    >
                      {row.evaluatedWeapons.length > 0 ? (
                        <div className="space-y-0.5">
                          <div className="text-[#CBD5E1] truncate">
                            {row.evaluatedWeapons
                              .slice(0, 2)
                              .map((w) => `${w.count}× ${w.name}`)
                              .join(', ')}
                            {row.evaluatedWeapons.length > 2 && (
                              <span className="text-amber-300/90 ml-1">
                                +{row.evaluatedWeapons.length - 2}
                              </span>
                            )}
                          </div>
                          <div
                            className={`text-[10px] ${
                              row.loadoutSource === 'manual'
                                ? 'text-amber-300'
                                : 'text-[#6E8099]'
                            }`}
                          >
                            {loadoutSourceLabel(row.loadoutSource)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[#6E8099]">
                          {!row.hasKnownLoadout
                            ? 'Unbekannt'
                            : weaponMode === 'ranged'
                            ? 'Keine Fernkampfwaffen'
                            : weaponMode === 'melee'
                            ? 'Keine Nahkampfwaffen'
                            : 'Keine Waffen'}
                        </span>
                      )}
                    </td>

                    <td className="py-2 px-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {(() => {
                          const rowBuffCount = row.activeUnitBuffChips?.length ?? 0;
                          return (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setBuffPickerRowId(row.rowId);
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                                rowBuffCount > 0
                                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                                  : 'bg-[#0A0F1A] border-[#253347] text-[#8C9DB5] hover:border-amber-500/50 hover:text-amber-200'
                              }`}
                              title="Individuelle Buffs (Oath, +1 AP, AoC, FNP usw.) nur für diese Einheit setzen"
                            >
                              <Zap className="w-3 h-3" />
                              {rowBuffCount > 0 ? rowBuffCount : 'Buff'}
                            </button>
                          );
                        })()}
                        {onAddToList && (
                          <button
                            type="button"
                            onClick={(e) => handleQuickAddRow(e, row)}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                              justAddedRowId === row.rowId
                                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300'
                            }`}
                            title="Einheit direkt zur eigenen Armeeliste hinzufügen"
                          >
                            {justAddedRowId === row.rowId ? (
                              <>
                                <Check className="w-3 h-3" />
                                Liste
                              </>
                            ) : (
                              <>
                                <Plus className="w-3 h-3" />
                                Liste
                              </>
                            )}
                          </button>
                        )}
                        <ChevronRight className="w-4 h-4 text-[#54647B]" />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Native Mobile Unit Cards (< md) */}
        <div className="md:hidden divide-y divide-[#1A2434]">
          {sortedRows.map((row) => {
            const disabled = direction !== 'defense' && !row.hasKnownLoadout;
            const rankInfo = rankInfoById.get(row.rowId);
            const rank = rankInfo?.rank ?? null;
            const rankDelta = rankInfo?.rankDelta ?? 0;
            const primaryVal =
              direction === 'offense'
                ? metricScale === 'per_pt'
                  ? row.efficiency
                  : row.expectedDamage
                : direction === 'combined'
                ? computeCombinedMod(row)
                : metricScale === 'per_pt'
                ? row.durabilityPerPt
                : row.durabilityPtsToKill;
            const barPct =
              !disabled && maxPrimaryVal > 0
                ? Math.max(4, Math.min(100, Math.round((primaryVal / maxPrimaryVal) * 100)))
                : 0;
            const visibleAvailableIds = row.availableLeaderIds.filter(isLeaderAllowedForChapter);
            const activeSelectedCount = (selectedLeadersByUnit[row.datasheetId] ?? []).filter(
              isLeaderAllowedForChapter
            ).length;

            const primaryLabel = disabled
              ? '—'
              : direction === 'offense'
              ? metricScale === 'per_pt'
                ? `${fmtDe(primaryVal * 100, 1)} %`
                : `${fmtDe(primaryVal, 2)} W`
              : direction === 'combined'
              ? metricScale === 'per_pt'
                ? `${fmtDe(primaryVal * 100, 1)}`
                : hasMoveOrOcWeight
                ? `${fmtDe(primaryVal, 1)}`
                : `${fmtDe(primaryVal, 0)} Pkt`
              : metricScale === 'per_pt'
              ? `${fmtDe(primaryVal, 2)}×`
              : `${fmtDe(primaryVal, 0)} Pkt`;

            const secondaryLabel = disabled
              ? '—'
              : direction === 'offense'
              ? metricScale === 'per_pt'
                ? `${fmtDe(row.expectedDamage, 2)} W`
                : `${fmtDe(row.efficiency * 100, 1)} %`
              : direction === 'combined'
              ? metricScale === 'per_pt'
                ? `Off ${fmtDe(row.efficiency * 100, 0)}% · Def ${fmtDe(row.durabilityPerPt, 2)}×`
                : `Off ${fmtDe(row.expectedPtsKilled, 0)} · Def ${fmtDe(row.durabilityPtsToKill, 0)}`
              : metricScale === 'per_pt'
              ? `${fmtDe(row.durabilityPtsToKill, 0)} Pkt Wipe`
              : `${fmtDe(row.durabilityPerPt, 2)}×`;

            return (
              <div
                key={`mob_${row.rowId}`}
                onClick={() =>
                  onSelectUnit(
                    row.datasheetId,
                    row.unitSize,
                    row.variantId !== 'base' && !row.leaderId ? row.variantWeapons : undefined,
                    row.variantLabel || undefined,
                    row.leaderId
                  )
                }
                className={`p-3.5 space-y-2.5 active:bg-[#162033] transition-colors cursor-pointer ${
                  disabled ? 'opacity-50 bg-[#0D131F]' : row.leaderId ? 'bg-violet-950/15' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-xs font-mono tabular-nums px-1.5 py-0.5 rounded bg-[#0A0F1A] border border-[#1E2B3E] ${
                          rank === 1
                            ? 'text-amber-300 font-bold border-amber-500/40'
                            : rank === 2
                            ? 'text-slate-200 font-semibold'
                            : rank === 3
                            ? 'text-amber-500 font-semibold'
                            : 'text-[#8C9DB5]'
                        }`}
                      >
                        {rank !== null ? `#${rank}` : '—'}
                      </span>
                      {hasActiveMods && rankDelta !== 0 && (
                        <span
                          className={`text-[11px] font-mono tabular-nums font-semibold ${
                            rankDelta > 0 ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {rankDelta > 0 ? `+${rankDelta}` : rankDelta}
                        </span>
                      )}
                      <span className="text-sm font-semibold text-[#E6EDF5] truncate">
                        {row.name}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-[#8C9DB5]">
                      <span>
                        {row.unitSize} Mod. · {row.role}
                      </span>
                      {showFactionColumn && <span>· {getRowFactionDisplay(row)}</span>}
                      {row.leaderName && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-violet-500/15 border border-violet-400/40 text-violet-200">
                          <Users className="w-3 h-3" />+ {row.leaderName}
                        </span>
                      )}
                      {!row.leaderName && row.variantLabel && (
                        <span className="px-1.5 py-0.2 rounded bg-sky-500/10 border border-sky-500/30 text-sky-300">
                          {row.variantLabel}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-base font-mono font-bold tabular-nums text-[#E6EDF5]">
                      {primaryLabel}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5]">
                      {row.pts} Pkt · {secondaryLabel}
                    </div>
                  </div>
                </div>

                {!disabled && barPct > 0 && (
                  <div className="h-1.5 w-full bg-[#0A0F1A] rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        direction === 'defense'
                          ? 'bg-sky-400/80'
                          : direction === 'combined'
                          ? 'bg-emerald-400/80'
                          : 'bg-amber-400/85'
                      }`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-[#7D8FA8]">
                    <span className="text-emerald-300/90">M{row.m}&quot;</span>
                    <span>·</span>
                    <span className="text-violet-300/90">{getTotalOc(row)} OC</span>
                    {(row.activeUnitBuffChips ?? []).slice(0, 2).map((chip) => (
                      <span
                        key={`mub-${chip}`}
                        className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-cyan-500/15 border border-cyan-400/45 text-cyan-200"
                      >
                        ⚡ {chip}
                      </span>
                    ))}
                    {row.activeAbilityBadges.slice(0, 1).map((b, i) => (
                      <span
                        key={i}
                        className="font-sans text-[10px] px-1.5 py-0.2 rounded bg-amber-500/10 border border-amber-500/25 text-amber-200/90"
                      >
                        {b}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setBuffPickerRowId(row.rowId);
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border cursor-pointer ${
                        (row.activeUnitBuffChips?.length ?? 0) > 0
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                          : 'bg-[#0A0F1A] border-[#253347] text-[#8C9DB5]'
                      }`}
                    >
                      <Zap className="w-3 h-3" />
                      {(row.activeUnitBuffChips?.length ?? 0) > 0
                        ? row.activeUnitBuffChips!.length
                        : 'Buff'}
                    </button>

                    {!row.leaderId && row.variantId === 'base' && visibleAvailableIds.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLeaderPickerQuery('');
                          setLeaderPickerUnitId(row.datasheetId);
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border cursor-pointer ${
                          activeSelectedCount > 0
                            ? 'bg-violet-500/20 border-violet-400/60 text-violet-200'
                            : 'bg-[#0A0F1A] border-[#253347] text-[#8C9DB5]'
                        }`}
                      >
                        <Users className="w-3 h-3" />
                        {activeSelectedCount > 0 ? `${activeSelectedCount}L` : 'Leader'}
                      </button>
                    )}

                    {onAddToList && (
                      <button
                        type="button"
                        onClick={(e) => handleQuickAddRow(e, row)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border cursor-pointer ${
                          justAddedRowId === row.rowId
                            ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                            : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                        }`}
                      >
                        {justAddedRowId === row.rowId ? (
                          <>
                            <Check className="w-3 h-3" />
                            Hinzugefügt
                          </>
                        ) : (
                          <>
                            <Plus className="w-3 h-3" />
                            In Liste
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Inline Per-Unit Leader Multi-Select Modal */}
      {leaderPickerUnitId && (() => {
        const unitDs = dsById.get(leaderPickerUnitId);
        if (!unitDs) return null;
        const legalLeaders = (unitDs.leaderIds ?? [])
          .filter(isLeaderAllowedForChapter)
          .map((id) => dsById.get(id))
          .filter((d): d is DatasheetFull => Boolean(d))
          .sort((a, b) => a.name.localeCompare(b.name));
        const q = leaderPickerQuery.trim().toLowerCase();
        const visibleLeaders = q
          ? legalLeaders.filter((l) => l.name.toLowerCase().includes(q))
          : legalLeaders;
        const selectedForUnit = (selectedLeadersByUnit[unitDs.id] ?? []).filter(
          isLeaderAllowedForChapter
        );

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
            onClick={() => setLeaderPickerUnitId(null)}
          >
            <div
              className="w-full max-w-lg bg-[#111827] border border-[#253347] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3.5 border-b border-[#1F2A3C] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#E6EDF5] truncate">
                    Leader für {unitDs.name}
                  </div>
                  <div className="text-xs text-[#8C9DB5] mt-0.5">
                    Jeder ausgewählte Leader erzeugt eine eigene Zeile in der Rangliste ({legalLeaders.length}{' '}
                    {allowedLeaderSubFactions ? 'passend zum Orden-Filter' : 'legal'})
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLeaderPickerUnitId(null)}
                  className="p-1.5 text-[#8C9DB5] hover:text-[#E6EDF5] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-4 py-2.5 border-b border-[#1F2A3C] flex flex-wrap items-center justify-between gap-2 bg-[#0E1522]">
                {legalLeaders.length > 6 ? (
                  <input
                    type="text"
                    value={leaderPickerQuery}
                    onChange={(e) => setLeaderPickerQuery(e.target.value)}
                    placeholder="Leader suchen…"
                    className="flex-1 min-w-[160px] bg-[#0B111B] border border-[#253347] rounded-md px-2.5 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-violet-400"
                  />
                ) : (
                  <span className="text-xs text-[#6E8099]">
                    {selectedForUnit.length} von {legalLeaders.length} ausgewählt
                  </span>
                )}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setUnitLeaders(
                        unitDs.id,
                        legalLeaders.map((l) => l.id)
                      )
                    }
                    className="px-2.5 py-1 text-xs rounded bg-[#182334] hover:bg-[#1F2A3C] text-violet-200 border border-violet-500/30 cursor-pointer"
                  >
                    Alle ({legalLeaders.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setUnitLeaders(unitDs.id, [])}
                    className="px-2.5 py-1 text-xs rounded bg-[#182334] hover:bg-[#1F2A3C] text-[#94A3B8] border border-[#253347] cursor-pointer"
                  >
                    Keine
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-[#1A2434]">
                {visibleLeaders.map((leader) => {
                  const checked = selectedForUnit.includes(leader.id);
                  const pts = getDatasheetBasePts(leader, 1);
                  const buffs = getLeaderUnitBuffBadges(leader, abilityMode);
                  return (
                    <button
                      key={leader.id}
                      type="button"
                      onClick={() => toggleInlineLeader(unitDs.id, leader.id)}
                      className={`w-full px-4 py-2.5 text-left flex items-start gap-3 transition-colors cursor-pointer ${
                        checked ? 'bg-violet-500/15 hover:bg-violet-500/20' : 'hover:bg-[#162033]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          checked
                            ? 'bg-violet-500 border-violet-400 text-white'
                            : 'bg-[#0B111B] border-[#334155]'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" />}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-medium text-[#E6EDF5] truncate">
                            {leader.name}
                          </span>
                          <span className="font-mono text-xs text-[#CBD5E1] shrink-0">
                            +{pts} Pkt
                          </span>
                        </div>
                        {buffs.length > 0 ? (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {buffs.map((b, idx) => (
                              <span
                                key={idx}
                                className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/10 border border-amber-500/30 text-amber-200"
                              >
                                {b}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <div className="text-[11px] text-[#6E8099] mt-0.5">
                            Eigene Waffen &amp; Profil (keine statischen Trupp-Buffs)
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
                {visibleLeaders.length === 0 && (
                  <div className="px-4 py-6 text-center text-xs text-[#6E8099]">
                    Kein Leader passend zur Suche gefunden.
                  </div>
                )}
              </div>

              <div className="px-4 py-3 border-t border-[#1F2A3C] bg-[#0E1522] flex items-center justify-between">
                <span className="text-xs text-[#8C9DB5]">
                  {selectedForUnit.length > 0
                    ? `${selectedForUnit.length} Kombi-Zeile${selectedForUnit.length > 1 ? 'n' : ''} aktiv`
                    : 'Keine Leader ausgewählt'}
                </span>
                <button
                  type="button"
                  onClick={() => setLeaderPickerUnitId(null)}
                  className="px-4 py-1.5 text-xs font-semibold rounded-md bg-amber-500 hover:bg-amber-400 text-[#0B111B] cursor-pointer"
                >
                  Fertig
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Per-Unit Buffs Modal */}
      {buffPickerRowId && (() => {
        const targetRow = rows.find((r) => r.rowId === buffPickerRowId);
        if (!targetRow) return null;
        const subtitleParts = [
          `${targetRow.unitSize} Mod.`,
          `${targetRow.pts} Pkt`,
          targetRow.variantLabel || null,
          targetRow.leaderName ? `+ ${targetRow.leaderName}` : null,
        ].filter(Boolean);
        return (
          <UnitBuffModal
            open={true}
            unitName={targetRow.name}
            unitSubtitle={subtitleParts.join(' · ')}
            buffs={unitBuffsByRow[targetRow.rowId]}
            onChange={(next) => handleUpdateRowBuffs(targetRow.rowId, next)}
            onClose={() => setBuffPickerRowId(null)}
          />
        );
      })()}
    </div>
  );
};
