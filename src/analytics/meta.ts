import { DEFAULT_11TH_RULES, FORCE_DISPOSITIONS, ForceDisposition, RulesConfig } from '../engine/rules';
import {
  ArmyList,
  DatasheetFull,
  ListAttachment,
  ListUnit,
  TargetArchetype,
  TournamentEvent,
  TournamentGame,
  TournamentParticipant,
} from '../types/domain';
import {
  AbilityMode,
  buildWeightedTargets,
  computeFactionRankings,
  computeMetaArchetypeWeights,
  getDatasheetSubFaction,
  matchDatasheetToArchetypeId,
  resolveUnitLoadout,
} from './mathhammer';
import { DEFAULT_CTX, EMPTY_MODS, WeaponProfile } from '../engine/crunch';
import { distStats } from '../engine/dice';

export interface MetaFilter {
  factionId: string; // 'ALL' or specific faction_id
  subFaction?: string; // 'ALL' or Space Marines chapter (e.g. 'Dark Angels')
  startDate: string; // YYYY-MM-DD
  endDate: string;
  minPlayers: number;
  minRounds: number;
  minListCoverage: number;
  country: string; // 'ALL' or country code
  onlyUndefeated: boolean;
  onlyTopCut: boolean;
  excludeMirrors: boolean;
}

export interface UnitMetaRow {
  datasheetId: string;
  name: string;
  factionId: string;
  factionName: string;
  listsWithUnit: number;
  totalFactionLists: number;
  usageRate: number; // 0..1
  avgCountWhenTaken: number;
  undefeatedListsCount: number;
  undefeatedRate: number;
  games: number;
  rawWinRate: number;
  shrunkWinRate: number;
  factionWinRate: number;
  winDelta: number;
  ci90Low: number;
  ci90High: number;
  topDisposition: string;
  dispositionBreakdown: Record<string, { lists: number; usage: number; games: number; winDelta: number }>;
  vsOppDisposition: Record<string, { games: number; winRate: number; winDelta: number }>;
}

export interface CoOccurrenceRow {
  unitAId: string;
  unitAName: string;
  unitBId: string;
  unitBName: string;
  coLists: number;
  pA: number;
  pB: number;
  pAB: number;
  lift: number;
}

export interface DispositionPairCell {
  ownDisposition: ForceDisposition;
  oppDisposition: ForceDisposition;
  games: number;
  wins: number;
  winRate: number;
  avgVpDiff: number;
}

export interface WeeklyTrendPoint {
  week: string; // YYYY-Wxx or YYYY-MM-DD (Monday of week)
  totalLists: number;
  unitUsage: Record<string, number>; // datasheetId -> usageRate (0..1)
}

export interface MispricingPoint {
  pointId: string; // datasheetId for solo, `${datasheetId}+${leaderId}` for attached combo
  datasheetId: string;
  name: string;
  factionId: string;
  factionName: string;
  subFaction: string;
  unitSize: number;
  pts: number;
  efficiency: number;
  durabilityPerPt: number;
  oc: number;
  totalOc: number;
  ocPer100Pts: number;
  move: number;
  usageRate: number;
  winDelta: number;
  games: number;
  listsCount: number;
  predictedUsage: number;
  residual: number; // actualUsage - predictedUsage
  isAttachedCombo: boolean;
  leaderId: string | null;
  leaderName: string | null;
  abilityBadges: string[];
}

export interface ArchetypeMetaRow {
  archetypeId: string;
  label: string;
  profileText: string; // e.g. "T6 · W3 · 2+/4++"
  unitEntriesCount: number;
  unitShare: number; // 0..1 share of all classified unit entries
  totalPts: number;
  ptsShare: number; // 0..1 share of total classified points (Meta weight!)
  listsWithArchetype: number;
  listUsageRate: number; // 0..1 share of scoped lists containing >=1 unit of this archetype
  avgPtsWhenTaken: number;
  avgUnitsWhenTaken: number;
  games: number;
  rawWinRate: number;
  shrunkWinRate: number;
  winDelta: number; // shrunkWinRate - factionBaseWinRate
  heavyLists: number; // lists investing >= 350 pts into this archetype
  heavyGames: number;
  heavyWinRate: number;
  heavyWinDelta: number;
  topUnits: Array<{ datasheetId: string; name: string; count: number }>;
}

export type OffensiveProfileId =
  | 'anti_horde_t3'
  | 'anti_meq_t4'
  | 'anti_teq_t6'
  | 'anti_tank_t10'
  | 'anti_t12';

export interface OffensiveProfileMetaRow {
  id: OffensiveProfileId;
  label: string;
  spec: string;
  targetHint: string;
  totalDmgShare: number;
  rangedDmgShare: number;
  meleeDmgShare: number;
  rangedRatio: number;
  avgAttacksPerList: number;
  avgRangedAttacksPerList: number;
  avgMeleeAttacksPerList: number;
  avgRawDmgPerList: number;
  avgRangedDmgPerList: number;
  avgMeleeDmgPerList: number;
  listPresenceRate: number;
  heavyLists: number;
  heavyGames: number;
  heavyWinRate: number;
  heavyWinDelta: number;
  topWeapons: Array<{
    weaponName: string;
    profileText: string;
    melee: boolean;
    share: number;
  }>;
  topUnits: Array<{
    datasheetId: string;
    name: string;
    factionId: string;
    share: number;
  }>;
}

export interface MetaAnalysisResult {
  filteredEventsCount: number;
  filteredListsCount: number;
  filteredGamesCount: number;
  factionBaseWinRate: number;
  unitRows: UnitMetaRow[];
  archetypeRows: ArchetypeMetaRow[];
  offensiveProfileRows: OffensiveProfileMetaRow[];
  coOccurrences: CoOccurrenceRow[];
  dispositionSummary: Array<{
    disposition: ForceDisposition;
    lists: number;
    share: number;
    games: number;
    winRate: number;
  }>;
  dispositionPairs: DispositionPairCell[];
  weeklyTrends: WeeklyTrendPoint[];
}

/**
 * Log-Gamma approximation (Lanczos) for exact Beta-Posterior 90% credible intervals.
 */
