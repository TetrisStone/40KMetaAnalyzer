import { EvaluatedListUnitRow, TacticalUnitRole } from '../analytics/listCheck';
import { BattleUnit, DsMap, hasKeyword } from './army';
import { unitTraits } from './traits';

/** Preisklassen des Listen-Skeletts; Anführer zählen zur Einheit. Obergrenzen exklusiv. */
const TIERS: Array<{ below: number; name: string; range: string }> = [
  { below: 75, name: 'Runner', range: 'unter 75 Pkt.' },
  { below: 115, name: 'Skirmisher', range: '75–110 Pkt.' },
  { below: 160, name: 'Striker', range: '115–155 Pkt.' },
  { below: 225, name: 'Bruiser', range: '160–220 Pkt.' },
  { below: 300, name: 'Hammer', range: '225–295 Pkt.' },
  { below: Infinity, name: 'Headliner', range: 'ab 300 Pkt.' },
];

export const ROLE_TEXT: Record<TacticalUnitRole, string> = {
  'Hammer & Anvil': 'teilt viel aus und hält viel aus',
  Hammer: 'macht Schaden',
  Anvil: 'hält Ziele und steckt ein',
  Bruiser: 'mittlere Kampfeinheit für Druck und Abtausch',
  Utility: 'Punkte, Aktionen und Screening',
};

export type DamageTarget = 'Masse' | 'Elite' | 'Panzer';

export interface UnitRoles {
  role: TacticalUnitRole;
  pts: number;
  tier: { name: string; range: string };
  /** Gegen diese Ziele macht die Einheit verlässlich Schaden, bestes zuerst. */
  strong: DamageTarget[];
  /** Falls nichts verlässlich ist: das noch beste Ziel, oder null ohne nennenswerten Schaden. */
  best: DamageTarget | null;
  /** Mögliche Aufgaben auf dem Tisch, wichtigste zuerst. */
  jobs: string[];
}

/** Anteil der eigenen Punkte, den eine Einheit je Runde ausschalten muss, um als Schadensquelle zu zählen … */
const RELIABLE: Record<DamageTarget, number> = { Masse: 0.45, Elite: 0.36, Panzer: 0.34 };
/** … es sei denn, sie schaltet unabhängig vom Preis so viele Punkte aus. */
const PLENTY = 110;
const MINIMUM = 40;

export function rolesOf(u: BattleUnit, row: EvaluatedListUnitRow, dsMap: DsMap): UnitRoles {
  const t = unitTraits(u, dsMap);
  const pts = row.unitPts;
  const killed: Record<DamageTarget, number> = { Masse: row.vsHordePts, Elite: row.vsTeqPts, Panzer: row.vsT12Pts };
  const ratio = (k: DamageTarget) => killed[k] / Math.max(1, row.totalPts) / RELIABLE[k];
  const ranked = (Object.keys(killed) as DamageTarget[]).sort((a, b) => ratio(b) - ratio(a));
  const strong = ranked.filter((k) => killed[k] >= PLENTY || (ratio(k) >= 1 && killed[k] >= MINIMUM));

  const lone = !u.leaderId && hasKeyword(dsMap.get(u.dsId), /^character$/i);
  const cheap = pts < 115;
  const utility = row.tacticalRole === 'Utility';
  const transport = hasKeyword(dsMap.get(u.dsId), /^(dedicated )?transport$/i);
  const jobs: Array<[boolean, string]> = [
    [t.infiltrators, 'Expansion früh sichern (Infiltrators)'],
    [t.scouts > 0 && !t.infiltrators, `Früh vorrücken (Scouts ${t.scouts}″)`],
    [t.secures, 'Ziele dauerhaft sichern'],
    [row.isAnvil && row.totalOC > 0, 'Zentrum halten'],
    [cheap && row.totalOC > 0 && !transport && !lone, 'Home-Ziel halten'],
    [utility && !transport, 'Aktionen'],
    [cheap && !lone, 'Screening, Wege zustellen'],
    [transport, 'Transport'],
    [row.isHammer, 'Ziele ausschalten'],
    [row.tacticalRole === 'Bruiser', 'Druck machen, abtauschen'],
    [t.deepStrike, 'Aus der Reserve zuschlagen (Deep Strike)'],
    [t.fightsFirst, 'Kontern (Fights First)'],
    [t.torrent, 'Overwatch (Torrent)'],
  ];
  return {
    role: row.tacticalRole,
    pts,
    tier: TIERS.find((x) => pts < x.below)!,
    strong,
    best: strong.length === 0 && ratio(ranked[0]) >= 0.5 ? ranked[0] : null,
    jobs: jobs.filter(([ok]) => ok).map(([, text]) => text),
  };
}

export function strongText(r: UnitRoles): string {
  if (r.strong.length > 0) return `gegen ${r.strong.join(', ')}`;
  return r.best ? `am ehesten gegen ${r.best}` : 'kaum Schaden';
}
