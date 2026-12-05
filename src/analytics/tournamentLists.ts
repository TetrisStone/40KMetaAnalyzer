import { FORCE_DISPOSITIONS, ForceDisposition } from '../engine/rules';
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

export interface EnrichedListUnit {
  datasheetId: string;
  name: string;
  role: string;
  models: number;
  pts: number;
  enhancement: string;
  isWarlord: boolean;
}

export interface EnrichedTournamentList {
  listId: string;
  eventId: string;
  eventName: string;
  eventDate: string;
  eventCountry: string;
  eventCity: string;
  locationLabel: string;
  eventPlayers: number;
  eventRounds: number;
  playerHash: string;
  factionId: string;
  subFaction: string;
  effectiveFactionKey: string;
  effectiveFactionLabel: string;
  detachmentKey: string;
  detachmentLabel: string;
  disposition: ForceDisposition | '';
  totalPts: number;
  parseStatus: 'ok' | 'partial' | 'failed';
  hasPlacement: boolean;
  placement: number | null;
  wins: number;
  losses: number;
  draws: number;
  topCut: boolean;
  dropped: boolean;
  recordLabel: string;
  units: EnrichedListUnit[];
  attachments: ListAttachment[];
  unitCount: number;
  gamesCount: number;
}

export interface TournamentListsFilter {
  startDate: string;
  endDate: string;
  tournamentQuery: string;
  selectedEventIds: string[];
  selectedLocations: string[];
  selectedFactions: string[];
  selectedDetachments: string[];
  selectedDispositions: string[];
  minPlayers: number | null;
  maxPlayers: number | null;
  onlyTopCut: boolean;
}

export const DEFAULT_TOURNAMENT_LISTS_FILTER: TournamentListsFilter = {
  startDate: '',
  endDate: '',
  tournamentQuery: '',
  selectedEventIds: [],
  selectedLocations: [],
  selectedFactions: [],
  selectedDetachments: [],
  selectedDispositions: [],
  minPlayers: null,
  maxPlayers: null,
  onlyTopCut: false,
};

export interface TournamentEventGroup {
  eventId: string;
  eventName: string;
  eventDate: string;
  eventCountry: string;
  eventCity: string;
  locationLabel: string;
  eventPlayers: number;
  eventRounds: number;
  totalEventLists: number;
  lists: EnrichedTournamentList[];
}

export interface ListMatchupRow {
  round: number;
  result: 'WIN' | 'LOSS' | 'DRAW';
  score: number;
  oppScore: number;
  scoreDiff: number;
  oppHash: string;
  oppFactionLabel: string;
  oppDetachmentLabel: string;
  oppDisposition: ForceDisposition | '';
  oppPlacement: number | null;
  oppRecordLabel: string;
  oppTopCut: boolean;
  oppList: EnrichedTournamentList | null;
}

export interface AttachedUnitGroup {
  leaders: EnrichedListUnit[];
  bodyguard: EnrichedListUnit;
  totalPts: number;
}

export interface StructuredListSections {
  attachedGroups: AttachedUnitGroup[];
  roleGroups: Array<{
    role: string;
    units: EnrichedListUnit[];
  }>;
}

const SLUG_OVERRIDES: Record<string, string> = {
  montka: "Mont'ka",
  kauyon: 'Kauyon',
  emperors_chosen: "Emperor's Chosen",
  fist_of_the_godemperor: 'Fist of the God-Emperor',
  forgefathers_seekers: "Forgefather's Seekers",
  reapers_wager: "Reaper's Wager",
  hammer_of_avernii: 'Hammer of Avernii',
  liberator_assault_group: 'Liberator Assault Group',
  bastion_task_force: 'Bastion Task Force',
  fellhammer_siegehosts: 'Fellhammer Siege-Host',
  ragecursed_onslaught: 'Ragecursed Onslaught',
};

const SM_GENERIC_KEY = 'SM::Codex SM';
const SM_GENERIC_LABEL = 'Space Marines (Codex)';

