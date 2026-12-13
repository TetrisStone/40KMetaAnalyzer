import crypto from 'crypto';
import { parseDiceExpr } from '../engine/dice';
import { FORCE_DISPOSITIONS, ForceDisposition } from '../engine/rules';
import { getDb } from './db';

interface SeedWeapon {
  line: string;
  sub: string;
  name: string;
  melee: boolean;
  range: number;
  skill: number | null;
  s: number;
  ap: number;
  a: string;
  d: string;
  kws: Array<{ kw: string; arg?: string; num?: number }>;
  defaultCount: number;
}

interface SeedUnit {
  id: string;
  faction: string;
  name: string;
  role: string;
  m: number;
  t: number;
  sv: number;
  inv: number | null;
  invCond?: boolean;
  w: number;
  ld: number;
  oc: number;
  base: string;
  models: number;
  pts: number;
  oldPts?: number; // for snapshot point-change marker
  keywords: string[];
  abilities: Array<{ name: string; type: string; param: string }>;
  weapons: SeedWeapon[];
  loadoutSource: 'list-derived' | '40kdc' | 'manual' | 'unknown';
  // Meta simulation profile (weight in lists, skill/win bias, preferred disposition)
  metaUsageWeight: number;
  metaWinBias: number;
  preferredDisp: ForceDisposition;
  synergyWith?: string[];
}

const TARGET_ARCHETYPES = [
  { id: 'horde_t3', label: 'T3 / W1 / 5+ Horde (20 Modelle)', t: 3, sv: 5, inv: null, w: 1, fnp: null, dr: 0, models: 20, kws: ['Infantry'], ppm: 6.5, wm: 11 },
  { id: 'skirmish_t3', label: 'T3 / W1 / 4+ Skirmisher (10 Modelle)', t: 3, sv: 4, inv: null, w: 1, fnp: null, dr: 0, models: 10, kws: ['Infantry'], ppm: 9.0, wm: 8 },
  { id: 'meq_t4', label: 'T5 / W2 / 3+ Space Marines / MEQ (5 Modelle)', t: 5, sv: 3, inv: null, w: 2, fnp: null, dr: 0, models: 5, kws: ['Infantry'], ppm: 16.0, wm: 15 },
  { id: 'teq_t5', label: 'T6 / W3 / 2+ 4++ Elite Terminator (5 Modelle)', t: 6, sv: 2, inv: 4, w: 3, fnp: null, dr: 0, models: 5, kws: ['Infantry'], ppm: 36.0, wm: 12 },
  { id: 'gravis_t6', label: 'T6 / W3 / 3+ Heavy Infantry (6 Modelle)', t: 6, sv: 3, inv: null, w: 3, fnp: null, dr: 0, models: 6, kws: ['Infantry'], ppm: 32.0, wm: 7 },
  { id: 'elite_t7', label: 'T7 / W5 / 2+ 4++ Custodes / Death Guard (3 Modelle)', t: 7, sv: 2, inv: 4, w: 5, fnp: null, dr: 0, models: 3, kws: ['Infantry'], ppm: 80.0, wm: 7 },
  { id: 'custodes_term_t8', label: 'T8 / W6 / 2+ 4++ Custodes Terminatoren (3 Modelle)', t: 8, sv: 2, inv: 4, w: 6, fnp: null, dr: 0, models: 3, kws: ['Infantry'], ppm: 90.0, wm: 5 },
  { id: 'bikes_t5', label: 'T5 / W3 / 3+ Bikes & Kavallerie (6 Modelle)', t: 5, sv: 3, inv: 4, w: 3, fnp: null, dr: 0, models: 6, kws: ['Mounted'], ppm: 28.0, wm: 6 },
  { id: 'light_veh_t9', label: 'T9 / W10 / 3+ Transporter / Läufer', t: 9, sv: 3, inv: null, w: 10, fnp: null, dr: 0, models: 1, kws: ['Vehicle'], ppm: 95.0, wm: 8 },
  { id: 'wardog_t9', label: 'T9 / W14 / 3+ 5++ War Dog / Armiger (Knight Spam)', t: 9, sv: 3, inv: 5, w: 14, fnp: null, dr: 0, models: 1, kws: ['Vehicle'], ppm: 140.0, wm: 8 },
  { id: 'monster_t10', label: 'T10 / W12 / 3+ 4++ Monster', t: 10, sv: 3, inv: 4, w: 12, fnp: null, dr: 0, models: 1, kws: ['Monster'], ppm: 165.0, wm: 8 },
  { id: 'tank_t10', label: 'T10 / W12 / 2+ Kampfpanzer', t: 10, sv: 2, inv: null, w: 12, fnp: null, dr: 0, models: 1, kws: ['Vehicle'], ppm: 185.0, wm: 7 },
  { id: 'heavy_t11', label: 'T11 / W16 / 2+ 5++ Schweres Fahrzeug', t: 11, sv: 2, inv: 5, w: 16, fnp: null, dr: 0, models: 1, kws: ['Vehicle'], ppm: 225.0, wm: 6 },
  { id: 'knight_t11', label: 'T11 / W26 / 3+ 5++ Großer Knight (Questoris / Abhorrent)', t: 11, sv: 3, inv: 5, w: 26, fnp: null, dr: 0, models: 1, kws: ['Vehicle', 'Titanic'], ppm: 365.0, wm: 6 },
  { id: 'landraider_t12', label: 'T12 / W16 / 2+ Schwerer Panzer / Land Raider', t: 12, sv: 2, inv: null, w: 16, fnp: null, dr: 0, models: 1, kws: ['Vehicle'], ppm: 240.0, wm: 5 },
  { id: 'superheavy_t12', label: 'T12 / W28 / 3+ 5++ Super-Heavy / Dominus Knight', t: 12, sv: 3, inv: 5, w: 28, fnp: null, dr: 0, models: 1, kws: ['Vehicle', 'Titanic'], ppm: 400.0, wm: 4 },
];

const FACTIONS = [
  { id: 'SM', name: 'Space Marines' },
  { id: 'TYR', name: 'Tyranids' },
  { id: 'NEC', name: 'Necrons' },
  { id: 'AEL', name: 'Aeldari' },
];

const DETACHMENTS = [
  { id: 'sm_gladius', faction: 'SM', name: 'Gladius Task Force', type: 'Detachment', disp: 'Take and Hold' },
  { id: 'sm_ironstorm', faction: 'SM', name: 'Ironstorm Spearhead', type: 'Detachment', disp: 'Purge the Foe' },
  { id: 'sm_vanguard', faction: 'SM', name: 'Vanguard Spearhead', type: 'Detachment', disp: 'Reconnaissance' },
  { id: 'tyr_invasion', faction: 'TYR', name: 'Invasion Fleet', type: 'Detachment', disp: 'Take and Hold' },
  { id: 'tyr_subterranean', faction: 'TYR', name: 'Subterranean Assault', type: 'Detachment', disp: 'Disruption' },
  { id: 'nec_awakened', faction: 'NEC', name: 'Awakened Dynasty', type: 'Detachment', disp: 'Priority Assets' },
  { id: 'nec_hypercrypt', faction: 'NEC', name: 'Hypercrypt Legion', type: 'Detachment', disp: 'Disruption' },
  { id: 'ael_warhost', faction: 'AEL', name: 'Aspect Warhost', type: 'Detachment', disp: 'Reconnaissance' },
  { id: 'ael_seer', faction: 'AEL', name: 'Seer Council', type: 'Detachment', disp: 'Priority Assets' },
];

