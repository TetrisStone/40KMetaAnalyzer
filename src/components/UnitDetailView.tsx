import React, { useMemo, useState, useEffect } from 'react';
import { usePersistedState } from '../lib/viewStateStore';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartContainer } from './ChartContainer';
import { SearchableUnitSelect } from './SearchableUnitSelect';
import { formatInvShort, formatInvTooltip } from '../lib/invFormat';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookmarkPlus,
  Check,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import {
  CombatContext,
  Modifiers,
  TargetProfile,
  WeaponProfile,
} from '../engine/crunch';
import { RulesConfig } from '../engine/rules';
import {
  AbilityMode,
  computeAttachedUnitDurability,
  computeUnitDurability,
  computeWargearExtraPts,
  crunchAttachedWithAbilityEffects,
  crunchWithAbilityEffects,
  datasheetToTarget,
  datasheetWeaponToProfile,
  evaluateUnitAcrossArchetypes,
  getAbilityKey,
  getDatasheetBasePts,
  getDatasheetSubFaction,
  getLeaderUnitBuffBadges,
  getNonWeaponWargearCosts,
  resolveUnitLoadout,
  WeaponModeFilter,
} from '../analytics/mathhammer';
import { DatasheetAbility, DatasheetFull, TargetArchetype, UnitVariant } from '../types/domain';
import { ModifierPanel } from './ModifierPanel';
import { CollapsibleSection } from './CollapsibleSection';
import { deleteLocalVariant, saveLocalVariant } from '../lib/offlineStore';
import { AddToListPayload } from '../lib/draftListStore';

interface UnitDetailViewProps {
  datasheet: DatasheetFull;
  initialUnitSize?: number;
  initialWeapons?: WeaponProfile[];
  initialVariantLabel?: string;
  initialLeaderId?: string | null;
  initialAbilityMode?: AbilityMode;
  allowedSubFactions?: string[];
  allDatasheets: DatasheetFull[];
  archetypes: TargetArchetype[];
  mods: Modifiers;
  ctx: CombatContext;
  rules: RulesConfig;
  onChangeMods: (m: Modifiers) => void;
  onChangeCtx: (c: CombatContext) => void;
  onSelectUnit: (datasheetId: string, unitSize?: number) => void;
  onBackToRanking: () => void;
  onOpenBuffFinder?: (datasheetId: string) => void;
  onEditDatasheet?: (datasheetId: string) => void;
  onRefresh: () => Promise<void> | void;
  isStaticMode?: boolean;
  onAddToList?: (payload: AddToListPayload) => void;
}

