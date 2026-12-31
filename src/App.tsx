import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  ClipboardCheck,
  Copy,
  Crosshair,
  Database,
  Menu,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  ScrollText,
  SlidersHorizontal,
  Sparkles,
  Swords,
  X,
} from 'lucide-react';
import { CombatContext, DEFAULT_CTX, EMPTY_MODS, Modifiers, WeaponProfile } from './engine/crunch';
import { DEFAULT_11TH_RULES, ForceDisposition, RulesConfig } from './engine/rules';
import { UnitBuffs } from './engine/unitBuffs';
import { BootstrapPayload, DatasheetFull, DatasheetOverride } from './types/domain';
import {
  DEFAULT_RANKING_VIEW_STATE,
  RankingView,
  RankingViewState,
} from './components/RankingView';
import { BuffFinderView } from './components/BuffFinderView';
import { UnitDetailView } from './components/UnitDetailView';
import { MetaView } from './components/MetaView';
import { TournamentListsView } from './components/TournamentListsView';
import { MispricingView } from './components/MispricingView';
import { ImportParsedListPayload, ListCheckView } from './components/ListCheckView';
import { DataCareView } from './components/DataCareView';
import { SourcesView } from './components/SourcesView';
import { DatasheetEditorModal } from './components/DatasheetEditorModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import type { BattleDraft } from './components/BattleTestView';
import { getActiveModifierChips } from './components/ModifierPanel';
import {
  applyLocalOverrides,
  deleteLocalDatasheetOverride,
  importLocalDatasheetOverrides,
  saveLocalDatasheetOverride,
  saveLocalManualWeights,
} from './lib/offlineStore';
import { buildFactionMarkdownReport } from './lib/geminiExport';
import { DraftListEntry } from './analytics/listCheck';
import {
  buildStructuredListSections,
  EnrichedTournamentList,
} from './analytics/tournamentLists';
import {
  AddToListPayload,
  addUnitToDraftList,
  estimateDraftListPts,
  loadSavedList,
  saveDraftList,
} from './lib/draftListStore';
import { usePersistedState } from './lib/viewStateStore';

const BattleTestView = lazy(() => import('./components/BattleTestView'));

type NavTab =
  | 'ranking'
  | 'unit'
  | 'bufffinder'
  | 'meta'
  | 'lists'
  | 'mispricing'
  | 'listcheck'
  | 'battle'
  | 'datacare'
  | 'sources';

interface NavItem {
  id: NavTab;
  label: string;
  shortLabel: string;
  group: 'analyze' | 'system';
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'ranking', label: 'Fraktions-Ranking', shortLabel: 'Ranking', group: 'analyze', icon: BarChart3 },
  { id: 'listcheck', label: 'Listen-Check', shortLabel: 'Liste', group: 'analyze', icon: ClipboardCheck },
  { id: 'battle', label: 'Battle Test', shortLabel: 'Battle', group: 'analyze', icon: Swords },
  { id: 'unit', label: 'Einheit im Detail', shortLabel: 'Detail', group: 'analyze', icon: Crosshair },
  { id: 'bufffinder', label: 'Unit-Buff-Finder', shortLabel: 'Buffs', group: 'analyze', icon: Sparkles },
  { id: 'meta', label: 'Meta-Analyse', shortLabel: 'Meta', group: 'analyze', icon: Activity },
  { id: 'lists', label: 'Turnier-Listen', shortLabel: 'Listen', group: 'analyze', icon: ScrollText },
  { id: 'mispricing', label: 'Mispricing', shortLabel: 'Mispricing', group: 'analyze', icon: Scale },
  { id: 'datacare', label: 'Datenpflege & Import', shortLabel: 'Daten', group: 'system', icon: Database },
  { id: 'sources', label: 'Datenquellen', shortLabel: 'Quellen', group: 'system', icon: BookOpen },
];

const NAV_GROUPS: Array<{ key: 'analyze' | 'system'; title: string }> = [
  { key: 'analyze', title: 'Analyse & Listenbau' },
  { key: 'system', title: 'Daten & System' },
];