function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  z -= 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) x += p[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 100;
  const EPS = 3e-7;
  const FPMIN = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/**
 * Exact quantile of Beta(alpha, beta) via bisection (tolerance 1e-4).
 */
export function betaQuantile(q: number, alpha: number, beta: number): number {
  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 28; iter++) {
    const mid = 0.5 * (lo + hi);
    const cdf = regularizedIncompleteBeta(mid, alpha, beta);
    if (cdf < q) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

function weekBucket(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr.slice(0, 10);
  const day = d.getUTCDay();
  const diff = (day === 0 ? -6 : 1) - day; // Monday of that week
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

/**
 * Computes full Meta Analytics: Usage, Empirical Bayes Win-Delta + 90% Beta Posterior,
 * Co-Occurrence (Lift), Force Dispositions (own & opponent pairs), and Weekly Trends.
 */
export function computeMetaAnalytics(
  events: TournamentEvent[],
  participants: TournamentParticipant[],
  lists: ArmyList[],
  listUnits: ListUnit[],
  games: TournamentGame[],
  datasheets: DatasheetFull[],
  filter: MetaFilter,
  rules: RulesConfig = DEFAULT_11TH_RULES,
  archetypes: TargetArchetype[] = []
): MetaAnalysisResult {
  const dsMap = new Map(datasheets.map((d) => [d.id, d]));

  // 1. Filter events
  const validEvents = events.filter((ev) => {
    if (filter.startDate && ev.start_date < filter.startDate) return false;
    if (filter.endDate && ev.start_date > filter.endDate) return false;
    if (ev.players < filter.minPlayers) return false;
    if (ev.rounds < filter.minRounds) return false;
    if (ev.list_coverage < filter.minListCoverage) return false;
    if (filter.country && filter.country !== 'ALL' && ev.country !== filter.country) return false;
    return true;
  });
  const validEventMap = new Map(validEvents.map((e) => [e.id, e]));

  // Map participants by event_id:player_hash
  const partMap = new Map<string, TournamentParticipant>();
  for (const p of participants) {
    if (validEventMap.has(p.event_id)) {
      partMap.set(`${p.event_id}:${p.player_hash}`, p);
    }
  }

  // Map all valid lists by event_id:player_hash (needed to look up opponent disposition too)
  const listByPlayerKey = new Map<string, ArmyList>();
  for (const l of lists) {
    if (validEventMap.has(l.event_id)) {
      listByPlayerKey.set(`${l.event_id}:${l.player_hash}`, l);
    }
  }

  // Filter lists for the active faction, sub-faction & undefeated/top-cut constraints
  const scopedLists = lists.filter((l) => {
    if (!validEventMap.has(l.event_id)) return false;
    if (filter.factionId !== 'ALL' && l.faction_id !== filter.factionId) return false;
    const part = partMap.get(`${l.event_id}:${l.player_hash}`);
    if (filter.subFaction && filter.subFaction !== 'ALL') {
      const listSub = l.sub_faction || part?.sub_faction || '';
      if (listSub !== filter.subFaction) return false;
    }
    if (filter.onlyUndefeated && (!part || part.losses > 0)) return false;
    if (filter.onlyTopCut && (!part || !part.top_cut)) return false;
    return true;
  });

  const scopedListIds = new Set(scopedLists.map((l) => l.id));
  const scopedPlayerKeys = new Set(scopedLists.map((l) => `${l.event_id}:${l.player_hash}`));

  // Group list_units by list_id
  const unitsByList = new Map<string, Map<string, number>>();
  for (const lu of listUnits) {
    if (!scopedListIds.has(lu.list_id)) continue;
    let map = unitsByList.get(lu.list_id);
    if (!map) {
      map = new Map();
      unitsByList.set(lu.list_id, map);
    }
    map.set(lu.datasheet_id, (map.get(lu.datasheet_id) ?? 0) + 1);
  }

  // Filter games belonging to scoped players (exclude mirrors if requested)
  const scopedGames = games.filter((g) => {
    if (!validEventMap.has(g.event_id)) return false;
    const pKey = `${g.event_id}:${g.player_hash}`;
    if (!scopedPlayerKeys.has(pKey)) return false;
    if (filter.excludeMirrors) {
      const pSelf = partMap.get(pKey);
      const pOpp = partMap.get(`${g.event_id}:${g.opp_hash}`);
      if (pSelf && pOpp && pSelf.faction_id === pOpp.faction_id) {
        return false;
      }
    }
    return true;
  });

  // Compute faction baseline win rate p0 (draws = 0.5)
  const factionStats = new Map<string, { w: number; g: number }>();
  let totalWinsAll = 0;
  let totalGamesAll = 0;

  for (const g of scopedGames) {
    const pKey = `${g.event_id}:${g.player_hash}`;
    const list = listByPlayerKey.get(pKey);
    const fid = list?.faction_id ?? 'UNKNOWN';
    const score = g.result === 'WIN' ? 1 : g.result === 'DRAW' ? 0.5 : 0;
    const cur = factionStats.get(fid) ?? { w: 0, g: 0 };
    cur.w += score;
    cur.g += 1;
    factionStats.set(fid, cur);
    totalWinsAll += score;
    totalGamesAll += 1;
  }

  const factionBaseWinRate = totalGamesAll > 0 ? totalWinsAll / totalGamesAll : 0.5;

  // Count faction lists per factionId
  const listsCountByFaction = new Map<string, number>();
  const undefeatedCountByFaction = new Map<string, number>();
  for (const l of scopedLists) {
    listsCountByFaction.set(l.faction_id, (listsCountByFaction.get(l.faction_id) ?? 0) + 1);
    const part = partMap.get(`${l.event_id}:${l.player_hash}`);
    if (part && part.losses === 0) {
      undefeatedCountByFaction.set(
        l.faction_id,
        (undefeatedCountByFaction.get(l.faction_id) ?? 0) + 1
      );
    }
  }

  // Index games per list
  const gamesByListId = new Map<string, TournamentGame[]>();
  for (const g of scopedGames) {
    const list = listByPlayerKey.get(`${g.event_id}:${g.player_hash}`);
    if (!list) continue;
    let arr = gamesByListId.get(list.id);
    if (!arr) {
      arr = [];
      gamesByListId.set(list.id, arr);
    }
    arr.push(g);
  }

  // Aggregate per unit
  interface UnitAgg {
    listsWithUnit: number;
    totalUnitEntries: number;
    undefeatedLists: number;
    wins: number;
    games: number;
    byDisp: Record<string, { lists: number; wins: number; games: number }>;
    byOppDisp: Record<string, { wins: number; games: number }>;
  }

  const unitAggs = new Map<string, UnitAgg>();
  const dispListCounts = new Map<string, number>();
  const dispListCountsByFaction = new Map<string, Map<string, number>>();
  for (const l of scopedLists) {
    if (l.disposition) {
      dispListCounts.set(l.disposition, (dispListCounts.get(l.disposition) ?? 0) + 1);
      let facDispMap = dispListCountsByFaction.get(l.faction_id);
      if (!facDispMap) {
        facDispMap = new Map();
        dispListCountsByFaction.set(l.faction_id, facDispMap);
      }
      facDispMap.set(l.disposition, (facDispMap.get(l.disposition) ?? 0) + 1);
    }
  }

  for (const l of scopedLists) {
    const part = partMap.get(`${l.event_id}:${l.player_hash}`);
    const isUndefeated = Boolean(part && part.losses === 0);
    const unitCounts = unitsByList.get(l.id);
    if (!unitCounts) continue;
    const listGames = gamesByListId.get(l.id) ?? [];

    for (const [dsId, countInList] of unitCounts.entries()) {
      const dsObj = dsMap.get(dsId);
      // Only count units belonging to this list's own faction so allied units (e.g. AoI taken in SM lists)
      // never inflate the ally faction's pure Usage Rate above 100%.
      if (dsObj && dsObj.faction_id !== l.faction_id) {
        continue;
      }
      if (filter.factionId !== 'ALL' && dsObj && dsObj.faction_id !== filter.factionId) {
        continue;
      }
      let agg = unitAggs.get(dsId);
      if (!agg) {
        agg = {
          listsWithUnit: 0,
          totalUnitEntries: 0,
          undefeatedLists: 0,
          wins: 0,
          games: 0,
          byDisp: {},
          byOppDisp: {},
        };
        unitAggs.set(dsId, agg);
      }

      agg.listsWithUnit += 1;
      agg.totalUnitEntries += countInList;
      if (isUndefeated) agg.undefeatedLists += 1;

      const dispKey = l.disposition || 'Unbekannt';
      if (!agg.byDisp[dispKey]) agg.byDisp[dispKey] = { lists: 0, wins: 0, games: 0 };
      agg.byDisp[dispKey].lists += 1;

      for (const g of listGames) {
        const sc = g.result === 'WIN' ? 1 : g.result === 'DRAW' ? 0.5 : 0;
        agg.wins += sc;
        agg.games += 1;
        agg.byDisp[dispKey].wins += sc;
        agg.byDisp[dispKey].games += 1;

        const oppList = listByPlayerKey.get(`${g.event_id}:${g.opp_hash}`);
        const oppDisp = oppList?.disposition || 'Unbekannt';
        if (!agg.byOppDisp[oppDisp]) agg.byOppDisp[oppDisp] = { wins: 0, games: 0 };
        agg.byOppDisp[oppDisp].wins += sc;
        agg.byOppDisp[oppDisp].games += 1;
      }
    }
  }

  const k = Math.max(1, rules.SHRINKAGE_K);
  const unitRows: UnitMetaRow[] = [];

  for (const [dsId, agg] of unitAggs.entries()) {
    const ds = dsMap.get(dsId);
    if (!ds) continue;
    const totalFactionLists = listsCountByFaction.get(ds.faction_id) ?? scopedLists.length;
    const totalUndefeated = undefeatedCountByFaction.get(ds.faction_id) ?? 0;
    const fStat = factionStats.get(ds.faction_id);
    const p0 = fStat && fStat.g > 0 ? fStat.w / fStat.g : factionBaseWinRate;

    const rawWinRate = agg.games > 0 ? agg.wins / agg.games : p0;
    const shrunkWinRate = (agg.wins + k * p0) / (agg.games + k);
    const winDelta = shrunkWinRate - p0;

    // 90% Beta-Posterior interval around shrunk win rate
    const alphaPost = agg.wins + k * p0 + 1;
    const betaPost = Math.max(0, agg.games - agg.wins) + k * (1 - p0) + 1;
    const ci90Low = betaQuantile(0.05, alphaPost, betaPost) - p0;
    const ci90High = betaQuantile(0.95, alphaPost, betaPost) - p0;

    const dispositionBreakdown: UnitMetaRow['dispositionBreakdown'] = {};
    let topDisp = '—';
    let topDispLists = 0;

    for (const [disp, st] of Object.entries(agg.byDisp)) {
      const denom =
        dispListCountsByFaction.get(ds.faction_id)?.get(disp) ??
        dispListCounts.get(disp) ??
        totalFactionLists;
      const dispShrunk = (st.wins + k * p0) / (st.games + k);
      dispositionBreakdown[disp] = {
        lists: st.lists,
        usage: denom > 0 ? st.lists / denom : 0,
        games: st.games,
        winDelta: dispShrunk - p0,
      };
      if (st.lists > topDispLists && disp !== 'Unbekannt') {
        topDispLists = st.lists;
        topDisp = disp;
      }
    }

    const vsOppDisposition: UnitMetaRow['vsOppDisposition'] = {};
    for (const [oppDisp, st] of Object.entries(agg.byOppDisp)) {
      const oppShrunk = (st.wins + k * p0) / (st.games + k);
      vsOppDisposition[oppDisp] = {
        games: st.games,
        winRate: st.games > 0 ? st.wins / st.games : p0,
        winDelta: oppShrunk - p0,
      };
    }

    unitRows.push({
      datasheetId: dsId,
      name: ds.name,
      factionId: ds.faction_id,
      factionName: ds.faction_name,
      listsWithUnit: agg.listsWithUnit,
      totalFactionLists,
      usageRate: totalFactionLists > 0 ? agg.listsWithUnit / totalFactionLists : 0,
      avgCountWhenTaken: agg.listsWithUnit > 0 ? agg.totalUnitEntries / agg.listsWithUnit : 0,
      undefeatedListsCount: agg.undefeatedLists,
      undefeatedRate: totalUndefeated > 0 ? agg.undefeatedLists / totalUndefeated : 0,
      games: agg.games,
      rawWinRate,
      shrunkWinRate,
      factionWinRate: p0,
      winDelta,
      ci90Low,
      ci90High,
      topDisposition: topDisp,
      dispositionBreakdown,
      vsOppDisposition,
    });
  }

  unitRows.sort((a, b) => b.usageRate - a.usageRate);

  // 2. Co-Occurrence (Lift) within faction
  const coCounts = new Map<string, number>();
  const unitListTotals = new Map<string, number>();

  for (const l of scopedLists) {
    const unitMap = unitsByList.get(l.id);
    if (!unitMap) continue;
    const ids = Array.from(unitMap.keys()).sort();
    for (const id of ids) {
      unitListTotals.set(id, (unitListTotals.get(id) ?? 0) + 1);
    }
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = `${ids[i]}|${ids[j]}`;
        coCounts.set(key, (coCounts.get(key) ?? 0) + 1);
      }
    }
  }

  const coOccurrences: CoOccurrenceRow[] = [];
  const minCo = Math.max(1, rules.MIN_COOCCURRENCE_LISTS);
  for (const [pairKey, coLists] of coCounts.entries()) {
    if (coLists < minCo) continue;
    const [idA, idB] = pairKey.split('|');
    const dsA = dsMap.get(idA);
    const dsB = dsMap.get(idB);
    if (!dsA || !dsB || dsA.faction_id !== dsB.faction_id) continue;
    const nFaction = listsCountByFaction.get(dsA.faction_id) ?? scopedLists.length;
    if (nFaction <= 0) continue;

    const pA = (unitListTotals.get(idA) ?? 0) / nFaction;
    const pB = (unitListTotals.get(idB) ?? 0) / nFaction;
    const pAB = coLists / nFaction;
    const lift = pA > 0 && pB > 0 ? pAB / (pA * pB) : 0;

    coOccurrences.push({
      unitAId: idA,
      unitAName: dsA.name,
      unitBId: idB,
      unitBName: dsB.name,
      coLists,
      pA,
      pB,
      pAB,
      lift,
    });
  }
  coOccurrences.sort((a, b) => b.lift - a.lift);

  // 3. Force Disposition summary & Disposition Pair Matrix (v_disposition_pairs)
  const dispGames = new Map<string, { w: number; g: number }>();
  const pairMap = new Map<string, { w: number; g: number; vpDiffSum: number }>();

  for (const g of scopedGames) {
    const selfList = listByPlayerKey.get(`${g.event_id}:${g.player_hash}`);
    const oppList = listByPlayerKey.get(`${g.event_id}:${g.opp_hash}`);
    const ownDisp = selfList?.disposition;
    const oppDisp = oppList?.disposition;
    const sc = g.result === 'WIN' ? 1 : g.result === 'DRAW' ? 0.5 : 0;

    if (ownDisp) {
      const cur = dispGames.get(ownDisp) ?? { w: 0, g: 0 };
      cur.w += sc;
      cur.g += 1;
      dispGames.set(ownDisp, cur);
    }

    if (ownDisp && oppDisp) {
      const key = `${ownDisp}|${oppDisp}`;
      const cur = pairMap.get(key) ?? { w: 0, g: 0, vpDiffSum: 0 };
      cur.w += sc;
      cur.g += 1;
      cur.vpDiffSum += g.score - g.opp_score;
      pairMap.set(key, cur);
    }
  }

  const dispositionSummary = FORCE_DISPOSITIONS.map((disp) => {
    const cnt = dispListCounts.get(disp) ?? 0;
    const gs = dispGames.get(disp) ?? { w: 0, g: 0 };
    return {
      disposition: disp,
      lists: cnt,
      share: scopedLists.length > 0 ? cnt / scopedLists.length : 0,
      games: gs.g,
      winRate: gs.g > 0 ? gs.w / gs.g : 0,
    };
  });

  const dispositionPairs: DispositionPairCell[] = [];
  for (const ownD of FORCE_DISPOSITIONS) {
    for (const oppD of FORCE_DISPOSITIONS) {
      const st = pairMap.get(`${ownD}|${oppD}`) ?? { w: 0, g: 0, vpDiffSum: 0 };
      dispositionPairs.push({
        ownDisposition: ownD,
        oppDisposition: oppD,
        games: st.g,
        wins: st.w,
        winRate: st.g > 0 ? st.w / st.g : 0,
        avgVpDiff: st.g > 0 ? st.vpDiffSum / st.g : 0,
      });
    }
  }

  // 4. Weekly trends
  const weekBuckets = new Map<string, { lists: number; unitCounts: Map<string, number> }>();
  for (const l of scopedLists) {
    const ev = validEventMap.get(l.event_id);
    if (!ev) continue;
    const wk = weekBucket(ev.start_date);
    let b = weekBuckets.get(wk);
    if (!b) {
      b = { lists: 0, unitCounts: new Map() };
      weekBuckets.set(wk, b);
    }
    b.lists += 1;
    const uMap = unitsByList.get(l.id);
    if (uMap) {
      for (const dsId of uMap.keys()) {
        b.unitCounts.set(dsId, (b.unitCounts.get(dsId) ?? 0) + 1);
      }
    }
  }

  const weeklyTrends: WeeklyTrendPoint[] = Array.from(weekBuckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, data]) => {
      const unitUsage: Record<string, number> = {};
      for (const [dsId, cnt] of data.unitCounts.entries()) {
        unitUsage[dsId] = data.lists > 0 ? cnt / data.lists : 0;
      }
      return { week, totalLists: data.lists, unitUsage };
    });

  // 5. Target Archetype Meta Distribution & Success (how often & how successfully each archetype is played)
  const archetypeRows: ArchetypeMetaRow[] = [];
  if (archetypes.length > 0 && scopedLists.length > 0) {
    const dsToArch = new Map<string, string>();
    for (const ds of datasheets) {
      dsToArch.set(ds.id, matchDatasheetToArchetypeId(ds, archetypes));
    }

    // Group listUnits with pts by listId (only scopedLists)
    const listEntriesByList = new Map<string, ListUnit[]>();
    for (const lu of listUnits) {
      if (!scopedListIds.has(lu.list_id)) continue;
      let arr = listEntriesByList.get(lu.list_id);
      if (!arr) {
        arr = [];
        listEntriesByList.set(lu.list_id, arr);
      }
      arr.push(lu);
    }

    interface ArchAgg {
      unitEntriesCount: number;
      totalPts: number;
      listsWithArchetype: number;
      wins: number;
      games: number;
      heavyLists: number;
      heavyWins: number;
      heavyGames: number;
      unitCounts: Map<string, number>;
    }

    const archAggs = new Map<string, ArchAgg>();
    for (const a of archetypes) {
      archAggs.set(a.id, {
        unitEntriesCount: 0,
        totalPts: 0,
        listsWithArchetype: 0,
        wins: 0,
        games: 0,
        heavyLists: 0,
        heavyWins: 0,
        heavyGames: 0,
        unitCounts: new Map(),
      });
    }

    let grandTotalEntries = 0;
    let grandTotalPts = 0;
    const HEAVY_PTS_THRESHOLD = 350;

    for (const l of scopedLists) {
      const entries = listEntriesByList.get(l.id) ?? [];
      if (entries.length === 0) continue;

      const listPtsByArch = new Map<string, number>();
      const listCountByArch = new Map<string, number>();

      for (const lu of entries) {
        const ds = dsMap.get(lu.datasheet_id);
        if (!ds) continue;
        if (filter.factionId !== 'ALL' && ds.faction_id !== l.faction_id) continue;
        const archId = dsToArch.get(ds.id);
        if (!archId) continue;
        const agg = archAggs.get(archId);
        if (!agg) continue;

        const pts =
          lu.pts && lu.pts > 0
            ? lu.pts
            : ds.costs.find((c) => c.pts > 0)?.pts ?? 100;

        agg.unitEntriesCount += 1;
        agg.totalPts += pts;
        agg.unitCounts.set(ds.id, (agg.unitCounts.get(ds.id) ?? 0) + 1);
        grandTotalEntries += 1;
        grandTotalPts += pts;

        listPtsByArch.set(archId, (listPtsByArch.get(archId) ?? 0) + pts);
        listCountByArch.set(archId, (listCountByArch.get(archId) ?? 0) + 1);
      }

      const listGames = gamesByListId.get(l.id) ?? [];
      let listWins = 0;
      for (const g of listGames) {
        listWins += g.result === 'WIN' ? 1 : g.result === 'DRAW' ? 0.5 : 0;
      }

      for (const [archId, archPts] of listPtsByArch.entries()) {
        const agg = archAggs.get(archId);
        if (!agg) continue;
        agg.listsWithArchetype += 1;
        agg.wins += listWins;
        agg.games += listGames.length;
        if (archPts >= HEAVY_PTS_THRESHOLD) {
          agg.heavyLists += 1;
          agg.heavyWins += listWins;
          agg.heavyGames += listGames.length;
        }
      }
    }

    const p0 = factionBaseWinRate;
    const totalLists = Math.max(1, scopedLists.length);

    for (const a of archetypes) {
      const agg = archAggs.get(a.id)!;
      const rawWr = agg.games > 0 ? agg.wins / agg.games : p0;
      const shrunkWr = (agg.wins + k * p0) / (agg.games + k);
      const heavyShrunkWr = (agg.heavyWins + k * p0) / (agg.heavyGames + k);
      const topUnits = Array.from(agg.unitCounts.entries())
        .sort((x, y) => y[1] - x[1])
        .slice(0, 3)
        .map(([dsId, count]) => ({
          datasheetId: dsId,
          name: dsMap.get(dsId)?.name ?? dsId,
          count,
        }));

      archetypeRows.push({
        archetypeId: a.id,
        label: a.label,
        profileText: `T${a.t} · W${a.w} · ${a.sv}+${a.inv ? `/${a.inv}++` : ''}`,
        unitEntriesCount: agg.unitEntriesCount,
        unitShare: grandTotalEntries > 0 ? agg.unitEntriesCount / grandTotalEntries : 0,
        totalPts: agg.totalPts,
        ptsShare: grandTotalPts > 0 ? agg.totalPts / grandTotalPts : 0,
        listsWithArchetype: agg.listsWithArchetype,
        listUsageRate: agg.listsWithArchetype / totalLists,
        avgPtsWhenTaken:
          agg.listsWithArchetype > 0 ? agg.totalPts / agg.listsWithArchetype : 0,
        avgUnitsWhenTaken:
          agg.listsWithArchetype > 0 ? agg.unitEntriesCount / agg.listsWithArchetype : 0,
        games: agg.games,
        rawWinRate: rawWr,
        shrunkWinRate: shrunkWr,
        winDelta: shrunkWr - p0,
        heavyLists: agg.heavyLists,
        heavyGames: agg.heavyGames,
        heavyWinRate: agg.heavyGames > 0 ? agg.heavyWins / agg.heavyGames : 0,
        heavyWinDelta: agg.heavyGames > 0 ? heavyShrunkWr - p0 : 0,
        topUnits,
      });
    }

    archetypeRows.sort((a, b) => b.ptsShare - a.ptsShare);
  }

  // 6. Offensive Damage Profiles in the Meta (which S/AP/D profiles dominate: Anti-Horde, Anti-MEQ, Anti-T6 Terminator, Anti-T9/10 Tank, Anti-T12)
  const offensiveProfileRows = computeOffensiveProfileMeta(
    datasheets,
    scopedLists,
    listUnits.filter((lu) => scopedListIds.has(lu.list_id)),
    gamesByListId,
    factionBaseWinRate,
    k
  );

  return {
    filteredEventsCount: validEvents.length,
    filteredListsCount: scopedLists.length,
    filteredGamesCount: scopedGames.length,
    factionBaseWinRate,
    unitRows,
    archetypeRows,
    offensiveProfileRows,
    coOccurrences,
    dispositionSummary,
    dispositionPairs,
    weeklyTrends,
  };
}

