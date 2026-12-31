import { DatasheetFull } from '../types/domain';
import { assignWeapons, BattleUnit, DsMap, hasKeyword } from './army';
import { hasWeaponKw } from './combat';

/**
 * Fähigkeiten nach Wirkung gruppiert. Die App speichert keine Regeltexte, deshalb stehen hier
 * nur die Namen; ausgewertet aus dem Wahapedia-Stand vom 19.12.2026.
 */
const SECURES = new Set([
  "A Plan Generations in the Making",
  "Ancient Collector",
  "Banner of Macragge",
  "Cruel Enforcers",
  "Defenders of the Faith",
  "Fieldcraft",
  "For the Dark Gods",
  "Infected Outbreak",
  "Legionnaire Banner",
  "Luck Has. Need Keeps. Toil Earns",
  "Masters of the Shadowed Sky",
  "Objective Defiled",
  "Objective Ravaged",
  "Objective Scouted",
  "Raise the Banner",
  "Sadistic Raiders",
  "Sanctifying Ritual (Psychic)",
  "Shock Troops",
  "Stormblades",
  "Thievin’ Scavengers",
]);

/** Bewegt sich im gegnerischen Zug (nach Beschuss oder bei Annäherung). */
const REACTIVE = new Set([
  "Aggressive Leader-beast",
  "Bestial Rage",
  "Blistering Assault",
  "Blood Surge",
  "Brood Surge",
  "Creeping Shadow",
  "Evade and Survive (Once per phase, per unit)",
  "Glory of Ultramar",
  "Howling Horde",
  "Knight Champion of Macragge (Once per phase, per army)",
  "Loping Speed",
  "Malign Trickery",
  "Path of the Outcast",
  "Pragmatic Hunters",
  "Predatory Instinct (Once per battle round, per unit)",
  "Repulsor Suspensor Technology (Once per phase, per unit)",
  "Righteous Zeal",
  "Scatter! (Once per phase, per unit)",
  "Screening Line",
  "Scuttling Horrors",
  "Skulking Horrors",
  "Skyboard Evasion",
  "Tactical Fluidity (Once per battle round, per unit)",
  "Trail Finding",
  "Unhinged Vengeance",
  "Vengeful Surge (Once per battle, per unit)",
]);

/** Kann während des Spiels vom Tisch zurück in die Reserve. */
const LEAVES_TABLE = new Set([
  "Acrobatic Escape",
  "Aerial Manoover",
  "Archeotech Teleport-shunter (Once per battle, per unit)",
  "Covert Stealth Team",
  "Da Jump (psychic level 1, once per army, per battle round)",
  "Echo of the Ravenspire",
  "Kunnin’ Infiltrator",
  "Mist-wreathed Shadow Realms",
  "Parabolic Jetleap",
  "Shokk Attack Engine",
  "Spectrus Doctrines",
  "Take Wing",
  "Tunnelling Horrors",
]);

const sheets = (u: BattleUnit, dsMap: DsMap): DatasheetFull[] =>
  [u.dsId, u.leaderId].flatMap((id) => (id && dsMap.get(id) ? [dsMap.get(id)!] : []));

const named = (d: DatasheetFull, re: RegExp) => d.abilities.some((a) => re.test(a.name));
const inSet = (d: DatasheetFull, set: Set<string>) => d.abilities.some((a) => set.has(a.name));

export interface UnitTraits {
  infiltrators: boolean;
  /** Reichweite der Scout-Bewegung, 0 = keine. */
  scouts: number;
  deepStrike: boolean;
  loneOperative: boolean;
  stealth: boolean;
  fightsFirst: boolean;
  secures: boolean;
  reactive: boolean;
  leavesTable: boolean;
  /** Waffen, die ohne Trefferwurf treffen, machen Overwatch gefährlich. */
  torrent: boolean;
  aircraft: boolean;
}

/** Fähigkeiten einer Einheit samt angeschlossenem Charakter. */
export function unitTraits(u: BattleUnit, dsMap: DsMap): UnitTraits {
  const ds = sheets(u, dsMap);
  // Diese Fähigkeiten gelten nur, wenn jedes Modell der Einheit sie hat
  const every = (re: RegExp) => ds.length > 0 && ds.every((d) => named(d, re));
  const some = (set: Set<string>) => ds.some((d) => inSet(d, set));
  const scouts = ds.map((d) => {
    const values = d.abilities.filter((a) => /^scouts$/i.test(a.name)).map((a) => parseFloat(a.parameter));
    return values.length > 0 ? Math.max(...values.map((v) => (Number.isFinite(v) ? v : 6))) : 0;
  });
  return {
    infiltrators: every(/^infiltrators$/i),
    scouts: scouts.length > 0 ? Math.min(...scouts) : 0,
    deepStrike: every(/^deep strike$/i),
    loneOperative: !u.leaderId && every(/^lone operative$/i),
    stealth: every(/^stealth$/i),
    fightsFirst: every(/^fights first$/i) || ds.some((d) => d.abilities.some((a) => a.name === 'Tempormortis')),
    secures: some(SECURES),
    reactive: some(REACTIVE),
    leavesTable: some(LEAVES_TABLE),
    torrent: [...assignWeapons(u, dsMap).values()].some((ws) => ws.some((w) => hasWeaponKw(w, 'torrent'))),
    aircraft: ds.some((d) => hasKeyword(d, /^aircraft$/i)),
  };
}
