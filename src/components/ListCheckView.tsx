import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  Download,
  Minus,
  Plus,
  Scale,
  Search,
  SlidersHorizontal,
  Swords,
  Trash2,
  Trophy,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CombatContext, Modifiers, WeaponProfile } from '../engine/crunch';
import { ForceDisposition, RulesConfig } from '../engine/rules';
import {
  ArmyList,
  DatasheetFull,
  Detachment,
  Faction,
  ListAttachment,
  ListUnit,
  NameAlias,
  TargetArchetype,
  TournamentEvent,
  TournamentGame,
  TournamentParticipant,
} from '../types/domain';
import {
  AbilityMode,
  generateLoadoutVariants,
  getActiveAbilityEffects,
  getDatasheetBasePts,
  getDatasheetSubFaction,
} from '../analytics/mathhammer';
import { formatInvShort, formatInvTooltip } from '../lib/invFormat';
import { SearchableUnitSelect } from './SearchableUnitSelect';
import {
  buildTournamentTemplates,
  computeTournamentFieldComparison,
  DraftListEntry,
  evaluateArmyList,
  ListCheckPhaseMode,
} from '../analytics/listCheck';
import { parseWarhammerAppList } from '../analytics/armyListParser';
import {
  ADVISOR_ROLES,
  AdvisorRoleId,
  buildCatalogAdvisorIndex,
  getRoleRecommendations,
  mapPillarToAdvisorRole,
} from '../analytics/listAdvisor';
import { usePersistedState } from '../lib/viewStateStore';
import { matchUnitSearch } from '../lib/unitSearch';
import { countUnitBuffs, getUnitBuffChips } from '../engine/unitBuffs';
import { ChartContainer } from './ChartContainer';
import { CollapsibleSection } from './CollapsibleSection';
import { ListComparePanel } from './ListComparePanel';
import { UnitBuffModal } from './UnitBuffModal';

export interface ImportParsedListPayload {
  factionId: string | null;
  entries: DraftListEntry[];
  append: boolean;
  disposition?: ForceDisposition | '';
}