interface CachedDatasheetWeaponOffense {
  basePts: number;
  weapons: Array<{
    name: string;
    profileText: string;
    melee: boolean;
    cls: OffensiveProfileId;
    attacksMean: number;
    rawDmgPot: number;
  }>;
}

const OFFENSIVE_PROFILE_DEFS: Array<{
  id: OffensiveProfileId;
  label: string;
  spec: string;
  targetHint: string;
}> = [
  {
    id: 'anti_horde_t3',
    label: 'Anti-Horde / Chaff',
    spec: 'D1 · S3–5 · AP 0/-1',
    targetHint: 'T3 / W1 Horde & Skirmisher',
  },
  {
    id: 'anti_meq_t4',
    label: 'Anti-MEQ / Marine',
    spec: 'D2 · S4–7 · AP -1/-2',
    targetHint: 'T5 / W2 / 3+ Space Marines / MEQ',
  },
  {
    id: 'anti_teq_t6',
    label: 'Anti-Terminator / Elite',
    spec: 'D3 · S6–10 oder S8+ AP -2+ D2',
    targetHint: 'T6 / W3 / 2+ 4++ Terminatoren & Heavy Inf.',
  },
  {
    id: 'anti_tank_t10',
    label: 'Anti-Tank / Monster (T9–10)',
    spec: 'S9–11 · Melta / D6 / D3+2',
    targetHint: 'T9 Transporter & T10 Panzer / Monster',
  },
  {
    id: 'anti_t12',
    label: 'Anti-Heavy / T12',
    spec: 'S12+ · AP -3+ · D3+/D6+',
    targetHint: 'T12 Land Raider, T11 Heavy & Knights',
  },
];

