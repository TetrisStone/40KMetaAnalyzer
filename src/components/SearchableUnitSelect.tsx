import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { DatasheetFull } from '../types/domain';
import { formatInvShort } from '../lib/invFormat';
import { matchUnitSearch } from '../lib/unitSearch';

export interface SearchableUnitSelectProps {
  datasheets: DatasheetFull[];
  value: string;
  onChange: (datasheetId: string) => void;
  /** Optional empty/clear selection row at the top (e.g. "Kein Leader" or "— Auswählen —") */
  emptyLabel?: string;
  placeholder?: string;
  ariaLabel?: string;
  showFaction?: boolean;
  showStats?: boolean;
  formatOptionMeta?: (ds: DatasheetFull) => string | null;
  className?: string;
  dropdownClassName?: string;
  alignRight?: boolean;
  size?: 'sm' | 'md';
  maxVisible?: number;
}

function formatCompactStats(ds: DatasheetFull): string {
  const m = ds.models[0];
  if (!m) return '';
  const invLabel = formatInvShort(m);
  return `T${m.t} · Sv${m.sv}+${invLabel ? `/${invLabel}` : ''} · W${m.w}`;
}

export const SearchableUnitSelect: React.FC<SearchableUnitSelectProps> = ({
  datasheets,
  value,
  onChange,
  emptyLabel,
  placeholder = 'Einheit, Fraktion oder Keyword suchen…',
  ariaLabel = 'Einheit auswählen',
  showFaction = true,
  showStats = true,
  formatOptionMeta,
  className = '',
  dropdownClassName = '',
  alignRight = false,
  size = 'md',
  maxVisible = 80,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const selectedDs = useMemo(
    () => (value ? datasheets.find((d) => d.id === value) ?? null : null),
    [datasheets, value]
  );

  // Filter & rank datasheets using typo-tolerant matchUnitSearch
  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) {
      return datasheets;
    }
    const scored: Array<{ ds: DatasheetFull; score: number }> = [];
    for (const ds of datasheets) {
      const m = matchUnitSearch(q, ds.name, ds.keywords, [
        ds.faction_name,
        ds.faction_id,
        ...ds.factionKeywords,
      ]);
      if (m.matched) {
        scored.push({ ds, score: m.score });
      }
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.ds.name.localeCompare(b.ds.name, 'de');
    });
    return scored.map((s) => s.ds);
  }, [datasheets, query]);

  const visibleItems = useMemo(
    () => filtered.slice(0, maxVisible),
    [filtered, maxVisible]
  );

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  // Auto-focus search input when opened
  useEffect(() => {
    if (open) {
      setHighlightIdx(0);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [open]);

  // Reset highlight index when query changes
  useEffect(() => {
    setHighlightIdx(0);
  }, [query]);

  // Scroll highlighted option into view
  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-option-idx="${highlightIdx}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [highlightIdx, open]);

  const hasEmptyOption = Boolean(emptyLabel) && !query.trim();
  const totalNavigable = visibleItems.length + (hasEmptyOption ? 1 : 0);

  const commitSelection = (id: string) => {
    onChange(id);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (totalNavigable > 0) {
        setHighlightIdx((prev) => (prev + 1) % totalNavigable);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (totalNavigable > 0) {
        setHighlightIdx((prev) => (prev - 1 + totalNavigable) % totalNavigable);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (totalNavigable === 0) return;
      if (hasEmptyOption && highlightIdx === 0) {
        commitSelection('');
        return;
      }
      const dsIdx = hasEmptyOption ? highlightIdx - 1 : highlightIdx;
      const chosen = visibleItems[dsIdx];
      if (chosen) {
        commitSelection(chosen.id);
      }
    }
  };

  const triggerPadding = size === 'sm' ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-2 text-xs';

  const triggerLabel = selectedDs
    ? showFaction
      ? `${selectedDs.name} (${selectedDs.faction_name})`
      : selectedDs.name
    : emptyLabel || 'Einheit auswählen…';

  const triggerStats = selectedDs && showStats ? formatCompactStats(selectedDs) : '';

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 bg-[#0A0F1A] border rounded-lg text-left transition-colors cursor-pointer focus:outline-none ${triggerPadding} ${
          open
            ? 'border-amber-500 text-[#E6EDF5]'
            : 'border-[#253347] text-[#E6EDF5] hover:border-[#364966]'
        }`}
      >
        <div className="min-w-0 flex-1 flex items-center gap-2">
          <span className={`truncate ${selectedDs ? 'text-[#E6EDF5]' : 'text-[#8C9DB5]'}`}>
            {triggerLabel}
          </span>
          {triggerStats && size === 'md' && (
            <span className="hidden sm:inline font-mono tabular-nums text-[10px] text-[#6E8099] shrink-0">
              {triggerStats}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#8C9DB5] shrink-0 transition-transform ${
            open ? 'rotate-180 text-amber-400' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          onKeyDown={handleKeyDown}
          className={`absolute z-50 mt-1.5 w-full min-w-[260px] bg-[#0E1625] border border-[#2C3E58] rounded-lg shadow-2xl overflow-hidden ${
            alignRight ? 'right-0' : 'left-0'
          } ${dropdownClassName}`}
        >
          {/* Search Input Header */}
          <div className="p-2 border-b border-[#1E2B3E] bg-[#0B111B]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6E8099] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={placeholder}
                className="w-full bg-[#0A0F1A] border border-[#253347] rounded-md pl-8 pr-7 py-1.5 text-xs text-[#E6EDF5] placeholder-[#54647B] focus:outline-none focus:border-amber-500"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  aria-label="Suche leeren"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6E8099] hover:text-[#E6EDF5] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Results List */}
          <div ref={listRef} className="max-h-72 overflow-y-auto divide-y divide-[#172133]">
            {hasEmptyOption && emptyLabel && (
              <button
                type="button"
                role="option"
                aria-selected={value === ''}
                data-option-idx={0}
                onMouseEnter={() => setHighlightIdx(0)}
                onClick={() => commitSelection('')}
                className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                  highlightIdx === 0
                    ? 'bg-[#18263C] text-amber-200'
                    : value === ''
                    ? 'bg-[#131F31] text-amber-300'
                    : 'text-[#94A3B8] hover:bg-[#131C2B]'
                }`}
              >
                <span className="truncate">{emptyLabel}</span>
                {value === '' && <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
              </button>
            )}

            {visibleItems.length === 0 ? (
              <div className="px-3 py-5 text-center text-xs text-[#6E8099]">
                Keine Einheit zu „{query}“ gefunden.
              </div>
            ) : (
              visibleItems.map((ds, idx) => {
                const optionIdx = hasEmptyOption ? idx + 1 : idx;
                const isSelected = ds.id === value;
                const isHighlighted = highlightIdx === optionIdx;
                const stats = showStats ? formatCompactStats(ds) : '';
                const extraMeta = formatOptionMeta ? formatOptionMeta(ds) : null;

                return (
                  <button
                    key={ds.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-option-idx={optionIdx}
                    onMouseEnter={() => setHighlightIdx(optionIdx)}
                    onClick={() => commitSelection(ds.id)}
                    className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                      isHighlighted
                        ? 'bg-[#18263C] text-[#F8FAFC]'
                        : isSelected
                        ? 'bg-[#131F31] text-amber-300'
                        : 'text-[#E6EDF5] hover:bg-[#131C2B]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`truncate font-medium ${
                            isSelected ? 'text-amber-300' : 'text-[#E6EDF5]'
                          }`}
                        >
                          {ds.name}
                        </span>
                        {extraMeta && (
                          <span className="text-[10px] text-amber-300/90 truncate shrink-0">
                            · {extraMeta}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-[#7D90AA] flex flex-wrap items-center gap-x-1.5 mt-0.5">
                        {showFaction && <span className="truncate">{ds.faction_name}</span>}
                        {showFaction && stats && <span aria-hidden="true">·</span>}
                        {stats && (
                          <span className="font-mono tabular-nums text-[#94A3B8]">{stats}</span>
                        )}
                      </div>
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>

          {/* Overflow count footer */}
          {filtered.length > maxVisible && (
            <div className="px-3 py-1.5 border-t border-[#1E2B3E] bg-[#0B111B] text-[10px] text-[#6E8099] text-center">
              Zeige {maxVisible} von {filtered.length} Einheiten — weiter tippen zum Eingrenzen
            </div>
          )}
        </div>
      )}
    </div>
  );
};
