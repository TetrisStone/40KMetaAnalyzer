import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  CloudDownload,
  Download,
  FileUp,
  KeyRound,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import { DEFAULT_11TH_RULES, RulesConfig } from '../engine/rules';
import { runMandatoryEngineTests } from '../engine/tests';
import {
  DatasheetFull,
  NameAlias,
  ParseIssue,
  SnapshotInfo,
  TournamentEvent,
} from '../types/domain';
import type {
  HeraldSyncStatus,
  HeraldTournamentSummary,
  ParsedListResult,
} from '../server/importers';
import { SearchableUnitSelect } from './SearchableUnitSelect';

interface DataCareViewProps {
  activeSnapshot: string;
  snapshots: SnapshotInfo[];
  events: TournamentEvent[];
  hasDemoEvents: boolean;
  datasheets: DatasheetFull[];
  nameAliases: NameAlias[];
  parseIssues: ParseIssue[];
  heraldConfigured: boolean;
  rules: RulesConfig;
  onChangeRules: (r: RulesConfig) => void;
  onRefresh: () => Promise<void>;
  isStaticMode?: boolean;
  onEditDatasheet?: (datasheetId: string) => void;
  onResetDatasheetOverride?: (datasheetId: string) => Promise<void>;
  onImportDatasheetOverrides?: (raw: unknown) => Promise<number>;
}

const SAMPLE_LIST_TEXT = `Faction: Space Marines
Detachment: Gladius Task Force
Force Disposition: Purge the Foe

Lieutenant (65 Points) [Warlord]
Intercessor Squad (80 Points) [5 Modelle]
Hellblaster Sqad (230 Points) [10 Modelle]
Eradicator Squad (190 Points) [6 Modelle]
Gladiator Lancer (160 Points) [1 Modell]
Ballistus Dreadnought (135 Points) [1 Modell]
Scout Squad (65 Points) [5 Modelle]`;

