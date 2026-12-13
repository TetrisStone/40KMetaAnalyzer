import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Filter, Info } from 'lucide-react';
import { FORCE_DISPOSITIONS, RulesConfig } from '../engine/rules';
import { computeMetaAnalytics, MetaFilter, UnitMetaRow } from '../analytics/meta';
import { ChartContainer } from './ChartContainer';
import { CollapsibleSection } from './CollapsibleSection';
import {
  ArmyList,
  DatasheetFull,
  ListUnit,
  PointChangeMarker,
  TargetArchetype,
  TournamentEvent,
  TournamentGame,
  TournamentParticipant,
} from '../types/domain';
import { usePersistedState } from '../lib/viewStateStore';

interface MetaViewProps {
  activeFactionId: string;
  events: TournamentEvent[];
  participants: TournamentParticipant[];
  lists: ArmyList[];
  listUnits: ListUnit[];
  games: TournamentGame[];
  datasheets: DatasheetFull[];
  archetypes: TargetArchetype[];
  pointChanges: PointChangeMarker[];
  rules: RulesConfig;
  onSelectUnit: (datasheetId: string) => void;
}

const LINE_COLORS = ['#F59E0B', '#10B981', '#38BDF8', '#A78BFA', '#FB7185'];

export const MetaView: React.FC<MetaViewProps> = ({
  activeFactionId,
  events,
  participants,
  lists,
  listUnits,
  games,
  datasheets,
  archetypes,
  pointChanges,
  rules,
  onSelectUnit,
}) => {
  const [subTab, setSubTab] = usePersistedState<
    'units' | 'archetypes' | 'lift' | 'dispositions' | 'trends'
  >('meta.subTab', 'units');
  const [archetypeLens, setArchetypeLens] = usePersistedState<'both' | 'offensive' | 'defensive'>(
    'meta.archetypeLens',
    'both'
  );
  const [offensePhase, setOffensePhase] = usePersistedState<'all' | 'ranged' | 'melee'>(
    'meta.offensePhase',
    'all'
  );
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [subFaction, setSubFaction] = usePersistedState<string>('meta.subFaction', 'ALL');

  const [filter, setFilter] = usePersistedState<Omit<MetaFilter, 'factionId' | 'subFaction'>>(
    'meta.filter.v2',
    {
      startDate: '2026-06-01',
      endDate: '2026-12-31',
      minPlayers: 12,
      minRounds: 3,
      minListCoverage: 0.7,
      country: 'ALL',
      onlyUndefeated: false,
      onlyTopCut: false,
      excludeMirrors: true,
    }
  );

  const [minCoLists, setMinCoLists] = usePersistedState<number>(
    'meta.minCoLists',
    rules.MIN_COOCCURRENCE_LISTS
  );

  const countries = useMemo(() => {
    const s = new Set(events.map((e) => e.country));
    return ['ALL', ...Array.from(s).sort()];
  }, [events]);

  // Available Space Marines chapters in imported lists
  const availableSubFactions = useMemo(() => {
    if (activeFactionId !== 'SM') return [];
    const counts = new Map<string, number>();
    for (const l of lists) {
      if (l.faction_id !== 'SM') continue;
      const sf = l.sub_faction || 'Codex SM';
      counts.set(sf, (counts.get(sf) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [activeFactionId, lists]);

  const activeSubFaction = activeFactionId === 'SM' ? subFaction : 'ALL';

  const effectiveRules = useMemo(
    () => ({ ...rules, MIN_COOCCURRENCE_LISTS: minCoLists }),
    [rules, minCoLists]
  );

  const meta = useMemo(
    () =>
      computeMetaAnalytics(
        events,
        participants,
        lists,
        listUnits,
        games,
        datasheets,
        { ...filter, factionId: activeFactionId, subFaction: activeSubFaction },
        effectiveRules,
        archetypes
      ),
    [
      events,
      participants,
      lists,
      listUnits,
      games,
      datasheets,
      archetypes,
      filter,
      activeFactionId,
      activeSubFaction,
      effectiveRules,
    ]
  );

  const inspectedUnit: UnitMetaRow | null = useMemo(() => {
    if (!selectedUnitId) return meta.unitRows[0] ?? null;
    return meta.unitRows.find((u) => u.datasheetId === selectedUnitId) ?? meta.unitRows[0] ?? null;
  }, [selectedUnitId, meta.unitRows]);

  // Top 5 units for weekly trend chart
  const topTrendUnits = useMemo(() => meta.unitRows.slice(0, 5), [meta.unitRows]);

  const trendChartData = useMemo(() => {
    return meta.weeklyTrends.map((wt) => {
      const row: Record<string, string | number> = { week: wt.week };
      for (const u of topTrendUnits) {
        row[u.name] = Number(((wt.unitUsage[u.datasheetId] ?? 0) * 100).toFixed(1));
      }
      return row;
    });
  }, [meta.weeklyTrends, topTrendUnits]);

  // Unique point change dates that fall in our trend range
  const pointChangeWeeks = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ week: string; label: string }> = [];
    for (const pc of pointChanges) {
      // Snap to nearest trend week
      const matchWeek = meta.weeklyTrends.find((wt) => wt.week >= pc.date)?.week ?? meta.weeklyTrends[0]?.week;
      if (matchWeek && !seen.has(matchWeek)) {
        seen.add(matchWeek);
        out.push({ week: matchWeek, label: `Punkte-Update (${pc.date})` });
      }
    }
    return out;
  }, [pointChanges, meta.weeklyTrends]);

  const activeMetaFilterCount =
    (filter.onlyUndefeated ? 1 : 0) +
    (filter.onlyTopCut ? 1 : 0) +
    (!filter.excludeMirrors ? 1 : 0) +
    (filter.country !== 'ALL' ? 1 : 0) +
    (activeSubFaction !== 'ALL' ? 1 : 0) +
    (filter.minPlayers !== 12 || filter.minRounds !== 3 || filter.minListCoverage !== 0.7 ? 1 : 0);

  const maxUsageRate = useMemo(
    () => Math.max(...meta.unitRows.map((r) => r.usageRate), 0.01),
    [meta.unitRows]
  );

  return (
    <div className="space-y-4">
      {/* Sub-Navigation at Top */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 bg-[#101826] p-1 rounded-xl border border-[#1E2B3E] overflow-x-auto max-w-full">
          {(
            [
              ['units', 'Usage & Win-Delta'],
              ['archetypes', 'Archetypen & Schadensprofile'],
              ['lift', 'Ko-Okkurrenz (Lift)'],
              ['dispositions', 'Force Dispositions & Paare'],
              ['trends', 'Wochen-Trends'],
            ] as Array<[typeof subTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                subTab === id
                  ? 'bg-amber-500 text-[#0A0F1A] font-semibold'
                  : 'text-[#94A3B8] hover:text-[#E6EDF5]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          className="inline-flex items-center gap-1.5 text-[11px] text-[#7D8FA8] px-2"
          title={`Win-Delta ist eine statistische Korrelation (Empirical-Bayes-Shrinkage mit k = ${rules.SHRINKAGE_K} und 90-%-Beta-Posterior-Intervall).`}
        >
          <Info className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Empirical Bayes (k = {rules.SHRINKAGE_K}) · 90-%-Beta-CI</span>
        </div>
      </div>

      {/* Collapsible Tournament Filter Bar */}
      <CollapsibleSection
        title="Turnier-Filter & Stichprobe"
        icon={<Filter className="w-4 h-4 text-amber-400" />}
        badge={activeMetaFilterCount > 0 ? `${activeMetaFilterCount} aktiv` : null}
        badgeTone="amber"
        defaultOpen={false}
        summary={
          <span className="font-mono tabular-nums text-[11px] text-[#8C9DB5]">
            {meta.filteredEventsCount} Events · {meta.filteredListsCount} Listen · {meta.filteredGamesCount} Spiele · Basis-WR{' '}
            <strong className="text-[#E6EDF5]">
              {(meta.factionBaseWinRate * 100).toFixed(1)} %
            </strong>
            {activeSubFaction !== 'ALL' ? ` · ${activeSubFaction}` : ''}
            {filter.onlyUndefeated ? ' · Ungeschlagen' : ''}
            {filter.onlyTopCut ? ' · Top-Cut' : ''}
          </span>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <label className="space-y-1">
              <span className="text-xs text-[#8C9DB5]">Von Datum</span>
              <input
                type="date"
                value={filter.startDate}
                onChange={(e) => setFilter({ ...filter, startDate: e.target.value })}
                className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-[#8C9DB5]">Bis Datum</span>
              <input
                type="date"
                value={filter.endDate}
                onChange={(e) => setFilter({ ...filter, endDate: e.target.value })}
                className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-[#8C9DB5]">Min. Spieler</span>
              <input
                type="number"
                min={4}
                max={200}
                value={filter.minPlayers}
                onChange={(e) => setFilter({ ...filter, minPlayers: Number(e.target.value) })}
                className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-[#8C9DB5]">Min. Runden</span>
              <input
                type="number"
                min={1}
                max={10}
                value={filter.minRounds}
                onChange={(e) => setFilter({ ...filter, minRounds: Number(e.target.value) })}
                className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
              />
            </label>
            <label
              className="space-y-1"
              title="Anteil der Teilnehmer eines Turniers, deren Armeeliste eingelesen werden konnte (z. B. 0,7 = mind. 70 % aller Spielerlisten vorhanden). Filtert unvollständige Turniere heraus."
            >
              <span className="text-xs text-[#8C9DB5]">Min. List-Coverage</span>
              <input
                type="number"
                step={0.05}
                min={0}
                max={1}
                value={filter.minListCoverage}
                onChange={(e) => setFilter({ ...filter, minListCoverage: Number(e.target.value) })}
                className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-[#8C9DB5]">Land</span>
              <select
                value={filter.country}
                onChange={(e) => setFilter({ ...filter, country: e.target.value })}
                className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs text-[#E6EDF5]"
              >
                {countries.map((c) => (
                  <option key={c} value={c}>
                    {c === 'ALL' ? 'Alle Länder' : c}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Space Marines Orden / Sub-Fraktion Filter */}
          {activeFactionId === 'SM' && availableSubFactions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#1E2B3E]">
              <span className="text-xs text-[#8C9DB5] mr-1">Orden / Sub-Fraktion:</span>
              <button
                type="button"
                onClick={() => setSubFaction('ALL')}
                className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                  subFaction === 'ALL'
                    ? 'bg-sky-500/20 border-sky-500/70 text-sky-200 font-medium'
                    : 'bg-[#0A0F1A] border-[#1E2B3E] text-[#94A3B8] hover:text-[#E6EDF5]'
                }`}
              >
                Alle Orden
              </button>
              {availableSubFactions.map(([sf, cnt]) => (
                <button
                  key={sf}
                  type="button"
                  onClick={() => setSubFaction(sf)}
                  className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                    subFaction === sf
                      ? 'bg-sky-500/20 border-sky-500/70 text-sky-200 font-medium'
                      : 'bg-[#0A0F1A] border-[#1E2B3E] text-[#94A3B8] hover:text-[#E6EDF5]'
                  }`}
                >
                  {sf} <span className="font-mono text-[10px] opacity-75">({cnt})</span>
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1E2B3E]">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  [
                    'onlyUndefeated',
                    'Nur ungeschlagene Listen (0 Niederlagen)',
                    'Zeigt nur Listen von Spielern, die das gesamte Turnier ohne Niederlage beendet haben.',
                  ],
                  [
                    'onlyTopCut',
                    'Nur Top-Cut (Top 20 %)',
                    'Zeigt nur Listen der besten 20 % jedes Turniers (Top 3 bis Top 8 je nach Turniergröße) bzw. explizite Top-Cut-Brackets.',
                  ],
                  [
                    'excludeMirrors',
                    'Spiegelmatches ausschließen',
                    'Ignoriert Spiele derselben Fraktion gegeneinander, damit die Winrate nicht künstlich Richtung 50 % gezogen wird.',
                  ],
                ] as Array<[keyof typeof filter, string, string]>
              ).map(([key, label, hint]) => {
                const active = Boolean(filter[key]);
                return (
                  <button
                    key={key}
                    type="button"
                    title={hint}
                    onClick={() => setFilter({ ...filter, [key]: !active })}
                    className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500/20 border-amber-500/70 text-amber-200 font-medium'
                        : 'bg-[#0A0F1A] border-[#1E2B3E] text-[#94A3B8] hover:text-[#E6EDF5]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </CollapsibleSection>

      {/* TAB 1: Usage & Win-Delta */}
      {subTab === 'units' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-8 bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                    <th className="py-2.5 px-3">Einheit</th>
                    <th
                      className="py-2.5 px-3 text-right"
                      title="Anteil der gefilterten Listen, in denen diese Einheit mind. 1× enthalten ist."
                    >
                      Usage
                    </th>
                    <th
                      className="py-2.5 px-2 text-right"
                      title="Durchschnittliche Stückzahl dieser Einheit in Listen, die sie spielen."
                    >
                      Ø Anz.
                    </th>
                    <th
                      className="py-2.5 px-3 text-right"
                      title="Anzahl ungeschlagener Listen (0 Niederlagen) mit dieser Einheit und Anteil an allen ungeschlagenen Listen dieser Fraktion."
                    >
                      Ungeschl.
                    </th>
                    <th className="py-2.5 px-3 text-right">Spiele (G)</th>
                    <th
                      className="py-2.5 px-3 text-right"
                      title="Abweichung der Siegquote in Prozentpunkten (pp) vom Fraktions-Durchschnitt (Basis-WR), bei kleinen Fallzahlen statistisch Richtung 0 geglättet (Empirical Bayes)."
                    >
                      Win-Delta (Shrunk)
                    </th>
                    <th
                      className="py-2.5 px-3 text-right"
                      title="90-%-Unsicherheitsbereich für das echte Win-Delta. Liegen beide Werte über 0 (z. B. [+0.7 ; +8.5]), ist der Vorteil statistisch belastbar."
                    >
                      90-%-Intervall
                    </th>
                    <th className="py-2.5 px-3">Top-Disposition</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A2434] text-xs">
                  {meta.unitRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-[#6E8099]">
                        Keine Listen erfüllen die aktuellen Turnierfilter. Filter lockern oder Listen importieren.
                      </td>
                    </tr>
                  ) : (
                    meta.unitRows.map((row) => {
                      const active = inspectedUnit?.datasheetId === row.datasheetId;
                      return (
                        <tr
                          key={row.datasheetId}
                          onClick={() => setSelectedUnitId(row.datasheetId)}
                          className={`h-10 cursor-pointer transition-colors ${
                            active ? 'bg-[#182438]' : 'hover:bg-[#151F30]'
                          }`}
                        >
                          <td className="py-2 px-3">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectUnit(row.datasheetId);
                              }}
                              className="font-medium text-[#E6EDF5] hover:text-amber-300 text-left cursor-pointer"
                            >
                              {row.name}
                            </button>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#E6EDF5] font-medium min-w-[84px]">
                            <div>{(row.usageRate * 100).toFixed(1)} %</div>
                            <div className="mt-1 h-1 w-full bg-[#0A0F1A] rounded-full overflow-hidden">
                              <div
                                className="h-full rounded-full bg-amber-400/75"
                                style={{
                                  width: `${Math.max(4, Math.min(100, Math.round((row.usageRate / maxUsageRate) * 100)))}%`,
                                }}
                              />
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#94A3B8]">
                            {row.avgCountWhenTaken.toFixed(2)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                            {row.undefeatedListsCount} ({(row.undefeatedRate * 100).toFixed(0)} %)
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                            {row.games}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                            <span
                              className={
                                row.winDelta > 0.005
                                  ? 'text-emerald-400'
                                  : row.winDelta < -0.005
                                  ? 'text-red-400'
                                  : 'text-[#94A3B8]'
                              }
                            >
                              {row.winDelta >= 0 ? '+' : ''}
                              {(row.winDelta * 100).toFixed(1)} pp
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#8C9DB5]">
                            [{row.ci90Low >= 0 ? '+' : ''}
                            {(row.ci90Low * 100).toFixed(1)} ; {row.ci90High >= 0 ? '+' : ''}
                            {(row.ci90High * 100).toFixed(1)}]
                          </td>
                          <td className="py-2 px-3 text-[#CBD5E1] whitespace-nowrap">
                            {row.topDisposition}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right Inspector: Selected Unit Disposition Breakdown & vs Opponent Disposition */}
          <div className="xl:col-span-4 bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-4">
            {inspectedUnit ? (
              <>
                <div>
                  <div className="text-xs text-[#8C9DB5]">Dispositions-Aufschlüsselung</div>
                  <h3 className="text-base font-semibold text-[#E6EDF5] mt-0.5">
                    {inspectedUnit.name}
                  </h3>
                  <div className="text-xs font-mono tabular-nums text-[#8C9DB5] mt-1">
                    {inspectedUnit.listsWithUnit} / {inspectedUnit.totalFactionLists} Listen · Roh-WR {(inspectedUnit.rawWinRate * 100).toFixed(1)} %
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[#1F2A3C]">
                  <div className="text-xs font-medium text-[#CBD5E1]">In eigener Force Disposition</div>
                  {FORCE_DISPOSITIONS.map((disp) => {
                    const st = inspectedUnit.dispositionBreakdown[disp];
                    return (
                      <div key={disp} className="flex items-center justify-between text-xs py-1">
                        <span className="text-[#94A3B8] truncate pr-2">{disp}</span>
                        <span className="font-mono tabular-nums text-[#E6EDF5] shrink-0">
                          {st ? `${st.lists} L · ${st.winDelta >= 0 ? '+' : ''}${(st.winDelta * 100).toFixed(1)} pp` : '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[#1F2A3C]">
                  <div className="text-xs font-medium text-[#CBD5E1]">Win-Delta gegen gegnerische Disposition</div>
                  {FORCE_DISPOSITIONS.map((disp) => {
                    const st = inspectedUnit.vsOppDisposition[disp];
                    return (
                      <div key={disp} className="flex items-center justify-between text-xs py-1">
                        <span className="text-[#94A3B8] truncate pr-2">vs. {disp}</span>
                        {st && st.games > 0 ? (
                          <span
                            className={`font-mono tabular-nums shrink-0 ${
                              st.winDelta >= 0 ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {st.winDelta >= 0 ? '+' : ''}
                            {(st.winDelta * 100).toFixed(1)} pp ({st.games}G)
                          </span>
                        ) : (
                          <span className="font-mono text-[#54647B]">—</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="text-xs text-[#6E8099]">Einheit links auswählen.</div>
            )}
          </div>
        </div>
      )}

      {/* TAB 1b: Defensiv-Archetypen & Offensiv-Schadensprofile in der Meta */}
      {subTab === 'archetypes' && (
        <div className="space-y-5">
          {/* Lens switcher: Both / Offensive Damage Profiles / Defensive Target Archetypes */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111827] border border-[#1F2A3C] rounded-lg px-4 py-2.5">
            <div className="flex items-center gap-1 bg-[#0B111B] border border-[#1F2A3C] rounded-md p-0.5">
              {(
                [
                  ['both', 'Beide Ansichten'],
                  ['offensive', 'Offensiv (Schadensprofile)'],
                  ['defensive', 'Defensiv (Ziel-Archetypen)'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setArchetypeLens(id)}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                    archetypeLens === id
                      ? 'bg-amber-500 text-[#0B111B] font-semibold'
                      : 'text-[#94A3B8] hover:text-[#E6EDF5]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {meta.offensiveProfileRows.length > 0 && (() => {
              const teq = meta.offensiveProfileRows.find((r) => r.id === 'anti_teq_t6');
              const t12 = meta.offensiveProfileRows.find((r) => r.id === 'anti_t12');
              const tank = meta.offensiveProfileRows.find((r) => r.id === 'anti_tank_t10');
              const getShare = (row: typeof teq) =>
                !row
                  ? 0
                  : offensePhase === 'ranged'
                  ? row.rangedDmgShare
                  : offensePhase === 'melee'
                  ? row.meleeDmgShare
                  : row.totalDmgShare;
              return (
                <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                  {teq && (
                    <span className="text-[#CBD5E1]">
                      Anti-T6/Terminator:{' '}
                      <strong className="text-amber-300">{(getShare(teq) * 100).toFixed(1)} %</strong>
                    </span>
                  )}
                  {tank && (
                    <span className="text-[#CBD5E1]">
                      Anti-T9–10:{' '}
                      <strong className="text-sky-300">{(getShare(tank) * 100).toFixed(1)} %</strong>
                    </span>
                  )}
                  {t12 && (
                    <span className="text-[#CBD5E1]">
                      Anti-T12:{' '}
                      <strong className="text-emerald-300">{(getShare(t12) * 100).toFixed(1)} %</strong>
                    </span>
                  )}
                </div>
              );
            })()}
          </div>

          {/* SECTION A: Offensiv-Meta (Schadensprofile) */}
          {(archetypeLens === 'both' || archetypeLens === 'offensive') && (
            <div className="space-y-4">
              <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#E6EDF5]">
                      Offensiv-Meta: Welche Schadensprofile dominieren? (S / AP / D)
                    </h3>
                    <p className="text-xs text-[#8C9DB5] mt-0.5">
                      Verteilung des tatsächlichen Schadensvolumens (Attacken × Trefferchance × Schaden, ohne Backup-CCW) aller gespielten Waffen im Filter – aufgeteilt in Fernkampf (FK) &amp; Nahkampf (NK).
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1 bg-[#0B111B] border border-[#1F2A3C] rounded-md p-0.5">
                      {(
                        [
                          ['all', 'Gesamt'],
                          ['ranged', 'Nur Fernkampf'],
                          ['melee', 'Nur Nahkampf'],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setOffensePhase(id)}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                            offensePhase === id
                              ? 'bg-[#1E293B] text-amber-300 border border-amber-500/40'
                              : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {meta.offensiveProfileRows.length > 0 ? (
                  <ChartContainer className="h-60 w-full">
                      <BarChart
                        data={meta.offensiveProfileRows.map((r) => {
                          const totalPct =
                            offensePhase === 'ranged'
                              ? r.rangedDmgShare * 100
                              : offensePhase === 'melee'
                              ? r.meleeDmgShare * 100
                              : r.totalDmgShare * 100;
                          const rangedPct =
                            offensePhase === 'all'
                              ? Number((totalPct * r.rangedRatio).toFixed(1))
                              : offensePhase === 'ranged'
                              ? Number(totalPct.toFixed(1))
                              : 0;
                          const meleePct =
                            offensePhase === 'all'
                              ? Number((totalPct * (1 - r.rangedRatio)).toFixed(1))
                              : offensePhase === 'melee'
                              ? Number(totalPct.toFixed(1))
                              : 0;
                          return {
                            name: r.label,
                            spec: r.spec,
                            targetHint: r.targetHint,
                            rangedPct,
                            meleePct,
                            totalPct: Number(totalPct.toFixed(1)),
                            avgAtk:
                              offensePhase === 'ranged'
                                ? r.avgRangedAttacksPerList
                                : offensePhase === 'melee'
                                ? r.avgMeleeAttacksPerList
                                : r.avgAttacksPerList,
                            heavyDeltaPp: Number((r.heavyWinDelta * 100).toFixed(1)),
                            heavyGames: r.heavyGames,
                          };
                        })}
                        layout="vertical"
                        margin={{ top: 6, right: 28, bottom: 6, left: 14 }}
                      >
                        <CartesianGrid stroke="#1F2A3C" strokeDasharray="3 3" horizontal={false} />
                        <XAxis type="number" unit="%" stroke="#8C9DB5" tick={{ fontSize: 11 }} />
                        <YAxis
                          type="category"
                          dataKey="name"
                          width={190}
                          stroke="#CBD5E1"
                          tick={{ fontSize: 11 }}
                        />
                        <Tooltip
                          cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                          content={({ active, payload }) => {
                            if (!active || !payload || !payload.length) return null;
                            const d = payload[0].payload as {
                              name: string;
                              spec: string;
                              targetHint: string;
                              rangedPct: number;
                              meleePct: number;
                              totalPct: number;
                              avgAtk: number;
                              heavyDeltaPp: number;
                              heavyGames: number;
                            };
                            return (
                              <div className="bg-[#0E1522] border border-[#253347] rounded-md p-3 text-xs space-y-1 shadow-xl">
                                <div className="font-semibold text-[#E6EDF5]">{d.name}</div>
                                <div className="text-[11px] text-[#8C9DB5]">
                                  {d.spec} → {d.targetHint}
                                </div>
                                <div className="font-mono tabular-nums space-y-0.5 pt-1 border-t border-[#1F2A3C]">
                                  <div>
                                    Anteil am Meta-Output:{' '}
                                    <span className="text-amber-300 font-semibold">
                                      {d.totalPct.toFixed(1)} %
                                    </span>{' '}
                                    {offensePhase === 'all' && (
                                      <span className="text-[#8C9DB5]">
                                        (FK {d.rangedPct.toFixed(1)}% / NK {d.meleePct.toFixed(1)}%)
                                      </span>
                                    )}
                                  </div>
                                  <div>
                                    Ø Attacken / Liste:{' '}
                                    <span className="text-[#E6EDF5]">{d.avgAtk.toFixed(1)}</span>
                                  </div>
                                  <div>
                                    Schwerpunkt-Win-Delta:{' '}
                                    {d.heavyGames > 0 ? (
                                      <span
                                        className={
                                          d.heavyDeltaPp > 0.5
                                            ? 'text-emerald-400 font-semibold'
                                            : d.heavyDeltaPp < -0.5
                                            ? 'text-red-400 font-semibold'
                                            : 'text-[#CBD5E1]'
                                        }
                                      >
                                        {d.heavyDeltaPp >= 0 ? '+' : ''}
                                        {d.heavyDeltaPp.toFixed(1)} pp ({d.heavyGames}G)
                                      </span>
                                    ) : (
                                      <span className="text-[#6E8099]">zu wenig Daten</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: 11, color: '#94A3B8' }} />
                        {offensePhase !== 'melee' && (
                          <Bar
                            dataKey="rangedPct"
                            stackId="dmg"
                            name="Fernkampf (FK %)"
                            fill="#38BDF8"
                            radius={offensePhase === 'ranged' ? [0, 4, 4, 0] : [0, 0, 0, 0]}
                          />
                        )}
                        {offensePhase !== 'ranged' && (
                          <Bar
                            dataKey="meleePct"
                            stackId="dmg"
                            name="Nahkampf (NK %)"
                            fill="#F59E0B"
                            radius={[0, 4, 4, 0]}
                          />
                        )}
                      </BarChart>
                  </ChartContainer>
                ) : (
                  <div className="py-8 text-center text-xs text-[#6E8099]">
                    Keine Waffen-Daten im gewählten Filter vorhanden.
                  </div>
                )}
              </div>

              {/* Offensive Damage Profiles Table */}
              <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                        <th className="py-2.5 px-4">Schadensprofil &amp; Ziel</th>
                        <th className="py-2.5 px-3 text-right">Meta-Anteil</th>
                        <th className="py-2.5 px-3 text-right">FK / NK-Split</th>
                        <th className="py-2.5 px-3 text-right">Ø Attacken / Liste</th>
                        <th
                          className="py-2.5 px-3 text-right"
                          title="Winrate & Shrunk Win-Delta von Listen, die mindestens 1,25× so viel Schaden dieses Profils mitbringen wie der Meta-Durchschnitt."
                        >
                          Fokus-Winrate (≥1,25×)
                        </th>
                        <th className="py-2.5 px-4">Häufigste Waffenprofile</th>
                        <th className="py-2.5 px-4">Top-Einheiten</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A2434] text-xs">
                      {meta.offensiveProfileRows.map((row) => {
                        const share =
                          offensePhase === 'ranged'
                            ? row.rangedDmgShare
                            : offensePhase === 'melee'
                            ? row.meleeDmgShare
                            : row.totalDmgShare;
                        const atk =
                          offensePhase === 'ranged'
                            ? row.avgRangedAttacksPerList
                            : offensePhase === 'melee'
                            ? row.avgMeleeAttacksPerList
                            : row.avgAttacksPerList;
                        return (
                          <tr key={row.id} className="hover:bg-[#162033]">
                            <td className="py-2.5 px-4">
                              <div className="font-medium text-[#E6EDF5]">{row.label}</div>
                              <div className="text-[11px] font-mono text-amber-300/90 mt-0.5">
                                {row.spec}
                              </div>
                              <div className="text-[11px] text-[#6E8099]">
                                Ziel: {row.targetHint}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              <div className="font-semibold text-[#E6EDF5]">
                                {(share * 100).toFixed(1)} %
                              </div>
                              <div className="w-20 ml-auto h-1.5 bg-[#0B111B] rounded-full overflow-hidden mt-1 flex">
                                {offensePhase === 'all' ? (
                                  <>
                                    <div
                                      className="h-full bg-sky-400"
                                      style={{
                                        width: `${Math.min(100, share * row.rangedRatio * 200)}%`,
                                      }}
                                    />
                                    <div
                                      className="h-full bg-amber-400"
                                      style={{
                                        width: `${Math.min(100, share * (1 - row.rangedRatio) * 200)}%`,
                                      }}
                                    />
                                  </>
                                ) : (
                                  <div
                                    className={`h-full ${
                                      offensePhase === 'ranged' ? 'bg-sky-400' : 'bg-amber-400'
                                    }`}
                                    style={{ width: `${Math.min(100, share * 200)}%` }}
                                  />
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              <span className="text-sky-300">
                                {(row.rangedRatio * 100).toFixed(0)}%
                              </span>
                              <span className="text-[#54647B] mx-1">/</span>
                              <span className="text-amber-300">
                                {((1 - row.rangedRatio) * 100).toFixed(0)}%
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#E6EDF5]">
                              {atk.toFixed(1)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {row.heavyGames > 0 ? (
                                <div>
                                  <span
                                    className={`font-semibold ${
                                      row.heavyWinDelta > 0.008
                                        ? 'text-emerald-400'
                                        : row.heavyWinDelta < -0.008
                                        ? 'text-red-400'
                                        : 'text-[#CBD5E1]'
                                    }`}
                                  >
                                    {(row.heavyWinRate * 100).toFixed(1)} % (
                                    {row.heavyWinDelta >= 0 ? '+' : ''}
                                    {(row.heavyWinDelta * 100).toFixed(1)} pp)
                                  </span>
                                  <div className="text-[11px] text-[#6E8099]">
                                    {row.heavyLists} Listen · {row.heavyGames}G
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[#54647B]">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="space-y-0.5">
                                {row.topWeapons.map((w) => (
                                  <div
                                    key={`${w.weaponName}-${w.profileText}`}
                                    className="text-[11px] text-[#CBD5E1] whitespace-nowrap"
                                  >
                                    <span
                                      className={`inline-block w-5 font-mono text-[10px] ${
                                        w.melee ? 'text-amber-400' : 'text-sky-400'
                                      }`}
                                    >
                                      {w.melee ? 'NK' : 'FK'}
                                    </span>
                                    {w.weaponName}{' '}
                                    <span className="font-mono text-[#8C9DB5]">
                                      ({w.profileText})
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="flex flex-wrap gap-1.5">
                                {row.topUnits.map((u) => (
                                  <button
                                    key={u.datasheetId}
                                    type="button"
                                    onClick={() => onSelectUnit(u.datasheetId)}
                                    className="px-2 py-0.5 rounded bg-[#0E1522] border border-[#243247] text-[11px] text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 transition-colors cursor-pointer"
                                  >
                                    {u.name}
                                  </button>
                                ))}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SECTION B: Defensiv-Meta (Ziel-Archetypen) */}
          {(archetypeLens === 'both' || archetypeLens === 'defensive') && (
            <div className="space-y-4">
              {/* Bar Chart: Meta Point Share & Heavy Win-Delta */}
              <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#E6EDF5]">
                      Defensiv-Meta: Ziel-Archetypen (Punkte-Anteil &amp; Schwerpunkt-Erfolg)
                    </h3>
                    <p className="text-xs text-[#8C9DB5] mt-0.5">
                      Jede Turniereinheit wird einem der {archetypes.length} Defensiv-Archetypen zugeordnet. Der Punkte-Anteil zeigt, welche Ziele dir am Tisch am häufigsten gegenüberstehen – und die Schwerpunkt-Winrate (≥ 350 Pkt in einer Liste), wie erfolgreich dieser Archetyp gerade abschneidet.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-[#8C9DB5]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" />
                      Schwerpunkt &gt; +1 pp
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-amber-400" />
                      Neutral
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-red-400" />
                      Schwerpunkt &lt; −1 pp
                    </span>
                  </div>
                </div>

                {meta.archetypeRows.length > 0 ? (
                  <ChartContainer className="h-[340px] w-full">
                  <BarChart
                    data={meta.archetypeRows.map((r) => ({
                      name: r.label.replace(/\s*\([^)]*\)/g, ''),
                      fullLabel: r.label,
                      ptsSharePct: Number((r.ptsShare * 100).toFixed(1)),
                      listUsagePct: Number((r.listUsageRate * 100).toFixed(1)),
                      heavyDeltaPp: Number((r.heavyWinDelta * 100).toFixed(1)),
                      heavyGames: r.heavyGames,
                      heavyLists: r.heavyLists,
                      avgPts: Math.round(r.avgPtsWhenTaken),
                    }))}
                    layout="vertical"
                    margin={{ top: 6, right: 28, bottom: 6, left: 14 }}
                  >
                    <CartesianGrid stroke="#1F2A3C" strokeDasharray="3 3" horizontal={false} />
                    <XAxis
                      type="number"
                      unit="%"
                      stroke="#8C9DB5"
                      tick={{ fontSize: 11 }}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={210}
                      stroke="#CBD5E1"
                      tick={{ fontSize: 11 }}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                      content={({ active, payload }) => {
                        if (!active || !payload || !payload.length) return null;
                        const d = payload[0].payload as {
                          fullLabel: string;
                          ptsSharePct: number;
                          listUsagePct: number;
                          heavyDeltaPp: number;
                          heavyGames: number;
                          heavyLists: number;
                          avgPts: number;
                        };
                        return (
                          <div className="bg-[#0E1522] border border-[#253347] rounded-md p-3 text-xs space-y-1 shadow-xl">
                            <div className="font-semibold text-[#E6EDF5]">{d.fullLabel}</div>
                            <div className="font-mono tabular-nums space-y-0.5 pt-1 border-t border-[#1F2A3C]">
                              <div>
                                Meta-Anteil (Punkte):{' '}
                                <span className="text-amber-300 font-semibold">
                                  {d.ptsSharePct.toFixed(1)} %
                                </span>
                              </div>
                              <div>
                                In Listen enthalten:{' '}
                                <span className="text-[#E6EDF5]">
                                  {d.listUsagePct.toFixed(1)} %
                                </span>{' '}
                                <span className="text-[#8C9DB5]">(Ø {d.avgPts} Pkt)</span>
                              </div>
                              <div>
                                Schwerpunkt (≥350 Pkt):{' '}
                                {d.heavyGames > 0 ? (
                                  <span
                                    className={
                                      d.heavyDeltaPp > 1
                                        ? 'text-emerald-400 font-semibold'
                                        : d.heavyDeltaPp < -1
                                        ? 'text-red-400 font-semibold'
                                        : 'text-[#CBD5E1]'
                                    }
                                  >
                                    {d.heavyDeltaPp >= 0 ? '+' : ''}
                                    {d.heavyDeltaPp.toFixed(1)} pp ({d.heavyLists} Listen ·{' '}
                                    {d.heavyGames}G)
                                  </span>
                                ) : (
                                  <span className="text-[#6E8099]">zu wenig Daten</span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="ptsSharePct" name="Meta-Anteil (Punkte %)" radius={[0, 4, 4, 0]}>
                      {meta.archetypeRows.map((r) => {
                        const pp = r.heavyWinDelta * 100;
                        const color =
                          r.heavyGames < 10
                            ? '#F59E0B'
                            : pp > 1
                            ? '#34D399'
                            : pp < -1
                            ? '#F87171'
                            : '#F59E0B';
                        return <Cell key={r.archetypeId} fill={color} />;
                      })}
                    </Bar>
                  </BarChart>
                  </ChartContainer>
            ) : (
              <div className="py-10 text-center text-xs text-[#6E8099]">
                Keine Archetyp-Daten im gewählten Filter vorhanden.
              </div>
            )}
          </div>

          {/* Full Archetypes Table */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                    <th className="py-2.5 px-4">Ziel-Archetyp</th>
                    <th className="py-2.5 px-3 text-right">Meta-Anteil (Pkt)</th>
                    <th className="py-2.5 px-3 text-right">In Listen</th>
                    <th className="py-2.5 px-3 text-right">Ø Pkt / Liste</th>
                    <th
                      className="py-2.5 px-3 text-right"
                      title="Shrunk Win-Delta aller Listen mit mindestens 1 Einheit dieses Archetyps"
                    >
                      Win-Delta (Präsenz)
                    </th>
                    <th
                      className="py-2.5 px-3 text-right"
                      title="Winrate & Shrunk Win-Delta von Schwerpunkt-Listen mit mindestens 350 Punkten in diesem Archetyp"
                    >
                      Schwerpunkt (≥ 350 Pkt)
                    </th>
                    <th className="py-2.5 px-4">Meistgespielte Vertreter</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A2434] text-xs">
                  {meta.archetypeRows.map((row) => (
                    <tr key={row.archetypeId} className="hover:bg-[#162033]">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-[#E6EDF5]">{row.label}</div>
                        <div className="text-[11px] font-mono text-[#6E8099] mt-0.5">
                          {row.profileText} · {row.unitEntriesCount} Trupps
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div className="font-semibold text-amber-300">
                          {(row.ptsShare * 100).toFixed(1)} %
                        </div>
                        <div className="w-20 ml-auto h-1.5 bg-[#0B111B] rounded-full overflow-hidden mt-1">
                          <div
                            className="h-full bg-amber-400 rounded-full"
                            style={{ width: `${Math.min(100, row.ptsShare * 320)}%` }}
                          />
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#E6EDF5]">
                        <div>{(row.listUsageRate * 100).toFixed(1)} %</div>
                        <div className="text-[10px] text-[#6E8099]">
                          {row.listsWithArchetype} Listen
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                        <div>{Math.round(row.avgPtsWhenTaken)} Pkt</div>
                        <div className="text-[10px] text-[#6E8099]">
                          Ø {row.avgUnitsWhenTaken.toFixed(1)} Einh.
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {row.games > 0 ? (
                          <>
                            <div
                              className={
                                row.winDelta > 0.005
                                  ? 'text-emerald-400 font-semibold'
                                  : row.winDelta < -0.005
                                  ? 'text-red-400 font-semibold'
                                  : 'text-[#CBD5E1]'
                              }
                            >
                              {row.winDelta >= 0 ? '+' : ''}
                              {(row.winDelta * 100).toFixed(1)} pp
                            </div>
                            <div className="text-[10px] text-[#6E8099]">
                              WR {(row.rawWinRate * 100).toFixed(1)} % ({row.games}G)
                            </div>
                          </>
                        ) : (
                          <span className="text-[#6E8099]">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {row.heavyGames > 0 ? (
                          <>
                            <div
                              className={
                                row.heavyWinDelta > 0.01
                                  ? 'text-emerald-400 font-semibold'
                                  : row.heavyWinDelta < -0.01
                                  ? 'text-red-400 font-semibold'
                                  : 'text-[#CBD5E1]'
                              }
                            >
                              {row.heavyWinDelta >= 0 ? '+' : ''}
                              {(row.heavyWinDelta * 100).toFixed(1)} pp
                            </div>
                            <div className="text-[10px] text-[#6E8099]">
                              WR {(row.heavyWinRate * 100).toFixed(1)} % · {row.heavyLists}L (
                              {row.heavyGames}G)
                            </div>
                          </>
                        ) : (
                          <span className="text-[#6E8099]">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="flex flex-wrap gap-1">
                          {row.topUnits.map((u) => (
                            <button
                              key={u.datasheetId}
                              type="button"
                              onClick={() => onSelectUnit(u.datasheetId)}
                              className="px-2 py-0.5 text-[11px] rounded bg-[#0B111B] border border-[#253347] text-[#CBD5E1] hover:border-amber-400/60 hover:text-amber-200 transition-colors cursor-pointer"
                            >
                              {u.name}{' '}
                              <span className="font-mono text-[10px] text-[#6E8099]">
                                ({u.count})
                              </span>
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Co-Occurrence (Lift) */}
      {subTab === 'lift' && (
        <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1F2A3C] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                Ko-Okkurrenz (Lift) innerhalb der Fraktion
              </h3>
              <p className="text-xs text-[#8C9DB5] mt-0.5">
                Lift = P(A ∧ B) / (P(A) · P(B)) · Werte &gt; 1,0 bedeuten überdurchschnittlich häufig gemeinsame Auswahl
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-[#94A3B8]">
              Min. gemeinsame Listen:
              <input
                type="number"
                min={1}
                max={100}
                value={minCoLists}
                onChange={(e) => setMinCoLists(Number(e.target.value))}
                className="w-16 bg-[#0B111B] border border-[#253347] rounded px-2 py-1 text-xs font-mono text-[#E6EDF5]"
              />
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                  <th className="py-2.5 px-4">Einheit A</th>
                  <th className="py-2.5 px-4">Einheit B</th>
                  <th className="py-2.5 px-3 text-right">Gemeinsame Listen</th>
                  <th className="py-2.5 px-3 text-right">P(A)</th>
                  <th className="py-2.5 px-3 text-right">P(B)</th>
                  <th className="py-2.5 px-3 text-right">P(A ∧ B)</th>
                  <th className="py-2.5 px-4 text-right">Lift</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2434] text-xs">
                {meta.coOccurrences.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#6E8099]">
                      Keine Einheitenpaare erreichen die Schwelle von {minCoLists} gemeinsamen Listen.
                    </td>
                  </tr>
                ) : (
                  meta.coOccurrences.slice(0, 40).map((row) => (
                    <tr key={`${row.unitAId}-${row.unitBId}`} className="h-9 hover:bg-[#162033]">
                      <td className="py-2 px-4 font-medium text-[#E6EDF5]">{row.unitAName}</td>
                      <td className="py-2 px-4 font-medium text-[#E6EDF5]">{row.unitBName}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                        {row.coLists}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[#8C9DB5]">
                        {(row.pA * 100).toFixed(1)} %
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[#8C9DB5]">
                        {(row.pB * 100).toFixed(1)} %
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                        {(row.pAB * 100).toFixed(1)} %
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums font-semibold">
                        <span
                          className={
                            row.lift >= 1.25
                              ? 'text-emerald-400'
                              : row.lift <= 0.85
                              ? 'text-red-400'
                              : 'text-[#E6EDF5]'
                          }
                        >
                          {row.lift.toFixed(2)}×
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Force Dispositions & Pair Matrix */}
      {subTab === 'dispositions' && (
        <div className="space-y-5">
          {/* Summary across 5 official dispositions */}
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
            {meta.dispositionSummary.map((d) => (
              <div key={d.disposition} className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-3.5">
                <div className="text-xs font-medium text-[#E6EDF5] truncate" title={d.disposition}>
                  {d.disposition}
                </div>
                <div className="font-mono tabular-nums text-xl font-semibold text-amber-300 mt-1.5">
                  {(d.share * 100).toFixed(1)} %
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-1">
                  {d.lists} Listen · WR {(d.winRate * 100).toFixed(1)} % ({d.games}G)
                </div>
              </div>
            ))}
          </div>

          {/* 5x5 Disposition Pair Matrix (v_disposition_pairs) */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1F2A3C]">
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                Force-Disposition-Paare (Eigene Disposition × Gegnerische Disposition)
              </h3>
              <p className="text-xs text-[#8C9DB5] mt-0.5">
                Siegquote &amp; Ø VP-Differenz aus allen gefilterten Paarungen (da das Paar Mission &amp; Terrain festlegt)
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                    <th className="py-2.5 px-4">Eigene \ Gegner</th>
                    {FORCE_DISPOSITIONS.map((opp) => (
                      <th key={opp} className="py-2.5 px-3 text-center">
                        {opp}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A2434] text-xs">
                  {FORCE_DISPOSITIONS.map((own) => (
                    <tr key={own}>
                      <td className="py-3 px-4 font-medium text-[#E6EDF5] bg-[#0E1522] whitespace-nowrap">
                        {own}
                      </td>
                      {FORCE_DISPOSITIONS.map((opp) => {
                        const cell = meta.dispositionPairs.find(
                          (c) => c.ownDisposition === own && c.oppDisposition === opp
                        );
                        const wr = cell?.winRate ?? 0;
                        const g = cell?.games ?? 0;
                        const bgClass =
                          g === 0
                            ? 'bg-[#0B111B] text-[#54647B]'
                            : wr >= 0.56
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : wr <= 0.44
                            ? 'bg-red-500/15 text-red-300'
                            : 'bg-[#111827] text-[#CBD5E1]';
                        return (
                          <td key={opp} className={`py-2.5 px-3 text-center font-mono tabular-nums ${bgClass}`}>
                            {g > 0 ? (
                              <>
                                <div className="font-semibold">{(wr * 100).toFixed(1)} %</div>
                                <div className="text-[10px] opacity-80">
                                  {g}G · {cell!.avgVpDiff >= 0 ? '+' : ''}
                                  {cell!.avgVpDiff.toFixed(1)} VP
                                </div>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Weekly Trends with Snapshot Point Change Lines */}
      {subTab === 'trends' && (
        <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-[#E6EDF5]">
              Wöchentliche Usage der 5 meistgespielten Einheiten (mit Punkte-Update-Markierungen)
            </h3>
            <p className="text-xs text-[#8C9DB5] mt-0.5">
              Zeigt automatisch die Top-5-Einheiten nach Usage im gewählten Zeitraum. Sobald mehrere Wahapedia-Snapshots gespeichert sind, markieren vertikale Linien Punkteänderungen.
            </p>
          </div>
          <ChartContainer className="h-80 w-full">
              <LineChart data={trendChartData} margin={{ top: 12, right: 20, left: 0, bottom: 8 }}>
                <CartesianGrid stroke="#1F2A3C" strokeDasharray="3 3" />
                <XAxis dataKey="week" stroke="#8C9DB5" tick={{ fontSize: 11 }} />
                <YAxis stroke="#8C9DB5" tick={{ fontSize: 11 }} unit="%" domain={[0, 100]} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0E1522',
                    border: '1px solid #253347',
                    borderRadius: 6,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {pointChangeWeeks.map((pc) => (
                  <ReferenceLine
                    key={pc.week}
                    x={pc.week}
                    stroke="#F59E0B"
                    strokeDasharray="4 4"
                    label={{ value: pc.label, position: 'insideTopRight', fill: '#F59E0B', fontSize: 11 }}
                  />
                ))}
                {topTrendUnits.map((u, idx) => (
                  <Line
                    key={u.datasheetId}
                    type="monotone"
                    dataKey={u.name}
                    stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                ))}
              </LineChart>
          </ChartContainer>

          {pointChanges.length > 0 && (
            <div className="pt-3 border-t border-[#1F2A3C]">
              <div className="text-xs font-medium text-[#CBD5E1] mb-2">
                Erkannte Punkteänderungen zwischen Snapshots
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                {pointChanges.slice(0, 12).map((pc) => {
                  const diff = pc.new_pts - pc.old_pts;
                  return (
                    <div
                      key={`${pc.snapshot}-${pc.datasheet_id}`}
                      className="flex items-center justify-between px-3 py-1.5 bg-[#0E1522] border border-[#1A2434] rounded"
                    >
                      <span className="text-[#CBD5E1] truncate pr-2">{pc.datasheet_name}</span>
                      <span
                        className={`font-mono tabular-nums shrink-0 ${
                          diff < 0 ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {pc.old_pts} → {pc.new_pts} ({diff > 0 ? '+' : ''}
                        {diff})
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
