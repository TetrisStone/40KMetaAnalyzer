import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Minus,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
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
  generateLoadoutVariants,
  getDatasheetBasePts,
  getDatasheetSubFaction,
} from '../analytics/mathhammer';
import {
  buildTournamentTemplates,
  DraftListEntry,
  evaluateArmyList,
  ListCheckPhaseMode,
} from '../analytics/listCheck';
import { CollapsibleSection } from './CollapsibleSection';

interface ListCheckViewProps {
  activeFactionId: string;
  factionName: string;
  factionDatasheets: DatasheetFull[];
  allDatasheets: DatasheetFull[];
  archetypes: TargetArchetype[];
  events: TournamentEvent[];
  lists: ArmyList[];
  listUnits: ListUnit[];
  listAttachments: ListAttachment[];
  games: TournamentGame[];
  mods: Modifiers;
  ctx: CombatContext;
  rules: RulesConfig;
  initialSubFactions?: string[];
  entries: DraftListEntry[];
  onChangeEntries: React.Dispatch<React.SetStateAction<DraftListEntry[]>>;
  onSelectUnit: (
    datasheetId: string,
    unitSize?: number,
    initialWeapons?: WeaponProfile[],
    initialVariantLabel?: string,
    initialLeaderId?: string | null
  ) => void;
}