export const DataCareView: React.FC<DataCareViewProps> = ({
  activeSnapshot,
  snapshots,
  events,
  hasDemoEvents,
  datasheets,
  nameAliases,
  parseIssues,
  heraldConfigured,
  rules,
  onChangeRules,
  onRefresh,
  isStaticMode = false,
  onEditDatasheet,
  onResetDatasheetOverride,
  onImportDatasheetOverrides,
}) => {
  const [tab, setTab] = useState<'sync' | 'parser' | 'aliases' | 'overrides' | 'rules'>('sync');
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Wahapedia & Herald inputs
  const [wahaEdition, setWahaEdition] = useState('wh40k11ed');
  const [heraldEventId, setHeraldEventId] = useState('');
  const [includeHeraldLists, setIncludeHeraldLists] = useState(true);
  const [heraldSync, setHeraldSync] = useState<HeraldSyncStatus | null>(null);

  // Herald Tournament Search (11th Edition: from June 2026, incl. 3-round RTTs)
  const [searchStart, setSearchStart] = useState('2026-06-01');
  const [searchEnd, setSearchEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [searchMinRounds, setSearchMinRounds] = useState(3);
  const [searchMinPlayers, setSearchMinPlayers] = useState(12);
  const [searchCountry, setSearchCountry] = useState('ALL');
  const [searchResults, setSearchResults] = useState<HeraldTournamentSummary[] | null>(null);
  const [selectedEventIds, setSelectedEventIds] = useState<string[]>([]);
  const [searchingHerald, setSearchingHerald] = useState(false);

  // List Parser state
  const [listText, setListText] = useState('');
  const [parsedPreview, setParsedPreview] = useState<ParsedListResult | null>(null);

  // Alias mapping local edits
  const [aliasDrafts, setAliasDrafts] = useState<Record<string, string>>({});

  // Override editor state
  const [overrideDsId, setOverrideDsId] = useState<string>(
    datasheets.find((d) => d.loadouts.length === 0)?.id ?? datasheets[0]?.id ?? ''
  );
  const selectedOverrideDs = useMemo(
    () => datasheets.find((d) => d.id === overrideDsId) ?? datasheets[0],
    [datasheets, overrideDsId]
  );

  const [defFnp, setDefFnp] = useState<string>('');
  const [defDr, setDefDr] = useState<number>(0);
  const [defHitMod, setDefHitMod] = useState<number>(0);
  const [defWoundMod, setDefWoundMod] = useState<number>(0);
  const [defNote, setDefNote] = useState<string>('');
  const [loadoutCounts, setLoadoutCounts] = useState<Record<string, number>>({});

  // Sync override fields whenever selectedOverrideDs changes
  useEffect(() => {
    const ds = selectedOverrideDs;
    if (!ds) return;
    setDefFnp(ds.defenseOverride?.fnp ? String(ds.defenseOverride.fnp) : '');
    setDefDr(ds.defenseOverride?.damage_reduction ?? 0);
    setDefHitMod(ds.defenseOverride?.hit_mod ?? 0);
    setDefWoundMod(ds.defenseOverride?.wound_mod ?? 0);
    setDefNote(ds.defenseOverride?.note ?? '');
    const map: Record<string, number> = {};
    for (const w of ds.weapons) {
      const existing = ds.loadouts.find(
        (l) => l.weapon_line === w.line && l.weapon_line_in_wargear === w.line_in_wargear
      );
      map[`${w.line}:${w.line_in_wargear}`] = existing?.count ?? 0;
    }
    setLoadoutCounts(map);
  }, [selectedOverrideDs]);

  const selectOverrideDs = (id: string) => {
    setOverrideDsId(id);
  };

  // Run mandatory 11th Edition engine tests dynamically against active rules
  const testResults = useMemo(() => runMandatoryEngineTests(rules), [rules]);
  const passedCount = testResults.filter((t) => t.passed).length;

  const notify = (type: 'ok' | 'err', text: string) => setStatusMsg({ type, text });

  const handleWahaLive = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/import/wahapedia/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ edition: wahaEdition }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Download fehlgeschlagen.');
      await onRefresh();
      notify(
        'ok',
        `Wahapedia Snapshot "${data.summary.snapshot}" importiert (${data.summary.datasheets} Datasheets, ${data.summary.weapons} Waffen, ${data.summary.issueRatePct.toFixed(2)} % Parse-Issues).`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Fehler beim Wahapedia-Abruf.');
    } finally {
      setBusy(false);
    }
  };

  const handleWahaCsvUpload = async (filesList: FileList | null) => {
    if (!filesList || filesList.length === 0) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const files: Record<string, string> = {};
      for (const file of Array.from(filesList)) {
        if (file.name.endsWith('.csv')) {
          files[file.name] = await file.text();
        }
      }
      if (Object.keys(files).length === 0) {
        throw new Error('Bitte pipe-getrennte Wahapedia .csv Dateien auswählen.');
      }
      const resp = await fetch('/api/import/wahapedia/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Upload fehlgeschlagen.');
      await onRefresh();
      notify(
        'ok',
        `CSV-Snapshot "${data.summary.snapshot}" gespeichert (${data.summary.datasheets} Datasheets, ${data.summary.weapons} Waffen).`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Upload fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };

  const handleRebuildSnapshot = async (snapshot: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/import/wahapedia/rebuild', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Rebuild fehlgeschlagen.');
      await onRefresh();
      notify('ok', `Snapshot "${snapshot}" deterministisch aus Rohdaten neu aufgebaut.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Rebuild fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };

  // Check if a Herald sync job is already running on mount & poll while active
  useEffect(() => {
    let active = true;
    fetch('/api/import/herald/status')
      .then((r) => r.json())
      .then((d) => {
        if (active && d?.status && d.status.stage !== 'idle') {
          setHeraldSync(d.status);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!heraldSync?.running) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const resp = await fetch('/api/import/herald/status');
        const data = await resp.json();
        if (cancelled || !data?.status) return;
        const st = data.status as HeraldSyncStatus;
        setHeraldSync(st);
        if (!st.running) {
          await onRefresh();
          notify(st.stage === 'error' ? 'err' : 'ok', st.message || 'Herald-Abruf beendet.');
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [heraldSync?.running, onRefresh]);

  const handleHeraldFetch = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/import/herald/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: heraldEventId,
          includeLists: includeHeraldLists,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Herald-Abruf fehlgeschlagen.');
      if (data.status) {
        setHeraldSync(data.status);
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Herald-Abruf fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };

  const handleHeraldCancel = async () => {
    try {
      const resp = await fetch('/api/import/herald/cancel', { method: 'POST' });
      const data = await resp.json();
      if (data.status) setHeraldSync(data.status);
    } catch {
      // Ignore
    }
  };

  const handleHeraldTestLogin = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/import/herald/test-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: heraldEventId }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Login-Test fehlgeschlagen.');
      notify('ok', data.result?.message || 'Herald-Login erfolgreich!');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Login-Test fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };

  const handleHeraldSearch = async () => {
    setSearchingHerald(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/import/herald/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startDate: searchStart,
          endDate: searchEnd,
          minRounds: searchMinRounds,
          minPlayers: searchMinPlayers,
          countryCode: searchCountry === 'ALL' ? '' : searchCountry,
          onlyConcluded: true,
          excludeLeagues: true,
          excludeTeamEvents: true,
          maxPages: 8,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Turniersuche fehlgeschlagen.');
      const list = (data.tournaments ?? []) as HeraldTournamentSummary[];
      setSearchResults(list);
      // Preselect new (not yet imported) tournaments
      setSelectedEventIds(list.filter((t) => !t.alreadyImported).map((t) => t.tournamentId));
      notify(
        'ok',
        `${list.length} passende abgeschlossene 40k-Turniere gefunden (${data.scannedTotal} geprüft).`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Turniersuche fehlgeschlagen.');
    } finally {
      setSearchingHerald(false);
    }
  };

  const handleHeraldBatchImport = async () => {
    if (selectedEventIds.length === 0) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/import/herald/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventIds: selectedEventIds,
          includeLists: includeHeraldLists,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Batch-Import fehlgeschlagen.');
      if (data.status) {
        setHeraldSync(data.status);
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Batch-Import fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteEvent = async (eventId: string, eventName: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await fetch(`/api/events/${encodeURIComponent(eventId)}`, {
        method: 'DELETE',
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Löschen fehlgeschlagen.');
      await onRefresh();
      notify('ok', `Turnier "${eventName}" vollständig entfernt.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Löschen fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };

  const toggleSelectEvent = (tid: string) => {
    setSelectedEventIds((prev) =>
      prev.includes(tid) ? prev.filter((id) => id !== tid) : [...prev, tid]
    );
  };

  const estimatedMinutes = useMemo(() => {
    if (!searchResults || selectedEventIds.length === 0) return 0;
    const selSet = new Set(selectedEventIds);
    const totalPlayers = searchResults
      .filter((t) => selSet.has(t.tournamentId))
      .reduce((acc, t) => acc + t.players, 0);
    const totalRounds = searchResults
      .filter((t) => selSet.has(t.tournamentId))
      .reduce((acc, t) => acc + t.rounds, 0);
    const reqs = selectedEventIds.length * 3 + totalRounds + (includeHeraldLists ? totalPlayers : 0);
    return Math.max(1, Math.round((reqs * 2.1) / 60));
  }, [searchResults, selectedEventIds, includeHeraldLists]);

  const handleParseList = async (saveToDb: boolean) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/import/list-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: listText, snapshot: activeSnapshot, saveToDb }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Parsing fehlgeschlagen.');
      setParsedPreview(data.parsed);
      if (saveToDb) {
        await onRefresh();
        notify('ok', `Armeeliste (${data.parsed.units.length} Einheiten, ${data.parsed.totalPts} Pkt) gespeichert.`);
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Listen-Parsing fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmAlias = async (alias: NameAlias) => {
    const chosenId = aliasDrafts[alias.raw_name] ?? alias.datasheet_id;
    setBusy(true);
    try {
      const resp = await fetch('/api/aliases/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: alias.source,
          raw_name: alias.raw_name,
          datasheet_id: chosenId,
          confirmed: true,
        }),
      });
      if (!resp.ok) throw new Error('Speichern fehlgeschlagen.');
      await onRefresh();
      notify('ok', `Alias "${alias.raw_name}" bestätigt.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Alias-Update fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };

  const handleDismissIssue = async (id: number) => {
    await fetch(`/api/parse-issues/${id}`, { method: 'DELETE' });
    await onRefresh();
  };

  const handleSaveDefenseOverride = async () => {
    if (!selectedOverrideDs) return;
    setBusy(true);
    try {
      const resp = await fetch('/api/overrides/defense', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasheet_id: selectedOverrideDs.id,
          fnp: defFnp ? Number(defFnp) : null,
          damage_reduction: defDr,
          hit_mod: defHitMod,
          wound_mod: defWoundMod,
          note: defNote,
        }),
      });
      if (!resp.ok) throw new Error('Speichern fehlgeschlagen.');
      await onRefresh();
      notify('ok', `Defense-Override für ${selectedOverrideDs.name} gespeichert.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Fehler beim Speichern.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveManualLoadout = async () => {
    if (!selectedOverrideDs) return;
    setBusy(true);
    try {
      const entries = selectedOverrideDs.weapons.map((w) => ({
        weapon_line: w.line,
        weapon_line_in_wargear: w.line_in_wargear,
        count: loadoutCounts[`${w.line}:${w.line_in_wargear}`] ?? 0,
      }));
      const resp = await fetch('/api/overrides/loadout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasheet_id: selectedOverrideDs.id,
          unit_size: selectedOverrideDs.costs[0]?.models ?? 1,
          entries,
        }),
      });
      if (!resp.ok) throw new Error('Speichern fehlgeschlagen.');
      await onRefresh();
      notify('ok', `Manuelles Loadout für ${selectedOverrideDs.name} gespeichert – Einheit ist jetzt im Ranking aktiv.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Fehler beim Speichern.');
    } finally {
      setBusy(false);
    }
  };

  const hasDemoData = hasDemoEvents || snapshots.some((s) => s.isDemo);

  const handleClearDemo = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/clear-demo', { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Entfernen fehlgeschlagen.');
      await onRefresh();
      notify(
        'ok',
        `Demo-Daten vollständig entfernt (${data.summary.removedSnapshots} Demo-Snapshots, ${data.summary.removedEvents} Demo-Turniere).`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Fehler beim Entfernen der Demo-Daten.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetDemo = async () => {
    setBusy(true);
    try {
      await fetch('/api/reset-demo', { method: 'POST' });
      await onRefresh();
      notify('ok', 'Beispiel-Datensatz der 11. Edition wurde sauber wiederhergestellt.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {isStaticMode && (
        <div className="bg-amber-500/10 border border-amber-500/35 rounded-lg p-3.5 text-xs text-amber-200 space-y-1">
          <div className="font-semibold text-amber-100">
            Statischer Offline-Modus (PWA) aktiv
          </div>
          <p className="text-[#CBD5E1] leading-relaxed">
            Alle Berechnungen (Fraktions-Ranking, Einheit im Detail, Abilities, Leader, Meta-Analyse,
            Mispricing) laufen vollständig lokal und offline auf diesem Gerät. Eigene Varianten,
            manuelle Einheiten-Korrekturen (Punkte, Stats, Waffen, Abilities) und Zielgewichte werden
            direkt im Browser gespeichert. Neue Wahapedia- oder Tabletop-Herald-Daten werden am PC
            aktualisiert (<code>npm run dev</code> → <code>npm run export:static</code> → GitHub Push).
          </p>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 bg-[#111827] p-1 rounded-lg border border-[#1F2A3C]">
          {(
            [
              ['sync', 'Wahapedia & Herald Sync'],
              ['parser', 'Listen-Parser'],
              ['aliases', `Aliases & Issues (${nameAliases.filter((a) => !a.confirmed).length + parseIssues.length})`],
              ['overrides', `Ausrüstung & Overrides (${datasheets.filter((d) => d.hasManualOverride).length})`],
              ['rules', `Regel-Schalter & Tests (${passedCount}/${testResults.length})`],
            ] as Array<[typeof tab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                tab === id ? 'bg-amber-500 text-[#0B111B] font-semibold' : 'text-[#94A3B8] hover:text-[#E6EDF5]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {statusMsg && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs ${
            statusMsg.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
              : 'bg-red-500/10 border-red-500/40 text-red-300'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* TAB 1: Wahapedia & Herald Sync */}
      {tab === 'sync' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Wahapedia Importer */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                Wahapedia Stammdaten-Import (CSV, |-getrennt)
              </h3>
              <p className="text-xs text-[#8C9DB5] mt-0.5">
                Speichert Rohdateien unverändert unter data/raw/wahapedia/ · Kein Regeltext in der Datenbank
              </p>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={wahaEdition}
                onChange={(e) => setWahaEdition(e.target.value)}
                placeholder="wh40k11ed"
                className="flex-1 bg-[#0B111B] border border-[#253347] rounded px-3 py-2 text-xs font-mono text-[#E6EDF5]"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleWahaLive}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-amber-500 hover:bg-amber-400 text-[#0B111B] rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                Live abrufen
              </button>
            </div>

            <div className="pt-3 border-t border-[#1F2A3C] space-y-2">
              <div className="text-xs text-[#CBD5E1]">
                Ausweichweg: Manuell geladene Wahapedia-CSVs hochladen
              </div>
              <label className="flex items-center justify-center gap-2 px-4 py-3 border border-dashed border-[#2B3B52] hover:border-amber-500/60 rounded-lg bg-[#0B111B] text-xs text-[#94A3B8] hover:text-[#E6EDF5] cursor-pointer transition-colors">
                <FileUp className="w-4 h-4" />
                <span>Mehrere Wahapedia .csv Dateien auswählen (Datasheets.csv, Factions.csv, ...)</span>
                <input
                  type="file"
                  multiple
                  accept=".csv"
                  className="hidden"
                  onChange={(e) => handleWahaCsvUpload(e.target.files)}
                />
              </label>
            </div>

            <div className="pt-3 border-t border-[#1F2A3C] space-y-2">
              <div className="text-xs text-[#CBD5E1]">Gespeicherte Snapshots</div>
              <div className="divide-y divide-[#1A2434] border border-[#1A2434] rounded-md">
                {snapshots.map((s) => (
                  <div key={s.snapshot} className="px-3 py-2 flex items-center justify-between gap-2 text-xs bg-[#0E1522]">
                    <div>
                      <span className="font-mono text-[#E6EDF5]">{s.snapshot}</span>
                      <span className="text-[#6E8099] ml-2">
                        {s.datasheetsCount} DS · {s.weaponsCount} Waffen
                      </span>
                    </div>
                    {!s.isDemo && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRebuildSnapshot(s.snapshot)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-[#161F2E] hover:bg-[#1E2A3D] border border-[#253347] rounded text-[#CBD5E1] cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Rebuild
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Tabletop Herald Adapter */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                Tabletop Herald Turnier-Adapter
              </h3>
              <p className="text-xs text-[#8C9DB5] mt-0.5">
                Serverseitiger Proxy mit 2s Rate-Limit · Klarnamen werden vor dem Speichern entfernt und per SHA-256 gehasht
              </p>
            </div>

            {/* Turnier-Suche nach Zeitraum (ab 11. Edition) */}
            <div className="bg-[#0B111B] border border-[#1E2A3C] rounded-md p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-[#E6EDF5]">
                  Turnier-Suche (ab 11. Edition · inkl. 3-Runden-Turniere)
                </div>
                {heraldConfigured && !heraldSync?.running && (
                  <button
                    type="button"
                    disabled={busy || searchingHerald}
                    onClick={handleHeraldTestLogin}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] bg-[#161F2E] hover:bg-[#1E2A3D] border border-[#253347] rounded text-[#CBD5E1] cursor-pointer disabled:opacity-50"
                  >
                    <KeyRound className="w-3 h-3 text-amber-400" />
                    Login testen
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8C9DB5]">Von</span>
                  <input
                    type="date"
                    value={searchStart}
                    disabled={Boolean(heraldSync?.running)}
                    onChange={(e) => setSearchStart(e.target.value)}
                    className="w-full bg-[#111827] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8C9DB5]">Bis</span>
                  <input
                    type="date"
                    value={searchEnd}
                    disabled={Boolean(heraldSync?.running)}
                    onChange={(e) => setSearchEnd(e.target.value)}
                    className="w-full bg-[#111827] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8C9DB5]">Min. Runden</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={searchMinRounds}
                    disabled={Boolean(heraldSync?.running)}
                    onChange={(e) => setSearchMinRounds(Number(e.target.value))}
                    className="w-full bg-[#111827] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8C9DB5]">Min. Spieler</span>
                  <input
                    type="number"
                    min={4}
                    max={200}
                    value={searchMinPlayers}
                    disabled={Boolean(heraldSync?.running)}
                    onChange={(e) => setSearchMinPlayers(Number(e.target.value))}
                    className="w-full bg-[#111827] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8C9DB5]">Land</span>
                  <select
                    value={searchCountry}
                    disabled={Boolean(heraldSync?.running)}
                    onChange={(e) => setSearchCountry(e.target.value)}
                    className="w-full bg-[#111827] border border-[#253347] rounded px-2 py-1.5 text-xs text-[#E6EDF5]"
                  >
                    <option value="ALL">Alle</option>
                    <option value="DE">DE</option>
                    <option value="AT">AT</option>
                    <option value="CH">CH</option>
                    <option value="US">US</option>
                    <option value="GB">GB</option>
                    <option value="FR">FR</option>
                    <option value="PL">PL</option>
                    <option value="NL">NL</option>
                    <option value="ES">ES</option>
                    <option value="IT">IT</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeHeraldLists}
                    disabled={Boolean(heraldSync?.running)}
                    onChange={(e) => setIncludeHeraldLists(e.target.checked)}
                    className="accent-amber-500 w-3.5 h-3.5 cursor-pointer"
                  />
                  <span>Inkl. Runden-Spiele &amp; Armeelisten (2s Pause)</span>
                </label>

                <button
                  type="button"
                  disabled={busy || searchingHerald || Boolean(heraldSync?.running)}
                  onClick={handleHeraldSearch}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-500 hover:bg-amber-400 text-[#0B111B] rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <Search className="w-3.5 h-3.5" />
                  {searchingHerald ? 'Suche läuft...' : 'Turniere suchen'}
                </button>
              </div>

              {searchResults && (
                <div className="pt-2 border-t border-[#1A2434] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 text-[#94A3B8]">
                      <span>{searchResults.length} Treffer</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedEventIds(
                            searchResults.filter((t) => !t.alreadyImported).map((t) => t.tournamentId)
                          )
                        }
                        className="text-amber-300 hover:text-amber-200 cursor-pointer"
                      >
                        Alle neuen
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedEventIds(searchResults.map((t) => t.tournamentId))}
                        className="text-amber-300 hover:text-amber-200 cursor-pointer"
                      >
                        Alle
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedEventIds([])}
                        className="text-[#8C9DB5] hover:text-[#E6EDF5] cursor-pointer"
                      >
                        Keine
                      </button>
                    </div>
                    {selectedEventIds.length > 0 && !heraldSync?.running && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleHeraldBatchImport}
                        className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium bg-emerald-500 hover:bg-emerald-400 text-[#0B111B] rounded cursor-pointer disabled:opacity-50"
                      >
                        <CloudDownload className="w-3.5 h-3.5" />
                        {selectedEventIds.length} importieren (~{estimatedMinutes} Min.)
                      </button>
                    )}
                  </div>

                  {searchResults.length === 0 ? (
                    <div className="text-xs text-[#6E8099] py-3 text-center">
                      Keine abgeschlossenen Turniere mit diesen Filtern gefunden.
                    </div>
                  ) : (
                    <div className="max-h-56 overflow-y-auto divide-y divide-[#1A2434] border border-[#1A2434] rounded">
                      {searchResults.map((t) => {
                        const checked = selectedEventIds.includes(t.tournamentId);
                        return (
                          <label
                            key={t.tournamentId}
                            className="px-2.5 py-2 flex items-center justify-between gap-2 text-xs bg-[#0E1522] hover:bg-[#131D2E] cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={Boolean(heraldSync?.running)}
                                onChange={() => toggleSelectEvent(t.tournamentId)}
                                className="accent-amber-500 w-3.5 h-3.5 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="text-[#E6EDF5] font-medium truncate">{t.name}</div>
                                <div className="text-[11px] font-mono text-[#8C9DB5]">
                                  {t.startDate} · {t.country} · {t.players} Sp. · {t.rounds} R.
                                  {t.gameSystemVersion ? ` · ${t.gameSystemVersion}` : ''}
                                </div>
                              </div>
                            </div>
                            <span
                              className={`text-[10px] font-mono shrink-0 ${
                                t.alreadyImported ? 'text-emerald-400' : 'text-amber-300'
                              }`}
                            >
                              {t.alreadyImported ? `Importiert (${t.existingListsCount} L.)` : 'Neu'}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Live Sync Progress */}
            {heraldSync && heraldSync.stage !== 'idle' && (
              <div className="bg-[#0B111B] border border-[#253347] rounded p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[#E6EDF5] truncate">
                    {heraldSync.running
                      ? heraldSync.queueTotal > 1
                        ? `Batch (${heraldSync.queueIndex}/${heraldSync.queueTotal}): ${heraldSync.eventName || heraldSync.eventId}`
                        : `Sync läuft: ${heraldSync.eventName || heraldSync.eventId}`
                      : `Letzter Lauf: ${heraldSync.eventName || heraldSync.eventId}`}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {heraldSync.total > 0 && (
                      <span className="font-mono tabular-nums text-amber-300">
                        {heraldSync.current} / {heraldSync.total}
                      </span>
                    )}
                    {heraldSync.running && (
                      <button
                        type="button"
                        onClick={handleHeraldCancel}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 rounded cursor-pointer"
                      >
                        <Square className="w-3 h-3" />
                        Stoppen
                      </button>
                    )}
                  </div>
                </div>
                {heraldSync.running && heraldSync.total > 0 && (
                  <div className="w-full h-1.5 bg-[#161F2E] rounded overflow-hidden">
                    <div
                      className="h-full bg-amber-500 transition-all duration-300"
                      style={{
                        width: `${Math.min(100, Math.round((heraldSync.current / heraldSync.total) * 100))}%`,
                      }}
                    />
                  </div>
                )}
                <div className="text-[#94A3B8]">{heraldSync.message}</div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[#6E8099]">
                  <span>Spieler: {heraldSync.playersImported}</span>
                  <span>Spiele: {heraldSync.gamesImported}</span>
                  <span>Listen: {heraldSync.listsImported}</span>
                  {heraldSync.listsCached > 0 && <span>Aus Cache: {heraldSync.listsCached}</span>}
                </div>
              </div>
            )}

            {/* Einzelne Event-ID direkt abrufen */}
            <div className="flex gap-2">
              <input
                type="text"
                value={heraldEventId}
                onChange={(e) => setHeraldEventId(e.target.value)}
                disabled={Boolean(heraldSync?.running)}
                placeholder="Einzelne Herald Event-ID (optional)"
                className="flex-1 bg-[#0B111B] border border-[#253347] rounded px-3 py-1.5 text-xs font-mono text-[#E6EDF5] disabled:opacity-60"
              />
              <button
                type="button"
                disabled={busy || Boolean(heraldSync?.running) || !heraldEventId.trim()}
                onClick={handleHeraldFetch}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#161F2E] hover:bg-[#1E2A3D] border border-[#253347] text-[#E6EDF5] rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                Einzel-Event
              </button>
            </div>

            {/* Gespeicherte Turniere verwalten */}
            <div className="pt-2 border-t border-[#1F2A3C] space-y-2">
              <div className="text-xs text-[#CBD5E1]">
                Importierte Turniere ({events.length})
              </div>
              {events.length === 0 ? (
                <div className="text-xs text-[#6E8099] bg-[#0B111B] border border-[#1A2434] rounded px-3 py-2.5">
                  Noch keine Turniere importiert. Nutze oben „Turniere suchen“, um 11.-Edition-Turniere ab Juni 2026 zu laden.
                </div>
              ) : (
                <div className="max-h-44 overflow-y-auto divide-y divide-[#1A2434] border border-[#1A2434] rounded-md">
                  {events.map((ev) => (
                    <div
                      key={ev.id}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs bg-[#0E1522]"
                    >
                      <div className="min-w-0">
                        <div className="text-[#E6EDF5] font-medium truncate">{ev.name}</div>
                        <div className="text-[11px] font-mono text-[#6E8099]">
                          {ev.start_date} · {ev.country} · {ev.players} Sp. · {ev.rounds} R. ·{' '}
                          {Math.round(ev.list_coverage * 100)} % Listen
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy || Boolean(heraldSync?.running)}
                        onClick={() => handleDeleteEvent(ev.id, ev.name)}
                        className="p-1.5 text-[#6E8099] hover:text-red-400 cursor-pointer disabled:opacity-40"
                        title="Turnier und Rohdaten entfernen"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="text-xs text-[#94A3B8] bg-[#0B111B] border border-[#1A2434] rounded p-3 space-y-1">
              <div>
                Herald-Login (HERALD_USER / HERALD_PASS):{' '}
                <span className={heraldConfigured ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'}>
                  {heraldConfigured ? 'Serverseitig konfiguriert' : 'Nicht gesetzt (öffentliche Endpunkte aktiv)'}
                </span>
              </div>
              <div>
                Bereits geladene Runden &amp; Listen werden unter data/raw/herald/ zwischengespeichert (bei Neustart kein Doppelabruf). Bei HTTP 401/403/429 sofortiger Abbruch ohne Retry.
              </div>
            </div>

            <div className="pt-3 border-t border-[#1F2A3C] space-y-2.5">
              <div className="text-xs text-[#8C9DB5]">
                Demo-Schutz: Beim ersten echten Wahapedia- oder Turnier-Import werden Beispieldaten automatisch entfernt, sodass Statistiken niemals verfälscht werden.
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {hasDemoData && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleClearDemo}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-red-500/10 hover:bg-red-500/20 border border-red-500/35 rounded text-red-300 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Demo-Daten entfernen
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleResetDemo}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#161F2E] hover:bg-[#1E2A3D] border border-[#253347] rounded text-[#CBD5E1] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Demo zurücksetzen
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Pluggable Army List Parser */}
      {tab === 'parser' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                Armeelisten-Parser (GW-App &amp; New Recruit)
              </h3>
              <button
                type="button"
                onClick={() => setListText(SAMPLE_LIST_TEXT)}
                className="text-xs text-amber-300 hover:text-amber-200 cursor-pointer"
              >
                Beispielliste einfügen
              </button>
            </div>
            <textarea
              rows={12}
              value={listText}
              onChange={(e) => setListText(e.target.value)}
              placeholder="Listentext hier einfügen (inkl. Force Disposition im Listenkopf)..."
              className="w-full bg-[#0B111B] border border-[#253347] rounded-md p-3 text-xs font-mono text-[#E6EDF5] focus:outline-none focus:border-amber-500"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy || !listText.trim()}
                onClick={() => handleParseList(false)}
                className="px-3.5 py-2 text-xs font-medium bg-[#161F2E] hover:bg-[#1E2A3D] border border-[#253347] rounded text-[#E6EDF5] cursor-pointer disabled:opacity-50"
              >
                Vorschau parsen
              </button>
              <button
                type="button"
                disabled={busy || !listText.trim()}
                onClick={() => handleParseList(true)}
                className="px-3.5 py-2 text-xs font-medium bg-amber-500 hover:bg-amber-400 text-[#0B111B] rounded cursor-pointer disabled:opacity-50"
              >
                Parsen &amp; in Datenbank speichern
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold text-[#E6EDF5]">Ergebnis &amp; 3-Stufen-Abgleich</h3>
            {parsedPreview ? (
              <div className="space-y-3">
                <div className="text-xs font-mono text-[#94A3B8]">
                  Format: <span className="text-[#E6EDF5]">{parsedPreview.format}</span> · Fraktion:{' '}
                  <span className="text-[#E6EDF5]">{parsedPreview.factionId}</span> · Disposition:{' '}
                  <span className="text-amber-300">{parsedPreview.disposition || 'Nicht angegeben'}</span> ·{' '}
                  <span className="text-[#E6EDF5]">{parsedPreview.totalPts} Pkt</span>
                </div>
                <div className="divide-y divide-[#1A2434] border border-[#1A2434] rounded-md text-xs">
                  {parsedPreview.units.map((u, idx) => (
                    <div key={idx} className="px-3 py-2 flex items-center justify-between gap-2 bg-[#0E1522]">
                      <div>
                        <div className="text-[#E6EDF5] font-medium">{u.rawName}</div>
                        <div className="text-[11px] text-[#8C9DB5]">
                          → {u.matchedName ?? 'Nicht zugeordnet'} ({u.matchStep}, {u.matchScore.toFixed(0)} %)
                        </div>
                      </div>
                      <span className="font-mono tabular-nums text-[#CBD5E1]">{u.pts} Pkt</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-xs text-[#6E8099] py-8 text-center">
                Listentext links einfügen und „Vorschau parsen“ klicken. Erkennt Format, Force Disposition und gleicht Namen über Alias → Normalisiert → Fuzzy ≥ 90 % ab.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Name Aliases & Parse Issues */}
      {tab === 'aliases' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {/* Name Aliases Review Queue */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1F2A3C]">
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                Prüfliste: Namenszuordnungen (name_aliases)
              </h3>
            </div>
            <div className="divide-y divide-[#1A2434]">
              {nameAliases.map((a) => (
                <div key={`${a.source}:${a.raw_name}`} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-medium text-[#E6EDF5]">{a.raw_name}</div>
                    <div className="text-[11px] text-[#8C9DB5] font-mono">
                      Quelle: {a.source} · Score {a.match_score.toFixed(1)} % · {a.confirmed ? 'Bestätigt' : 'Offen'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-56">
                      <SearchableUnitSelect
                        datasheets={datasheets}
                        value={aliasDrafts[a.raw_name] ?? a.datasheet_id ?? ''}
                        onChange={(id) =>
                          setAliasDrafts((prev) => ({ ...prev, [a.raw_name]: id }))
                        }
                        emptyLabel="— Auswählen —"
                        ariaLabel={`Datasheet für ${a.raw_name} zuordnen`}
                        placeholder="Datasheet suchen…"
                        size="sm"
                        alignRight
                      />
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleConfirmAlias(a)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 rounded cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      OK
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Parse Issues */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1F2A3C]">
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                Parse-Issues &amp; fehlende Ausrüstung ({parseIssues.length})
              </h3>
            </div>
            <div className="divide-y divide-[#1A2434]">
              {parseIssues.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#6E8099]">
                  Keine offenen Parse-Issues im aktuellen Snapshot.
                </div>
              ) : (
                parseIssues.map((iss) => (
                  <div key={iss.id} className="p-3 flex items-start justify-between gap-3 text-xs">
                    <div>
                      <div className="font-mono text-amber-300">
                        {iss.kind} · {iss.datasheet_id}
                      </div>
                      <div className="text-[#CBD5E1] mt-0.5">{iss.detail}</div>
                    </div>
                    {iss.id && (
                      <button
                        type="button"
                        onClick={() => handleDismissIssue(iss.id!)}
                        className="p-1 text-[#6E8099] hover:text-red-400 cursor-pointer"
                        title="Als geprüft markieren"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Manual Datasheet Overrides, Loadouts & Defense Overrides */}
      {tab === 'overrides' && selectedOverrideDs && (
        <div className="space-y-5">
          {/* Full Datasheet Override Manager */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#1F2A3C]">
              <div>
                <h3 className="text-sm font-semibold text-[#E6EDF5]">
                  Manuelle Einheiten-Korrekturen (Punkte, Stats, Waffen, Abilities, Keywords)
                </h3>
                <p className="text-xs text-[#8C9DB5] mt-0.5">
                  Überschreibe veraltete oder fehlende Wahapedia-Werte direkt. Korrekturen bleiben auch nach Wahapedia-Updates erhalten und lassen sich jederzeit auf Wahapedia zurücksetzen.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(() => {
                  const overriddenList = datasheets.filter((d) => d.hasManualOverride && d.manualOverride);
                  return (
                    <>
                      <button
                        type="button"
                        disabled={overriddenList.length === 0}
                        onClick={() => {
                          const payload = overriddenList.map((d) => d.manualOverride);
                          const blob = new Blob([JSON.stringify(payload, null, 2)], {
                            type: 'application/json',
                          });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `40k-manual-overrides-${new Date().toISOString().slice(0, 10)}.json`;
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#0B111B] border border-[#253347] text-[#CBD5E1] hover:border-amber-500/50 disabled:opacity-40 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        JSON exportieren ({overriddenList.length})
                      </button>
                      {onImportDatasheetOverrides && (
                        <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#0B111B] border border-[#253347] text-[#CBD5E1] hover:border-amber-500/50 cursor-pointer">
                          <FileUp className="w-3.5 h-3.5" />
                          <span>JSON importieren</span>
                          <input
                            type="file"
                            accept="application/json,.json"
                            className="sr-only"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              setBusy(true);
                              try {
                                const parsed = JSON.parse(await file.text());
                                const count = await onImportDatasheetOverrides(parsed);
                                notify('ok', `${count} manuelle Einheiten-Korrekturen importiert.`);
                              } catch (err) {
                                notify(
                                  'err',
                                  err instanceof Error ? err.message : 'JSON-Import fehlgeschlagen.'
                                );
                              } finally {
                                setBusy(false);
                              }
                            }}
                          />
                        </label>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="w-full sm:w-80">
                <SearchableUnitSelect
                  datasheets={datasheets}
                  value={overrideDsId}
                  onChange={(id) => selectOverrideDs(id)}
                  ariaLabel="Datasheet zum Bearbeiten auswählen"
                  placeholder="Einheit suchen (z. B. Lion El'jonson)…"
                  size="sm"
                  formatOptionMeta={(d) =>
                    d.hasManualOverride
                      ? 'Manuell angepasst'
                      : d.loadouts.length === 0
                      ? 'Ausrüstung fehlt!'
                      : null
                  }
                />
              </div>
              {onEditDatasheet && (
                <button
                  type="button"
                  onClick={() => onEditDatasheet(selectedOverrideDs.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-[#0A0F1A] rounded-lg cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {selectedOverrideDs.name} im Editor bearbeiten
                </button>
              )}
            </div>

            {(() => {
              const overriddenList = datasheets.filter((d) => d.hasManualOverride);
              if (overriddenList.length === 0) {
                return (
                  <div className="text-xs text-[#6E8099] py-2">
                    Noch keine manuellen Einheiten-Korrekturen angelegt. Wähle oben eine Einheit oder klicke in <em>Einheit im Detail</em> auf <strong>Werte bearbeiten</strong>.
                  </div>
                );
              }
              return (
                <div className="divide-y divide-[#1A2434] border border-[#1A2434] rounded-md overflow-hidden">
                  {overriddenList.map((d) => (
                    <div
                      key={d.id}
                      className="px-3 py-2.5 bg-[#0E1522] flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#E6EDF5]">{d.name}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#101826] border border-[#253347] text-[#8C9DB5]">
                            {d.faction_name}
                          </span>
                          {d.manualOverride?.updated_at && (
                            <span className="text-[10px] font-mono text-[#6E8099]">
                              {d.manualOverride.updated_at.slice(0, 16).replace('T', ' ')}
                            </span>
                          )}
                        </div>
                        {d.manualOverride?.note && (
                          <div className="text-[11px] text-amber-200/90 mt-0.5">
                            {d.manualOverride.note}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onEditDatasheet && (
                          <button
                            type="button"
                            onClick={() => onEditDatasheet(d.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-[#101826] border border-[#253347] text-amber-200 hover:border-amber-500/50 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Bearbeiten
                          </button>
                        )}
                        {onResetDatasheetOverride && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await onResetDatasheetOverride(d.id);
                                notify('ok', `${d.name} auf Wahapedia-Werte zurückgesetzt.`);
                              } catch (err) {
                                notify(
                                  'err',
                                  err instanceof Error ? err.message : 'Zurücksetzen fehlgeschlagen.'
                                );
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>

        <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#1F2A3C]">
            <div>
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                Ausrüstung (unit_loadouts) &amp; Defensiv-Overrides pflegen
              </h3>
              <p className="text-xs text-[#8C9DB5] mt-0.5">
                Weise Einheiten ohne Ausrüstung ein manuelles Loadout zu oder hinterlege FNP / Damage Reduction / eingebaute Modifikatoren
              </p>
            </div>
            <div className="w-full sm:w-80">
              <SearchableUnitSelect
                datasheets={datasheets}
                value={overrideDsId}
                onChange={(id) => selectOverrideDs(id)}
                ariaLabel="Datasheet für Loadout- und Defensiv-Override auswählen"
                placeholder="Datasheet suchen…"
                alignRight
                size="sm"
                formatOptionMeta={(d) =>
                  d.loadouts.length === 0 ? 'Ausrüstung fehlt!' : null
                }
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Manual Loadout */}
            <div className="space-y-3">
              <div className="text-xs font-semibold text-[#CBD5E1]">
                Manuelles Waffen-Loadout ({selectedOverrideDs.costs[0]?.models ?? 1} Modelle)
              </div>
              <div className="divide-y divide-[#1A2434] border border-[#1A2434] rounded-md">
                {selectedOverrideDs.weapons.map((w) => {
                  const key = `${w.line}:${w.line_in_wargear}`;
                  return (
                    <div key={key} className="px-3 py-2 flex items-center justify-between gap-2 text-xs bg-[#0E1522]">
                      <div>
                        <div className="text-[#E6EDF5] font-medium">{w.name}</div>
                        <div className="text-[11px] font-mono text-[#8C9DB5]">
                          A {w.a_raw} · S{w.s} · AP−{w.ap} · D {w.d_raw}
                        </div>
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        value={loadoutCounts[key] ?? 0}
                        onChange={(e) =>
                          setLoadoutCounts((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                        }
                        className="w-16 bg-[#0B111B] border border-[#253347] rounded px-2 py-1 text-xs font-mono text-right text-[#E6EDF5]"
                      />
                    </div>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveManualLoadout}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-amber-500 hover:bg-amber-400 text-[#0B111B] rounded cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Loadout speichern
              </button>
            </div>

            {/* Defense Override */}
            <div className="space-y-3">
              <div className="text-xs font-semibold text-[#CBD5E1]">
                Defensiv-Override (defense_overrides)
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-xs text-[#8C9DB5]">Feel No Pain (z. B. 5 für 5+)</span>
                  <input
                    type="number"
                    min={2}
                    max={6}
                    placeholder="Kein FNP"
                    value={defFnp}
                    onChange={(e) => setDefFnp(e.target.value)}
                    className="w-full bg-[#0B111B] border border-[#253347] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-[#8C9DB5]">Damage Reduction (z. B. 1)</span>
                  <input
                    type="number"
                    min={0}
                    max={3}
                    value={defDr}
                    onChange={(e) => setDefDr(Number(e.target.value))}
                    className="w-full bg-[#0B111B] border border-[#253347] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-[#8C9DB5]">Eingebauter Hit-Mod gegen Einheit</span>
                  <input
                    type="number"
                    min={-2}
                    max={1}
                    value={defHitMod}
                    onChange={(e) => setDefHitMod(Number(e.target.value))}
                    className="w-full bg-[#0B111B] border border-[#253347] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-[#8C9DB5]">Eingebauter Wound-Mod gegen Einheit</span>
                  <input
                    type="number"
                    min={-2}
                    max={1}
                    value={defWoundMod}
                    onChange={(e) => setDefWoundMod(Number(e.target.value))}
                    className="w-full bg-[#0B111B] border border-[#253347] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
                  />
                </label>
              </div>
              <input
                type="text"
                value={defNote}
                onChange={(e) => setDefNote(e.target.value)}
                placeholder="Notiz (z. B. Dataslate-Anpassung)..."
                className="w-full bg-[#0B111B] border border-[#253347] rounded px-2.5 py-1.5 text-xs text-[#E6EDF5]"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveDefenseOverride}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-amber-500 hover:bg-amber-400 text-[#0B111B] rounded cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Defense-Override speichern
              </button>
            </div>
          </div>
        </div>
        </div>
      )}

      {/* TAB 5: 11th Edition Rules Switches & Mandatory Test Suite */}
      {tab === 'rules' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-5 bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#1F2A3C]">
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                Zentrale Regel-Schalter (11. Edition)
              </h3>
              <button
                type="button"
                onClick={() => onChangeRules({ ...DEFAULT_11TH_RULES })}
                className="text-xs text-amber-300 hover:text-amber-200 cursor-pointer"
              >
                Standard 11. Ed.
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              {(
                [
                  ['DR_APPLIES_TO_DEV_WOUNDS', 'Damage Reduction gilt gegen Devastating Wounds'],
                  ['DEV_WOUNDS_SPILL', 'Devastating Wounds springen auf nächste Modelle über'],
                  ['LETHAL_HITS_OPTIONAL', 'Lethal Hits optional (Engine wählt beste Variante)'],
                  ['SKILL_MOD_CAPPED', 'BS/WS-Modifikatoren auf ±1 begrenzen'],
                ] as Array<[keyof RulesConfig, string]>
              ).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between gap-3 py-1 cursor-pointer">
                  <span className="text-[#CBD5E1]">{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(rules[key])}
                    onChange={(e) => onChangeRules({ ...rules, [key]: e.target.checked })}
                    className="accent-amber-500 w-4 h-4 cursor-pointer"
                  />
                </label>
              ))}

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#1F2A3C]">
                <label className="space-y-1">
                  <span className="text-[#8C9DB5]">HIT_WOUND_MOD_CAP</span>
                  <input
                    type="number"
                    min={1}
                    max={3}
                    value={rules.HIT_WOUND_MOD_CAP}
                    onChange={(e) => onChangeRules({ ...rules, HIT_WOUND_MOD_CAP: Number(e.target.value) })}
                    className="w-full bg-[#0B111B] border border-[#253347] rounded px-2 py-1 font-mono text-[#E6EDF5]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#8C9DB5]">SKILL_BEST (min +)</span>
                  <input
                    type="number"
                    min={1}
                    max={3}
                    value={rules.SKILL_BEST}
                    onChange={(e) => onChangeRules({ ...rules, SKILL_BEST: Number(e.target.value) })}
                    className="w-full bg-[#0B111B] border border-[#253347] rounded px-2 py-1 font-mono text-[#E6EDF5]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#8C9DB5]">SAVE_CHAR_BEST (min +)</span>
                  <input
                    type="number"
                    min={1}
                    max={3}
                    value={rules.SAVE_CHAR_BEST}
                    onChange={(e) => onChangeRules({ ...rules, SAVE_CHAR_BEST: Number(e.target.value) })}
                    className="w-full bg-[#0B111B] border border-[#253347] rounded px-2 py-1 font-mono text-[#E6EDF5]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#8C9DB5]">Meta Shrinkage k</span>
                  <input
                    type="number"
                    min={5}
                    max={100}
                    value={rules.SHRINKAGE_K}
                    onChange={(e) => onChangeRules({ ...rules, SHRINKAGE_K: Number(e.target.value) })}
                    className="w-full bg-[#0B111B] border border-[#253347] rounded px-2 py-1 font-mono text-[#E6EDF5]"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="xl:col-span-7 bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1F2A3C] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                Pflicht-Testfälle der Mathhammer-Engine (Spec 6.3 &amp; O5)
              </h3>
              <span
                className={`text-xs font-mono font-semibold ${
                  passedCount === testResults.length ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {passedCount} / {testResults.length} bestanden
              </span>
            </div>
            <div className="divide-y divide-[#1A2434] max-h-[520px] overflow-y-auto">
              {testResults.map((t) => (
                <div key={t.id} className="px-4 py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-medium text-[#E6EDF5]">
                      <span className="font-mono text-[#8C9DB5] mr-1.5">{t.id}</span>
                      {t.name}
                    </div>
                    <div className="text-[11px] font-mono text-[#8C9DB5]">
                      Erwartet: {t.expected} · Ist: <span className="text-[#CBD5E1]">{t.actual}</span>
                    </div>
                  </div>
                  {t.passed ? (
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                      OK
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-red-400 font-medium shrink-0">
                      <XCircle className="w-4 h-4" />
                      Abweichung
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