export const UnitDetailView: React.FC<UnitDetailViewProps> = ({
  datasheet,
  initialUnitSize,
  initialWeapons,
  initialVariantLabel,
  initialLeaderId,
  initialAbilityMode = 'passive',
  allowedSubFactions,
  allDatasheets,
  archetypes,
  mods,
  ctx,
  rules,
  onChangeMods,
  onChangeCtx,
  onSelectUnit,
  onBackToRanking,
  onOpenBuffFinder,
  onEditDatasheet,
  onRefresh,
  isStaticMode = false,
  onAddToList,
}) => {
  const [weaponMode, setWeaponMode] = usePersistedState<WeaponModeFilter>(
    'unitdetail.weaponMode',
    'both'
  );
  const [justAdded, setJustAdded] = useState(false);
  const [targetType, setTargetType] = usePersistedState<'archetype' | 'datasheet'>(
    'unitdetail.targetType',
    'archetype'
  );
  const [selectedArchId, setSelectedArchId] = usePersistedState<string>(
    'unitdetail.selectedArchId',
    () => archetypes[2]?.id ?? archetypes[0]?.id ?? '',
    (loaded, fb) => (archetypes.some((a) => a.id === loaded) ? loaded : fb)
  );
  const [selectedTargetDsId, setSelectedTargetDsId] = usePersistedState<string>(
    'unitdetail.selectedTargetDsId',
    () => allDatasheets[0]?.id ?? '',
    (loaded, fb) => (allDatasheets.some((d) => d.id === loaded) ? loaded : fb)
  );

  const validCosts = useMemo(
    () => [...datasheet.costs].filter((c) => c.pts > 0).sort((a, b) => a.models - b.models),
    [datasheet.costs]
  );

  const [selectedUnitSize, setSelectedUnitSize] = useState<number | undefined>(initialUnitSize);

  useEffect(() => {
    if (initialUnitSize && validCosts.some((c) => c.models === initialUnitSize)) {
      setSelectedUnitSize(initialUnitSize);
    } else {
      setSelectedUnitSize(validCosts[0]?.models);
    }
  }, [datasheet.id, initialUnitSize, validCosts]);

  const resolvedLoadout = useMemo(
    () => resolveUnitLoadout(datasheet, weaponMode, selectedUnitSize),
    [datasheet, weaponMode, selectedUnitSize]
  );

  const buildWeaponListFromActive = (activeSource: WeaponProfile[]): WeaponProfile[] => {
    const meanDmg = (w: WeaponProfile) =>
      Object.entries(w.damage).reduce((s, [k, p]) => s + Number(k) * p, 0);

    const filteredActive = activeSource.filter((w) => {
      if (weaponMode === 'ranged' && w.melee) return false;
      if (weaponMode === 'melee' && !w.melee) return false;
      return w.count > 0;
    });
    const active = [...filteredActive].sort((a, b) => meanDmg(b) - meanDmg(a));
    const activeIds = new Set(active.map((w) => w.id));

    const optional = datasheet.weapons
      .filter((w) => {
        if (weaponMode === 'ranged' && w.melee) return false;
        if (weaponMode === 'melee' && !w.melee) return false;
        return !activeIds.has(`${w.line}:${w.line_in_wargear}`);
      })
      .map((w) => datasheetWeaponToProfile(w, 0))
      .sort((a, b) => meanDmg(b) - meanDmg(a));

    return [...active, ...optional];
  };

  const defaultWeaponList = useMemo(
    () => buildWeaponListFromActive(resolvedLoadout.weapons),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [datasheet.weapons, resolvedLoadout, weaponMode]
  );

  const defaultCountById = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of resolvedLoadout.weapons) {
      if (w.id) m.set(w.id, w.count);
    }
    return m;
  }, [resolvedLoadout.weapons]);

  // Allow user to reorder weapons and adjust counts locally (including activating optional weapons)
  const [orderedWeapons, setOrderedWeapons] = useState<WeaponProfile[]>([]);
  const [activeVariantBanner, setActiveVariantBanner] = useState<string>(initialVariantLabel ?? '');

  useEffect(() => {
    if (initialWeapons && initialWeapons.length > 0) {
      setOrderedWeapons(buildWeaponListFromActive(initialWeapons));
      setActiveVariantBanner(initialVariantLabel ?? '');
    } else {
      setOrderedWeapons(defaultWeaponList);
      setActiveVariantBanner('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultWeaponList, initialWeapons, initialVariantLabel]);

  const activeWeapons = useMemo(
    () => orderedWeapons.filter((w) => w.count > 0),
    [orderedWeapons]
  );

  const nonWeaponWargear = useMemo(() => getNonWeaponWargearCosts(datasheet), [datasheet]);
  const [extraWargearCounts, setExtraWargearCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    setExtraWargearCounts({});
  }, [datasheet.id, resolvedLoadout.unitSize]);

  const nonWeaponWargearPts = useMemo(
    () =>
      nonWeaponWargear.reduce(
        (sum, wc) => sum + Math.max(0, extraWargearCounts[wc.name] ?? 0) * wc.pts,
        0
      ),
    [nonWeaponWargear, extraWargearCounts]
  );

  const liveWargearExtraPts = useMemo(() => {
    // Combine edited weapons with untouched weapons from the other mode so total unit points stay accurate
    const fullResolved = resolveUnitLoadout(datasheet, 'both', resolvedLoadout.unitSize);
    const mergedById = new Map<string, WeaponProfile>();
    for (const w of fullResolved.weapons) {
      if (w.id) mergedById.set(w.id, w);
    }
    for (const w of orderedWeapons) {
      if (w.id) mergedById.set(w.id, w);
    }
    return computeWargearExtraPts(datasheet, Array.from(mergedById.values()), extraWargearCounts);
  }, [datasheet, resolvedLoadout.unitSize, orderedWeapons, extraWargearCounts]);

  const dsById = useMemo(
    () => new Map(allDatasheets.map((d) => [d.id, d])),
    [allDatasheets]
  );

  // Legal leaders for THIS unit, filtered by active Space Marines chapter filter if set
  const legalLeaders = useMemo(() => {
    const allowedSet =
      datasheet.faction_id === 'SM' && allowedSubFactions && allowedSubFactions.length > 0
        ? (() => {
            const s = new Set(allowedSubFactions);
            if (allowedSubFactions.some((ch) => ch !== 'Adeptus Astartes')) {
              s.add('Adeptus Astartes');
            }
            return s;
          })()
        : null;

    return (datasheet.leaderIds ?? [])
      .map((id) => dsById.get(id))
      .filter((d): d is DatasheetFull => {
        if (!d) return false;
        if (allowedSet && d.id !== initialLeaderId && !allowedSet.has(getDatasheetSubFaction(d))) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [datasheet.leaderIds, datasheet.faction_id, dsById, allowedSubFactions, initialLeaderId]);

  const ledBodyguards = useMemo(
    () =>
      (datasheet.ledDatasheetIds ?? [])
        .map((id) => dsById.get(id))
        .filter((d): d is DatasheetFull => Boolean(d))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [datasheet.ledDatasheetIds, dsById]
  );

  const [selectedLeaderId, setSelectedLeaderId] = useState<string | null>(initialLeaderId ?? null);

  useEffect(() => {
    if (initialLeaderId && legalLeaders.some((l) => l.id === initialLeaderId)) {
      setSelectedLeaderId(initialLeaderId);
    } else {
      setSelectedLeaderId(null);
    }
  }, [datasheet.id, initialLeaderId, legalLeaders]);

  const attachedLeaderDs = useMemo(
    () => (selectedLeaderId ? dsById.get(selectedLeaderId) ?? null : null),
    [selectedLeaderId, dsById]
  );

  const leaderResolvedLoadout = useMemo(
    () => (attachedLeaderDs ? resolveUnitLoadout(attachedLeaderDs, weaponMode, 1) : null),
    [attachedLeaderDs, weaponMode]
  );

  const buildDefaultAbilitySet = (
    unitDs: DatasheetFull,
    leaderDs: DatasheetFull | null,
    mode: AbilityMode
  ): Set<string> => {
    const s = new Set<string>();
    const addFrom = (d: DatasheetFull) => {
      for (const ab of d.abilities) {
        if (!ab.effect) continue;
        if (ab.effect.requiresDamagedState) continue;
        if (mode === 'all' || (mode === 'passive' && ab.effect.timing === 'always')) {
          s.add(getAbilityKey(ab));
        }
      }
    };
    addFrom(unitDs);
    if (leaderDs) addFrom(leaderDs);
    return s;
  };

  const [enabledAbilityKeys, setEnabledAbilityKeys] = useState<Set<string>>(() =>
    buildDefaultAbilitySet(datasheet, attachedLeaderDs, initialAbilityMode)
  );

  useEffect(() => {
    setEnabledAbilityKeys(buildDefaultAbilitySet(datasheet, attachedLeaderDs, initialAbilityMode));
  }, [datasheet, attachedLeaderDs, initialAbilityMode]);

  const toggleAbilityKey = (key: string) => {
    setEnabledAbilityKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const unitCombatAbilities = useMemo(
    () => datasheet.abilities.filter((a) => Boolean(a.effect)),
    [datasheet.abilities]
  );
  const unitUtilityAbilities = useMemo(
    () => datasheet.abilities.filter((a) => !a.effect),
    [datasheet.abilities]
  );
  const leaderCombatAbilities = useMemo(
    () => (attachedLeaderDs ? attachedLeaderDs.abilities.filter((a) => Boolean(a.effect)) : []),
    [attachedLeaderDs]
  );

  const activeUnitEffects = useMemo(
    () =>
      unitCombatAbilities
        .filter((a) => enabledAbilityKeys.has(getAbilityKey(a)))
        .map((a) => a.effect!),
    [unitCombatAbilities, enabledAbilityKeys]
  );

  const activeLeaderEffects = useMemo(
    () =>
      leaderCombatAbilities
        .filter((a) => enabledAbilityKeys.has(getAbilityKey(a)))
        .map((a) => a.effect!),
    [leaderCombatAbilities, enabledAbilityKeys]
  );

  const activeExtraWounds = useMemo(
    () => activeUnitEffects.reduce((sum, e) => sum + (e.defExtraWounds ?? 0), 0),
    [activeUnitEffects]
  );

  const liveUnitPts = resolvedLoadout.basePts + liveWargearExtraPts;
  const attachedLeaderPts = attachedLeaderDs
    ? leaderResolvedLoadout?.pts ?? getDatasheetBasePts(attachedLeaderDs, 1)
    : 0;
  const combinedTotalPts = liveUnitPts + attachedLeaderPts;

  const hasWeaponEdits = useMemo(() => {
    if (nonWeaponWargearPts > 0) return true;
    if (orderedWeapons.length !== defaultWeaponList.length) return false;
    return orderedWeapons.some(
      (w, idx) => w.id !== defaultWeaponList[idx]?.id || w.count !== defaultWeaponList[idx]?.count
    );
  }, [orderedWeapons, defaultWeaponList, nonWeaponWargearPts]);

  const updateExtraWargearCount = (wargearName: string, nextCount: number) => {
    const maxAllowed = Math.max(resolvedLoadout.unitSize, 1);
    const safeVal = Number.isFinite(nextCount)
      ? Math.max(0, Math.min(maxAllowed, Math.round(nextCount)))
      : 0;
    setExtraWargearCounts((prev) => ({ ...prev, [wargearName]: safeVal }));

    // Automatically toggle matching Wargear combat ability (e.g. Storm Shield +1 W / 4++, Praesidium Shield -1 D)
    const targetLow = wargearName.toLowerCase();
    const matchingAbs = unitCombatAbilities.filter((a) => a.name.toLowerCase() === targetLow);
    if (matchingAbs.length > 0) {
      setEnabledAbilityKeys((prev) => {
        const next = new Set(prev);
        for (const ab of matchingAbs) {
          const key = getAbilityKey(ab);
          if (safeVal > 0) next.add(key);
          else next.delete(key);
        }
        return next;
      });
    }
  };

  const activeTarget: TargetProfile = useMemo(() => {
    if (targetType === 'datasheet') {
      const ds = allDatasheets.find((d) => d.id === selectedTargetDsId);
      if (ds) return datasheetToTarget(ds);
    }
    const arch = archetypes.find((a) => a.id === selectedArchId) ?? archetypes[0];
    return {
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
  }, [targetType, selectedArchId, selectedTargetDsId, archetypes, allDatasheets]);

  const detailResult = useMemo(() => {
    const leaderUnitEffects = activeLeaderEffects.filter((e) => e.scope === 'unit');
    const bgUnitEffects = activeUnitEffects.filter((e) => e.scope === 'unit');
    if (attachedLeaderDs && leaderResolvedLoadout && leaderResolvedLoadout.weapons.length > 0) {
      return crunchAttachedWithAbilityEffects(
        activeWeapons,
        [...activeUnitEffects, ...leaderUnitEffects],
        leaderResolvedLoadout.weapons,
        [...activeLeaderEffects, ...bgUnitEffects],
        activeTarget,
        mods,
        ctx,
        rules,
        true
      );
    }
    return crunchWithAbilityEffects(
      activeWeapons,
      activeTarget,
      mods,
      ctx,
      rules,
      [...activeUnitEffects, ...leaderUnitEffects],
      true
    );
  }, [
    activeWeapons,
    activeTarget,
    mods,
    ctx,
    rules,
    activeUnitEffects,
    activeLeaderEffects,
    attachedLeaderDs,
    leaderResolvedLoadout,
  ]);

  const breakdownByWeaponId = useMemo(() => {
    const map = new Map<string, (typeof detailResult.weaponBreakdowns)[number]>();
    activeWeapons.forEach((w, idx) => {
      const bd = detailResult.weaponBreakdowns[idx];
      if (w.id && bd) map.set(w.id, bd);
    });
    return map;
  }, [activeWeapons, detailResult.weaponBreakdowns]);

  const attachedLeaderArg = useMemo(
    () =>
      attachedLeaderDs && leaderResolvedLoadout
        ? {
            ds: attachedLeaderDs,
            weapons: leaderResolvedLoadout.weapons,
            pts: attachedLeaderPts,
            effects: activeLeaderEffects,
          }
        : null,
    [attachedLeaderDs, leaderResolvedLoadout, attachedLeaderPts, activeLeaderEffects]
  );

  const archetypeComparison = useMemo(
    () =>
      evaluateUnitAcrossArchetypes(
        datasheet,
        archetypes,
        weaponMode,
        mods,
        ctx,
        rules,
        activeWeapons,
        true,
        selectedUnitSize,
        liveUnitPts,
        activeUnitEffects,
        attachedLeaderArg
      ),
    [
      datasheet,
      archetypes,
      weaponMode,
      mods,
      ctx,
      rules,
      activeWeapons,
      selectedUnitSize,
      liveUnitPts,
      activeUnitEffects,
      attachedLeaderArg,
    ]
  );

  // Solo vs. Leader live summary metrics (Average across all 11 archetypes + Durability + 50/50 Kombi)
  const soloComparisonSummary = useMemo(() => {
    const soloArch = evaluateUnitAcrossArchetypes(
      datasheet,
      archetypes,
      weaponMode,
      mods,
      ctx,
      rules,
      activeWeapons,
      false,
      selectedUnitSize,
      liveUnitPts,
      activeUnitEffects,
      null
    );
    const avgSoloEff =
      soloArch.length > 0
        ? soloArch.reduce((s, r) => s + r.efficiency, 0) / soloArch.length
        : 0;
    const soloDur = computeUnitDurability(
      datasheet,
      mods,
      ctx,
      rules,
      'all',
      resolvedLoadout.unitSize,
      liveUnitPts,
      activeUnitEffects
    );
    const soloKombi =
      avgSoloEff > 0 && soloDur.durabilityPerPt > 0
        ? Math.sqrt(avgSoloEff * soloDur.durabilityPerPt)
        : 0;

    const avgCurrEff =
      archetypeComparison.length > 0
        ? archetypeComparison.reduce((s, r) => s + r.efficiency, 0) / archetypeComparison.length
        : 0;
    const currDur = attachedLeaderDs
      ? computeAttachedUnitDurability(
          datasheet,
          attachedLeaderDs,
          mods,
          ctx,
          rules,
          'all',
          resolvedLoadout.unitSize,
          combinedTotalPts,
          activeUnitEffects,
          activeLeaderEffects
        )
      : soloDur;
    const currKombi =
      avgCurrEff > 0 && currDur.durabilityPerPt > 0
        ? Math.sqrt(avgCurrEff * currDur.durabilityPerPt)
        : 0;

    return {
      soloEff: avgSoloEff,
      currEff: avgCurrEff,
      soloDurPerPt: soloDur.durabilityPerPt,
      currDurPerPt: currDur.durabilityPerPt,
      soloKombi,
      currKombi,
    };
  }, [
    datasheet,
    archetypes,
    weaponMode,
    mods,
    ctx,
    rules,
    activeWeapons,
    selectedUnitSize,
    liveUnitPts,
    activeUnitEffects,
    resolvedLoadout.unitSize,
    archetypeComparison,
    attachedLeaderDs,
    combinedTotalPts,
    activeLeaderEffects,
  ]);

  const moveWeapon = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= orderedWeapons.length) return;
    const next = [...orderedWeapons];
    [next[index], next[targetIdx]] = [next[targetIdx], next[index]];
    setOrderedWeapons(next);
  };

  const updateWeaponCount = (index: number, nextCount: number) => {
    const safeVal = Number.isFinite(nextCount) ? Math.max(0, Math.min(30, Math.round(nextCount))) : 0;
    setOrderedWeapons((prev) =>
      prev.map((w, i) => (i === index ? { ...w, count: safeVal } : w))
    );
  };

  const optionalWeaponCount = useMemo(
    () => orderedWeapons.filter((w) => !defaultCountById.has(w.id ?? '')).length,
    [orderedWeapons, defaultCountById]
  );

  const [savingLoadout, setSavingLoadout] = useState(false);
  const [showVariantForm, setShowVariantForm] = useState(false);
  const [variantNameInput, setVariantNameInput] = useState('');
  const [variantPtsInput, setVariantPtsInput] = useState('');

  const buildMergedEntriesForSave = () => {
    const fullResolved = resolveUnitLoadout(datasheet, 'both', resolvedLoadout.unitSize);
    const editedById = new Map(orderedWeapons.map((w) => [w.id ?? '', w.count]));
    const mergedMap = new Map<string, number>();

    for (const w of fullResolved.weapons) {
      if (w.id) mergedMap.set(w.id, w.count);
    }
    for (const [id, cnt] of editedById.entries()) {
      if (id) mergedMap.set(id, cnt);
    }

    return Array.from(mergedMap.entries())
      .filter(([, count]) => count > 0)
      .map(([id, count]) => {
        const [weapon_line, weapon_line_in_wargear] = id.split(':');
        return { weapon_line, weapon_line_in_wargear, count };
      });
  };

  const handleSaveLoadoutForRanking = async () => {
    if (isStaticMode) {
      setShowVariantForm(true);
      return;
    }
    setSavingLoadout(true);
    try {
      const entries = buildMergedEntriesForSave();
      const resp = await fetch('/api/overrides/loadout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasheet_id: datasheet.id,
          unit_size: resolvedLoadout.unitSize,
          entries,
        }),
      });
      if (resp.ok) {
        await onRefresh();
      }
    } catch {
      // Offline: ignore server override failure
    } finally {
      setSavingLoadout(false);
    }
  };

  const handleSaveAsVariant = async () => {
    const label = variantNameInput.trim();
    if (!label) return;
    setSavingLoadout(true);
    try {
      const entries = buildMergedEntriesForSave();
      const parsedPts = variantPtsInput.trim() ? Number(variantPtsInput.trim()) : null;
      const ptsOverride =
        parsedPts !== null &&
        Number.isFinite(parsedPts) &&
        parsedPts > 0 &&
        parsedPts !== combinedTotalPts
          ? Math.round(parsedPts)
          : nonWeaponWargearPts > 0
          ? liveUnitPts
          : null;

      let savedOnServer = false;
      if (!isStaticMode) {
        try {
          const resp = await fetch('/api/variants', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              datasheet_id: datasheet.id,
              unit_size: resolvedLoadout.unitSize,
              label,
              leader_id: selectedLeaderId,
              pts_override: ptsOverride,
              entries,
            }),
          });
          savedOnServer = resp.ok;
        } catch {
          savedOnServer = false;
        }
      }

      if (!savedOnServer) {
        saveLocalVariant({
          id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          datasheet_id: datasheet.id,
          unit_size: resolvedLoadout.unitSize,
          label,
          leader_id: selectedLeaderId,
          pts_override: ptsOverride,
          entries,
        });
      }

      setShowVariantForm(false);
      setVariantNameInput('');
      setVariantPtsInput('');
      setActiveVariantBanner(label);
      await onRefresh();
    } finally {
      setSavingLoadout(false);
    }
  };

  const handleDeleteVariant = async (variantId: string) => {
    setSavingLoadout(true);
    try {
      deleteLocalVariant(variantId);
      if (!isStaticMode && !variantId.startsWith('local-')) {
        try {
          await fetch(`/api/variants/${encodeURIComponent(variantId)}`, { method: 'DELETE' });
        } catch {
          // Offline
        }
      }
      await onRefresh();
    } finally {
      setSavingLoadout(false);
    }
  };

  const handleLoadSavedVariant = (v: UnitVariant) => {
    const loaded: WeaponProfile[] = [];
    for (const e of v.entries) {
      const w = datasheet.weapons.find(
        (item) => item.line === e.weapon_line && item.line_in_wargear === e.weapon_line_in_wargear
      );
      if (w && e.count > 0) loaded.push(datasheetWeaponToProfile(w, e.count));
    }
    setOrderedWeapons(buildWeaponListFromActive(loaded));
    setSelectedLeaderId(v.leader_id ?? null);
    setActiveVariantBanner(v.label);
  };

  const handleResetManualLoadout = async () => {
    if (isStaticMode) return;
    setSavingLoadout(true);
    try {
      await fetch(
        `/api/overrides/loadout/${encodeURIComponent(datasheet.id)}?unitSize=${resolvedLoadout.unitSize}`,
        { method: 'DELETE' }
      );
      await onRefresh();
    } catch {
      // Offline
    } finally {
      setSavingLoadout(false);
    }
  };

  const savedVariantsForSize = useMemo(
    () => (datasheet.variants ?? []).filter((v) => v.unit_size === resolvedLoadout.unitSize),
    [datasheet.variants, resolvedLoadout.unitSize]
  );

  const model = datasheet.models[0];
  const efficiency = combinedTotalPts > 0 ? detailResult.expectedPtsKilled / combinedTotalPts : 0;

  // Funnel / Attack chain data
  const funnelData = [
    { step: 'Attacken', value: Number(detailResult.expectedAttacks.toFixed(2)), fill: '#475569' },
    { step: 'Treffer', value: Number(detailResult.expectedHits.toFixed(2)), fill: '#64748B' },
    { step: 'Wunden', value: Number(detailResult.expectedWounds.toFixed(2)), fill: '#3B82F6' },
    { step: 'Nicht gerettet', value: Number(detailResult.expectedUnsaved.toFixed(2)), fill: '#F59E0B' },
    { step: 'Schaden (LP)', value: Number(detailResult.expectedDamage.toFixed(2)), fill: '#EA580C' },
    { step: 'Kills (Mod.)', value: Number(detailResult.expectedModelsKilled.toFixed(2)), fill: '#10B981' },
  ];

  // Kill distribution chart data
  let cumProb = 1;
  const killDistData = detailResult.killDistribution.map((prob, k) => {
    const atLeastK = Math.max(0, cumProb);
    cumProb -= prob;
    return {
      kills: `${k}`,
      probPct: Number((prob * 100).toFixed(1)),
      atLeastPct: Number((atLeastK * 100).toFixed(1)),
    };
  });

  return (
    <div className="space-y-5">
      {/* Header strip */}
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToRanking}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-[#94A3B8] hover:text-[#E6EDF5] bg-[#0B111B] border border-[#1F2A3C] rounded transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Ranking
            </button>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-[#E6EDF5]">{datasheet.name}</h2>
                {datasheet.hasManualOverride && (
                  <span
                    title={datasheet.manualOverride?.note || 'Diese Einheit enthält manuell angepasste Werte.'}
                    className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/45 text-amber-200 font-medium"
                  >
                    <Pencil className="w-3 h-3" />
                    Manuell angepasst
                  </span>
                )}
                {attachedLeaderDs && (
                  <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-violet-500/20 border border-violet-400/50 text-violet-200 font-medium">
                    <Users className="w-3.5 h-3.5" />+ {attachedLeaderDs.name}
                  </span>
                )}
                {activeVariantBanner && !attachedLeaderDs && (
                  <span className="text-xs px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-sky-300">
                    Variante: {activeVariantBanner}
                  </span>
                )}
              </div>
              <div className="text-xs text-[#8C9DB5] mt-0.5">
                {datasheet.faction_name} · {datasheet.role} · {resolvedLoadout.unitSize} Modelle ·{' '}
                <span className="font-mono tabular-nums text-[#E6EDF5]">{combinedTotalPts} Pkt</span>
                {attachedLeaderDs ? (
                  <span className="font-mono text-violet-300 ml-1">
                    (Trupp {liveUnitPts} + Leader {attachedLeaderPts})
                  </span>
                ) : liveWargearExtraPts > 0 ? (
                  <span className="font-mono text-amber-300 ml-1">
                    (Basis {resolvedLoadout.basePts} + {liveWargearExtraPts} Ausrüstung)
                  </span>
                ) : null}{' '}
                · Quelle: {resolvedLoadout.source}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onEditDatasheet && (
              <button
                type="button"
                onClick={() => onEditDatasheet(datasheet.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                  datasheet.hasManualOverride
                    ? 'text-amber-200 bg-amber-500/15 border-amber-500/50 hover:bg-amber-500/25'
                    : 'text-[#CBD5E1] bg-[#0B111B] border-[#253347] hover:border-amber-500/50 hover:text-amber-200'
                }`}
              >
                <Pencil className="w-3.5 h-3.5 text-amber-400" />
                <span>Werte bearbeiten</span>
              </button>
            )}
            {onOpenBuffFinder && (
              <button
                type="button"
                onClick={() => onOpenBuffFinder(datasheet.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-amber-200 bg-[#0B111B] border border-amber-500/40 hover:border-amber-400 rounded-lg transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                <span>Buffs finden</span>
              </button>
            )}
            {onAddToList && (
              <button
                type="button"
                onClick={() => {
                  onAddToList({
                    datasheetId: datasheet.id,
                    unitSize: resolvedLoadout.unitSize,
                    variantLabel: activeVariantBanner || undefined,
                    leaderId: attachedLeaderDs?.id ?? null,
                    displayName: attachedLeaderDs
                      ? `${datasheet.name} + ${attachedLeaderDs.name}`
                      : datasheet.name,
                  });
                  setJustAdded(true);
                  window.setTimeout(() => setJustAdded(false), 1200);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                  justAdded
                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                    : 'bg-amber-500 hover:bg-amber-400 border-amber-400 text-[#0A0F1A]'
                }`}
              >
                {justAdded ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Hinzugefügt
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5" />
                    In Liste ({combinedTotalPts} Pkt)
                  </>
                )}
              </button>
            )}

            {validCosts.length > 1 && (
              <div className="inline-flex bg-[#0B111B] p-1 rounded-md border border-[#1F2A3C]">
                {validCosts.map((c) => (
                  <button
                    key={c.models}
                    type="button"
                    onClick={() => setSelectedUnitSize(c.models)}
                    className={`px-2.5 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap cursor-pointer ${
                      resolvedLoadout.unitSize === c.models
                        ? 'bg-amber-500 text-[#0B111B] font-semibold'
                        : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                    }`}
                  >
                    {c.models} Mod. ({c.pts} Pkt)
                  </button>
                ))}
              </div>
            )}

            <div className="w-full sm:w-72">
              <SearchableUnitSelect
                datasheets={allDatasheets}
                value={datasheet.id}
                onChange={(id) => onSelectUnit(id)}
                ariaLabel="Einheit wechseln"
                placeholder="Einheit wechseln (Name, Fraktion)…"
                alignRight
                size="sm"
              />
            </div>
          </div>
        </div>

        {/* Statline */}
        {model && (
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 pt-3 border-t border-[#1F2A3C]">
            {[
              ['M', `${model.m}"`, undefined],
              ['T', `${model.t}`, undefined],
              ['Sv', `${model.sv}+`, undefined],
              ['Inv', formatInvShort(model) ?? '—', formatInvTooltip(model)],
              [
                'W',
                activeExtraWounds > 0 ? `${model.w + activeExtraWounds} (+${activeExtraWounds})` : `${model.w}`,
                activeExtraWounds > 0
                  ? `Basis ${model.w} W + ${activeExtraWounds} W durch aktive Ability/Sonderausrüstung`
                  : undefined,
              ],
              ['Ld', `${model.ld}+`, undefined],
              ['OC', `${model.oc}`, undefined],
              [
                'FNP / DR',
                `${datasheet.defenseOverride?.fnp ?? datasheet.inferredFnp ? `${datasheet.defenseOverride?.fnp ?? datasheet.inferredFnp}+` : '—'} / ${
                  datasheet.defenseOverride?.damage_reduction ?? datasheet.inferredDr
                    ? `−${datasheet.defenseOverride?.damage_reduction ?? datasheet.inferredDr}D`
                    : '—'
                }`,
                undefined,
              ],
            ].map(([label, val, tip]) => (
              <div
                key={label}
                title={tip}
                className="bg-[#0B111B] border border-[#1A2434] rounded px-3 py-2"
              >
                <div className="text-[11px] text-[#6E8099]">{label}</div>
                <div className="font-mono tabular-nums text-sm font-semibold text-[#E6EDF5] mt-0.5">
                  {val}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="text-xs text-[#8C9DB5]">
          Keywords: <span className="text-[#CBD5E1]">{datasheet.keywords.join(' · ')}</span>
        </div>

        {/* If this unit is a Leader itself, show which Bodyguard units it can lead */}
        {ledBodyguards.length > 0 && (
          <div className="pt-2 border-t border-[#1F2A3C] flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-violet-300 font-medium inline-flex items-center gap-1">
              <Users className="w-3.5 h-3.5" />
              Kann anführen ({ledBodyguards.length}):
            </span>
            {ledBodyguards.map((bg) => (
              <button
                key={bg.id}
                type="button"
                onClick={() => onSelectUnit(bg.id)}
                className="px-2 py-0.5 rounded bg-[#0B111B] border border-[#253347] text-[#CBD5E1] hover:border-violet-400/60 hover:text-violet-200 cursor-pointer"
              >
                {bg.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Leader Attachment & Toggleable Abilities Panel */}
      {(legalLeaders.length > 0 || unitCombatAbilities.length > 0 || unitUtilityAbilities.length > 0) && (
        <CollapsibleSection
          title="Leader & Fähigkeiten"
          icon={<Users className="w-4 h-4 text-violet-400" />}
          badge={
            attachedLeaderDs
              ? `+ ${attachedLeaderDs.name}`
              : unitCombatAbilities.length > 0
              ? `${activeUnitEffects.length} / ${unitCombatAbilities.length} aktiv`
              : null
          }
          badgeTone={attachedLeaderDs ? 'violet' : 'amber'}
          defaultOpen={true}
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Attached Leader Card */}
            {legalLeaders.length > 0 && (
              <div className="lg:col-span-5 bg-[#0A0F1A] border border-[#1E2B3E] rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#E6EDF5] inline-flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-violet-400" />
                  Leader anhängen ({legalLeaders.length} legal)
                </h3>
                {attachedLeaderDs && (
                  <button
                    type="button"
                    onClick={() => setSelectedLeaderId(null)}
                    className="text-xs text-[#8C9DB5] hover:text-red-300 cursor-pointer"
                  >
                    Entfernen
                  </button>
                )}
              </div>

              <SearchableUnitSelect
                datasheets={legalLeaders}
                value={selectedLeaderId ?? ''}
                onChange={(id) => setSelectedLeaderId(id || null)}
                emptyLabel={`Kein Leader (Solo — ${liveUnitPts} Pkt)`}
                ariaLabel="Leader auswählen"
                placeholder="Leader suchen…"
                showFaction={false}
                showStats={false}
                formatOptionMeta={(l) => {
                  const pts = getDatasheetBasePts(l, 1);
                  const buffs = getLeaderUnitBuffBadges(l, 'all');
                  return `+${pts} Pkt${buffs.length > 0 ? ` · ${buffs.slice(0, 2).join(', ')}` : ''}`;
                }}
              />

              {attachedLeaderDs ? (
                <div className="space-y-2.5 pt-2 border-t border-[#1F2A3C]">
                  <div className="text-[11px] font-medium text-violet-300">
                    Solo vs. mit {attachedLeaderDs.name} (Ø über alle 11 Ziel-Archetypen):
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {[
                      [
                        'Gesamtpunkte',
                        `${liveUnitPts} → ${combinedTotalPts} Pkt`,
                        `+${attachedLeaderPts} Pkt`,
                        0,
                      ],
                      [
                        'Ø Angriff-Eff.',
                        `${(soloComparisonSummary.soloEff * 100).toFixed(1)}% → ${(soloComparisonSummary.currEff * 100).toFixed(1)}%`,
                        `${soloComparisonSummary.currEff - soloComparisonSummary.soloEff >= 0 ? '+' : ''}${((soloComparisonSummary.currEff - soloComparisonSummary.soloEff) * 100).toFixed(1)} pp`,
                        soloComparisonSummary.currEff - soloComparisonSummary.soloEff,
                      ],
                      [
                        'Haltbarkeit / Pkt',
                        `${soloComparisonSummary.soloDurPerPt.toFixed(2)}× → ${soloComparisonSummary.currDurPerPt.toFixed(2)}×`,
                        `${soloComparisonSummary.currDurPerPt - soloComparisonSummary.soloDurPerPt >= 0 ? '+' : ''}${(soloComparisonSummary.currDurPerPt - soloComparisonSummary.soloDurPerPt).toFixed(2)}×`,
                        soloComparisonSummary.currDurPerPt - soloComparisonSummary.soloDurPerPt,
                      ],
                      [
                        'Kombi-Score (50/50)',
                        `${(soloComparisonSummary.soloKombi * 100).toFixed(1)} → ${(soloComparisonSummary.currKombi * 100).toFixed(1)}`,
                        `${soloComparisonSummary.currKombi - soloComparisonSummary.soloKombi >= 0 ? '+' : ''}${((soloComparisonSummary.currKombi - soloComparisonSummary.soloKombi) * 100).toFixed(1)}`,
                        soloComparisonSummary.currKombi - soloComparisonSummary.soloKombi,
                      ],
                    ].map(([lbl, val, deltaText, deltaNum]) => (
                      <div key={lbl as string} className="bg-[#0B111B] border border-[#1A2434] rounded px-2.5 py-2">
                        <div className="text-[10px] text-[#6E8099]">{lbl as string}</div>
                        <div className="font-mono text-xs text-[#E6EDF5] mt-0.5">{val as string}</div>
                        <div
                          className={`font-mono text-[11px] mt-0.5 ${
                            (deltaNum as number) > 1e-4
                              ? 'text-emerald-400'
                              : (deltaNum as number) < -1e-4
                              ? 'text-red-400'
                              : 'text-violet-300'
                          }`}
                        >
                          {deltaText as string}
                        </div>
                      </div>
                    ))}
                  </div>
                  {leaderResolvedLoadout && leaderResolvedLoadout.weapons.length > 0 && (
                    <div className="text-[11px] text-[#8C9DB5]">
                      Leader-Waffen inklusive:{' '}
                      <span className="text-[#CBD5E1]">
                        {leaderResolvedLoadout.weapons
                          .map((w) => `${w.count}× ${w.name}`)
                          .join(', ')}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-xs text-[#6E8099]">
                  Wähle einen legalen Leader, um Punkte, zusätzliche Waffen, Trupp-Buffs und 2-stufige Haltbarkeit direkt gegen Solo zu vergleichen.
                </div>
              )}
            </div>
          )}

          {/* Toggleable Abilities Card */}
          <div
            className={`${
              legalLeaders.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'
            } bg-[#0A0F1A] border border-[#1E2B3E] rounded-lg p-4 space-y-3`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#E6EDF5] inline-flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-400" />
                Abilities an-/ausschalten (
                {activeUnitEffects.length + activeLeaderEffects.length} /{' '}
                {unitCombatAbilities.length + leaderCombatAbilities.length} aktiv)
              </h3>
              {unitCombatAbilities.length + leaderCombatAbilities.length > 0 && (
                <div className="inline-flex gap-1">
                  {(
                    [
                      ['passive', 'Immer aktiv'],
                      ['all', 'Alle (+ bedingt)'],
                      ['off', 'Alle aus'],
                    ] as Array<[AbilityMode, string]>
                  ).map(([m, lbl]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() =>
                        setEnabledAbilityKeys(buildDefaultAbilitySet(datasheet, attachedLeaderDs, m))
                      }
                      className="px-2 py-1 text-[11px] rounded bg-[#0B111B] border border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5] cursor-pointer"
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {unitCombatAbilities.length + leaderCombatAbilities.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[
                  ...unitCombatAbilities.map((ab) => ({ ab, fromLeader: false })),
                  ...leaderCombatAbilities.map((ab) => ({ ab, fromLeader: true })),
                ].map(({ ab, fromLeader }) => {
                  const key = getAbilityKey(ab);
                  const active = enabledAbilityKeys.has(key);
                  const eff = ab.effect!;
                  const timingLabel = eff.requiresDamagedState
                    ? 'Angeschlagen'
                    : eff.timing === 'always'
                    ? 'Immer aktiv'
                    : eff.timing === 'once_per_battle'
                    ? '1×/Spiel'
                    : 'Situativ';
                  const scopeLabel = eff.scope === 'unit' ? 'Trupp' : 'Modell';
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => toggleAbilityKey(key)}
                      className={`p-2.5 rounded-md border text-left flex items-start gap-2.5 transition-colors cursor-pointer ${
                        active
                          ? fromLeader
                            ? 'bg-violet-500/15 border-violet-400/50'
                            : 'bg-amber-500/10 border-amber-500/45'
                          : 'bg-[#0B111B] border-[#1F2A3C] opacity-65 hover:opacity-100'
                      }`}
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          active
                            ? fromLeader
                              ? 'bg-violet-500 border-violet-400 text-white'
                              : 'bg-amber-500 border-amber-400 text-[#0B111B]'
                            : 'bg-[#0E1522] border-[#334155]'
                        }`}
                      >
                        {active && <Check className="w-3 h-3" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium text-[#E6EDF5] truncate">
                            {ab.name}
                          </span>
                          {fromLeader && (
                            <span className="text-[10px] px-1 rounded bg-violet-500/20 text-violet-200">
                              Leader
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-amber-300 mt-0.5">
                          {eff.summary}
                        </div>
                        <div className="text-[10px] text-[#6E8099] mt-0.5">
                          {timingLabel} · wirkt auf: {scopeLabel}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-xs text-[#6E8099]">
                Keine direkt berechenbaren Kampf-Abilities erkannt (situative Sonderregeln kannst du unten im Modifikatoren-Panel setzen).
              </div>
            )}

            {unitUtilityAbilities.length > 0 && (
              <div className="pt-2 border-t border-[#1F2A3C] flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[#6E8099]">Weitere Abilities (Utility/Info):</span>
                {unitUtilityAbilities.map((ab: DatasheetAbility, i) => (
                  <span
                    key={`${ab.line}-${ab.name}-${i}`}
                    className="text-[11px] px-1.5 py-0.5 rounded bg-[#0B111B] border border-[#1F2A3C] text-[#8C9DB5]"
                  >
                    {ab.name}
                    {ab.parameter ? ` ${ab.parameter}` : ''}
                  </span>
                ))}
              </div>
            )}
          </div>
          </div>
        </CollapsibleSection>
      )}

      {/* Target & Weapon Order Controls */}
      <CollapsibleSection
        title="Waffen-Loadout, Ziel & Kill-Verteilung"
        badge={`${activeWeapons.length} / ${orderedWeapons.length} Waffen aktiv`}
        badgeTone="sky"
        defaultOpen={true}
        summary={
          <span className="font-mono text-[11px] text-[#8C9DB5]">
            Ø {detailResult.expectedDamage.toFixed(2)} Dmg · {detailResult.expectedModelsKilled.toFixed(2)} Kills · Wipe {(detailResult.wipeProbability * 100).toFixed(1)} %
          </span>
        }
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Target selection & Weapon Sequence */}
          <div className="lg:col-span-5 bg-[#0A0F1A] border border-[#1E2B3E] rounded-lg p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#E6EDF5]">Ziel &amp; Waffen-Reihenfolge</h3>
            <div className="inline-flex bg-[#0B111B] p-0.5 rounded border border-[#1F2A3C]">
              {(['both', 'ranged', 'melee'] as WeaponModeFilter[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setWeaponMode(m)}
                  className={`px-2 py-1 text-[11px] rounded cursor-pointer ${
                    weaponMode === m ? 'bg-[#1F2A3C] text-[#E6EDF5]' : 'text-[#8C9DB5]'
                  }`}
                >
                  {m === 'both' ? 'Alle' : m === 'ranged' ? 'Fern' : 'Nah'}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setTargetType('archetype')}
                className={`flex-1 py-1.5 text-xs rounded border cursor-pointer ${
                  targetType === 'archetype'
                    ? 'bg-[#1F2A3C] border-amber-500/50 text-amber-200'
                    : 'bg-[#0B111B] border-[#1F2A3C] text-[#8C9DB5]'
                }`}
              >
                Archetyp
              </button>
              <button
                type="button"
                onClick={() => setTargetType('datasheet')}
                className={`flex-1 py-1.5 text-xs rounded border cursor-pointer ${
                  targetType === 'datasheet'
                    ? 'bg-[#1F2A3C] border-amber-500/50 text-amber-200'
                    : 'bg-[#0B111B] border-[#1F2A3C] text-[#8C9DB5]'
                }`}
              >
                Datasheet
              </button>
            </div>

            {targetType === 'archetype' ? (
              <select
                value={selectedArchId}
                onChange={(e) => setSelectedArchId(e.target.value)}
                className="w-full bg-[#0B111B] border border-[#253347] rounded-md px-3 py-2 text-xs text-[#E6EDF5]"
              >
                {archetypes.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            ) : (
              <SearchableUnitSelect
                datasheets={allDatasheets}
                value={selectedTargetDsId}
                onChange={(id) => setSelectedTargetDsId(id)}
                ariaLabel="Ziel-Datasheet auswählen"
                placeholder="Ziel-Datasheet, Fraktion oder Keyword suchen…"
              />
            )}

            <div
              className="text-xs font-mono tabular-nums text-[#8C9DB5]"
              title={formatInvTooltip(activeTarget)}
            >
              {(() => {
                const invLabel = formatInvShort(activeTarget);
                return (
                  <>
                    Zielprofil: {activeTarget.models}× T{activeTarget.t} · Sv {activeTarget.sv}+
                    {invLabel ? ` / ${invLabel}` : ''} · W{activeTarget.w}
                    {activeTarget.fnp ? ` · FNP ${activeTarget.fnp}+` : ''}
                  </>
                );
              })()}
            </div>
          </div>

          {/* Weapons list with order & count controls */}
          <div className="space-y-2 pt-2 border-t border-[#1F2A3C]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-[#8C9DB5]">
                Waffen &amp; Abhandlungsreihenfolge ({activeWeapons.length} aktiv / {orderedWeapons.length} gesamt)
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(hasWeaponEdits || Boolean(attachedLeaderDs)) && (
                  <button
                    type="button"
                    disabled={savingLoadout}
                    onClick={() => {
                      setShowVariantForm((v) => !v);
                      if (!variantNameInput && attachedLeaderDs) {
                        setVariantNameInput(`+ ${attachedLeaderDs.name}`);
                      }
                      setVariantPtsInput(String(combinedTotalPts));
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 rounded cursor-pointer disabled:opacity-50"
                    title="Als eigene zusätzliche Variante (inkl. gewähltem Leader) im Ranking speichern"
                  >
                    <BookmarkPlus className="w-3 h-3" />
                    Als Variante speichern
                  </button>
                )}
                {hasWeaponEdits && (
                  <>
                    <button
                      type="button"
                      disabled={savingLoadout}
                      onClick={handleSaveLoadoutForRanking}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-amber-500 hover:bg-amber-400 text-[#0B111B] rounded cursor-pointer disabled:opacity-50"
                      title="Diese Bewaffnung als Standard-Loadout für das Fraktions-Ranking überschreiben"
                    >
                      <Save className="w-3 h-3" />
                      {savingLoadout ? 'Speichere...' : 'Standard ersetzen'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOrderedWeapons(defaultWeaponList);
                        setExtraWargearCounts({});
                        setEnabledAbilityKeys(
                          buildDefaultAbilitySet(datasheet, attachedLeaderDs, initialAbilityMode)
                        );
                        setActiveVariantBanner('');
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-[#CBD5E1] hover:text-white bg-[#0B111B] border border-[#253347] rounded cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Verwerfen
                    </button>
                  </>
                )}
                {!hasWeaponEdits && resolvedLoadout.source === 'manual' && (
                  <button
                    type="button"
                    disabled={savingLoadout}
                    onClick={handleResetManualLoadout}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-amber-300 hover:text-amber-200 bg-[#0B111B] border border-[#253347] rounded cursor-pointer disabled:opacity-50"
                    title="Gespeicherte manuelle Bewaffnung löschen und wieder Wahapedia-Standard verwenden"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Auf Standard zurücksetzen
                  </button>
                )}
              </div>
            </div>

            {showVariantForm && (
              <div className="p-2.5 bg-[#0B111B] border border-emerald-500/40 rounded-md space-y-2">
                <div className="text-[11px] text-emerald-300 font-medium">
                  Neue Ranking-Variante anlegen (erscheint zusätzlich neben dem Standard im Ranking)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={variantNameInput}
                    onChange={(e) => setVariantNameInput(e.target.value)}
                    placeholder="z. B. Superkrak + Vengor oder Mit Multi-Melta"
                    className="flex-1 min-w-[160px] bg-[#111827] border border-[#253347] rounded px-2.5 py-1 text-xs text-[#E6EDF5] placeholder:text-[#5B6E87] focus:outline-none focus:border-emerald-400"
                  />
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] text-[#8C9DB5]">Pkt:</span>
                    <input
                      type="number"
                      min={1}
                      max={2000}
                      value={variantPtsInput}
                      onChange={(e) => setVariantPtsInput(e.target.value)}
                      placeholder={String(liveUnitPts)}
                      className="w-16 bg-[#111827] border border-[#253347] rounded px-2 py-1 text-xs font-mono text-right text-[#E6EDF5]"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={savingLoadout || !variantNameInput.trim()}
                    onClick={handleSaveAsVariant}
                    className="px-2.5 py-1 text-xs font-medium bg-emerald-500 hover:bg-emerald-400 text-[#0B111B] rounded cursor-pointer disabled:opacity-50"
                  >
                    Speichern
                  </button>
                </div>
              </div>
            )}

            {savedVariantsForSize.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-[#8C9DB5]">Eigene Varianten:</span>
                {savedVariantsForSize.map((v) => (
                  <span
                    key={v.id}
                    className="inline-flex items-center gap-1 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 rounded px-2 py-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => handleLoadSavedVariant(v)}
                      className="hover:underline cursor-pointer"
                    >
                      {v.label}
                      {v.pts_override ? ` (${v.pts_override} Pkt)` : ''}
                    </button>
                    <button
                      type="button"
                      disabled={savingLoadout}
                      onClick={() => handleDeleteVariant(v.id)}
                      className="text-emerald-300/70 hover:text-red-400 cursor-pointer"
                      title="Variante löschen"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {datasheet.wargearCosts && datasheet.wargearCosts.length > 0 && (
              <div className="text-[11px] text-amber-300/85">
                11. Edition Ausrüstungskosten:{' '}
                {datasheet.wargearCosts.map((wc) => `${wc.name} (+${wc.pts} Pkt)`).join(' · ')}
              </div>
            )}
            {optionalWeaponCount > 0 && (
              <div className="text-[11px] text-[#6E8099]">
                Optionale Ausrüstung &amp; Alternativprofile starten auf 0 (Standard-Loadout) und können direkt per + zugeschaltet werden.
              </div>
            )}
            {orderedWeapons.length === 0 ? (
              <div className="text-xs text-[#6E8099] py-4 text-center">
                Keine Waffen für diese Auswahl hinterlegt. Unter „Datenpflege“ kann ein manuelles Loadout zugewiesen werden.
              </div>
            ) : (
              <div className="divide-y divide-[#1A2434] border border-[#1A2434] rounded-md">
                {orderedWeapons.map((w, idx) => {
                  const bd = w.id ? breakdownByWeaponId.get(w.id) : undefined;
                  const isOptionalDefault = !defaultCountById.has(w.id ?? '');
                  const isInactive = w.count === 0;
                  return (
                    <div
                      key={`${w.id}-${idx}`}
                      className={`p-2.5 flex items-center justify-between gap-2 transition-colors ${
                        isInactive ? 'bg-[#0B111B] opacity-70 hover:opacity-100' : 'bg-[#0E1522]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-medium text-[#E6EDF5] truncate">
                            {idx + 1}. {w.name}
                          </span>
                          {w.melee ? (
                            <span className="text-[10px] font-mono text-[#6E8099] shrink-0">Nah</span>
                          ) : (
                            <span className="text-[10px] font-mono text-[#6E8099] shrink-0">
                              {w.range_in}&quot;
                            </span>
                          )}
                          {isOptionalDefault && (
                            <span className="text-[10px] text-amber-300/80 bg-amber-500/10 border border-amber-500/25 rounded px-1 py-0.2 shrink-0">
                              Optional
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-0.5">
                          A {w.attacks_raw ?? '?'} · {w.skill ? `${w.skill}+` : 'Auto'} · S{w.s} · AP−{w.ap} · D {w.damage_raw ?? '?'}
                          {w.kws.length > 0 && ` · ${w.kws.map((k) => (k.arg ? `${k.kw} ${k.arg}` : k.num ? `${k.kw} ${k.num}` : k.kw)).join(', ')}`}
                        </div>
                        {bd && bd.lethalUsed !== null && (
                          <div className="text-[11px] text-amber-300 mt-0.5">
                            Lethal Hits: {bd.lethalUsed ? 'aktiviert (optimal)' : 'bewusst verzichtet (Wundwurf besser)'}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => updateWeaponCount(idx, w.count - 1)}
                          disabled={w.count <= 0}
                          className="p-1 text-[#8C9DB5] hover:text-[#E6EDF5] bg-[#0B111B] border border-[#253347] rounded disabled:opacity-30 cursor-pointer"
                          title="Anzahl verringern"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={30}
                          value={w.count}
                          onChange={(e) => updateWeaponCount(idx, Number(e.target.value))}
                          className={`w-11 bg-[#0B111B] border rounded px-1.5 py-0.5 text-xs font-mono text-right ${
                            isInactive
                              ? 'border-[#1F2A3C] text-[#6E8099]'
                              : 'border-[#253347] text-[#E6EDF5]'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => updateWeaponCount(idx, w.count + 1)}
                          disabled={w.count >= 30}
                          className="p-1 text-[#8C9DB5] hover:text-[#E6EDF5] bg-[#0B111B] border border-[#253347] rounded disabled:opacity-30 cursor-pointer"
                          title="Anzahl erhöhen"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveWeapon(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 text-[#8C9DB5] hover:text-[#E6EDF5] disabled:opacity-30 cursor-pointer"
                          title="Nach oben"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveWeapon(idx, 1)}
                          disabled={idx === orderedWeapons.length - 1}
                          className="p-1 text-[#8C9DB5] hover:text-[#E6EDF5] disabled:opacity-30 cursor-pointer"
                          title="Nach unten"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {nonWeaponWargear.length > 0 && (
              <div className="pt-2 space-y-2">
                <div className="text-[11px] font-semibold text-amber-300/90">
                  Optionale Sonderausrüstung (Nicht-Waffen · max. {resolvedLoadout.unitSize} Mod.)
                </div>
                <div className="divide-y divide-[#1A2434] border border-amber-500/30 rounded-md overflow-hidden">
                  {nonWeaponWargear.map((wc) => {
                    const count = extraWargearCounts[wc.name] ?? 0;
                    const isInactive = count === 0;
                    const matchedAb = datasheet.abilities.find(
                      (a) => a.name.toLowerCase() === wc.name.toLowerCase()
                    );
                    const totalUpgradePts = count * wc.pts;
                    return (
                      <div
                        key={wc.name}
                        className={`p-2.5 flex items-center justify-between gap-2 transition-colors ${
                          isInactive ? 'bg-[#0B111B] opacity-80 hover:opacity-100' : 'bg-amber-500/10'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="text-xs font-medium text-[#E6EDF5] truncate">
                              {wc.name}
                            </span>
                            <span className="text-[10px] font-mono text-amber-300 bg-amber-500/15 border border-amber-500/30 rounded px-1.5 py-0.2 shrink-0">
                              +{wc.pts} Pkt / Stk
                            </span>
                            {totalUpgradePts > 0 && (
                              <span className="text-[10px] font-mono text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 rounded px-1.5 py-0.2 shrink-0">
                                +{totalUpgradePts} Pkt gesamt
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-[#8C9DB5] mt-0.5">
                            {matchedAb?.effect
                              ? `${matchedAb.effect.summary} · schaltet Ability automatisch ein`
                              : 'Ausrüstungs-Upgrade (Punktkosten werden direkt einberechnet)'}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {resolvedLoadout.unitSize > 1 && count < resolvedLoadout.unitSize && (
                            <button
                              type="button"
                              onClick={() =>
                                updateExtraWargearCount(wc.name, resolvedLoadout.unitSize)
                              }
                              className="px-1.5 py-1 text-[10px] font-mono text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 rounded cursor-pointer whitespace-nowrap"
                              title={`Alle ${resolvedLoadout.unitSize} Modelle ausrüsten`}
                            >
                              Alle ({resolvedLoadout.unitSize})
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => updateExtraWargearCount(wc.name, count - 1)}
                            disabled={count <= 0}
                            className="p-1 text-[#8C9DB5] hover:text-[#E6EDF5] bg-[#0B111B] border border-[#253347] rounded disabled:opacity-30 cursor-pointer"
                            title="Anzahl verringern"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="number"
                            min={0}
                            max={resolvedLoadout.unitSize}
                            value={count}
                            aria-label={`Anzahl ${wc.name}`}
                            onChange={(e) =>
                              updateExtraWargearCount(wc.name, Number(e.target.value))
                            }
                            className={`w-11 bg-[#0B111B] border rounded px-1.5 py-0.5 text-xs font-mono text-right ${
                              isInactive
                                ? 'border-[#1F2A3C] text-[#6E8099]'
                                : 'border-amber-500/60 text-amber-200'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => updateExtraWargearCount(wc.name, count + 1)}
                            disabled={count >= resolvedLoadout.unitSize}
                            className="p-1 text-[#8C9DB5] hover:text-[#E6EDF5] bg-[#0B111B] border border-[#253347] rounded disabled:opacity-30 cursor-pointer"
                            title="Anzahl erhöhen"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Attack Chain Funnel + Kill Probability Distribution */}
        <div className="lg:col-span-7 space-y-5">
          {/* Summary KPI strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ['Ø Schaden', detailResult.expectedDamage.toFixed(2), 'LP Verlust'],
              ['Ø Kills', detailResult.expectedModelsKilled.toFixed(2), `von ${activeTarget.models} Mod.`],
              ['Effizienz', `${(efficiency * 100).toFixed(1)} %`, `${detailResult.expectedPtsKilled.toFixed(0)} Pkt getötet`],
              ['Wipe-Chance', `${(detailResult.wipeProbability * 100).toFixed(1)} %`, `DW: ${detailResult.expectedDevWounds.toFixed(2)}`],
            ].map(([title, val, sub]) => (
              <div key={title} className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-3">
                <div className="text-xs text-[#8C9DB5]">{title}</div>
                <div className="font-mono tabular-nums text-xl font-semibold text-[#E6EDF5] mt-1">
                  {val}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#6E8099] mt-0.5">{sub}</div>
              </div>
            ))}
          </div>

          {/* Attack Chain Funnel BarChart */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4">
            <h3 className="text-sm font-semibold text-[#E6EDF5] mb-3">
              Angriffskette: Attacken → Treffer → Wunden → Nicht gerettet → Schaden → Kills
            </h3>
            <ChartContainer className="h-48 w-full">
                <BarChart data={funnelData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke="#1F2A3C" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="step" stroke="#8C9DB5" tick={{ fontSize: 11 }} />
                  <YAxis stroke="#8C9DB5" tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0E1522',
                      border: '1px solid #253347',
                      borderRadius: 6,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                    {funnelData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
            </ChartContainer>
          </div>

          {/* Kill Distribution P(models_killed = k) */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4">
            <h3 className="text-sm font-semibold text-[#E6EDF5] mb-3">
              Exakte Verteilung der getöteten Modelle P(Kills = k)
            </h3>
            <ChartContainer className="h-48 w-full">
                <BarChart data={killDistData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke="#1F2A3C" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="kills" stroke="#8C9DB5" tick={{ fontSize: 11 }} />
                  <YAxis stroke="#8C9DB5" tick={{ fontSize: 11 }} unit="%" />
                  <Tooltip
                    formatter={(val: unknown, name: unknown) => [
                      `${val}%`,
                      name === 'probPct' ? 'Exakt k Kills' : 'Mindestens k Kills',
                    ]}
                    contentStyle={{
                      backgroundColor: '#0E1522',
                      border: '1px solid #253347',
                      borderRadius: 6,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="probPct" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                </BarChart>
            </ChartContainer>
          </div>
        </div>
      </div>
      </CollapsibleSection>

      {/* Modifier Panel */}
      <ModifierPanel
        mods={mods}
        ctx={ctx}
        rules={rules}
        onChangeMods={onChangeMods}
        onChangeCtx={onChangeCtx}
        defaultOpen={false}
      />

      {/* Comparison across ALL Archetypes */}
      <CollapsibleSection
        title={`Vergleich gegen alle ${archetypes.length} Ziel-Archetypen`}
        defaultOpen={true}
        noPadding
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                <th className="py-2.5 px-4">Ziel-Archetyp</th>
                <th className="py-2.5 px-3 text-right">Profil</th>
                <th className="py-2.5 px-3 text-right">Ø Schaden</th>
                <th className="py-2.5 px-3 text-right">Ø Kills</th>
                <th className="py-2.5 px-3 text-right">Wipe %</th>
                <th className="py-2.5 px-3 text-right">Ø Pkt getötet</th>
                <th className="py-2.5 px-4 text-right">Effizienz</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2434] text-xs">
              {archetypeComparison.map(({ archetype, result, efficiency: eff }) => (
                <tr
                  key={archetype.id}
                  onClick={() => {
                    setTargetType('archetype');
                    setSelectedArchId(archetype.id);
                  }}
                  className={`h-9 hover:bg-[#162033] cursor-pointer ${
                    targetType === 'archetype' && selectedArchId === archetype.id ? 'bg-[#172236]' : ''
                  }`}
                >
                  <td className="py-2 px-4 font-medium text-[#E6EDF5]">{archetype.label}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#8C9DB5]">
                    T{archetype.t} · {archetype.sv}+{archetype.inv ? `/${archetype.inv}++` : ''} · W{archetype.w}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                    {result.expectedDamage.toFixed(2)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                    {result.expectedModelsKilled.toFixed(2)} / {archetype.models}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                    {(result.wipeProbability * 100).toFixed(1)} %
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                    {result.expectedPtsKilled.toFixed(0)}
                  </td>
                  <td className="py-2 px-4 text-right font-mono tabular-nums font-semibold text-amber-300">
                    {(eff * 100).toFixed(1)} %
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CollapsibleSection>
    </div>
  );
};
