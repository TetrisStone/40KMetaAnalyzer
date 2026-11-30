import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Minus,
  Plus,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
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
} from '../analytics/listCheck';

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
  onSelectUnit: (
    datasheetId: string,
    unitSize?: number,
    initialWeapons?: WeaponProfile[],
    initialVariantLabel?: string,
    initialLeaderId?: string | null
  ) => void;
}

const STORAGE_PREFIX = '40k_list_check_v1_';

function loadSavedList(factionId: string): DraftListEntry[] {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${factionId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DraftListEntry[]) : [];
  } catch {
    return [];
  }
}

function saveDraftList(factionId: string, entries: DraftListEntry[]) {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${factionId}`, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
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
  onSelectUnit,
}) => {
  const [entries, setEntries] = useState<DraftListEntry[]>(() => loadSavedList(activeFactionId));
  const [ptsLimit, setPtsLimit] = useState<number>(2000);
  const [abilityMode, setAbilityMode] = useState<AbilityMode>('passive');
  const [search, setSearch] = useState<string>('');
  const [detailTab, setDetailTab] = useState<'archetypes' | 'defense' | 'units'>('archetypes');
  const [selectedChapter, setSelectedChapter] = useState<string>(() => {
    if (activeFactionId === 'SM' && initialSubFactions && initialSubFactions.length > 0) {
      const nonCore = initialSubFactions.find((sf) => sf !== 'Adeptus Astartes');
      return nonCore ?? 'Adeptus Astartes';
    }
    return 'ALL';
  });
  const [copiedList, setCopiedList] = useState(false);

  // Sync draft list when active faction changes
  useEffect(() => {
    setEntries(loadSavedList(activeFactionId));
    setSearch('');
  }, [activeFactionId]);

  // Persist draft list to localStorage
  useEffect(() => {
    saveDraftList(activeFactionId, entries);
  }, [activeFactionId, entries]);

  const dsMap = useMemo(() => new Map(allDatasheets.map((d) => [d.id, d])), [allDatasheets]);

  // Available Space Marines chapters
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

  // Filtered catalog datasheets for adding to the list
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

  // Real top-performing tournament lists as one-click templates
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

  // Full mathematical evaluation of the current list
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
        ptsLimit
      ),
    [entries, allDatasheets, archetypes, listUnits, abilityMode, mods, ctx, rules, ptsLimit]
  );

  const handleAddUnit = (ds: DatasheetFull) => {
    const validCosts = [...ds.costs].filter((c) => c.pts > 0).sort((a, b) => a.models - b.models);
    const defaultSize = validCosts[0]?.models ?? ds.costs[0]?.models ?? 1;
    setEntries((prev) => {
      // If an identical standalone entry (same datasheet, size, no leader, no custom variant) exists, increment qty
      const existingIdx = prev.findIndex(
        (e) =>
          e.datasheetId === ds.id &&
          e.unitSize === defaultSize &&
          !e.leaderId &&
          !e.variantLabel
      );
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = { ...next[existingIdx], quantity: Math.min(6, next[existingIdx].quantity + 1) };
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
    const lines: string[] = [];
    lines.push(
      `# 40k Listen-Check: ${factionName}${
        activeFactionId === 'SM' && selectedChapter !== 'ALL' ? ` (${selectedChapter})` : ''
      } – ${evaluation.totalPts} / ${evaluation.ptsLimit} Pkt`
    );
    lines.push(
      `Aktivierungen: ${evaluation.activations} · Modelle: ${evaluation.totalModels} · Wunden: ${evaluation.totalWounds} · OC: ${evaluation.totalOC} · Ø Bewegung: ${evaluation.avgMoveIn.toFixed(1)}"`
    );
    lines.push(
      `Meta-Output/Runde: ${Math.round(evaluation.metaTotalPtsPerTurn)} Pkt (FK ${Math.round(
        evaluation.metaRangedPtsPerTurn
      )} / NK ${Math.round(evaluation.metaMeleePtsPerTurn)}) · Haltbarkeit/Pkt: ${evaluation.avgDurabilityPerPt.toFixed(2)}×`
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
    lines.push('## Output gegen Meta-Archetypen (Pkt / Runde)');
    for (const a of evaluation.archetypeOutputs) {
      lines.push(
        `- ${a.archetype.label}: ${Math.round(a.totalPtsKilled)} Pkt (FK ${Math.round(
          a.rangedPtsKilled
        )} / NK ${Math.round(a.meleePtsKilled)}) · ${a.expectedUnitsWiped.toFixed(1)} Einheiten`
      );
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

  const chartData = useMemo(
    () =>
      evaluation.archetypeOutputs.map((r) => ({
        name: r.archetype.label.replace(/\s*\([^)]*\)/g, ''),
        fullLabel: r.archetype.label,
        metaPct: Number((r.metaWeight * 100).toFixed(1)),
        ranged: Math.round(r.rangedPtsKilled),
        melee: Math.round(r.meleePtsKilled),
        total: Math.round(r.totalPtsKilled),
        modelsKilled: Number(r.expectedModelsKilled.toFixed(1)),
        unitsWiped: Number(r.expectedUnitsWiped.toFixed(2)),
        topContributors: r.topContributors,
      })),
    [evaluation.archetypeOutputs]
  );

  return (
    <div className="space-y-5">
      {/* Top Action & Control Bar */}
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Points limit selector */}
          <div className="flex items-center gap-1 bg-[#0B111B] border border-[#1F2A3C] rounded-md p-0.5">
            {[1000, 2000, 3000].map((lim) => (
              <button
                key={lim}
                type="button"
                onClick={() => setPtsLimit(lim)}
                className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  ptsLimit === lim
                    ? 'bg-amber-500 text-[#0B111B] font-semibold'
                    : 'text-[#94A3B8] hover:text-[#E6EDF5]'
                }`}
              >
                {lim} Pkt
              </button>
            ))}
          </div>

          {/* Abilities mode selector */}
          <div className="flex items-center gap-1 bg-[#0B111B] border border-[#1F2A3C] rounded-md p-0.5">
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
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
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
              className="bg-[#0B111B] border border-[#253347] rounded-md px-2.5 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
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

        <div className="flex flex-wrap items-center gap-2">
          {/* Tournament template loader */}
          {templates.length > 0 && (
            <div className="flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 text-[#8C9DB5] shrink-0" />
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) handleLoadTemplate(e.target.value);
                }}
                aria-label="Turnier-Vorlage laden"
                className="bg-[#0B111B] border border-[#253347] rounded-md px-2.5 py-1.5 text-xs text-[#E6EDF5] max-w-[260px] focus:outline-none focus:border-amber-500"
              >
                <option value="">Turnier-Vorlage laden ({templates.length})…</option>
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
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#253347] bg-[#0B111B] text-[#E6EDF5] hover:border-amber-500/60 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {copiedList ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-amber-400" />}
            <span>{copiedList ? 'Kopiert' : 'Liste kopieren'}</span>
          </button>

          <button
            type="button"
            onClick={() => setEntries([])}
            disabled={entries.length === 0}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#253347] bg-[#0B111B] text-[#94A3B8] hover:text-red-400 hover:border-red-500/40 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Leeren</span>
          </button>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN (5 cols): Roster Builder & Unit Catalog */}
        <div className="xl:col-span-5 space-y-4">
          {/* Active Draft List */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1F2A3C] flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#E6EDF5]">
                  Armeeliste ({factionName})
                </h2>
                <div className="text-xs text-[#8C9DB5] font-mono tabular-nums mt-0.5">
                  {evaluation.activations} Einheiten · {evaluation.totalModels} Modelle · {evaluation.totalWounds} W · {evaluation.totalOC} OC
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

                  // Eligible leaders respecting Space Marines chapter filter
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

                  return (
                    <div key={entry.uid} className="px-4 py-2.5 space-y-2 hover:bg-[#151F31] transition-colors">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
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
                            className="text-xs font-semibold text-[#E6EDF5] hover:text-amber-300 text-left truncate block max-w-full cursor-pointer"
                          >
                            {ds.name}
                          </button>
                          <div className="text-[11px] text-[#8C9DB5] font-mono tabular-nums mt-0.5">
                            {evalRow?.primaryRole ?? 'Einheit'} · Eff.{' '}
                            {((evalRow?.metaEfficiency ?? 0) * 100).toFixed(0)} % · Haltb.{' '}
                            {(evalRow?.durabilityPerPt ?? 0).toFixed(1)}×
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {/* Quantity stepper */}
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
                            <span className="px-2 text-xs font-mono tabular-nums text-[#E6EDF5]">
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

                          <div className="w-16 text-right font-mono tabular-nums text-xs font-semibold text-amber-300">
                            {evalRow?.totalPts ?? 0} Pkt
                          </div>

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

                      {/* Inline options row: Unit Size, Variant, Attached Leader */}
                      <div className="flex flex-wrap items-center gap-2">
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
                            className="bg-[#0B111B] border border-[#253347] rounded px-2 py-1 text-[11px] text-[#CBD5E1] max-w-[180px] focus:outline-none focus:border-amber-500"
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
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Searchable Faction Unit Catalog */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1F2A3C] space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#E6EDF5]">
                  Einheit hinzufügen
                </h3>
                <span className="text-[11px] font-mono tabular-nums text-[#6E8099]">
                  {catalogDatasheets.length} verfügbar
                </span>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6E8099] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Einheit oder Keyword suchen (z. B. Deathwing, Melta, Vehicle)…"
                  className="w-full bg-[#0B111B] border border-[#253347] rounded-md pl-8 pr-3 py-1.5 text-xs text-[#E6EDF5] placeholder-[#54647B] focus:outline-none focus:border-amber-500"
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
                      className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-[#0B111B] border border-[#253347] text-amber-300 hover:bg-amber-500 hover:text-[#0B111B] hover:border-amber-500 transition-colors cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Hinzu</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN (7 cols): Live Meta Evaluation */}
        <div className="xl:col-span-7 space-y-5">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg px-4 py-3">
              <div className="text-[11px] text-[#8C9DB5]">Meta-Output / Runde</div>
              <div className="text-lg font-bold font-mono tabular-nums text-amber-300 mt-0.5">
                {Math.round(evaluation.metaTotalPtsPerTurn)} Pkt
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-0.5">
                FK {Math.round(evaluation.metaRangedPtsPerTurn)} · NK{' '}
                {Math.round(evaluation.metaMeleePtsPerTurn)} ({evaluation.metaEfficiencyPct.toFixed(1)} %)
              </div>
            </div>

            <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg px-4 py-3">
              <div className="text-[11px] text-[#8C9DB5]">Haltbarkeit (Meta-EHP)</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#E6EDF5] mt-0.5">
                {evaluation.avgDurabilityPerPt.toFixed(2)}×
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-0.5">
                {Math.round(evaluation.totalDurabilityEhp)} Pkt EHP gesamt
              </div>
            </div>

            <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg px-4 py-3">
              <div className="text-[11px] text-[#8C9DB5]">Board-Kontrolle</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#E6EDF5] mt-0.5">
                {evaluation.totalOC} OC
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-0.5">
                {evaluation.activations} Aktivierungen · {evaluation.utilityUnitsCount} Utility
              </div>
            </div>

            <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg px-4 py-3">
              <div className="text-[11px] text-[#8C9DB5]">Mobilität &amp; Masse</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#E6EDF5] mt-0.5">
                Ø {evaluation.avgMoveIn.toFixed(1)}"
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-0.5">
                {evaluation.totalWounds} Wunden · {evaluation.totalModels} Modelle
              </div>
            </div>
          </div>

          {/* 5-Pillar Competitive Checklist */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1F2A3C] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                5-Säulen-Check gegen das aktuelle Turnier-Meta
              </h3>
              <span className="text-xs font-mono tabular-nums text-[#8C9DB5]">
                {evaluation.pillars.filter((p) => p.status === 'covered').length} / 5 abgedeckt
              </span>
            </div>
            <div className="divide-y divide-[#1A2434]">
              {evaluation.pillars.map((p) => (
                <div
                  key={p.id}
                  className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-[#E6EDF5]">{p.title}</span>
                      <span className="text-[#54647B]" aria-hidden="true">
                        ·
                      </span>
                      <span
                        className={`font-semibold ${
                          p.status === 'covered'
                            ? 'text-emerald-400'
                            : p.status === 'tight'
                            ? 'text-amber-400'
                            : 'text-red-400'
                        }`}
                      >
                        {p.statusLabel}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#8C9DB5] mt-0.5">{p.detail}</div>
                  </div>
                  <div className="font-mono tabular-nums text-xs font-semibold text-[#CBD5E1] shrink-0">
                    {p.metricValue}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Primary Chart: Army Output vs All 12 Target Archetypes */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#E6EDF5]">
                  Gesamt-Output deiner Liste gegen alle {archetypes.length} Ziel-Archetypen
                </h3>
                <p className="text-xs text-[#8C9DB5] mt-0.5">
                  Erwarteter Schaden in vernichteten Gegner-Punkten pro voller Aktivierung – aufgeschlüsselt nach Fernkampf (FK) und Nahkampf (NK).
                </p>
              </div>
            </div>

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
                      stroke="#8C9DB5"
                      tick={{ fontSize: 11 }}
                      unit=" Pkt"
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={215}
                      stroke="#CBD5E1"
                      tick={{ fontSize: 11 }}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                      content={({ active, payload }) => {
                        if (!active || !payload || !payload.length) return null;
                        const d = payload[0].payload as (typeof chartData)[number];
                        return (
                          <div className="bg-[#0E1522] border border-[#253347] rounded-md p-3 text-xs space-y-1.5 shadow-xl max-w-xs">
                            <div className="font-semibold text-[#E6EDF5]">{d.fullLabel}</div>
                            <div className="text-[11px] text-[#8C9DB5]">
                              Meta-Anteil dieses Ziels: {d.metaPct.toFixed(1)} %
                            </div>
                            <div className="font-mono tabular-nums space-y-0.5 pt-1 border-t border-[#1F2A3C]">
                              <div>
                                Gesamt-Output:{' '}
                                <span className="text-amber-300 font-semibold">{d.total} Pkt</span>
                              </div>
                              <div>
                                Fernkampf: <span className="text-sky-300">{d.ranged} Pkt</span> · Nahkampf:{' '}
                                <span className="text-amber-300">{d.melee} Pkt</span>
                              </div>
                              <div>
                                Vernichtet:{' '}
                                <span className="text-[#E6EDF5]">
                                  {d.unitsWiped.toFixed(1)}× Ziel-Einheit ({d.modelsKilled} Mod.)
                                </span>
                              </div>
                            </div>
                            {d.topContributors.length > 0 && (
                              <div className="pt-1 border-t border-[#1F2A3C] space-y-0.5">
                                <div className="text-[10px] text-[#8C9DB5]">Top-Beiträger:</div>
                                {d.topContributors.map((c) => (
                                  <div key={c.uid} className="text-[11px] text-[#CBD5E1] flex justify-between gap-2">
                                    <span className="truncate">{c.name}</span>
                                    <span className="font-mono tabular-nums shrink-0">
                                      {Math.round(c.ptsKilled)} Pkt
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11, color: '#94A3B8' }} />
                    <Bar dataKey="ranged" stackId="out" name="Fernkampf (Pkt)" fill="#38BDF8" />
                    <Bar
                      dataKey="melee"
                      stackId="out"
                      name="Nahkampf (Pkt)"
                      fill="#F59E0B"
                      radius={[0, 4, 4, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-[#6E8099]">
                Füge links Einheiten hinzu oder lade eine Turnier-Vorlage, um das Output-Profil zu berechnen.
              </div>
            )}
          </div>

          {/* Detail Sub-Tabs */}
          <div className="space-y-3">
            <div className="flex items-center gap-1 bg-[#111827] border border-[#1F2A3C] rounded-lg p-1 w-fit">
              {(
                [
                  ['archetypes', `12 Ziel-Archetypen`],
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
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                        <th className="py-2.5 px-4">Ziel-Archetyp</th>
                        <th className="py-2.5 px-3 text-right">Meta</th>
                        <th className="py-2.5 px-3 text-right">FK / NK (Pkt)</th>
                        <th className="py-2.5 px-3 text-right">Vernichtet</th>
                        <th className="py-2.5 px-3 text-right">Deckung</th>
                        <th className="py-2.5 px-4">Stärkste Einheiten deiner Liste</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A2434] text-xs">
                      {evaluation.archetypeOutputs.map((row) => (
                        <tr key={row.archetype.id} className="hover:bg-[#162033]">
                          <td className="py-2 px-4">
                            <div className="font-medium text-[#E6EDF5]">
                              {row.archetype.label}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#8C9DB5]">
                            {(row.metaWeight * 100).toFixed(1)} %
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <span className="font-semibold text-[#E6EDF5]">
                              {Math.round(row.totalPtsKilled)}
                            </span>
                            <div className="text-[10px] text-[#8C9DB5]">
                              <span className="text-sky-300">{Math.round(row.rangedPtsKilled)}</span>
                              {' / '}
                              <span className="text-amber-300">{Math.round(row.meleePtsKilled)}</span>
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap">
                            {row.expectedUnitsWiped.toFixed(1)}× Einh.
                            <div className="text-[10px] text-[#6E8099]">
                              {row.expectedModelsKilled.toFixed(1)} Mod.
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right font-medium whitespace-nowrap">
                            <span
                              className={
                                row.coverageStatus === 'strong'
                                  ? 'text-emerald-400'
                                  : row.coverageStatus === 'solid'
                                  ? 'text-amber-300'
                                  : 'text-red-400'
                              }
                            >
                              {row.coverageStatus === 'strong'
                                ? 'Stark'
                                : row.coverageStatus === 'solid'
                                ? 'Solide'
                                : 'Lücke'}
                            </span>
                          </td>
                          <td className="py-2 px-4 text-[11px] text-[#CBD5E1]">
                            {row.topContributors.length > 0
                              ? row.topContributors
                                  .map((c) => `${c.name} (${Math.round(c.ptsKilled)})`)
                                  .join(', ')
                              : '—'}
                          </td>
                        </tr>
                      ))}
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
                        <th className="py-2.5 px-3 text-right">Punkte</th>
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
                        <th className="py-2.5 px-3 text-right">vs. T12</th>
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
                              {Math.round(u.vsTeqPts)} Pkt
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                              {Math.round(u.vsT12Pts)} Pkt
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
