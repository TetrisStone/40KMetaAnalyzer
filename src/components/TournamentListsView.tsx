import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Crown,
  ExternalLink,
  FileText,
  Filter,
  Layers,
  Link2,
  MapPin,
  RotateCcw,
  ScrollText,
  Search,
  Sparkles,
  Swords,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import {
  ArmyList,
  DatasheetFull,
  Detachment,
  Faction,
  ListAttachment,
  ListUnit,
  TournamentEvent,
  TournamentGame,
  TournamentParticipant,
} from '../types/domain';
import {
  buildEnrichedTournamentLists,
  buildStructuredListSections,
  DEFAULT_TOURNAMENT_LISTS_FILTER,
  EnrichedTournamentList,
  filterTournamentLists,
  formatStructuredListAsText,
  getDispositionOptions,
  getListMatchups,
  groupListsByEvent,
  sanitizeArmyListText,
  TournamentListsFilter,
} from '../analytics/tournamentLists';
import { SlideOverDrawer } from './SlideOverDrawer';
import { usePersistedState } from '../lib/viewStateStore';

interface TournamentListsViewProps {
  events: TournamentEvent[];
  participants: TournamentParticipant[];
  lists: ArmyList[];
  listUnits: ListUnit[];
  listAttachments: ListAttachment[];
  games: TournamentGame[];
  factions: Faction[];
  detachments: Detachment[];
  datasheets: DatasheetFull[];
  isStaticMode: boolean;
  onSelectUnit: (datasheetId: string) => void;
  onLoadIntoListCheck?: (entry: EnrichedTournamentList) => void;
}

interface MultiSelectOption {
  value: string;
  label: string;
  count: number;
  sublabel?: string;
}

const DISPOSITION_STYLES: Record<string, string> = {
  'Take and Hold': 'bg-sky-500/15 border-sky-500/35 text-sky-200',
  'Purge the Foe': 'bg-rose-500/15 border-rose-500/35 text-rose-200',
  Disruption: 'bg-violet-500/15 border-violet-500/35 text-violet-200',
  Reconnaissance: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200',
  'Priority Assets': 'bg-amber-500/15 border-amber-500/35 text-amber-200',
};

// Module-level caches for lazy-loaded anonymized list texts
const textCache = new Map<string, string>();
let staticTextsPromise: Promise<Record<string, string>> | null = null;