const datasheetOffenseCache = new WeakMap<
  DatasheetFull[],
  Map<string, CachedDatasheetWeaponOffense>
>();

function classifyWeaponOffensiveProfile(w: WeaponProfile): OffensiveProfileId {
  const dMean = distStats(w.damage).mean;
  const s = w.s;
  const ap = w.ap;
  const hasAntiVeh = w.kws.some(
    (k) => k.kw.toLowerCase() === 'anti' && /vehicle|monster/i.test(k.arg ?? '')
  );
  const hasAntiInf = w.kws.some(
    (k) => k.kw.toLowerCase() === 'anti' && /infantry/i.test(k.arg ?? '')
  );
  const hasDev = w.kws.some((k) => k.kw.toLowerCase() === 'devastating wounds');
  const meltaNum = w.kws.find((k) => k.kw.toLowerCase() === 'melta')?.num ?? 0;
  const effD = dMean + meltaNum * 0.5;
  const isVariableHighD = /d6/i.test(w.damage_raw ?? '') || effD >= 3.8;

  if ((s >= 12 && effD >= 3) || (hasAntiVeh && effD >= 3)) return 'anti_t12';
  if ((s >= 9 && (isVariableHighD || meltaNum > 0)) || (s >= 11 && effD >= 2.5)) {
    return 'anti_tank_t10';
  }
  if (
    (effD >= 2.6 && s >= 6) ||
    (effD >= 1.9 && s >= 8 && ap >= 2) ||
    (hasDev && effD >= 2 && (s >= 6 || hasAntiInf))
  ) {
    return 'anti_teq_t6';
  }
  if (effD >= 1.75 && s >= 4) return 'anti_meq_t4';
  return 'anti_horde_t3';
}