const SEED_UNITS: SeedUnit[] = [
  // ===== SPACE MARINES =====
  {
    id: 'sm_intercessor', faction: 'SM', name: 'Intercessor Squad', role: 'Battleline',
    m: 6, t: 4, sv: 3, inv: null, w: 2, ld: 6, oc: 2, base: '32mm', models: 5, pts: 80, oldPts: 80,
    keywords: ['Infantry', 'Battleline', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Objective Secured', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Bolt Rifle', melee: false, range: 24, skill: 3, s: 4, ap: 1, a: '2', d: '1', kws: [{ kw: 'Heavy' }, { kw: 'Assault' }], defaultCount: 5 },
      { line: '2', sub: '1', name: 'Close Combat Weapon', melee: true, range: 0, skill: 3, s: 4, ap: 0, a: '3', d: '1', kws: [], defaultCount: 5 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.62, metaWinBias: 0.01, preferredDisp: 'Priority Assets',
  },
  {
    id: 'sm_hellblaster', faction: 'SM', name: 'Hellblaster Squad', role: 'Infantry',
    m: 6, t: 4, sv: 3, inv: null, w: 2, ld: 6, oc: 1, base: '32mm', models: 10, pts: 230, oldPts: 250,
    keywords: ['Infantry', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'For the Chapter!', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Plasma Incinerator – Supercharge', melee: false, range: 24, skill: 3, s: 8, ap: 3, a: '2', d: '2', kws: [{ kw: 'Assault' }, { kw: 'Heavy' }, { kw: 'Hazardous' }], defaultCount: 10 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.44, metaWinBias: 0.04, preferredDisp: 'Purge the Foe', synergyWith: ['sm_lieutenant'],
  },
  {
    id: 'sm_eradicator', faction: 'SM', name: 'Eradicator Squad', role: 'Infantry',
    m: 5, t: 6, sv: 3, inv: null, w: 3, ld: 6, oc: 1, base: '40mm', models: 6, pts: 190, oldPts: 200,
    keywords: ['Infantry', 'Gravis', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Total Obliteration', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Melta Rifle', melee: false, range: 18, skill: 3, s: 9, ap: 4, a: '1', d: 'D6', kws: [{ kw: 'Heavy' }, { kw: 'Melta', num: 2 }], defaultCount: 4 },
      { line: '2', sub: '1', name: 'Multi-melta', melee: false, range: 18, skill: 4, s: 9, ap: 4, a: '2', d: 'D6', kws: [{ kw: 'Heavy' }, { kw: 'Melta', num: 2 }], defaultCount: 2 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.19, metaWinBias: 0.05, preferredDisp: 'Purge the Foe', // Sleeper! High efficiency, low usage
  },
  {
    id: 'sm_bladeguard', faction: 'SM', name: 'Bladeguard Veteran Squad', role: 'Infantry',
    m: 6, t: 4, sv: 3, inv: 4, w: 3, ld: 6, oc: 1, base: '40mm', models: 6, pts: 170, oldPts: 180,
    keywords: ['Infantry', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Shields of the Imperium', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Master-crafted Power Weapon', melee: true, range: 0, skill: 3, s: 5, ap: 2, a: '4', d: '2', kws: [{ kw: 'Cleave', num: 1 }], defaultCount: 6 },
    ],
    loadoutSource: '40kdc', metaUsageWeight: 0.36, metaWinBias: 0.02, preferredDisp: 'Take and Hold', synergyWith: ['sm_impulsor'],
  },
  {
    id: 'sm_gladiator_lancer', faction: 'SM', name: 'Gladiator Lancer', role: 'Vehicle',
    m: 10, t: 10, sv: 3, inv: null, w: 12, ld: 6, oc: 3, base: 'Hull', models: 1, pts: 160, oldPts: 160,
    keywords: ['Vehicle', 'Smoke', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Aquilon Optics', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Lancer Laser Destroyer', melee: false, range: 72, skill: 3, s: 14, ap: 4, a: '2', d: 'D6+3', kws: [{ kw: 'Heavy' }], defaultCount: 1 },
      { line: '2', sub: '1', name: 'Icarus Rocket Pod', melee: false, range: 24, skill: 3, s: 8, ap: 1, a: 'D3', d: '2', kws: [{ kw: 'Anti-Fly', arg: 'Fly', num: 2 }], defaultCount: 1 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.68, metaWinBias: 0.035, preferredDisp: 'Purge the Foe',
  },
  {
    id: 'sm_ballistus', faction: 'SM', name: 'Ballistus Dreadnought', role: 'Vehicle',
    m: 8, t: 10, sv: 2, inv: null, w: 12, ld: 6, oc: 4, base: '90mm', models: 1, pts: 135, oldPts: 140,
    keywords: ['Vehicle', 'Walker', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Ballistus Strike', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Ballistus Lascannon', melee: false, range: 48, skill: 3, s: 12, ap: 3, a: '2', d: 'D6+1', kws: [], defaultCount: 1 },
      { line: '2', sub: '1', name: 'Ballistus Missile Launcher – Krak', melee: false, range: 48, skill: 3, s: 10, ap: 2, a: '2', d: 'D6', kws: [], defaultCount: 1 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.74, metaWinBias: 0.025, preferredDisp: 'Take and Hold',
  },
  {
    id: 'sm_redemptor', faction: 'SM', name: 'Redemptor Dreadnought', role: 'Vehicle',
    m: 8, t: 10, sv: 2, inv: null, w: 12, ld: 6, oc: 4, base: '90mm', models: 1, pts: 210, oldPts: 210,
    keywords: ['Vehicle', 'Walker', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Duty Eternal (-1 Damage)', type: 'Datasheet', param: '-1 Damage' }],
    weapons: [
      { line: '1', sub: '1', name: 'Macro Plasma Incinerator – Supercharge', melee: false, range: 36, skill: 3, s: 9, ap: 4, a: 'D6+1', d: '3', kws: [{ kw: 'Blast', num: 1 }, { kw: 'Hazardous' }], defaultCount: 1 },
      { line: '2', sub: '1', name: 'Redemptor Fist', melee: true, range: 0, skill: 3, s: 12, ap: 2, a: '5', d: '3', kws: [], defaultCount: 1 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.51, metaWinBias: -0.015, preferredDisp: 'Take and Hold',
  },
  {
    id: 'sm_scouts', faction: 'SM', name: 'Scout Squad', role: 'Infantry',
    m: 6, t: 4, sv: 4, inv: null, w: 2, ld: 6, oc: 1, base: '28.5mm', models: 5, pts: 65, oldPts: 65,
    keywords: ['Infantry', 'Smoke', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Guerrilla Tactics', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Astartes Shotgun', melee: false, range: 18, skill: 3, s: 4, ap: 0, a: '2', d: '1', kws: [{ kw: 'Assault' }], defaultCount: 4 },
      { line: '2', sub: '1', name: 'Heavy Bolter', melee: false, range: 36, skill: 4, s: 5, ap: 1, a: '3', d: '2', kws: [{ kw: 'Heavy' }, { kw: 'Sustained Hits', num: 1 }], defaultCount: 1 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.88, metaWinBias: 0.03, preferredDisp: 'Reconnaissance', // High usage despite modest damage (utility!)
  },
  {
    id: 'sm_inceptors', faction: 'SM', name: 'Inceptor Squad', role: 'Infantry',
    m: 10, t: 6, sv: 3, inv: null, w: 3, ld: 6, oc: 1, base: '40mm', models: 3, pts: 120, oldPts: 130,
    keywords: ['Infantry', 'Jump Pack', 'Fly', 'Gravis', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Meteoric Descent', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Assault Bolters', melee: false, range: 18, skill: 3, s: 5, ap: 1, a: '3', d: '2', kws: [{ kw: 'Assault' }, { kw: 'Close-Quarters' }, { kw: 'Sustained Hits', num: 2 }, { kw: 'Twin-linked' }], defaultCount: 3 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.56, metaWinBias: 0.045, preferredDisp: 'Disruption',
  },
  {
    id: 'sm_lieutenant', faction: 'SM', name: 'Lieutenant', role: 'Character',
    m: 6, t: 4, sv: 3, inv: null, w: 4, ld: 6, oc: 1, base: '40mm', models: 1, pts: 65, oldPts: 65,
    keywords: ['Infantry', 'Character', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Tactical Precision', type: 'Datasheet', param: 'Lethal Hits' }],
    weapons: [
      { line: '1', sub: '1', name: 'Master-crafted Power Weapon', melee: true, range: 0, skill: 2, s: 5, ap: 2, a: '5', d: '2', kws: [{ kw: 'Lethal Hits' }], defaultCount: 1 },
    ],
    loadoutSource: '40kdc', metaUsageWeight: 0.42, metaWinBias: 0.03, preferredDisp: 'Purge the Foe', synergyWith: ['sm_hellblaster'],
  },
  {
    id: 'sm_impulsor', faction: 'SM', name: 'Impulsor', role: 'Dedicated Transport',
    m: 12, t: 9, sv: 3, inv: 5, invCond: true, w: 11, ld: 6, oc: 2, base: '100mm', models: 1, pts: 80, oldPts: 80,
    keywords: ['Vehicle', 'Transport', 'Dedicated Transport', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Shield Dome', type: 'Wargear', param: '5++' }],
    weapons: [
      { line: '1', sub: '1', name: 'Storm Bolter', melee: false, range: 24, skill: 3, s: 4, ap: 0, a: '2', d: '1', kws: [{ kw: 'Rapid Fire', num: 2 }], defaultCount: 2 },
    ],
    loadoutSource: '40kdc', metaUsageWeight: 0.48, metaWinBias: 0.02, preferredDisp: 'Take and Hold', synergyWith: ['sm_bladeguard'],
  },
  {
    id: 'sm_whirlwind', faction: 'SM', name: 'Whirlwind', role: 'Vehicle',
    m: 10, t: 10, sv: 3, inv: null, w: 11, ld: 6, oc: 3, base: 'Hull', models: 1, pts: 180, oldPts: 180,
    keywords: ['Vehicle', 'Smoke', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Pinning Bombardment', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Whirlwind Vengeance Launcher', melee: false, range: 72, skill: 3, s: 8, ap: 2, a: 'D6+3', d: '2', kws: [{ kw: 'Blast', num: 1 }, { kw: 'Indirect Fire' }], defaultCount: 1 },
    ],
    loadoutSource: 'manual', metaUsageWeight: 0.14, metaWinBias: -0.02, preferredDisp: 'Priority Assets',
  },
  {
    id: 'sm_centurion_dev', faction: 'SM', name: 'Centurion Devastator Squad', role: 'Infantry',
    m: 4, t: 7, sv: 2, inv: null, w: 4, ld: 6, oc: 2, base: '50mm', models: 3, pts: 185, oldPts: 185,
    keywords: ['Infantry', 'Centurion', 'Imperium', 'Adeptus Astartes'],
    abilities: [{ name: 'Decimator Protocols', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Twin Lascannon', melee: false, range: 48, skill: 3, s: 12, ap: 3, a: '1', d: 'D6+1', kws: [{ kw: 'Twin-linked' }], defaultCount: 3 },
      { line: '2', sub: '1', name: 'Centurion Missile Launcher', melee: false, range: 36, skill: 3, s: 9, ap: 2, a: 'D3', d: 'D3', kws: [{ kw: 'Blast', num: 1 }], defaultCount: 3 },
    ],
    loadoutSource: 'unknown', metaUsageWeight: 0.08, metaWinBias: 0.01, preferredDisp: 'Purge the Foe', // Unknown loadout demo!
  },

  // ===== TYRANIDS =====
  {
    id: 'tyr_exocrine', faction: 'TYR', name: 'Exocrine', role: 'Monster',
    m: 8, t: 10, sv: 3, inv: null, w: 14, ld: 8, oc: 4, base: '120x92mm', models: 1, pts: 135, oldPts: 135,
    keywords: ['Monster', 'Great Devourer', 'Tyranids'],
    abilities: [{ name: 'Symbiotic Targeting', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Bio-plasmic Cannon', melee: false, range: 36, skill: 3, s: 9, ap: 3, a: 'D6+3', d: '3', kws: [{ kw: 'Blast', num: 1 }, { kw: 'Heavy' }], defaultCount: 1 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.86, metaWinBias: 0.045, preferredDisp: 'Purge the Foe', synergyWith: ['tyr_maleceptor'],
  },
  {
    id: 'tyr_maleceptor', faction: 'TYR', name: 'Maleceptor', role: 'Monster',
    m: 8, t: 11, sv: 3, inv: 4, w: 14, ld: 7, oc: 4, base: '120x92mm', models: 1, pts: 170, oldPts: 170,
    keywords: ['Monster', 'Psyker', 'Synapse', 'Tyranids'],
    abilities: [{ name: 'Encephalic Diffusion', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Psychic Overload', melee: false, range: 18, skill: 3, s: 10, ap: 2, a: 'D6+3', d: '3', kws: [{ kw: 'Blast', num: 1 }, { kw: 'Psychic' }], defaultCount: 1 },
      { line: '2', sub: '1', name: 'Massive Scything Talons – Strike', melee: true, range: 0, skill: 3, s: 9, ap: 2, a: '3', d: 'D6+1', kws: [], defaultCount: 1 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.78, metaWinBias: 0.04, preferredDisp: 'Take and Hold', synergyWith: ['tyr_exocrine'],
  },
  {
    id: 'tyr_tfex', faction: 'TYR', name: 'Tyrannofex', role: 'Monster',
    m: 9, t: 12, sv: 2, inv: null, w: 16, ld: 8, oc: 5, base: '120x92mm', models: 1, pts: 190, oldPts: 190,
    keywords: ['Monster', 'Great Devourer', 'Tyranids'],
    abilities: [{ name: 'Resilient Organism', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Rupture Cannon', melee: false, range: 48, skill: 3, s: 18, ap: 4, a: '2', d: 'D6+6', kws: [{ kw: 'Heavy' }], defaultCount: 1 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.64, metaWinBias: 0.03, preferredDisp: 'Purge the Foe',
  },
  {
    id: 'tyr_genestealers', faction: 'TYR', name: 'Genestealers', role: 'Infantry',
    m: 8, t: 4, sv: 5, inv: 5, w: 2, ld: 7, oc: 1, base: '32mm', models: 10, pts: 150, oldPts: 150,
    keywords: ['Infantry', 'Vanguard Invader', 'Tyranids'],
    abilities: [{ name: 'Vanguard Predator', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Genestealers Claws and Talons', melee: true, range: 0, skill: 2, s: 4, ap: 2, a: '4', d: '1', kws: [{ kw: 'Devastating Wounds' }, { kw: 'Cleave', num: 1 }], defaultCount: 10 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.54, metaWinBias: 0.05, preferredDisp: 'Disruption', synergyWith: ['tyr_broodlord'],
  },
  {
    id: 'tyr_broodlord', faction: 'TYR', name: 'Broodlord', role: 'Character',
    m: 8, t: 5, sv: 4, inv: 4, w: 6, ld: 7, oc: 1, base: '75x42mm', models: 1, pts: 80, oldPts: 80,
    keywords: ['Infantry', 'Character', 'Psyker', 'Vanguard Invader', 'Tyranids'],
    abilities: [{ name: 'Vicious Insight', type: 'Datasheet', param: 'Devastating Wounds' }],
    weapons: [
      { line: '1', sub: '1', name: 'Broodlord Claws and Talons', melee: true, range: 0, skill: 2, s: 6, ap: 2, a: '5', d: '2', kws: [{ kw: 'Devastating Wounds' }, { kw: 'Twin-linked' }], defaultCount: 1 },
    ],
    loadoutSource: '40kdc', metaUsageWeight: 0.52, metaWinBias: 0.045, preferredDisp: 'Disruption', synergyWith: ['tyr_genestealers'],
  },
  {
    id: 'tyr_zoanthropes', faction: 'TYR', name: 'Zoanthropes', role: 'Infantry',
    m: 5, t: 5, sv: 5, inv: 4, w: 3, ld: 7, oc: 1, base: '40mm', models: 6, pts: 200, oldPts: 200,
    keywords: ['Infantry', 'Fly', 'Psyker', 'Synapse', 'Tyranids'],
    abilities: [{ name: 'Spirit Leech', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Warp Blast – Focused Witchfire', melee: false, range: 24, skill: 3, s: 12, ap: 3, a: '1', d: 'D6+1', kws: [{ kw: 'Lethal Hits' }, { kw: 'Psychic' }], defaultCount: 6 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.24, metaWinBias: 0.035, preferredDisp: 'Purge the Foe', // High efficiency sleeper
  },
  {
    id: 'tyr_gargoyles', faction: 'TYR', name: 'Gargoyles', role: 'Battleline',
    m: 12, t: 3, sv: 6, inv: null, w: 1, ld: 8, oc: 2, base: '32mm', models: 10, pts: 85, oldPts: 80,
    keywords: ['Infantry', 'Battleline', 'Fly', 'Endless Multitude', 'Tyranids'],
    abilities: [{ name: 'Winged Swarm', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Fleshborer', melee: false, range: 18, skill: 4, s: 5, ap: 0, a: '1', d: '1', kws: [{ kw: 'Assault' }], defaultCount: 10 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.84, metaWinBias: 0.03, preferredDisp: 'Reconnaissance',
  },
  {
    id: 'tyr_biovore', faction: 'TYR', name: 'Biovore', role: 'Infantry',
    m: 5, t: 6, sv: 3, inv: null, w: 5, ld: 8, oc: 1, base: '80mm', models: 1, pts: 50, oldPts: 50,
    keywords: ['Infantry', 'Tyranids'],
    abilities: [{ name: 'Seed Spore Mines', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Spore Mine Launcher', melee: false, range: 48, skill: 4, s: 6, ap: 1, a: 'D3', d: '2', kws: [{ kw: 'Blast', num: 1 }, { kw: 'Devastating Wounds' }, { kw: 'Heavy' }, { kw: 'Indirect Fire' }], defaultCount: 1 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.92, metaWinBias: 0.025, preferredDisp: 'Priority Assets',
  },
  {
    id: 'tyr_hormagaunts', faction: 'TYR', name: 'Hormagaunts', role: 'Battleline',
    m: 10, t: 3, sv: 5, inv: null, w: 1, ld: 8, oc: 2, base: '28.5mm', models: 10, pts: 65, oldPts: 65,
    keywords: ['Infantry', 'Battleline', 'Endless Multitude', 'Tyranids'],
    abilities: [{ name: 'Bounding Leap', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Hormagaunt Talons', melee: true, range: 0, skill: 4, s: 3, ap: 1, a: '3', d: '1', kws: [], defaultCount: 10 },
    ],
    loadoutSource: '40kdc', metaUsageWeight: 0.41, metaWinBias: 0.015, preferredDisp: 'Take and Hold',
  },

  // ===== NECRONS =====
  {
    id: 'nec_ctan_nightbringer', faction: 'NEC', name: 'C’tan Shard of the Nightbringer', role: 'Character',
    m: 6, t: 11, sv: 4, inv: 4, w: 12, ld: 6, oc: 4, base: '40mm', models: 1, pts: 295, oldPts: 280,
    keywords: ['Monster', 'Character', 'Epic Hero', 'Fly', 'Necrons'],
    abilities: [
      { name: 'Feel No Pain 5+', type: 'Core', param: '5+' },
      { name: 'Necrodermis (-1 Damage)', type: 'Datasheet', param: '-1 Damage' },
    ],
    weapons: [
      { line: '1', sub: '1', name: 'Gaze of Death', melee: false, range: 18, skill: 2, s: 12, ap: 3, a: 'D3', d: 'D6+3', kws: [], defaultCount: 1 },
      { line: '2', sub: '1', name: 'Scythe of the Nightbringer – Strike', melee: true, range: 0, skill: 2, s: 14, ap: 4, a: '6', d: 'D6+2', kws: [{ kw: 'Devastating Wounds' }], defaultCount: 1 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.72, metaWinBias: 0.045, preferredDisp: 'Take and Hold', synergyWith: ['nec_wraiths'],
  },
  {
    id: 'nec_wraiths', faction: 'NEC', name: 'Canoptek Wraiths', role: 'Beast',
    m: 10, t: 6, sv: 3, inv: 4, w: 4, ld: 8, oc: 2, base: '50mm', models: 6, pts: 230, oldPts: 250,
    keywords: ['Beast', 'Fly', 'Canoptek', 'Necrons'],
    abilities: [{ name: 'Feel No Pain 5+', type: 'Core', param: '5+' }],
    weapons: [
      { line: '1', sub: '1', name: 'Vicious Claws', melee: true, range: 0, skill: 4, s: 6, ap: 1, a: '4', d: '2', kws: [], defaultCount: 6 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.81, metaWinBias: 0.04, preferredDisp: 'Priority Assets', synergyWith: ['nec_ctan_nightbringer'],
  },
  {
    id: 'nec_ddark', faction: 'NEC', name: 'Doomsday Ark', role: 'Vehicle',
    m: 10, t: 9, sv: 3, inv: 4, w: 14, ld: 7, oc: 5, base: 'Hull', models: 1, pts: 190, oldPts: 200,
    keywords: ['Vehicle', 'Fly', 'Necrons'],
    abilities: [{ name: 'Overwhelming Obliteration', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Doomsday Cannon', melee: false, range: 72, skill: 3, s: 18, ap: 4, a: 'D6+1', d: '4', kws: [{ kw: 'Blast', num: 1 }, { kw: 'Heavy' }, { kw: 'Devastating Wounds' }], defaultCount: 1 },
      { line: '2', sub: '1', name: 'Gauss Flayer Array', melee: false, range: 24, skill: 3, s: 4, ap: 0, a: '5', d: '1', kws: [{ kw: 'Lethal Hits' }, { kw: 'Rapid Fire', num: 5 }], defaultCount: 2 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.77, metaWinBias: 0.05, preferredDisp: 'Purge the Foe',
  },
  {
    id: 'nec_lhd', faction: 'NEC', name: 'Lokhust Heavy Destroyers', role: 'Mounted',
    m: 8, t: 6, sv: 3, inv: null, w: 4, ld: 8, oc: 2, base: '60mm', models: 3, pts: 165, oldPts: 150,
    keywords: ['Mounted', 'Fly', 'Destroyer Cult', 'Necrons'],
    abilities: [{ name: 'Optimised for Slaughter', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Gauss Destructor', melee: false, range: 48, skill: 3, s: 14, ap: 4, a: '1', d: '6', kws: [{ kw: 'Heavy' }, { kw: 'Lethal Hits' }], defaultCount: 3 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.49, metaWinBias: 0.025, preferredDisp: 'Purge the Foe',
  },
  {
    id: 'nec_immortals', faction: 'NEC', name: 'Immortals', role: 'Battleline',
    m: 5, t: 5, sv: 3, inv: null, w: 1, ld: 7, oc: 2, base: '32mm', models: 10, pts: 150, oldPts: 150,
    keywords: ['Infantry', 'Battleline', 'Necrons'],
    abilities: [{ name: 'Implacable Eradication', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Tesla Carbine', melee: false, range: 24, skill: 3, s: 5, ap: 0, a: '2', d: '1', kws: [{ kw: 'Assault' }, { kw: 'Sustained Hits', num: 2 }], defaultCount: 10 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.45, metaWinBias: 0.015, preferredDisp: 'Priority Assets',
  },
  {
    id: 'nec_skorpekh', faction: 'NEC', name: 'Skorpekh Destroyers', role: 'Infantry',
    m: 8, t: 6, sv: 3, inv: null, w: 3, ld: 8, oc: 2, base: '50mm', models: 6, pts: 180, oldPts: 180,
    keywords: ['Infantry', 'Destroyer Cult', 'Necrons'],
    abilities: [{ name: 'Whirling Onslaught', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Skorpekh Hyperphase Weapons', melee: true, range: 0, skill: 3, s: 7, ap: 2, a: '4', d: '2', kws: [{ kw: 'Cleave', num: 1 }], defaultCount: 6 },
    ],
    loadoutSource: '40kdc', metaUsageWeight: 0.16, metaWinBias: 0.035, preferredDisp: 'Disruption', // Sleeper melee unit
  },
  {
    id: 'nec_flayed_ones', faction: 'NEC', name: 'Flayed Ones', role: 'Infantry',
    m: 5, t: 4, sv: 4, inv: null, w: 1, ld: 7, oc: 1, base: '28.5mm', models: 5, pts: 60, oldPts: 60,
    keywords: ['Infantry', 'Necrons'],
    abilities: [{ name: 'Flesh Hunger', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Flayer Claws', melee: true, range: 0, skill: 3, s: 4, ap: 1, a: '4', d: '1', kws: [{ kw: 'Sustained Hits', num: 1 }, { kw: 'Twin-linked' }], defaultCount: 5 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.67, metaWinBias: 0.02, preferredDisp: 'Reconnaissance',
  },
  {
    id: 'nec_monolith', faction: 'NEC', name: 'Monolith', role: 'Vehicle',
    m: 8, t: 13, sv: 2, inv: null, w: 22, ld: 7, oc: 8, base: '160mm', models: 1, pts: 400, oldPts: 375,
    keywords: ['Vehicle', 'Titanic', 'Fly', 'Towering', 'Necrons'],
    abilities: [{ name: 'Eternity Gate', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Death Ray', melee: false, range: 24, skill: 3, s: 12, ap: 4, a: '1', d: 'D6+1', kws: [{ kw: 'Sustained Hits', arg: 'D3' }], defaultCount: 4 },
      { line: '2', sub: '1', name: 'Particle Whip', melee: false, range: 24, skill: 3, s: 8, ap: 1, a: '3D6', d: '2', kws: [{ kw: 'Blast', num: 1 }, { kw: 'Devastating Wounds' }], defaultCount: 1 },
    ],
    loadoutSource: '40kdc', metaUsageWeight: 0.29, metaWinBias: 0.01, preferredDisp: 'Disruption',
  },

  // ===== AELDARI =====
  {
    id: 'ael_fire_dragons', faction: 'AEL', name: 'Fire Dragons', role: 'Infantry',
    m: 7, t: 3, sv: 3, inv: 5, w: 1, ld: 6, oc: 1, base: '28.5mm', models: 5, pts: 100, oldPts: 90,
    keywords: ['Infantry', 'Aspect Warrior', 'Aeldari'],
    abilities: [{ name: 'Assured Destruction', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Dragon Fusion Gun', melee: false, range: 12, skill: 3, s: 9, ap: 4, a: '1', d: 'D6', kws: [{ kw: 'Assault' }, { kw: 'Melta', num: 3 }], defaultCount: 5 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.71, metaWinBias: 0.055, preferredDisp: 'Purge the Foe', synergyWith: ['ael_wave_serpent'],
  },
  {
    id: 'ael_wave_serpent', faction: 'AEL', name: 'Wave Serpent', role: 'Dedicated Transport',
    m: 14, t: 9, sv: 3, inv: 5, w: 13, ld: 7, oc: 2, base: 'Hull', models: 1, pts: 115, oldPts: 120,
    keywords: ['Vehicle', 'Transport', 'Dedicated Transport', 'Fly', 'Aeldari'],
    abilities: [{ name: 'Wave Serpent Shield', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Twin Bright Lance', melee: false, range: 36, skill: 3, s: 12, ap: 3, a: '1', d: 'D6+2', kws: [{ kw: 'Twin-linked' }], defaultCount: 1 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.65, metaWinBias: 0.04, preferredDisp: 'Disruption', synergyWith: ['ael_fire_dragons'],
  },
  {
    id: 'ael_warp_spiders', faction: 'AEL', name: 'Warp Spiders', role: 'Infantry',
    m: 12, t: 3, sv: 3, inv: 5, w: 1, ld: 6, oc: 1, base: '28.5mm', models: 5, pts: 115, oldPts: 125,
    keywords: ['Infantry', 'Jump Pack', 'Fly', 'Aspect Warrior', 'Aeldari'],
    abilities: [{ name: 'Flickerjump', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Death Spinner', melee: false, range: 12, skill: null, s: 4, ap: 1, a: 'D6', d: '1', kws: [{ kw: 'Torrent' }, { kw: 'Devastating Wounds' }, { kw: 'Ignores Cover' }], defaultCount: 5 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.89, metaWinBias: 0.045, preferredDisp: 'Reconnaissance',
  },
  {
    id: 'ael_dark_reapers', faction: 'AEL', name: 'Dark Reapers', role: 'Infantry',
    m: 6, t: 3, sv: 3, inv: 5, w: 1, ld: 6, oc: 1, base: '28.5mm', models: 5, pts: 90, oldPts: 85,
    keywords: ['Infantry', 'Aspect Warrior', 'Aeldari'],
    abilities: [{ name: 'Inescapable Accuracy', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Reaper Launcher – Starshot', melee: false, range: 48, skill: 3, s: 10, ap: 2, a: '1', d: '3', kws: [{ kw: 'Ignores Cover' }], defaultCount: 5 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.28, metaWinBias: 0.035, preferredDisp: 'Purge the Foe', // Sleeper!
  },
  {
    id: 'ael_banshees', faction: 'AEL', name: 'Howling Banshees', role: 'Infantry',
    m: 8, t: 3, sv: 4, inv: 5, w: 1, ld: 6, oc: 1, base: '28.5mm', models: 5, pts: 90, oldPts: 90,
    keywords: ['Infantry', 'Aspect Warrior', 'Aeldari'],
    abilities: [{ name: 'Acrobatic', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Banshee Blade', melee: true, range: 0, skill: 2, s: 4, ap: 2, a: '3', d: '2', kws: [{ kw: 'Anti-Infantry', arg: 'Infantry', num: 3 }], defaultCount: 5 },
    ],
    loadoutSource: '40kdc', metaUsageWeight: 0.58, metaWinBias: 0.03, preferredDisp: 'Take and Hold',
  },
  {
    id: 'ael_windriders', faction: 'AEL', name: 'Windriders', role: 'Mounted',
    m: 14, t: 4, sv: 3, inv: null, w: 2, ld: 6, oc: 2, base: '32mm', models: 6, pts: 160, oldPts: 160,
    keywords: ['Mounted', 'Fly', 'Aeldari'],
    abilities: [{ name: 'Swift Demise', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'Shuriken Cannon', melee: false, range: 24, skill: 3, s: 6, ap: 1, a: '3', d: '2', kws: [{ kw: 'Lethal Hits' }], defaultCount: 6 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.34, metaWinBias: 0.02, preferredDisp: 'Reconnaissance',
  },
  {
    id: 'ael_avatar', faction: 'AEL', name: 'Avatar of Khaine', role: 'Character',
    m: 10, t: 12, sv: 2, inv: 4, w: 14, ld: 6, oc: 5, base: '80mm', models: 1, pts: 300, oldPts: 335,
    keywords: ['Monster', 'Character', 'Epic Hero', 'Daemon', 'Aeldari'],
    abilities: [{ name: 'Molten Form (-1 Damage)', type: 'Datasheet', param: '-1 Damage' }],
    weapons: [
      { line: '1', sub: '1', name: 'The Wailing Doom – Strike', melee: true, range: 0, skill: 2, s: 16, ap: 4, a: '6', d: 'D6+2', kws: [], defaultCount: 1 },
    ],
    loadoutSource: 'list-derived', metaUsageWeight: 0.46, metaWinBias: 0.025, preferredDisp: 'Take and Hold',
  },
  {
    id: 'ael_support_weapon', faction: 'AEL', name: 'Support Weapons', role: 'Vehicle',
    m: 3, t: 6, sv: 3, inv: null, w: 5, ld: 7, oc: 1, base: '60mm', models: 1, pts: 135, oldPts: 135,
    keywords: ['Vehicle', 'Artillery', 'Aeldari'],
    abilities: [{ name: 'Artillery Support', type: 'Datasheet', param: '' }],
    weapons: [
      { line: '1', sub: '1', name: 'D-cannon', melee: false, range: 24, skill: 3, s: 16, ap: 4, a: 'D3', d: 'D6+2', kws: [{ kw: 'Blast', num: 1 }, { kw: 'Devastating Wounds' }, { kw: 'Indirect Fire' }], defaultCount: 1 },
    ],
    loadoutSource: 'unknown', metaUsageWeight: 0.12, metaWinBias: -0.01, preferredDisp: 'Priority Assets',
  },
];

// Deterministic PRNG for reproducible starter tournament data
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashPlayer(rawId: string): string {
  const salt = process.env.PLAYER_HASH_SALT || 'local_demo_salt_40k';
  return crypto.createHash('sha256').update(`${salt}:demo:${rawId}`).digest('hex').slice(0, 20);
}

export function seedIfEmpty(force = false): void {
  const db = getDb();
  const existing = db.prepare(`SELECT COUNT(*) AS cnt FROM snapshots_meta`).get() as { cnt: number };
  if (existing.cnt > 0 && !force) return;

  const insertAll = db.transaction(() => {
    if (force) {
      db.exec(`
        DELETE FROM snapshots_meta;
        DELETE FROM factions;
        DELETE FROM datasheets;
        DELETE FROM models;
        DELETE FROM weapons;
        DELETE FROM weapon_kw;
        DELETE FROM costs;
        DELETE FROM keywords;
        DELETE FROM abilities;
        DELETE FROM detachments;
        DELETE FROM parse_issues;
        DELETE FROM unit_loadouts;
        DELETE FROM defense_overrides;
        DELETE FROM name_aliases;
        DELETE FROM detachment_aliases;
        DELETE FROM target_archetypes;
        DELETE FROM events;
        DELETE FROM participants;
        DELETE FROM lists;
        DELETE FROM list_units;
        DELETE FROM games;
      `);
    }

    const snaps = [
      { id: '2026-10-12-demo', isOld: true, ts: '2026-10-12T06:00:00Z' },
      { id: '2026-11-23-demo', isOld: false, ts: '2026-11-23T06:00:00Z' },
    ];

    const insSnap = db.prepare(
      `INSERT OR REPLACE INTO snapshots_meta (snapshot, source, is_demo, imported_at) VALUES (?, ?, 1, ?)`
    );
    const insFaction = db.prepare(
      `INSERT OR REPLACE INTO factions (snapshot, id, name) VALUES (?, ?, ?)`
    );
    const insDet = db.prepare(
      `INSERT OR REPLACE INTO detachments (snapshot, id, faction_id, name, type, force_disposition) VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insDs = db.prepare(
      `INSERT OR REPLACE INTO datasheets (snapshot, id, name, faction_id, role, virtual, link) VALUES (?, ?, ?, ?, ?, '', '')`
    );
    const insModel = db.prepare(
      `INSERT INTO models (snapshot, datasheet_id, line, model, m, t, sv, inv, inv_ranged, inv_melee, inv_conditional, w, ld, oc, base_size)
       VALUES (?, ?, '1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insWeapon = db.prepare(
      `INSERT INTO weapons (snapshot, datasheet_id, line, line_in_wargear, name, melee, range_in, bs_ws, s, ap, a_mean, a_min, a_max, a_dist, a_raw, d_mean, d_min, d_max, d_dist, d_raw)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insWkw = db.prepare(
      `INSERT INTO weapon_kw (snapshot, datasheet_id, line, line_in_wargear, kw, arg, num) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const insCost = db.prepare(
      `INSERT INTO costs (snapshot, datasheet_id, line, description, models, pts) VALUES (?, ?, '1', ?, ?, ?)`
    );
    const insKw = db.prepare(
      `INSERT INTO keywords (snapshot, datasheet_id, keyword, model, is_faction_keyword) VALUES (?, ?, ?, '', ?)`
    );
    const insAb = db.prepare(
      `INSERT INTO abilities (snapshot, datasheet_id, line, model, name, type, parameter) VALUES (?, ?, ?, '', ?, ?, ?)`
    );
    const insLoadout = db.prepare(
      `INSERT INTO unit_loadouts (datasheet_id, unit_size, weapon_line, weapon_line_in_wargear, count, source) VALUES (?, ?, ?, ?, ?, ?)`
    );

    for (const snap of snaps) {
      insSnap.run(snap.id, 'Beispiel-Datensatz (11. Edition)', snap.ts);
      for (const f of FACTIONS) insFaction.run(snap.id, f.id, f.name);
      for (const d of DETACHMENTS) insDet.run(snap.id, d.id, d.faction, d.name, d.type, d.disp);

      for (const u of SEED_UNITS) {
        insDs.run(snap.id, u.id, u.name, u.faction, u.role);
        insModel.run(
          snap.id,
          u.id,
          u.name,
          u.m,
          u.t,
          u.sv,
          u.inv,
          u.inv,
          u.inv,
          u.invCond ? 1 : 0,
          u.w,
          u.ld,
          u.oc,
          u.base
        );
        const pts = snap.isOld && u.oldPts !== undefined ? u.oldPts : u.pts;
        insCost.run(snap.id, u.id, `${u.models} Modelle`, u.models, pts);

        for (const kw of u.keywords) {
          const isFac = ['Adeptus Astartes', 'Tyranids', 'Necrons', 'Aeldari'].includes(kw)
            ? 'true'
            : 'false';
          insKw.run(snap.id, u.id, kw, isFac);
        }

        u.abilities.forEach((ab, idx) => {
          insAb.run(snap.id, u.id, String(idx + 1), ab.name, ab.type, ab.param);
        });

        for (const w of u.weapons) {
          const aParsed = parseDiceExpr(w.a);
          const dParsed = parseDiceExpr(w.d);
          insWeapon.run(
            snap.id,
            u.id,
            w.line,
            w.sub,
            w.name,
            w.melee ? 1 : 0,
            w.range,
            w.skill,
            w.s,
            w.ap,
            aParsed.mean,
            aParsed.min,
            aParsed.max,
            JSON.stringify(aParsed.dist),
            w.a,
            dParsed.mean,
            dParsed.min,
            dParsed.max,
            JSON.stringify(dParsed.dist),
            w.d
          );
          for (const wk of w.kws) {
            insWkw.run(snap.id, u.id, w.line, w.sub, wk.kw, wk.arg ?? null, wk.num ?? null);
          }

          // Insert loadouts once (not duplicated per snapshot)
          if (!snap.isOld && u.loadoutSource !== 'unknown') {
            insLoadout.run(u.id, u.models, w.line, w.sub, w.defaultCount, u.loadoutSource);
          }
        }
      }
    }

    // Target archetypes
    const insArch = db.prepare(
      `INSERT OR REPLACE INTO target_archetypes (id, label, t, sv, inv, w, fnp, damage_reduction, models, keywords, pts_per_model, weight_manual)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const a of TARGET_ARCHETYPES) {
      insArch.run(
        a.id,
        a.label,
        a.t,
        a.sv,
        a.inv,
        a.w,
        a.fnp,
        a.dr,
        a.models,
        JSON.stringify(a.kws),
        a.ppm,
        a.wm
      );
    }

    // Sample parse issues & unconfirmed aliases for Datenpflege UI
    const insIssue = db.prepare(
      `INSERT INTO parse_issues (snapshot, kind, datasheet_id, line, sub, detail) VALUES (?, ?, ?, ?, ?, ?)`
    );
    insIssue.run('2026-11-23-demo', 'unknown_keyword', 'sm_centurion_dev', '1', '1', 'Unbekanntes Codex-Keyword „Siegebreaker“ – manuell prüfen oder ignorieren');
    insIssue.run('2026-11-23-demo', 'missing_loadout', 'sm_centurion_dev', '0', '0', 'Keine Standardausrüstung hinterlegt (im Ranking ausgegraut)');
    insIssue.run('2026-11-23-demo', 'missing_loadout', 'ael_support_weapon', '0', '0', 'Keine Standardausrüstung hinterlegt (im Ranking ausgegraut)');

    const insAlias = db.prepare(
      `INSERT OR REPLACE INTO name_aliases (source, raw_name, datasheet_id, confirmed, match_score, faction_id) VALUES (?, ?, ?, ?, ?, ?)`
    );
    insAlias.run('herald', 'Hellblaster Sqad (10)', 'sm_hellblaster', 0, 93.4, 'SM');
    insAlias.run('herald', 'Exo-crine Bio-Artillery', 'tyr_exocrine', 0, 91.2, 'TYR');
    insAlias.run('herald', 'Lokhust Heavy Destr.', 'nec_lhd', 0, 90.5, 'NEC');
    insAlias.run('herald', 'Gladiator Lancer Tank', 'sm_gladiator_lancer', 1, 96.0, 'SM');

    // Generate 8 realistic GT events across 8 weeks with anonymized players, lists, dispositions, and pairings
    const rng = mulberry32(1140042);
    const demoEvents = [
      { id: 'demo_ev_01', name: 'Rhein-Main GT 2026', country: 'DE', date: '2026-10-03', players: 64, rounds: 5, cov: 0.94 },
      { id: 'demo_ev_02', name: 'Bavarian Open Major', country: 'DE', date: '2026-10-10', players: 80, rounds: 5, cov: 0.91 },
      { id: 'demo_ev_03', name: 'Nordcon 40k GT', country: 'DE', date: '2026-10-17', players: 48, rounds: 5, cov: 0.96 },
      { id: 'demo_ev_04', name: 'London Autumn GT', country: 'UK', date: '2026-10-24', players: 96, rounds: 6, cov: 0.89 },
      { id: 'demo_ev_05', name: 'Ruhrpott Masters', country: 'DE', date: '2026-10-31', players: 56, rounds: 5, cov: 0.93 },
      { id: 'demo_ev_06', name: 'Warsaw Iron GT', country: 'PL', date: '2026-11-07', players: 64, rounds: 5, cov: 0.88 },
      { id: 'demo_ev_07', name: 'Stuttgart Tabletop Open', country: 'DE', date: '2026-11-14', players: 72, rounds: 5, cov: 0.95 },
      { id: 'demo_ev_08', name: 'Berlin Winter Clash GT', country: 'DE', date: '2026-11-21', players: 84, rounds: 6, cov: 0.92 },
    ];

    const insEvent = db.prepare(
      `INSERT INTO events (id, source, source_id, name, country, start_date, players, rounds, concluded, list_coverage, fetched_at)
       VALUES (?, 'demo', ?, ?, ?, ?, ?, ?, 1, ?, '2026-11-23T06:05:00Z')`
    );
    const insPart = db.prepare(
      `INSERT INTO participants (event_id, player_hash, faction_id, detachment_id, placement, wins, losses, draws, top_cut, dropped)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    );
    const insList = db.prepare(
      `INSERT INTO lists (id, event_id, player_hash, raw_text, faction_id, detachment_id, disposition, total_pts, parse_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ok')`
    );
    const insListUnit = db.prepare(
      `INSERT INTO list_units (list_id, datasheet_id, models, pts, wargear, enhancement, is_warlord, match_score)
       VALUES (?, ?, ?, ?, '{}', '', ?, 100)`
    );
    const insGame = db.prepare(
      `INSERT INTO games (event_id, round, player_hash, opp_hash, result, score, opp_score)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    const unitsByFaction = new Map<string, SeedUnit[]>();
    for (const u of SEED_UNITS) {
      const arr = unitsByFaction.get(u.faction) ?? [];
      arr.push(u);
      unitsByFaction.set(u.faction, arr);
    }

    const detsByFaction = new Map<string, typeof DETACHMENTS>();
    for (const d of DETACHMENTS) {
      const arr = detsByFaction.get(d.faction) ?? [];
      arr.push(d);
      detsByFaction.set(d.faction, arr);
    }

    let playerSeq = 1;
    for (let evIdx = 0; evIdx < demoEvents.length; evIdx++) {
      const ev = demoEvents[evIdx];
      insEvent.run(ev.id, ev.id, ev.name, ev.country, ev.date, ev.players, ev.rounds, ev.cov);

      const postBalanceShift = evIdx >= 2; // After 2026-10-12 points drop!
      const nSamplePlayers = 24; // 6 per faction per event => 192 lists total across 8 events

      interface SimPlayer {
        hash: string;
        faction: string;
        det: string;
        disp: ForceDisposition;
        units: SeedUnit[];
        strength: number;
        wins: number;
        losses: number;
        draws: number;
        vp: number;
      }

      const simPlayers: SimPlayer[] = [];

      for (let i = 0; i < nSamplePlayers; i++) {
        const faction = FACTIONS[i % FACTIONS.length].id;
        const detPool = detsByFaction.get(faction)!;
        const det = detPool[Math.floor(rng() * detPool.length)];
        const pool = unitsByFaction.get(faction)!;

        // Choose units for list (4 to 7 distinct datasheets + synergy boost)
        const chosenSet = new Set<string>();
        const chosen: SeedUnit[] = [];

        for (const u of pool) {
          let prob = u.metaUsageWeight;
          // Shift usage slightly after points update for units whose points changed
          if (postBalanceShift && u.oldPts && u.pts < u.oldPts) prob = Math.min(0.95, prob + 0.14);
          if (postBalanceShift && u.oldPts && u.pts > u.oldPts) prob = Math.max(0.08, prob - 0.12);
          if (rng() < prob) {
            chosenSet.add(u.id);
            chosen.push(u);
          }
        }

        // Enforce realistic co-occurrence synergies (Lift)
        for (const u of [...chosen]) {
          if (u.synergyWith) {
            for (const synId of u.synergyWith) {
              if (!chosenSet.has(synId) && rng() < 0.72) {
                const synUnit = pool.find((x) => x.id === synId);
                if (synUnit) {
                  chosenSet.add(synId);
                  chosen.push(synUnit);
                }
              }
            }
          }
        }

        // Guarantee at least 3 units
        while (chosen.length < 3) {
          const pick = pool[Math.floor(rng() * pool.length)];
          if (!chosenSet.has(pick.id)) {
            chosenSet.add(pick.id);
            chosen.push(pick);
          }
        }

        // Pick Force Disposition weighted toward chosen units' preferred dispositions
        const dispVotes = chosen.map((u) => u.preferredDisp);
        const disp: ForceDisposition =
          rng() < 0.68
            ? dispVotes[Math.floor(rng() * dispVotes.length)]
            : FORCE_DISPOSITIONS[Math.floor(rng() * FORCE_DISPOSITIONS.length)];

        const winBiasSum = chosen.reduce((s, u) => s + u.metaWinBias, 0) / chosen.length;
        const hash = hashPlayer(`player_${playerSeq++}`);

        simPlayers.push({
          hash,
          faction,
          det: det.id,
          disp,
          units: chosen,
          strength: 0.5 + winBiasSum + (rng() - 0.5) * 0.18,
          wins: 0,
          losses: 0,
          draws: 0,
          vp: 0,
        });
      }

      // Simulate Swiss rounds
      for (let round = 1; round <= ev.rounds; round++) {
        // Sort by wins + slight jitter for Swiss pairing
        const ordered = [...simPlayers].sort(
          (a, b) => b.wins - a.wins || b.vp - a.vp || (rng() - 0.5)
        );
        for (let k = 0; k < ordered.length; k += 2) {
          const p1 = ordered[k];
          const p2 = ordered[k + 1];
          if (!p1 || !p2) continue;

          // Disposition matchup nudge (e.g. Disruption edges Priority Assets, Purge edges Take and Hold)
          let dispEdge = 0;
          if (p1.disp === 'Disruption' && p2.disp === 'Priority Assets') dispEdge += 0.08;
          if (p1.disp === 'Purge the Foe' && p2.disp === 'Take and Hold') dispEdge += 0.07;
          if (p1.disp === 'Reconnaissance' && p2.disp === 'Purge the Foe') dispEdge += 0.06;
          if (p2.disp === 'Disruption' && p1.disp === 'Priority Assets') dispEdge -= 0.08;
          if (p2.disp === 'Purge the Foe' && p1.disp === 'Take and Hold') dispEdge -= 0.07;

          const p1WinProb = Math.max(0.15, Math.min(0.85, 0.5 + (p1.strength - p2.strength) + dispEdge));
          const roll = rng();

          let res1: 'WIN' | 'LOSS' | 'DRAW';
          let res2: 'WIN' | 'LOSS' | 'DRAW';
          let vp1: number;
          let vp2: number;

          if (roll < 0.04) {
            res1 = 'DRAW';
            res2 = 'DRAW';
            vp1 = 65 + Math.floor(rng() * 18);
            vp2 = vp1;
            p1.draws += 1;
            p2.draws += 1;
          } else if (roll < p1WinProb) {
            res1 = 'WIN';
            res2 = 'LOSS';
            vp1 = 72 + Math.floor(rng() * 26);
            vp2 = Math.max(20, vp1 - (8 + Math.floor(rng() * 32)));
            p1.wins += 1;
            p2.losses += 1;
          } else {
            res1 = 'LOSS';
            res2 = 'WIN';
            vp2 = 72 + Math.floor(rng() * 26);
            vp1 = Math.max(20, vp2 - (8 + Math.floor(rng() * 32)));
            p2.wins += 1;
            p1.losses += 1;
          }

          p1.vp += vp1;
          p2.vp += vp2;

          insGame.run(ev.id, round, p1.hash, p2.hash, res1, vp1, vp2);
          insGame.run(ev.id, round, p2.hash, p1.hash, res2, vp2, vp1);
        }
      }

      // Rank players & persist participants, lists, and list_units
      simPlayers.sort((a, b) => b.wins - a.wins || b.draws - a.draws || b.vp - a.vp);
      simPlayers.forEach((p, rankIdx) => {
        const placement = rankIdx + 1;
        const topCut = placement <= 4 ? 1 : 0;
        insPart.run(ev.id, p.hash, p.faction, p.det, placement, p.wins, p.losses, p.draws, topCut);

        const listId = `${ev.id}_${p.hash}`;
        let totalPts = 0;
        const listLines = [
          `Faction: ${FACTIONS.find((f) => f.id === p.faction)?.name ?? p.faction}`,
          `Detachment: ${DETACHMENTS.find((d) => d.id === p.det)?.name ?? p.det}`,
          `Force Disposition: ${p.disp}`,
          '',
        ];

        p.units.forEach((u, uIdx) => {
          const dupes = u.role !== 'Character' && rng() < 0.35 ? 2 : 1;
          for (let d = 0; d < dupes; d++) {
            totalPts += u.pts;
            insListUnit.run(listId, u.id, u.models, u.pts, uIdx === 0 && d === 0 ? 1 : 0);
            listLines.push(`${u.name} (${u.pts} pts) [${u.models} Modelle]`);
          }
        });

        insList.run(
          listId,
          ev.id,
          p.hash,
          listLines.join('\n'),
          p.faction,
          p.det,
          p.disp,
          totalPts
        );
      });
    }
  });

  insertAll();
}