interface ListCheckViewProps {
  activeFactionId: string;
  factionName: string;
  factions: Faction[];
  detachments: Detachment[];
  nameAliases: NameAlias[];
  factionDatasheets: DatasheetFull[];
  allDatasheets: DatasheetFull[];
  archetypes: TargetArchetype[];
  events: TournamentEvent[];
  participants: TournamentParticipant[];
  lists: ArmyList[];
  listUnits: ListUnit[];
  listAttachments: ListAttachment[];
  games: TournamentGame[];
  mods: Modifiers;
  ctx: CombatContext;
  rules: RulesConfig;
  initialSubFactions?: string[];
  sourceEventId?: string | null;
  entries: DraftListEntry[];
  onChangeEntries: React.Dispatch<React.SetStateAction<DraftListEntry[]>>;
  onImportParsedList?: (payload: ImportParsedListPayload) => void;
  /** Öffnet die aktuelle Liste auf dem virtuellen Schlachtfeld. */
  onOpenBattle: () => void;
  onDispositionDetected: (disposition: ForceDisposition | '') => void;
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
  factions,
  detachments,
  nameAliases,
  factionDatasheets,
  allDatasheets,
  archetypes,
  events,
  participants,
  lists,
  listUnits,
  listAttachments,
  games,
  mods,
  ctx,
  rules,
  initialSubFactions,
  sourceEventId,
  entries,
  onChangeEntries,
  onImportParsedList,
  onOpenBattle,
  onDispositionDetected,
  onSelectUnit,
}) => {
  const setEntries = onChangeEntries;
  const [ptsLimit, setPtsLimit] = usePersistedState<number>('listcheck.ptsLimit', 2000);
  const [abilityMode, setAbilityMode] = usePersistedState<AbilityMode>(
    'listcheck.abilityMode',
    'passive'
  );
  const [phaseMode, setPhaseMode] = usePersistedState<ListCheckPhaseMode>(
    'listcheck.phaseMode',
    'both'
  );
  const [showOptionsBar, setShowOptionsBar] = usePersistedState<boolean>(
    'listcheck.showOptionsBar',
    false
  );
  const [mobileView, setMobileView] = usePersistedState<'builder' | 'analysis'>(
    'listcheck.mobileView',
    'builder'
  );
  const [search, setSearch] = usePersistedState<string>('listcheck.search', '');
  const [advisorRole, setAdvisorRole] = usePersistedState<AdvisorRoleId>(
    'listcheck.advisorRole',
    () => (activeFactionId === 'ALL' ? 'all' : 'gap')
  );
  const [onlyFitsBudget, setOnlyFitsBudget] = usePersistedState<boolean>(
    'listcheck.onlyFitsBudget',
    false
  );
  const [onlyTopRecs, setOnlyTopRecs] = usePersistedState<boolean>(
    'listcheck.onlyTopRecs',
    false
  );
  const advisorSectionRef = useRef<HTMLDivElement | null>(null);
  const [expandedRosterUids, setExpandedRosterUids] = useState<Set<string>>(() => new Set());
  const [detailTab, setDetailTab] = usePersistedState<
    'archetypes' | 'field' | 'defense' | 'units'
  >('listcheck.detailTab', 'archetypes');
  const [benchmarkEventIds, setBenchmarkEventIds] = usePersistedState<string[]>(
    'listcheck.benchmarkEventIds.v1',
    []
  );
  const [showBenchmarkPicker, setShowBenchmarkPicker] = useState(false);
  const [benchmarkSearch, setBenchmarkSearch] = useState('');
  const [fieldVerdictFilter, setFieldVerdictFilter] = useState<
    'all' | 'favorable' | 'even' | 'tough'
  >('all');
  const benchmarkPickerRef = useRef<HTMLDivElement | null>(null);
  const [selectedChapter, setSelectedChapter] = usePersistedState<string>(
    'listcheck.selectedChapter',
    () => {
      if (activeFactionId === 'SM' && initialSubFactions && initialSubFactions.length > 0) {
        const nonCore = initialSubFactions.find((sf) => sf !== 'Adeptus Astartes');
        return nonCore ?? 'Adeptus Astartes';
      }
      return 'ALL';
    }
  );
  const [copiedList, setCopiedList] = useState(false);
  const [buffPickerEntryUid, setBuffPickerEntryUid] = useState<string | null>(null);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [clipboardHint, setClipboardHint] = useState<string | null>(null);
  const [analysisMode, setAnalysisMode] = useState<'overview' | 'compare'>('overview');
  const [compareEventId, setCompareEventId] = usePersistedState<string>(
    'listcheck.compareEventId.v1',
    ''
  );
  const [compareListId, setCompareListId] = usePersistedState<string>(
    'listcheck.compareListId.v1',
    ''
  );

  useEffect(() => {
    if (!showBenchmarkPicker) return;
    const onPointerDown = (e: MouseEvent) => {
      if (benchmarkPickerRef.current && !benchmarkPickerRef.current.contains(e.target as Node)) {
        setShowBenchmarkPicker(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowBenchmarkPicker(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showBenchmarkPicker]);

  useEffect(() => {
    if (!showPasteModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPasteModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showPasteModal]);

  const parsedPreview = useMemo(() => {
    if (!pasteText.trim()) return null;
    return parseWarhammerAppList(pasteText, allDatasheets, factions, nameAliases);
  }, [pasteText, allDatasheets, factions, nameAliases]);

  const handleReadClipboard = async () => {
    setClipboardHint(null);
    try {
      if (!navigator.clipboard?.readText) {
        setClipboardHint('Zwischenablage-Zugriff nicht verfügbar — bitte einfach mit Strg+V / Cmd+V einfügen.');
        return;
      }
      const txt = await navigator.clipboard.readText();
      if (!txt.trim()) {
        setClipboardHint('Die Zwischenablage ist leer.');
        return;
      }
      setPasteText(txt);
    } catch {
      setClipboardHint('Browser blockiert automatisches Auslesen — bitte direkt ins Feld mit Strg+V / Cmd+V einfügen.');
    }
  };

  const handleApplyParsedList = (append: boolean) => {
    if (!parsedPreview || parsedPreview.entries.length === 0) return;

    if (parsedPreview.detectedPtsLimit) {
      setPtsLimit(parsedPreview.detectedPtsLimit);
    }
    if (parsedPreview.detectedFactionId === 'SM' && parsedPreview.detectedSubFaction) {
      setSelectedChapter(parsedPreview.detectedSubFaction);
    }

    if (onImportParsedList) {
      onImportParsedList({
        factionId: parsedPreview.detectedFactionId,
        entries: parsedPreview.entries,
        append,
        disposition: parsedPreview.detectedDisposition,
      });
    } else {
      setEntries((prev) => (append ? [...prev, ...parsedPreview.entries] : parsedPreview.entries));
    }

    setExpandedRosterUids(new Set());
    setShowPasteModal(false);
    setPasteText('');
    setClipboardHint(null);
  };

  const prevFactionRef = useRef<string>(activeFactionId);
  useEffect(() => {
    if (prevFactionRef.current === activeFactionId) return;
    prevFactionRef.current = activeFactionId;
    setSearch('');
    setExpandedRosterUids(new Set());
    setAdvisorRole(activeFactionId === 'ALL' ? 'all' : 'gap');
    setOnlyFitsBudget(false);
    setOnlyTopRecs(false);
  }, [activeFactionId, setSearch, setAdvisorRole, setOnlyFitsBudget, setOnlyTopRecs]);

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

  const catalogMatchResults = useMemo(() => {
    const q = search.trim();
    const list: Array<{
      ds: DatasheetFull;
      score: number;
      matchedByKeywordOnly: boolean;
      passesChapter: boolean;
    }> = [];
    for (const ds of factionDatasheets) {
      const m = matchUnitSearch(q, ds.name, ds.keywords);
      if (!m.matched) continue;
      const passesChapter = !allowedSubFactions
        ? true
        : allowedSubFactions.includes(getDatasheetSubFaction(ds));
      list.push({
        ds,
        score: m.score,
        matchedByKeywordOnly: m.matchedByKeywordOnly,
        passesChapter,
      });
    }
    list.sort((a, b) => {
      if (q && b.score !== a.score) return b.score - a.score;
      return a.ds.name.localeCompare(b.ds.name);
    });
    return list;
  }, [factionDatasheets, allowedSubFactions, search]);

  const catalogDatasheets = useMemo(
    () => catalogMatchResults.filter((r) => r.passesChapter),
    [catalogMatchResults]
  );

  const hiddenByChapterMatches = useMemo(
    () => catalogMatchResults.filter((r) => !r.passesChapter),
    [catalogMatchResults]
  );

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

  const benchmarkEventOptions = useMemo(() => {
    const listCountByEvent = new Map<string, number>();
    const parsedListIds = new Set(listUnits.map((lu) => lu.list_id));
    for (const l of lists) {
      if (!parsedListIds.has(l.id)) continue;
      listCountByEvent.set(l.event_id, (listCountByEvent.get(l.event_id) ?? 0) + 1);
    }
    return [...events]
      .filter((ev) => (listCountByEvent.get(ev.id) ?? 0) > 0)
      .sort((a, b) => b.start_date.localeCompare(a.start_date) || b.players - a.players)
      .map((ev) => ({
        id: ev.id,
        name: ev.name.trim(),
        date: ev.start_date,
        country: ev.city ? `${ev.country} · ${ev.city}` : ev.country,
        players: ev.players,
        parsedLists: listCountByEvent.get(ev.id) ?? 0,
      }));
  }, [events, lists, listUnits]);

  // Keep only event IDs that still exist in current snapshot
  const activeBenchmarkEventIds = useMemo(() => {
    if (benchmarkEventIds.length === 0) return [];
    const validIds = new Set(benchmarkEventOptions.map((o) => o.id));
    return benchmarkEventIds.filter((id) => validIds.has(id));
  }, [benchmarkEventIds, benchmarkEventOptions]);

  const benchmarkScopedInput = useMemo(() => {
    if (activeBenchmarkEventIds.length === 0) return undefined;
    const evSet = new Set(activeBenchmarkEventIds);
    const scopedListIds = new Set(
      lists.filter((l) => evSet.has(l.event_id)).map((l) => l.id)
    );
    const scopedListUnits = listUnits.filter((lu) => scopedListIds.has(lu.list_id));
    return {
      isCustomTournament: true,
      scopedListUnits,
      scopedListsCount: scopedListIds.size,
    };
  }, [activeBenchmarkEventIds, lists, listUnits]);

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
        phaseMode,
        benchmarkScopedInput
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
      benchmarkScopedInput,
    ]
  );

  const benchmarkComparison = useMemo(
    () =>
      computeTournamentFieldComparison(
        evaluation,
        activeBenchmarkEventIds,
        events,
        participants,
        lists,
        listUnits,
        factions,
        allDatasheets,
        archetypes
      ),
    [
      evaluation,
      activeBenchmarkEventIds,
      events,
      participants,
      lists,
      listUnits,
      factions,
      allDatasheets,
      archetypes,
    ]
  );

  // If user switches back to Gesamt-Meta while viewing the 'field' tab, return to 'archetypes'
  useEffect(() => {
    if (!benchmarkComparison.isCustomTournament && detailTab === 'field') {
      setDetailTab('archetypes');
    }
  }, [benchmarkComparison.isCustomTournament, detailTab, setDetailTab]);

  const remainingPts = Math.max(0, ptsLimit - evaluation.totalPts);
  const activeBudgetCap =
    onlyFitsBudget && remainingPts > 0 && remainingPts < ptsLimit ? remainingPts : undefined;

  // Memoized faction catalog advisor snapshots (built only when a role recommendation tab is active)
  const advisorIndex = useMemo(() => {
    if (advisorRole === 'all') return [];
    return buildCatalogAdvisorIndex(
      activeFactionId,
      factionDatasheets,
      allDatasheets,
      archetypes,
      lists,
      listUnits,
      allowedSubFactions,
      abilityMode,
      phaseMode,
      mods,
      ctx,
      rules
    );
  }, [
    advisorRole,
    activeFactionId,
    factionDatasheets,
    allDatasheets,
    archetypes,
    lists,
    listUnits,
    allowedSubFactions,
    abilityMode,
    phaseMode,
    mods,
    ctx,
    rules,
  ]);

  const roleRecommendations = useMemo(() => {
    if (advisorRole === 'all') return [];
    const q = search.trim();
    const raw = getRoleRecommendations(
      advisorIndex,
      advisorRole,
      evaluation,
      entries,
      activeBudgetCap
    );
    const searched = q
      ? raw
          .map((r) => ({
            rec: r,
            m: matchUnitSearch(q, r.datasheet.name, r.datasheet.keywords, r.reasons),
          }))
          .filter((x) => x.m.matched)
          .sort((a, b) => b.m.score - a.m.score || b.rec.score - a.rec.score)
          .map((x) => x.rec)
      : raw;
    if (!onlyTopRecs) return searched;
    const tops = searched.filter((r) => r.tier === 'top' || r.tier === 'strong');
    return tops.length > 0 ? tops.slice(0, 12) : searched.slice(0, 8);
  }, [advisorRole, advisorIndex, evaluation, entries, activeBudgetCap, search, onlyTopRecs]);

  const filteredCatalogDatasheets = useMemo(() => {
    if (activeBudgetCap === undefined) return catalogDatasheets;
    return catalogDatasheets.filter((r) => getDatasheetBasePts(r.ds) <= activeBudgetCap);
  }, [catalogDatasheets, activeBudgetCap]);

  const hiddenByBudgetMatches = useMemo(() => {
    if (activeBudgetCap === undefined) return [];
    return catalogDatasheets.filter((r) => getDatasheetBasePts(r.ds) > activeBudgetCap);
  }, [catalogDatasheets, activeBudgetCap]);

  const entryCountByDsId = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of entries) {
      map.set(e.datasheetId, (map.get(e.datasheetId) ?? 0) + e.quantity);
    }
    return map;
  }, [entries]);

  const activeRoleMeta =
    ADVISOR_ROLES.find((r) => r.id === advisorRole) ?? ADVISOR_ROLES[0];

  const handleJumpToPillarRole = (
    pillarId: (typeof evaluation.pillars)[number]['id']
  ) => {
    const targetRole = mapPillarToAdvisorRole(pillarId);
    setAdvisorRole(targetRole);
    setSearch('');
    setMobileView('builder');
    window.setTimeout(() => {
      advisorSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
  };

  const handleOpenCompare = (eventId?: string, listId?: string) => {
    if (eventId) {
      setCompareEventId(eventId);
    } else if (!compareEventId) {
      const fallbackEv = activeBenchmarkEventIds[0] || sourceEventId || benchmarkEventOptions[0]?.id || '';
      if (fallbackEv) setCompareEventId(fallbackEv);
    }
    if (listId !== undefined) {
      setCompareListId(listId);
    }
    setAnalysisMode('compare');
    setMobileView('analysis');
  };

  const handleAddUnit = (ds: DatasheetFull, preferredSize?: number) => {
    const validCosts = [...ds.costs].filter((c) => c.pts > 0).sort((a, b) => a.models - b.models);
    const defaultSize =
      preferredSize && validCosts.some((c) => c.models === preferredSize)
        ? preferredSize
        : validCosts[0]?.models ?? ds.costs[0]?.models ?? 1;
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

  // Attaches a standalone Character entry from the roster to an unled Bodyguard entry
  // (splitting off 1 squad if bodyguard quantity > 1 and consuming 1 copy of the Character).
  const handleAttachExistingLeader = (leaderEntryUid: string, targetBodyguardUid: string) => {
    setEntries((prev) => {
      const ldEntry = prev.find((e) => e.uid === leaderEntryUid);
      const bgEntry = prev.find((e) => e.uid === targetBodyguardUid);
      if (!ldEntry || !bgEntry || ldEntry.uid === bgEntry.uid) return prev;

      const next: DraftListEntry[] = [];
      for (const e of prev) {
        if (e.uid === leaderEntryUid) {
          if (e.quantity > 1) {
            next.push({ ...e, quantity: e.quantity - 1 });
          }
          continue;
        }
        if (e.uid === targetBodyguardUid) {
          if (e.quantity > 1) {
            next.push({ ...e, quantity: e.quantity - 1 });
            next.push({
              ...e,
              uid: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              quantity: 1,
              leaderId: ldEntry.datasheetId,
            });
          } else {
            next.push({ ...e, leaderId: ldEntry.datasheetId });
          }
          continue;
        }
        next.push(e);
      }
      return next;
    });
  };

  // Sets or clears a Leader on a Bodyguard entry; if that Leader already exists standalone in the roster,
  // automatically merges/consumes 1 copy so points & activations never double-count.
  const handleSetLeaderOnBodyguard = (bodyguardUid: string, nextLeaderId: string | null) => {
    setEntries((prev) => {
      const target = prev.find((e) => e.uid === bodyguardUid);
      if (!target) return prev;
      if (!nextLeaderId) {
        return prev.map((e) => (e.uid === bodyguardUid ? { ...e, leaderId: null } : e));
      }
      const standaloneIdx = prev.findIndex(
        (e) => e.uid !== bodyguardUid && !e.leaderId && e.datasheetId === nextLeaderId
      );
      if (standaloneIdx < 0) {
        return prev.map((e) => (e.uid === bodyguardUid ? { ...e, leaderId: nextLeaderId } : e));
      }
      const next: DraftListEntry[] = [];
      for (let i = 0; i < prev.length; i++) {
        const e = prev[i];
        if (i === standaloneIdx) {
          if (e.quantity > 1) {
            next.push({ ...e, quantity: e.quantity - 1 });
          }
          continue;
        }
        if (e.uid === bodyguardUid) {
          if (e.quantity > 1) {
            next.push({ ...e, quantity: e.quantity - 1 });
            next.push({
              ...e,
              uid: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              quantity: 1,
              leaderId: nextLeaderId,
            });
          } else {
            next.push({ ...e, leaderId: nextLeaderId });
          }
          continue;
        }
        next.push(e);
      }
      return next;
    });
  };

  const handleRemoveEntry = (uid: string) => {
    setEntries((prev) => prev.filter((e) => e.uid !== uid));
  };

  const handleLoadTemplate = (listId: string) => {
    const tpl = templates.find((t) => t.listId === listId);
    if (!tpl) return;
    setEntries(tpl.entries);
    onDispositionDetected(lists.find((l) => l.id === listId)?.disposition ?? '');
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
      const buffStr = u.activeBuffChips.length > 0 ? ` {Buffs: ${u.activeBuffChips.join(', ')}}` : '';
      lines.push(
        `- ${qtyStr}${u.name} (${u.unitSize} Mod.)${varStr}${ldStr}${buffStr} — ${u.totalPts} Pkt (${u.primaryRole})`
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
          globalMetaPct: Number((r.globalMetaWeight * 100).toFixed(1)),
          listSharePct: Math.round(r.benchmarkListShare * 100),
          isRare: r.isRareInBenchmark,
          targetPts: Math.round(r.targetTotalPts),
          targetWounds: r.targetTotalWounds,
          targetModels: r.archetype.models,
          killable: r.killableInOneTurn,
          committedPts: r.killPackagePts,
          squads: r.killPackageSquads,
          tradeRatio: Number(r.killTradeRatio.toFixed(2)),
          pkgEhp: Math.round(r.killPackageEhp),
          pkgDurPerPt: Number(r.killPackageDurPerPt.toFixed(2)),
          isDurableOverkill: r.isDurableOverkill,
          chartRatio: cappedRatio,
          coverageStatus: r.coverageStatus,
          effectiveCoverageStatus: r.effectiveCoverageStatus,
          coverageLabel: r.coverageLabel,
          items: r.killPackageItems,
          woundsDone: Number(r.killPackageWounds.toFixed(1)),
          modelsDone: Number(r.killPackageModels.toFixed(1)),
        };
      }),
    [evaluation.archetypeOutputs]
  );

  const filteredBenchmarkEvents = useMemo(() => {
    const q = benchmarkSearch.trim().toLowerCase();
    if (!q) return benchmarkEventOptions;
    return benchmarkEventOptions.filter(
      (ev) =>
        ev.name.toLowerCase().includes(q) ||
        ev.date.includes(q) ||
        ev.country.toLowerCase().includes(q)
    );
  }, [benchmarkEventOptions, benchmarkSearch]);

  const sourceEventOption = useMemo(
    () => (sourceEventId ? benchmarkEventOptions.find((e) => e.id === sourceEventId) ?? null : null),
    [sourceEventId, benchmarkEventOptions]
  );

  const toggleBenchmarkEvent = (evId: string) => {
    setBenchmarkEventIds((prev) =>
      prev.includes(evId) ? prev.filter((id) => id !== evId) : [...prev, evId]
    );
  };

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
                {activeFactionId === 'SM' && selectedChapter !== 'ALL'
                  ? ` · ${selectedChapter === 'Adeptus Astartes' ? 'Nur Codex' : selectedChapter}`
                  : ''}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#8C9DB5] transition-transform ${
                  showOptionsBar ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenBattle}
              disabled={entries.length === 0}
              title="Diese Liste auf einer offiziellen Turnierkarte ausprobieren"
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0A0F1A] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Swords className="w-3.5 h-3.5" />
              <span>Battle Test</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setClipboardHint(null);
                setShowPasteModal(true);
              }}
              title="Armeeliste aus der Warhammer 40K App als Text einfügen & automatisch erkennen"
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-500/60 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 hover:border-amber-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ClipboardPaste className="w-3.5 h-3.5 text-amber-300" />
              <span>Liste einfügen</span>
            </button>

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

        {/* Benchmark Scope Row: Check against Global Meta OR any chosen Tournament(s) */}
        {benchmarkEventOptions.length > 0 && (
          <div className="pt-2.5 border-t border-[#1A2434] flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6E8099] shrink-0">
              <Trophy className="w-3.5 h-3.5 text-amber-400/90" />
              Prüfen gegen:
            </span>

            <button
              type="button"
              onClick={() => setBenchmarkEventIds([])}
              className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                activeBenchmarkEventIds.length === 0
                  ? 'bg-amber-500 text-[#0A0F1A] border-amber-400 font-semibold'
                  : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B]'
              }`}
            >
              Gesamt-Meta ({benchmarkEventOptions.length} Turniere)
            </button>

            <div ref={benchmarkPickerRef} className="relative">
              <button
                type="button"
                onClick={() => setShowBenchmarkPicker((prev) => !prev)}
                aria-expanded={showBenchmarkPicker}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer max-w-[300px] ${
                  activeBenchmarkEventIds.length > 0
                    ? 'bg-sky-500/15 border-sky-400/60 text-sky-200 font-semibold'
                    : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B]'
                }`}
              >
                <span className="truncate">
                  {activeBenchmarkEventIds.length === 0
                    ? 'Turnier(e) wählen…'
                    : activeBenchmarkEventIds.length === 1
                    ? `Turnier: ${benchmarkComparison.label}`
                    : `${activeBenchmarkEventIds.length} Turniere ausgewählt`}
                </span>
                {activeBenchmarkEventIds.length > 0 ? (
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label="Zurück auf Gesamt-Meta"
                    onClick={(e) => {
                      e.stopPropagation();
                      setBenchmarkEventIds([]);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.stopPropagation();
                        setBenchmarkEventIds([]);
                      }
                    }}
                    className="ml-0.5 p-0.5 rounded hover:bg-sky-500/25 text-sky-300"
                  >
                    <X className="w-3 h-3" />
                  </span>
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[#6E8099] shrink-0" />
                )}
              </button>

              {showBenchmarkPicker && (
                <div className="absolute left-0 z-40 mt-1.5 w-80 max-w-[90vw] rounded-xl bg-[#0D1422] border border-[#253347] shadow-2xl overflow-hidden">
                  <div className="p-2 border-b border-[#1E2B3E] flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-[#6E8099] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={benchmarkSearch}
                        onChange={(e) => setBenchmarkSearch(e.target.value)}
                        placeholder="Turnier suchen (Name, Datum)…"
                        autoFocus
                        className="w-full bg-[#0A0F1A] border border-[#253347] rounded-md pl-7 pr-6 py-1 text-xs text-[#E6EDF5] placeholder:text-[#5B6E87] focus:outline-none focus:border-amber-500"
                      />
                      {benchmarkSearch && (
                        <button
                          type="button"
                          onClick={() => setBenchmarkSearch('')}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#6E8099] hover:text-[#E6EDF5] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    {activeBenchmarkEventIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setBenchmarkEventIds([])}
                        className="px-2 py-1 text-[11px] text-amber-300 hover:text-amber-200 whitespace-nowrap cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <div className="max-h-72 overflow-y-auto p-1 space-y-0.5">
                    {filteredBenchmarkEvents.length === 0 ? (
                      <div className="px-3 py-4 text-xs text-center text-[#6E8099]">
                        Kein passendes Turnier gefunden
                      </div>
                    ) : (
                      filteredBenchmarkEvents.map((ev) => {
                        const checked = activeBenchmarkEventIds.includes(ev.id);
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => toggleBenchmarkEvent(ev.id)}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                              checked
                                ? 'bg-sky-500/15 text-sky-200'
                                : 'text-[#CBD5E1] hover:bg-[#141F33]'
                            }`}
                          >
                            <span className="flex items-start gap-2 min-w-0">
                              <span
                                className={`mt-0.5 w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${
                                  checked
                                    ? 'bg-sky-400 border-sky-400 text-[#0A0F1A]'
                                    : 'border-[#334663] bg-[#0A0F1A]'
                                }`}
                              >
                                {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                              </span>
                              <span className="min-w-0">
                                <span className="block truncate font-medium">{ev.name}</span>
                                <span className="block truncate text-[10px] text-[#6E8099] font-mono">
                                  {ev.date} · {ev.country} · {ev.players} Sp.
                                </span>
                              </span>
                            </span>
                            <span className="font-mono text-[10px] text-[#7D8FA8] tabular-nums shrink-0">
                              {ev.parsedLists} L
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {sourceEventOption &&
              !(
                activeBenchmarkEventIds.length === 1 &&
                activeBenchmarkEventIds[0] === sourceEventOption.id
              ) && (
                <button
                  type="button"
                  onClick={() => setBenchmarkEventIds([sourceEventOption.id])}
                  title="Liste direkt gegen das Turnier prüfen, in dem sie gespielt wurde"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg bg-amber-500/10 border border-amber-500/35 text-amber-200 hover:bg-amber-500/20 transition-colors cursor-pointer max-w-[260px]"
                >
                  <span className="truncate">
                    Ursprungs-Turnier: {sourceEventOption.name}
                  </span>
                </button>
              )}

            <button
              type="button"
              onClick={() =>
                analysisMode === 'compare'
                  ? setAnalysisMode('overview')
                  : handleOpenCompare()
              }
              title="Deine Liste direkt 1:1 mit einer einzelnen Turnierliste (6 Säulen, Hammer & Anvil, Matchup) vergleichen"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                analysisMode === 'compare'
                  ? 'bg-indigo-500/20 border-indigo-400 text-indigo-100 font-semibold'
                  : 'bg-[#0A0F1A] border-indigo-500/40 text-indigo-200 hover:bg-indigo-500/15 hover:border-indigo-400'
              }`}
            >
              <Scale className="w-3.5 h-3.5 text-indigo-300" />
              <span>1:1 Listenvergleich</span>
            </button>

            {activeBenchmarkEventIds.length > 0 && (
              <span className="text-[11px] font-mono text-[#7D8FA8] ml-auto">
                {benchmarkComparison.listsCount} Listen im Vergleichsfeld
              </span>
            )}
          </div>
        )}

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
          Auswertung ({coveredPillarsCount}/{evaluation.pillars.length} Säulen)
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
                  const attachedLeaderBuffs = attachedLeader
                    ? Array.from(
                        new Set(
                          getActiveAbilityEffects(attachedLeader, abilityMode)
                            .filter((ef) => ef.scope === 'unit' && ef.summary)
                            .map((ef) => ef.summary)
                        )
                      )
                    : [];
                  const eligibleBodyguardsInRoster = !entry.leaderId
                    ? entries
                        .filter((other) => {
                          if (other.uid === entry.uid || other.leaderId) return false;
                          const otherDs = dsMap.get(other.datasheetId);
                          return Boolean(otherDs?.leaderIds.includes(ds.id));
                        })
                        .map((other) => ({
                          uid: other.uid,
                          name: dsMap.get(other.datasheetId)?.name ?? other.datasheetId,
                          unitSize: other.unitSize,
                        }))
                    : [];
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
                              <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.2 rounded bg-violet-500/15 border border-violet-500/35 text-violet-200 max-w-[160px]">
                                <span className="truncate">+ {attachedLeader.name}</span>
                                <button
                                  type="button"
                                  onClick={() => handleSetLeaderOnBodyguard(entry.uid, null)}
                                  title="Leader entfernen"
                                  className="text-violet-300/80 hover:text-white cursor-pointer shrink-0"
                                >
                                  <X className="w-2.5 h-2.5" />
                                </button>
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#8C9DB5] font-mono tabular-nums mt-0.5">
                            {evalRow?.primaryRole ?? 'Einheit'} · Eff.{' '}
                            {((evalRow?.metaEfficiency ?? 0) * 100).toFixed(0)} % · Haltb.{' '}
                            {(evalRow?.durabilityPerPt ?? 0).toFixed(1)}×
                          </div>
                          {attachedLeaderBuffs.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {attachedLeaderBuffs.map((lbl) => (
                                <span
                                  key={lbl}
                                  title={`Automatischer Leader-Buff von ${attachedLeader?.name}`}
                                  className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.2 rounded bg-violet-500/15 border border-violet-400/35 text-violet-200"
                                >
                                  ★ {lbl}
                                </span>
                              ))}
                            </div>
                          )}
                          {eligibleBodyguardsInRoster.length > 0 && (
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <UserPlus className="w-3 h-3 text-violet-300 shrink-0" />
                              <select
                                value=""
                                onChange={(e) => {
                                  if (e.target.value) {
                                    handleAttachExistingLeader(entry.uid, e.target.value);
                                  }
                                }}
                                aria-label={`${ds.name} an Trupp anhängen`}
                                className="bg-violet-500/10 border border-violet-400/40 rounded px-2 py-0.5 text-[11px] text-violet-200 hover:border-violet-300 focus:outline-none focus:border-violet-300 cursor-pointer max-w-[230px]"
                              >
                                <option value="">An Trupp anhängen (Leader)…</option>
                                {eligibleBodyguardsInRoster.map((bg) => (
                                  <option key={bg.uid} value={bg.uid} className="bg-[#0B111B] text-[#E6EDF5]">
                                    → {bg.name} ({bg.unitSize}M)
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                          {(() => {
                            const entryChips = getUnitBuffChips(entry.buffs);
                            if (entryChips.length === 0) return null;
                            return (
                              <div className="flex flex-wrap gap-1 mt-1">
                                {entryChips.map((chip) => (
                                  <button
                                    key={chip}
                                    type="button"
                                    onClick={() => setBuffPickerEntryUid(entry.uid)}
                                    title="Einheiten-Buffs bearbeiten"
                                    className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.2 rounded bg-cyan-500/15 border border-cyan-400/45 text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                                  >
                                    <Zap className="w-2.5 h-2.5 text-amber-300" />
                                    {chip}
                                  </button>
                                ))}
                              </div>
                            );
                          })()}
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

                          {(() => {
                            const bCount = countUnitBuffs(entry.buffs);
                            return (
                              <button
                                type="button"
                                onClick={() => setBuffPickerEntryUid(entry.uid)}
                                title="Buffs (Oath, +1 AP, AoC, FNP usw.) nur für diese Einheit setzen"
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                                  bCount > 0
                                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                                    : 'bg-[#0B111B] border-[#253347] text-[#CBD5E1] hover:border-amber-500/50 hover:text-amber-200'
                                }`}
                              >
                                <Zap className="w-3 h-3" />
                                <span className="hidden sm:inline">
                                  {bCount > 0 ? bCount : 'Buff'}
                                </span>
                                {bCount > 0 && <span className="sm:hidden">{bCount}</span>}
                              </button>
                            );
                          })()}

                          {hasCustomOptions && (
                            <button
                              type="button"
                              onClick={() => toggleRosterExpand(entry.uid)}
                              aria-expanded={isExpanded}
                              title="Truppgröße, Bewaffnung oder Leader anpassen"
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                                isExpanded
                                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                                  : 'bg-[#0B111B] border-[#253347] text-[#CBD5E1] hover:border-amber-500/50 hover:text-amber-200'
                              }`}
                            >
                              <SlidersHorizontal className="w-3 h-3" />
                              <span className="hidden sm:inline">
                                {eligibleLeaders.length > 0 && variants.length > 1
                                  ? 'Leader/Waffen'
                                  : eligibleLeaders.length > 0
                                  ? 'Leader'
                                  : variants.length > 1
                                  ? 'Waffen'
                                  : 'Optionen'}
                              </span>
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

                      {isExpanded && hasCustomOptions && (() => {
                        const activeVariant =
                          (entry.variantLabel
                            ? variants.find((v) => v.variantLabel === entry.variantLabel)
                            : undefined) ?? variants[0];
                        return (
                          <div className="space-y-2 pt-2 border-t border-[#1A2434]">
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
                                    handleUpdateEntry(entry.uid, {
                                      variantLabel: e.target.value || undefined,
                                    })
                                  }
                                  aria-label="Waffenvariante"
                                  className="bg-[#0B111B] border border-[#253347] rounded px-2 py-1 text-[11px] text-[#CBD5E1] max-w-[270px] focus:outline-none focus:border-amber-500"
                                >
                                  {variants.map((v) => (
                                    <option key={v.variantId} value={v.variantLabel}>
                                      {v.variantLabel || 'Standard-Bewaffnung'} ({v.pts} Pkt)
                                    </option>
                                  ))}
                                </select>
                              )}

                              {eligibleLeaders.length > 0 && (
                                <div className="flex items-center gap-1 min-w-0">
                                  <UserPlus className="w-3 h-3 text-amber-400/80 shrink-0" />
                                  <div className="w-48">
                                    <SearchableUnitSelect
                                      datasheets={eligibleLeaders}
                                      value={entry.leaderId ?? ''}
                                      onChange={(id) =>
                                        handleSetLeaderOnBodyguard(entry.uid, id || null)
                                      }
                                      emptyLabel="Kein Leader"
                                      ariaLabel="Leader anhängen"
                                      placeholder="Leader suchen…"
                                      showFaction={false}
                                      showStats={false}
                                      size="sm"
                                      formatOptionMeta={(ld) => `+${getDatasheetBasePts(ld)} Pkt`}
                                    />
                                  </div>
                                </div>
                              )}
                            </div>

                            {activeVariant && activeVariant.weapons.length > 0 && (
                              <div className="text-[10px] text-[#8C9DB5] leading-snug">
                                <span className="text-[#6E8099]">Aktiv:</span>{' '}
                                {activeVariant.weapons
                                  .map((w) => `${w.count > 1 ? `${w.count}× ` : ''}${w.name}`)
                                  .join(' · ')}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Role-Guided Recommendations & Faction Unit Catalog */}
          <div ref={advisorSectionRef}>
            <CollapsibleSection
              title="Einheiten-Berater & Katalog"
              subtitle={
                advisorRole === 'all'
                  ? 'Gesamtkatalog alphabetisch – wähle oben eine Rolle für gezielte Empfehlungen'
                  : activeRoleMeta.description
              }
              badge={
                advisorRole === 'all'
                  ? `${filteredCatalogDatasheets.length} Einheiten`
                  : `${roleRecommendations.length} Empfehlungen`
              }
              badgeTone={advisorRole === 'all' ? 'neutral' : 'amber'}
              defaultOpen={true}
              noPadding
            >
              {/* Role Filter Bar */}
              <div className="px-4 pt-3 pb-2.5 border-b border-[#1E2B3E] space-y-2.5">
                <div className="flex flex-wrap gap-1">
                  {ADVISOR_ROLES.map((role) => {
                    const isActive = advisorRole === role.id;
                    return (
                      <button
                        key={role.id}
                        type="button"
                        onClick={() => setAdvisorRole(role.id)}
                        title={role.description}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          isActive
                            ? 'bg-amber-500 border-amber-500 text-[#0A0F1A] font-semibold'
                            : 'bg-[#0A0F1A] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5] hover:border-[#3B4E6B]'
                        }`}
                      >
                        {role.shortLabel}
                      </button>
                    );
                  })}
                </div>

                {/* Role criteria hint + Search + Budget/Top filters */}
                {advisorRole !== 'all' && (
                  <div className="text-[11px] text-[#8C9DB5] leading-snug">
                    <span className="text-[#CBD5E1] font-medium">{activeRoleMeta.label}:</span>{' '}
                    {activeRoleMeta.criteriaHint}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-[#6E8099] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Einheit, Keyword oder Grund suchen…"
                      className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg pl-8 pr-7 py-1.5 text-xs text-[#E6EDF5] placeholder-[#54647B] focus:outline-none focus:border-amber-500"
                    />
                    {search && (
                      <button
                        type="button"
                        onClick={() => setSearch('')}
                        aria-label="Suche leeren"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6E8099] hover:text-[#E6EDF5] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {activeFactionId === 'SM' && smChapters.length > 0 && (
                    <select
                      value={selectedChapter}
                      onChange={(e) => setSelectedChapter(e.target.value)}
                      aria-label="Space Marines Orden"
                      title="Space Marines Orden filtern"
                      className={`rounded-lg px-2 py-1.5 text-[11px] border focus:outline-none focus:border-amber-500 max-w-[165px] ${
                        selectedChapter !== 'ALL'
                          ? 'bg-sky-500/15 border-sky-500/50 text-sky-200 font-medium'
                          : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1]'
                      }`}
                    >
                      <option value="ALL">Alle SM-Orden</option>
                      <option value="Adeptus Astartes">Nur Codex (SM)</option>
                      {smChapters.map((ch) => (
                        <option key={ch} value={ch}>
                          {ch}
                        </option>
                      ))}
                    </select>
                  )}

                  {remainingPts > 0 && remainingPts < ptsLimit && (
                    <button
                      type="button"
                      onClick={() => setOnlyFitsBudget((v) => !v)}
                      className={`px-2.5 py-1.5 text-[11px] font-mono tabular-nums rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        onlyFitsBudget
                          ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300 font-medium'
                          : 'bg-[#0A0F1A] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5]'
                      }`}
                    >
                      ≤ {remainingPts} Pkt frei
                    </button>
                  )}

                  {advisorRole !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setOnlyTopRecs((v) => !v)}
                      className={`px-2.5 py-1.5 text-[11px] font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        onlyTopRecs
                          ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
                          : 'bg-[#0A0F1A] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5]'
                      }`}
                    >
                      Nur Top-Picks
                    </button>
                  )}
                </div>
              </div>

              {/* Recommendation List vs Alphabetical Catalog */}
              {advisorRole !== 'all' ? (
                <div className="divide-y divide-[#1A2434] max-h-[460px] overflow-y-auto">
                  {roleRecommendations.length === 0 ? (
                    <div className="px-4 py-8 text-center space-y-2.5">
                      <div className="text-xs text-[#CBD5E1] font-medium">
                        Keine passenden Einheiten für die aktuellen Filter gefunden.
                      </div>
                      <p className="text-[11px] text-[#6E8099]">
                        {activeBudgetCap !== undefined
                          ? `Mit dem Budget-Limit (≤ ${activeBudgetCap} Pkt) erfüllt keine Einheit die strengen Kriterien für „${activeRoleMeta.label}“.`
                          : `In der aktuellen Auswahl erfüllt keine Einheit die Kriterien für „${activeRoleMeta.label}“.`}
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        {search.trim() && catalogMatchResults.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setAdvisorRole('all');
                              if (filteredCatalogDatasheets.length === 0) {
                                if (hiddenByChapterMatches.length > 0) setSelectedChapter('ALL');
                                if (hiddenByBudgetMatches.length > 0) setOnlyFitsBudget(false);
                              }
                            }}
                            className="inline-flex items-center px-3 py-1.5 text-xs font-medium rounded-md border border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                          >
                            In „Alle“ anzeigen ({catalogMatchResults.length} Treffer)
                          </button>
                        )}
                        {(onlyFitsBudget || onlyTopRecs || search || selectedChapter !== 'ALL') && (
                          <button
                            type="button"
                            onClick={() => {
                              setOnlyFitsBudget(false);
                              setOnlyTopRecs(false);
                              setSearch('');
                              setSelectedChapter('ALL');
                            }}
                            className="inline-flex items-center px-3 py-1.5 text-xs font-medium rounded-md border border-[#253347] bg-[#0A0F1A] text-amber-300 hover:border-amber-500/60 cursor-pointer"
                          >
                            Filter zurücksetzen
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    roleRecommendations.map((rec) => {
                      const s = rec.snapshot;
                      const inListCount = entryCountByDsId.get(rec.datasheet.id) ?? 0;
                      const sf =
                        rec.datasheet.faction_id === 'SM'
                          ? rec.subFaction
                          : rec.datasheet.faction_id;
                      const tierTone =
                        rec.tier === 'top'
                          ? 'text-emerald-400'
                          : rec.tier === 'strong'
                          ? 'text-amber-300'
                          : 'text-[#8C9DB5]';
                      const tierText =
                        rec.tier === 'top'
                          ? 'Top-Pick'
                          : rec.tier === 'strong'
                          ? 'Stark'
                          : 'Option';

                      return (
                        <div
                          key={`${rec.roleId}-${rec.datasheet.id}-${rec.recommendedUnitSize}`}
                          className="px-4 py-2.5 hover:bg-[#151F31] transition-colors space-y-1"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              {rec.gapLabel && (
                                <div className="text-[10px] font-medium text-amber-300/90 leading-tight mb-0.5">
                                  {rec.gapLabel}
                                </div>
                              )}
                              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSelectUnit(rec.datasheet.id, rec.recommendedUnitSize)
                                  }
                                  className="text-xs font-semibold text-[#E6EDF5] hover:text-amber-300 text-left truncate max-w-full cursor-pointer"
                                >
                                  {rec.datasheet.name}
                                </button>
                                <span className="text-[11px] font-mono tabular-nums text-[#8C9DB5]">
                                  {rec.recommendedUnitSize}M · {rec.pts} Pkt
                                </span>
                                <span className={`text-[11px] font-medium ${tierTone}`}>
                                  · {tierText}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span className="hidden sm:inline text-[11px] font-mono tabular-nums font-medium text-[#CBD5E1]">
                                {rec.headlineMetric}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleAddUnit(rec.datasheet, rec.recommendedUnitSize)
                                }
                                className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-[#0A0F1A] border border-[#253347] text-amber-300 hover:bg-amber-500 hover:text-[#0A0F1A] hover:border-amber-500 transition-colors cursor-pointer shrink-0"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Hinzu</span>
                              </button>
                            </div>
                          </div>

                          {/* Plain-German concrete reasons why recommended (unboxed typographic separators) */}
                          <div className="text-[11px] text-[#CBD5E1] leading-snug">
                            {rec.reasons.join(' · ')}
                          </div>

                          {/* Compact defensive/mobility statline */}
                          <div className="text-[10px] text-[#6E8099] font-mono tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span>{sf}</span>
                            <span aria-hidden="true">·</span>
                            <span title={formatInvTooltip(s.datasheet.models[0])}>
                              {(() => {
                                const invLabel = formatInvShort(s.datasheet.models[0]);
                                return (
                                  <>
                                    M{s.moveIn}&quot; T{s.t} {s.sv}+{invLabel ? `/${invLabel}` : ''} W
                                    {s.datasheet.models[0]?.w ?? 1} · {s.totalOC} OC
                                  </>
                                );
                              })()}
                            </span>
                            <span className="sm:hidden" aria-hidden="true">
                              ·
                            </span>
                            <span className="sm:hidden text-[#CBD5E1]">{rec.headlineMetric}</span>
                            {inListCount > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-emerald-400">
                                  {inListCount}× in Liste
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              ) : (
                <div className="divide-y divide-[#1A2434] max-h-[420px] overflow-y-auto">
                  {/* Inline hint if active chapter or budget filter hides additional search hits */}
                  {search.trim() && filteredCatalogDatasheets.length > 0 && (hiddenByChapterMatches.length > 0 || hiddenByBudgetMatches.length > 0) && (
                    <div className="px-4 py-2 bg-[#0D1524] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
                      <span>
                        {hiddenByChapterMatches.length > 0 && (
                          <>
                            +{hiddenByChapterMatches.length} weitere in anderen SM-Orden (z. B.{' '}
                            <span className="text-[#E6EDF5]">{hiddenByChapterMatches[0].ds.name}</span>)
                          </>
                        )}
                        {hiddenByChapterMatches.length > 0 && hiddenByBudgetMatches.length > 0 && ' · '}
                        {hiddenByBudgetMatches.length > 0 && (
                          <>
                            +{hiddenByBudgetMatches.length} über Budget (≤ {activeBudgetCap} Pkt)
                          </>
                        )}
                      </span>
                      <div className="flex items-center gap-2">
                        {hiddenByChapterMatches.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedChapter('ALL')}
                            className="text-sky-300 hover:text-sky-200 underline underline-offset-2 cursor-pointer"
                          >
                            Alle Orden
                          </button>
                        )}
                        {hiddenByBudgetMatches.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setOnlyFitsBudget(false)}
                            className="text-emerald-300 hover:text-emerald-200 underline underline-offset-2 cursor-pointer"
                          >
                            Budget-Limit aus
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {filteredCatalogDatasheets.length === 0 ? (
                    <div className="px-4 py-8 text-center space-y-2.5">
                      <div className="text-xs text-[#CBD5E1] font-medium">
                        Keine Einheiten für „{search.trim() || 'aktuelle Filter'}“ angezeigt.
                      </div>
                      <p className="text-[11px] text-[#8C9DB5] max-w-sm mx-auto leading-relaxed">
                        {hiddenByBudgetMatches.length > 0 ? (
                          <>
                            <span className="text-emerald-300 font-medium">
                              {hiddenByBudgetMatches.length} Treffer
                            </span>{' '}
                            (z. B. {hiddenByBudgetMatches[0].ds.name},{' '}
                            {getDatasheetBasePts(hiddenByBudgetMatches[0].ds)} Pkt) werden durch den
                            Budget-Filter (≤ {activeBudgetCap} Pkt frei) ausgeblendet.
                          </>
                        ) : hiddenByChapterMatches.length > 0 ? (
                          <>
                            <span className="text-sky-300 font-medium">
                              {hiddenByChapterMatches.length} Treffer
                            </span>{' '}
                            (z. B. {hiddenByChapterMatches[0].ds.name} –{' '}
                            {getDatasheetSubFaction(hiddenByChapterMatches[0].ds)}) liegen außerhalb
                            des aktiven Ordensfilters ({selectedChapter}).
                          </>
                        ) : (
                          'Keine passende Einheit in der gewählten Fraktion gefunden.'
                        )}
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        {hiddenByBudgetMatches.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setOnlyFitsBudget(false)}
                            className="inline-flex items-center px-3 py-1.5 text-xs font-medium rounded-md border border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                          >
                            Budget-Filter aufheben
                          </button>
                        )}
                        {hiddenByChapterMatches.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedChapter('ALL')}
                            className="inline-flex items-center px-3 py-1.5 text-xs font-medium rounded-md border border-sky-500/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 cursor-pointer"
                          >
                            Alle SM-Orden anzeigen
                          </button>
                        )}
                        {search && (
                          <button
                            type="button"
                            onClick={() => setSearch('')}
                            className="inline-flex items-center px-3 py-1.5 text-xs font-medium rounded-md border border-[#253347] bg-[#0A0F1A] text-amber-300 hover:border-amber-500/60 cursor-pointer"
                          >
                            Suche leeren
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    filteredCatalogDatasheets.map(({ ds, matchedByKeywordOnly }) => {
                      const basePts = getDatasheetBasePts(ds);
                      const m = ds.models[0];
                      const sf = ds.faction_id === 'SM' ? getDatasheetSubFaction(ds) : ds.faction_id;
                      const inListCount = entryCountByDsId.get(ds.id) ?? 0;
                      return (
                        <div
                          key={ds.id}
                          className="px-4 py-2 flex items-center justify-between gap-2 hover:bg-[#151F31] transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <button
                                type="button"
                                onClick={() => onSelectUnit(ds.id)}
                                className="text-xs font-medium text-[#E6EDF5] hover:text-amber-300 text-left truncate cursor-pointer"
                              >
                                {ds.name}
                              </button>
                              {matchedByKeywordOnly && search.trim() && (
                                <span className="text-[10px] text-[#6E8099] shrink-0">
                                  · Keyword
                                </span>
                              )}
                            </div>
                            <div
                              className="text-[11px] text-[#8C9DB5] font-mono tabular-nums"
                              title={formatInvTooltip(m)}
                            >
                              {sf} · {basePts} Pkt
                              {m
                                ? (() => {
                                    const invLabel = formatInvShort(m);
                                    return ` · M${m.m}" T${m.t} ${m.sv}+${invLabel ? `/${invLabel}` : ''} W${m.w}`;
                                  })()
                                : ''}
                              {inListCount > 0 ? ` · ${inListCount}× in Liste` : ''}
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
                    })
                  )}
                </div>
              )}
            </CollapsibleSection>
          </div>
        </div>

        {/* RIGHT COLUMN (7 cols): Live Meta & Kill-Package Evaluation OR 1:1 Comparison */}
        <div
          className={`${
            mobileView === 'analysis' ? 'block' : 'hidden xl:block'
          } xl:col-span-7 space-y-4`}
        >
          {benchmarkEventOptions.length > 0 && (
            <div className="flex items-center justify-between gap-2 bg-[#101826] border border-[#1E2B3E] rounded-xl p-1">
              <div className="grid grid-cols-2 gap-1 w-full sm:w-auto sm:inline-grid">
                <button
                  type="button"
                  onClick={() => setAnalysisMode('overview')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    analysisMode === 'overview'
                      ? 'bg-amber-500 text-[#0A0F1A]'
                      : 'text-[#94A3B8] hover:text-[#E6EDF5]'
                  }`}
                >
                  Listen-Auswertung ({coveredPillarsCount}/{evaluation.pillars.length} Säulen)
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenCompare()}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    analysisMode === 'compare'
                      ? 'bg-indigo-500 text-white'
                      : 'text-indigo-200 hover:bg-indigo-500/15'
                  }`}
                >
                  <Scale className="w-3.5 h-3.5" />
                  <span>1:1 Listenvergleich</span>
                </button>
              </div>
              {analysisMode === 'compare' && (
                <span className="hidden sm:inline text-[11px] text-[#7D8FA8] pr-2">
                  Deine Liste vs. Turnierliste
                </span>
              )}
            </div>
          )}

          {analysisMode === 'compare' ? (
            <ListComparePanel
              myEvaluation={evaluation}
              myEntries={entries}
              myFactionName={factionName}
              ptsLimit={ptsLimit}
              allDatasheets={allDatasheets}
              archetypes={archetypes}
              factions={factions}
              detachments={detachments}
              events={events}
              participants={participants}
              lists={lists}
              listUnits={listUnits}
              listAttachments={listAttachments}
              abilityMode={abilityMode}
              mods={mods}
              ctx={ctx}
              rules={rules}
              phaseMode={phaseMode}
              benchmarkOptions={benchmarkScopedInput}
              selectedEventId={compareEventId}
              onSelectEventId={setCompareEventId}
              selectedListId={compareListId}
              onSelectListId={setCompareListId}
              onLoadIntoMyList={
                onImportParsedList
                  ? (facId, cmpEntries) => {
                      onImportParsedList({
                        factionId: facId,
                        entries: cmpEntries,
                        append: false,
                      });
                      setAnalysisMode('overview');
                    }
                  : undefined
              }
              onSelectUnit={onSelectUnit}
            />
          ) : (
            <>
          {/* Tournament vs. Global Meta Comparison Banner (when 1+ tournaments selected) */}
          {benchmarkComparison.isCustomTournament && (
            <div className="bg-[#0F1A2C] border border-sky-500/35 rounded-xl p-3.5 sm:p-4 space-y-3 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/40 text-sky-200 text-[10px] font-semibold uppercase tracking-wider">
                    <Trophy className="w-3 h-3" />
                    Turnier-Check
                  </span>
                  <h3 className="text-sm font-semibold text-[#E6EDF5] truncate">
                    {benchmarkComparison.label}
                  </h3>
                  <span className="text-[11px] font-mono text-[#8C9DB5]">
                    ({benchmarkComparison.listsCount} Listen)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setBenchmarkEventIds([])}
                  className="text-[11px] text-[#94A3B8] hover:text-amber-200 transition-colors cursor-pointer"
                >
                  Zurück zu Gesamt-Meta
                </button>
              </div>

              {entries.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {/* Field-Fit vs Meta-Fit */}
                  <div className="rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] px-3 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-[#6E8099]">
                      Turnier-Fit vs. Meta
                    </div>
                    <div className="flex items-baseline gap-2 mt-0.5 font-mono tabular-nums">
                      <span
                        className={`text-base font-bold ${
                          benchmarkComparison.benchmarkFitPct >= 75
                            ? 'text-emerald-400'
                            : benchmarkComparison.benchmarkFitPct >= 58
                            ? 'text-amber-300'
                            : 'text-rose-400'
                        }`}
                      >
                        {benchmarkComparison.benchmarkFitPct.toFixed(0)} %
                      </span>
                      <span className="text-[11px] text-[#7D8FA8]">
                        (Meta {benchmarkComparison.globalMetaFitPct.toFixed(0)} %)
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          benchmarkComparison.fitDeltaPct > 1
                            ? 'text-emerald-400'
                            : benchmarkComparison.fitDeltaPct < -1
                            ? 'text-rose-400'
                            : 'text-[#8C9DB5]'
                        }`}
                      >
                        {benchmarkComparison.fitDeltaPct >= 0 ? '+' : ''}
                        {benchmarkComparison.fitDeltaPct.toFixed(1)} %
                      </span>
                    </div>
                  </div>

                  {/* Efficiency vs Meta */}
                  <div className="rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] px-3 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-[#6E8099]">
                      Offensiv-Effizienz im Feld
                    </div>
                    <div className="flex items-baseline gap-2 mt-0.5 font-mono tabular-nums">
                      <span className="text-base font-bold text-amber-300">
                        {benchmarkComparison.benchmarkEffPct.toFixed(1)} %
                      </span>
                      <span className="text-[11px] text-[#7D8FA8]">
                        (Meta {benchmarkComparison.globalMetaEffPct.toFixed(1)} %)
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          benchmarkComparison.effDeltaPct > 0.5
                            ? 'text-emerald-400'
                            : benchmarkComparison.effDeltaPct < -0.5
                            ? 'text-rose-400'
                            : 'text-[#8C9DB5]'
                        }`}
                      >
                        {benchmarkComparison.effDeltaPct >= 0 ? '+' : ''}
                        {benchmarkComparison.effDeltaPct.toFixed(1)} %
                      </span>
                    </div>
                  </div>

                  {/* Opponent Lists Matchup Split */}
                  {(() => {
                    const tot = Math.max(
                      1,
                      benchmarkComparison.favorableListsCount +
                        benchmarkComparison.evenListsCount +
                        benchmarkComparison.toughListsCount
                    );
                    return (
                      <button
                        type="button"
                        onClick={() => setDetailTab('field')}
                        title="Alle gegnerischen Listen dieses Turniers anzeigen"
                        className="rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] hover:border-sky-500/50 px-3 py-2 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-[#6E8099]">
                          <span>Gegner-Listen im Turnier</span>
                          <span className="text-sky-300 normal-case">Details →</span>
                        </div>
                        <div className="flex items-center gap-2 mt-1 font-mono text-[11px] tabular-nums">
                          <span className="text-emerald-400 font-semibold">
                            {benchmarkComparison.favorableListsCount} passend
                          </span>
                          <span className="text-amber-300">
                            {benchmarkComparison.evenListsCount} ausgegl.
                          </span>
                          <span className="text-rose-400">
                            {benchmarkComparison.toughListsCount} schwer
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#162235] overflow-hidden flex">
                          <div
                            className="bg-emerald-400 h-full"
                            style={{
                              width: `${(benchmarkComparison.favorableListsCount / tot) * 100}%`,
                            }}
                          />
                          <div
                            className="bg-amber-400 h-full"
                            style={{
                              width: `${(benchmarkComparison.evenListsCount / tot) * 100}%`,
                            }}
                          />
                          <div
                            className="bg-rose-400 h-full"
                            style={{
                              width: `${(benchmarkComparison.toughListsCount / tot) * 100}%`,
                            }}
                          />
                        </div>
                      </button>
                    );
                  })()}
                </div>
              )}

              {/* Field Archetype Highlights */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#8C9DB5] pt-1 border-t border-[#1A2434]">
                <span className="text-[#6E8099] font-medium">Top im Turnier:</span>
                {benchmarkComparison.topArchetypes.slice(0, 3).map((a) => (
                  <span key={a.id} className="font-mono tabular-nums text-[#CBD5E1]">
                    {a.label}{' '}
                    <strong className="text-[#E6EDF5]">{(a.share * 100).toFixed(0)} %</strong>
                    {Math.abs(a.delta) >= 0.02 && (
                      <span
                        className={`ml-1 text-[10px] ${
                          a.delta > 0 ? 'text-sky-300' : 'text-[#6E8099]'
                        }`}
                      >
                        ({a.delta > 0 ? '+' : ''}
                        {(a.delta * 100).toFixed(0)} %)
                      </span>
                    )}
                  </span>
                ))}
                {benchmarkComparison.rareArchetypes.length > 0 && (
                  <span className="text-[#7D8FA8]">
                    · Kaum vertreten:{' '}
                    {benchmarkComparison.rareArchetypes
                      .slice(0, 3)
                      .map((r) => `${r.label} (${(r.share * 100).toFixed(0)} %)`)
                      .join(', ')}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl px-4 py-3">
              <div className="text-[11px] text-[#8C9DB5]">
                {benchmarkComparison.isCustomTournament
                  ? 'Turnier-Output / Runde'
                  : 'Meta-Output / Runde'}
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-amber-300 mt-0.5">
                {Math.round(evaluation.metaTotalPtsPerTurn)} Pkt
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-0.5">
                FK {Math.round(evaluation.metaRangedPtsPerTurn)} · NK{' '}
                {Math.round(evaluation.metaMeleePtsPerTurn)}
                {entries.length > 0 ? ` · Fit ${evaluation.benchmarkFitPct.toFixed(0)} %` : ''}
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
              <div className="text-[11px] text-[#8C9DB5]">Board-Kontrolle &amp; OC</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#E6EDF5] mt-0.5">
                {evaluation.totalOC} OC{' '}
                <span className="text-xs font-normal text-[#8C9DB5]">
                  (Max {evaluation.maxUnitOC})
                </span>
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

          {/* Turnier-Profil: Hammer & Anvil vs. reale Top-Cut-Listen */}
          {entries.length > 0 && (
            <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl p-3.5 sm:p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-[#E6EDF5]">
                    Turnier-Profil (Hammer &amp; Anvil vs. Top-Cut)
                  </span>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-400/35 text-indigo-200">
                    {evaluation.tournamentProfile.archetypeTag}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-[#8C9DB5]">
                  <span>
                    <strong className="text-emerald-300">{evaluation.anvilBlocksCount}</strong> Anvil-Blöcke ({evaluation.anvilPts} Pkt)
                  </span>
                  <span>
                    <strong className="text-amber-300">{evaluation.hammerCount}</strong> Hammer
                  </span>
                  <span>
                    Kampfkraft <strong className="text-sky-300">{evaluation.combatPowerIndex.toFixed(2)}</strong>
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-[#94A3B8] leading-snug">
                {evaluation.tournamentProfile.archetypeSummary}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {evaluation.tournamentProfile.axes.map((ax) => {
                  const tierBadge =
                    ax.tier === 'top'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : ax.tier === 'solid'
                      ? 'bg-sky-500/15 text-sky-300 border-sky-500/35'
                      : ax.tier === 'tight'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                      : 'bg-rose-500/15 text-rose-300 border-rose-500/35';
                  const barColor =
                    ax.tier === 'top'
                      ? 'bg-emerald-400'
                      : ax.tier === 'solid'
                      ? 'bg-sky-400'
                      : ax.tier === 'tight'
                      ? 'bg-amber-400'
                      : 'bg-rose-400';
                  return (
                    <div
                      key={ax.id}
                      className="rounded-lg bg-[#0B1220] border border-[#1B2638] p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[11px] font-medium text-[#CBD5E1] truncate">
                          {ax.label}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border shrink-0 ${tierBadge}`}
                        >
                          {ax.tierLabel}
                        </span>
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-[#E6EDF5]">
                        {ax.valueLabel}
                      </div>
                      <div
                        className="relative h-1.5 w-full rounded-full bg-[#182235] overflow-hidden"
                        title={`Schattierter Bereich = mittlerer Top-Cut-Korridor (P25–P75) · ${ax.benchmarkLabel}`}
                      >
                        <div
                          className="absolute top-0 bottom-0 bg-slate-400/25 border-x border-slate-400/40"
                          style={{
                            left: `${Math.max(0, Math.min(100, ax.p25Pct))}%`,
                            width: `${Math.max(2, Math.min(100 - ax.p25Pct, ax.p75Pct - ax.p25Pct))}%`,
                          }}
                        />
                        <div
                          className={`relative h-full rounded-full transition-all ${barColor}`}
                          style={{ width: `${Math.max(2, Math.min(100, ax.fillPct))}%` }}
                        />
                      </div>
                      <div className="text-[10px] font-mono tabular-nums text-[#6E8099] truncate">
                        {ax.benchmarkLabel}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 6-Pillar Competitive Checklist (Traffic-Light Dashboard Grid) */}
          <CollapsibleSection
            title={
              benchmarkComparison.isCustomTournament
                ? `${evaluation.pillars.length}-Säulen-Check gegen ${benchmarkComparison.label}`
                : `${evaluation.pillars.length}-Säulen-Check (Struktur & Gegner-Abdeckung)`
            }
            subtitle={
              benchmarkComparison.isCustomTournament
                ? 'Eigene Liste (Scoring, Haltbarkeit, Marker-OC) & Gegner-Check (seltene Turnier-Profile < 2,5 % entschärft)'
                : 'Eigene Liste (Scoring, Haltbarkeit, Marker-OC) & Gegner-Check (minimal nötiger 1-Runden-Kill-Einsatz)'
            }
            badge={`${coveredPillarsCount} / ${evaluation.pillars.length} abgedeckt`}
            badgeTone={coveredPillarsCount >= 5 ? 'emerald' : coveredPillarsCount >= 3 ? 'amber' : 'neutral'}
            defaultOpen={true}
            noPadding
          >
            <div className="p-3 sm:p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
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
                const catBadgeColor =
                  p.category === 'own'
                    ? 'bg-sky-500/10 text-sky-300/90 border-sky-500/25'
                    : 'bg-slate-700/30 text-[#94A3B8] border-[#253347]';
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleJumpToPillarRole(p.id)}
                    className={`rounded-lg border p-3 flex flex-col justify-between gap-2 text-left transition-colors hover:border-amber-500/50 cursor-pointer ${borderColor}`}
                    title={`${p.detail}${p.subMetrics ? ` (${p.subMetrics})` : ''} — Klicken für passende Einheiten-Empfehlungen`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1.5 flex-wrap">
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${statusBadgeColor}`}
                        >
                          {p.statusLabel}
                        </span>
                        <span
                          className={`text-[9px] font-medium px-1.5 py-0.2 rounded border ${catBadgeColor}`}
                        >
                          {p.category === 'own' ? 'Eigene Liste' : 'Gegner-Check'}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-[#E6EDF5] leading-snug">
                        {p.title}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-[#E6EDF5] leading-tight">
                        {p.metricValue}
                      </div>
                      <div className="text-[11px] text-[#8C9DB5] leading-snug">
                        {p.detail}
                      </div>
                      {p.subMetrics && (
                        <div className="text-[10px] font-mono tabular-nums text-[#CBD5E1]/90 bg-[#0A0F1A]/75 border border-[#1E2B3E] rounded px-1.5 py-1 leading-relaxed">
                          {p.subMetrics}
                        </div>
                      )}
                      <div
                        className={`pt-0.5 inline-flex items-center gap-1 text-[11px] font-medium ${
                          p.status === 'covered' ? 'text-[#8C9DB5]' : 'text-amber-300'
                        }`}
                      >
                        <span>
                          {p.status === 'covered' ? 'Einheiten ansehen' : 'Empfehlungen zeigen'}
                        </span>
                        <ArrowRight className="w-3 h-3" />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </CollapsibleSection>

          {/* Primary Chart: Required Trade Ratio for 1 Clean Kill across all 12 Archetypes */}
          <CollapsibleSection
            title="Benötigter Einsatz für 1 Ziel-Kill (Trade-Faktor)"
            subtitle={
              benchmarkComparison.isCustomTournament
                ? 'Kürzere Balken sind besser: ≤ 1,85× = Stark · ≤ 2,55× = Solide · 1 zäher Anvil-Brick = Abgedeckt · Grau = Selten (< 2,5 %)'
                : 'Kürzere Balken sind besser: ≤ 1,85× = Stark · ≤ 2,55× = Solide · 1 zäher Anvil-Brick = Abgedeckt'
            }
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
                {benchmarkComparison.isCustomTournament && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-slate-600" />
                    Selten
                  </span>
                )}
              </div>
            }
          >

            {entries.length > 0 ? (
              <ChartContainer className="h-[455px] w-full">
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
                      width={235}
                      stroke="#CBD5E1"
                      tick={{ fontSize: 11 }}
                    />
                    <ReferenceLine x={1.85} stroke="#34D399" strokeDasharray="3 3" strokeOpacity={0.5} />
                    <ReferenceLine x={2.55} stroke="#F87171" strokeDasharray="3 3" strokeOpacity={0.5} />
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
                              Ziel: {d.targetModels} Mod. · {d.targetWounds} W · {d.targetPts} Pkt
                              {benchmarkComparison.isCustomTournament ? (
                                <div className="font-mono mt-0.5 text-sky-300">
                                  Turnier: {d.metaPct.toFixed(1)} % ({d.listSharePct} % d. Listen) · Meta:{' '}
                                  {d.globalMetaPct.toFixed(1)} %
                                </div>
                              ) : (
                                <> (Meta {d.metaPct.toFixed(1)} %)</>
                              )}
                            </div>
                            <div className="font-mono tabular-nums space-y-0.5 pt-1 border-t border-[#1F2A3C]">
                              {d.killable ? (
                                <>
                                  <div>
                                    Dein Einsatz:{' '}
                                    <span className="text-amber-300 font-semibold">
                                      {d.committedPts} Pkt ({d.squads} {d.squads === 1 ? 'Einheit' : 'Einheiten'})
                                    </span>
                                  </div>
                                  <div>
                                    Trade-Verhältnis:{' '}
                                    <span className="text-[#E6EDF5] font-semibold">
                                      {d.tradeRatio.toFixed(2)}:1 ({d.coverageLabel})
                                    </span>
                                  </div>
                                  {d.pkgEhp > 0 && (
                                    <div>
                                      Paket-Haltbarkeit:{' '}
                                      <span className="text-emerald-300 font-semibold">
                                        {d.pkgEhp} Pkt EHP ({d.pkgDurPerPt.toFixed(2)}×)
                                      </span>
                                    </div>
                                  )}
                                  {d.isDurableOverkill && (
                                    <div className="font-sans text-[11px] text-emerald-300/90 pt-0.5 leading-snug">
                                      Zäher Elite-/Anvil-Brick: überlebt Gegenschlag statt Wegwerf-Trade.
                                    </div>
                                  )}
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
                          d.effectiveCoverageStatus === 'irrelevant'
                            ? '#475569'
                            : d.effectiveCoverageStatus === 'strong'
                            ? '#34D399'
                            : d.effectiveCoverageStatus === 'solid'
                            ? '#F59E0B'
                            : '#F87171';
                        return <Cell key={d.fullLabel} fill={color} />;
                      })}
                    </Bar>
                  </BarChart>
              </ChartContainer>
            ) : (
              <div className="py-12 text-center text-xs text-[#6E8099]">
                Füge links Einheiten hinzu oder lade eine Turnier-Vorlage, um den optimalen Kill-Einsatz zu berechnen.
              </div>
            )}
          </CollapsibleSection>

          {/* Detail Sub-Tabs */}
          <div className="space-y-3">
            <div className="flex items-center gap-1 bg-[#111827] border border-[#1F2A3C] rounded-lg p-1 w-fit overflow-x-auto max-w-full">
              {(
                [
                  ['archetypes', `Kill-Pakete (${archetypes.length} Ziele)`],
                  ...(benchmarkComparison.isCustomTournament
                    ? ([
                        [
                          'field',
                          `Turnier-Feld (${benchmarkComparison.opponentMatchups.length} Listen)`,
                        ],
                      ] as const)
                    : []),
                  ['defense', 'Eigene Defensive vs. Meta'],
                  ['units', `Einheiten-Beiträge (${evaluation.unitRows.length})`],
                ] as Array<['archetypes' | 'field' | 'defense' | 'units', string]>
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

            {detailTab === 'field' && benchmarkComparison.isCustomTournament && (
              <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden space-y-3 p-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-[#E6EDF5]">
                        Reale Gegner-Listen im Feld: {benchmarkComparison.label}
                      </h4>
                      <p className="text-[11px] text-[#8C9DB5] mt-0.5">
                        Bewertet deine aktuelle Liste direkt gegen die konkrete Einheiten-Mischung jeder einzelnen Turnierliste (anonymisiert).
                      </p>
                    </div>
                    <div className="inline-flex bg-[#0A0F1A] p-0.5 rounded-lg border border-[#1E2B3E] text-[11px]">
                      {(
                        [
                          ['all', `Alle (${benchmarkComparison.opponentMatchups.length})`],
                          ['favorable', `Passend (${benchmarkComparison.favorableListsCount})`],
                          ['even', `Ausgegl. (${benchmarkComparison.evenListsCount})`],
                          ['tough', `Schwer (${benchmarkComparison.toughListsCount})`],
                        ] as const
                      ).map(([id, lbl]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setFieldVerdictFilter(id)}
                          className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            fieldVerdictFilter === id
                              ? 'bg-[#1E2B3E] text-amber-200'
                              : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Faction Distribution Strip */}
                  {benchmarkComparison.factionBreakdown.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[10px] uppercase tracking-wider text-[#6E8099] mr-1">
                        Fraktionen im Turnier:
                      </span>
                      {benchmarkComparison.factionBreakdown.slice(0, 10).map((fb) => (
                        <span
                          key={fb.label}
                          className="px-2 py-0.5 rounded-full bg-[#0A0F1A] border border-[#1E2B3E] text-[10px] text-[#CBD5E1] font-mono tabular-nums"
                        >
                          {fb.count}× {fb.label} ({Math.round(fb.share * 100)} %)
                        </span>
                      ))}
                      {benchmarkComparison.factionBreakdown.length > 10 && (
                        <span className="text-[10px] text-[#6E8099]">
                          +{benchmarkComparison.factionBreakdown.length - 10} weitere
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {entries.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#6E8099]">
                    Füge links Einheiten hinzu, um die Matchup-Passung gegen alle Listen dieses Turniers zu berechnen.
                  </div>
                ) : (
                  <div className="overflow-x-auto -mx-4 px-4">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-y border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                          <th className="py-2 px-3">Platz</th>
                          <th className="py-2 px-3">Gegner-Fraktion</th>
                          <th className="py-2 px-3">Schwerpunkt der Gegner-Liste</th>
                          <th className="py-2 px-3 text-right">Ø Trade</th>
                          <th className="py-2 px-3 text-right">Passung</th>
                          <th className="py-2 px-3 text-right">Einschätzung</th>
                          <th className="py-2 px-3 text-right">1:1</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A2434] text-xs">
                        {benchmarkComparison.opponentMatchups
                          .filter(
                            (m) =>
                              fieldVerdictFilter === 'all' || m.verdict === fieldVerdictFilter
                          )
                          .map((m) => (
                            <tr key={m.listId} className="hover:bg-[#162033]">
                              <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap text-[#CBD5E1]">
                                {m.placement ? `#${m.placement}` : '—'}
                                {m.recordLabel !== '—' && (
                                  <span className="text-[10px] text-[#6E8099] ml-1.5">
                                    ({m.recordLabel})
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3">
                                <div className="font-medium text-[#E6EDF5]">{m.factionLabel}</div>
                                {benchmarkComparison.eventsCount > 1 && (
                                  <div className="text-[10px] text-[#6E8099] truncate max-w-[200px]">
                                    {m.eventName}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-3 text-[11px] text-[#94A3B8]">
                                {m.topTargetArchLabel}{' '}
                                <span className="font-mono text-[#6E8099]">
                                  ({Math.round(m.topTargetShare * 100)} %)
                                </span>
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                                {m.weightedTradeRatio.toFixed(2)}:1
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-[#E6EDF5]">
                                {m.fieldCoveragePct.toFixed(0)} %
                              </td>
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                <span
                                  className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
                                    m.verdict === 'favorable'
                                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                      : m.verdict === 'even'
                                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                                      : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                                  }`}
                                >
                                  {m.verdict === 'favorable'
                                    ? 'Passend'
                                    : m.verdict === 'even'
                                    ? 'Ausgeglichen'
                                    : 'Schwierig'}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleOpenCompare(m.eventId, m.listId)}
                                  title="Diese Turnierliste direkt 1:1 mit deiner Liste vergleichen"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-indigo-500/40 bg-indigo-500/10 text-indigo-200 hover:bg-indigo-500/25 hover:border-indigo-400 text-[11px] font-medium transition-colors cursor-pointer"
                                >
                                  <Scale className="w-3 h-3" />
                                  <span>1:1</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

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
                        const deltaPct = (row.metaWeight - row.globalMetaWeight) * 100;
                        return (
                          <tr
                            key={row.archetype.id}
                            className={`hover:bg-[#162033] ${
                              row.isRareInBenchmark ? 'opacity-60' : ''
                            }`}
                          >
                            <td className="py-2.5 px-4">
                              <div className="font-medium text-[#E6EDF5]">
                                {row.archetype.label}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-[#6E8099] mt-0.5">
                                Ziel: {row.targetTotalWounds} W · {Math.round(row.targetTotalPts)}{' '}
                                Pkt ·{' '}
                                {benchmarkComparison.isCustomTournament ? (
                                  <span className="text-sky-300/90">
                                    Turnier {(row.metaWeight * 100).toFixed(1)} % (
                                    {deltaPct >= 0 ? '+' : ''}
                                    {deltaPct.toFixed(1)} % vs. Meta)
                                  </span>
                                ) : (
                                  <>Meta {(row.metaWeight * 100).toFixed(1)} %</>
                                )}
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
                                  row.effectiveCoverageStatus === 'irrelevant'
                                    ? 'text-[#7D8FA8]'
                                    : row.effectiveCoverageStatus === 'strong'
                                    ? 'text-emerald-400'
                                    : row.effectiveCoverageStatus === 'solid'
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
                        <th className="py-2.5 px-3 text-right" title="Lanchester-Kampfkraft: Meta-Schaden × Haltbarkeit × Modellverlust-Faktor">
                          Kampfkraft
                        </th>
                        <th className="py-2.5 px-3 text-right">vs. T6/Term.</th>
                        <th className="py-2.5 px-3 text-right">vs. T12 Land R.</th>
                        <th className="py-2.5 px-3 text-right">Haltb./Pkt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A2434] text-xs">
                      {evaluation.unitRows.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-[#6E8099]">
                            Noch keine Einheiten in der Liste.
                          </td>
                        </tr>
                      ) : (
                        evaluation.unitRows.map((u) => {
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
                                {u.activeBuffChips.length > 0 && (
                                  <div className="flex flex-wrap gap-1 mt-0.5">
                                    {u.activeBuffChips.map((chip) => (
                                      <span
                                        key={chip}
                                        className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-cyan-500/15 border border-cyan-400/40 text-cyan-200"
                                      >
                                        ⚡ {chip}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <span
                                  title={roleTooltip}
                                  className={`inline-block text-[10px] font-semibold px-1.5 py-0.2 rounded border ${rolePillClass}`}
                                >
                                  {u.tacticalRole}
                                </span>
                                <div className="text-[10px] text-[#8C9DB5] mt-0.5">
                                  {u.primaryRole}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-[#E6EDF5]">
                                {u.totalPts}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-amber-300 font-semibold">
                                {(u.metaEfficiency * 100).toFixed(1)} %
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-sky-300 font-semibold">
                                {u.combatPowerIndex.toFixed(2)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                                {u.vsTeqModels.toFixed(1)} Mod.
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                                {u.vsT12Wounds.toFixed(1)} W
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
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
            </>
          )}
        </div>
      </div>

      {/* Per-Unit Buffs Modal */}
      {buffPickerEntryUid && (() => {
        const targetEntry = entries.find((e) => e.uid === buffPickerEntryUid);
        if (!targetEntry) return null;
        const targetDs = dsMap.get(targetEntry.datasheetId);
        if (!targetDs) return null;
        const evalRow = evaluation.unitRows.find((r) => r.uid === targetEntry.uid);
        const subtitleParts = [
          `${targetEntry.quantity > 1 ? `${targetEntry.quantity}× ` : ''}${targetEntry.unitSize} Mod.`,
          evalRow ? `${evalRow.totalPts} Pkt` : null,
          targetEntry.variantLabel || null,
          evalRow?.leaderName ? `+ ${evalRow.leaderName}` : null,
        ].filter(Boolean);
        return (
          <UnitBuffModal
            open={true}
            unitName={targetDs.name}
            unitSubtitle={subtitleParts.join(' · ')}
            buffs={targetEntry.buffs}
            onChange={(next) => handleUpdateEntry(targetEntry.uid, { buffs: next })}
            onClose={() => setBuffPickerEntryUid(null)}
          />
        );
      })()}

      {/* Warhammer 40K App Paste Import Modal */}
      {showPasteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs"
          onClick={() => setShowPasteModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Warhammer 40K App Liste einfügen"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[90vh] bg-[#0D1422] border border-[#253347] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Modal Header */}
            <div className="px-4 py-3 border-b border-[#1E2B3E] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#E6EDF5] flex items-center gap-2">
                  <ClipboardPaste className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>Armeeliste aus Warhammer 40K App einfügen</span>
                </h3>
                <p className="text-[11px] text-[#8C9DB5] mt-0.5">
                  Fraktion, Space-Marines-Orden, Truppgrößen, Waffen-Varianten und angeschlossene Leader werden automatisch erkannt.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                aria-label="Schließen"
                className="p-1.5 rounded-lg bg-[#101826] border border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleReadClipboard}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#101826] border border-[#253347] text-[#E6EDF5] hover:border-amber-500/60 hover:text-amber-200 transition-colors cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 text-amber-400" />
                  <span>Aus Zwischenablage einfügen</span>
                </button>
                {pasteText && (
                  <button
                    type="button"
                    onClick={() => {
                      setPasteText('');
                      setClipboardHint(null);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-[#8C9DB5] hover:text-rose-300 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    <span>Feld leeren</span>
                  </button>
                )}
              </div>

              {clipboardHint && (
                <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
                  {clipboardHint}
                </div>
              )}

              <textarea
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                rows={7}
                autoFocus
                placeholder={`Hier den kopierten Export-Text aus der Warhammer 40K App einfügen (Strg+V / Cmd+V)…\n\nBeispiel:\nMy Dark Angels Turnier Liste (1990 points)\nSpace Marines\nDark Angels\nStrike Force (2000 points)\n\nCHARACTERS\nLion El'Jonson (415 points)\n...`}
                className="w-full bg-[#0A0F1A] border border-[#253347] rounded-xl p-3 text-xs font-mono text-[#E6EDF5] placeholder:text-[#5B6E87] focus:outline-none focus:border-amber-500 resize-y"
              />

              {/* Live Parse Preview */}
              {parsedPreview && (
                <div className="space-y-3 pt-1">
                  {/* Detected Metadata Badges */}
                  <div className="rounded-xl bg-[#101826] border border-[#1E2B3E] p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-semibold text-[#E6EDF5]">
                          {parsedPreview.detectedFactionName}
                        </span>
                        {parsedPreview.detectedSubFaction && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[11px] font-medium">
                            {parsedPreview.detectedSubFaction}
                          </span>
                        )}
                        {parsedPreview.detectedFactionId &&
                          parsedPreview.detectedFactionId !== activeFactionId && (
                            <span className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/40 text-sky-200 text-[10px]">
                              Fraktion wechselt automatisch
                            </span>
                          )}
                        {parsedPreview.detectedDisposition && (
                          <span className="px-2 py-0.5 rounded-full bg-[#0A0F1A] border border-[#253347] text-[#CBD5E1] text-[10px]">
                            {parsedPreview.detectedDisposition}
                          </span>
                        )}
                        {parsedPreview.detectedPtsLimit && (
                          <span className="px-2 py-0.5 rounded-full bg-[#0A0F1A] border border-[#253347] text-[#94A3B8] font-mono text-[10px]">
                            Limit: {parsedPreview.detectedPtsLimit} Pkt
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-xs text-amber-300 font-semibold tabular-nums">
                        {parsedPreview.entries.reduce((s, e) => s + e.quantity, 0)} Einheiten ·{' '}
                        {parsedPreview.resolvedTotalPts} Pkt
                        {parsedPreview.declaredTotalPts !== null &&
                        parsedPreview.declaredTotalPts !== parsedPreview.resolvedTotalPts
                          ? ` (App: ${parsedPreview.declaredTotalPts})`
                          : ''}
                      </span>
                    </div>

                    {parsedPreview.detectedDetachment && (
                      <div className="text-[11px] text-[#8C9DB5]">
                        Detachment: <span className="text-[#CBD5E1]">{parsedPreview.detectedDetachment}</span>
                      </div>
                    )}
                  </div>

                  {/* Matched Entries Preview */}
                  {parsedPreview.entries.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/90">
                        Erkannte Einträge für Listen-Check ({parsedPreview.entries.length} Zeilen)
                      </div>
                      <div className="max-h-52 overflow-y-auto rounded-xl bg-[#0A0F1A] border border-[#1E2B3E] divide-y divide-[#182234]">
                        {parsedPreview.entries.map((entry) => {
                          const ds = dsMap.get(entry.datasheetId);
                          const leaderDs = entry.leaderId ? dsMap.get(entry.leaderId) : null;
                          const variants = ds
                            ? generateLoadoutVariants(ds, 'both', entry.unitSize, true)
                            : [];
                          const chosen =
                            (entry.variantLabel
                              ? variants.find((v) => v.variantLabel === entry.variantLabel)
                              : undefined) ?? variants[0];
                          const unitPts =
                            (chosen?.pts ?? (ds ? getDatasheetBasePts(ds) : 0)) +
                            (leaderDs ? getDatasheetBasePts(leaderDs) : 0);

                          return (
                            <div
                              key={entry.uid}
                              className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <span className="font-mono text-amber-300 font-semibold tabular-nums shrink-0">
                                  {entry.quantity}×
                                </span>
                                <span className="font-medium text-[#E6EDF5] truncate">
                                  {ds?.name ?? entry.datasheetId}
                                </span>
                                <span className="font-mono text-[10px] text-[#7D8FA8] tabular-nums">
                                  ({entry.unitSize} Mod.)
                                </span>
                                {entry.variantLabel && (
                                  <span className="px-1.5 py-0.2 rounded bg-sky-500/15 border border-sky-500/35 text-sky-200 text-[10px]">
                                    {entry.variantLabel}
                                  </span>
                                )}
                                {leaderDs && (
                                  <span className="px-1.5 py-0.2 rounded bg-violet-500/15 border border-violet-500/35 text-violet-200 text-[10px]">
                                    + {leaderDs.name}
                                  </span>
                                )}
                              </div>
                              <span className="font-mono text-[11px] text-[#CBD5E1] tabular-nums shrink-0">
                                {unitPts * entry.quantity} Pkt
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-200">
                      Es konnten keine Einheiten erkannt werden. Bitte kopiere den vollständigen Text-Export aus der Warhammer 40K App (inkl. Punkteangaben in Klammern wie <code>(255 points)</code>).
                    </div>
                  )}

                  {/* Unmatched Units Warning */}
                  {parsedPreview.unmatchedUnits.length > 0 && (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 p-3 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>
                          {parsedPreview.unmatchedUnits.length} Einheit
                          {parsedPreview.unmatchedUnits.length > 1 ? 'en' : ''} nicht im aktiven Snapshot gefunden:
                        </span>
                      </div>
                      <ul className="text-[11px] text-amber-200/85 space-y-0.5 pl-5 list-disc">
                        {parsedPreview.unmatchedUnits.map((u, idx) => (
                          <li key={`unm-${idx}`}>
                            <strong>{u.rawName}</strong> ({u.pts} Pkt)
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Informational Notes */}
                  {parsedPreview.notes.length > 0 && (
                    <div className="space-y-1 text-[11px] text-[#8C9DB5]">
                      {parsedPreview.notes.map((note, idx) => (
                        <div key={`note-${idx}`}>• {note}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-4 py-3 border-t border-[#1E2B3E] bg-[#0A0F1A]/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#101826] border border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5] cursor-pointer"
              >
                Abbrechen
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {entries.length > 0 &&
                  parsedPreview &&
                  parsedPreview.entries.length > 0 &&
                  (!parsedPreview.detectedFactionId ||
                    parsedPreview.detectedFactionId === activeFactionId) && (
                    <button
                      type="button"
                      onClick={() => handleApplyParsedList(true)}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#162235] border border-[#2C3E58] text-[#E6EDF5] hover:border-amber-500/50 hover:text-amber-200 transition-colors cursor-pointer"
                    >
                      An aktuelle Liste anhängen
                    </button>
                  )}
                <button
                  type="button"
                  disabled={!parsedPreview || parsedPreview.entries.length === 0}
                  onClick={() => handleApplyParsedList(false)}
                  className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0A0F1A] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  In Listen-Check übernehmen
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