function getDatasheetOffenseMap(
  datasheets: DatasheetFull[]
): Map<string, CachedDatasheetWeaponOffense> {
  const existing = datasheetOffenseCache.get(datasheets);
  if (existing) return existing;

  const map = new Map<string, CachedDatasheetWeaponOffense>();
  for (const ds of datasheets) {
    const resolved = resolveUnitLoadout(ds, 'both');
    const rangedPot = resolved.weapons
      .filter((w) => !w.melee && w.count > 0)
      .reduce((acc, w) => acc + distStats(w.attacks).mean * w.count * distStats(w.damage).mean, 0);

    const weapons: CachedDatasheetWeaponOffense['weapons'] = [];
    for (const w of resolved.weapons) {
      if (w.count <= 0) continue;
      const dMean = distStats(w.damage).mean;
      // Exclude generic backup "Close combat weapon" (S3/4 AP0 D1) on shooting units
      const isGenericBackupCCW =
        w.melee &&
        /^close combat weapon$/i.test(w.name.trim()) &&
        w.ap === 0 &&
        dMean <= 1 &&
        rangedPot > 2;
      if (isGenericBackupCCW) continue;

      const attacksMean = distStats(w.attacks).mean * w.count;
      const hitP = w.skill === null ? 1 : Math.max(1, 7 - w.skill) / 6;
      const rawDmgPot = attacksMean * hitP * dMean;
      if (rawDmgPot <= 0) continue;

      const dLabel = w.damage_raw && w.damage_raw.trim() ? w.damage_raw.trim() : String(Math.round(dMean));
      weapons.push({
        name: w.name,
        profileText: `S${w.s} · AP-${w.ap} · D${dLabel}`,
        melee: w.melee,
        cls: classifyWeaponOffensiveProfile(w),
        attacksMean,
        rawDmgPot,
      });
    }
    map.set(ds.id, {
      basePts: resolved.pts > 0 ? resolved.pts : 100,
      weapons,
    });
  }

  datasheetOffenseCache.set(datasheets, map);
  return map;
}