export default function App() {
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isStaticMode, setIsStaticMode] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);

  const [activeTab, setActiveTab] = usePersistedState<NavTab>(
    'app.activeTab',
    'ranking',
    (loaded, fb) => (NAV_ITEMS.some((n) => n.id === loaded) ? loaded : fb)
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [selectedSnapshot, setSelectedSnapshot] = useState<string>('');
  const [activeFactionId, setActiveFactionId] = usePersistedState<string>(
    'app.activeFactionId',
    'SM'
  );
  const [selectedUnitId, setSelectedUnitId] = usePersistedState<string>('app.selectedUnitId', '');
  const [buffFinderUnitId, setBuffFinderUnitId] = usePersistedState<string>(
    'bufffinder.unitId',
    ''
  );
  const [selectedUnitSize, setSelectedUnitSize] = useState<number | undefined>(undefined);
  const [selectedUnitWeapons, setSelectedUnitWeapons] = useState<WeaponProfile[] | undefined>(
    undefined
  );
  const [selectedUnitVariantLabel, setSelectedUnitVariantLabel] = useState<string | undefined>(
    undefined
  );
  const [selectedUnitLeaderId, setSelectedUnitLeaderId] = useState<string | null>(null);

  const [mods, setMods] = usePersistedState<Modifiers>('app.mods', () => ({ ...EMPTY_MODS }));
  const [ctx, setCtx] = usePersistedState<CombatContext>('app.ctx', () => ({ ...DEFAULT_CTX }));
  const [rules, setRules] = usePersistedState<RulesConfig>('app.rules', () => ({
    ...DEFAULT_11TH_RULES,
  }));
  const [rankingViewState, setRankingViewState] = usePersistedState<RankingViewState>(
    'ranking.viewState',
    DEFAULT_RANKING_VIEW_STATE
  );

  const [draftState, setDraftState] = useState<{ factionId: string; entries: DraftListEntry[] }>(
    () => ({
      factionId: activeFactionId,
      entries: loadSavedList(activeFactionId),
    })
  );
  const [draftSourceEventId, setDraftSourceEventId] = useState<string | null>(null);
  // Zuletzt erkannte Force Disposition der Liste je Fraktion (Import oder Turnierliste)
  const [draftDispositions, setDraftDispositions] = usePersistedState<
    Record<string, ForceDisposition>
  >('listcheck.dispositions', {});
  const rememberDisposition = useCallback(
    (factionId: string, disposition: ForceDisposition | '') => {
      if (disposition) setDraftDispositions((prev) => ({ ...prev, [factionId]: disposition }));
    },
    [setDraftDispositions]
  );
  // Seitenleiste einklappen; der Battle Test merkt sich das getrennt, weil er mehr Platz braucht
  const [navCollapsed, setNavCollapsed] = usePersistedState('nav.collapsed', { battle: true, other: false });
  const navArea = activeTab === 'battle' ? 'battle' : 'other';
  const navSlim = navCollapsed[navArea];
  const [battleLaunch, setBattleLaunch] = useState<BattleDraft | null>(null);
  const [listToast, setListToast] = useState<{ label: string; totalPts: number } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setDraftState({
      factionId: activeFactionId,
      entries: loadSavedList(activeFactionId),
    });
  }, [activeFactionId]);

  useEffect(() => {
    if (draftState.factionId === activeFactionId) {
      saveDraftList(draftState.factionId, draftState.entries);
    }
  }, [draftState, activeFactionId]);

  const draftEntries = useMemo(
    () => (draftState.factionId === activeFactionId ? draftState.entries : []),
    [draftState, activeFactionId]
  );

  const setDraftEntries = useCallback(
    (updater: React.SetStateAction<DraftListEntry[]>) => {
      setDraftState((prev) => {
        const base = prev.factionId === activeFactionId ? prev.entries : loadSavedList(activeFactionId);
        const next = typeof updater === 'function' ? updater(base) : updater;
        return { factionId: activeFactionId, entries: next };
      });
    },
    [activeFactionId]
  );

  const draftSummary = useMemo(
    () => estimateDraftListPts(draftEntries, data?.datasheets ?? []),
    [draftEntries, data?.datasheets]
  );

  const handleAddToList = useCallback(
    (payload: AddToListPayload) => {
      const dsList = data?.datasheets ?? [];
      const currentBase =
        draftState.factionId === activeFactionId ? draftState.entries : loadSavedList(activeFactionId);
      const nextEntries = addUnitToDraftList(currentBase, payload);
      setDraftState({ factionId: activeFactionId, entries: nextEntries });
      const nextSummary = estimateDraftListPts(nextEntries, dsList);
      const fallbackName = dsList.find((d) => d.id === payload.datasheetId)?.name ?? 'Einheit';
      setListToast({
        label: payload.displayName || fallbackName,
        totalPts: nextSummary.totalPts,
      });
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setListToast(null);
      }, 3200);
    },
    [activeFactionId, data?.datasheets, draftState]
  );

  const handleLoadTournamentListIntoCheck = useCallback(
    (entry: EnrichedTournamentList) => {
      if (!data || entry.units.length === 0) return;
      const targetFactionId = data.factions.some((f) => f.id === entry.factionId)
        ? entry.factionId
        : activeFactionId;
      const sections = buildStructuredListSections(entry);
      let nextEntries: DraftListEntry[] = [];

      for (const grp of sections.attachedGroups) {
        nextEntries = addUnitToDraftList(nextEntries, {
          datasheetId: grp.bodyguard.datasheetId,
          unitSize: grp.bodyguard.models,
          leaderId: grp.leaders[0]?.datasheetId ?? null,
        });
        for (let i = 1; i < grp.leaders.length; i++) {
          nextEntries = addUnitToDraftList(nextEntries, {
            datasheetId: grp.leaders[i].datasheetId,
            unitSize: grp.leaders[i].models,
            leaderId: null,
          });
        }
      }

      for (const rg of sections.roleGroups) {
        for (const u of rg.units) {
          nextEntries = addUnitToDraftList(nextEntries, {
            datasheetId: u.datasheetId,
            unitSize: u.models,
            leaderId: null,
          });
        }
      }

      saveDraftList(targetFactionId, nextEntries);
      setActiveFactionId(targetFactionId);
      setDraftState({ factionId: targetFactionId, entries: nextEntries });
      setDraftSourceEventId(entry.eventId);
      rememberDisposition(targetFactionId, entry.disposition);
      setActiveTab('listcheck');
    },
    [data, activeFactionId, setActiveFactionId, setActiveTab, rememberDisposition]
  );

  const handleImportParsedList = useCallback(
    (payload: ImportParsedListPayload) => {
      if (!data || payload.entries.length === 0) return;
      const targetFactionId =
        payload.factionId && data.factions.some((f) => f.id === payload.factionId)
          ? payload.factionId
          : activeFactionId;

      let nextEntries: DraftListEntry[] = payload.append
        ? draftState.factionId === targetFactionId
          ? [...draftState.entries]
          : loadSavedList(targetFactionId)
        : [];

      for (const item of payload.entries) {
        for (let q = 0; q < Math.max(1, item.quantity); q++) {
          nextEntries = addUnitToDraftList(nextEntries, {
            datasheetId: item.datasheetId,
            unitSize: item.unitSize,
            variantLabel: item.variantLabel,
            leaderId: item.leaderId ?? null,
            buffs: item.buffs,
          });
        }
      }

      saveDraftList(targetFactionId, nextEntries);
      if (targetFactionId !== activeFactionId) {
        setActiveFactionId(targetFactionId);
      }
      setDraftState({ factionId: targetFactionId, entries: nextEntries });
      if (!payload.append) {
        rememberDisposition(targetFactionId, payload.disposition ?? '');
        setDraftSourceEventId(null);
      }
    },
    [data, activeFactionId, draftState, setActiveFactionId, rememberDisposition]
  );

  const handleUpdateRankingViewState = useCallback((patch: Partial<RankingViewState>) => {
    setRankingViewState((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleApplyBuffToUnit = useCallback(
    (datasheet: DatasheetFull, nextBuffs: UnitBuffs | undefined) => {
      const sizes = datasheet.costs.map((c) => c.models).filter((m) => m > 0);
      const minSize = sizes.length > 0 ? Math.min(...sizes) : 1;
      const key = `${datasheet.id}:${minSize}`;
      setRankingViewState((prev) => {
        const nextMap = { ...(prev.unitBuffsByRow ?? {}) };
        if (nextBuffs && Object.keys(nextBuffs).length > 0) {
          nextMap[key] = nextBuffs;
        } else {
          delete nextMap[key];
        }
        return { ...prev, unitBuffsByRow: nextMap };
      });
    },
    []
  );

  const loadBootstrap = useCallback(async (snap?: string) => {
    setLoading(true);
    setError(null);
    try {
      let rawPayload: BootstrapPayload | null = null;
      let staticFallback = false;

      try {
        const qs = snap ? `?snapshot=${encodeURIComponent(snap)}` : '';
        const resp = await fetch(`/api/bootstrap${qs}`);
        const contentType = resp.headers.get('content-type') || '';
        if (resp.ok && contentType.includes('application/json')) {
          rawPayload = (await resp.json()) as BootstrapPayload;
        }
      } catch {
        // Live Express server not reachable -> fall back to bundled static snapshot
      }

      if (!rawPayload) {
        const baseUrl = import.meta.env.BASE_URL || '/';
        const staticUrl = `${baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`}static-bootstrap.json`;
        const staticResp = await fetch(staticUrl);
        if (!staticResp.ok) {
          throw new Error('Lokale Daten konnten nicht geladen werden.');
        }
        rawPayload = (await staticResp.json()) as BootstrapPayload;
        staticFallback = true;
      }

      const payload = applyLocalOverrides(rawPayload);
      setIsStaticMode(staticFallback);
      setData(payload);
      setSelectedSnapshot(payload.activeSnapshot);

      // Ensure activeFactionId exists in loaded snapshot (keep 'ALL' valid)
      if (
        activeFactionId !== 'ALL' &&
        payload.factions.length > 0 &&
        !payload.factions.some((f: { id: string }) => f.id === activeFactionId)
      ) {
        setActiveFactionId(payload.factions[0].id);
      }
      if (!selectedUnitId && payload.datasheets.length > 0) {
        setSelectedUnitId(payload.datasheets[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verbindungsfehler zum Server.');
    } finally {
      setLoading(false);
    }
  }, [activeFactionId, selectedUnitId]);

  useEffect(() => {
    loadBootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const factionDatasheets = useMemo(() => {
    if (!data) return [];
    if (activeFactionId === 'ALL') return data.datasheets;
    return data.datasheets.filter((d) => d.faction_id === activeFactionId);
  }, [data, activeFactionId]);

  const activeDatasheet = useMemo(() => {
    if (!data || data.datasheets.length === 0) return null;
    return (
      data.datasheets.find((d) => d.id === selectedUnitId) ??
      factionDatasheets[0] ??
      data.datasheets[0]
    );
  }, [data, selectedUnitId, factionDatasheets]);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [activeTab, selectedUnitId]);

  const handleSelectUnit = (
    datasheetId: string,
    unitSize?: number,
    initialWeapons?: WeaponProfile[],
    initialVariantLabel?: string,
    initialLeaderId?: string | null
  ) => {
    setSelectedUnitId(datasheetId);
    setSelectedUnitSize(unitSize);
    setSelectedUnitWeapons(initialWeapons);
    setSelectedUnitVariantLabel(initialVariantLabel);
    setSelectedUnitLeaderId(initialLeaderId ?? null);
    setActiveTab('unit');
  };

  const [editingDatasheetId, setEditingDatasheetId] = useState<string | null>(null);

  const editingDatasheet = useMemo(() => {
    if (!data || !editingDatasheetId) return null;
    return data.datasheets.find((d) => d.id === editingDatasheetId) ?? null;
  }, [data, editingDatasheetId]);

  const handleSaveDatasheetOverride = async (ov: DatasheetOverride) => {
    if (!isStaticMode) {
      try {
        const resp = await fetch('/api/overrides/datasheet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ov),
        });
        if (resp.ok) {
          await loadBootstrap(selectedSnapshot);
          return;
        }
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || 'Speichern fehlgeschlagen.');
      } catch (err) {
        // Only fall back to localStorage on network/offline failure
        if (err instanceof TypeError) {
          saveLocalDatasheetOverride(ov);
          await loadBootstrap(selectedSnapshot);
          return;
        }
        throw err;
      }
    }
    saveLocalDatasheetOverride(ov);
    await loadBootstrap(selectedSnapshot);
  };

  const handleResetDatasheetOverride = async (datasheetId: string) => {
    if (!isStaticMode) {
      try {
        const resp = await fetch(`/api/overrides/datasheet/${encodeURIComponent(datasheetId)}`, {
          method: 'DELETE',
        });
        if (resp.ok) {
          deleteLocalDatasheetOverride(datasheetId);
          await loadBootstrap(selectedSnapshot);
          return;
        }
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || 'Zurücksetzen fehlgeschlagen.');
      } catch (err) {
        if (err instanceof TypeError) {
          deleteLocalDatasheetOverride(datasheetId);
          await loadBootstrap(selectedSnapshot);
          return;
        }
        throw err;
      }
    }
    deleteLocalDatasheetOverride(datasheetId);
    await loadBootstrap(selectedSnapshot);
  };

  const handleImportDatasheetOverrides = async (raw: unknown): Promise<number> => {
    if (!isStaticMode) {
      const resp = await fetch('/api/overrides/datasheet/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overrides: raw }),
      });
      const resData = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(resData.error || 'Import fehlgeschlagen.');
      }
      await loadBootstrap(selectedSnapshot);
      return Number(resData.imported) || 0;
    }
    const count = importLocalDatasheetOverrides(raw);
    await loadBootstrap(selectedSnapshot);
    return count;
  };

  const handleSaveManualWeights = async (weights: Record<string, number>) => {
    if (!isStaticMode) {
      try {
        const resp = await fetch('/api/archetypes/weights', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weights }),
        });
        if (resp.ok) {
          await loadBootstrap(selectedSnapshot);
          return;
        }
      } catch {
        // Offline -> fall back to browser localStorage
      }
    }
    saveLocalManualWeights(weights);
    setData((prev) => (prev ? applyLocalOverrides(prev) : prev));
  };

  const handleCopyGeminiReport = async () => {
    if (!data) return;
    const md = buildFactionMarkdownReport(data, activeFactionId, rules);
    try {
      await navigator.clipboard.writeText(md);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = md;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedReport(true);
    window.setTimeout(() => setCopiedReport(false), 2400);
  };

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeTab)!;
  const activeFactionName =
    activeFactionId === 'ALL'
      ? 'Alle Fraktionen'
      : data?.factions.find((f) => f.id === activeFactionId)?.name ?? activeFactionId;

  const battleDraft = useMemo<BattleDraft>(
    () => ({
      entries: draftEntries,
      label: `${activeFactionName} · ${draftSummary.totalPts} Pkt`,
      factionId: activeFactionId,
      disposition: draftDispositions[activeFactionId] ?? '',
    }),
    [draftEntries, activeFactionName, draftSummary.totalPts, activeFactionId, draftDispositions]
  );
  const handleBattleLaunched = useCallback(() => setBattleLaunch(null), []);

  const openAttentionCount =
    (data?.nameAliases.filter((a) => !a.confirmed).length ?? 0) +
    (data?.parseIssues.length ?? 0);

  const activeModifierChips = useMemo(() => getActiveModifierChips(mods, ctx), [mods, ctx]);

  const renderNavGroups = (onAfterSelect?: () => void, slim = false) => (
    <div className="space-y-4">
      {NAV_GROUPS.map((grp) => (
        <div key={grp.key}>
          {!slim && (
            <div className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#5B6E87]">
              {grp.title}
            </div>
          )}
          <div className="space-y-0.5">
            {NAV_ITEMS.filter((it) => it.group === grp.key).map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    onAfterSelect?.();
                  }}
                  title={slim ? item.label : undefined}
                  aria-label={slim ? item.label : undefined}
                  className={`relative w-full flex items-center ${slim ? 'justify-center' : 'justify-between'} gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#162235] text-amber-300'
                      : 'text-[#94A3B8] hover:text-[#E6EDF5] hover:bg-[#131C2B]'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-amber-400"
                    />
                  )}
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    {!slim && <span className="truncate">{item.label}</span>}
                  </span>
                  {!slim && item.id === 'listcheck' && draftSummary.activations > 0 && (
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 tabular-nums shrink-0">
                      {draftSummary.totalPts} Pkt
                    </span>
                  )}
                  {!slim && item.id === 'lists' && data && data.lists.length > 0 && (
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-full bg-[#162235] text-[#94A3B8] tabular-nums shrink-0">
                      {data.lists.length}
                    </span>
                  )}
                  {!slim && item.id === 'datacare' && openAttentionCount > 0 && (
                    <span className="font-mono text-xs text-amber-400 tabular-nums shrink-0">
                      {openAttentionCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0A0F1A] text-[#E6EDF5] flex">
      {/* Desktop-Seitenleiste (256px, eingeklappt nur Symbole) */}
      <aside
        className={`hidden lg:flex lg:flex-col ${navSlim ? 'w-14' : 'w-64'} shrink-0 bg-[#0D1422] border-r border-[#1E2B3E] sticky top-0 h-screen`}
      >
        <div className={`border-b border-[#1E2B3E] flex items-center ${navSlim ? 'justify-center h-14' : 'justify-between pl-5 pr-3 py-4'}`}>
          {!navSlim && (
            <div className="min-w-0">
              <div className="font-display font-bold text-base tracking-tight text-[#E6EDF5] whitespace-nowrap">
                40k Meta-Analyzer
              </div>
              <div className="text-xs text-[#6E8099] mt-0.5">
                11. Edition · Mathhammer &amp; Meta
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setNavCollapsed((v) => ({ ...v, [navArea]: !v[navArea] }))}
            aria-expanded={!navSlim}
            aria-label={navSlim ? 'Seitenleiste ausklappen' : 'Seitenleiste einklappen'}
            title={navSlim ? 'Seitenleiste ausklappen' : 'Seitenleiste einklappen'}
            className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#E6EDF5] hover:bg-[#131C2B] cursor-pointer"
          >
            {navSlim ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        <nav className={`flex-1 overflow-y-auto ${navSlim ? 'px-1.5 py-3' : 'p-3'}`}>
          {renderNavGroups(undefined, navSlim)}
        </nav>

        {!navSlim && (
          <div className="p-4 border-t border-[#1E2B3E] space-y-2 text-[11px] text-[#6E8099]">
            <PWAInstallButton />
            <div className="space-y-1">
              <div>powered by Wahapedia</div>
              <div>Turnierdaten: Tabletop Herald</div>
            </div>
          </div>
        )}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-[#0D1422] border-r border-[#1E2B3E] h-full flex flex-col">
            <div className="px-4 py-3.5 border-b border-[#1E2B3E] flex items-center justify-between">
              <span className="font-display font-bold text-sm text-[#E6EDF5]">
                40k Meta-Analyzer
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1 text-[#94A3B8] hover:text-[#E6EDF5]"
                aria-label="Menü schließen"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 overflow-y-auto">
              {renderNavGroups(() => setMobileNavOpen(false))}
            </nav>
            <div className="p-3 border-t border-[#1E2B3E] space-y-2">
              {data && (
                <button
                  type="button"
                  onClick={() => {
                    handleCopyGeminiReport();
                    setMobileNavOpen(false);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-[#111827] border border-[#253347] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:text-amber-200 hover:border-amber-500/50 transition-colors cursor-pointer"
                >
                  {copiedReport ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedReport ? 'Bericht kopiert ✓' : 'Für Gemini kopieren'}</span>
                </button>
              )}
              <PWAInstallButton />
            </div>
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb + global active modifiers on left, Faction & Snapshot controls on right */}
        <header className="sticky top-0 z-30 h-14 px-4 lg:px-6 bg-[#0A0F1A]/95 backdrop-blur border-b border-[#1E2B3E] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-[#94A3B8] hover:text-[#E6EDF5]"
              aria-label="Menü öffnen"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-[#6E8099] hidden sm:inline">40k Analyzer</span>
              <span className="text-[#475569] hidden sm:inline">/</span>
              <span className="font-semibold text-[#E6EDF5] truncate">
                {activeNavMeta.label}
              </span>
              <span className="text-[#475569] hidden md:inline">·</span>
              <span className="text-xs text-[#8C9DB5] hidden md:inline truncate">
                {activeFactionName}
              </span>
            </div>

            {draftSummary.activations > 0 && activeTab !== 'listcheck' && (
              <button
                type="button"
                onClick={() => setActiveTab('listcheck')}
                title="Zur aktuellen Armeeliste wechseln"
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#162235] border border-amber-500/35 text-[11px] font-medium text-amber-200 hover:border-amber-400 transition-colors shrink-0 cursor-pointer"
              >
                <ClipboardCheck className="w-3 h-3 text-amber-400" />
                <span className="font-mono tabular-nums">Liste: {draftSummary.totalPts} Pkt</span>
              </button>
            )}

            {activeModifierChips.length > 0 && (
              <div
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/35 text-[11px] font-medium text-amber-200 shrink-0"
                title={`Aktive Modifikatoren: ${activeModifierChips.join(', ')}`}
              >
                <SlidersHorizontal className="w-3 h-3 text-amber-400" />
                <span className="font-mono tabular-nums">
                  {activeModifierChips.length} Buff{activeModifierChips.length > 1 ? 's' : ''} aktiv
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMods({ ...EMPTY_MODS });
                    setCtx({ ...DEFAULT_CTX });
                  }}
                  title="Alle Modifikatoren & Kontext zurücksetzen"
                  className="ml-0.5 text-amber-300/80 hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>

          {data && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyGeminiReport}
                title="Ranking, Meta & Mispricing der aktiven Fraktion als Markdown für Gemini kopieren"
                className="hidden md:inline-flex items-center gap-1.5 bg-[#101826] border border-[#253347] hover:border-amber-500/60 hover:text-amber-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] transition-colors cursor-pointer whitespace-nowrap"
              >
                {copiedReport ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedReport ? 'Kopiert ✓' : 'Für Gemini kopieren'}</span>
              </button>
              <div className="hidden sm:block">
                <PWAInstallButton compact />
              </div>
              <select
                aria-label="Fraktion auswählen"
                value={activeFactionId}
                onChange={(e) => {
                  const nextF = e.target.value;
                  setActiveFactionId(nextF);
                  handleUpdateRankingViewState({
                    selectedSubFactions: [],
                    ...(nextF === 'ALL' ? { expandAllLeaders: false } : {}),
                  });
                  const firstUnit = data.datasheets.find(
                    (d) => nextF === 'ALL' || d.faction_id === nextF
                  );
                  if (firstUnit) setSelectedUnitId(firstUnit.id);
                  setBuffFinderUnitId('');
                }}
                className="bg-[#101826] border border-[#253347] rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-medium text-[#E6EDF5] focus:outline-none focus:border-amber-500 cursor-pointer max-w-[160px] sm:max-w-none"
              >
                {data.factions.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
                <option value="ALL">Alle Fraktionen</option>
              </select>

              <select
                aria-label="Snapshot auswählen"
                value={selectedSnapshot}
                onChange={(e) => {
                  setSelectedSnapshot(e.target.value);
                  loadBootstrap(e.target.value);
                }}
                className="hidden sm:block bg-[#101826] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs font-mono text-[#CBD5E1] focus:outline-none focus:border-amber-500 cursor-pointer"
              >
                {data.snapshots.map((s) => (
                  <option key={s.snapshot} value={s.snapshot}>
                    {s.snapshot}
                  </option>
                ))}
              </select>
            </div>
          )}
        </header>

        {/* Main Content Viewport */}
        <main
          className={`flex-1 pb-20 w-full mx-auto ${
            activeTab === 'battle' ? 'p-3 lg:pb-3' : 'p-3 sm:p-4 lg:p-6 lg:pb-6 max-w-[1480px]'
          }`}
        >
          {loading && !data ? (
            <div className="space-y-4">
              <div className="h-24 bg-[#111827] border border-[#1F2A3C] rounded-lg animate-pulse" />
              <div className="h-96 bg-[#111827] border border-[#1F2A3C] rounded-lg animate-pulse" />
            </div>
          ) : error ? (
            <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-4 text-sm text-red-300 space-y-3">
              <div>{error}</div>
              <button
                type="button"
                onClick={() => loadBootstrap(selectedSnapshot)}
                className="px-3 py-1.5 text-xs font-medium bg-red-500/20 hover:bg-red-500/30 rounded text-red-200 cursor-pointer"
              >
                Erneut versuchen
              </button>
            </div>
          ) : data ? (
            <>
              {activeTab === 'ranking' && (
                <RankingView
                  activeFactionId={activeFactionId}
                  factionDatasheets={factionDatasheets}
                  allDatasheets={data.datasheets}
                  archetypes={data.archetypes}
                  listUnits={data.listUnits}
                  mods={mods}
                  ctx={ctx}
                  rules={rules}
                  viewState={rankingViewState}
                  onChangeViewState={handleUpdateRankingViewState}
                  onChangeMods={setMods}
                  onChangeCtx={setCtx}
                  onSelectUnit={handleSelectUnit}
                  onAddToList={handleAddToList}
                  onSaveManualWeights={handleSaveManualWeights}
                />
              )}

              {activeTab === 'unit' && activeDatasheet && (
                <UnitDetailView
                  datasheet={activeDatasheet}
                  initialUnitSize={selectedUnitSize}
                  initialWeapons={selectedUnitWeapons}
                  initialVariantLabel={selectedUnitVariantLabel}
                  initialLeaderId={selectedUnitLeaderId}
                  initialAbilityMode={rankingViewState.abilityMode}
                  allowedSubFactions={
                    activeFactionId === 'SM' ? rankingViewState.selectedSubFactions : undefined
                  }
                  allDatasheets={data.datasheets}
                  archetypes={data.archetypes}
                  mods={mods}
                  ctx={ctx}
                  rules={rules}
                  onChangeMods={setMods}
                  onChangeCtx={setCtx}
                  onSelectUnit={(id, sz) => {
                    setSelectedUnitId(id);
                    setSelectedUnitSize(sz);
                    setSelectedUnitWeapons(undefined);
                    setSelectedUnitVariantLabel(undefined);
                    setSelectedUnitLeaderId(null);
                  }}
                  onAddToList={handleAddToList}
                  onBackToRanking={() => setActiveTab('ranking')}
                  onOpenBuffFinder={(id) => {
                    setBuffFinderUnitId(id);
                    setActiveTab('bufffinder');
                  }}
                  onEditDatasheet={(id) => setEditingDatasheetId(id)}
                  onRefresh={() => loadBootstrap(selectedSnapshot)}
                  isStaticMode={isStaticMode}
                />
              )}

              {activeTab === 'bufffinder' && (
                <BuffFinderView
                  activeFactionId={activeFactionId}
                  factions={data.factions}
                  factionDatasheets={factionDatasheets}
                  allDatasheets={data.datasheets}
                  detachments={data.detachments}
                  buffRules={data.buffRules ?? []}
                  selectedUnitId={buffFinderUnitId}
                  onChangeSelectedUnitId={setBuffFinderUnitId}
                  onOpenUnitDetail={(id) => handleSelectUnit(id)}
                  unitBuffsByRow={rankingViewState.unitBuffsByRow ?? {}}
                  onApplyBuffToUnit={handleApplyBuffToUnit}
                  onOpenRanking={() => setActiveTab('ranking')}
                  onRefresh={() => loadBootstrap(selectedSnapshot)}
                  isStaticMode={isStaticMode}
                />
              )}

              {activeTab === 'meta' && (
                <MetaView
                  activeFactionId={activeFactionId}
                  events={data.events}
                  participants={data.participants}
                  lists={data.lists}
                  listUnits={data.listUnits}
                  games={data.games}
                  datasheets={data.datasheets}
                  archetypes={data.archetypes}
                  pointChanges={data.pointChanges}
                  rules={rules}
                  onSelectUnit={handleSelectUnit}
                />
              )}

              {activeTab === 'lists' && (
                <TournamentListsView
                  events={data.events}
                  participants={data.participants}
                  lists={data.lists}
                  listUnits={data.listUnits}
                  listAttachments={data.listAttachments ?? []}
                  games={data.games}
                  factions={data.factions}
                  detachments={data.detachments}
                  datasheets={data.datasheets}
                  isStaticMode={isStaticMode}
                  onSelectUnit={handleSelectUnit}
                  onLoadIntoListCheck={handleLoadTournamentListIntoCheck}
                />
              )}

              {activeTab === 'mispricing' && (
                <MispricingView
                  activeFactionId={activeFactionId}
                  factions={data.factions}
                  datasheets={data.datasheets}
                  archetypes={data.archetypes}
                  events={data.events}
                  participants={data.participants}
                  lists={data.lists}
                  listUnits={data.listUnits}
                  listAttachments={data.listAttachments ?? []}
                  games={data.games}
                  rules={rules}
                  onSelectUnit={handleSelectUnit}
                  onAddToList={handleAddToList}
                />
              )}

              {activeTab === 'listcheck' && (
                <ListCheckView
                  activeFactionId={activeFactionId}
                  factionName={activeFactionName}
                  factions={data.factions}
                  detachments={data.detachments}
                  nameAliases={data.nameAliases}
                  factionDatasheets={factionDatasheets}
                  allDatasheets={data.datasheets}
                  archetypes={data.archetypes}
                  events={data.events}
                  participants={data.participants}
                  lists={data.lists}
                  listUnits={data.listUnits}
                  listAttachments={data.listAttachments ?? []}
                  games={data.games}
                  mods={mods}
                  ctx={ctx}
                  rules={rules}
                  entries={draftEntries}
                  onChangeEntries={setDraftEntries}
                  onImportParsedList={handleImportParsedList}
                  sourceEventId={draftSourceEventId}
                  initialSubFactions={
                    activeFactionId === 'SM' ? rankingViewState.selectedSubFactions : undefined
                  }
                  onSelectUnit={handleSelectUnit}
                  onDispositionDetected={(d) => rememberDisposition(activeFactionId, d)}
                  onOpenBattle={() => {
                    setBattleLaunch(battleDraft);
                    setActiveTab('battle');
                  }}
                />
              )}

              {activeTab === 'battle' && (
                <Suspense
                  fallback={
                    <div className="h-96 bg-[#111827] border border-[#1F2A3C] rounded-lg animate-pulse" />
                  }
                >
                  <BattleTestView
                    data={data}
                    draft={battleDraft}
                    launch={battleLaunch}
                    onLaunched={handleBattleLaunched}
                    onOpenListCheck={() => setActiveTab('listcheck')}
                    mods={mods}
                    ctx={ctx}
                    rules={rules}
                  />
                </Suspense>
              )}

              {activeTab === 'datacare' && (
                <DataCareView
                  activeSnapshot={data.activeSnapshot}
                  snapshots={data.snapshots}
                  events={data.events}
                  hasDemoEvents={data.events.some((e) => e.source === 'demo')}
                  datasheets={data.datasheets}
                  nameAliases={data.nameAliases}
                  parseIssues={data.parseIssues}
                  heraldConfigured={data.metaStatus.heraldConfigured}
                  rules={rules}
                  onChangeRules={setRules}
                  onRefresh={() => loadBootstrap(selectedSnapshot)}
                  isStaticMode={isStaticMode}
                  onEditDatasheet={(id) => setEditingDatasheetId(id)}
                  onResetDatasheetOverride={handleResetDatasheetOverride}
                  onImportDatasheetOverrides={handleImportDatasheetOverrides}
                />
              )}

              {activeTab === 'sources' && <SourcesView data={data} />}
            </>
          ) : null}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Schnellnavigation"
        className="fixed bottom-0 inset-x-0 z-40 lg:hidden bg-[#0D1422]/95 backdrop-blur-md border-t border-[#1E2B3E] pb-safe"
      >
        <div className="grid grid-cols-5 h-14">
          {(['ranking', 'listcheck', 'unit', 'meta'] as NavTab[]).map((id) => {
            const item = NAV_ITEMS.find((n) => n.id === id)!;
            const Icon = item.icon;
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
                  active ? 'text-amber-300' : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                }`}
              >
                <span className="relative">
                  <Icon className="w-4 h-4" />
                  {id === 'listcheck' && draftSummary.activations > 0 && (
                    <span className="absolute -top-1 -right-2 min-w-[14px] h-3.5 px-1 rounded-full bg-amber-500 text-[#0A0F1A] font-mono text-[9px] font-bold flex items-center justify-center">
                      {draftSummary.activations}
                    </span>
                  )}
                </span>
                <span className="truncate max-w-full px-1">{item.shortLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
              ['battle', 'bufffinder', 'lists', 'mispricing', 'datacare', 'sources'].includes(activeTab)
                ? 'text-amber-300'
                : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
            }`}
          >
            <MoreHorizontal className="w-4 h-4" />
            <span>Mehr</span>
          </button>
        </div>
      </nav>

      {listToast && (
        <div className="fixed bottom-16 lg:bottom-5 right-3 sm:right-5 z-50 max-w-sm bg-[#101826] border border-emerald-500/45 rounded-xl px-3.5 py-2.5 shadow-2xl flex items-center gap-3 animate-slide-in-up">
          <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
            <Check className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-[#E6EDF5] truncate">
              {listToast.label} hinzugefügt
            </div>
            <div className="text-[11px] font-mono text-[#8C9DB5] tabular-nums">
              Liste: {listToast.totalPts} Pkt
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setListToast(null);
              setActiveTab('listcheck');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0A0F1A] transition-colors cursor-pointer shrink-0"
          >
            <span>Zur Liste</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      )}

      <DatasheetEditorModal
        open={Boolean(editingDatasheet)}
        datasheet={editingDatasheet}
        isStaticMode={isStaticMode}
        onClose={() => setEditingDatasheetId(null)}
        onSave={handleSaveDatasheetOverride}
        onReset={handleResetDatasheetOverride}
      />

      <OfflineIndicator />
    </div>
  );
}