async function fetchAnonymizedListText(listId: string, isStaticMode: boolean): Promise<string> {
  if (textCache.has(listId)) return textCache.get(listId)!;

  if (!isStaticMode) {
    try {
      const resp = await fetch(`/api/lists/${encodeURIComponent(listId)}/text`);
      const ct = resp.headers.get('content-type') || '';
      if (resp.ok && ct.includes('application/json')) {
        const json = (await resp.json()) as { text?: string };
        const clean = sanitizeArmyListText(json.text || '');
        textCache.set(listId, clean);
        return clean;
      }
    } catch {
      // Fall through to static fallback
    }
  }

  if (!staticTextsPromise) {
    const baseUrl = import.meta.env.BASE_URL || '/';
    const url = `${baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`}static-list-texts.json`;
    staticTextsPromise = fetch(url)
      .then(async (r) => {
        if (!r.ok) return {};
        return (await r.json()) as Record<string, string>;
      })
      .catch(() => ({}));
  }

  const allStatic = await staticTextsPromise;
  const clean = sanitizeArmyListText(allStatic[listId] || '');
  textCache.set(listId, clean);
  return clean;
}

function formatDateDe(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return isoDate || '—';
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}

function shiftIsoDateDays(isoDate: string, daysDelta: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return '';
  dt.setUTCDate(dt.getUTCDate() + daysDelta);
  return dt.toISOString().slice(0, 10);
}

function getRankBadgeClass(placement: number | null): string {
  if (placement === 1) return 'bg-amber-400/20 border-amber-400/70 text-amber-200 font-bold';
  if (placement === 2) return 'bg-slate-300/15 border-slate-300/50 text-slate-200 font-bold';
  if (placement === 3) return 'bg-orange-400/15 border-orange-400/55 text-orange-200 font-bold';
  if (placement !== null && placement <= 8)
    return 'bg-[#162235] border-[#2C3E58] text-[#E6EDF5] font-semibold';
  return 'bg-[#0A0F1A] border-[#1E2B3E] text-[#8C9DB5]';
}

function getRecordClass(wins: number, losses: number, hasPlacement: boolean): string {
  if (!hasPlacement && wins === 0 && losses === 0) return 'text-[#6E8099]';
  if (losses === 0 && wins > 0) return 'text-emerald-300 font-semibold';
  if (wins > losses) return 'text-emerald-400/90';
  if (wins === losses) return 'text-amber-300/90';
  return 'text-rose-300/85';
}

interface MultiSelectDropdownProps {
  label: string;
  selected: string[];
  options: MultiSelectOption[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  searchable?: boolean;
  alignRight?: boolean;
  icon?: React.ReactNode;
}

const MultiSelectDropdown: React.FC<MultiSelectDropdownProps> = ({
  label,
  selected,
  options,
  onChange,
  placeholder = 'Suchen…',
  searchable = true,
  alignRight = false,
  icon,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q))
    );
  }, [options, query]);

  const toggle = (val: string) => {
    if (selectedSet.has(val)) {
      onChange(selected.filter((x) => x !== val));
    } else {
      onChange([...selected, val]);
    }
  };

  const singleLabel =
    selected.length === 1
      ? options.find((o) => o.value === selected[0])?.label ?? selected[0]
      : null;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer max-w-[230px] ${
          selected.length > 0
            ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
            : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B]'
        }`}
      >
        {icon}
        <span className="truncate">
          {selected.length === 0
            ? label
            : singleLabel
            ? `${label}: ${singleLabel}`
            : `${label} (${selected.length})`}
        </span>
        {selected.length > 0 ? (
          <span
            role="button"
            tabIndex={0}
            aria-label={`${label} zurücksetzen`}
            onClick={(e) => {
              e.stopPropagation();
              onChange([]);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.stopPropagation();
                onChange([]);
              }
            }}
            className="ml-0.5 p-0.5 rounded hover:bg-amber-500/25 text-amber-300"
          >
            <X className="w-3 h-3" />
          </span>
        ) : (
          <ChevronDown className="w-3.5 h-3.5 text-[#6E8099] shrink-0" />
        )}
      </button>

      {open && (
        <div
          className={`absolute z-40 mt-1.5 w-72 max-w-[88vw] rounded-xl bg-[#0D1422] border border-[#253347] shadow-2xl overflow-hidden ${
            alignRight ? 'right-0' : 'left-0'
          }`}
        >
          {searchable && (
            <div className="p-2 border-b border-[#1E2B3E] flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#6E8099] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={placeholder}
                  autoFocus
                  className="w-full bg-[#0A0F1A] border border-[#253347] rounded-md pl-7 pr-6 py-1 text-xs text-[#E6EDF5] placeholder:text-[#5B6E87] focus:outline-none focus:border-amber-500"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#6E8099] hover:text-[#E6EDF5] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              {selected.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="px-2 py-1 text-[11px] text-amber-300 hover:text-amber-200 whitespace-nowrap cursor-pointer"
                >
                  Leeren
                </button>
              )}
            </div>
          )}

          <div className="max-h-64 overflow-y-auto p-1 space-y-0.5">
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-xs text-center text-[#6E8099]">Keine Treffer</div>
            ) : (
              filteredOptions.map((opt) => {
                const isChecked = selectedSet.has(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => toggle(opt.value)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                      isChecked
                        ? 'bg-amber-500/15 text-amber-200'
                        : 'text-[#CBD5E1] hover:bg-[#141F33]'
                    }`}
                  >
                    <span className="flex items-start gap-2 min-w-0">
                      <span
                        className={`mt-0.5 w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${
                          isChecked
                            ? 'bg-amber-500 border-amber-500 text-[#0A0F1A]'
                            : 'border-[#334663] bg-[#0A0F1A]'
                        }`}
                      >
                        {isChecked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{opt.label}</span>
                        {opt.sublabel && (
                          <span className="block truncate text-[10px] text-[#6E8099]">
                            {opt.sublabel}
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="font-mono text-[10px] text-[#7D8FA8] tabular-nums shrink-0">
                      {opt.count}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface ListDetailsPanelProps {
  entry: EnrichedTournamentList;
  isStaticMode: boolean;
  onSelectUnit: (datasheetId: string) => void;
  onLoadIntoListCheck?: (entry: EnrichedTournamentList) => void;
  compact?: boolean;
}

const ListDetailsPanel: React.FC<ListDetailsPanelProps> = ({
  entry,
  isStaticMode,
  onSelectUnit,
  onLoadIntoListCheck,
  compact = false,
}) => {
  const hasParsedUnits = entry.unitCount > 0;
  const [viewMode, setViewMode] = useState<'structured' | 'raw'>(
    hasParsedUnits ? 'structured' : 'raw'
  );
  const [rawText, setRawText] = useState<string | null>(
    textCache.has(entry.listId) ? textCache.get(entry.listId)! : null
  );
  const [loadingRaw, setLoadingRaw] = useState(false);
  const [copied, setCopied] = useState(false);

  const sections = useMemo(() => buildStructuredListSections(entry), [entry]);

  useEffect(() => {
    if (viewMode !== 'raw') return;
    if (rawText !== null) return;
    let cancelled = false;
    setLoadingRaw(true);
    fetchAnonymizedListText(entry.listId, isStaticMode)
      .then((txt) => {
        if (!cancelled) setRawText(txt);
      })
      .finally(() => {
        if (!cancelled) setLoadingRaw(false);
      });
    return () => {
      cancelled = true;
    };
  }, [viewMode, rawText, entry.listId, isStaticMode]);

  const handleCopy = async () => {
    const content =
      viewMode === 'raw' && rawText
        ? rawText
        : formatStructuredListAsText(entry);
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = content;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-3">
      {/* Sub-header controls inside expanded list */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1A2434]">
        <div className="inline-flex bg-[#0A0F1A] p-0.5 rounded-lg border border-[#1E2B3E]">
          {hasParsedUnits && (
            <button
              type="button"
              onClick={() => setViewMode('structured')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                viewMode === 'structured'
                  ? 'bg-[#1B273A] text-amber-200'
                  : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
              }`}
            >
              <Layers className="w-3 h-3" />
              <span>Strukturiert ({entry.unitCount})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setViewMode('raw')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
              viewMode === 'raw'
                ? 'bg-[#1B273A] text-amber-200'
                : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
            }`}
          >
            <FileText className="w-3 h-3" />
            <span>Original-Text (anonymisiert)</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {hasParsedUnits && onLoadIntoListCheck && (
            <button
              type="button"
              onClick={() => onLoadIntoListCheck(entry)}
              title="Diese Armeeliste als Entwurf in den Listen-Check übernehmen"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-200 hover:bg-amber-500/25 transition-colors cursor-pointer"
            >
              <ClipboardCheck className="w-3 h-3" />
              <span>In Listen-Check</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#0A0F1A] border border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B] hover:text-[#E6EDF5] transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Kopiert' : 'Kopieren'}</span>
          </button>
        </div>
      </div>

      {viewMode === 'structured' && hasParsedUnits ? (
        <div className="space-y-3">
          {sections.attachedGroups.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-violet-300/90 flex items-center gap-1.5">
                <Link2 className="w-3 h-3" />
                <span>Angeschlossene Einheiten ({sections.attachedGroups.length})</span>
              </div>
              <div className={`grid gap-2 ${compact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
                {sections.attachedGroups.map((grp, idx) => (
                  <div
                    key={`att-${idx}-${grp.bodyguard.datasheetId}`}
                    className="rounded-lg bg-[#0A0F1A] border border-violet-500/30 p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-violet-300 font-medium">Kombinierte Einheit</span>
                      <span className="font-mono text-amber-300 tabular-nums font-semibold">
                        {grp.totalPts} Pkt
                      </span>
                    </div>
                    <div className="space-y-1">
                      {grp.leaders.map((ld, lIdx) => (
                        <div
                          key={`ld-${lIdx}-${ld.datasheetId}`}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                            <span className="text-[10px] uppercase px-1.5 py-0.2 rounded bg-violet-500/15 text-violet-200 border border-violet-500/30 shrink-0">
                              Leader
                            </span>
                            <button
                              type="button"
                              onClick={() => onSelectUnit(ld.datasheetId)}
                              className="text-[#E6EDF5] hover:text-amber-300 font-medium truncate text-left cursor-pointer"
                            >
                              {ld.models > 1 ? `${ld.models}× ` : ''}
                              {ld.name}
                            </button>
                            {ld.isWarlord && (
                              <span
                                title="Warlord"
                                className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-200 border border-amber-400/40"
                              >
                                <Crown className="w-2.5 h-2.5" />
                                WL
                              </span>
                            )}
                            {ld.enhancement && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.2 rounded bg-sky-500/15 text-sky-200 border border-sky-500/30">
                                <Sparkles className="w-2.5 h-2.5" />
                                {ld.enhancement}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[11px] text-[#8C9DB5] tabular-nums shrink-0">
                            {ld.pts}
                          </span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between gap-2 text-xs pt-1 border-t border-[#1A2434]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[10px] uppercase px-1.5 py-0.2 rounded bg-[#162235] text-[#94A3B8] border border-[#253347] shrink-0">
                            Trupp
                          </span>
                          <button
                            type="button"
                            onClick={() => onSelectUnit(grp.bodyguard.datasheetId)}
                            className="text-[#E6EDF5] hover:text-amber-300 font-medium truncate text-left cursor-pointer"
                          >
                            {grp.bodyguard.models}× {grp.bodyguard.name}
                          </button>
                        </div>
                        <span className="font-mono text-[11px] text-[#8C9DB5] tabular-nums shrink-0">
                          {grp.bodyguard.pts}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {sections.roleGroups.map((rg) => (
            <div key={rg.role} className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E8099]">
                {rg.role} ({rg.units.length})
              </div>
              <div className={`grid gap-1.5 ${compact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
                {rg.units.map((u, idx) => (
                  <div
                    key={`${rg.role}-${idx}-${u.datasheetId}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] text-xs"
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <span className="font-mono text-[11px] text-[#8C9DB5] tabular-nums shrink-0">
                        {u.models}×
                      </span>
                      <button
                        type="button"
                        onClick={() => onSelectUnit(u.datasheetId)}
                        className="text-[#E6EDF5] hover:text-amber-300 font-medium truncate text-left cursor-pointer"
                        title="Einheit im Detail öffnen"
                      >
                        {u.name}
                      </button>
                      {u.isWarlord && (
                        <span
                          title="Warlord"
                          className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-200 border border-amber-400/40"
                        >
                          <Crown className="w-2.5 h-2.5" />
                          WL
                        </span>
                      )}
                      {u.enhancement && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.2 rounded bg-sky-500/15 text-sky-200 border border-sky-500/30">
                          <Sparkles className="w-2.5 h-2.5" />
                          {u.enhancement}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-amber-300/90 tabular-nums shrink-0">
                      {u.pts} Pkt
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-1.5">
          {!hasParsedUnits && (
            <div className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5">
              Für diese Liste liegen keine automatisch geparsten Einheiten vor (z. B. deutschsprachiges Exportformat) — Anzeige als anonymisierter Original-Text.
            </div>
          )}
          {loadingRaw ? (
            <div className="h-28 rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] animate-pulse" />
          ) : rawText ? (
            <pre className="p-3 rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] text-[11px] leading-relaxed font-mono text-[#CBD5E1] whitespace-pre-wrap break-words max-h-[420px] overflow-y-auto">
              {rawText}
            </pre>
          ) : (
            <div className="p-3 rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] text-xs text-[#6E8099]">
              Kein Listentext für diesen Eintrag verfügbar.
            </div>
          )}
          <div className="text-[10px] text-[#6E8099]">
            Hinweis: Spieler-, Team- und Discord-Namen werden automatisch entfernt.
          </div>
        </div>
      )}
    </div>
  );
};

export const TournamentListsView: React.FC<TournamentListsViewProps> = ({
  events,
  participants,
  lists,
  listUnits,
  listAttachments,
  games,
  factions,
  detachments,
  datasheets,
  isStaticMode,
  onSelectUnit,
  onLoadIntoListCheck,
}) => {
  const [filter, setFilter] = usePersistedState<TournamentListsFilter>(
    'tournamentLists.filter.v1',
    DEFAULT_TOURNAMENT_LISTS_FILTER
  );

  // Lists are collapsed by default; user expands individual lists on demand
  const [expandedListIds, setExpandedListIds] = useState<Set<string>>(() => new Set());

  // 1-click Matchup / Opponent Drawer with navigation history stack
  const [matchupStack, setMatchupStack] = useState<EnrichedTournamentList[]>([]);
  const [expandedOppListIds, setExpandedOppListIds] = useState<Set<string>>(() => new Set());
  const [showOwnListInDrawer, setShowOwnListInDrawer] = useState(false);

  // Incremental rendering for smooth scrolling over 1,500+ lists
  const [visibleLimit, setVisibleLimit] = useState(60);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const allEnriched = useMemo(
    () =>
      buildEnrichedTournamentLists(
        events,
        participants,
        lists,
        listUnits,
        listAttachments,
        games,
        factions,
        detachments,
        datasheets
      ),
    [events, participants, lists, listUnits, listAttachments, games, factions, detachments, datasheets]
  );

  // Lookup maps for O(1) opponent resolution in matchup drawer
  const enrichedByEventAndHash = useMemo(() => {
    const m = new Map<string, EnrichedTournamentList>();
    for (const e of allEnriched) {
      m.set(`${e.eventId}|${e.playerHash}`, e);
    }
    return m;
  }, [allEnriched]);

  const participantsByEventAndHash = useMemo(() => {
    const m = new Map<string, TournamentParticipant>();
    for (const p of participants) {
      m.set(`${p.event_id}|${p.player_hash}`, p);
    }
    return m;
  }, [participants]);

  // Max event date for relative date-range quick buttons (14T / 30T / 90T)
  const latestEventDate = useMemo(() => {
    let max = '';
    for (const e of events) {
      if (e.start_date > max) max = e.start_date;
    }
    return max || new Date().toISOString().slice(0, 10);
  }, [events]);

  // Filter options with counts
  const eventOptions = useMemo<MultiSelectOption[]>(() => {
    const counts = new Map<string, number>();
    for (const e of allEnriched) {
      counts.set(e.eventId, (counts.get(e.eventId) ?? 0) + 1);
    }
    return [...events]
      .filter((ev) => (counts.get(ev.id) ?? 0) > 0)
      .sort((a, b) => b.start_date.localeCompare(a.start_date) || b.players - a.players)
      .map((ev) => ({
        value: ev.id,
        label: ev.name.trim(),
        sublabel: `${formatDateDe(ev.start_date)} · ${ev.city ? `${ev.country} · ${ev.city}` : ev.country} · ${ev.players} Sp.`,
        count: counts.get(ev.id) ?? 0,
      }));
  }, [events, allEnriched]);

  const locationOptions = useMemo<MultiSelectOption[]>(() => {
    const counts = new Map<string, number>();
    for (const e of allEnriched) {
      counts.set(e.locationLabel, (counts.get(e.locationLabel) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([loc, count]) => ({ value: loc, label: loc, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'de'));
  }, [allEnriched]);

  const factionOptions = useMemo<MultiSelectOption[]>(() => {
    const map = new Map<string, { label: string; count: number }>();
    for (const e of allEnriched) {
      const cur = map.get(e.effectiveFactionKey);
      if (cur) cur.count += 1;
      else map.set(e.effectiveFactionKey, { label: e.effectiveFactionLabel, count: 1 });
    }
    return Array.from(map.entries())
      .map(([value, info]) => ({
        value,
        label: info.label,
        count: info.count,
        sublabel: value.startsWith('SM::') ? 'Space Marines Orden' : undefined,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'de'));
  }, [allEnriched]);

  const detachmentOptions = useMemo<MultiSelectOption[]>(() => {
    const selectedFactionSet =
      filter.selectedFactions.length > 0 ? new Set(filter.selectedFactions) : null;
    const map = new Map<string, { label: string; count: number; factions: Set<string> }>();

    for (const e of allEnriched) {
      if (selectedFactionSet && !selectedFactionSet.has(e.effectiveFactionKey)) {
        // Still keep already-selected detachments visible so the user can uncheck them
        if (!filter.selectedDetachments.includes(e.detachmentKey)) continue;
      }
      const cur = map.get(e.detachmentKey);
      if (cur) {
        cur.count += 1;
        cur.factions.add(e.effectiveFactionLabel);
      } else {
        map.set(e.detachmentKey, {
          label: e.detachmentLabel,
          count: 1,
          factions: new Set([e.effectiveFactionLabel]),
        });
      }
    }

    return Array.from(map.entries())
      .map(([value, info]) => {
        const fArr = Array.from(info.factions);
        return {
          value,
          label: info.label,
          count: info.count,
          sublabel: fArr.length <= 2 ? fArr.join(', ') : `${fArr.slice(0, 2).join(', ')} +${fArr.length - 2}`,
        };
      })
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'de'));
  }, [allEnriched, filter.selectedFactions, filter.selectedDetachments]);

  const dispositionOptions = useMemo<MultiSelectOption[]>(() => {
    const counts = new Map<string, number>();
    for (const e of allEnriched) {
      const k = e.disposition || '__none__';
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return getDispositionOptions()
      .map((opt) => ({
        value: opt.value,
        label: opt.label,
        count: counts.get(opt.value) ?? 0,
      }))
      .filter((o) => o.count > 0 || filter.selectedDispositions.includes(o.value));
  }, [allEnriched, filter.selectedDispositions]);

  const filteredLists = useMemo(
    () => filterTournamentLists(allEnriched, filter),
    [allEnriched, filter]
  );

  const eventGroups = useMemo(
    () => groupListsByEvent(filteredLists, allEnriched),
    [filteredLists, allEnriched]
  );

  // Reset visible pagination when filter changes
  useEffect(() => {
    setVisibleLimit(60);
  }, [filter]);

  // Slice visible lists across tournament groups
  const visibleGroups = useMemo(() => {
    let remaining = visibleLimit;
    const out: typeof eventGroups = [];
    for (const grp of eventGroups) {
      if (remaining <= 0) break;
      if (grp.lists.length <= remaining) {
        out.push(grp);
        remaining -= grp.lists.length;
      } else {
        out.push({ ...grp, lists: grp.lists.slice(0, remaining) });
        remaining = 0;
      }
    }
    return out;
  }, [eventGroups, visibleLimit]);

  const hasMore = filteredLists.length > visibleLimit;

  useEffect(() => {
    if (!hasMore) return;
    const el = loadMoreRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleLimit((prev) => prev + 60);
        }
      },
      { rootMargin: '320px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore]);

  const activeFilterCount = useMemo(() => {
    let c = 0;
    if (filter.startDate || filter.endDate) c += 1;
    if (filter.tournamentQuery.trim()) c += 1;
    c += filter.selectedEventIds.length;
    c += filter.selectedLocations.length;
    c += filter.selectedFactions.length;
    c += filter.selectedDetachments.length;
    c += filter.selectedDispositions.length;
    if (filter.minPlayers !== null || filter.maxPlayers !== null) c += 1;
    if (filter.onlyTopCut) c += 1;
    return c;
  }, [filter]);

  const updateFilter = useCallback(
    (patch: Partial<TournamentListsFilter>) => {
      setFilter((prev) => ({ ...prev, ...patch }));
    },
    [setFilter]
  );

  const resetAllFilters = () => {
    setFilter({ ...DEFAULT_TOURNAMENT_LISTS_FILTER });
  };

  const toggleExpandList = (listId: string) => {
    setExpandedListIds((prev) => {
      const next = new Set(prev);
      if (next.has(listId)) next.delete(listId);
      else next.add(listId);
      return next;
    });
  };

  const openMatchupsDrawer = (entry: EnrichedTournamentList) => {
    setMatchupStack([entry]);
    setExpandedOppListIds(new Set());
    setShowOwnListInDrawer(false);
  };

  const pushOpponentToDrawer = (oppEntry: EnrichedTournamentList) => {
    setMatchupStack((prev) => [...prev, oppEntry]);
    setExpandedOppListIds(new Set());
    setShowOwnListInDrawer(false);
  };

  const popMatchupDrawer = () => {
    setMatchupStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
    setExpandedOppListIds(new Set());
    setShowOwnListInDrawer(false);
  };

  const closeMatchupsDrawer = () => {
    setMatchupStack([]);
    setExpandedOppListIds(new Set());
    setShowOwnListInDrawer(false);
  };

  const activeDrawerEntry =
    matchupStack.length > 0 ? matchupStack[matchupStack.length - 1] : null;

  const activeDrawerMatchups = useMemo(() => {
    if (!activeDrawerEntry) return [];
    return getListMatchups(
      activeDrawerEntry,
      games,
      enrichedByEventAndHash,
      participantsByEventAndHash,
      factions,
      detachments
    );
  }, [activeDrawerEntry, games, enrichedByEventAndHash, participantsByEventAndHash, factions, detachments]);

  const drawerScoreStats = useMemo(() => {
    if (activeDrawerMatchups.length === 0) return null;
    const totalOwn = activeDrawerMatchups.reduce((s, m) => s + m.score, 0);
    const totalOpp = activeDrawerMatchups.reduce((s, m) => s + m.oppScore, 0);
    const n = activeDrawerMatchups.length;
    const w = activeDrawerMatchups.filter((m) => m.result === 'WIN').length;
    const l = activeDrawerMatchups.filter((m) => m.result === 'LOSS').length;
    const d = activeDrawerMatchups.filter((m) => m.result === 'DRAW').length;
    return {
      avgOwn: (totalOwn / n).toFixed(1),
      avgOpp: (totalOpp / n).toFixed(1),
      avgDiff: ((totalOwn - totalOpp) / n).toFixed(1),
      w,
      l,
      d,
    };
  }, [activeDrawerMatchups]);

  // Quick date-range preset helper
  const activeDatePreset = useMemo(() => {
    if (!filter.startDate && !filter.endDate) return 'all';
    if (filter.endDate) return 'custom';
    if (filter.startDate === shiftIsoDateDays(latestEventDate, -14)) return '14d';
    if (filter.startDate === shiftIsoDateDays(latestEventDate, -30)) return '30d';
    if (filter.startDate === shiftIsoDateDays(latestEventDate, -90)) return '90d';
    return 'custom';
  }, [filter.startDate, filter.endDate, latestEventDate]);

  const applyDatePreset = (preset: '14d' | '30d' | '90d' | 'all') => {
    if (preset === 'all') {
      updateFilter({ startDate: '', endDate: '' });
    } else {
      const days = preset === '14d' ? -14 : preset === '30d' ? -30 : -90;
      updateFilter({ startDate: shiftIsoDateDays(latestEventDate, days), endDate: '' });
    }
  };

  // Label lookups for removable active-filter chips
  const eventNameById = useMemo(
    () => new Map(events.map((e) => [e.id, e.name.trim()])),
    [events]
  );
  const factionLabelByKey = useMemo(
    () => new Map(factionOptions.map((o) => [o.value, o.label])),
    [factionOptions]
  );
  const detLabelByKey = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of allEnriched) {
      if (!m.has(e.detachmentKey)) m.set(e.detachmentKey, e.detachmentLabel);
    }
    return m;
  }, [allEnriched]);

  return (
    <div className="space-y-4">
      {/* Multi-Filter Command Bar */}
      <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl p-3 sm:p-4 space-y-3 shadow-sm">
        {/* Row 1: Primary Army & Tournament Search Filters */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Tournament Name Search */}
          <div className="relative flex-1 min-w-[180px] sm:max-w-[260px]">
            <Search className="w-3.5 h-3.5 text-[#6E8099] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filter.tournamentQuery}
              onChange={(e) => updateFilter({ tournamentQuery: e.target.value })}
              placeholder="Turniername suchen…"
              className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg pl-8 pr-7 py-1.5 text-xs text-[#E6EDF5] placeholder:text-[#5B6E87] focus:outline-none focus:border-amber-500"
            />
            {filter.tournamentQuery && (
              <button
                type="button"
                onClick={() => updateFilter({ tournamentQuery: '' })}
                aria-label="Turniersuche leeren"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6E8099] hover:text-[#E6EDF5] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <MultiSelectDropdown
            label="Turnier"
            selected={filter.selectedEventIds}
            options={eventOptions}
            onChange={(next) => updateFilter({ selectedEventIds: next })}
            placeholder="Turnier auswählen…"
            icon={<Trophy className="w-3.5 h-3.5 text-amber-400/90 shrink-0" />}
          />

          <MultiSelectDropdown
            label="Ort"
            selected={filter.selectedLocations}
            options={locationOptions}
            onChange={(next) => updateFilter({ selectedLocations: next })}
            placeholder="Land oder Stadt…"
            icon={<MapPin className="w-3.5 h-3.5 text-sky-400/90 shrink-0" />}
          />

          <MultiSelectDropdown
            label="Fraktion"
            selected={filter.selectedFactions}
            options={factionOptions}
            onChange={(next) => updateFilter({ selectedFactions: next })}
            placeholder="Fraktion / SM-Orden…"
            icon={<Filter className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
          />

          <MultiSelectDropdown
            label="Detachment"
            selected={filter.selectedDetachments}
            options={detachmentOptions}
            onChange={(next) => updateFilter({ selectedDetachments: next })}
            placeholder="Detachment suchen…"
          />

          <MultiSelectDropdown
            label="Disposition"
            selected={filter.selectedDispositions}
            options={dispositionOptions}
            onChange={(next) => updateFilter({ selectedDispositions: next })}
            searchable={false}
          />

          {/* Top-Cut Toggle */}
          <button
            type="button"
            onClick={() => updateFilter({ onlyTopCut: !filter.onlyTopCut })}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
              filter.onlyTopCut
                ? 'bg-amber-500 text-[#0A0F1A] border-amber-400 font-semibold'
                : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B]'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            <span>Nur Top-Cut</span>
          </button>
        </div>

        {/* Row 2: Date Range & Tournament Size Filters */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2.5 border-t border-[#1A2434] text-xs">
          {/* Date range */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7D8FA8] mr-0.5">
              <Calendar className="w-3.5 h-3.5 text-[#6E8099]" />
              Zeitraum:
            </span>
            <div className="inline-flex bg-[#0A0F1A] p-0.5 rounded-lg border border-[#1E2B3E]">
              {(
                [
                  ['all', 'Alle'],
                  ['14d', '14T'],
                  ['30d', '30T'],
                  ['90d', '90T'],
                ] as const
              ).map(([id, lbl]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => applyDatePreset(id)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                    activeDatePreset === id
                      ? 'bg-[#1E2B3E] text-amber-200'
                      : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <input
              type="date"
              aria-label="Zeitraum von"
              value={filter.startDate}
              onChange={(e) => updateFilter({ startDate: e.target.value })}
              className="bg-[#0A0F1A] border border-[#253347] rounded-md px-2 py-1 text-[11px] font-mono text-[#CBD5E1] focus:outline-none focus:border-amber-500"
            />
            <span className="text-[#5B6E87]">–</span>
            <input
              type="date"
              aria-label="Zeitraum bis"
              value={filter.endDate}
              onChange={(e) => updateFilter({ endDate: e.target.value })}
              className="bg-[#0A0F1A] border border-[#253347] rounded-md px-2 py-1 text-[11px] font-mono text-[#CBD5E1] focus:outline-none focus:border-amber-500"
            />
          </div>

          {/* Tournament size */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7D8FA8] mr-0.5">
              <Users className="w-3.5 h-3.5 text-[#6E8099]" />
              Turniergröße:
            </span>
            <div className="inline-flex bg-[#0A0F1A] p-0.5 rounded-lg border border-[#1E2B3E]">
              {(
                [
                  [null, 'Alle'],
                  [12, '12+'],
                  [16, '16+'],
                  [32, '32+'],
                  [64, '64+'],
                  [100, '100+'],
                ] as Array<[number | null, string]>
              ).map(([minVal, lbl]) => {
                const active = filter.minPlayers === minVal && filter.maxPlayers === null;
                return (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => updateFilter({ minPlayers: minVal, maxPlayers: null })}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1E2B3E] text-amber-200'
                        : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                    }`}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
            <input
              type="number"
              min={0}
              placeholder="Min"
              aria-label="Mindest-Spielerzahl"
              value={filter.minPlayers ?? ''}
              onChange={(e) =>
                updateFilter({
                  minPlayers: e.target.value === '' ? null : Math.max(0, Number(e.target.value)),
                })
              }
              className="w-16 bg-[#0A0F1A] border border-[#253347] rounded-md px-2 py-1 text-[11px] font-mono text-[#CBD5E1] placeholder:text-[#5B6E87] focus:outline-none focus:border-amber-500"
            />
            <span className="text-[#5B6E87]">–</span>
            <input
              type="number"
              min={0}
              placeholder="Max"
              aria-label="Maximal-Spielerzahl"
              value={filter.maxPlayers ?? ''}
              onChange={(e) =>
                updateFilter({
                  maxPlayers: e.target.value === '' ? null : Math.max(0, Number(e.target.value)),
                })
              }
              className="w-16 bg-[#0A0F1A] border border-[#253347] rounded-md px-2 py-1 text-[11px] font-mono text-[#CBD5E1] placeholder:text-[#5B6E87] focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        {/* Row 3: Live Count + Active Filter Chips + Reset */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1A2434] text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono tabular-nums text-[#8C9DB5]">
              <strong className="text-[#E6EDF5]">{filteredLists.length}</strong> von{' '}
              {allEnriched.length} Listen ·{' '}
              <strong className="text-[#E6EDF5]">{eventGroups.length}</strong> Turniere
            </span>
            <span className="text-[#475569] hidden sm:inline">·</span>
            <span className="text-[#6E8099] hidden sm:inline">
              Sortierung: Neuestes Turnier oben, Platz #1 absteigend · Spielernamen ausgeblendet
            </span>
          </div>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0A0F1A] border border-[#253347] text-[#94A3B8] hover:text-amber-300 hover:border-amber-500/40 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Alle Filter zurücksetzen ({activeFilterCount})</span>
            </button>
          )}
        </div>

        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {filter.selectedFactions.map((fk) => (
              <button
                key={`chip-f-${fk}`}
                type="button"
                onClick={() =>
                  updateFilter({
                    selectedFactions: filter.selectedFactions.filter((x) => x !== fk),
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-200 hover:bg-amber-500/25 cursor-pointer"
              >
                <span>{factionLabelByKey.get(fk) ?? fk}</span>
                <X className="w-3 h-3" />
              </button>
            ))}
            {filter.selectedDetachments.map((dk) => (
              <button
                key={`chip-d-${dk}`}
                type="button"
                onClick={() =>
                  updateFilter({
                    selectedDetachments: filter.selectedDetachments.filter((x) => x !== dk),
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-500/40 text-violet-200 hover:bg-violet-500/25 cursor-pointer"
              >
                <span>{detLabelByKey.get(dk) ?? dk}</span>
                <X className="w-3 h-3" />
              </button>
            ))}
            {filter.selectedDispositions.map((disp) => (
              <button
                key={`chip-disp-${disp}`}
                type="button"
                onClick={() =>
                  updateFilter({
                    selectedDispositions: filter.selectedDispositions.filter((x) => x !== disp),
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/40 text-sky-200 hover:bg-sky-500/25 cursor-pointer"
              >
                <span>{disp === '__none__' ? 'Ohne Disposition' : disp}</span>
                <X className="w-3 h-3" />
              </button>
            ))}
            {filter.selectedLocations.map((loc) => (
              <button
                key={`chip-loc-${loc}`}
                type="button"
                onClick={() =>
                  updateFilter({
                    selectedLocations: filter.selectedLocations.filter((x) => x !== loc),
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
              >
                <MapPin className="w-2.5 h-2.5" />
                <span>{loc}</span>
                <X className="w-3 h-3" />
              </button>
            ))}
            {filter.selectedEventIds.map((evId) => (
              <button
                key={`chip-ev-${evId}`}
                type="button"
                onClick={() =>
                  updateFilter({
                    selectedEventIds: filter.selectedEventIds.filter((x) => x !== evId),
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#162235] border border-[#2C3E58] text-[#CBD5E1] hover:border-amber-500/40 cursor-pointer"
              >
                <Trophy className="w-2.5 h-2.5 text-amber-400" />
                <span className="max-w-[180px] truncate">{eventNameById.get(evId) ?? evId}</span>
                <X className="w-3 h-3" />
              </button>
            ))}
            {filter.onlyTopCut && (
              <button
                type="button"
                onClick={() => updateFilter({ onlyTopCut: false })}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 cursor-pointer"
              >
                <span>Nur Top-Cut</span>
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Tournament Groups & Collapsed List Cards */}
      {visibleGroups.length === 0 ? (
        <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl p-10 text-center space-y-3">
          <ScrollText className="w-8 h-8 text-[#475569] mx-auto" />
          <div className="text-sm font-medium text-[#CBD5E1]">
            Keine Turnierlisten für die aktuellen Filter gefunden.
          </div>
          <div className="text-xs text-[#6E8099]">
            Passe Zeitraum, Fraktion, Detachment oder Turniergröße an.
          </div>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-[#0A0F1A] text-xs font-semibold hover:bg-amber-400 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Filter zurücksetzen</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {visibleGroups.map((group) => (
            <section
              key={group.eventId}
              className="bg-[#0D1422] border border-[#1E2B3E] rounded-xl overflow-hidden shadow-sm"
            >
              {/* Tournament Event Header */}
              <div className="px-3.5 sm:px-4 py-2.5 bg-[#111B2E] border-b border-[#1E2B3E] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                  <h2 className="text-sm font-semibold text-[#E6EDF5] truncate">
                    {group.eventName}
                  </h2>
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#94A3B8]">
                    <Calendar className="w-3 h-3 text-amber-400/80" />
                    {formatDateDe(group.eventDate)}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8]">
                    <MapPin className="w-3 h-3 text-sky-400/80" />
                    {group.locationLabel}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#94A3B8] tabular-nums">
                    <Users className="w-3 h-3 text-[#6E8099]" />
                    {group.eventPlayers} Sp. · {group.eventRounds} Runden
                  </span>
                </div>
                <span className="font-mono text-[11px] text-[#8C9DB5] tabular-nums shrink-0">
                  {group.lists.length === group.totalEventLists
                    ? `${group.totalEventLists} Listen`
                    : `${group.lists.length} von ${group.totalEventLists} Listen`}
                </span>
              </div>

              {/* List Rows inside this Tournament */}
              <div className="divide-y divide-[#182234]">
                {group.lists.map((entry) => {
                  const isExpanded = expandedListIds.has(entry.listId);
                  const dispClass =
                    DISPOSITION_STYLES[entry.disposition] ||
                    'bg-[#101826] border-[#253347] text-[#8C9DB5]';

                  return (
                    <div key={entry.listId} className="transition-colors">
                      {/* Collapsed Header Row */}
                      <div className="px-3 sm:px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 hover:bg-[#121D30]/70 transition-colors">
                        {/* Clickable metadata area toggles army list expansion */}
                        <button
                          type="button"
                          onClick={() => toggleExpandList(entry.listId)}
                          aria-expanded={isExpanded}
                          className="flex-1 min-w-0 flex flex-wrap items-center gap-2 sm:gap-2.5 text-left cursor-pointer"
                        >
                          {/* Placement Badge */}
                          <span
                            className={`inline-flex items-center justify-center min-w-[40px] px-2 py-0.5 rounded-md border text-xs font-mono tabular-nums shrink-0 ${getRankBadgeClass(
                              entry.placement
                            )}`}
                            title={
                              entry.placement
                                ? `Platz ${entry.placement} von ${entry.eventPlayers}`
                                : 'Ohne hinterlegte Platzierung'
                            }
                          >
                            {entry.placement ? `#${entry.placement}` : '—'}
                          </span>

                          {/* W-L-D Record */}
                          <span
                            className={`font-mono text-xs tabular-nums min-w-[42px] shrink-0 ${getRecordClass(
                              entry.wins,
                              entry.losses,
                              entry.hasPlacement
                            )}`}
                            title="Siege-Niederlagen(-Unentschieden)"
                          >
                            {entry.recordLabel}
                          </span>

                          {/* Faction / SM Chapter + Detachment */}
                          <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="text-xs sm:text-sm font-semibold text-[#E6EDF5] truncate">
                              {entry.effectiveFactionLabel}
                            </span>
                            <span className="text-xs text-[#94A3B8] truncate">
                              {entry.detachmentLabel}
                            </span>
                          </div>

                          {/* Badges: Top-Cut, Disposition, Points/Units */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {entry.topCut && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 border border-amber-400/45 text-amber-200">
                                <Trophy className="w-2.5 h-2.5" />
                                Top-Cut
                              </span>
                            )}
                            {entry.disposition && (
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-medium whitespace-nowrap ${dispClass}`}
                              >
                                {entry.disposition}
                              </span>
                            )}
                            <span className="font-mono text-[11px] text-[#7D8FA8] tabular-nums whitespace-nowrap">
                              {entry.totalPts > 0 ? `${entry.totalPts} Pkt` : '—'}
                              {entry.unitCount > 0 ? ` · ${entry.unitCount} Einh.` : ''}
                            </span>
                          </div>
                        </button>

                        {/* Right-side 1-Click Actions */}
                        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                          <button
                            type="button"
                            disabled={entry.gamesCount === 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              openMatchupsDrawer(entry);
                            }}
                            title={
                              entry.gamesCount > 0
                                ? `Alle ${entry.gamesCount} Turnierspiele & Gegner dieser Liste anzeigen`
                                : 'Keine Spielpaarungen für diese Liste gespeichert'
                            }
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap ${
                              entry.gamesCount > 0
                                ? 'bg-[#101826] border-[#253347] text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-200 cursor-pointer'
                                : 'bg-[#0A0F1A] border-[#1A2434] text-[#475569] cursor-not-allowed'
                            }`}
                          >
                            <Swords className="w-3.5 h-3.5 text-amber-400/90" />
                            <span>Gegner ({entry.gamesCount})</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleExpandList(entry.listId)}
                            aria-expanded={isExpanded}
                            aria-label={isExpanded ? 'Liste einklappen' : 'Liste aufklappen'}
                            className={`inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium rounded-lg border transition-colors cursor-pointer ${
                              isExpanded
                                ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
                                : 'bg-[#0A0F1A] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5] hover:border-[#3B4E6B]'
                            }`}
                          >
                            <span className="hidden sm:inline">
                              {isExpanded ? 'Zuklappen' : 'Liste'}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Expanded Army List Panel */}
                      {isExpanded && (
                        <div className="px-3.5 sm:px-5 py-3.5 bg-[#0A101D] border-t border-[#1A2434]">
                          <ListDetailsPanel
                            entry={entry}
                            isStaticMode={isStaticMode}
                            onSelectUnit={onSelectUnit}
                            onLoadIntoListCheck={onLoadIntoListCheck}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}

          {/* Incremental Infinite Scroll Footer */}
          {hasMore && (
            <div ref={loadMoreRef} className="flex items-center justify-center gap-2 py-4">
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + 60)}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-[#101826] border border-[#253347] text-[#CBD5E1] hover:border-amber-500/50 hover:text-amber-200 transition-colors cursor-pointer"
              >
                Weitere Listen laden ({filteredLists.length - visibleLimit} verbleibend)
              </button>
              <button
                type="button"
                onClick={() => setVisibleLimit(filteredLists.length)}
                className="px-3 py-2 text-xs font-medium rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] text-[#8C9DB5] hover:text-[#E6EDF5] transition-colors cursor-pointer"
              >
                Alle anzeigen
              </button>
            </div>
          )}
        </div>
      )}

      {/* 1-Click Gegner & Spielverlauf Slide-Over Drawer */}
      <SlideOverDrawer
        open={activeDrawerEntry !== null}
        onClose={closeMatchupsDrawer}
        maxWidthClass="md:max-w-[600px]"
        title={
          activeDrawerEntry
            ? `${activeDrawerEntry.placement ? `#${activeDrawerEntry.placement} · ` : ''}${activeDrawerEntry.effectiveFactionLabel} — ${activeDrawerEntry.detachmentLabel}`
            : 'Turnierverlauf'
        }
        subtitle={
          activeDrawerEntry
            ? `${activeDrawerEntry.eventName} · ${formatDateDe(activeDrawerEntry.eventDate)} · ${activeDrawerEntry.locationLabel} · Bilanz ${activeDrawerEntry.recordLabel}`
            : undefined
        }
        headerActions={
          matchupStack.length > 1 ? (
            <button
              type="button"
              onClick={popMatchupDrawer}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#101826] border border-[#253347] text-amber-200 hover:border-amber-500/50 cursor-pointer"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>Zurück</span>
            </button>
          ) : null
        }
        footerText={
          activeDrawerEntry
            ? `${activeDrawerMatchups.length} Runden · Alle Gegner anonymisiert`
            : ''
        }
      >
        {activeDrawerEntry && (
          <div className="space-y-4">
            {/* Summary Strip */}
            <div className="rounded-xl bg-[#101826] border border-[#1E2B3E] p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`px-2 py-0.5 rounded-md border text-xs font-mono tabular-nums ${getRankBadgeClass(
                      activeDrawerEntry.placement
                    )}`}
                  >
                    {activeDrawerEntry.placement
                      ? `Platz #${activeDrawerEntry.placement} / ${activeDrawerEntry.eventPlayers}`
                      : 'Ohne Platzierung'}
                  </span>
                  {activeDrawerEntry.topCut && (
                    <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/15 border border-amber-400/45 text-amber-200">
                      <Trophy className="w-3 h-3" />
                      Top-Cut
                    </span>
                  )}
                  {activeDrawerEntry.disposition && (
                    <span
                      className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${
                        DISPOSITION_STYLES[activeDrawerEntry.disposition] ||
                        'bg-[#0A0F1A] border-[#253347] text-[#94A3B8]'
                      }`}
                    >
                      {activeDrawerEntry.disposition}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowOwnListInDrawer((prev) => !prev)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#0A0F1A] border border-[#253347] text-[#CBD5E1] hover:border-amber-500/50 hover:text-amber-200 cursor-pointer"
                >
                  <ScrollText className="w-3 h-3 text-amber-400" />
                  <span>{showOwnListInDrawer ? 'Liste zuklappen' : 'Liste anzeigen'}</span>
                </button>
              </div>

              {drawerScoreStats && (
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#1A2434] text-center">
                  <div className="rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] py-1.5 px-2">
                    <div className="text-[10px] uppercase tracking-wider text-[#6E8099]">Bilanz</div>
                    <div className="font-mono text-sm font-semibold text-[#E6EDF5] tabular-nums">
                      {drawerScoreStats.w}-{drawerScoreStats.l}
                      {drawerScoreStats.d > 0 ? `-${drawerScoreStats.d}` : ''}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] py-1.5 px-2">
                    <div className="text-[10px] uppercase tracking-wider text-[#6E8099]">Ø VP</div>
                    <div className="font-mono text-sm font-semibold text-[#E6EDF5] tabular-nums">
                      {drawerScoreStats.avgOwn} : {drawerScoreStats.avgOpp}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] py-1.5 px-2">
                    <div className="text-[10px] uppercase tracking-wider text-[#6E8099]">Ø Diff</div>
                    <div
                      className={`font-mono text-sm font-semibold tabular-nums ${
                        Number(drawerScoreStats.avgDiff) > 0
                          ? 'text-emerald-300'
                          : Number(drawerScoreStats.avgDiff) < 0
                          ? 'text-rose-300'
                          : 'text-amber-200'
                      }`}
                    >
                      {Number(drawerScoreStats.avgDiff) > 0 ? '+' : ''}
                      {drawerScoreStats.avgDiff}
                    </div>
                  </div>
                </div>
              )}

              {showOwnListInDrawer && (
                <div className="pt-2.5 border-t border-[#1A2434]">
                  <ListDetailsPanel
                    entry={activeDrawerEntry}
                    isStaticMode={isStaticMode}
                    onSelectUnit={(id) => {
                      closeMatchupsDrawer();
                      onSelectUnit(id);
                    }}
                    onLoadIntoListCheck={
                      onLoadIntoListCheck
                        ? (e) => {
                            closeMatchupsDrawer();
                            onLoadIntoListCheck(e);
                          }
                        : undefined
                    }
                    compact
                  />
                </div>
              )}
            </div>

            {/* Rounds List */}
            {activeDrawerMatchups.length === 0 ? (
              <div className="rounded-xl bg-[#101826] border border-[#1E2B3E] p-6 text-center text-xs text-[#8C9DB5]">
                Für diese Liste sind keine Runden-Ergebnisse im Turnierdatensatz hinterlegt.
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6E8099]">
                  Gespielte Runden &amp; Gegner
                </div>
                {activeDrawerMatchups.map((m) => {
                  const resBadgeClass =
                    m.result === 'WIN'
                      ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                      : m.result === 'DRAW'
                      ? 'bg-amber-500/15 border-amber-500/45 text-amber-200'
                      : 'bg-rose-500/15 border-rose-500/45 text-rose-300';
                  const resText =
                    m.result === 'WIN' ? 'SIEG' : m.result === 'DRAW' ? 'UNENT.' : 'NIEDERL.';
                  const oppExpandedKey = `${activeDrawerEntry.listId}-r${m.round}-${m.oppHash}`;
                  const isOppExpanded = expandedOppListIds.has(oppExpandedKey);

                  return (
                    <div
                      key={`round-${m.round}-${m.oppHash}`}
                      className="rounded-xl bg-[#101826] border border-[#1E2B3E] overflow-hidden"
                    >
                      <div className="p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-[#0A0F1A] border border-[#253347] text-[#CBD5E1]">
                              R{m.round}
                            </span>
                            <span
                              className={`text-[10px] font-bold tracking-wider px-2 py-0.5 rounded border ${resBadgeClass}`}
                            >
                              {resText}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                            <span className="font-semibold text-[#E6EDF5]">
                              {m.score} : {m.oppScore}
                            </span>
                            <span
                              className={`text-[11px] ${
                                m.scoreDiff > 0
                                  ? 'text-emerald-400'
                                  : m.scoreDiff < 0
                                  ? 'text-rose-400'
                                  : 'text-[#8C9DB5]'
                              }`}
                            >
                              ({m.scoreDiff > 0 ? `+${m.scoreDiff}` : m.scoreDiff})
                            </span>
                          </div>
                        </div>

                        {/* Opponent Details (strictly anonymized) */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#1A2434]">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="text-[#6E8099]">vs.</span>
                              <span className="font-semibold text-[#E6EDF5]">
                                {m.oppFactionLabel}
                              </span>
                              <span className="text-[#94A3B8]">· {m.oppDetachmentLabel}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#8C9DB5]">
                              {m.oppPlacement !== null && (
                                <span className="font-mono text-[#CBD5E1]">
                                  Platz #{m.oppPlacement}
                                </span>
                              )}
                              {m.oppRecordLabel !== '—' && (
                                <span className="font-mono">({m.oppRecordLabel})</span>
                              )}
                              {m.oppTopCut && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] bg-amber-500/15 border border-amber-500/35 text-amber-200">
                                  Top-Cut
                                </span>
                              )}
                              {m.oppDisposition && (
                                <span
                                  className={`px-1.5 py-0.2 rounded-full border text-[10px] ${
                                    DISPOSITION_STYLES[m.oppDisposition] ||
                                    'bg-[#0A0F1A] border-[#253347] text-[#94A3B8]'
                                  }`}
                                >
                                  {m.oppDisposition}
                                </span>
                              )}
                            </div>
                          </div>

                          {m.oppList && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setExpandedOppListIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(oppExpandedKey)) next.delete(oppExpandedKey);
                                    else next.add(oppExpandedKey);
                                    return next;
                                  });
                                }}
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                                  isOppExpanded
                                    ? 'bg-amber-500/15 border-amber-500/45 text-amber-200'
                                    : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-[#3B4E6B]'
                                }`}
                              >
                                <ScrollText className="w-3 h-3" />
                                <span>{isOppExpanded ? 'Zuklappen' : 'Gegner-Liste'}</span>
                              </button>
                              {m.oppList.gamesCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => pushOpponentToDrawer(m.oppList!)}
                                  title="Turnierverlauf dieses Gegners öffnen"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md bg-[#0A0F1A] border border-[#253347] text-[#94A3B8] hover:text-amber-200 hover:border-amber-500/45 transition-colors cursor-pointer"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Verlauf</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {isOppExpanded && m.oppList && (
                        <div className="px-3 py-3 bg-[#0A0F1A] border-t border-[#1A2434]">
                          <ListDetailsPanel
                            entry={m.oppList}
                            isStaticMode={isStaticMode}
                            onSelectUnit={(id) => {
                              closeMatchupsDrawer();
                              onSelectUnit(id);
                            }}
                            onLoadIntoListCheck={
                              onLoadIntoListCheck
                                ? (e) => {
                                    closeMatchupsDrawer();
                                    onLoadIntoListCheck(e);
                                  }
                                : undefined
                            }
                            compact
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
};
