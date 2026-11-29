import { Dist } from '../engine/dice';
import { ForceDisposition } from '../engine/rules';
import { WeaponKeyword } from '../engine/crunch';

export type LoadoutSource = 'list-derived' | '40kdc' | 'manual' | 'unknown';

export interface Faction {
  snapshot: string;
  id: string;
  name: string;
}

export interface DatasheetModel {
  snapshot: string;
  datasheet_id: string;
  line: string;
  model: string;
  m: number;
  t: number;
  sv: number;
  inv: number | null;
  inv_conditional: boolean;
  w: number;
  ld: number;
  oc: number;
  base_size: string;
}

export interface DatasheetWeapon {
  snapshot: string;
  datasheet_id: string;
  line: string;
  line_in_wargear: string;
  name: string;
  melee: boolean;
  range_in: number;
  bs_ws: number | null;
  s: number;
  ap: number;
  a_mean: number;
  a_min: number;
  a_max: number;
  a_dist: Dist;
  a_raw: string;
  d_mean: number;
  d_min: number;
  d_max: number;
  d_dist: Dist;
  d_raw: string;
  keywords: WeaponKeyword[];
}

export interface DatasheetCost {
  snapshot: string;
  datasheet_id: string;
  line: string;
  description: string;
  models: number;
  pts: number;
}

export interface DatasheetAbility {
  snapshot: string;
  datasheet_id: string;
  line: string;
  model: string;
  name: string;
  type: string;
  parameter: string;
}

export interface UnitLoadoutEntry {
  datasheet_id: string;
  unit_size: number;
  weapon_line: string;
  weapon_line_in_wargear: string;
  count: number;
  source: Exclude<LoadoutSource, 'unknown'>;
}

export interface DatasheetWargearCost {
  name: string;
  pts: number;
}

export interface UnitVariantEntry {
  weapon_line: string;
  weapon_line_in_wargear: string;
  count: number;
}

export interface UnitVariant {
  id: string;
  datasheet_id: string;
  unit_size: number;
  label: string;
  pts_override: number | null;
  entries: UnitVariantEntry[];
}

export interface DefenseOverride {
  datasheet_id: string;
  fnp: number | null;
  damage_reduction: number;
  wound_mod: number;
  hit_mod: number;
  note: string;
}

export interface DatasheetFull {
  snapshot: string;
  id: string;
  name: string;
  faction_id: string;
  faction_name: string;
  role: string;
  virtual: string;
  link: string;
  models: DatasheetModel[];
  weapons: DatasheetWeapon[];
  costs: DatasheetCost[];
  wargearCosts: DatasheetWargearCost[];
  keywords: string[];
  factionKeywords: string[];
  abilities: DatasheetAbility[];
  loadouts: UnitLoadoutEntry[];
  variants: UnitVariant[];
  defenseOverride: DefenseOverride | null;
  inferredFnp: number | null;
  inferredDr: number;
}

export interface Detachment {
  snapshot: string;
  id: string;
  faction_id: string;
  name: string;
  type: string;
  force_disposition: string;
}

export interface TargetArchetype {
  id: string;
  label: string;
  t: number;
  sv: number;
  inv: number | null;
  w: number;
  fnp: number | null;
  damage_reduction: number;
  models: number;
  keywords: string[];
  pts_per_model: number;
  weight_manual: number;
}

export interface ParseIssue {
  id?: number;
  snapshot: string;
  kind: string;
  datasheet_id: string;
  line: string;
  sub: string;
  detail: string;
}

export interface NameAlias {
  source: string;
  raw_name: string;
  datasheet_id: string | null;
  confirmed: boolean;
  match_score: number;
  faction_id?: string;
}

export interface TournamentEvent {
  id: string;
  source: string;
  source_id: string;
  name: string;
  country: string;
  start_date: string;
  players: number;
  rounds: number;
  concluded: boolean;
  list_coverage: number;
  fetched_at: string;
}

export interface TournamentParticipant {
  event_id: string;
  player_hash: string;
  faction_id: string;
  detachment_id: string;
  placement: number;
  wins: number;
  losses: number;
  draws: number;
  top_cut: boolean;
  dropped: boolean;
}

export interface ArmyList {
  id: string;
  event_id: string;
  player_hash: string;
  raw_text: string;
  faction_id: string;
  detachment_id: string;
  disposition: ForceDisposition | '';
  total_pts: number;
  parse_status: 'ok' | 'partial' | 'failed';
}

export interface ListUnit {
  list_id: string;
  datasheet_id: string;
  models: number;
  pts: number;
  wargear: Record<string, number>;
  enhancement: string;
  is_warlord: boolean;
  match_score: number;
}

export interface TournamentGame {
  event_id: string;
  round: number;
  player_hash: string;
  opp_hash: string;
  result: 'WIN' | 'LOSS' | 'DRAW';
  score: number;
  opp_score: number;
}

export interface SnapshotInfo {
  snapshot: string;
  source: string;
  isDemo: boolean;
  datasheetsCount: number;
  weaponsCount: number;
  parseIssuesCount: number;
  importedAt: string;
}

export interface PointChangeMarker {
  snapshot: string;
  date: string;
  datasheet_id: string;
  datasheet_name: string;
  old_pts: number;
  new_pts: number;
}

export interface BootstrapPayload {
  activeSnapshot: string;
  snapshots: SnapshotInfo[];
  factions: Faction[];
  detachments: Detachment[];
  datasheets: DatasheetFull[];
  archetypes: TargetArchetype[];
  parseIssues: ParseIssue[];
  nameAliases: NameAlias[];
  events: TournamentEvent[];
  participants: TournamentParticipant[];
  lists: ArmyList[];
  listUnits: ListUnit[];
  games: TournamentGame[];
  pointChanges: PointChangeMarker[];
  metaStatus: {
    heraldConfigured: boolean;
    lastHeraldSync: string | null;
    lastWahapediaSync: string | null;
    totalEvents: number;
    totalLists: number;
    totalGames: number;
  };
}
