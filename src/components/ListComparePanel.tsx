import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  Download,
  Scale,
  Search,
  Swords,
  Trophy,
  X,
} from 'lucide-react';
import { CombatContext, Modifiers, WeaponProfile } from '../engine/crunch';
import { RulesConfig } from '../engine/rules';
import {
  ArmyList,
  DatasheetFull,
  Detachment,
  Faction,
  ListAttachment,
  ListUnit,
  TargetArchetype,
  TournamentEvent,
  TournamentParticipant,
} from '../types/domain';
import { AbilityMode } from '../analytics/mathhammer';
import { getEffectiveFaction } from '../analytics/tournamentLists';
import {
  buildDraftEntriesFromTournamentList,
  computeDirectListMatchup,
  DraftListEntry,
  evaluateArmyList,
  ListBenchmarkOptions,
  ListCheckEvaluation,
  ListCheckPhaseMode,
  ListPillarCheck,
} from '../analytics/listCheck';
import { CollapsibleSection } from './CollapsibleSection';

interface ListComparePanelProps {
  myEvaluation: ListCheckEvaluation;
  myEntries: DraftListEntry[];
  myFactionName: string;
  ptsLimit: number;
  allDatasheets: DatasheetFull[];
  archetypes: TargetArchetype[];
  factions: Faction[];
  detachments: Detachment[];
  events: TournamentEvent[];
  participants: TournamentParticipant[];
  lists: ArmyList[];
  listUnits: ListUnit[];
  listAttachments: ListAttachment[];
  abilityMode: AbilityMode;
  mods: Modifiers;
  ctx: CombatContext;
  rules: RulesConfig;
  phaseMode: ListCheckPhaseMode;
  benchmarkOptions?: ListBenchmarkOptions;
  selectedEventId: string;
  onSelectEventId: (eventId: string) => void;
  selectedListId: string;
  onSelectListId: (listId: string) => void;
  onLoadIntoMyList?: (factionId: string, entries: DraftListEntry[], sourceEventId: string) => void;
  onSelectUnit: (
    datasheetId: string,
    unitSize?: number,
    initialWeapons?: WeaponProfile[],
    initialVariantLabel?: string,
    initialLeaderId?: string | null
  ) => void;
}

const PILLAR_RANK: Record<ListPillarCheck['status'], number> = {
  covered: 2,
  tight: 1,
  missing: 0,
};

function pillarBadgeClass(status: ListPillarCheck['status']): string {
  if (status === 'covered') {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
  }
  if (status === 'tight') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  }
  return 'bg-red-500/15 text-red-300 border-red-500/35';
}

function coverageBadgeClass(status: 'strong' | 'solid' | 'gap' | 'irrelevant'): string {
  if (status === 'strong') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
  if (status === 'solid') return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  if (status === 'irrelevant') return 'bg-slate-600/20 text-slate-400 border-slate-500/30';
  return 'bg-red-500/15 text-red-300 border-red-500/35';
}

function verdictBadgeClass(verdict: 'favorable' | 'even' | 'tough'): string {
  if (verdict === 'favorable') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
  if (verdict === 'even') return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
}