function computeOffensiveProfileMeta(
  datasheets: DatasheetFull[],
  scopedLists: ArmyList[],
  scopedListUnits: ListUnit[],
  gamesByList: Map<string, TournamentGame[]>,
  factionBaseWinRate: number,
  priorK: number
): OffensiveProfileMetaRow[] {
  if (scopedLists.length === 0) return [];
  const dsMap = new Map(datasheets.map((d) => [d.id, d]));
  const offenseMap = getDatasheetOffenseMap(datasheets);
  const totalLists = scopedLists.length;

  type ProfileAgg = {
    totalDmg: number;
    rangedDmg: number;
    meleeDmg: number;
    totalAttacks: number;
    rangedAttacks: number;
    meleeAttacks: number;
    weaponDmg: Map<string, { weaponName: string; profileText: string; melee: boolean; dmg: number }>;
    unitDmg: Map<string, { datasheetId: string; name: string; factionId: string; dmg: number }>;
    listDmg: Map<string, number>;
  };

  const aggs = new Map<OffensiveProfileId, ProfileAgg>();
  for (const def of OFFENSIVE_PROFILE_DEFS) {
    aggs.set(def.id, {
      totalDmg: 0,
      rangedDmg: 0,
      meleeDmg: 0,
      totalAttacks: 0,
      rangedAttacks: 0,
      meleeAttacks: 0,
      weaponDmg: new Map(),
      unitDmg: new Map(),
      listDmg: new Map(),
    });
  }

  let grandTotalDmg = 0;
  let grandRangedDmg = 0;
  let grandMeleeDmg = 0;

  for (const lu of scopedListUnits) {
    const cached = offenseMap.get(lu.datasheet_id);
    if (!cached || cached.weapons.length === 0) continue;
    const ds = dsMap.get(lu.datasheet_id);
    const scale = Math.max(0.5, Math.min(3, lu.pts / cached.basePts));

    for (const w of cached.weapons) {
      const agg = aggs.get(w.cls)!;
      const dmg = w.rawDmgPot * scale;
      const atk = w.attacksMean * scale;
      agg.totalDmg += dmg;
      agg.totalAttacks += atk;
      grandTotalDmg += dmg;
      if (w.melee) {
        agg.meleeDmg += dmg;
        agg.meleeAttacks += atk;
        grandMeleeDmg += dmg;
      } else {
        agg.rangedDmg += dmg;
        agg.rangedAttacks += atk;
        grandRangedDmg += dmg;
      }

      agg.listDmg.set(lu.list_id, (agg.listDmg.get(lu.list_id) ?? 0) + dmg);

      const wKey = `${w.name}|${w.profileText}|${w.melee ? 'M' : 'R'}`;
      const prevW = agg.weaponDmg.get(wKey);
      if (prevW) prevW.dmg += dmg;
      else agg.weaponDmg.set(wKey, { weaponName: w.name, profileText: w.profileText, melee: w.melee, dmg });

      if (ds) {
        const prevU = agg.unitDmg.get(ds.id);
        if (prevU) prevU.dmg += dmg;
        else agg.unitDmg.set(ds.id, { datasheetId: ds.id, name: ds.name, factionId: ds.faction_id, dmg });
      }
    }
  }

  const p0 = factionBaseWinRate;
  const k = priorK;

  const rows: OffensiveProfileMetaRow[] = OFFENSIVE_PROFILE_DEFS.map((def) => {
    const agg = aggs.get(def.id)!;
    const avgRawDmgPerList = agg.totalDmg / totalLists;
    // A list "heavily invests" in this offensive profile if it brings >= 1.25x meta avg (min 10 raw dmg)
    const heavyThreshold = Math.max(10, avgRawDmgPerList * 1.25);
    const presenceThreshold = Math.max(5, avgRawDmgPerList * 0.3);

    let presenceLists = 0;
    let heavyLists = 0;
    let heavyGames = 0;
    let heavyWins = 0;

    for (const list of scopedLists) {
      const lDmg = agg.listDmg.get(list.id) ?? 0;
      if (lDmg >= presenceThreshold) presenceLists += 1;
      if (lDmg >= heavyThreshold) {
        heavyLists += 1;
        const lg = gamesByList.get(list.id) ?? [];
        for (const g of lg) {
          heavyGames += 1;
          if (g.result === 'WIN') heavyWins += 1;
          else if (g.result === 'DRAW') heavyWins += 0.5;
        }
      }
    }

    const heavyShrunkWr = heavyGames > 0 ? (heavyWins + k * p0) / (heavyGames + k) : p0;

    const topWeapons = Array.from(agg.weaponDmg.values())
      .sort((a, b) => b.dmg - a.dmg)
      .slice(0, 3)
      .map((w) => ({
        weaponName: w.weaponName,
        profileText: w.profileText,
        melee: w.melee,
        share: agg.totalDmg > 0 ? w.dmg / agg.totalDmg : 0,
      }));

    const topUnits = Array.from(agg.unitDmg.values())
      .sort((a, b) => b.dmg - a.dmg)
      .slice(0, 3)
      .map((u) => ({
        datasheetId: u.datasheetId,
        name: u.name,
        factionId: u.factionId,
        share: agg.totalDmg > 0 ? u.dmg / agg.totalDmg : 0,
      }));

    return {
      id: def.id,
      label: def.label,
      spec: def.spec,
      targetHint: def.targetHint,
      totalDmgShare: grandTotalDmg > 0 ? agg.totalDmg / grandTotalDmg : 0,
      rangedDmgShare: grandRangedDmg > 0 ? agg.rangedDmg / grandRangedDmg : 0,
      meleeDmgShare: grandMeleeDmg > 0 ? agg.meleeDmg / grandMeleeDmg : 0,
      rangedRatio: agg.totalDmg > 0 ? agg.rangedDmg / agg.totalDmg : 0,
      avgAttacksPerList: agg.totalAttacks / totalLists,
      avgRangedAttacksPerList: agg.rangedAttacks / totalLists,
      avgMeleeAttacksPerList: agg.meleeAttacks / totalLists,
      avgRawDmgPerList,
      avgRangedDmgPerList: agg.rangedDmg / totalLists,
      avgMeleeDmgPerList: agg.meleeDmg / totalLists,
      listPresenceRate: presenceLists / totalLists,
      heavyLists,
      heavyGames,
      heavyWinRate: heavyGames > 0 ? heavyWins / heavyGames : 0,
      heavyWinDelta: heavyGames > 0 ? heavyShrunkWr - p0 : 0,
      topWeapons,
      topUnits,
    };
  });

  return rows;
}

/**
 * Solves small linear system A x = b via Gaussian elimination with partial pivoting.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivotRow][col])) pivotRow = r;
    }
    [M[col], M[pivotRow]] = [M[pivotRow], M[col]];
    const pivot = M[col][col];
    if (Math.abs(pivot) < 1e-10) continue;

    for (let c = col; c <= n; c++) M[col][c] /= pivot;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

/**
 * Computes Mispricing scatter & OLS regression:
 * usage ~ intercept + b1*efficiency + b2*durability + b3*ocPer100Pts + b4*move
 * Supports AbilityMode ('off' | 'passive' | 'all') and real 11th-Ed Attached Leader Combos
 * parsed from tournament army lists (`listAttachments`).
 */
