import React, { useEffect, useMemo } from 'react';
import { Search, X } from 'lucide-react';
import { EnrichedTournamentList } from '../../analytics/tournamentLists';
import { SideId } from '../../battlefield/army';
import { FORCE_DISPOSITIONS } from '../../engine/rules';
import { formatDateDe } from '../../lib/dateFormat';
import { usePersistedState } from '../../lib/viewStateStore';

interface Props {
  /** Filter werden je Seite getrennt gemerkt. */
  side: SideId;
  title: string;
  lists: EnrichedTournamentList[];
  draft: { label: string; units: number } | null;
  onPickDraft: () => void;
  onPick: (l: EnrichedTournamentList) => void;
  onClose: () => void;
}

const NO_FILTER = { q: '', faction: '', event: '', disp: '' };

const MAX_ROWS = 80;
const selCls =
  'bg-[#0A0F1A] border border-[#253347] rounded-lg px-2 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500 min-w-0';

export const ArmyPicker: React.FC<Props> = ({ side, title, lists, draft, onPickDraft, onPick, onClose }) => {
  const [filter, setFilter] = usePersistedState(`battle.picker.${side}`, NO_FILTER);
  const update = (patch: Partial<typeof NO_FILTER>) => setFilter((f) => ({ ...f, ...patch }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const factions = useMemo(
    () => [...new Map(lists.map((l) => [l.effectiveFactionKey, l.effectiveFactionLabel])).entries()]
      .sort((a, b) => a[1].localeCompare(b[1])),
    [lists]
  );
  // `lists` ist bereits nach Turnierdatum absteigend sortiert, die Turniere erben diese Reihenfolge.
  const events = useMemo(
    () => [...new Map(lists.map((l) => [l.eventId, `${formatDateDe(l.eventDate)} · ${l.eventName}`])).entries()],
    [lists]
  );
  // Gemerkte Werte, die es im aktuellen Datenstand nicht mehr gibt, gelten als „alle“.
  const { q, disp } = filter;
  const faction = factions.some(([k]) => k === filter.faction) ? filter.faction : '';
  const event = events.some(([k]) => k === filter.event) ? filter.event : '';
  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return lists.filter((l) => {
      if (l.units.length === 0) return false;
      if (faction && l.effectiveFactionKey !== faction) return false;
      if (event && l.eventId !== event) return false;
      if (disp && l.disposition !== disp) return false;
      if (words.length === 0) return true;
      const hay = `${l.effectiveFactionLabel} ${l.detachmentLabel} ${l.eventName} ${l.units
        .map((u) => u.name)
        .join(' ')}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [lists, q, faction, event, disp]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <div className="fixed inset-0 bg-black/70" onClick={onClose} />
      <div className="relative w-full max-w-3xl max-h-[88vh] flex flex-col bg-[#101826] border border-[#253347] rounded-xl shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#1E2B3E]">
          <h2 className="text-sm font-semibold text-[#E6EDF5]">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Schließen" className="p-1 text-[#94A3B8] hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-3 space-y-2 border-b border-[#1E2B3E]">
          {draft && (
            <button
              type="button" onClick={onPickDraft} disabled={draft.units === 0}
              className="w-full text-left px-3 py-2 rounded-lg border border-amber-500/50 bg-amber-500/10 text-xs text-amber-200 hover:bg-amber-500/20 disabled:opacity-40 cursor-pointer"
            >
              Aktuelle Liste aus dem Listen-Check: <strong>{draft.label}</strong> ({draft.units} Einheiten)
            </button>
          )}
          <div className="flex items-center gap-2 bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5">
            <Search className="w-3.5 h-3.5 text-[#6E8099]" />
            <input
              autoFocus value={q} onChange={(e) => update({ q: e.target.value })}
              placeholder="Einheit, Detachment, Turnier …"
              className="flex-1 min-w-0 bg-transparent py-1.5 text-xs text-[#E6EDF5] focus:outline-none"
            />
            {(q || faction || event || disp) && (
              <button
                type="button" onClick={() => setFilter(NO_FILTER)}
                className="text-[11px] text-amber-200 hover:text-white whitespace-nowrap cursor-pointer"
              >
                Filter zurücksetzen
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select value={faction} onChange={(e) => update({ faction: e.target.value })} className={selCls} aria-label="Fraktion">
              <option value="">Alle Fraktionen</option>
              {factions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <select value={event} onChange={(e) => update({ event: e.target.value })} className={selCls} aria-label="Turnier">
              <option value="">Alle Turniere</option>
              {events.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <select value={disp} onChange={(e) => update({ disp: e.target.value })} className={selCls} aria-label="Disposition">
              <option value="">Alle Dispositions</option>
              {FORCE_DISPOSITIONS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        </div>
        <div className="overflow-y-auto divide-y divide-[#1A2434]">
          {rows.slice(0, MAX_ROWS).map((l) => (
            <button
              key={l.listId} type="button" onClick={() => onPick(l)}
              className="w-full text-left px-4 py-2.5 hover:bg-[#162235] cursor-pointer"
            >
              <div className="flex justify-between gap-3 text-xs">
                <span className="font-semibold text-[#E6EDF5]">
                  {l.effectiveFactionLabel}
                  <span className="font-normal text-[#94A3B8]"> · {l.detachmentLabel}</span>
                </span>
                <span className="font-mono text-[#CBD5E1] whitespace-nowrap">
                  {l.placement ? `Platz ${l.placement} · ` : ''}{l.recordLabel}
                </span>
              </div>
              <div className="text-[11px] text-[#8C9DB5] mt-0.5">
                <span className="font-mono text-[#CBD5E1]">{formatDateDe(l.eventDate)}</span> · {l.eventName} · {l.disposition || 'Disposition unbekannt'} · {l.totalPts} Pkt
              </div>
              <div className="text-[11px] text-[#6E8099] truncate mt-0.5">
                {l.units.map((u) => u.name).join(', ')}
              </div>
            </button>
          ))}
          <div className="px-4 py-2 text-[11px] text-[#6E8099]">
            {rows.length === 0
              ? 'Keine Liste gefunden.'
              : rows.length > MAX_ROWS
              ? `${MAX_ROWS} von ${rows.length} Listen – Suche oder Filter eingrenzen.`
              : `${rows.length} Listen`}
          </div>
        </div>
      </div>
    </div>
  );
};