export const ListComparePanel: React.FC<ListComparePanelProps> = ({
  myEvaluation,
  myEntries,
  myFactionName,
  ptsLimit,
  allDatasheets,
  archetypes,
  factions,
  detachments,
  events,
  participants,
  lists,
  listUnits,
  listAttachments,
  abilityMode,
  mods,
  ctx,
  rules,
  phaseMode,
  benchmarkOptions,
  selectedEventId,
  onSelectEventId,
  selectedListId,
  onSelectListId,
  onLoadIntoMyList,
  onSelectUnit,
}) => {
  const [eventSearch, setEventSearch] = useState('');
  const [listFilter, setListFilter] = useState('');

  const factionNameMap = useMemo(
    () => new Map(factions.map((f) => [f.id, f.name])),
    [factions]
  );

  const detachmentNameMap = useMemo(
    () => new Map(detachments.map((d) => [d.id, d.name])),
    [detachments]
  );

  // Map listId -> count of parsed units to only offer usable lists
  const unitCountByListId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const lu of listUnits) {
      counts.set(lu.list_id, (counts.get(lu.list_id) ?? 0) + 1);
    }
    return counts;
  }, [listUnits]);

  // Events with at least 1 parsed list, sorted newest first
  const eventOptions = useMemo(() => {
    const listCountByEvent = new Map<string, number>();
    for (const l of lists) {
      if ((unitCountByListId.get(l.id) ?? 0) > 0) {
        listCountByEvent.set(l.event_id, (listCountByEvent.get(l.event_id) ?? 0) + 1);
      }
    }
    return events
      .filter((e) => (listCountByEvent.get(e.id) ?? 0) > 0)
      .map((e) => ({
        id: e.id,
        name: e.name.trim(),
        date: e.start_date,
        city: e.city || e.country || '',
        players: e.players,
        parsedLists: listCountByEvent.get(e.id) ?? 0,
      }))
      .sort((a, b) => b.date.localeCompare(a.date) || b.parsedLists - a.parsedLists);
  }, [events, lists, unitCountByListId]);

  const filteredEventOptions = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();
    if (!q) return eventOptions;
    return eventOptions.filter(
      (ev) =>
        ev.name.toLowerCase().includes(q) ||
        ev.date.toLowerCase().includes(q) ||
        ev.city.toLowerCase().includes(q)
    );
  }, [eventOptions, eventSearch]);

  // Always stay synced with the visible tournament dropdown (e.g. when typing in the tournament search box!)
  const effectiveEventId = useMemo(() => {
    if (filteredEventOptions.length === 0) return '';
    if (selectedEventId && filteredEventOptions.some((e) => e.id === selectedEventId)) {
      return selectedEventId;
    }
    return filteredEventOptions[0].id;
  }, [filteredEventOptions, selectedEventId]);

  const selectedEvent = useMemo(
    () => eventOptions.find((e) => e.id === effectiveEventId) ?? null,
    [eventOptions, effectiveEventId]
  );

  // Anonymized lists in the selected tournament, sorted by placement (#1 first)
  const tournamentListOptions = useMemo(() => {
    if (!effectiveEventId) return [];
    const partByHash = new Map<string, TournamentParticipant>();
    for (const p of participants) {
      if (p.event_id === effectiveEventId) {
        partByHash.set(p.player_hash, p);
      }
    }

    const hasParticipants = partByHash.size > 0;
    return lists
      .filter(
        (l) =>
          l.event_id === effectiveEventId &&
          (unitCountByListId.get(l.id) ?? 0) > 0 &&
          (!hasParticipants || partByHash.has(l.player_hash))
      )
      .map((l) => {
        const part = partByHash.get(l.player_hash);
        const placement = part && part.placement > 0 ? part.placement : null;
        const record = part
          ? part.draws > 0
            ? `${part.wins}-${part.losses}-${part.draws}`
            : `${part.wins}-${part.losses}`
          : '—';
        const factionLabel = getEffectiveFaction(l.faction_id, l.sub_faction, factionNameMap).label;
        const rawDet = (l.detachment_id || '').trim();
        const resolvedDet =
          detachmentNameMap.get(rawDet) ||
          (rawDet && !/^\d+$/.test(rawDet) ? rawDet : '');
        return {
          list: l,
          listId: l.id,
          factionId: l.faction_id,
          factionLabel,
          detachment: resolvedDet,
          disposition: l.disposition || '',
          totalPts: l.total_pts || 0,
          placement,
          record,
          topCut: Boolean(part?.top_cut),
        };
      })
      .sort((a, b) => {
        const pa = a.placement ?? Number.MAX_SAFE_INTEGER;
        const pb = b.placement ?? Number.MAX_SAFE_INTEGER;
        if (pa !== pb) return pa - pb;
        return a.factionLabel.localeCompare(b.factionLabel, 'de');
      });
  }, [effectiveEventId, lists, participants, unitCountByListId, factionNameMap, detachmentNameMap]);

  const filteredListOptions = useMemo(() => {
    const q = listFilter.trim().toLowerCase();
    if (!q) return tournamentListOptions;
    return tournamentListOptions.filter(
      (item) =>
        item.factionLabel.toLowerCase().includes(q) ||
        item.detachment.toLowerCase().includes(q) ||
        item.disposition.toLowerCase().includes(q) ||
        (item.placement !== null && `#${item.placement}`.includes(q))
    );
  }, [tournamentListOptions, listFilter]);

  const selectedListMeta = useMemo(
    () => tournamentListOptions.find((l) => l.listId === selectedListId) ?? null,
    [tournamentListOptions, selectedListId]
  );

  // Reconstruct & evaluate the chosen tournament list using the exact same rules/benchmark
  const compareEntries = useMemo(() => {
    if (!selectedListMeta) return [];
    return buildDraftEntriesFromTournamentList(
      selectedListMeta.listId,
      allDatasheets,
      listUnits,
      listAttachments
    );
  }, [selectedListMeta, allDatasheets, listUnits, listAttachments]);

  const compareEvaluation = useMemo(() => {
    if (!selectedListMeta || compareEntries.length === 0) return null;
    return evaluateArmyList(
      compareEntries,
      allDatasheets,
      archetypes,
      listUnits,
      abilityMode,
      mods,
      ctx,
      rules,
      ptsLimit,
      phaseMode,
      benchmarkOptions
    );
  }, [
    selectedListMeta,
    compareEntries,
    allDatasheets,
    archetypes,
    listUnits,
    abilityMode,
    mods,
    ctx,
    rules,
    ptsLimit,
    phaseMode,
    benchmarkOptions,
  ]);

  const myCoveredCount = useMemo(
    () => myEvaluation.pillars.filter((p) => p.status === 'covered').length,
    [myEvaluation]
  );
  const cmpCoveredCount = useMemo(
    () => (compareEvaluation ? compareEvaluation.pillars.filter((p) => p.status === 'covered').length : 0),
    [compareEvaluation]
  );

  // Bidirectional direct matchup (My list -> Tournament list AND Tournament list -> My list)
  const myVsOppMatchup = useMemo(() => {
    if (!compareEvaluation || myEntries.length === 0) return null;
    return computeDirectListMatchup(myEvaluation, compareEvaluation);
  }, [myEvaluation, compareEvaluation, myEntries.length]);

  const oppVsMyMatchup = useMemo(() => {
    if (!compareEvaluation || myEntries.length === 0) return null;
    return computeDirectListMatchup(compareEvaluation, myEvaluation);
  }, [myEvaluation, compareEvaluation, myEntries.length]);

  // Core metric comparison rows
  const metricRows = useMemo(() => {
    if (!compareEvaluation) return [];
    return [
      {
        label: 'Kampfkraft (Off × Dur)',
        myVal: myEvaluation.combatPowerIndex,
        cmpVal: compareEvaluation.combatPowerIndex,
        fmt: (v: number) => v.toFixed(2),
        fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(2)}`,
        eps: 0.03,
      },
      {
        label: 'Schadensdruck / Runde',
        myVal: myEvaluation.metaEfficiencyPct,
        cmpVal: compareEvaluation.metaEfficiencyPct,
        fmt: (v: number) => `${v.toFixed(1)} %`,
        fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(1)} %`,
        eps: 1.0,
      },
      {
        label: 'Anvil-Masse (EHP)',
        myVal: myEvaluation.totalDurabilityEhp,
        cmpVal: compareEvaluation.totalDurabilityEhp,
        fmt: (v: number) => `${Math.round(v)} Pkt`,
        fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${Math.round(d)} Pkt`,
        eps: 150,
      },
      {
        label: 'Haltbarkeit / Pkt',
        myVal: myEvaluation.avgDurabilityPerPt,
        cmpVal: compareEvaluation.avgDurabilityPerPt,
        fmt: (v: number) => `${v.toFixed(2)}×`,
        fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(2)}×`,
        eps: 0.08,
      },
      {
        label: 'Anvil-Blöcke / Hammer',
        myVal: myEvaluation.anvilBlocksCount,
        cmpVal: compareEvaluation.anvilBlocksCount,
        fmt: (_v: number, isMine: boolean) =>
          isMine
            ? `${myEvaluation.anvilBlocksCount} Anv. · ${myEvaluation.hammerCount} Ham.`
            : `${compareEvaluation.anvilBlocksCount} Anv. · ${compareEvaluation.hammerCount} Ham.`,
        fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d} Anv.`,
        eps: 0,
      },
      {
        label: 'Marker-Kontrolle (OC)',
        myVal: myEvaluation.totalOC,
        cmpVal: compareEvaluation.totalOC,
        fmt: (_v: number, isMine: boolean) =>
          isMine
            ? `${myEvaluation.totalOC} OC (Max ${myEvaluation.maxUnitOC})`
            : `${compareEvaluation.totalOC} OC (Max ${compareEvaluation.maxUnitOC})`,
        fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d} OC`,
        eps: 2,
      },
      {
        label: 'Aktivierungen',
        myVal: myEvaluation.activations,
        cmpVal: compareEvaluation.activations,
        fmt: (v: number) => `${v} Einh.`,
        fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d}`,
        eps: 0,
      },
      {
        label: 'Tempo (Ø Bewegung)',
        myVal: myEvaluation.avgMoveIn,
        cmpVal: compareEvaluation.avgMoveIn,
        fmt: (v: number) => `${v.toFixed(1)}"`,
        fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}"`,
        eps: 0.3,
      },
    ];
  }, [myEvaluation, compareEvaluation]);

  return (
    <div className="space-y-4">
      {/* Selector Card: Step 1 Tournament + Step 2 Tournament List */}
      <div className="bg-[#0F1827] border border-indigo-500/35 rounded-xl p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-400/40 text-indigo-200 text-[10px] font-semibold uppercase tracking-wider">
              <Scale className="w-3 h-3" />
              1:1 Listenvergleich
            </span>
            <h3 className="text-xs sm:text-sm font-semibold text-[#E6EDF5]">
              Deine Liste direkt mit einer Turnierliste vergleichen
            </h3>
          </div>
          {selectedListMeta && (
            <button
              type="button"
              onClick={() => onSelectListId('')}
              className="inline-flex items-center gap-1 text-[11px] text-[#8C9DB5] hover:text-amber-300 transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" />
              <span>Auswahl leeren</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Step 1: Select Tournament */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-[#8C9DB5]">
              1. Turnier wählen ({eventOptions.length} verfügbar)
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6E8099] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={eventSearch}
                onChange={(e) => setEventSearch(e.target.value)}
                placeholder="Turnier filtern (Name, Ort, Datum)…"
                className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg pl-8 pr-7 py-1.5 text-xs text-[#E6EDF5] placeholder:text-[#5B6E87] focus:outline-none focus:border-indigo-400"
              />
              {eventSearch && (
                <button
                  type="button"
                  onClick={() => setEventSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6E8099] hover:text-[#E6EDF5] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <select
              value={effectiveEventId}
              onChange={(e) => {
                onSelectEventId(e.target.value);
                onSelectListId('');
                setListFilter('');
              }}
              aria-label="Turnier für 1:1 Listenvergleich wählen"
              className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-2 text-xs text-[#E6EDF5] focus:outline-none focus:border-indigo-400"
            >
              {filteredEventOptions.length === 0 ? (
                <option value="">Kein passendes Turnier</option>
              ) : (
                filteredEventOptions.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.date} · {ev.name} ({ev.parsedLists} Listen)
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Step 2: Select List from Tournament */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-[#8C9DB5]">
              2. Turnierliste wählen ({tournamentListOptions.length} anonymisierte Listen, ab Platz #1)
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6E8099] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={listFilter}
                onChange={(e) => setListFilter(e.target.value)}
                placeholder="Fraktion, Detachment oder #Platz filtern…"
                className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg pl-8 pr-7 py-1.5 text-xs text-[#E6EDF5] placeholder:text-[#5B6E87] focus:outline-none focus:border-indigo-400"
              />
              {listFilter && (
                <button
                  type="button"
                  onClick={() => setListFilter('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6E8099] hover:text-[#E6EDF5] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <select
              value={selectedListId}
              onChange={(e) => onSelectListId(e.target.value)}
              aria-label="Turnierliste für 1:1 Vergleich wählen"
              className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-2 text-xs text-[#E6EDF5] focus:outline-none focus:border-indigo-400"
            >
              <option value="">— Liste zum Vergleichen wählen —</option>
              {filteredListOptions.map((item) => (
                <option key={item.listId} value={item.listId}>
                  {item.placement !== null ? `#${item.placement}` : '#—'} · {item.factionLabel} ·{' '}
                  {item.record}
                  {item.topCut ? ' ★' : ''}
                  {item.detachment ? ` · ${item.detachment}` : ''}
                  {item.totalPts > 0 ? ` (${item.totalPts} Pkt)` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Quick Top-4 Chips for the selected tournament */}
        {tournamentListOptions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[10px] uppercase tracking-wider text-[#6E8099] mr-1">
              Top-Listen:
            </span>
            {tournamentListOptions.slice(0, 5).map((item) => {
              const active = item.listId === selectedListId;
              return (
                <button
                  key={item.listId}
                  type="button"
                  onClick={() => onSelectListId(item.listId)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border transition-colors cursor-pointer ${
                    active
                      ? 'bg-indigo-500/20 border-indigo-400 text-indigo-100 font-semibold'
                      : 'bg-[#0A0F1A] border-[#1E2B3E] text-[#CBD5E1] hover:border-indigo-400/50 hover:text-indigo-200'
                  }`}
                >
                  {active && <Check className="w-3 h-3 text-indigo-300" />}
                  <span className="font-mono text-amber-300">
                    {item.placement !== null ? `#${item.placement}` : '#—'}
                  </span>
                  <span className="truncate max-w-[140px]">{item.factionLabel}</span>
                  <span className="font-mono text-[10px] text-[#8C9DB5]">{item.record}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Empty prompt if no list picked yet */}
      {!selectedListMeta || !compareEvaluation ? (
        <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl p-6 text-center space-y-2">
          <ArrowRightLeft className="w-6 h-6 text-indigo-400 mx-auto opacity-80" />
          <div className="text-xs font-semibold text-[#E6EDF5]">
            Wähle oben ein Turnier und eine Liste für den 1:1 Vergleich
          </div>
          <p className="text-[11px] text-[#8C9DB5] max-w-md mx-auto">
            Du siehst sofort die Abdeckung aller 6 Säulen nebeneinander, das Hammer-&amp;-Anvil-Profil
            mit Deltas sowie das direkte Matchup zwischen deiner Liste und der Turnierliste.
          </p>
        </div>
      ) : (
        <>
          {/* Head-to-Head Summary Banner */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* My List Card */}
            <div className="bg-[#101826] border border-amber-500/35 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-200">
                  Deine Liste
                </span>
                <span className="text-xs font-mono tabular-nums text-amber-300 font-semibold">
                  {myEvaluation.totalPts} Pkt · {myCoveredCount}/{myEvaluation.pillars.length} Säulen
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="text-sm font-semibold text-[#E6EDF5] truncate">{myFactionName}</div>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#0A0F1A] border border-[#253347] text-[#CBD5E1]">
                  {myEvaluation.tournamentProfile.archetypeTag}
                </span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5]">
                Kampfkraft <strong className="text-sky-300">{myEvaluation.combatPowerIndex.toFixed(2)}</strong> ·{' '}
                {myEvaluation.anvilBlocksCount} Anvils · {Math.round(myEvaluation.totalDurabilityEhp)} EHP ·{' '}
                {myEvaluation.totalOC} OC
              </div>
            </div>

            {/* Selected Tournament List Card */}
            <div className="bg-[#101826] border border-indigo-400/35 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-400/35 text-indigo-200">
                  <Trophy className="w-3 h-3" />
                  {selectedListMeta.placement !== null ? `Platz #${selectedListMeta.placement}` : 'Turnierliste'}
                  {selectedListMeta.record !== '—' ? ` · ${selectedListMeta.record}` : ''}
                </span>
                <span className="text-xs font-mono tabular-nums text-indigo-200 font-semibold">
                  {compareEvaluation.totalPts} Pkt · {cmpCoveredCount}/{compareEvaluation.pillars.length} Säulen
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="text-sm font-semibold text-[#E6EDF5] truncate">
                  {selectedListMeta.factionLabel}
                  {selectedListMeta.detachment ? (
                    <span className="text-xs font-normal text-[#8C9DB5]">
                      {' '}
                      · {selectedListMeta.detachment}
                    </span>
                  ) : null}
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#0A0F1A] border border-[#253347] text-[#CBD5E1]">
                  {compareEvaluation.tournamentProfile.archetypeTag}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#8C9DB5]">
                <span>
                  Kampfkraft{' '}
                  <strong className="text-sky-300">
                    {compareEvaluation.combatPowerIndex.toFixed(2)}
                  </strong>{' '}
                  · {compareEvaluation.anvilBlocksCount} Anvils ·{' '}
                  {Math.round(compareEvaluation.totalDurabilityEhp)} EHP ·{' '}
                  {compareEvaluation.totalOC} OC
                </span>
                {onLoadIntoMyList && compareEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onLoadIntoMyList(
                        selectedListMeta.factionId,
                        compareEntries,
                        selectedListMeta.list.event_id
                      )
                    }
                    className="inline-flex items-center gap-1 font-sans text-[11px] text-indigo-300 hover:text-amber-300 transition-colors cursor-pointer"
                    title="Diese Turnierliste als eigene Liste links laden"
                  >
                    <Download className="w-3 h-3" />
                    <span>Übernehmen</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {myEntries.length === 0 && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/35 px-3.5 py-2.5 text-xs text-amber-200">
              Deine eigene Liste ist noch leer — füge links Einheiten hinzu oder füge eine Liste per Text ein, um beide Seiten direkt zu vergleichen.
            </div>
          )}

          {/* CORE BLOCK 1: 6-Säulen-Abdeckung 1:1 Side-by-Side */}
          <CollapsibleSection
            title={`${myEvaluation.pillars.length}-Säulen-Abdeckung im 1:1 Vergleich`}
            subtitle={
              selectedEvent
                ? `Deine Liste (${myCoveredCount}/${myEvaluation.pillars.length}) vs. ${selectedListMeta.factionLabel} (${cmpCoveredCount}/${compareEvaluation.pillars.length}) · ${selectedEvent.name}`
                : `Deine Liste (${myCoveredCount}/${myEvaluation.pillars.length}) vs. Turnierliste (${cmpCoveredCount}/${compareEvaluation.pillars.length})`
            }
            badge={
              myCoveredCount > cmpCoveredCount
                ? `Du +${myCoveredCount - cmpCoveredCount} Säule${myCoveredCount - cmpCoveredCount > 1 ? 'n' : ''}`
                : myCoveredCount < cmpCoveredCount
                ? `Turnierliste +${cmpCoveredCount - myCoveredCount}`
                : `Gleichauf (${myCoveredCount}/${myEvaluation.pillars.length})`
            }
            badgeTone={
              myCoveredCount > cmpCoveredCount
                ? 'emerald'
                : myCoveredCount < cmpCoveredCount
                ? 'amber'
                : 'neutral'
            }
            defaultOpen={true}
            noPadding
          >
            <div className="divide-y divide-[#1A2434]">
              {/* Column header on desktop */}
              <div className="hidden md:grid md:grid-cols-12 gap-3 px-4 py-2 bg-[#0C1320] text-[10px] font-semibold uppercase tracking-wider text-[#6E8099]">
                <div className="col-span-4 text-amber-300/90">Deine Liste ({myFactionName})</div>
                <div className="col-span-4 text-center">Säule &amp; Vergleich</div>
                <div className="col-span-4 text-right text-indigo-300/90">
                  Turnierliste ({selectedListMeta.factionLabel})
                </div>
              </div>

              {myEvaluation.pillars.map((myP) => {
                const cmpP = compareEvaluation.pillars.find((p) => p.id === myP.id);
                if (!cmpP) return null;
                const diff = PILLAR_RANK[myP.status] - PILLAR_RANK[cmpP.status];
                const edgeLabel =
                  myEntries.length === 0
                    ? '—'
                    : diff > 0
                    ? 'Du stärker'
                    : diff < 0
                    ? 'Turnierliste stärker'
                    : 'Gleichauf';
                const edgeClass =
                  myEntries.length === 0
                    ? 'text-[#6E8099] bg-[#0B1220] border-[#1E2B3E]'
                    : diff > 0
                    ? 'text-emerald-300 bg-emerald-500/15 border-emerald-500/35'
                    : diff < 0
                    ? 'text-indigo-200 bg-indigo-500/15 border-indigo-400/35'
                    : 'text-[#94A3B8] bg-[#0B1220] border-[#253347]';

                return (
                  <div
                    key={myP.id}
                    className="p-3 sm:px-4 grid grid-cols-1 md:grid-cols-12 gap-2.5 md:gap-3 items-center hover:bg-[#141E30]/60 transition-colors"
                  >
                    {/* Left: My Pillar */}
                    <div className="md:col-span-4 space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${pillarBadgeClass(
                            myP.status
                          )}`}
                        >
                          {myP.statusLabel}
                        </span>
                        <span className="text-xs font-bold font-mono tabular-nums text-[#E6EDF5]">
                          {myP.metricValue}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8C9DB5] leading-snug">{myP.detail}</div>
                      {myP.subMetrics && (
                        <div className="text-[10px] font-mono tabular-nums text-[#CBD5E1]/90">
                          {myP.subMetrics}
                        </div>
                      )}
                    </div>

                    {/* Center: Pillar Title + Advantage */}
                    <div className="md:col-span-4 flex md:flex-col items-center justify-between md:justify-center gap-1.5 py-1 md:py-0 border-y md:border-y-0 border-[#1A2434]/70">
                      <div className="text-center">
                        <div className="text-[9px] uppercase tracking-wider text-[#6E8099]">
                          {myP.category === 'own' ? 'Eigene Liste' : 'Gegner-Check'}
                        </div>
                        <div className="text-xs font-semibold text-[#E6EDF5]">{myP.title}</div>
                      </div>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${edgeClass}`}
                      >
                        {edgeLabel}
                      </span>
                    </div>

                    {/* Right: Tournament List Pillar */}
                    <div className="md:col-span-4 space-y-1 md:text-right">
                      <div className="flex items-center md:justify-end gap-2">
                        <span className="text-xs font-bold font-mono tabular-nums text-[#E6EDF5]">
                          {cmpP.metricValue}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${pillarBadgeClass(
                            cmpP.status
                          )}`}
                        >
                          {cmpP.statusLabel}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8C9DB5] leading-snug">{cmpP.detail}</div>
                      {cmpP.subMetrics && (
                        <div className="text-[10px] font-mono tabular-nums text-[#CBD5E1]/90">
                          {cmpP.subMetrics}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CollapsibleSection>

          {/* CORE BLOCK 2: Hammer & Anvil + Key Metrics Side-by-Side */}
          <CollapsibleSection
            title="Hammer & Anvil & Kernwerte (1:1)"
            subtitle="Direkte Gegenüberstellung von Kampfkraft, Haltbarkeit, Tempo und Board-Kontrolle"
            defaultOpen={true}
            noPadding
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1F2A3C] bg-[#0C1320] text-[11px] font-medium text-[#8C9DB5]">
                    <th className="py-2 px-4">Kennzahl</th>
                    <th className="py-2 px-3 text-right text-amber-300">Deine Liste</th>
                    <th className="py-2 px-3 text-right text-indigo-300">Turnierliste</th>
                    <th className="py-2 px-4 text-right">Differenz</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A2434] text-xs font-mono tabular-nums">
                  {metricRows.map((m) => {
                    const delta = m.myVal - m.cmpVal;
                    const deltaColor =
                      myEntries.length === 0
                        ? 'text-[#6E8099]'
                        : delta > m.eps
                        ? 'text-emerald-400'
                        : delta < -m.eps
                        ? 'text-rose-400'
                        : 'text-[#8C9DB5]';
                    return (
                      <tr key={m.label} className="hover:bg-[#141E30]/60">
                        <td className="py-2 px-4 font-sans text-[#CBD5E1]">{m.label}</td>
                        <td className="py-2 px-3 text-right font-semibold text-[#E6EDF5]">
                          {m.fmt(m.myVal, true)}
                        </td>
                        <td className="py-2 px-3 text-right text-[#CBD5E1]">
                          {m.fmt(m.cmpVal, false)}
                        </td>
                        <td className={`py-2 px-4 text-right font-semibold ${deltaColor}`}>
                          {myEntries.length === 0 ? '—' : m.fmtDelta(delta)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CollapsibleSection>

          {/* CORE BLOCK 3: Direct Head-to-Head Matchup */}
          {myVsOppMatchup && oppVsMyMatchup && (
            <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl p-3.5 sm:p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Swords className="w-4 h-4 text-amber-400" />
                <h4 className="text-xs font-semibold text-[#E6EDF5]">
                  Direktes Matchup: Deine Liste ↔ {selectedListMeta.factionLabel}
                </h4>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* My offense vs Tournament list defense */}
                <div className="rounded-lg bg-[#0B1220] border border-[#1B2638] p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-amber-200">
                      Dein Angriff auf diese Liste
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${verdictBadgeClass(
                        myVsOppMatchup.verdict
                      )}`}
                    >
                      {myVsOppMatchup.verdictLabel}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-3 font-mono tabular-nums">
                    <span className="text-base font-bold text-[#E6EDF5]">
                      {myVsOppMatchup.coveragePct.toFixed(0)} % Abdeckung
                    </span>
                    <span className="text-[11px] text-[#8C9DB5]">
                      Ø Trade {myVsOppMatchup.weightedTradeRatio.toFixed(2)}:1
                    </span>
                  </div>
                  <div className="text-[11px] text-[#8C9DB5] space-y-0.5">
                    <div>
                      Leichtestes Ziel:{' '}
                      <span className="text-emerald-300">
                        {myVsOppMatchup.easiestTargetLabel}
                      </span>{' '}
                      ({myVsOppMatchup.easiestTradeRatio.toFixed(2)}:1)
                    </div>
                    <div>
                      Zähestes Ziel:{' '}
                      <span className="text-amber-300">{myVsOppMatchup.hardestTargetLabel}</span>{' '}
                      (
                      {myVsOppMatchup.hardestKillable
                        ? `${myVsOppMatchup.hardestTradeRatio.toFixed(2)}:1`
                        : 'nicht in 1 Rd. killbar'}
                      )
                    </div>
                  </div>
                </div>

                {/* Tournament list offense vs My defense */}
                <div className="rounded-lg bg-[#0B1220] border border-[#1B2638] p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-indigo-200">
                      Gegenangriff auf deine Liste
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${verdictBadgeClass(
                        oppVsMyMatchup.verdict
                      )}`}
                    >
                      {oppVsMyMatchup.verdictLabel}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-3 font-mono tabular-nums">
                    <span className="text-base font-bold text-[#E6EDF5]">
                      {oppVsMyMatchup.coveragePct.toFixed(0)} % Abdeckung
                    </span>
                    <span className="text-[11px] text-[#8C9DB5]">
                      Ø Trade {oppVsMyMatchup.weightedTradeRatio.toFixed(2)}:1
                    </span>
                  </div>
                  <div className="text-[11px] text-[#8C9DB5] space-y-0.5">
                    <div>
                      Trifft bei dir am leichtesten:{' '}
                      <span className="text-rose-300">{oppVsMyMatchup.easiestTargetLabel}</span> (
                      {oppVsMyMatchup.easiestTradeRatio.toFixed(2)}:1)
                    </div>
                    <div>
                      Beißt sich die Zähne aus an:{' '}
                      <span className="text-emerald-300">{oppVsMyMatchup.hardestTargetLabel}</span>{' '}
                      (
                      {oppVsMyMatchup.hardestKillable
                        ? `${oppVsMyMatchup.hardestTradeRatio.toFixed(2)}:1`
                        : 'nicht in 1 Rd. killbar'}
                      )
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* COLLAPSIBLE DETAIL 1: All Target Archetypes 1:1 */}
          <CollapsibleSection
            title={`${myEvaluation.archetypeOutputs.length} Ziel-Archetypen im 1:1 Vergleich`}
            subtitle="Benötigter Einsatz (Trade-Faktor) pro Zielprofil — niedriger ist effizienter"
            defaultOpen={false}
            noPadding
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1F2A3C] bg-[#0C1320] text-[11px] font-medium text-[#8C9DB5]">
                    <th className="py-2 px-4">Ziel-Archetyp</th>
                    <th className="py-2 px-3 text-right text-amber-300">Deine Liste</th>
                    <th className="py-2 px-3 text-right text-indigo-300">Turnierliste</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A2434] text-xs">
                  {myEvaluation.archetypeOutputs.map((myR) => {
                    const cmpR = compareEvaluation.archetypeOutputs.find(
                      (r) => r.archetype.id === myR.archetype.id
                    );
                    if (!cmpR) return null;
                    return (
                      <tr key={myR.archetype.id} className="hover:bg-[#141E30]/60">
                        <td className="py-2 px-4 text-[#CBD5E1]">
                          {myR.archetype.label.replace(/\s*\([^)]*\)/g, '')}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="text-[#E6EDF5] mr-1.5">
                            {myR.killableInOneTurn ? `${myR.killTradeRatio.toFixed(2)}:1` : '—'}
                          </span>
                          <span
                            className={`text-[10px] font-sans font-semibold px-1.5 py-0.2 rounded border ${coverageBadgeClass(
                              myR.effectiveCoverageStatus
                            )}`}
                          >
                            {myR.coverageLabel}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="text-[#CBD5E1] mr-1.5">
                            {cmpR.killableInOneTurn ? `${cmpR.killTradeRatio.toFixed(2)}:1` : '—'}
                          </span>
                          <span
                            className={`text-[10px] font-sans font-semibold px-1.5 py-0.2 rounded border ${coverageBadgeClass(
                              cmpR.effectiveCoverageStatus
                            )}`}
                          >
                            {cmpR.coverageLabel}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CollapsibleSection>

          {/* COLLAPSIBLE DETAIL 2: Units of the selected Tournament List */}
          <CollapsibleSection
            title={`Einheiten der Turnierliste (${compareEvaluation.unitRows.length})`}
            subtitle={`${selectedListMeta.factionLabel} · ${compareEvaluation.totalPts} Pkt · Anklicken für Detail-Profil`}
            defaultOpen={false}
            noPadding
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1F2A3C] bg-[#0C1320] text-[11px] font-medium text-[#8C9DB5]">
                    <th className="py-2 px-4">Einheit</th>
                    <th className="py-2 px-3">Rolle</th>
                    <th className="py-2 px-3 text-right">Pkt</th>
                    <th className="py-2 px-3 text-right">Meta-Eff.</th>
                    <th className="py-2 px-3 text-right">Kampfkraft</th>
                    <th className="py-2 px-3 text-right">Haltb./Pkt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A2434] text-xs">
                  {compareEvaluation.unitRows.map((u) => {
                    const rolePillClass =
                      u.tacticalRole === 'Hammer & Anvil'
                        ? 'bg-indigo-500/15 text-indigo-200 border-indigo-400/35'
                        : u.tacticalRole === 'Hammer'
                        ? 'bg-amber-500/15 text-amber-300 border-amber-400/35'
                        : u.tacticalRole === 'Anvil'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                        : u.tacticalRole === 'Bruiser'
                        ? 'bg-sky-500/15 text-sky-300 border-sky-400/35'
                        : 'bg-slate-500/15 text-slate-300 border-slate-500/35';
                    const roleTooltip =
                      u.tacticalRole === 'Hammer & Anvil'
                        ? 'Centerpiece / Brick: hoher absoluter Schaden und echter Tank (≥ 600–850 EHP)'
                        : u.tacticalRole === 'Hammer'
                        ? 'Schadensdealer / Panzer- oder Elite-Jäger'
                        : u.tacticalRole === 'Anvil'
                        ? 'Primary-Blocker / Tank (≥ 600 EHP + hohe Haltbarkeit/Pkt)'
                        : u.tacticalRole === 'Bruiser'
                        ? 'Mittlere Kampf- & Trade-Einheit (Druck & solide Haltbarkeit)'
                        : 'Scoring, Screening, Support oder Transporter';
                    return (
                      <tr key={u.uid} className="hover:bg-[#141E30]/60">
                        <td className="py-2 px-4">
                          <button
                            type="button"
                            onClick={() =>
                              onSelectUnit(
                                u.datasheetId,
                                u.unitSize,
                                undefined,
                                u.variantLabel !== 'Standard' ? u.variantLabel : undefined,
                                u.leaderId
                              )
                            }
                            className="font-medium text-[#E6EDF5] hover:text-amber-300 text-left cursor-pointer"
                          >
                            {u.quantity > 1 ? `${u.quantity}× ` : ''}
                            {u.name}
                            {u.leaderName ? ` + ${u.leaderName}` : ''}
                          </button>
                          <div className="text-[10px] font-mono text-[#6E8099]">
                            {u.unitSize} Mod. · {u.totalOC} OC · M{u.moveIn}"
                          </div>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span
                            title={roleTooltip}
                            className={`inline-block text-[10px] font-semibold px-1.5 py-0.2 rounded border ${rolePillClass}`}
                          >
                            {u.tacticalRole}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[#E6EDF5]">
                          {u.totalPts}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-amber-300">
                          {(u.metaEfficiency * 100).toFixed(1)} %
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-sky-300 font-semibold">
                          {u.combatPowerIndex.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          <div className="text-emerald-400 font-semibold">
                            {u.durabilityPerPt.toFixed(2)}×
                          </div>
                          <div className="text-[10px] text-[#6E8099]">
                            {Math.round(u.durabilityPtsToKill)} EHP
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CollapsibleSection>
        </>
      )}
    </div>
  );
};