export function computeMispricingAnalysis(
  datasheets: DatasheetFull[],
  archetypes: TargetArchetype[],
  events: TournamentEvent[],
  participants: TournamentParticipant[],
  lists: ArmyList[],
  listUnits: ListUnit[],
  games: TournamentGame[],
  filter: MetaFilter,
  rules: RulesConfig = DEFAULT_11TH_RULES,
  options?: {
    allowedSubFactions?: string[];
    allowedFactionIds?: string[];
    abilityMode?: AbilityMode;
    comboMode?: 'both' | 'solo' | 'combos';
    minAttachedLists?: number;
  },
  listAttachments: ListAttachment[] = []
): {
  points: MispricingPoint[];
  topOvervalued: MispricingPoint[];
  topSleepers: MispricingPoint[];
  rSquared: number;
  coefficients: { intercept: number; efficiency: number; durability: number; oc: number; move: number };
  comboCount: number;
  soloCount: number;
} {
  const abilityMode: AbilityMode = options?.abilityMode ?? 'passive';
  const comboMode: 'both' | 'solo' | 'combos' = options?.comboMode ?? 'both';

  // Compute meta-weighted offensive efficiency & durability across datasheets using event-filtered listUnits
  const validMetaEventIds = new Set(
    events
      .filter((ev) => {
        if (filter.startDate && ev.start_date < filter.startDate) return false;
        if (filter.endDate && ev.start_date > filter.endDate) return false;
        if (ev.players < filter.minPlayers) return false;
        if (ev.rounds < filter.minRounds) return false;
        if (ev.list_coverage < filter.minListCoverage) return false;
        if (filter.country && filter.country !== 'ALL' && ev.country !== filter.country) return false;
        return true;
      })
      .map((e) => e.id)
  );
  const validMetaListIds = new Set(
    lists.filter((l) => validMetaEventIds.has(l.event_id)).map((l) => l.id)
  );
  const filteredListUnitsForWeights = listUnits.filter((lu) => validMetaListIds.has(lu.list_id));
  const metaWeights = computeMetaArchetypeWeights(
    archetypes,
    datasheets,
    filteredListUnitsForWeights.length > 0 ? filteredListUnitsForWeights : listUnits
  );
  const weightedTargets = buildWeightedTargets(
    { scope: 'all', weighting: 'meta' },
    archetypes,
    datasheets,
    metaWeights
  );

  const dsById = new Map(datasheets.map((d) => [d.id, d]));

  const scopedDatasheets =
    filter.factionId === 'ALL'
      ? datasheets
      : datasheets.filter((d) => d.faction_id === filter.factionId);

  const meta = computeMetaAnalytics(
    events,
    participants,
    lists,
    listUnits,
    games,
    datasheets,
    filter,
    rules
  );
  const metaByDs = new Map(meta.unitRows.map((u) => [u.datasheetId, u]));

  const allowedSubSet =
    options?.allowedSubFactions && options.allowedSubFactions.length > 0
      ? new Set(options.allowedSubFactions)
      : null;
  const allowedFacSet =
    options?.allowedFactionIds && options.allowedFactionIds.length > 0
      ? new Set(options.allowedFactionIds)
      : null;

  type RawPoint = Omit<MispricingPoint, 'predictedUsage' | 'residual'>;
  const rawPoints: RawPoint[] = [];

  // 1. Solo datasheets (1 primary row per datasheetId, highest-efficiency standard size)
  if (comboMode !== 'combos') {
    const mathRows = computeFactionRankings(
      scopedDatasheets,
      weightedTargets,
      'both',
      EMPTY_MODS,
      DEFAULT_CTX,
      rules,
      'all',
      'min',
      true,
      abilityMode,
      datasheets
    );

    const bestRowByDs = new Map<string, (typeof mathRows)[number]>();
    for (const r of mathRows) {
      if (!r.hasKnownLoadout || r.leaderId) continue;
      const prev = bestRowByDs.get(r.datasheetId);
      if (!prev || r.efficiency > prev.efficiency) {
        bestRowByDs.set(r.datasheetId, r);
      }
    }

    for (const r of bestRowByDs.values()) {
      if (allowedFacSet && !allowedFacSet.has(r.factionId)) continue;
      if (allowedSubSet && !allowedSubSet.has(r.subFaction)) continue;
      const mRow = metaByDs.get(r.datasheetId);
      const totalOc = r.oc * r.unitSize;
      const ocPer100Pts = (totalOc / Math.max(1, r.pts)) * 100;
      rawPoints.push({
        pointId: r.datasheetId,
        datasheetId: r.datasheetId,
        name: r.name,
        factionId: r.factionId,
        factionName: r.factionName,
        subFaction: r.subFaction,
        unitSize: r.unitSize,
        pts: r.pts,
        efficiency: r.efficiency,
        durabilityPerPt: r.durabilityPerPt,
        oc: r.oc,
        totalOc,
        ocPer100Pts,
        move: r.m,
        usageRate: mRow?.usageRate ?? 0,
        winDelta: mRow?.winDelta ?? 0,
        games: mRow?.games ?? 0,
        listsCount: mRow?.listsWithUnit ?? 0,
        isAttachedCombo: false,
        leaderId: null,
        leaderName: null,
        abilityBadges: r.activeAbilityBadges ?? [],
      });
    }
  }

  // 2. Real tournament Attached Leader Combos (from `listAttachments`)
  if (comboMode !== 'solo' && listAttachments.length > 0) {
    // Replicate exact event/list/game scope from computeMetaAnalytics
    const validEvents = events.filter((ev) => {
      if (filter.startDate && ev.start_date < filter.startDate) return false;
      if (filter.endDate && ev.start_date > filter.endDate) return false;
      if (ev.players < filter.minPlayers) return false;
      if (ev.rounds < filter.minRounds) return false;
      if (ev.list_coverage < filter.minListCoverage) return false;
      if (filter.country && filter.country !== 'ALL' && ev.country !== filter.country) return false;
      return true;
    });
    const validEventIds = new Set(validEvents.map((e) => e.id));

    const partMap = new Map<string, TournamentParticipant>();
    for (const p of participants) {
      if (validEventIds.has(p.event_id)) {
        partMap.set(`${p.event_id}:${p.player_hash}`, p);
      }
    }

    const listByPlayerKey = new Map<string, ArmyList>();
    for (const l of lists) {
      if (validEventIds.has(l.event_id)) {
        listByPlayerKey.set(`${l.event_id}:${l.player_hash}`, l);
      }
    }

    const scopedLists = lists.filter((l) => {
      if (!validEventIds.has(l.event_id)) return false;
      if (filter.factionId !== 'ALL' && l.faction_id !== filter.factionId) return false;
      const part = partMap.get(`${l.event_id}:${l.player_hash}`);
      if (filter.subFaction && filter.subFaction !== 'ALL') {
        const listSub = l.sub_faction || part?.sub_faction || '';
        if (listSub !== filter.subFaction) return false;
      }
      if (filter.onlyUndefeated && (!part || part.losses > 0)) return false;
      if (filter.onlyTopCut && (!part || !part.top_cut)) return false;
      return true;
    });

    const scopedListMap = new Map(scopedLists.map((l) => [l.id, l]));
    const scopedPlayerKeys = new Set(scopedLists.map((l) => `${l.event_id}:${l.player_hash}`));

    const listsCountByFaction = new Map<string, number>();
    for (const l of scopedLists) {
      listsCountByFaction.set(l.faction_id, (listsCountByFaction.get(l.faction_id) ?? 0) + 1);
    }

    // Index scoped games per list & faction baseline win rates
    const gamesByListId = new Map<string, TournamentGame[]>();
    const factionWinStats = new Map<string, { w: number; g: number }>();
    for (const g of games) {
      if (!validEventIds.has(g.event_id)) continue;
      const pKey = `${g.event_id}:${g.player_hash}`;
      if (!scopedPlayerKeys.has(pKey)) continue;
      if (filter.excludeMirrors) {
        const pSelf = partMap.get(pKey);
        const pOpp = partMap.get(`${g.event_id}:${g.opp_hash}`);
        if (pSelf && pOpp && pSelf.faction_id === pOpp.faction_id) continue;
      }
      const list = listByPlayerKey.get(pKey);
      if (!list) continue;
      let arr = gamesByListId.get(list.id);
      if (!arr) {
        arr = [];
        gamesByListId.set(list.id, arr);
      }
      arr.push(g);

      const sc = g.result === 'WIN' ? 1 : g.result === 'DRAW' ? 0.5 : 0;
      const fStat = factionWinStats.get(list.faction_id) ?? { w: 0, g: 0 };
      fStat.w += sc;
      fStat.g += 1;
      factionWinStats.set(list.faction_id, fStat);
    }

    // Aggregate unique lists per (bodyguard_id, leader_id) pair
    const pairLists = new Map<
      string,
      { bodyguardId: string; leaderId: string; factionId: string; listIds: Set<string> }
    >();

    for (const att of listAttachments) {
      const list = scopedListMap.get(att.list_id);
      if (!list) continue;
      const bg = dsById.get(att.bodyguard_id);
      const ld = dsById.get(att.leader_id);
      if (!bg || !ld) continue;
      // Keep pairs strictly within the list's own faction
      if (bg.faction_id !== list.faction_id || ld.faction_id !== list.faction_id) continue;
      if (filter.factionId !== 'ALL' && bg.faction_id !== filter.factionId) continue;

      const pairKey = `${bg.id}+${ld.id}`;
      let entry = pairLists.get(pairKey);
      if (!entry) {
        entry = {
          bodyguardId: bg.id,
          leaderId: ld.id,
          factionId: bg.faction_id,
          listIds: new Set<string>(),
        };
        pairLists.set(pairKey, entry);
      }
      entry.listIds.add(list.id);
    }

    const minAttached =
      options?.minAttachedLists ?? (scopedLists.length < 40 ? 2 : 3);

    const selectedLeadersByUnit: Record<string, string[]> = {};
    const comboBodyguardIds = new Set<string>();
    const qualifyingPairs = new Map<
      string,
      { bodyguardId: string; leaderId: string; factionId: string; listIds: Set<string> }
    >();

    for (const [pairKey, entry] of pairLists.entries()) {
      if (entry.listIds.size < minAttached) continue;
      const bg = dsById.get(entry.bodyguardId);
      const ld = dsById.get(entry.leaderId);
      if (!bg || !ld) continue;

      // Chapter inheritance: if neutral SM squad is led by chapter-specific leader, inherit chapter
      const bgSub = getDatasheetSubFaction(bg);
      const ldSub = getDatasheetSubFaction(ld);
      const comboSub =
        bg.faction_id === 'SM' && bgSub === 'Adeptus Astartes' && ldSub !== 'Adeptus Astartes'
          ? ldSub
          : bgSub;

      if (allowedFacSet && !allowedFacSet.has(bg.faction_id)) continue;
      if (allowedSubSet && !allowedSubSet.has(comboSub)) continue;

      qualifyingPairs.set(pairKey, entry);
      comboBodyguardIds.add(entry.bodyguardId);
      if (!selectedLeadersByUnit[entry.bodyguardId]) {
        selectedLeadersByUnit[entry.bodyguardId] = [];
      }
      if (!selectedLeadersByUnit[entry.bodyguardId].includes(entry.leaderId)) {
        selectedLeadersByUnit[entry.bodyguardId].push(entry.leaderId);
      }
    }

    if (comboBodyguardIds.size > 0) {
      const comboBodyguards = datasheets.filter((d) => comboBodyguardIds.has(d.id));
      const comboMathRows = computeFactionRankings(
        comboBodyguards,
        weightedTargets,
        'both',
        EMPTY_MODS,
        DEFAULT_CTX,
        rules,
        'all',
        'min',
        false,
        abilityMode,
        datasheets,
        selectedLeadersByUnit,
        false
      );

      // Deduplicate to 1 best row per (bodyguardId, leaderId)
      const bestComboRow = new Map<string, (typeof comboMathRows)[number]>();
      for (const r of comboMathRows) {
        if (!r.leaderId || !r.hasKnownLoadout) continue;
        const pairKey = `${r.datasheetId}+${r.leaderId}`;
        if (!qualifyingPairs.has(pairKey)) continue;
        const prev = bestComboRow.get(pairKey);
        if (!prev || r.efficiency > prev.efficiency) {
          bestComboRow.set(pairKey, r);
        }
      }

      const k = Math.max(1, rules.SHRINKAGE_K);

      for (const [pairKey, r] of bestComboRow.entries()) {
        const entry = qualifyingPairs.get(pairKey);
        if (!entry || !r.leaderId) continue;

        const totalFactionLists = Math.max(1, listsCountByFaction.get(entry.factionId) ?? 1);
        const usageRate = Math.min(1, entry.listIds.size / totalFactionLists);

        let wins = 0;
        let pairGames = 0;
        for (const listId of entry.listIds) {
          const lg = gamesByListId.get(listId) ?? [];
          for (const g of lg) {
            wins += g.result === 'WIN' ? 1 : g.result === 'DRAW' ? 0.5 : 0;
            pairGames += 1;
          }
        }

        const fStat = factionWinStats.get(entry.factionId);
        const p0 = fStat && fStat.g > 0 ? fStat.w / fStat.g : meta.factionBaseWinRate;
        const shrunkWr = (wins + k * p0) / (pairGames + k);
        const winDelta = shrunkWr - p0;

        const ldDs = dsById.get(r.leaderId);
        const ldSub = ldDs ? getDatasheetSubFaction(ldDs) : 'Adeptus Astartes';
        const comboSub =
          r.factionId === 'SM' && r.subFaction === 'Adeptus Astartes' && ldSub !== 'Adeptus Astartes'
            ? ldSub
            : r.subFaction;

        const leaderOc = ldDs?.models[0]?.oc ?? 1;
        const totalOc = r.oc * r.unitSize + leaderOc;
        const ocPer100Pts = (totalOc / Math.max(1, r.pts)) * 100;

        rawPoints.push({
          pointId: pairKey,
          datasheetId: r.datasheetId,
          name: `${r.name} + ${r.leaderName}`,
          factionId: r.factionId,
          factionName: r.factionName,
          subFaction: comboSub,
          unitSize: r.unitSize,
          pts: r.pts,
          efficiency: r.efficiency,
          durabilityPerPt: r.durabilityPerPt,
          oc: r.oc,
          totalOc,
          ocPer100Pts,
          move: r.m,
          usageRate,
          winDelta,
          games: pairGames,
          listsCount: entry.listIds.size,
          isAttachedCombo: true,
          leaderId: r.leaderId,
          leaderName: r.leaderName,
          abilityBadges: r.activeAbilityBadges ?? [],
        });
      }
    }
  }

  // Fit OLS: y = usageRate, X = [1, efficiency, durabilityPerPt, ocPer100Pts, move]
  const p = 5;
  const XtX: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  const Xty: number[] = new Array(p).fill(0);

  for (const pt of rawPoints) {
    const x = [1, pt.efficiency, pt.durabilityPerPt, pt.ocPer100Pts, pt.move];
    const y = pt.usageRate;
    for (let i = 0; i < p; i++) {
      Xty[i] += x[i] * y;
      for (let j = 0; j < p; j++) {
        XtX[i][j] += x[i] * x[j];
      }
    }
  }
  // Tiny ridge regularization (1e-6) for numerical stability if columns are collinear
  for (let i = 1; i < p; i++) XtX[i][i] += 1e-6;

  const beta = rawPoints.length >= p ? solveLinearSystem(XtX, Xty) : [0, 0, 0, 0, 0];

  const meanY =
    rawPoints.length > 0
      ? rawPoints.reduce((s, pt) => s + pt.usageRate, 0) / rawPoints.length
      : 0;
  let ssTot = 0;
  let ssRes = 0;

  const points: MispricingPoint[] = rawPoints.map((pt) => {
    const pred =
      beta[0] +
      beta[1] * pt.efficiency +
      beta[2] * pt.durabilityPerPt +
      beta[3] * pt.ocPer100Pts +
      beta[4] * pt.move;
    const clampedPred = Math.max(0, Math.min(1, pred));
    const residual = pt.usageRate - clampedPred;
    ssTot += (pt.usageRate - meanY) ** 2;
    ssRes += residual ** 2;
    return {
      ...pt,
      predictedUsage: clampedPred,
      residual,
    };
  });

  const rSquared = ssTot > 1e-9 ? Math.max(0, 1 - ssRes / ssTot) : 0;

  // Positive residuals: played MORE than raw profile efficiency predicts (overvalued / strong intangibles)
  const topOvervalued = [...points]
    .sort((a, b) => b.residual - a.residual)
    .slice(0, 10);

  // Negative residuals: played LESS than raw profile efficiency predicts (potential sleepers overlooked by meta)
  const topSleepers = [...points]
    .sort((a, b) => a.residual - b.residual)
    .slice(0, 10);

  const comboCount = points.filter((pt) => pt.isAttachedCombo).length;
  const soloCount = points.length - comboCount;

  return {
    points,
    topOvervalued,
    topSleepers,
    rSquared,
    coefficients: {
      intercept: beta[0],
      efficiency: beta[1],
      durability: beta[2],
      oc: beta[3],
      move: beta[4],
    },
    comboCount,
    soloCount,
  };
}
