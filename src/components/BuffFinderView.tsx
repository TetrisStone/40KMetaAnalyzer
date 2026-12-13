import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Crosshair,
  Download,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  BuffCategory,
  BuffSourceType,
  DatasheetFull,
  Detachment,
  Faction,
  StructuredBuffRule,
} from '../types/domain';
import {
  BuffFinderFilters,
  DEFAULT_BUFF_FINDER_FILTERS,
  findBuffsAcrossFaction,
  findBuffsForUnit,
  getSmDetachmentChapter,
  getSmRuleChapter,
  isBoardingActionDetachmentName,
  isSmChapterAccessible,
  MatchedBuffEntry,
  mergeRuleMathBuffs,
  SM_CHAPTER_LIST,
} from '../analytics/buffFinder';
import { getDatasheetBasePts, getDatasheetSubFaction } from '../analytics/mathhammer';
import { getUnitBuffChips, UnitBuffs } from '../engine/unitBuffs';
import { matchUnitSearch } from '../lib/unitSearch';
import { formatInvShort, formatInvTooltip } from '../lib/invFormat';
import { usePersistedState } from '../lib/viewStateStore';

interface BuffFinderViewProps {
  activeFactionId: string;
  factions: Faction[];
  factionDatasheets: DatasheetFull[];
  allDatasheets: DatasheetFull[];
  detachments: Detachment[];
  buffRules: StructuredBuffRule[];
  selectedUnitId: string; // '' = Alle Einheiten (kein Einheiten-Filter)
  onChangeSelectedUnitId: (id: string) => void;
  onOpenUnitDetail: (datasheetId: string) => void;
  unitBuffsByRow: Record<string, UnitBuffs>;
  onApplyBuffToUnit: (datasheet: DatasheetFull, nextBuffs: UnitBuffs | undefined) => void;
  onOpenRanking: () => void;
  onRefresh: () => Promise<void> | void;
  isStaticMode?: boolean;
}

const SOURCE_META: Record<
  BuffSourceType,
  { label: string; shortLabel: string; accentText: string }
> = {
  stratagem: { label: 'Stratagem', shortLabel: 'Stratagems', accentText: 'text-amber-300' },
  detachment: { label: 'Detachment-Regel', shortLabel: 'Detachment', accentText: 'text-sky-300' },
  faction: { label: 'Fraktionsregel', shortLabel: 'Fraktion', accentText: 'text-indigo-300' },
  enhancement: { label: 'Enhancement', shortLabel: 'Enhancements', accentText: 'text-violet-300' },
  leader: { label: 'Leader', shortLabel: 'Leader', accentText: 'text-emerald-300' },
};

const CATEGORY_META: Record<BuffCategory, { label: string; accentText: string }> = {
  offense: { label: 'Offensiv', accentText: 'text-rose-300' },
  defense: { label: 'Defensiv', accentText: 'text-sky-300' },
  mobility: { label: 'Mobilität', accentText: 'text-emerald-300' },
  utility: { label: 'Utility', accentText: 'text-[#CBD5E1]' },
};

const PHASE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'ALL', label: 'Alle Phasen' },
  { value: 'command', label: 'Command-Phase' },
  { value: 'movement', label: 'Bewegungsphase' },
  { value: 'shooting', label: 'Schussphase' },
  { value: 'charge', label: 'Charge-Phase' },
  { value: 'fight', label: 'Nahkampfphase' },
  { value: 'passive', label: 'Passiv / Beliebig' },
];

const QUICK_BUFF_QUERIES = [
  'Sustained Hits 1',
  'Lethal Hits',
  'Devastating Wounds',
  '+1 Verwunden',
  '+2 Stärke',
  '−1 AP',
  'Stealth',
  'Advance & Charge',
  'Feel No Pain',
];

