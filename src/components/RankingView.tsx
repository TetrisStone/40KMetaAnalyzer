import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, SlidersHorizontal, Save } from 'lucide-react';
import { CombatContext, Modifiers } from '../engine/crunch';
import { RulesConfig } from '../engine/rules';
import {
  buildWeightedTargets,
  computeFactionRankings,
  computeMetaArchetypeWeights,
  RankingTargetSpec,
  REFERENCE_ATTACKERS,
  TargetScopeMode,
  UnitRankingRow,
  WeaponModeFilter,
  WeightingMode,
} from '../analytics/mathhammer';
import { DatasheetFull, ListUnit, LoadoutSource, TargetArchetype } from '../types/domain';
import { ModifierPanel } from './ModifierPanel';

interface RankingViewProps {
  factionDatasheets: DatasheetFull[];
  allDatasheets: DatasheetFull[];
  archetypes: TargetArchetype[];
  listUnits: ListUnit[];
  mods: Modifiers;
  ctx: CombatContext;
  rules: RulesConfig;
  onChangeMods: (m: Modifiers) => void;
  onChangeCtx: (c: CombatContext) => void;
  onSelectUnit: (datasheetId: string) => void;
  onSaveManualWeights: (weights: Record<string, number>) => Promise<void>;
}

const KEYWORD_GROUPS = ['Infantry', 'Monster', 'Vehicle', 'Mounted', 'Character', 'Beast', 'Fly'];

function loadoutSourceLabel(src: LoadoutSource): string {
  switch (src) {
    case 'list-derived':
      return 'Turnierlisten';
    case '40kdc':
      return '40kdc-Standard';
    case 'manual':
      return 'Manuell';
    default:
      return 'Unbekannt';
  }
}