export const ListCheckView: React.FC<ListCheckViewProps> = ({
  activeFactionId,
  factionName,
  factionDatasheets,
  allDatasheets,
  archetypes,
  events,
  lists,
  listUnits,
  listAttachments,
  games,
  mods,
  ctx,
  rules,
  initialSubFactions,
  entries,
  onChangeEntries,
  onSelectUnit,
}) => {
  const setEntries = onChangeEntries;
  const [ptsLimit, setPtsLimit] = useState<number>(2000);
  const [abilityMode, setAbilityMode] = useState<AbilityMode>('passive');
  const [phaseMode, setPhaseMode] = useState<ListCheckPhaseMode>('both');
  const [showOptionsBar, setShowOptionsBar] = useState(false);
  const [mobileView, setMobileView] = useState<'builder' | 'analysis'>('builder');
  const [search, setSearch] = useState<string>('');
  const [expandedRosterUids, setExpandedRosterUids] = useState<Set<string>>(() => new Set());
  const [detailTab, setDetailTab] = useState<'archetypes' | 'defense' | 'units'>('archetypes');
  const [selectedChapter, setSelectedChapter] = useState<string>(() => {
    if (activeFactionId === 'SM' && initialSubFactions && initialSubFactions.length > 0) {
      const nonCore = initialSubFactions.find((sf) => sf !== 'Adeptus Astartes');
      return nonCore ?? 'Adeptus Astartes';
    }
    return 'ALL';
  });
  const [copiedList, setCopiedList] = useState(false);

  useEffect(() => {
    setSearch('');
    setExpandedRosterUids(new Set());
  }, [activeFactionId]);

  const toggleRosterExpand = (uid: string) => {
    setExpandedRosterUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const dsMap = useMemo(() => new Map(allDatasheets.map((d) => [d.id, d])), [allDatasheets]);

  const smChapters = useMemo(() => {
    if (activeFactionId !== 'SM') return [];
    const set = new Set<string>();
    for (const ds of factionDatasheets) {
      const sf = getDatasheetSubFaction(ds);
      if (sf && sf !== 'Adeptus Astartes') set.add(sf);
    }
    return Array.from(set).sort();
  }, [activeFactionId, factionDatasheets]);

  const allowedSubFactions = useMemo(() => {
    if (activeFactionId !== 'SM' || selectedChapter === 'ALL') return undefined;
    if (selectedChapter === 'Adeptus Astartes') return ['Adeptus Astartes'];
    return ['Adeptus Astartes', selectedChapter];
  }, [activeFactionId, selectedChapter]);

  const catalogDatasheets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return factionDatasheets
      .filter((ds) => {
        if (allowedSubFactions) {
          const sf = getDatasheetSubFaction(ds);
          if (!allowedSubFactions.includes(sf)) return false;
        }
        if (!q) return true;
        if (ds.name.toLowerCase().includes(q)) return true;
        return ds.keywords.some((k) => k.toLowerCase().includes(q));
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [factionDatasheets, allowedSubFactions, search]);

  const templates = useMemo(
    () =>
      buildTournamentTemplates(
        activeFactionId,
        allowedSubFactions,
        events,
        lists,
        listUnits,
        listAttachments,
        games,
        allDatasheets
      ),
    [
      activeFactionId,
      allowedSubFactions,
      events,
      lists,
      listUnits,
      listAttachments,
      games,
      allDatasheets,
    ]
  );

  const evaluation = useMemo(
    () =>
      evaluateArmyList(
        entries,
        allDatasheets,
        archetypes,
        listUnits,
        abilityMode,
        mods,
        ctx,
        rules,
        ptsLimit,
        phaseMode
      ),
    [
      entries,
      allDatasheets,
      archetypes,
      listUnits,
      abilityMode,
      mods,
      ctx,
      rules,
      ptsLimit,
      phaseMode,
    ]
  );

  const handleAddUnit = (ds: DatasheetFull) => {
    const validCosts = [...ds.costs].filter((c) => c.pts > 0).sort((a, b) => a.models - b.models);
    const defaultSize = validCosts[0]?.models ?? ds.costs[0]?.models ?? 1;
    setEntries((prev) => {
      const existingIdx = prev.findIndex(
        (e) =>
          e.datasheetId === ds.id &&
          e.unitSize === defaultSize &&
          !e.leaderId &&
          !e.variantLabel
      );
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = {
          ...next[existingIdx],
          quantity: Math.min(6, next[existingIdx].quantity + 1),
        };
        return next;
      }
      return [
        ...prev,
        {
          uid: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          datasheetId: ds.id,
          unitSize: defaultSize,
          quantity: 1,
          leaderId: null,
        },
      ];
    });
  };

  const handleUpdateEntry = (uid: string, patch: Partial<DraftListEntry>) => {
    setEntries((prev) => prev.map((e) => (e.uid === uid ? { ...e, ...patch } : e)));
  };

  const handleRemoveEntry = (uid: string) => {
    setEntries((prev) => prev.filter((e) => e.uid !== uid));
  };

  const handleLoadTemplate = (listId: string) => {
    const tpl = templates.find((t) => t.listId === listId);
    if (!tpl) return;
    setEntries(tpl.entries);
  };

  const handleCopyListSummary = async () => {
    if (evaluation.unitRows.length === 0) return;
    const phaseLabel =
      phaseMode === 'ranged'
        ? 'Nur Fernkampf'
        : phaseMode === 'melee'
        ? 'Nur Nahkampf'
        : 'FK + NK';
    const lines: string[] = [];
    lines.push(
      `# 40k Listen-Check: ${factionName}${
        activeFactionId === 'SM' && selectedChapter !== 'ALL' ? ` (${selectedChapter})` : ''
      } – ${evaluation.totalPts} / ${evaluation.ptsLimit} Pkt (${phaseLabel})`
    );
    lines.push(
      `Aktivierungen: ${evaluation.activations} · Modelle: ${evaluation.totalModels} · Wunden: ${evaluation.totalWounds} · OC: ${evaluation.totalOC} · Ø Bewegung: ${evaluation.avgMoveIn.toFixed(1)}" · Haltbarkeit/Pkt: ${evaluation.avgDurabilityPerPt.toFixed(2)}×`
    );
    lines.push('');
    lines.push('## Einheiten');
    for (const u of evaluation.unitRows) {
      const qtyStr = u.quantity > 1 ? `${u.quantity}× ` : '';
      const ldStr = u.leaderName ? ` + ${u.leaderName}` : '';
      const varStr = u.variantLabel !== 'Standard' ? ` [${u.variantLabel}]` : '';
      lines.push(
        `- ${qtyStr}${u.name} (${u.unitSize} Mod.)${varStr}${ldStr} — ${u.totalPts} Pkt (${u.primaryRole})`
      );
    }
    lines.push('');
    lines.push('## Optimaler Einsatz für 1 Ziel-Kill (1 Runde)');
    for (const a of evaluation.archetypeOutputs) {
      if (!a.killableInOneTurn) {
        lines.push(`- ${a.archetype.label}: Nicht in 1 Runde killbar (${a.coverageLabel})`);
      } else {
        const pkg = a.killPackageItems
          .map((it) => `${it.count > 1 ? `${it.count}× ` : ''}${it.name} (${it.committedPts} Pkt)`)
          .join(' + ');
        lines.push(
          `- ${a.archetype.label} (${a.targetTotalPts} Pkt Ziel): ${a.killPackagePts} Pkt Einsatz (${a.killPackageSquads} Einh. · ${a.killTradeRatio.toFixed(2)}× · ${a.coverageLabel}) → ${pkg}`
        );
      }
    }

    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedList(true);
    window.setTimeout(() => setCopiedList(false), 2000);
  };

  // Chart: Trade Ratio (Your Committed Points / Target Points for 1 clean Kill — lower is better!)
  const chartData = useMemo(
    () =>
      evaluation.archetypeOutputs.map((r) => {
        const cappedRatio = r.killableInOneTurn ? Math.min(4.0, Number(r.killTradeRatio.toFixed(2))) : 4.0;
        return {
          name: r.archetype.label.replace(/\s*\([^)]*\)/g, ''),
          fullLabel: r.archetype.label,
          metaPct: Number((r.metaWeight * 100).toFixed(1)),
          targetPts: Math.round(r.targetTotalPts),
          targetWounds: r.targetTotalWounds,
          targetModels: r.archetype.models,
          killable: r.killableInOneTurn,
          committedPts: r.killPackagePts,
          squads: r.killPackageSquads,
          tradeRatio: Number(r.killTradeRatio.toFixed(2)),
          chartRatio: cappedRatio,
          coverageStatus: r.coverageStatus,
          coverageLabel: r.coverageLabel,
          items: r.killPackageItems,
          woundsDone: Number(r.killPackageWounds.toFixed(1)),
          modelsDone: Number(r.killPackageModels.toFixed(1)),
        };
      }),
    [evaluation.archetypeOutputs]
  );

  const coveredPillarsCount = evaluation.pillars.filter((p) => p.status === 'covered').length;
  const pctUsed = ptsLimit > 0 ? Math.min(100, (evaluation.totalPts / ptsLimit) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* Streamlined Top Action & Control Bar */}
      <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl px-4 py-3 space-y-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* Points limit selector */}
            <div className="flex items-center gap-1 bg-[#0A0F1A] border border-[#1E2B3E] rounded-lg p-0.5">
              {[1000, 2000, 3000].map((lim) => (
                <button
                  key={lim}
                  type="button"
                  onClick={() => setPtsLimit(lim)}
                  className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    ptsLimit === lim
                      ? 'bg-amber-500 text-[#0A0F1A] font-semibold'
                      : 'text-[#94A3B8] hover:text-[#E6EDF5]'
                  }`}
                >
                  {lim} Pkt
                </button>
              ))}
            </div>

            {/* Collapsible Phase / Abilities / Chapter options toggle */}
            <button
              type="button"
              onClick={() => setShowOptionsBar((v) => !v)}
              aria-expanded={showOptionsBar}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                showOptionsBar
                  ? 'bg-[#1B273A] border-amber-500/60 text-amber-200'
                  : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
              <span>Optionen</span>
              <span className="hidden sm:inline text-[11px] font-mono text-[#8C9DB5]">
                · {phaseMode === 'both' ? 'FK+NK' : phaseMode === 'ranged' ? 'FK' : 'NK'} ·{' '}
                {abilityMode === 'off' ? 'Ab: Aus' : abilityMode === 'passive' ? 'Ab: Aktiv' : 'Ab: Alle'}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#8C9DB5] transition-transform ${
                  showOptionsBar ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {templates.length > 0 && (
              <div className="flex items-center gap-1.5">
                <Download className="w-3.5 h-3.5 text-[#8C9DB5] shrink-0" />
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) handleLoadTemplate(e.target.value);
                  }}
                  aria-label="Turnier-Vorlage laden"
                  className="bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs text-[#E6EDF5] max-w-[220px] sm:max-w-[260px] focus:outline-none focus:border-amber-500"
                >
                  <option value="">Turnier-Vorlage ({templates.length})…</option>
                  {templates.map((t) => (
                    <option key={t.listId} value={t.listId}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={handleCopyListSummary}
              disabled={entries.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#253347] bg-[#0A0F1A] text-[#E6EDF5] hover:border-amber-500/60 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedList ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>{copiedList ? 'Kopiert' : 'Liste kopieren'}</span>
            </button>

            <button
              type="button"
              onClick={() => setEntries([])}
              disabled={entries.length === 0}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#253347] bg-[#0A0F1A] text-[#94A3B8] hover:text-red-400 hover:border-red-500/40 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Leeren</span>
            </button>
          </div>
        </div>

        {showOptionsBar && (
          <div className="pt-2.5 border-t border-[#1E2B3E] flex flex-wrap items-center gap-2.5">
            {/* Phase mode selector for Kill-Package */}
            <div className="flex items-center gap-1 bg-[#0A0F1A] border border-[#1E2B3E] rounded-lg p-0.5">
              {(
                [
                  ['both', 'FK + NK'],
                  ['ranged', 'Nur Fernkampf'],
                  ['melee', 'Nur Nahkampf'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPhaseMode(mode)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    phaseMode === mode
                      ? 'bg-[#1E293B] text-sky-300 border border-sky-500/40'
                      : 'text-[#94A3B8] hover:text-[#E6EDF5]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Abilities mode selector */}
            <div className="flex items-center gap-1 bg-[#0A0F1A] border border-[#1E2B3E] rounded-lg p-0.5">
              {(
                [
                  ['off', 'Abilities: Aus'],
                  ['passive', 'Immer aktiv'],
                  ['all', 'Alle (+ bedingt)'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setAbilityMode(mode)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    abilityMode === mode
                      ? 'bg-[#1E293B] text-amber-300 border border-amber-500/40'
                      : 'text-[#94A3B8] hover:text-[#E6EDF5]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Space Marines Chapter Filter */}
            {activeFactionId === 'SM' && smChapters.length > 0 && (
              <select
                value={selectedChapter}
                onChange={(e) => setSelectedChapter(e.target.value)}
                aria-label="Space Marines Orden filtern"
                className="bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
              >
                <option value="ALL">Alle SM-Orden</option>
                <option value="Adeptus Astartes">Nur Adeptus Astartes (Codex)</option>
                {smChapters.map((ch) => (
                  <option key={ch} value={ch}>
                    {ch} + Adeptus Astartes
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>

      {/* Mobile View Switcher (Builder vs. Evaluation) */}
      <div className="xl:hidden grid grid-cols-2 gap-1 bg-[#101826] border border-[#1E2B3E] rounded-xl p-1">
        <button
          type="button"
          onClick={() => setMobileView('builder')}
          className={`py-2 px-3 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            mobileView === 'builder'
              ? 'bg-amber-500 text-[#0A0F1A]'
              : 'text-[#94A3B8] hover:text-[#E6EDF5]'
          }`}
        >
          Armeeliste ({evaluation.totalPts} / {ptsLimit} Pkt)
        </button>
        <button
          type="button"
          onClick={() => setMobileView('analysis')}
          className={`py-2 px-3 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            mobileView === 'analysis'
              ? 'bg-amber-500 text-[#0A0F1A]'
              : 'text-[#94A3B8] hover:text-[#E6EDF5]'
          }`}
        >
          Auswertung ({coveredPillarsCount}/5 Säulen)
        </button>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN (5 cols): Roster Builder & Unit Catalog */}
        <div
          className={`${
            mobileView === 'builder' ? 'block' : 'hidden xl:block'
          } xl:col-span-5 space-y-4`}
        >
          <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl overflow-hidden shadow-sm">
            <div className="px-4 py-3 border-b border-[#1E2B3E] space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#E6EDF5]">
                    Armeeliste ({factionName})
                  </h2>
                  <div className="text-xs text-[#8C9DB5] font-mono tabular-nums mt-0.5">
                    {evaluation.activations} Einheiten · {evaluation.totalModels} Modelle ·{' '}
                    {evaluation.totalWounds} W · {evaluation.totalOC} OC
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div
                    className={`text-base font-bold ${
                      evaluation.overLimitPts > 0
                        ? 'text-red-400'
                        : evaluation.totalPts >= ptsLimit - 35 && evaluation.totalPts > 0
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {evaluation.totalPts} / {ptsLimit} Pkt
                  </div>
                  <div className="text-[11px] text-[#8C9DB5]">
                    {evaluation.overLimitPts > 0
                      ? `Über Limit (+${evaluation.overLimitPts} Pkt)`
                      : `${ptsLimit - evaluation.totalPts} Pkt frei`}
                  </div>
                </div>
              </div>

              {/* Points Progress Bar */}
              <div className="h-1.5 w-full rounded-full bg-[#0A0F1A] border border-[#1A2434] overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    evaluation.overLimitPts > 0
                      ? 'bg-red-500'
                      : evaluation.totalPts >= ptsLimit - 35 && evaluation.totalPts > 0
                      ? 'bg-emerald-400'
                      : 'bg-amber-400'
                  }`}
                  style={{ width: `${pctUsed}%` }}
                />
              </div>
            </div>

            {entries.length === 0 ? (
              <div className="px-4 py-8 text-center space-y-2">
                <div className="text-xs text-[#CBD5E1] font-medium">
                  Noch keine Einheiten in deiner Liste.
                </div>
                <p className="text-xs text-[#6E8099] max-w-sm mx-auto">
                  Füge unten Einheiten aus dem Katalog hinzu oder lade oben rechts direkt eine erfolgreiche Turnier-Vorlage zum Testen und Umbauen.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#1A2434] max-h-[460px] overflow-y-auto">
                {entries.map((entry) => {
                  const ds = dsMap.get(entry.datasheetId);
                  if (!ds) return null;
                  const evalRow = evaluation.unitRows.find((r) => r.uid === entry.uid);
                  const validSizes = [...ds.costs]
                    .filter((c) => c.pts > 0)
                    .sort((a, b) => a.models - b.models);
                  const variants = generateLoadoutVariants(ds, 'both', entry.unitSize, true);

                  const eligibleLeaders = ds.leaderIds
                    .map((id) => dsMap.get(id))
                    .filter((ld): ld is DatasheetFull => {
                      if (!ld) return false;
                      if (allowedSubFactions) {
                        const sf = getDatasheetSubFaction(ld);
                        if (!allowedSubFactions.includes(sf)) return false;
                      }
                      return true;
                    })
                    .sort((a, b) => a.name.localeCompare(b.name));

                  const attachedLeader = entry.leaderId ? dsMap.get(entry.leaderId) : undefined;
                  const hasCustomOptions =
                    validSizes.length > 1 || variants.length > 1 || eligibleLeaders.length > 0;
                  const isExpanded = expandedRosterUids.has(entry.uid);

                  return (
                    <div
                      key={entry.uid}
                      className="px-3.5 py-2.5 space-y-2 hover:bg-[#151F31] transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                onSelectUnit(
                                  ds.id,
                                  entry.unitSize,
                                  undefined,
                                  entry.variantLabel,
                                  entry.leaderId ?? null
                                )
                              }
                              className="text-xs font-semibold text-[#E6EDF5] hover:text-amber-300 text-left truncate max-w-full cursor-pointer"
                            >
                              {ds.name}
                            </button>
                            <span className="text-[10px] font-mono text-[#6E8099]">
                              {entry.unitSize}M
                            </span>
                            {entry.variantLabel && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-sky-500/10 border border-sky-500/25 text-sky-300 truncate max-w-[130px]">
                                {entry.variantLabel}
                              </span>
                            )}
                            {attachedLeader && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-violet-500/15 border border-violet-500/35 text-violet-200 truncate max-w-[140px]">
                                + {attachedLeader.name}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#8C9DB5] font-mono tabular-nums mt-0.5">
                            {evalRow?.primaryRole ?? 'Einheit'} · Eff.{' '}
                            {((evalRow?.metaEfficiency ?? 0) * 100).toFixed(0)} % · Haltb.{' '}
                            {(evalRow?.durabilityPerPt ?? 0).toFixed(1)}×
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="flex items-center border border-[#253347] rounded bg-[#0B111B]">
                            <button
                              type="button"
                              onClick={() =>
                                entry.quantity <= 1
                                  ? handleRemoveEntry(entry.uid)
                                  : handleUpdateEntry(entry.uid, { quantity: entry.quantity - 1 })
                              }
                              aria-label="Anzahl verringern"
                              className="p-1 text-[#94A3B8] hover:text-[#E6EDF5] cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="px-1.5 text-xs font-mono tabular-nums text-[#E6EDF5]">
                              {entry.quantity}×
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateEntry(entry.uid, {
                                  quantity: Math.min(6, entry.quantity + 1),
                                })
                              }
                              aria-label="Anzahl erhöhen"
                              className="p-1 text-[#94A3B8] hover:text-[#E6EDF5] cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>

                          <div className="w-14 text-right font-mono tabular-nums text-xs font-semibold text-amber-300">
                            {evalRow?.totalPts ?? 0} P
                          </div>

                          {hasCustomOptions && (
                            <button
                              type="button"
                              onClick={() => toggleRosterExpand(entry.uid)}
                              aria-expanded={isExpanded}
                              title="Truppgröße, Bewaffnung oder Leader anpassen"
                              className={`inline-flex items-center gap-0.5 px-1.5 py-1 text-[10px] rounded border transition-colors cursor-pointer ${
                                isExpanded
                                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                                  : 'bg-[#0B111B] border-[#253347] text-[#8C9DB5] hover:text-[#E6EDF5]'
                              }`}
                            >
                              <SlidersHorizontal className="w-3 h-3" />
                              <ChevronDown
                                className={`w-3 h-3 transition-transform ${
                                  isExpanded ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleRemoveEntry(entry.uid)}
                            aria-label="Einheit entfernen"
                            className="p-1 text-[#6E8099] hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {isExpanded && hasCustomOptions && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#1A2434]">
                          {validSizes.length > 1 && (
                            <select
                              value={entry.unitSize}
                              onChange={(e) =>
                                handleUpdateEntry(entry.uid, {
                                  unitSize: Number(e.target.value),
                                  variantLabel: undefined,
                                })
                              }
                              aria-label="Truppgröße"
                              className="bg-[#0B111B] border border-[#253347] rounded px-2 py-1 text-[11px] font-mono text-[#CBD5E1] focus:outline-none focus:border-amber-500"
                            >
                              {validSizes.map((c) => (
                                <option key={c.models} value={c.models}>
                                  {c.models} Mod. ({c.pts} Pkt)
                                </option>
                              ))}
                            </select>
                          )}

                          {variants.length > 1 && (
                            <select
                              value={entry.variantLabel ?? variants[0].variantLabel}
                              onChange={(e) =>
                                handleUpdateEntry(entry.uid, { variantLabel: e.target.value })
                              }
                              aria-label="Waffenvariante"
                              className="bg-[#0B111B] border border-[#253347] rounded px-2 py-1 text-[11px] text-[#CBD5E1] max-w-[190px] focus:outline-none focus:border-amber-500"
                            >
                              {variants.map((v) => (
                                <option key={v.variantId} value={v.variantLabel}>
                                  {v.variantLabel} ({v.pts} Pkt)
                                </option>
                              ))}
                            </select>
                          )}

                          {eligibleLeaders.length > 0 && (
                            <div className="flex items-center gap-1 min-w-0">
                              <UserPlus className="w-3 h-3 text-amber-400/80 shrink-0" />
                              <select
                                value={entry.leaderId ?? ''}
                                onChange={(e) =>
                                  handleUpdateEntry(entry.uid, {
                                    leaderId: e.target.value || null,
                                  })
                                }
                                aria-label="Leader anhängen"
                                className="bg-[#0B111B] border border-[#253347] rounded px-2 py-1 text-[11px] text-[#CBD5E1] max-w-[200px] focus:outline-none focus:border-amber-500"
                              >
                                <option value="">Kein Leader</option>
                                {eligibleLeaders.map((ld) => (
                                  <option key={ld.id} value={ld.id}>
                                    + {ld.name} ({getDatasheetBasePts(ld)} Pkt)
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Searchable Faction Unit Catalog */}
          <CollapsibleSection
            title="Einheit hinzufügen"
            badge={`${catalogDatasheets.length} verfügbar`}
            badgeTone="neutral"
            defaultOpen={true}
            noPadding
          >
            <div className="px-4 py-2.5 border-b border-[#1E2B3E]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6E8099] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Einheit oder Keyword suchen (z. B. Deathwing, Melta, Vehicle)…"
                  className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg pl-8 pr-3 py-1.5 text-xs text-[#E6EDF5] placeholder-[#54647B] focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="divide-y divide-[#1A2434] max-h-[340px] overflow-y-auto">
              {catalogDatasheets.map((ds) => {
                const basePts = getDatasheetBasePts(ds);
                const m = ds.models[0];
                const sf = ds.faction_id === 'SM' ? getDatasheetSubFaction(ds) : ds.faction_id;
                return (
                  <div
                    key={ds.id}
                    className="px-4 py-2 flex items-center justify-between gap-2 hover:bg-[#151F31] transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#E6EDF5] truncate">{ds.name}</div>
                      <div className="text-[11px] text-[#8C9DB5] font-mono tabular-nums">
                        {sf} · {basePts} Pkt
                        {m
                          ? ` · M${m.m}" T${m.t} ${m.sv}+${m.inv ? `/${m.inv}++` : ''} W${m.w}`
                          : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAddUnit(ds)}
                      className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-[#0A0F1A] border border-[#253347] text-amber-300 hover:bg-amber-500 hover:text-[#0A0F1A] hover:border-amber-500 transition-colors cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Hinzu</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </CollapsibleSection>
        </div>

        {/* RIGHT COLUMN (7 cols): Live Meta & Kill-Package Evaluation */}
        <div
          className={`${
            mobileView === 'analysis' ? 'block' : 'hidden xl:block'
          } xl:col-span-7 space-y-4`}
        >
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl px-4 py-3">
              <div className="text-[11px] text-[#8C9DB5]">Meta-Output / Runde</div>
              <div className="text-lg font-bold font-mono tabular-nums text-amber-300 mt-0.5">
                {Math.round(evaluation.metaTotalPtsPerTurn)} Pkt
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-0.5">
                FK {Math.round(evaluation.metaRangedPtsPerTurn)} · NK{' '}
                {Math.round(evaluation.metaMeleePtsPerTurn)}
              </div>
            </div>

            <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl px-4 py-3">
              <div className="text-[11px] text-[#8C9DB5]">Haltbarkeit (Meta-EHP)</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#E6EDF5] mt-0.5">
                {evaluation.avgDurabilityPerPt.toFixed(2)}×
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-0.5">
                {Math.round(evaluation.totalDurabilityEhp)} Pkt EHP gesamt
              </div>
            </div>

            <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl px-4 py-3">
              <div className="text-[11px] text-[#8C9DB5]">Board-Kontrolle</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#E6EDF5] mt-0.5">
                {evaluation.totalOC} OC
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-0.5">
                {evaluation.activations} Aktivierungen · {evaluation.utilityUnitsCount} Utility
              </div>
            </div>

            <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl px-4 py-3">
              <div className="text-[11px] text-[#8C9DB5]">Mobilität &amp; Masse</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#E6EDF5] mt-0.5">
                Ø {evaluation.avgMoveIn.toFixed(1)}"
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-0.5">
                {evaluation.totalWounds} Wunden · {evaluation.totalModels} Modelle
              </div>
            </div>
          </div>

          {/* 5-Pillar Competitive Checklist (Traffic-Light Dashboard Grid) */}
          <CollapsibleSection
            title="5-Säulen-Check (Optimaler 1-Runden-Kill-Einsatz)"
            subtitle="Minimal nötige Punkte deiner Liste, um 1 gegnerische Ziel-Einheit in 1 Runde sauber rauszunehmen"
            badge={`${coveredPillarsCount} / 5 abgedeckt`}
            badgeTone={coveredPillarsCount >= 4 ? 'emerald' : coveredPillarsCount >= 2 ? 'amber' : 'neutral'}
            defaultOpen={true}
            noPadding
          >
            <div className="p-3 sm:p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {evaluation.pillars.map((p) => {
                const borderColor =
                  p.status === 'covered'
                    ? 'border-[#1E2B3E] border-t-2 border-t-emerald-400 bg-emerald-950/10'
                    : p.status === 'tight'
                    ? 'border-[#1E2B3E] border-t-2 border-t-amber-400 bg-amber-950/10'
                    : 'border-[#1E2B3E] border-t-2 border-t-red-400 bg-red-950/10';
                const statusBadgeColor =
                  p.status === 'covered'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : p.status === 'tight'
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                    : 'bg-red-500/15 text-red-300 border-red-500/35';
                return (
                  <div
                    key={p.id}
                    className={`rounded-lg border p-3 flex flex-col justify-between gap-2 ${borderColor}`}
                    title={p.detail}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${statusBadgeColor}`}
                        >
                          {p.statusLabel}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-[#E6EDF5] leading-snug">
                        {p.title}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="text-base font-bold font-mono tabular-nums text-[#E6EDF5]">
                        {p.metricValue}
                      </div>
                      <div className="text-[11px] text-[#8C9DB5] leading-snug line-clamp-2">
                        {p.detail}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </CollapsibleSection>

          {/* Primary Chart: Required Trade Ratio for 1 Clean Kill across all 12 Archetypes */}
          <CollapsibleSection
            title="Benötigter Einsatz für 1 Ziel-Kill (Trade-Faktor)"
            subtitle="Kürzere Balken sind besser: ≤ 1,65× = Stark · ≤ 2,40× = Solide · > 2,40× = Zu teuer / Lücke"
            defaultOpen={true}
            headerActions={
              <div className="hidden sm:flex items-center gap-3 text-[11px] text-[#8C9DB5]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" />
                  Stark
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-400" />
                  Solide
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-red-400" />
                  Lücke
                </span>
              </div>
            }
          >

            {entries.length > 0 ? (
              <div className="h-[340px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    layout="vertical"
                    margin={{ top: 6, right: 24, bottom: 6, left: 10 }}
                  >
                    <CartesianGrid stroke="#1F2A3C" strokeDasharray="3 3" horizontal={false} />
                    <XAxis
                      type="number"
                      domain={[0, 4]}
                      stroke="#8C9DB5"
                      tick={{ fontSize: 11 }}
                      unit="×"
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={215}
                      stroke="#CBD5E1"
                      tick={{ fontSize: 11 }}
                    />
                    <ReferenceLine x={1.65} stroke="#34D399" strokeDasharray="3 3" strokeOpacity={0.5} />
                    <ReferenceLine x={2.4} stroke="#F87171" strokeDasharray="3 3" strokeOpacity={0.5} />
                    <Tooltip
                      cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                      content={({ active, payload }) => {
                        if (!active || !payload || !payload.length) return null;
                        const d = payload[0].payload as (typeof chartData)[number];
                        const isSingle = d.targetModels <= 1;
                        return (
                          <div className="bg-[#0E1522] border border-[#253347] rounded-md p-3 text-xs space-y-1.5 shadow-xl max-w-xs">
                            <div className="font-semibold text-[#E6EDF5]">{d.fullLabel}</div>
                            <div className="text-[11px] text-[#8C9DB5]">
                              Ziel: {d.targetModels} Mod. · {d.targetWounds} W · {d.targetPts} Pkt (Meta{' '}
                              {d.metaPct.toFixed(1)} %)
                            </div>
                            <div className="font-mono tabular-nums space-y-0.5 pt-1 border-t border-[#1F2A3C]">
                              {d.killable ? (
                                <>
                                  <div>
                                    Dein Einsatz:{' '}
                                    <span className="text-amber-300 font-semibold">
                                      {d.committedPts} Pkt ({d.squads} Einheiten)
                                    </span>
                                  </div>
                                  <div>
                                    Trade-Verhältnis:{' '}
                                    <span className="text-[#E6EDF5] font-semibold">
                                      {d.tradeRatio.toFixed(2)}:1 ({d.coverageLabel})
                                    </span>
                                  </div>
                                </>
                              ) : (
                                <div className="text-red-400 font-semibold">
                                  Nicht in 1 Runde killbar (max.{' '}
                                  {isSingle
                                    ? `${d.woundsDone} / ${d.targetWounds} W`
                                    : `${d.modelsDone} / ${d.targetModels} Mod.`}
                                  )
                                </div>
                              )}
                            </div>
                            {d.items.length > 0 && (
                              <div className="pt-1 border-t border-[#1F2A3C] space-y-0.5">
                                <div className="text-[10px] text-[#8C9DB5]">
                                  Optimales Kill-Paket:
                                </div>
                                {d.items.map((it) => (
                                  <div
                                    key={it.uid}
                                    className="text-[11px] text-[#CBD5E1] flex justify-between gap-2"
                                  >
                                    <span className="truncate">
                                      {it.count > 1 ? `${it.count}× ` : ''}
                                      {it.name}
                                    </span>
                                    <span className="font-mono tabular-nums shrink-0 text-[#94A3B8]">
                                      {it.committedPts}P →{' '}
                                      {isSingle
                                        ? `${it.damageWounds.toFixed(1)} W`
                                        : `${it.modelsKilled.toFixed(1)} Mod.`}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="chartRatio" name="Einsatz-Faktor (× Zielwert)" radius={[0, 4, 4, 0]}>
                      {chartData.map((d) => {
                        const color =
                          d.coverageStatus === 'strong'
                            ? '#34D399'
                            : d.coverageStatus === 'solid'
                            ? '#F59E0B'
                            : '#F87171';
                        return <Cell key={d.fullLabel} fill={color} />;
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-[#6E8099]">
                Füge links Einheiten hinzu oder lade eine Turnier-Vorlage, um den optimalen Kill-Einsatz zu berechnen.
              </div>
            )}
          </CollapsibleSection>

          {/* Detail Sub-Tabs */}
          <div className="space-y-3">
            <div className="flex items-center gap-1 bg-[#111827] border border-[#1F2A3C] rounded-lg p-1 w-fit">
              {(
                [
                  ['archetypes', `Kill-Pakete (${archetypes.length} Ziele)`],
                  ['defense', 'Eigene Defensive vs. Meta'],
                  ['units', `Einheiten-Beiträge (${evaluation.unitRows.length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDetailTab(id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    detailTab === id
                      ? 'bg-amber-500 text-[#0B111B] font-semibold'
                      : 'text-[#94A3B8] hover:text-[#E6EDF5]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {detailTab === 'archetypes' && (
              <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#1F2A3C] text-[11px] text-[#8C9DB5] space-y-1">
                  <div>
                    <strong className="text-[#CBD5E1]">Dein Einsatz (1 Kill):</strong> minimal nötige Punkte &amp; Einheiten deiner Liste für 1 kompletten Kill in einer Runde – samt Kostenverhältnis (<strong className="text-[#CBD5E1]">Trade</strong> = deine Punkte ÷ Ziel-Punkte, kleiner ist besser).
                  </div>
                  <div>
                    <strong className="text-[#CBD5E1]">Gesamt-Armee (Max. / Rd.):</strong> wie viele dieser Gegner-Einheiten deine komplette 2000-Pkt-Armee zusammen theoretisch in 1 Runde ausschalten könnte (zeigt deine Reserve gegen Listen mit mehreren Zielen dieses Typs; darunter die zerstörten Gegner-Punkte aus FK/NK).
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                        <th className="py-2.5 px-4">Gegner-Ziel (Profil &amp; Wert)</th>
                        <th
                          className="py-2.5 px-3 text-right"
                          title="Punkte DEINER Liste, die du mindestens committen musst, um 1 Ziel-Einheit in 1 Runde komplett zu zerstören."
                        >
                          Dein Einsatz (1 Kill)
                        </th>
                        <th className="py-2.5 px-3 text-right">Bewertung</th>
                        <th className="py-2.5 px-4">
                          Konkretes Kill-Paket (Deine Einheiten → Schaden am Ziel)
                        </th>
                        <th
                          className="py-2.5 px-3 text-right"
                          title="Theoretische Gesamtkapazität aller deiner Einheiten zusammen: wie viele volle Gegner-Einheiten dieses Typs deine gesamte Armee in 1 Runde vernichten könnte."
                        >
                          Gesamt-Armee (Max.)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A2434] text-xs">
                      {evaluation.archetypeOutputs.map((row) => {
                        const isSingle = row.archetype.models <= 1;
                        return (
                          <tr key={row.archetype.id} className="hover:bg-[#162033]">
                            <td className="py-2.5 px-4">
                              <div className="font-medium text-[#E6EDF5]">
                                {row.archetype.label}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-[#6E8099] mt-0.5">
                                Ziel: {row.targetTotalWounds} W · {Math.round(row.targetTotalPts)}{' '}
                                Pkt · Meta {(row.metaWeight * 100).toFixed(1)} %
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {row.killableInOneTurn ? (
                                <>
                                  <div className="font-semibold text-[#E6EDF5]">
                                    {row.killPackagePts} Pkt
                                  </div>
                                  <div className="text-[10px] text-[#8C9DB5]">
                                    {row.killPackageSquads} Einh. · Trade{' '}
                                    {row.killTradeRatio.toFixed(2)}:1
                                  </div>
                                </>
                              ) : (
                                <>
                                  <div className="font-semibold text-red-400">Kein Kill</div>
                                  <div className="text-[10px] text-[#8C9DB5]">
                                    max.{' '}
                                    {isSingle
                                      ? `${row.killPackageWounds.toFixed(1)} / ${row.targetTotalWounds} W`
                                      : `${row.killPackageModels.toFixed(1)} / ${row.archetype.models} Mod.`}
                                  </div>
                                </>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                              <span
                                className={
                                  row.coverageStatus === 'strong'
                                    ? 'text-emerald-400'
                                    : row.coverageStatus === 'solid'
                                    ? 'text-amber-300'
                                    : 'text-red-400'
                                }
                              >
                                {row.coverageLabel}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-[11px] text-[#CBD5E1]">
                              {row.killPackageItems.length > 0 ? (
                                <div className="space-y-0.5">
                                  {row.killPackageItems.map((it) => (
                                    <div key={it.uid} className="leading-snug">
                                      <span className="text-[#E6EDF5]">
                                        {it.count > 1 ? `${it.count}× ` : ''}
                                        {it.name}
                                      </span>{' '}
                                      <span className="font-mono text-[#8C9DB5]">
                                        ({it.committedPts} Pkt →{' '}
                                        {isSingle
                                          ? `${it.damageWounds.toFixed(1)} W`
                                          : `${it.modelsKilled.toFixed(1)} Mod.`}
                                        )
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-[#6E8099]">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#8C9DB5] whitespace-nowrap">
                              <div className="text-[#CBD5E1]">
                                {row.expectedUnitsWiped.toFixed(1)} Kills / Rd.
                              </div>
                              <div className="text-[10px]">
                                FK {Math.round(row.rangedPtsKilled)} · NK{' '}
                                {Math.round(row.meleePtsKilled)} Ziel-Pkt
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {detailTab === 'defense' && (
              <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                        <th className="py-2.5 px-4">Dein Defensiv-Profil</th>
                        <th className="py-2.5 px-3 text-right">Deine Punkte</th>
                        <th className="py-2.5 px-3 text-right">Listen-Anteil</th>
                        <th className="py-2.5 px-4">Gegnerisches Offensiv-Meta</th>
                        <th className="py-2.5 px-4">Deine Einheiten</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A2434] text-xs">
                      {evaluation.defenseBuckets.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-[#6E8099]">
                            Noch keine Einheiten in der Liste.
                          </td>
                        </tr>
                      ) : (
                        evaluation.defenseBuckets.map((b) => (
                          <tr key={b.archetype.id} className="hover:bg-[#162033]">
                            <td className="py-2.5 px-4 font-medium text-[#E6EDF5]">
                              {b.archetype.label}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-300 font-semibold">
                              {b.ownPts} Pkt
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#E6EDF5]">
                              {(b.ownShare * 100).toFixed(1)} %
                            </td>
                            <td className="py-2.5 px-4 text-[11px] text-[#94A3B8]">
                              {b.metaOffensiveThreatNote}
                            </td>
                            <td className="py-2.5 px-4 text-[11px] text-[#CBD5E1]">
                              {b.units.join(', ')}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {detailTab === 'units' && (
              <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                        <th className="py-2.5 px-4">Einheit</th>
                        <th className="py-2.5 px-3">Rolle</th>
                        <th className="py-2.5 px-3 text-right">Pkt</th>
                        <th className="py-2.5 px-3 text-right">Meta-Eff.</th>
                        <th className="py-2.5 px-3 text-right">vs. T6/Term.</th>
                        <th className="py-2.5 px-3 text-right">vs. T12 Land R.</th>
                        <th className="py-2.5 px-3 text-right">Haltb./Pkt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A2434] text-xs">
                      {evaluation.unitRows.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-[#6E8099]">
                            Noch keine Einheiten in der Liste.
                          </td>
                        </tr>
                      ) : (
                        evaluation.unitRows.map((u) => (
                          <tr key={u.uid} className="hover:bg-[#162033]">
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
                                {u.variantLabel !== 'Standard' ? ` · ${u.variantLabel}` : ''}
                              </div>
                            </td>
                            <td className="py-2 px-3 text-[#94A3B8] whitespace-nowrap">
                              {u.primaryRole}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-[#E6EDF5]">
                              {u.totalPts}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-amber-300 font-semibold">
                              {(u.metaEfficiency * 100).toFixed(1)} %
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                              {u.vsTeqModels.toFixed(1)} Mod.
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                              {u.vsT12Wounds.toFixed(1)} W
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-400">
                              {u.durabilityPerPt.toFixed(2)}×
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