export const BuffFinderView: React.FC<BuffFinderViewProps> = ({
  activeFactionId,
  factions,
  factionDatasheets,
  allDatasheets,
  detachments,
  buffRules,
  selectedUnitId,
  onChangeSelectedUnitId,
  onOpenUnitDetail,
  unitBuffsByRow,
  onApplyBuffToUnit,
  onOpenRanking,
  onRefresh,
  isStaticMode = false,
}) => {
  const [unitQuery, setUnitQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [filters, setFilters] = usePersistedState<BuffFinderFilters>(
    'bufffinder.filters',
    DEFAULT_BUFF_FINDER_FILTERS,
    (loaded, fb) => ({ ...fb, ...loaded })
  );
  const [appliedRuleIds, setAppliedRuleIds] = useState<Record<string, boolean>>({});
  const [syncingBuffs, setSyncingBuffs] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const isSmActive = activeFactionId === 'SM';
  const effectiveSmChapter = isSmActive ? filters.smChapter || 'ALL' : 'ALL';
  const effectiveSmChapterOnly =
    isSmActive &&
    effectiveSmChapter !== 'ALL' &&
    effectiveSmChapter !== 'Adeptus Astartes' &&
    Boolean(filters.smChapterOnly);

  const factionNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of factions) m.set(f.id, f.name);
    m.set('CORE', 'Core');
    return m;
  }, [factions]);

  const dsById = useMemo(
    () => new Map(allDatasheets.map((d) => [d.id, d])),
    [allDatasheets]
  );

  const unitPool = useMemo(() => {
    const src = activeFactionId === 'ALL' ? allDatasheets : factionDatasheets;
    const filtered = isSmActive
      ? src.filter((u) =>
          isSmChapterAccessible(
            getDatasheetSubFaction(u),
            effectiveSmChapter,
            effectiveSmChapterOnly
          )
        )
      : src;
    return [...filtered].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }, [
    activeFactionId,
    allDatasheets,
    factionDatasheets,
    isSmActive,
    effectiveSmChapter,
    effectiveSmChapterOnly,
  ]);

  // Unit selection is strictly OPTIONAL: '' => null (search across all units in active faction!)
  const selectedUnit = useMemo(() => {
    if (!selectedUnitId) return null;
    return unitPool.find((d) => d.id === selectedUnitId) ?? null;
  }, [unitPool, selectedUnitId]);

  const filteredUnits = useMemo(() => {
    const q = unitQuery.trim();
    if (!q) return unitPool.slice(0, 60);
    return unitPool
      .map((u) => ({
        unit: u,
        match: matchUnitSearch(q, u.name, u.keywords, [u.role]),
      }))
      .filter((x) => x.match.matched)
      .sort((a, b) => b.match.score - a.match.score || a.unit.name.localeCompare(b.unit.name, 'de'))
      .slice(0, 40)
      .map((x) => x.unit);
  }, [unitPool, unitQuery]);

  // Available detachments for the selected unit's faction or active faction (excluding Boarding Actions & rival SM chapters)
  const scopeFactionId = selectedUnit ? selectedUnit.faction_id : activeFactionId;
  const effectiveDetChapterScope = useMemo(() => {
    if (scopeFactionId !== 'SM') return 'ALL';
    if (effectiveSmChapter !== 'ALL') return effectiveSmChapter;
    if (selectedUnit) {
      const ch = getDatasheetSubFaction(selectedUnit);
      if (ch !== 'Adeptus Astartes') return ch;
    }
    return 'ALL';
  }, [scopeFactionId, effectiveSmChapter, selectedUnit]);

  const factionDetachments = useMemo(() => {
    const set = new Set<string>();
    const addIfAllowed = (name: string) => {
      if (!name || isBoardingActionDetachmentName(name)) return;
      if (scopeFactionId === 'SM' && effectiveDetChapterScope !== 'ALL') {
        const detCh = getSmDetachmentChapter(name);
        if (!isSmChapterAccessible(detCh, effectiveDetChapterScope, effectiveSmChapterOnly)) return;
      }
      set.add(name);
    };
    for (const d of detachments) {
      if (
        (scopeFactionId === 'ALL' || d.faction_id === scopeFactionId) &&
        d.name &&
        !/boarding\s+actions/i.test(d.type || '')
      ) {
        addIfAllowed(d.name);
      }
    }
    for (const r of buffRules) {
      if (
        (scopeFactionId === 'ALL' || r.faction_id === scopeFactionId) &&
        r.detachment &&
        r.detachment !== 'Fraktionsregel' &&
        r.detachment !== 'Allgemein' &&
        r.detachment !== 'Core Stratagem'
      ) {
        addIfAllowed(r.detachment);
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'de'));
  }, [
    scopeFactionId,
    effectiveDetChapterScope,
    effectiveSmChapterOnly,
    detachments,
    buffRules,
  ]);

  const effectiveDetachment = useMemo(() => {
    if (filters.detachment === 'ALL' || filters.detachment === 'CORE') return filters.detachment;
    return factionDetachments.includes(filters.detachment) ? filters.detachment : 'ALL';
  }, [filters.detachment, factionDetachments]);

  const effectiveFilters = useMemo<BuffFinderFilters>(
    () => ({
      ...filters,
      detachment: effectiveDetachment,
      smChapter: effectiveSmChapter,
      smChapterOnly: effectiveSmChapterOnly,
    }),
    [filters, effectiveDetachment, effectiveSmChapter, effectiveSmChapterOnly]
  );

  // Unfiltered by sourceType so counts on every source tab stay accurate
  const allMatchesWithoutSourceFilter = useMemo(() => {
    const baseFilters: BuffFinderFilters = { ...effectiveFilters, sourceType: 'all' };
    if (selectedUnit) {
      return findBuffsForUnit(selectedUnit, buffRules, allDatasheets, baseFilters);
    }
    return findBuffsAcrossFaction(activeFactionId, buffRules, allDatasheets, baseFilters);
  }, [selectedUnit, activeFactionId, buffRules, allDatasheets, effectiveFilters]);

  const visibleMatches = useMemo(() => {
    if (effectiveFilters.sourceType === 'all') return allMatchesWithoutSourceFilter;
    return allMatchesWithoutSourceFilter.filter(
      (m) => m.rule.sourceType === effectiveFilters.sourceType
    );
  }, [allMatchesWithoutSourceFilter, effectiveFilters.sourceType]);

  const sourceCounts = useMemo(() => {
    const counts: Record<'all' | BuffSourceType, number> = {
      all: allMatchesWithoutSourceFilter.length,
      stratagem: 0,
      detachment: 0,
      faction: 0,
      enhancement: 0,
      leader: 0,
    };
    for (const m of allMatchesWithoutSourceFilter) {
      counts[m.rule.sourceType] += 1;
    }
    return counts;
  }, [allMatchesWithoutSourceFilter]);

  const activeUnitRowKey = useMemo(() => {
    if (!selectedUnit) return '';
    const sizes = selectedUnit.costs.map((c) => c.models).filter((m) => m > 0);
    const minSize = sizes.length > 0 ? Math.min(...sizes) : 1;
    return `${selectedUnit.id}:${minSize}`;
  }, [selectedUnit]);

  const currentUnitBuffs = activeUnitRowKey ? unitBuffsByRow[activeUnitRowKey] : undefined;
  const currentUnitBuffChips = useMemo(
    () => getUnitBuffChips(currentUnitBuffs),
    [currentUnitBuffs]
  );

  const handleApplyRule = (entry: MatchedBuffEntry) => {
    if (!selectedUnit || !entry.rule.mathBuffs) return;
    const merged = mergeRuleMathBuffs(currentUnitBuffs, entry.rule.mathBuffs);
    onApplyBuffToUnit(selectedUnit, merged);
    setAppliedRuleIds((prev) => ({ ...prev, [entry.rule.id]: true }));
    window.setTimeout(() => {
      setAppliedRuleIds((prev) => {
        const next = { ...prev };
        delete next[entry.rule.id];
        return next;
      });
    }, 2000);
  };

  const handleSyncBuffsNow = async () => {
    setSyncingBuffs(true);
    setSyncError(null);
    try {
      const resp = await fetch('/api/import/wahapedia/sync-buffs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ edition: 'wh40k11ed' }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        throw new Error(json?.error || 'Synchronisierung fehlgeschlagen.');
      }
      await onRefresh();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Synchronisierung fehlgeschlagen.');
    } finally {
      setSyncingBuffs(false);
    }
  };

  const primaryModel = selectedUnit?.models[0];
  const basePts = selectedUnit ? getDatasheetBasePts(selectedUnit) : 0;
  const activeFactionLabel =
    activeFactionId === 'ALL'
      ? 'Alle Fraktionen'
      : isSmActive && effectiveSmChapter !== 'ALL'
      ? effectiveSmChapter === 'Adeptus Astartes'
        ? 'Space Marines · Nur Generisch'
        : effectiveSmChapterOnly
        ? `${effectiveSmChapter} (nur Ordens-eigene)`
        : `${effectiveSmChapter} + Generisch`
      : factionNameMap.get(activeFactionId) ?? activeFactionId;

  const hasAnyActiveFilter = Boolean(
    selectedUnit ||
      effectiveFilters.sourceType !== 'all' ||
      effectiveFilters.category !== 'all' ||
      effectiveFilters.detachment !== 'ALL' ||
      effectiveFilters.phase !== 'ALL' ||
      effectiveSmChapter !== 'ALL' ||
      effectiveFilters.search.trim() ||
      effectiveFilters.onlyMathApplicable
  );

  return (
    <div className="space-y-4">
      {/* Header & Dual Primary Search (Buff Search + Optional Unit Filter) */}
      <section className="bg-[#101826] border border-[#1E2B3E] rounded-lg p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-lg font-semibold text-[#E6EDF5] tracking-tight">
              Unit-Buff-Finder
            </h1>
            <p className="text-xs text-[#8C9DB5] mt-0.5">
              Suche direkt nach jedem Buff (z.B. „Sustained Hits 1“) über alle Quellen oder
              schränke optional auf eine konkrete Einheit ein.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {selectedUnit && (
              <button
                type="button"
                onClick={() => onOpenUnitDetail(selectedUnit.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D1422] border border-[#253347] text-xs font-medium text-[#CBD5E1] hover:text-amber-200 hover:border-amber-500/50 transition-colors cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>Einheit im Detail</span>
              </button>
            )}
            {!isStaticMode && buffRules.length === 0 && (
              <button
                type="button"
                onClick={handleSyncBuffsNow}
                disabled={syncingBuffs}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-xs font-semibold text-[#0A0F1A] transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{syncingBuffs ? 'Lade Regeln…' : 'Buff-Regeln laden'}</span>
              </button>
            )}
          </div>
        </div>

        {syncError && (
          <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
            {syncError}
          </div>
        )}

        {/* Dual Primary Inputs: 1) Buff Search, 2) Optional Unit Selector */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          {/* Primary Buff / Effect Search */}
          <div className="lg:col-span-7 space-y-1.5">
            <label
              htmlFor="buff-search-input"
              className="block text-[11px] font-medium uppercase tracking-wider text-[#6E8099]"
            >
              Buff oder Effekt suchen
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-amber-400/80 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="buff-search-input"
                type="text"
                value={effectiveFilters.search}
                onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                placeholder="z.B. Sustained Hits 1, Lethal Hits, +2 Stärke, −1 AP, Stealth, Advance & Charge…"
                className="w-full bg-[#0A0F1A] border border-[#253347] focus:border-amber-500 rounded-lg pl-9 pr-8 py-2 text-sm text-[#E6EDF5] placeholder:text-[#5B6E87] focus:outline-none"
              />
              {effectiveFilters.search && (
                <button
                  type="button"
                  onClick={() => setFilters((prev) => ({ ...prev, search: '' }))}
                  aria-label="Buff-Suche leeren"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6E8099] hover:text-[#E6EDF5] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {/* Subtle inline quick-search terms (no boxed pill clutter) */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#6E8099]">
              <span>Schnellsuche:</span>
              {QUICK_BUFF_QUERIES.map((term, idx) => {
                const isActive =
                  effectiveFilters.search.trim().toLowerCase() === term.toLowerCase();
                return (
                  <React.Fragment key={term}>
                    {idx > 0 && <span className="text-[#334155]">·</span>}
                    <button
                      type="button"
                      onClick={() =>
                        setFilters((prev) => ({
                          ...prev,
                          search: isActive ? '' : term,
                        }))
                      }
                      className={`transition-colors cursor-pointer ${
                        isActive
                          ? 'text-amber-300 font-semibold underline underline-offset-2'
                          : 'text-[#94A3B8] hover:text-amber-200'
                      }`}
                    >
                      {term}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          {/* Optional Unit Selector */}
          <div className="lg:col-span-5 relative space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="buff-unit-picker"
                className="block text-[11px] font-medium uppercase tracking-wider text-[#6E8099]"
              >
                Auf Einheit einschränken <span className="normal-case text-[#5B6E87]">(optional)</span>
              </label>
              {selectedUnit && (
                <button
                  type="button"
                  onClick={() => {
                    onChangeSelectedUnitId('');
                    setUnitQuery('');
                    setPickerOpen(false);
                  }}
                  className="text-[11px] text-amber-300 hover:text-amber-200 cursor-pointer"
                >
                  Alle Einheiten zeigen
                </button>
              )}
            </div>
            <div className="relative">
              <Crosshair className="w-3.5 h-3.5 text-[#6E8099] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="buff-unit-picker"
                type="text"
                value={pickerOpen ? unitQuery : selectedUnit?.name ?? ''}
                onFocus={() => {
                  setPickerOpen(true);
                  setUnitQuery('');
                }}
                onChange={(e) => {
                  setUnitQuery(e.target.value);
                  if (!pickerOpen) setPickerOpen(true);
                }}
                placeholder={`Alle Einheiten (${activeFactionLabel}) — optional Einheit wählen…`}
                className="w-full bg-[#0A0F1A] border border-[#253347] focus:border-amber-500 rounded-lg pl-8 pr-8 py-2 text-sm text-[#E6EDF5] placeholder:text-[#5B6E87] focus:outline-none"
              />
              {(pickerOpen || selectedUnit) && (
                <button
                  type="button"
                  onClick={() => {
                    if (pickerOpen) {
                      setPickerOpen(false);
                      setUnitQuery('');
                    } else {
                      onChangeSelectedUnitId('');
                    }
                  }}
                  aria-label={pickerOpen ? 'Auswahl schließen' : 'Einheiten-Filter aufheben'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6E8099] hover:text-[#E6EDF5] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {pickerOpen && (
              <div className="absolute z-30 mt-1 w-full max-h-72 overflow-y-auto bg-[#0D1422] border border-[#253347] rounded-lg shadow-2xl divide-y divide-[#182234]">
                <button
                  type="button"
                  onClick={() => {
                    onChangeSelectedUnitId('');
                    setPickerOpen(false);
                    setUnitQuery('');
                  }}
                  className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                    !selectedUnit
                      ? 'bg-[#162235] text-amber-300 font-medium'
                      : 'text-[#CBD5E1] hover:bg-[#131C2B]'
                  }`}
                >
                  <span>Alle Einheiten (kein Einheiten-Filter)</span>
                  <span className="text-[11px] text-[#6E8099]">{activeFactionLabel}</span>
                </button>
                {filteredUnits.length === 0 ? (
                  <div className="px-3 py-4 text-xs text-[#6E8099]">
                    Keine Einheit für „{unitQuery}“ gefunden.
                  </div>
                ) : (
                  filteredUnits.map((u) => {
                    const pts = getDatasheetBasePts(u);
                    const isSelected = u.id === selectedUnit?.id;
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => {
                          onChangeSelectedUnitId(u.id);
                          setPickerOpen(false);
                          setUnitQuery('');
                        }}
                        className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#162235] text-amber-300'
                            : 'text-[#E6EDF5] hover:bg-[#131C2B]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate">{u.name}</div>
                          <div className="text-[11px] text-[#6E8099] truncate">
                            {u.role} · {u.keywords.slice(0, 4).join(', ')}
                          </div>
                        </div>
                        <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums shrink-0">
                          {pts > 0 ? `${pts} Pkt` : '—'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        {/* Selected Unit Inline Profile & Keywords (shown only when a unit filter is active) */}
        {selectedUnit && (
          <div className="bg-[#0D1422] border border-[#1E2B3E] rounded-lg px-3.5 py-2.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="text-[#6E8099]">Aktiver Einheiten-Filter:</span>
                <span className="font-semibold text-[#E6EDF5]">{selectedUnit.name}</span>
                <span className="text-[#475569]">·</span>
                <span className="text-[#8C9DB5]">{selectedUnit.role}</span>
                {basePts > 0 && (
                  <>
                    <span className="text-[#475569]">·</span>
                    <span className="font-mono text-amber-300 tabular-nums">{basePts} Pkt</span>
                  </>
                )}
                {selectedUnit.leaderIds.length > 0 && (
                  <>
                    <span className="text-[#475569]">·</span>
                    <span className="text-emerald-300 tabular-nums">
                      {selectedUnit.leaderIds.length} mögliche Leader
                    </span>
                  </>
                )}
              </div>
              {primaryModel && (
                <div
                  className="font-mono text-[11px] text-[#94A3B8] tabular-nums"
                  title={formatInvTooltip(primaryModel)}
                >
                  {(() => {
                    const invLabel = formatInvShort(primaryModel);
                    return (
                      <>
                        M{primaryModel.m}" · T{primaryModel.t} · Sv{primaryModel.sv}+
                        {invLabel ? `/${invLabel}` : ''} · W{primaryModel.w} · OC
                        {primaryModel.oc}
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
            <div className="text-[11px] text-[#6E8099] leading-relaxed">
              <span className="text-[#94A3B8] font-medium">Keywords: </span>
              {[...selectedUnit.factionKeywords, ...selectedUnit.keywords].join(' · ') || '—'}
            </div>
          </div>
        )}

        {/* Active Per-Unit Buffs Strip */}
        {selectedUnit && currentUnitBuffChips.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1A2638] text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#CBD5E1]">
              <span className="text-amber-300 font-medium inline-flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" />
                Aktive Einzel-Buffs ({selectedUnit.name}):
              </span>
              <span className="font-mono text-[11px] text-[#E6EDF5]">
                {currentUnitBuffChips.join(' · ')}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenRanking}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200 cursor-pointer"
              >
                <span>Im Ranking ansehen</span>
                <ArrowRight className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onApplyBuffToUnit(selectedUnit, undefined)}
                className="inline-flex items-center gap-1 text-xs text-[#8C9DB5] hover:text-rose-300 cursor-pointer"
                title="Einzel-Buffs dieser Einheit zurücksetzen"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Filter Bar */}
      <section className="bg-[#101826] border border-[#1E2B3E] rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Source Type Segmented Tabs */}
          <div className="flex flex-wrap items-center gap-1 bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]">
            {(
              ['all', 'stratagem', 'detachment', 'faction', 'enhancement', 'leader'] as Array<
                'all' | BuffSourceType
              >
            ).map((src) => {
              const active = effectiveFilters.sourceType === src;
              const label = src === 'all' ? 'Alle' : SOURCE_META[src].shortLabel;
              return (
                <button
                  key={src}
                  type="button"
                  onClick={() => setFilters((prev) => ({ ...prev, sourceType: src }))}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                    active
                      ? 'bg-[#1A2940] text-amber-300'
                      : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                  }`}
                >
                  <span>{label}</span>
                  <span className="font-mono text-[11px] opacity-75 tabular-nums">
                    {sourceCounts[src]}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Category Segmented Filter */}
          <div className="flex flex-wrap items-center gap-1 bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]">
            {(['all', 'offense', 'defense', 'mobility', 'utility'] as Array<'all' | BuffCategory>).map(
              (cat) => {
                const active = effectiveFilters.category === cat;
                const label = cat === 'all' ? 'Alle Typen' : CATEGORY_META[cat].label;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setFilters((prev) => ({ ...prev, category: cat }))}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1A2940] text-[#E6EDF5]'
                        : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                    }`}
                  >
                    {label}
                  </button>
                );
              }
            )}
          </div>
        </div>

        {/* Secondary Controls: SM Chapter (when SM active), Detachment, Phase, Checkboxes */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          {isSmActive && (
            <div className="lg:col-span-3">
              <select
                aria-label="SM-Orden filtern"
                value={effectiveSmChapter}
                onChange={(e) => {
                  const nextCh = e.target.value;
                  setFilters((prev) => ({
                    ...prev,
                    smChapter: nextCh,
                    smChapterOnly:
                      nextCh === 'ALL' || nextCh === 'Adeptus Astartes'
                        ? false
                        : prev.smChapterOnly,
                  }));
                }}
                className={`w-full bg-[#0A0F1A] border rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500 cursor-pointer ${
                  effectiveSmChapter !== 'ALL'
                    ? 'border-amber-500/60 text-amber-200 font-medium'
                    : 'border-[#253347] text-[#E6EDF5]'
                }`}
              >
                <option value="ALL">Alle SM-Orden (Generisch &amp; Kapitel)</option>
                <option value="Adeptus Astartes">Nur Generisch (Codex SM)</option>
                {SM_CHAPTER_LIST.map((ch) => (
                  <option key={ch} value={ch}>
                    {ch} (inkl. Generisch)
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className={isSmActive ? 'lg:col-span-3' : 'lg:col-span-4'}>
            <select
              aria-label="Detachment filtern"
              value={effectiveFilters.detachment}
              onChange={(e) => setFilters((prev) => ({ ...prev, detachment: e.target.value }))}
              className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500 cursor-pointer"
            >
              <option value="ALL">Alle Detachments ({factionDetachments.length})</option>
              <option value="CORE">Nur Core Stratagems</option>
              {factionDetachments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div className={isSmActive ? 'lg:col-span-2' : 'lg:col-span-3'}>
            <select
              aria-label="Phase filtern"
              value={effectiveFilters.phase}
              onChange={(e) => setFilters((prev) => ({ ...prev, phase: e.target.value }))}
              className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500 cursor-pointer"
            >
              {PHASE_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div
            className={`${
              isSmActive ? 'lg:col-span-4' : 'lg:col-span-5'
            } flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-[#94A3B8]`}
          >
            {isSmActive &&
              effectiveSmChapter !== 'ALL' &&
              effectiveSmChapter !== 'Adeptus Astartes' && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-amber-200">
                  <input
                    type="checkbox"
                    checked={effectiveSmChapterOnly}
                    onChange={(e) =>
                      setFilters((prev) => ({ ...prev, smChapterOnly: e.target.checked }))
                    }
                    className="accent-amber-500 rounded cursor-pointer"
                  />
                  <span>Nur {effectiveSmChapter}</span>
                </label>
              )}
            {selectedUnit && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={effectiveFilters.includeViaLeader}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, includeViaLeader: e.target.checked }))
                  }
                  className="accent-amber-500 rounded cursor-pointer"
                />
                <span>Via Leader</span>
              </label>
            )}
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={effectiveFilters.includeCoreStratagems}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, includeCoreStratagems: e.target.checked }))
                }
                className="accent-amber-500 rounded cursor-pointer"
              />
              <span>Core</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={effectiveFilters.onlyMathApplicable}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, onlyMathApplicable: e.target.checked }))
                }
                className="accent-amber-500 rounded cursor-pointer"
              />
              <span>Nur Mathhammer</span>
            </label>
          </div>
        </div>
      </section>

      {/* Results Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8C9DB5] px-0.5">
        <div className="tabular-nums">
          <span className="text-[#E6EDF5] font-semibold">{visibleMatches.length}</span>{' '}
          {visibleMatches.length === 1 ? 'Quelle' : 'Quellen'}
          {effectiveFilters.search.trim() && (
            <>
              {' '}
              für <span className="text-amber-300 font-medium">„{effectiveFilters.search.trim()}“</span>
            </>
          )}
          {selectedUnit ? (
            <>
              {' '}
              passend für <span className="text-[#E6EDF5] font-medium">{selectedUnit.name}</span>
            </>
          ) : (
            <>
              {' '}
              in <span className="text-[#E6EDF5] font-medium">{activeFactionLabel}</span> (alle
              Einheiten)
            </>
          )}
          {effectiveFilters.detachment !== 'ALL' && (
            <span> · Detachment: {effectiveFilters.detachment}</span>
          )}
        </div>
        {hasAnyActiveFilter && (
          <button
            type="button"
            onClick={() => {
              setFilters(DEFAULT_BUFF_FINDER_FILTERS);
              onChangeSelectedUnitId('');
            }}
            className="text-amber-300 hover:text-amber-200 font-medium cursor-pointer"
          >
            Alle Filter zurücksetzen
          </button>
        )}
      </div>

      {/* Results Grid */}
      {visibleMatches.length === 0 ? (
        <div className="bg-[#101826] border border-[#1E2B3E] rounded-lg p-8 text-center space-y-3">
          <div className="text-sm font-medium text-[#E6EDF5]">
            Keine passenden Buff-Quellen gefunden.
          </div>
          <div className="text-xs text-[#8C9DB5]">
            {buffRules.length === 0
              ? 'Es wurden noch keine Stratagem-, Detachment- oder Enhancement-Regeln für diesen Snapshot synchronisiert.'
              : selectedUnit
              ? `Für „${selectedUnit.name}“ gibt es mit den aktuellen Filtern keinen Treffer. Du kannst den Einheiten-Filter aufheben, um alle Quellen in ${activeFactionLabel} zu sehen.`
              : 'Prüfe Suchbegriff, Detachment-, Phasen- oder Kategorie-Filter.'}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {buffRules.length === 0 && !isStaticMode ? (
              <button
                type="button"
                onClick={handleSyncBuffsNow}
                disabled={syncingBuffs}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-[#0A0F1A] cursor-pointer"
              >
                {syncingBuffs ? 'Lade Regeln…' : 'Buff-Regeln von Wahapedia synchronisieren'}
              </button>
            ) : (
              <>
                {selectedUnit && (
                  <button
                    type="button"
                    onClick={() => onChangeSelectedUnitId('')}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-xs font-medium text-amber-200 hover:border-amber-400 cursor-pointer"
                  >
                    Einheiten-Filter aufheben (alle Einheiten)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFilters(DEFAULT_BUFF_FINDER_FILTERS)}
                  className="px-3 py-1.5 rounded-lg bg-[#162235] border border-[#253347] text-xs font-medium text-[#E6EDF5] hover:border-amber-500/50 cursor-pointer"
                >
                  Such- &amp; Quellfilter zurücksetzen
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {visibleMatches.map((entry) => {
            const { rule, matchMode, viaLeaders } = entry;
            const srcMeta = SOURCE_META[rule.sourceType];
            const catMeta = CATEGORY_META[rule.category];
            const justApplied = Boolean(appliedRuleIds[rule.id]);
            const showFactionTag = activeFactionId === 'ALL' && rule.faction_id !== 'CORE';
            const smRuleChapter =
              isSmActive && rule.faction_id === 'SM' ? getSmRuleChapter(rule, dsById) : '';
            const smChapterLabel =
              smRuleChapter === 'Adeptus Astartes' ? 'Generisch' : smRuleChapter;

            return (
              <article
                key={rule.id}
                className="bg-[#101826] border border-[#1E2B3E] hover:border-[#2C3E58] rounded-lg p-4 flex flex-col gap-3 transition-colors"
              >
                {/* 1. Metadaten-Zeile (unboxed, · getrennt) */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-medium">
                      <span className={srcMeta.accentText}>{srcMeta.label}</span>
                      {showFactionTag && (
                        <>
                          <span className="text-[#475569]">·</span>
                          <span className="text-[#CBD5E1]">
                            {factionNameMap.get(rule.faction_id) ?? rule.faction_id}
                          </span>
                        </>
                      )}
                      {smChapterLabel && (
                        <>
                          <span className="text-[#475569]">·</span>
                          <span
                            className={
                              smChapterLabel === 'Generisch'
                                ? 'text-[#8C9DB5]'
                                : 'text-amber-200'
                            }
                          >
                            {smChapterLabel}
                          </span>
                        </>
                      )}
                      <span className="text-[#475569]">·</span>
                      <span className="text-[#94A3B8]">{rule.detachment}</span>
                      <span className="text-[#475569]">·</span>
                      <span className="font-mono text-[#E6EDF5] tabular-nums">
                        {rule.costLabel}
                      </span>
                      <span className="text-[#475569]">·</span>
                      <span className={catMeta.accentText}>{catMeta.label}</span>
                    </div>
                    <h2 className="text-sm font-semibold text-[#E6EDF5] leading-snug">
                      {rule.name}
                    </h2>
                  </div>

                  {selectedUnit && rule.mathBuffs && (
                    <button
                      type="button"
                      onClick={() => handleApplyRule(entry)}
                      title={`Mechanischen Buff auf ${selectedUnit.name} im Ranking anwenden`}
                      className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                        justApplied
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-[#0D1422] border-[#253347] text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-200'
                      }`}
                    >
                      {justApplied ? (
                        <>
                          <Check className="w-3 h-3" />
                          <span>Aktiviert</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3 h-3 text-amber-400" />
                          <span>Anwenden</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                {/* 2. Buff (ganz oben im Inhalt) */}
                <div className="bg-[#0C1320] border border-[#1B283C] rounded-md px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-400/90 mb-0.5">
                    Buff
                  </div>
                  <div className="text-sm font-semibold text-[#F1F5F9] leading-snug">
                    {rule.buffSummary}
                  </div>
                </div>

                {/* 3. Strukturierte Fakten */}
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs">
                  <div>
                    <dt className="text-[10px] uppercase tracking-wider text-[#6E8099]">Phase</dt>
                    <dd className="text-[#DCE5F2] font-medium mt-0.5">{rule.phase}</dd>
                  </div>

                  <div>
                    <dt className="text-[10px] uppercase tracking-wider text-[#6E8099]">
                      Zeitpunkt
                    </dt>
                    <dd className="text-[#DCE5F2] mt-0.5">{rule.timing}</dd>
                  </div>

                  <div className="sm:col-span-2">
                    <dt className="text-[10px] uppercase tracking-wider text-[#6E8099]">
                      Unit Restriction
                    </dt>
                    <dd className="text-[#DCE5F2] mt-0.5">
                      <span>{rule.unitRestriction.label}</span>
                      {matchMode === 'via-leader' && viaLeaders.length > 0 && (
                        <span className="text-violet-300">
                          {' '}
                          · Freigeschaltet via Leader: {viaLeaders.slice(0, 3).join(', ')}
                          {viaLeaders.length > 3 ? ` (+${viaLeaders.length - 3})` : ''}
                        </span>
                      )}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[10px] uppercase tracking-wider text-[#6E8099]">
                      Ziel-Einschränkung
                    </dt>
                    <dd className="text-[#CBD5E1] mt-0.5">{rule.targetRestriction || '—'}</dd>
                  </div>

                  <div>
                    <dt className="text-[10px] uppercase tracking-wider text-[#6E8099]">
                      Sonstige Voraussetzungen
                    </dt>
                    <dd className="text-[#CBD5E1] mt-0.5">
                      {rule.otherConditions.length > 0 ? rule.otherConditions.join(' · ') : '—'}
                    </dd>
                  </div>
                </dl>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