/**
 * Strictly removes any player name, team name, Discord handle, or author lines
 * from raw submitted army list text so real player identities are never exposed.
 */
export function sanitizeArmyListText(rawText: string): string {
  if (!rawText) return '';
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ');
  const lines = normalized.split('\n');
  const out: string[] = [];

  const alwaysStripRe =
    /^\s*[+*•\-–—]?\s*(?:player\s*name|player|spieler\s*name|spieler|team\s*name|discord[\s\-]*(?:name|tag|id)?|created\s*by|submitted\s*by|author|user\s*name|e-?mail|club|verein)\s*[:\-]/i;
  const headerOnlyStripRe = /^\s*[+*•\-–—]?\s*(?:name|team)\s*[:\-]/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (alwaysStripRe.test(line)) continue;
    if (i < 16 && headerOnlyStripRe.test(line)) continue;
    out.push(line);
  }

  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function humanizeDetachmentSlug(rawId: string): string {
  const clean = (rawId || '').trim();
  if (!clean) return 'Unbekannt';
  const low = clean.toLowerCase();
  if (SLUG_OVERRIDES[low]) return SLUG_OVERRIDES[low];
  if (/^\d+$/.test(clean)) return `Detachment #${clean}`;
  return clean
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function getEffectiveFaction(
  factionId: string,
  subFaction: string | undefined,
  factionNameMap: Map<string, string>
): { key: string; label: string } {
  if (factionId === 'SM') {
    const sf = (subFaction || '').trim();
    if (
      !sf ||
      sf.toLowerCase() === 'codex sm' ||
      sf.toLowerCase() === 'space marines' ||
      sf.toLowerCase() === 'adeptus astartes'
    ) {
      return { key: SM_GENERIC_KEY, label: SM_GENERIC_LABEL };
    }
    return { key: `SM::${sf}`, label: sf };
  }
  return {
    key: factionId,
    label: factionNameMap.get(factionId) ?? factionId,
  };
}

export function formatEventLocation(country: string, city?: string): string {
  const c = (country || '').trim();
  const ct = (city || '').trim();
  if (ct && c) return `${c} · ${ct}`;
  if (ct) return ct;
  return c || 'Unbekannt';
}

export function buildEnrichedTournamentLists(
  events: TournamentEvent[],
  participants: TournamentParticipant[],
  lists: ArmyList[],
  listUnits: ListUnit[],
  listAttachments: ListAttachment[],
  games: TournamentGame[],
  factions: Faction[],
  detachments: Detachment[],
  datasheets: DatasheetFull[]
): EnrichedTournamentList[] {
  const eventMap = new Map(events.map((e) => [e.id, e]));
  const factionNameMap = new Map(factions.map((f) => [f.id, f.name]));
  const detachmentMap = new Map(detachments.map((d) => [d.id, d.name]));
  const dsMap = new Map(datasheets.map((d) => [d.id, d]));

  const participantMap = new Map<string, TournamentParticipant>();
  for (const p of participants) {
    participantMap.set(`${p.event_id}|${p.player_hash}`, p);
  }

  const unitsByList = new Map<string, EnrichedListUnit[]>();
  for (const lu of listUnits) {
    const ds = dsMap.get(lu.datasheet_id);
    const item: EnrichedListUnit = {
      datasheetId: lu.datasheet_id,
      name: ds?.name ?? `Datasheet #${lu.datasheet_id}`,
      role: ds?.role || 'Other Datasheets',
      models: lu.models,
      pts: lu.pts,
      enhancement: lu.enhancement || '',
      isWarlord: Boolean(lu.is_warlord),
    };
    const arr = unitsByList.get(lu.list_id);
    if (arr) arr.push(item);
    else unitsByList.set(lu.list_id, [item]);
  }

  const attachmentsByList = new Map<string, ListAttachment[]>();
  for (const la of listAttachments) {
    const arr = attachmentsByList.get(la.list_id);
    if (arr) arr.push(la);
    else attachmentsByList.set(la.list_id, [la]);
  }

  const gameCountByPlayer = new Map<string, number>();
  const seenGameKeys = new Set<string>();
  for (const g of games) {
    const dedupKey = `${g.event_id}|${g.player_hash}|${g.round}|${g.opp_hash}`;
    if (seenGameKeys.has(dedupKey)) continue;
    seenGameKeys.add(dedupKey);
    const pk = `${g.event_id}|${g.player_hash}`;
    gameCountByPlayer.set(pk, (gameCountByPlayer.get(pk) ?? 0) + 1);
  }

  const enriched: EnrichedTournamentList[] = [];

  for (const l of lists) {
    const ev = eventMap.get(l.event_id);
    if (!ev) continue;

    const pk = `${l.event_id}|${l.player_hash}`;
    const part = participantMap.get(pk);

    const factionId = l.faction_id || part?.faction_id || '';
    const subFaction = (l.sub_faction || part?.sub_faction || '').trim();
    const { key: effectiveFactionKey, label: effectiveFactionLabel } = getEffectiveFaction(
      factionId,
      subFaction,
      factionNameMap
    );

    const rawDetId = (l.detachment_id || part?.detachment_id || '').trim();
    const detachmentLabel = rawDetId
      ? detachmentMap.get(rawDetId) ?? humanizeDetachmentSlug(rawDetId)
      : 'Unbekannt';
    const detachmentKey = rawDetId ? detachmentLabel.toLowerCase() : '__unknown__';

    const units = unitsByList.get(l.id) ?? [];
    const attachments = attachmentsByList.get(l.id) ?? [];
    const computedPts = units.reduce((acc, u) => acc + (u.pts || 0), 0);
    const totalPts = l.total_pts > 0 ? l.total_pts : computedPts;

    const hasPlacement = Boolean(part && part.placement > 0);
    const placement = hasPlacement && part ? part.placement : null;
    const wins = part?.wins ?? 0;
    const losses = part?.losses ?? 0;
    const draws = part?.draws ?? 0;
    const hasRecord = Boolean(part && (wins > 0 || losses > 0 || draws > 0 || hasPlacement));
    const recordLabel = hasRecord
      ? draws > 0
        ? `${wins}-${losses}-${draws}`
        : `${wins}-${losses}`
      : '—';

    const eventCountry = (ev.country || '').trim();
    const eventCity = (ev.city || '').trim();

    enriched.push({
      listId: l.id,
      eventId: ev.id,
      eventName: ev.name.trim(),
      eventDate: ev.start_date,
      eventCountry,
      eventCity,
      locationLabel: formatEventLocation(eventCountry, eventCity),
      eventPlayers: ev.players,
      eventRounds: ev.rounds,
      playerHash: l.player_hash,
      factionId,
      subFaction,
      effectiveFactionKey,
      effectiveFactionLabel,
      detachmentKey,
      detachmentLabel,
      disposition: l.disposition || '',
      totalPts,
      parseStatus: l.parse_status,
      hasPlacement,
      placement,
      wins,
      losses,
      draws,
      topCut: Boolean(part?.top_cut),
      dropped: Boolean(part?.dropped),
      recordLabel,
      units,
      attachments,
      unitCount: units.length,
      gamesCount: gameCountByPlayer.get(pk) ?? 0,
    });
  }

  return sortTournamentListsDefault(enriched);
}

/**
 * Default sort: newest tournament first (start_date DESC, players DESC, eventName ASC),
 * then lists within each tournament by placement starting from #1 (1, 2, 3, ...),
 * with lists lacking a placement placed at the end of their tournament.
 */
export function sortTournamentListsDefault(
  entries: EnrichedTournamentList[]
): EnrichedTournamentList[] {
  return [...entries].sort((a, b) => {
    const dateDiff = b.eventDate.localeCompare(a.eventDate);
    if (dateDiff !== 0) return dateDiff;

    const playerDiff = b.eventPlayers - a.eventPlayers;
    if (playerDiff !== 0) return playerDiff;

    const evNameDiff = a.eventName.localeCompare(b.eventName, 'de');
    if (evNameDiff !== 0) return evNameDiff;

    const evIdDiff = a.eventId.localeCompare(b.eventId);
    if (evIdDiff !== 0) return evIdDiff;

    // Within same tournament: rank #1, #2, #3... first; unranked at bottom
    const pa = a.placement ?? Number.MAX_SAFE_INTEGER;
    const pb = b.placement ?? Number.MAX_SAFE_INTEGER;
    if (pa !== pb) return pa - pb;

    if (a.wins !== b.wins) return b.wins - a.wins;
    return a.effectiveFactionLabel.localeCompare(b.effectiveFactionLabel, 'de');
  });
}

export function filterTournamentLists(
  entries: EnrichedTournamentList[],
  filter: TournamentListsFilter
): EnrichedTournamentList[] {
  const qTourney = filter.tournamentQuery.trim().toLowerCase();
  const eventSet = filter.selectedEventIds.length > 0 ? new Set(filter.selectedEventIds) : null;
  const locSet = filter.selectedLocations.length > 0 ? new Set(filter.selectedLocations) : null;
  const factionSet = filter.selectedFactions.length > 0 ? new Set(filter.selectedFactions) : null;
  const detSet = filter.selectedDetachments.length > 0 ? new Set(filter.selectedDetachments) : null;
  const dispSet = filter.selectedDispositions.length > 0 ? new Set(filter.selectedDispositions) : null;

  return entries.filter((entry) => {
    if (filter.startDate && entry.eventDate < filter.startDate) return false;
    if (filter.endDate && entry.eventDate > filter.endDate) return false;

    if (qTourney) {
      const hay = `${entry.eventName} ${entry.locationLabel}`.toLowerCase();
      if (!hay.includes(qTourney)) return false;
    }

    if (eventSet && !eventSet.has(entry.eventId)) return false;

    if (locSet) {
      const matchesCountry = entry.eventCountry && locSet.has(entry.eventCountry);
      const matchesFull = locSet.has(entry.locationLabel);
      const matchesCity = entry.eventCity && locSet.has(entry.eventCity);
      if (!matchesCountry && !matchesFull && !matchesCity) return false;
    }

    if (factionSet && !factionSet.has(entry.effectiveFactionKey)) return false;

    if (detSet && !detSet.has(entry.detachmentKey)) return false;

    if (dispSet) {
      const dispVal = entry.disposition || '__none__';
      if (!dispSet.has(dispVal)) return false;
    }

    if (filter.minPlayers !== null && entry.eventPlayers < filter.minPlayers) return false;
    if (filter.maxPlayers !== null && entry.eventPlayers > filter.maxPlayers) return false;

    if (filter.onlyTopCut && !entry.topCut) return false;

    return true;
  });
}

export function groupListsByEvent(
  filteredSortedEntries: EnrichedTournamentList[],
  allEntries: EnrichedTournamentList[]
): TournamentEventGroup[] {
  const totalByEvent = new Map<string, number>();
  for (const e of allEntries) {
    totalByEvent.set(e.eventId, (totalByEvent.get(e.eventId) ?? 0) + 1);
  }

  const groups: TournamentEventGroup[] = [];
  const groupByEventId = new Map<string, TournamentEventGroup>();

  for (const entry of filteredSortedEntries) {
    let grp = groupByEventId.get(entry.eventId);
    if (!grp) {
      grp = {
        eventId: entry.eventId,
        eventName: entry.eventName,
        eventDate: entry.eventDate,
        eventCountry: entry.eventCountry,
        eventCity: entry.eventCity,
        locationLabel: entry.locationLabel,
        eventPlayers: entry.eventPlayers,
        eventRounds: entry.eventRounds,
        totalEventLists: totalByEvent.get(entry.eventId) ?? 0,
        lists: [],
      };
      groupByEventId.set(entry.eventId, grp);
      groups.push(grp);
    }
    grp.lists.push(entry);
  }

  return groups;
}

export function getListMatchups(
  entry: EnrichedTournamentList,
  games: TournamentGame[],
  allEnrichedByEventAndHash: Map<string, EnrichedTournamentList>,
  participantsByEventAndHash: Map<string, TournamentParticipant>,
  factions: Faction[],
  detachments: Detachment[]
): ListMatchupRow[] {
  const factionNameMap = new Map(factions.map((f) => [f.id, f.name]));
  const detachmentMap = new Map(detachments.map((d) => [d.id, d.name]));

  const playerGames = games
    .filter((g) => g.event_id === entry.eventId && g.player_hash === entry.playerHash)
    .sort((a, b) => a.round - b.round);

  const seen = new Set<string>();
  const rows: ListMatchupRow[] = [];

  for (const g of playerGames) {
    const key = `${g.round}|${g.opp_hash}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const oppKey = `${g.event_id}|${g.opp_hash}`;
    const oppList = allEnrichedByEventAndHash.get(oppKey) ?? null;
    const oppPart = participantsByEventAndHash.get(oppKey) ?? null;

    let oppFactionLabel = 'Unbekannt';
    let oppDetachmentLabel = 'Unbekannt';
    let oppDisposition: ForceDisposition | '' = '';
    let oppPlacement: number | null = null;
    let oppRecordLabel = '—';
    let oppTopCut = false;

    if (oppList) {
      oppFactionLabel = oppList.effectiveFactionLabel;
      oppDetachmentLabel = oppList.detachmentLabel;
      oppDisposition = oppList.disposition;
      oppPlacement = oppList.placement;
      oppRecordLabel = oppList.recordLabel;
      oppTopCut = oppList.topCut;
    } else if (oppPart) {
      oppFactionLabel = getEffectiveFaction(
        oppPart.faction_id,
        oppPart.sub_faction,
        factionNameMap
      ).label;
      oppDetachmentLabel = oppPart.detachment_id
        ? detachmentMap.get(oppPart.detachment_id) ?? humanizeDetachmentSlug(oppPart.detachment_id)
        : 'Unbekannt';
      oppPlacement = oppPart.placement > 0 ? oppPart.placement : null;
      oppRecordLabel =
        oppPart.draws > 0
          ? `${oppPart.wins}-${oppPart.losses}-${oppPart.draws}`
          : `${oppPart.wins}-${oppPart.losses}`;
      oppTopCut = Boolean(oppPart.top_cut);
    }

    rows.push({
      round: g.round,
      result: g.result,
      score: g.score,
      oppScore: g.opp_score,
      scoreDiff: g.score - g.opp_score,
      oppHash: g.opp_hash,
      oppFactionLabel,
      oppDetachmentLabel,
      oppDisposition,
      oppPlacement,
      oppRecordLabel,
      oppTopCut,
      oppList,
    });
  }

  return rows;
}

const ROLE_ORDER: Record<string, number> = {
  'Epic Heroes': 1,
  Characters: 2,
  Character: 2,
  Battleline: 3,
  'Dedicated Transports': 4,
  'Other Datasheets': 5,
  'Allied Units': 6,
  Fortifications: 7,
};

function normalizeRoleLabel(role: string): string {
  const r = (role || '').trim();
  if (!r) return 'Other Datasheets';
  if (r.toLowerCase() === 'character') return 'Characters';
  return r;
}

export function buildStructuredListSections(entry: EnrichedTournamentList): StructuredListSections {
  const used = new Set<number>();
  const attachedGroups: AttachedUnitGroup[] = [];

  // Group attachments by bodyguard_id so multi-leader squads stay together
  const attByBodyguard = new Map<string, string[]>();
  for (const att of entry.attachments) {
    const arr = attByBodyguard.get(att.bodyguard_id);
    if (arr) arr.push(att.leader_id);
    else attByBodyguard.set(att.bodyguard_id, [att.leader_id]);
  }

  for (const [bgId, leaderIds] of attByBodyguard.entries()) {
    const bgIdx = entry.units.findIndex((u, idx) => !used.has(idx) && u.datasheetId === bgId);
    if (bgIdx === -1) continue;

    const foundLeaderIdxs: number[] = [];
    for (const lid of leaderIds) {
      const lIdx = entry.units.findIndex(
        (u, idx) => !used.has(idx) && idx !== bgIdx && !foundLeaderIdxs.includes(idx) && u.datasheetId === lid
      );
      if (lIdx !== -1) foundLeaderIdxs.push(lIdx);
    }

    if (foundLeaderIdxs.length === 0) continue;

    used.add(bgIdx);
    const leaders: EnrichedListUnit[] = [];
    for (const li of foundLeaderIdxs) {
      used.add(li);
      leaders.push(entry.units[li]);
    }
    const bodyguard = entry.units[bgIdx];
    const totalPts = bodyguard.pts + leaders.reduce((acc, u) => acc + u.pts, 0);
    attachedGroups.push({ leaders, bodyguard, totalPts });
  }

  const byRole = new Map<string, EnrichedListUnit[]>();
  entry.units.forEach((u, idx) => {
    if (used.has(idx)) return;
    const role = normalizeRoleLabel(u.role);
    const arr = byRole.get(role);
    if (arr) arr.push(u);
    else byRole.set(role, [u]);
  });

  const roleGroups = Array.from(byRole.entries())
    .map(([role, units]) => ({
      role,
      units: [...units].sort((a, b) => {
        if (a.isWarlord !== b.isWarlord) return a.isWarlord ? -1 : 1;
        return b.pts - a.pts || a.name.localeCompare(b.name);
      }),
    }))
    .sort((a, b) => (ROLE_ORDER[a.role] ?? 99) - (ROLE_ORDER[b.role] ?? 99) || a.role.localeCompare(b.role));

  return { attachedGroups, roleGroups };
}

export function formatStructuredListAsText(entry: EnrichedTournamentList): string {
  const lines: string[] = [
    `${entry.effectiveFactionLabel} — ${entry.detachmentLabel}`,
    `Event: ${entry.eventName} (${entry.eventDate} · ${entry.locationLabel})`,
    `Platzierung: ${entry.placement ? `#${entry.placement}` : '—'} · Bilanz: ${entry.recordLabel}${entry.disposition ? ` · Disposition: ${entry.disposition}` : ''} · ${entry.totalPts} Pkt`,
    '',
  ];

  const sections = buildStructuredListSections(entry);
  if (sections.attachedGroups.length > 0) {
    lines.push('ATTACHED UNITS');
    for (const grp of sections.attachedGroups) {
      const ldNames = grp.leaders
        .map(
          (l) =>
            `${l.models}x ${l.name}${l.isWarlord ? ' [Warlord]' : ''}${l.enhancement ? ` (${l.enhancement})` : ''} (${l.pts} Pkt)`
        )
        .join(' + ');
      lines.push(`• ${ldNames} → ${grp.bodyguard.models}x ${grp.bodyguard.name} (${grp.bodyguard.pts} Pkt) = ${grp.totalPts} Pkt`);
    }
    lines.push('');
  }

  for (const rg of sections.roleGroups) {
    lines.push(rg.role.toUpperCase());
    for (const u of rg.units) {
      lines.push(
        `• ${u.models}x ${u.name}${u.isWarlord ? ' [Warlord]' : ''}${u.enhancement ? ` (${u.enhancement})` : ''} (${u.pts} Pkt)`
      );
    }
    lines.push('');
  }

  return lines.join('\n').trim();
}

export function getDispositionOptions(): Array<{ value: string; label: string }> {
  return [
    ...FORCE_DISPOSITIONS.map((d) => ({ value: d, label: d })),
    { value: '__none__', label: 'Ohne Angabe' },
  ];
}
