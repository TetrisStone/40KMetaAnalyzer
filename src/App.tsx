import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Check,
  ClipboardCheck,
  Copy,
  Crosshair,
  Database,
  Menu,
  Scale,
  X,
} from 'lucide-react';
import { CombatContext, DEFAULT_CTX, EMPTY_MODS, Modifiers, WeaponProfile } from './engine/crunch';
import { DEFAULT_11TH_RULES, RulesConfig } from './engine/rules';
import { BootstrapPayload } from './types/domain';
import {
  DEFAULT_RANKING_VIEW_STATE,
  RankingView,
  RankingViewState,
} from './components/RankingView';
import { UnitDetailView } from './components/UnitDetailView';
import { MetaView } from './components/MetaView';
import { MispricingView } from './components/MispricingView';
import { ListCheckView } from './components/ListCheckView';
import { DataCareView } from './components/DataCareView';
import { SourcesView } from './components/SourcesView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { applyLocalOverrides, saveLocalManualWeights } from './lib/offlineStore';
import { buildFactionMarkdownReport } from './lib/geminiExport';

type NavTab = 'ranking' | 'unit' | 'meta' | 'mispricing' | 'listcheck' | 'datacare' | 'sources';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'ranking', label: 'Fraktions-Ranking', icon: BarChart3 },
  { id: 'unit', label: 'Einheit im Detail', icon: Crosshair },
  { id: 'meta', label: 'Meta-Analyse', icon: Activity },
  { id: 'mispricing', label: 'Mispricing', icon: Scale },
  { id: 'listcheck', label: 'Listen-Check', icon: ClipboardCheck },
  { id: 'datacare', label: 'Datenpflege & Import', icon: Database },
  { id: 'sources', label: 'Datenquellen', icon: BookOpen },
];

export default function App() {
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isStaticMode, setIsStaticMode] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('ranking');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [selectedSnapshot, setSelectedSnapshot] = useState<string>('');
  const [activeFactionId, setActiveFactionId] = useState<string>('SM');
  const [selectedUnitId, setSelectedUnitId] = useState<string>('');
  const [selectedUnitSize, setSelectedUnitSize] = useState<number | undefined>(undefined);
  const [selectedUnitWeapons, setSelectedUnitWeapons] = useState<WeaponProfile[] | undefined>(
    undefined
  );
  const [selectedUnitVariantLabel, setSelectedUnitVariantLabel] = useState<string | undefined>(
    undefined
  );
  const [selectedUnitLeaderId, setSelectedUnitLeaderId] = useState<string | null>(null);

  const [mods, setMods] = useState<Modifiers>({ ...EMPTY_MODS });
  const [ctx, setCtx] = useState<CombatContext>({ ...DEFAULT_CTX });
  const [rules, setRules] = useState<RulesConfig>({ ...DEFAULT_11TH_RULES });
  const [rankingViewState, setRankingViewState] = useState<RankingViewState>(
    DEFAULT_RANKING_VIEW_STATE
  );

  const handleUpdateRankingViewState = useCallback((patch: Partial<RankingViewState>) => {
    setRankingViewState((prev) => ({ ...prev, ...patch }));
  }, []);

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

      // Ensure activeFactionId exists in loaded snapshot
      if (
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

  const openAttentionCount =
    (data?.nameAliases.filter((a) => !a.confirmed).length ?? 0) +
    (data?.parseIssues.length ?? 0);

  return (
    <div className="min-h-screen bg-[#0B111B] text-[#E6EDF5] flex">
      {/* Desktop Fixed Sidebar (256px) */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-[#0E1522] border-r border-[#1F2A3C] sticky top-0 h-screen">
        <div className="px-5 py-4 border-b border-[#1F2A3C]">
          <div className="font-display font-bold text-base tracking-tight text-[#E6EDF5] whitespace-nowrap">
            40k Meta-Analyzer
          </div>
          <div className="text-xs text-[#6E8099] mt-0.5">
            11. Edition · Mathhammer &amp; Meta
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#182334] text-amber-300'
                    : 'text-[#94A3B8] hover:text-[#E6EDF5] hover:bg-[#131C2B]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'datacare' && openAttentionCount > 0 && (
                  <span className="font-mono text-xs text-amber-400 tabular-nums shrink-0">
                    {openAttentionCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#1F2A3C] space-y-2 text-[11px] text-[#6E8099]">
          <PWAInstallButton />
          <div className="space-y-1">
            <div>powered by Wahapedia</div>
            <div>Turnierdaten: Tabletop Herald</div>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] bg-[#0E1522] border-r border-[#1F2A3C] h-full flex flex-col">
            <div className="px-4 py-3.5 border-b border-[#1F2A3C] flex items-center justify-between">
              <span className="font-display font-bold text-sm text-[#E6EDF5]">
                40k Meta-Analyzer
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1 text-[#94A3B8] hover:text-[#E6EDF5]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium ${
                      active ? 'bg-[#182334] text-amber-300' : 'text-[#94A3B8]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-[#1F2A3C] space-y-2">
              {data && (
                <button
                  type="button"
                  onClick={() => {
                    handleCopyGeminiReport();
                    setMobileNavOpen(false);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 rounded-md bg-[#111827] border border-[#253347] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:text-amber-200 hover:border-amber-500/50 transition-colors cursor-pointer"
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
        {/* Top Bar Contract: Breadcrumb on left, global Faction & Snapshot controls on right */}
        <header className="sticky top-0 z-30 h-14 px-4 lg:px-6 bg-[#0B111B]/95 backdrop-blur border-b border-[#1F2A3C] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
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
          </div>

          {data && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyGeminiReport}
                title="Ranking, Meta & Mispricing der aktiven Fraktion als Markdown für Gemini kopieren"
                className="hidden md:inline-flex items-center gap-1.5 bg-[#111827] border border-[#253347] hover:border-amber-500/60 hover:text-amber-200 rounded-md px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] transition-colors cursor-pointer whitespace-nowrap"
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
                }}
                className="bg-[#111827] border border-[#253347] rounded-md px-3 py-1.5 text-xs font-medium text-[#E6EDF5] focus:outline-none focus:border-amber-500 cursor-pointer"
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
                className="hidden sm:block bg-[#111827] border border-[#253347] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#CBD5E1] focus:outline-none focus:border-amber-500 cursor-pointer"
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
        <main className="flex-1 p-4 lg:p-6 max-w-[1480px] w-full mx-auto">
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
                  onBackToRanking={() => setActiveTab('ranking')}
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
                />
              )}

              {activeTab === 'listcheck' && (
                <ListCheckView
                  activeFactionId={activeFactionId}
                  factionName={activeFactionName}
                  factionDatasheets={factionDatasheets}
                  allDatasheets={data.datasheets}
                  archetypes={data.archetypes}
                  events={data.events}
                  lists={data.lists}
                  listUnits={data.listUnits}
                  listAttachments={data.listAttachments ?? []}
                  games={data.games}
                  mods={mods}
                  ctx={ctx}
                  rules={rules}
                  initialSubFactions={
                    activeFactionId === 'SM' ? rankingViewState.selectedSubFactions : undefined
                  }
                  onSelectUnit={handleSelectUnit}
                />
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
                  onRefresh={() => loadBootstrap()}
                  isStaticMode={isStaticMode}
                />
              )}

              {activeTab === 'sources' && <SourcesView data={data} />}
            </>
          ) : null}
        </main>
      </div>
      <OfflineIndicator />
    </div>
  );
}