export const RankingView: React.FC<RankingViewProps> = ({
  factionDatasheets,
  allDatasheets,
  archetypes,
  listUnits,
  mods,
  ctx,
  rules,
  onChangeMods,
  onChangeCtx,
  onSelectUnit,
  onSaveManualWeights,
}) => {
  const [direction, setDirection] = useState<'offense' | 'defense'>('offense');
  const [metricScale, setMetricScale] = useState<'per_pt' | 'absolute'>('per_pt');
  const [weaponMode, setWeaponMode] = useState<WeaponModeFilter>('both');
  const [refAttackerId, setRefAttackerId] = useState<string>('all');

  const [scope, setScope] = useState<TargetScopeMode>('all');
  const [weighting, setWeighting] = useState<WeightingMode>('meta');
  const [selectedKeyword, setSelectedKeyword] = useState<string>('Infantry');
  const [selectedArchetypeId, setSelectedArchetypeId] = useState<string>(archetypes[2]?.id ?? archetypes[0]?.id ?? '');
  const [selectedTargetDsId, setSelectedTargetDsId] = useState<string>(allDatasheets[0]?.id ?? '');

  const [showManualSliders, setShowManualSliders] = useState(false);
  const [manualWeights, setManualWeights] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const a of archetypes) init[a.id] = a.weight_manual;
    return init;
  });
  const [savingWeights, setSavingWeights] = useState(false);

  const [sortCol, setSortCol] = useState<string>('primary');
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState('');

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

  const rows = useMemo(
    () =>
      computeFactionRankings(
        factionDatasheets,
        weightedTargets,
        weaponMode,
        mods,
        ctx,
        rules,
        refAttackerId
      ),
    [factionDatasheets, weightedTargets, weaponMode, mods, ctx, rules, refAttackerId]
  );

  const sortedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? rows.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            r.keywords.some((k) => k.toLowerCase().includes(q))
        )
      : rows;

    const getPrimary = (r: UnitRankingRow) => {
      if (direction === 'offense') {
        return metricScale === 'per_pt' ? r.efficiency : r.expectedDamage;
      }
      return metricScale === 'per_pt' ? r.durabilityPerPt : r.durabilityPtsToKill;
    };

    return [...filtered].sort((a, b) => {
      // Push unknown loadout units to bottom in offense mode
      if (direction === 'offense' && a.hasKnownLoadout !== b.hasKnownLoadout) {
        return a.hasKnownLoadout ? -1 : 1;
      }
      let va = 0;
      let vb = 0;
      if (sortCol === 'name') {
        return sortAsc ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
      } else if (sortCol === 'pts') {
        va = a.pts;
        vb = b.pts;
      } else if (sortCol === 'damage') {
        va = direction === 'offense' ? a.expectedDamage : a.durabilityPtsToKill;
        vb = direction === 'offense' ? b.expectedDamage : b.durabilityPtsToKill;
      } else if (sortCol === 'kills') {
        va = a.expectedModelsKilled;
        vb = b.expectedModelsKilled;
      } else if (sortCol === 'delta') {
        va = direction === 'offense' ? a.rankDelta : a.defRankDelta;
        vb = direction === 'offense' ? b.rankDelta : b.defRankDelta;
      } else {
        va = getPrimary(a);
        vb = getPrimary(b);
      }
      return sortAsc ? va - vb : vb - va;
    });
  }, [rows, searchQuery, direction, metricScale, sortCol, sortAsc]);

  const toggleSort = (col: string) => {
    if (sortCol === col) setSortAsc(!sortAsc);
    else {
      setSortCol(col);
      setSortAsc(col === 'name');
    }
  };

  const handleSaveWeights = async () => {
    setSavingWeights(true);
    try {
      await onSaveManualWeights(manualWeights);
    } finally {
      setSavingWeights(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Primary Mode & Target Configuration Bar */}
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Direction toggle: Offense vs Defense */}
          <div className="inline-flex bg-[#0B111B] p-1 rounded-md border border-[#1F2A3C]">
            <button
              type="button"
              onClick={() => setDirection('offense')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                direction === 'offense'
                  ? 'bg-amber-500 text-[#0B111B] font-semibold'
                  : 'text-[#94A3B8] hover:text-[#E6EDF5]'
              }`}
            >
              Schaden (Angriff)
            </button>
            <button
              type="button"
              onClick={() => setDirection('defense')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                direction === 'defense'
                  ? 'bg-amber-500 text-[#0B111B] font-semibold'
                  : 'text-[#94A3B8] hover:text-[#E6EDF5]'
              }`}
            >
              Haltbarkeit (Gegenrichtung)
            </button>
          </div>

          {/* Metric scale: Per point vs Absolute */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-[#0B111B] p-1 rounded-md border border-[#1F2A3C]">
              <button
                type="button"
                onClick={() => setMetricScale('per_pt')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  metricScale === 'per_pt'
                    ? 'bg-[#1F2A3C] text-[#E6EDF5]'
                    : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                }`}
              >
                Pro Punkt (Effizienz)
              </button>
              <button
                type="button"
                onClick={() => setMetricScale('absolute')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  metricScale === 'absolute'
                    ? 'bg-[#1F2A3C] text-[#E6EDF5]'
                    : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                }`}
              >
                Absolut
              </button>
            </div>

            {direction === 'offense' ? (
              <div className="inline-flex bg-[#0B111B] p-1 rounded-md border border-[#1F2A3C]">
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
                    onClick={() => setWeaponMode(m)}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      weaponMode === m
                        ? 'bg-[#1F2A3C] text-[#E6EDF5]'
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
                onChange={(e) => setRefAttackerId(e.target.value)}
                className="bg-[#0B111B] border border-[#253347] rounded-md px-3 py-2 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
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

        {/* Target Selection (when Offense mode) */}
        {direction === 'offense' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-3 border-t border-[#1F2A3C]">
            <div className="lg:col-span-4 space-y-1">
              <span className="text-xs text-[#8C9DB5]">Ziel-Auswahl</span>
              <div className="grid grid-cols-4 gap-1 bg-[#0B111B] p-1 rounded-md border border-[#1F2A3C]">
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
                    onClick={() => setScope(sc)}
                    className={`py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      scope === sc
                        ? 'bg-[#1F2A3C] text-amber-300'
                        : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 space-y-1">
              {scope === 'all' && (
                <>
                  <span className="text-xs text-[#8C9DB5]">Gewichtung über alle Profile</span>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 grid grid-cols-3 gap-1 bg-[#0B111B] p-1 rounded-md border border-[#1F2A3C]">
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
                          onClick={() => {
                            setWeighting(wm);
                            if (wm === 'manual') setShowManualSliders(true);
                          }}
                          className={`py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                            weighting === wm
                              ? 'bg-[#1F2A3C] text-[#E6EDF5]'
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
                        onClick={() => setShowManualSliders(!showManualSliders)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs bg-[#161F2E] hover:bg-[#1E2A3D] border border-[#253347] rounded-md text-[#E6EDF5] whitespace-nowrap cursor-pointer"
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
                  <span className="text-xs text-[#8C9DB5]">Keyword-Gruppe</span>
                  <select
                    value={selectedKeyword}
                    onChange={(e) => setSelectedKeyword(e.target.value)}
                    className="w-full bg-[#0B111B] border border-[#253347] rounded-md px-3 py-2 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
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
                  <span className="text-xs text-[#8C9DB5]">Ziel-Archetyp</span>
                  <select
                    value={selectedArchetypeId}
                    onChange={(e) => setSelectedArchetypeId(e.target.value)}
                    className="w-full bg-[#0B111B] border border-[#253347] rounded-md px-3 py-2 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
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
                  <span className="text-xs text-[#8C9DB5]">Konkretes Ziel-Datasheet</span>
                  <select
                    value={selectedTargetDsId}
                    onChange={(e) => setSelectedTargetDsId(e.target.value)}
                    className="w-full bg-[#0B111B] border border-[#253347] rounded-md px-3 py-2 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
                  >
                    {allDatasheets.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.faction_name} · T{d.models[0]?.t ?? '-'} Sv{d.models[0]?.sv ?? '-'}+ W{d.models[0]?.w ?? '-'})
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>

            <div className="lg:col-span-3 space-y-1">
              <span className="text-xs text-[#8C9DB5]">Einheiten filtern</span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Name oder Keyword..."
                className="w-full bg-[#0B111B] border border-[#253347] rounded-md px-3 py-2 text-xs text-[#E6EDF5] placeholder:text-[#5B6E87] focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>
        )}

        {/* Manual archetype weighting sliders */}
        {direction === 'offense' && scope === 'all' && weighting === 'manual' && showManualSliders && (
          <div className="pt-3 border-t border-[#1F2A3C] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#CBD5E1]">
                Manuelle Archetyp-Gewichte (werden automatisch auf 100 % normiert)
              </span>
              <button
                type="button"
                disabled={savingWeights}
                onClick={handleSaveWeights}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-500 hover:bg-amber-400 text-[#0B111B] rounded transition-colors cursor-pointer disabled:opacity-50"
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

      {/* 11th Edition Modifier & Context Bar */}
      <ModifierPanel
        mods={mods}
        ctx={ctx}
        rules={rules}
        onChangeMods={onChangeMods}
        onChangeCtx={onChangeCtx}
      />

      {/* High-Density Ranking Table */}
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1F2A3C] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#E6EDF5]">
              {direction === 'offense'
                ? 'Fraktions-Ranking: Offensiv-Effizienz & Schaden'
                : 'Fraktions-Ranking: Haltbarkeit pro Punkt (Gegenrichtung)'}
            </h2>
            <p className="text-xs text-[#8C9DB5] mt-0.5">
              {sortedRows.length} Einheiten ·{' '}
              {direction === 'offense'
                ? `Ziel: ${
                    scope === 'all'
                      ? `Alle Archetypen (${weighting === 'meta' ? 'Meta-gewichtet' : weighting === 'equal' ? 'gleichgewichtet' : 'manuell'})`
                      : scope === 'keyword'
                      ? `Keyword ${selectedKeyword}`
                      : weightedTargets[0]?.label ?? '—'
                  }`
                : 'Erwartete Punkte des Referenz-Angreifers zur Vernichtung, normiert pro Punkt der Einheit'}
            </p>
          </div>
          <span className="text-xs text-[#8C9DB5]">
            Zeile klicken für Detailanalyse
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                <th className="py-2.5 px-3 w-12 text-right font-mono">#</th>
                <th className="py-2.5 px-2 w-16 text-center">
                  <button
                    type="button"
                    onClick={() => toggleSort('delta')}
                    className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                  >
                    Δ-Rang <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                  >
                    Einheit <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('pts')}
                    className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                  >
                    Pkt <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('primary')}
                    className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 cursor-pointer"
                  >
                    {direction === 'offense'
                      ? metricScale === 'per_pt'
                        ? 'Effizienz (Pkt/Pkt)'
                        : 'Ø Schaden'
                      : metricScale === 'per_pt'
                      ? 'Haltbarkeit / Pkt'
                      : 'Pkt bis Wipe'}
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">Δ durch Mods</th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('damage')}
                    className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                  >
                    {direction === 'offense' ? 'Ø Schaden' : 'Angreifer-Pkt'}
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                {direction === 'offense' ? (
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('kills')}
                      className="inline-flex items-center gap-1 hover:text-[#E6EDF5] cursor-pointer"
                    >
                      Ø Kills <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                ) : (
                  <th className="py-2.5 px-3 text-right">Defensiv-Profil</th>
                )}
                <th className="py-2.5 px-3">Ausrüstung</th>
                <th className="py-2.5 px-2 w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2434] text-sm">
              {sortedRows.map((row) => {
                const disabled = direction === 'offense' && !row.hasKnownLoadout;
                const rank = direction === 'offense' ? row.modifiedRank : row.modifiedDefRank;
                const rankDelta = direction === 'offense' ? row.rankDelta : row.defRankDelta;

                const primaryVal =
                  direction === 'offense'
                    ? metricScale === 'per_pt'
                      ? row.efficiency
                      : row.expectedDamage
                    : metricScale === 'per_pt'
                    ? row.durabilityPerPt
                    : row.durabilityPtsToKill;

                const modDeltaVal =
                  direction === 'offense'
                    ? metricScale === 'per_pt'
                      ? row.efficiencyDelta
                      : row.damageDelta
                    : row.durabilityDelta;

                return (
                  <tr
                    key={row.datasheetId}
                    onClick={() => onSelectUnit(row.datasheetId)}
                    className={`h-10 transition-colors cursor-pointer ${
                      disabled
                        ? 'opacity-45 bg-[#0D131F] hover:bg-[#131C2D]'
                        : 'hover:bg-[#162033]'
                    }`}
                  >
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-xs text-[#8C9DB5]">
                      {rank ?? '—'}
                    </td>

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
                        <span className="text-[#54647B]">—</span>
                      )}
                    </td>

                    <td className="py-2 px-3">
                      <div className="flex items-baseline gap-2">
                        <span className="font-medium text-[#E6EDF5]">{row.name}</span>
                        <span className="text-xs text-[#6E8099]">
                          {row.unitSize} Mod · {row.role}
                        </span>
                      </div>
                    </td>

                    <td className="py-2 px-3 text-right font-mono tabular-nums text-xs text-[#CBD5E1]">
                      {row.pts}
                    </td>

                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-[#E6EDF5]">
                      {disabled
                        ? '—'
                        : direction === 'offense' && metricScale === 'per_pt'
                        ? `${(primaryVal * 100).toFixed(1)} %`
                        : primaryVal.toFixed(2)}
                    </td>

                    <td className="py-2 px-3 text-right font-mono tabular-nums text-xs">
                      {disabled || Math.abs(modDeltaVal) < 1e-4 ? (
                        <span className="text-[#54647B]">0,00</span>
                      ) : (
                        <span className={modDeltaVal > 0 ? 'text-emerald-400' : 'text-red-400'}>
                          {modDeltaVal > 0 ? '+' : ''}
                          {direction === 'offense' && metricScale === 'per_pt'
                            ? `${(modDeltaVal * 100).toFixed(1)} pp`
                            : modDeltaVal.toFixed(2)}
                        </span>
                      )}
                    </td>

                    <td className="py-2 px-3 text-right font-mono tabular-nums text-xs text-[#CBD5E1]">
                      {disabled
                        ? '—'
                        : direction === 'offense'
                        ? row.expectedDamage.toFixed(2)
                        : `${row.durabilityPtsToKill.toFixed(0)} Pkt`}
                    </td>

                    {direction === 'offense' ? (
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-xs text-[#CBD5E1]">
                        {disabled ? '—' : row.expectedModelsKilled.toFixed(2)}
                      </td>
                    ) : (
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-xs text-[#94A3B8]">
                        T{row.t} · {row.sv}+{row.inv ? `/${row.inv}++` : ''} · W{row.w}
                        {row.fnp ? ` · FNP ${row.fnp}+` : ''}
                        {row.damageReduction > 0 ? ` · −${row.damageReduction}D` : ''}
                      </td>
                    )}

                    <td className="py-2 px-3 text-xs text-[#8C9DB5] whitespace-nowrap">
                      {loadoutSourceLabel(row.loadoutSource)}
                    </td>

                    <td className="py-2 px-2 text-right text-[#54647B]">
                      <ChevronRight className="w-4 h-4 inline" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
