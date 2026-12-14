import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import {
  AbilityEffect,
  ArmyList,
  BootstrapPayload,
  DatasheetAbility,
  DatasheetCost,
  DatasheetFull,
  DatasheetModel,
  DatasheetOverride,
  DatasheetWeapon,
  DefenseOverride,
  Detachment,
  Faction,
  ListAttachment,
  ListUnit,
  NameAlias,
  ParseIssue,
  PointChangeMarker,
  SnapshotInfo,
  StructuredBuffRule,
  TargetArchetype,
  TournamentEvent,
  TournamentGame,
  TournamentParticipant,
  UnitLoadoutEntry,
  UnitVariant,
} from '../types/domain';
import { ForceDisposition } from '../engine/rules';
import { sanitizeArmyListText } from '../analytics/tournamentLists';
import { applyDatasheetOverride, sanitizeDatasheetOverride } from '../lib/datasheetOverride';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const RAW_WAHA_DIR = path.resolve(DATA_DIR, 'raw', 'wahapedia');
export const RAW_HERALD_DIR = path.resolve(DATA_DIR, 'raw', 'herald');
const DB_PATH = path.resolve(DATA_DIR, '40k.sqlite');

let dbInstance: Database.Database | null = null;

export function ensureDataDirs(): void {
  fs.mkdirSync(RAW_WAHA_DIR, { recursive: true });
  fs.mkdirSync(RAW_HERALD_DIR, { recursive: true });
}

function removeStaleWalSidecars(): void {
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${DB_PATH}${suffix}`;
    try {
      if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
    } catch {
      // Ignore cleanup errors
    }
  }
}

function openAndValidateDb(): Database.Database {
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = DELETE');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = OFF');
  const check = db.pragma('quick_check', { simple: true });
  if (check !== 'ok') {
    db.close();
    throw new Error(`SQLite integrity check failed: ${String(check)}`);
  }
  initSchema(db);
  return db;
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;
  ensureDataDirs();

  // Since we strictly use DELETE journal mode, any leftover -wal/-shm sidecar restored
  // by container hibernation/sync is stale and would corrupt the DB if replayed.
  removeStaleWalSidecars();

  try {
    dbInstance = openAndValidateDb();
    return dbInstance;
  } catch (err) {
    console.warn('[db] Detected corrupted SQLite database, rebuilding cleanly from raw archives:', err);
    removeStaleWalSidecars();
    try {
      if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
    } catch {
      // Ignore unlink errors
    }
    dbInstance = openAndValidateDb();
    return dbInstance;
  }
}

function initSchema(db: Database.Database): void {
  db.exec(`
    -- Snapshot metadata
    CREATE TABLE IF NOT EXISTS snapshots_meta (
      snapshot TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      imported_at TEXT NOT NULL
    );

    -- ===== Stammdaten (aus Wahapedia, je Snapshot; KEIN Regeltext) =====
    CREATE TABLE IF NOT EXISTS factions (
      snapshot TEXT NOT NULL,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      PRIMARY KEY (snapshot, id)
    );

    CREATE TABLE IF NOT EXISTS datasheets (
      snapshot TEXT NOT NULL,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      faction_id TEXT NOT NULL,
      role TEXT NOT NULL,
      virtual TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (snapshot, id)
    );

    CREATE TABLE IF NOT EXISTS models (
      snapshot TEXT NOT NULL,
      datasheet_id TEXT NOT NULL,
      line TEXT NOT NULL,
      model TEXT NOT NULL,
      m INTEGER NOT NULL,
      t INTEGER NOT NULL,
      sv INTEGER NOT NULL,
      inv INTEGER,
      inv_ranged INTEGER,
      inv_melee INTEGER,
      inv_conditional INTEGER NOT NULL DEFAULT 0,
      w INTEGER NOT NULL,
      ld INTEGER NOT NULL,
      oc INTEGER NOT NULL,
      base_size TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS weapons (
      snapshot TEXT NOT NULL,
      datasheet_id TEXT NOT NULL,
      line TEXT NOT NULL,
      line_in_wargear TEXT NOT NULL,
      name TEXT NOT NULL,
      melee INTEGER NOT NULL,
      range_in INTEGER NOT NULL,
      bs_ws INTEGER,
      s INTEGER NOT NULL,
      ap INTEGER NOT NULL,
      a_mean REAL NOT NULL,
      a_min INTEGER NOT NULL,
      a_max INTEGER NOT NULL,
      a_dist TEXT NOT NULL,
      a_raw TEXT NOT NULL DEFAULT '',
      d_mean REAL NOT NULL,
      d_min INTEGER NOT NULL,
      d_max INTEGER NOT NULL,
      d_dist TEXT NOT NULL,
      d_raw TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS weapon_kw (
      snapshot TEXT NOT NULL,
      datasheet_id TEXT NOT NULL,
      line TEXT NOT NULL,
      line_in_wargear TEXT NOT NULL,
      kw TEXT NOT NULL,
      arg TEXT,
      num INTEGER
    );

    CREATE TABLE IF NOT EXISTS costs (
      snapshot TEXT NOT NULL,
      datasheet_id TEXT NOT NULL,
      line TEXT NOT NULL,
      description TEXT NOT NULL,
      models INTEGER NOT NULL,
      pts INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wargear_costs (
      snapshot TEXT NOT NULL,
      datasheet_id TEXT NOT NULL,
      name TEXT NOT NULL,
      pts INTEGER NOT NULL,
      PRIMARY KEY (snapshot, datasheet_id, name)
    );

    CREATE TABLE IF NOT EXISTS keywords (
      snapshot TEXT NOT NULL,
      datasheet_id TEXT NOT NULL,
      keyword TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT '',
      is_faction_keyword TEXT NOT NULL DEFAULT 'false'
    );

    CREATE TABLE IF NOT EXISTS abilities (
      snapshot TEXT NOT NULL,
      datasheet_id TEXT NOT NULL,
      line TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT '',
      parameter TEXT NOT NULL DEFAULT '',
      effect_json TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS datasheet_leaders (
      snapshot TEXT NOT NULL,
      leader_id TEXT NOT NULL,
      attached_id TEXT NOT NULL,
      PRIMARY KEY (snapshot, leader_id, attached_id)
    );

    CREATE TABLE IF NOT EXISTS detachments (
      snapshot TEXT NOT NULL,
      id TEXT NOT NULL,
      faction_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT '',
      force_disposition TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (snapshot, id)
    );

    -- Strukturierte Buff-Regeln (Stratagems, Detachment-, Fraktionsregeln, Enhancements; KEIN Original-Regeltext!)
    CREATE TABLE IF NOT EXISTS buff_rules (
      snapshot TEXT NOT NULL,
      id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      faction_id TEXT NOT NULL,
      detachment TEXT NOT NULL DEFAULT '',
      detachment_id TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      cost_label TEXT NOT NULL DEFAULT '',
      cp_cost INTEGER,
      pts_cost INTEGER,
      category TEXT NOT NULL DEFAULT 'utility',
      buff_summary TEXT NOT NULL DEFAULT '',
      buff_bullets_json TEXT NOT NULL DEFAULT '[]',
      phase TEXT NOT NULL DEFAULT '',
      timing TEXT NOT NULL DEFAULT '',
      unit_restriction_json TEXT NOT NULL DEFAULT '{}',
      target_restriction TEXT NOT NULL DEFAULT '—',
      other_conditions_json TEXT NOT NULL DEFAULT '[]',
      math_buffs_json TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (snapshot, id)
    );

    CREATE TABLE IF NOT EXISTS parse_issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot TEXT NOT NULL,
      kind TEXT NOT NULL,
      datasheet_id TEXT NOT NULL,
      line TEXT NOT NULL,
      sub TEXT NOT NULL,
      detail TEXT NOT NULL
    );

    -- ===== Manuell gepflegt =====
    CREATE TABLE IF NOT EXISTS unit_loadouts (
      datasheet_id TEXT NOT NULL,
      unit_size INTEGER NOT NULL,
      weapon_line TEXT NOT NULL,
      weapon_line_in_wargear TEXT NOT NULL,
      count INTEGER NOT NULL,
      source TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS unit_variants (
      id TEXT PRIMARY KEY,
      datasheet_id TEXT NOT NULL,
      unit_size INTEGER NOT NULL,
      label TEXT NOT NULL,
      pts_override INTEGER,
      leader_id TEXT,
      entries_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS defense_overrides (
      datasheet_id TEXT PRIMARY KEY,
      fnp INTEGER,
      damage_reduction INTEGER NOT NULL DEFAULT 0,
      wound_mod INTEGER NOT NULL DEFAULT 0,
      hit_mod INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS datasheet_overrides (
      datasheet_id TEXT PRIMARY KEY,
      override_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS name_aliases (
      source TEXT NOT NULL,
      raw_name TEXT NOT NULL,
      datasheet_id TEXT,
      confirmed INTEGER NOT NULL DEFAULT 0,
      match_score REAL NOT NULL DEFAULT 0,
      faction_id TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (source, raw_name)
    );

    CREATE TABLE IF NOT EXISTS detachment_aliases (
      source TEXT NOT NULL,
      raw_slug TEXT NOT NULL,
      detachment_id TEXT NOT NULL,
      faction_id TEXT NOT NULL,
      PRIMARY KEY (source, raw_slug)
    );

    CREATE TABLE IF NOT EXISTS target_archetypes (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      t INTEGER NOT NULL,
      sv INTEGER NOT NULL,
      inv INTEGER,
      w INTEGER NOT NULL,
      fnp INTEGER,
      damage_reduction INTEGER NOT NULL DEFAULT 0,
      models INTEGER NOT NULL,
      keywords TEXT NOT NULL,
      pts_per_model REAL NOT NULL,
      weight_manual REAL NOT NULL
    );

    -- ===== Turniere (quellenübergreifend, keine Klarnamen) =====
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      name TEXT NOT NULL,
      country TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL,
      players INTEGER NOT NULL,
      rounds INTEGER NOT NULL,
      concluded INTEGER NOT NULL,
      list_coverage REAL NOT NULL,
      fetched_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS participants (
      event_id TEXT NOT NULL,
      player_hash TEXT NOT NULL,
      faction_id TEXT NOT NULL,
      sub_faction TEXT NOT NULL DEFAULT '',
      detachment_id TEXT NOT NULL,
      placement INTEGER NOT NULL,
      wins INTEGER NOT NULL,
      losses INTEGER NOT NULL,
      draws INTEGER NOT NULL,
      top_cut INTEGER NOT NULL DEFAULT 0,
      dropped INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (event_id, player_hash)
    );

    CREATE TABLE IF NOT EXISTS lists (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      player_hash TEXT NOT NULL,
      raw_text TEXT NOT NULL,
      faction_id TEXT NOT NULL,
      sub_faction TEXT NOT NULL DEFAULT '',
      detachment_id TEXT NOT NULL,
      disposition TEXT NOT NULL DEFAULT '',
      total_pts INTEGER NOT NULL,
      parse_status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS list_units (
      list_id TEXT NOT NULL,
      datasheet_id TEXT NOT NULL,
      models INTEGER NOT NULL,
      pts INTEGER NOT NULL,
      wargear TEXT NOT NULL DEFAULT '{}',
      enhancement TEXT NOT NULL DEFAULT '',
      is_warlord INTEGER NOT NULL DEFAULT 0,
      match_score REAL NOT NULL DEFAULT 100
    );

    CREATE TABLE IF NOT EXISTS list_attachments (
      list_id TEXT NOT NULL,
      bodyguard_id TEXT NOT NULL,
      leader_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'leader'
    );

    CREATE TABLE IF NOT EXISTS games (
      event_id TEXT NOT NULL,
      round INTEGER NOT NULL,
      player_hash TEXT NOT NULL,
      opp_hash TEXT NOT NULL,
      result TEXT NOT NULL,
      score INTEGER NOT NULL,
      opp_score INTEGER NOT NULL
    );

    -- View v_disposition_pairs (Spec Teil 4)
    CREATE VIEW IF NOT EXISTS v_disposition_pairs AS
    SELECT
      l1.disposition AS own_disposition,
      l2.disposition AS opp_disposition,
      COUNT(*) AS games,
      AVG(CASE g.result WHEN 'WIN' THEN 1.0 WHEN 'DRAW' THEN 0.5 ELSE 0.0 END) AS win_rate
    FROM games g
    JOIN lists l1 ON l1.event_id = g.event_id AND l1.player_hash = g.player_hash
    JOIN lists l2 ON l2.event_id = g.event_id AND l2.player_hash = g.opp_hash
    WHERE l1.disposition <> '' AND l2.disposition <> ''
    GROUP BY l1.disposition, l2.disposition;

    CREATE INDEX IF NOT EXISTS idx_ds_snap ON datasheets(snapshot, faction_id);
    CREATE INDEX IF NOT EXISTS idx_models_snap ON models(snapshot, datasheet_id);
    CREATE INDEX IF NOT EXISTS idx_weapons_snap ON weapons(snapshot, datasheet_id);
    CREATE INDEX IF NOT EXISTS idx_costs_snap ON costs(snapshot, datasheet_id);
    CREATE INDEX IF NOT EXISTS idx_kw_snap ON keywords(snapshot, datasheet_id);
    CREATE INDEX IF NOT EXISTS idx_lists_event ON lists(event_id, faction_id);
    CREATE INDEX IF NOT EXISTS idx_lu_list ON list_units(list_id);
    CREATE INDEX IF NOT EXISTS idx_la_list ON list_attachments(list_id);
    CREATE INDEX IF NOT EXISTS idx_games_event ON games(event_id, player_hash);
    CREATE INDEX IF NOT EXISTS idx_leaders_snap ON datasheet_leaders(snapshot, attached_id);
  `);

  // Idempotent column migrations for existing databases
  const modelCols = db.prepare(`PRAGMA table_info(models)`).all() as Array<{ name: string }>;
  const addedInvPhaseCols = !modelCols.some((c) => c.name === 'inv_ranged');
  if (addedInvPhaseCols) {
    db.exec(`ALTER TABLE models ADD COLUMN inv_ranged INTEGER`);
  }
  if (!modelCols.some((c) => c.name === 'inv_melee')) {
    db.exec(`ALTER TABLE models ADD COLUMN inv_melee INTEGER`);
  }
  if (addedInvPhaseCols) {
    db.exec(
      `UPDATE models SET inv_ranged = inv, inv_melee = inv WHERE inv IS NOT NULL AND inv_ranged IS NULL AND inv_melee IS NULL`
    );
  }
  const abilityCols = db.prepare(`PRAGMA table_info(abilities)`).all() as Array<{ name: string }>;
  if (!abilityCols.some((c) => c.name === 'effect_json')) {
    db.exec(`ALTER TABLE abilities ADD COLUMN effect_json TEXT NOT NULL DEFAULT ''`);
  }
  const variantCols = db.prepare(`PRAGMA table_info(unit_variants)`).all() as Array<{ name: string }>;
  if (!variantCols.some((c) => c.name === 'leader_id')) {
    db.exec(`ALTER TABLE unit_variants ADD COLUMN leader_id TEXT`);
  }
  const eventCols = db.prepare(`PRAGMA table_info(events)`).all() as Array<{ name: string }>;
  if (!eventCols.some((c) => c.name === 'city')) {
    db.exec(`ALTER TABLE events ADD COLUMN city TEXT NOT NULL DEFAULT ''`);
  }
  const partCols = db.prepare(`PRAGMA table_info(participants)`).all() as Array<{ name: string }>;
  if (!partCols.some((c) => c.name === 'sub_faction')) {
    db.exec(`ALTER TABLE participants ADD COLUMN sub_faction TEXT NOT NULL DEFAULT ''`);
  }
  const listCols = db.prepare(`PRAGMA table_info(lists)`).all() as Array<{ name: string }>;
  if (!listCols.some((c) => c.name === 'sub_faction')) {
    db.exec(`ALTER TABLE lists ADD COLUMN sub_faction TEXT NOT NULL DEFAULT ''`);
  }

  // 11th Edition (Oct 2026): Space Marines & CSM have T5 / W2 / 3+ (migrate existing DBs from T4)
  db.prepare(
    `UPDATE target_archetypes
     SET t = 5, label = 'T5 / W2 / 3+ Space Marines / MEQ (5 Modelle)'
     WHERE id = 'meq_t4' AND t = 4`
  ).run();

  // 11th Edition: Terminators have T6 (migrate existing DBs from T5)
  db.prepare(
    `UPDATE target_archetypes
     SET t = 6, label = 'T6 / W3 / 2+ 4++ Elite Terminator (5 Modelle)'
     WHERE id = 'teq_t5' AND t = 5`
  ).run();

  // Realistic Horde brick size: 20 models (130 pts) so Blast X and Trade-Ratios evaluate Hordes accurately
  db.prepare(
    `UPDATE target_archetypes
     SET models = 20, label = 'T3 / W1 / 5+ Horde (20 Modelle)'
     WHERE id = 'horde_t3' AND models = 10`
  ).run();

  // Fix 40kdc default loadouts that mistakenly picked a "Close Quarters" sub-profile over its "Ranged" profile (e.g. Aggressor Flamestorm Gauntlets with Blast 2)
  const latestSnapRow = db
    .prepare(`SELECT snapshot FROM snapshots_meta ORDER BY imported_at DESC LIMIT 1`)
    .get() as { snapshot: string } | undefined;
  if (latestSnapRow?.snapshot) {
    const cqLoadouts = db
      .prepare(
        `SELECT ul.datasheet_id, ul.unit_size, ul.weapon_line, ul.weapon_line_in_wargear, w.name
         FROM unit_loadouts ul
         JOIN weapons w
           ON w.snapshot = ?
          AND w.datasheet_id = ul.datasheet_id
          AND w.line = ul.weapon_line
          AND w.line_in_wargear = ul.weapon_line_in_wargear
         WHERE ul.source = '40kdc'
           AND w.melee = 0
           AND LOWER(w.name) LIKE '% - close%quarters%'`
      )
      .all(latestSnapRow.snapshot) as Array<{
      datasheet_id: string;
      unit_size: number;
      weapon_line: string;
      weapon_line_in_wargear: string;
      name: string;
    }>;

    const findRangedAlt = db.prepare(
      `SELECT line, line_in_wargear FROM weapons
       WHERE snapshot = ?
         AND datasheet_id = ?
         AND melee = 0
         AND LOWER(name) = LOWER(?)
       LIMIT 1`
    );
    const updLoadout = db.prepare(
      `UPDATE unit_loadouts
       SET weapon_line = ?, weapon_line_in_wargear = ?
       WHERE datasheet_id = ? AND unit_size = ? AND weapon_line = ? AND weapon_line_in_wargear = ? AND source = '40kdc'`
    );
    for (const row of cqLoadouts) {
      const base = row.name.replace(/\s[-–—]\s*close[\s-]*quarters.*$/i, '').trim();
      const ranged = findRangedAlt.get(
        latestSnapRow.snapshot,
        row.datasheet_id,
        `${base} - Ranged`
      ) as { line: string; line_in_wargear: string } | undefined;
      if (ranged) {
        updLoadout.run(
          ranged.line,
          ranged.line_in_wargear,
          row.datasheet_id,
          row.unit_size,
          row.weapon_line,
          row.weapon_line_in_wargear
        );
      }
    }
  }

  // 11th Edition: Dedicated T12 Land Raider, T7 Custodes/DG, T8 Custodes Termi, and T9 War Dog / Armiger archetypes
  const archCount = (db.prepare(`SELECT COUNT(*) AS c FROM target_archetypes`).get() as { c: number }).c;
  if (archCount > 0) {
    const insArch = db.prepare(
      `INSERT OR IGNORE INTO target_archetypes
        (id, label, t, sv, inv, w, fnp, damage_reduction, models, keywords, pts_per_model, weight_manual)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insArch.run(
      'landraider_t12',
      'T12 / W16 / 2+ Schwerer Panzer / Land Raider',
      12,
      2,
      null,
      16,
      null,
      0,
      1,
      JSON.stringify(['Vehicle']),
      240.0,
      5
    );
    insArch.run(
      'elite_t7',
      'T7 / W5 / 2+ 4++ Custodes / Death Guard (3 Modelle)',
      7,
      2,
      4,
      5,
      null,
      0,
      3,
      JSON.stringify(['Infantry']),
      80.0,
      7
    );
    insArch.run(
      'custodes_term_t8',
      'T8 / W6 / 2+ 4++ Custodes Terminatoren (3 Modelle)',
      8,
      2,
      4,
      6,
      null,
      0,
      3,
      JSON.stringify(['Infantry']),
      90.0,
      5
    );
    insArch.run(
      'wardog_t9',
      'T9 / W14 / 3+ 5++ War Dog / Armiger (Knight Spam)',
      9,
      3,
      5,
      14,
      null,
      0,
      1,
      JSON.stringify(['Vehicle']),
      140.0,
      8
    );
    insArch.run(
      'knight_t11',
      'T11 / W26 / 3+ 5++ Großer Knight (Questoris / Abhorrent)',
      11,
      3,
      5,
      26,
      null,
      0,
      1,
      JSON.stringify(['Vehicle', 'Titanic']),
      365.0,
      6
    );
    db.prepare(
      `UPDATE target_archetypes
       SET w = 28, pts_per_model = 400.0, label = 'T12 / W28 / 3+ 5++ Super-Heavy / Dominus Knight'
       WHERE id = 'superheavy_t12' AND w = 22`
    ).run();
  }
}

function inferFnpFromAbilities(abilities: DatasheetAbility[]): number | null {
  let best: number | null = null;
  for (const ab of abilities) {
    if (ab.effect?.timing === 'always' && ab.effect.defFnpOverride) {
      best = best === null ? ab.effect.defFnpOverride : Math.min(best, ab.effect.defFnpOverride);
      continue;
    }
    const name = ab.name.toLowerCase();
    if (name.includes('feel no pain') && !ab.effect) {
      const m = `${ab.name} ${ab.parameter}`.match(/([2-6])\+/);
      if (m) {
        const val = Number(m[1]);
        best = best === null ? val : Math.min(best, val);
      }
    }
  }
  return best;
}

function inferDrFromAbilities(abilities: DatasheetAbility[]): number {
  let dr = 0;
  for (const ab of abilities) {
    if (ab.effect?.timing === 'always' && ab.effect.defDamageReduction) {
      dr = Math.max(dr, ab.effect.defDamageReduction);
    }
  }
  return dr;
}

export function purgeDemoSnapshots(db: Database.Database = getDb()): number {
  const demoSnaps = db
    .prepare(`SELECT snapshot FROM snapshots_meta WHERE is_demo = 1`)
    .all() as Array<{ snapshot: string }>;
  if (demoSnaps.length === 0) return 0;

  const snapTables = [
    'factions',
    'datasheets',
    'models',
    'weapons',
    'weapon_kw',
    'costs',
    'wargear_costs',
    'keywords',
    'abilities',
    'datasheet_leaders',
    'detachments',
    'parse_issues',
    'snapshots_meta',
  ];
  for (const row of demoSnaps) {
    for (const tbl of snapTables) {
      db.prepare(`DELETE FROM ${tbl} WHERE snapshot = ?`).run(row.snapshot);
    }
  }
  // Remove orphaned seeded loadouts that no longer match any datasheet in remaining snapshots
  db.prepare(
    `DELETE FROM unit_loadouts
     WHERE source <> 'manual'
       AND datasheet_id NOT IN (SELECT DISTINCT id FROM datasheets)`
  ).run();

  return demoSnaps.length;
}

export function purgeDemoTournaments(db: Database.Database = getDb()): number {
  const demoEvents = db
    .prepare(`SELECT id FROM events WHERE source = 'demo'`)
    .all() as Array<{ id: string }>;
  if (demoEvents.length === 0) return 0;

  for (const ev of demoEvents) {
    db.prepare(
      `DELETE FROM list_units WHERE list_id IN (SELECT id FROM lists WHERE event_id = ?)`
    ).run(ev.id);
    db.prepare(
      `DELETE FROM list_attachments WHERE list_id IN (SELECT id FROM lists WHERE event_id = ?)`
    ).run(ev.id);
    db.prepare(`DELETE FROM lists WHERE event_id = ?`).run(ev.id);
    db.prepare(`DELETE FROM participants WHERE event_id = ?`).run(ev.id);
    db.prepare(`DELETE FROM games WHERE event_id = ?`).run(ev.id);
    db.prepare(`DELETE FROM events WHERE id = ?`).run(ev.id);
  }
  return demoEvents.length;
}

export function clearAllDemoData(): { removedSnapshots: number; removedEvents: number } {
  const db = getDb();
  let removedSnapshots = 0;
  let removedEvents = 0;
  const tx = db.transaction(() => {
    removedSnapshots = purgeDemoSnapshots(db);
    removedEvents = purgeDemoTournaments(db);
  });
  tx();
  return { removedSnapshots, removedEvents };
}

interface AttachmentLookup {
  resolve: (rawName: string, factionId: string) => { id: string; faction_id: string } | null;
}

function buildAttachmentLookup(db: Database.Database, snapshot: string): AttachmentLookup {
  const dsList = db
    .prepare(`SELECT id, name, faction_id FROM datasheets WHERE snapshot = ?`)
    .all(snapshot) as Array<{ id: string; name: string; faction_id: string }>;
  const dsByFactionLower = new Map<string, { id: string; faction_id: string }>();
  const dsByAnyLower = new Map<string, { id: string; faction_id: string }>();
  const dsById = new Map<string, { id: string; faction_id: string }>();
  for (const d of dsList) {
    dsById.set(d.id, { id: d.id, faction_id: d.faction_id });
    const low = d.name.toLowerCase();
    const fk = `${d.faction_id}|${low}`;
    if (!dsByFactionLower.has(fk)) dsByFactionLower.set(fk, { id: d.id, faction_id: d.faction_id });
    if (!dsByAnyLower.has(low)) dsByAnyLower.set(low, { id: d.id, faction_id: d.faction_id });
  }
  const aliases = db
    .prepare(`SELECT raw_name, datasheet_id FROM name_aliases WHERE datasheet_id IS NOT NULL`)
    .all() as Array<{ raw_name: string; datasheet_id: string }>;
  const aliasMap = new Map(aliases.map((a) => [a.raw_name.toLowerCase(), a.datasheet_id]));

  return {
    resolve(rawName: string, factionId: string) {
      const clean = rawName
        .replace(/\s*\(\d+\s*(?:pts?|points?|punkte)\)\s*$/i, '')
        .replace(/^\d+x?\s+/i, '')
        .trim()
        .toLowerCase();
      if (!clean) return null;
      const direct = dsByFactionLower.get(`${factionId}|${clean}`);
      if (direct) return direct;
      const alId = aliasMap.get(clean);
      if (alId && dsById.has(alId)) return dsById.get(alId)!;
      return dsByAnyLower.get(clean) ?? null;
    },
  };
}

/**
 * Parses 11th-Edition Attached Unit blocks from raw tournament army list text
 * (EN "Attached Unit N", DE "Angeschlossene Einheit N", and ListForge "Leader + Bodyguard (pts)").
 */
export function extractListAttachments(
  listId: string,
  rawText: string,
  factionId: string,
  lookup: AttachmentLookup
): ListAttachment[] {
  if (!rawText || rawText.length < 40) return [];
  const lines = rawText.replace(/\u00a0/g, ' ').split(/\r?\n/);
  const unitLineRe =
    /^(?:[•*\-]\s*)?(\d+x?\s+)?([A-Za-z0-9ÄÖÜäöüß’'‘\-\u2010-\u2015&,.\s]+?)\s*(?:\(|\[)[\d.,]+\s*(?:pts?|points?|punkte?)(?:\)|\])/i;

  const results: ListAttachment[] = [];
  let inGroup = false;
  let currentGroup: Array<{ id: string; role: 'leader' | 'support' | 'bodyguard' | '' }> = [];
  let lastUnit: { id: string; role: 'leader' | 'support' | 'bodyguard' | '' } | null = null;
  let lastTopLevelUnitId: string | null = null;

  const flushGroup = () => {
    if (currentGroup.length >= 2) {
      const bgs = currentGroup.filter((x) => x.role === 'bodyguard');
      const lds = currentGroup.filter((x) => x.role === 'leader' || x.role === 'support');
      for (const bg of bgs) {
        for (const ld of lds) {
          if (bg.id !== ld.id) {
            results.push({
              list_id: listId,
              bodyguard_id: bg.id,
              leader_id: ld.id,
              role: ld.role === 'support' ? 'support' : 'leader',
            });
          }
        }
      }
    }
    currentGroup = [];
    lastUnit = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^(?:attached\s+unit|angeschlossene\s+einheit)\s+\d+/i.test(line)) {
      flushGroup();
      inGroup = true;
      continue;
    }

    const upper = line.replace(/[^A-ZÄÖÜß\s]/g, '').trim();
    if (
      upper === 'CHARACTER' ||
      upper === 'CHARACTERS' ||
      upper === 'CHARAKTERMODELLE' ||
      upper === 'BATTLELINE' ||
      upper === 'LINIENTRUPPEN' ||
      upper === 'DEDICATED TRANSPORTS' ||
      upper === 'ANGESCHLOSSENE TRANSPORTFAHRZEUGE' ||
      upper === 'OTHER DATASHEETS' ||
      upper === 'ANDERE DATENBLÄTTER' ||
      upper === 'WEITERE DATENBLÄTTER' ||
      upper === 'EPIC HEROES' ||
      upper === 'EPISCHE HELDEN' ||
      upper === 'ALLIED UNITS' ||
      upper === 'VERBÜNDETE EINHEITEN' ||
      upper === 'FORTIFICATIONS' ||
      upper === 'BEFESTIGUNGEN'
    ) {
      flushGroup();
      inGroup = false;
      lastTopLevelUnitId = null;
      continue;
    }

    // Compact ListForge '+' format: "Commander Farsight + Crisis Sunforge Battlesuits (195 pts)"
    if (line.includes(' + ') && /\([\d.,]+\s*(?:pts?|points?|punkte?)\)/i.test(line)) {
      const stripped = line.replace(/\s*\([\d.,]+\s*(?:pts?|points?|punkte?)\).*$/i, '').trim();
      const parts = stripped.split(/\s+\+\s+/);
      if (parts.length >= 2) {
        const resolved = parts
          .map((p) => lookup.resolve(p, factionId))
          .filter((x): x is { id: string; faction_id: string } => Boolean(x));
        if (resolved.length >= 2) {
          const bg = resolved[resolved.length - 1];
          for (let i = 0; i < resolved.length - 1; i++) {
            if (resolved[i].id !== bg.id) {
              results.push({
                list_id: listId,
                bodyguard_id: bg.id,
                leader_id: resolved[i].id,
                role: i === 0 ? 'leader' : 'support',
              });
            }
          }
        }
      }
      continue;
    }

    // NewRecruit explicit Leading bullet: "  • Leading: Tyrant Guard[2]"
    const leadingMatch = line.match(/^[•◦▪▫\-*]?\s*(?:leading|führt\s+an)\s*:\s*(.+)$/i);
    if (leadingMatch && lastTopLevelUnitId) {
      const bgName = leadingMatch[1].replace(/\[\d+\]\s*$/, '').replace(/\(\d+[^)]*\)\s*$/, '').trim();
      const bgDs = lookup.resolve(bgName, factionId);
      if (bgDs && bgDs.id !== lastTopLevelUnitId) {
        results.push({
          list_id: listId,
          bodyguard_id: bgDs.id,
          leader_id: lastTopLevelUnitId,
          role: 'leader',
        });
      }
      continue;
    }

    if (!inGroup) {
      if (!/^\s{2,}/.test(rawLine) && !/^[•◦▪▫\-*]\s/.test(line)) {
        const mTop = line.match(unitLineRe);
        if (mTop) {
          const dsTop = lookup.resolve(mTop[2], factionId);
          lastTopLevelUnitId = dsTop ? dsTop.id : null;
        }
      }
      continue;
    }

    const roleMatch = line.match(/(?:attached\s+as|angeschlossen\s+als)\s*:\s*(.+)/i);
    if (roleMatch && lastUnit) {
      const rTxt = roleMatch[1].toLowerCase();
      if (rTxt.includes('bodyguard') || rTxt.includes('leibwächter')) lastUnit.role = 'bodyguard';
      else if (rTxt.includes('support') || rTxt.includes('unterstützung')) lastUnit.role = 'support';
      else if (rTxt.includes('leader') || rTxt.includes('anführer')) lastUnit.role = 'leader';
      continue;
    }

    if (!/^\s{2,}/.test(rawLine) && !/^[•◦▪▫\-*]\s/.test(line)) {
      const m = line.match(unitLineRe);
      if (m) {
        const ds = lookup.resolve(m[2], factionId);
        if (ds) {
          lastUnit = { id: ds.id, role: '' };
          currentGroup.push(lastUnit);
        }
      }
    }
  }
  flushGroup();

  return results;
}

export function syncListAttachmentsForLists(
  listItems: Array<{ id: string; rawText: string; factionId: string }>,
  snapshot: string,
  db: Database.Database = getDb()
): number {
  if (listItems.length === 0 || !snapshot) return 0;
  const lookup = buildAttachmentLookup(db, snapshot);
  const delStmt = db.prepare(`DELETE FROM list_attachments WHERE list_id = ?`);
  const insStmt = db.prepare(
    `INSERT INTO list_attachments (list_id, bodyguard_id, leader_id, role) VALUES (?, ?, ?, ?)`
  );
  let inserted = 0;
  const tx = db.transaction(() => {
    for (const item of listItems) {
      delStmt.run(item.id);
      const pairs = extractListAttachments(item.id, item.rawText, item.factionId, lookup);
      for (const p of pairs) {
        insStmt.run(p.list_id, p.bodyguard_id, p.leader_id, p.role);
        inserted += 1;
      }
    }
  });
  tx();
  return inserted;
}

export function backfillListAttachmentsIfEmpty(
  snapshot: string,
  db: Database.Database = getDb()
): number {
  if (!snapshot) return 0;
  const existing = (db.prepare(`SELECT COUNT(*) AS c FROM list_attachments`).get() as { c: number })
    .c;
  if (existing > 0) return existing;
  const rows = db
    .prepare(`SELECT id, raw_text, faction_id FROM lists WHERE length(raw_text) > 50`)
    .all() as Array<{ id: string; raw_text: string; faction_id: string }>;
  if (rows.length === 0) return 0;
  return syncListAttachmentsForLists(
    rows.map((r) => ({ id: r.id, rawText: r.raw_text, factionId: r.faction_id })),
    snapshot,
    db
  );
}

export function getBootstrapPayload(requestedSnapshot?: string): BootstrapPayload {
  const db = getDb();

  const snapshotRows = db
    .prepare(
      `SELECT sm.snapshot, sm.source, sm.is_demo, sm.imported_at,
        (SELECT COUNT(*) FROM datasheets d WHERE d.snapshot = sm.snapshot) AS ds_cnt,
        (SELECT COUNT(*) FROM weapons w WHERE w.snapshot = sm.snapshot) AS w_cnt,
        (SELECT COUNT(*) FROM parse_issues pi WHERE pi.snapshot = sm.snapshot) AS pi_cnt
      FROM snapshots_meta sm
      ORDER BY sm.is_demo ASC, sm.snapshot DESC`
    )
    .all() as Array<{
    snapshot: string;
    source: string;
    is_demo: number;
    imported_at: string;
    ds_cnt: number;
    w_cnt: number;
    pi_cnt: number;
  }>;

  const snapshots: SnapshotInfo[] = snapshotRows.map((r) => ({
    snapshot: r.snapshot,
    source: r.source,
    isDemo: Boolean(r.is_demo),
    datasheetsCount: r.ds_cnt,
    weaponsCount: r.w_cnt,
    parseIssuesCount: r.pi_cnt,
    importedAt: r.imported_at,
  }));

  const activeSnapshot =
    (requestedSnapshot && snapshots.some((s) => s.snapshot === requestedSnapshot)
      ? requestedSnapshot
      : snapshots[0]?.snapshot) ?? '';

  const factions = db
    .prepare(`SELECT snapshot, id, name FROM factions WHERE snapshot = ? ORDER BY name`)
    .all(activeSnapshot) as Faction[];

  const factionNameMap = new Map(factions.map((f) => [f.id, f.name]));

  const detachments = db
    .prepare(
      `SELECT snapshot, id, faction_id, name, type, force_disposition FROM detachments WHERE snapshot = ? ORDER BY name`
    )
    .all(activeSnapshot) as Detachment[];

  const dsRows = db
    .prepare(
      `SELECT snapshot, id, name, faction_id, role, virtual, link FROM datasheets WHERE snapshot = ? ORDER BY name`
    )
    .all(activeSnapshot) as Array<{
    snapshot: string;
    id: string;
    name: string;
    faction_id: string;
    role: string;
    virtual: string;
    link: string;
  }>;

  const modelRows = db
    .prepare(`SELECT * FROM models WHERE snapshot = ?`)
    .all(activeSnapshot) as Array<
    Omit<DatasheetModel, 'inv_conditional' | 'inv_ranged' | 'inv_melee'> & {
      inv_ranged: number | null;
      inv_melee: number | null;
      inv_conditional: number;
    }
  >;

  const weaponRows = db
    .prepare(`SELECT * FROM weapons WHERE snapshot = ?`)
    .all(activeSnapshot) as Array<{
    snapshot: string;
    datasheet_id: string;
    line: string;
    line_in_wargear: string;
    name: string;
    melee: number;
    range_in: number;
    bs_ws: number | null;
    s: number;
    ap: number;
    a_mean: number;
    a_min: number;
    a_max: number;
    a_dist: string;
    a_raw: string;
    d_mean: number;
    d_min: number;
    d_max: number;
    d_dist: string;
    d_raw: string;
  }>;

  const wkwRows = db
    .prepare(`SELECT * FROM weapon_kw WHERE snapshot = ?`)
    .all(activeSnapshot) as Array<{
    datasheet_id: string;
    line: string;
    line_in_wargear: string;
    kw: string;
    arg: string | null;
    num: number | null;
  }>;

  const costRows = db
    .prepare(`SELECT * FROM costs WHERE snapshot = ? ORDER BY models ASC`)
    .all(activeSnapshot) as DatasheetCost[];

  const wargearCostRows = db
    .prepare(`SELECT datasheet_id, name, pts FROM wargear_costs WHERE snapshot = ? ORDER BY name ASC`)
    .all(activeSnapshot) as Array<{ datasheet_id: string; name: string; pts: number }>;

  const kwRows = db
    .prepare(`SELECT datasheet_id, keyword, is_faction_keyword FROM keywords WHERE snapshot = ?`)
    .all(activeSnapshot) as Array<{
    datasheet_id: string;
    keyword: string;
    is_faction_keyword: string;
  }>;

  const abilityRows = db
    .prepare(`SELECT snapshot, datasheet_id, line, model, name, type, parameter, effect_json FROM abilities WHERE snapshot = ?`)
    .all(activeSnapshot) as Array<Omit<DatasheetAbility, 'effect'> & { effect_json?: string }>;

  const leaderRows = db
    .prepare(`SELECT leader_id, attached_id FROM datasheet_leaders WHERE snapshot = ?`)
    .all(activeSnapshot) as Array<{ leader_id: string; attached_id: string }>;

  const loadoutRows = db
    .prepare(`SELECT * FROM unit_loadouts`)
    .all() as UnitLoadoutEntry[];

  const variantRows = db
    .prepare(`SELECT id, datasheet_id, unit_size, label, pts_override, leader_id, entries_json FROM unit_variants ORDER BY created_at ASC`)
    .all() as Array<{
    id: string;
    datasheet_id: string;
    unit_size: number;
    label: string;
    pts_override: number | null;
    leader_id: string | null;
    entries_json: string;
  }>;

  const defOverrideRows = db
    .prepare(`SELECT * FROM defense_overrides`)
    .all() as DefenseOverride[];

  const defOverrideMap = new Map(defOverrideRows.map((d) => [d.datasheet_id, d]));

  // Group child rows by datasheet_id
  const modelsByDs = new Map<string, DatasheetModel[]>();
  for (const m of modelRows) {
    const arr = modelsByDs.get(m.datasheet_id) ?? [];
    arr.push({
      ...m,
      inv_ranged: m.inv_ranged ?? null,
      inv_melee: m.inv_melee ?? null,
      inv_conditional: Boolean(m.inv_conditional),
    });
    modelsByDs.set(m.datasheet_id, arr);
  }

  const wkwByKey = new Map<string, Array<{ kw: string; arg: string | null; num: number | null }>>();
  for (const k of wkwRows) {
    const key = `${k.datasheet_id}|${k.line}|${k.line_in_wargear}`;
    const arr = wkwByKey.get(key) ?? [];
    arr.push({ kw: k.kw, arg: k.arg, num: k.num });
    wkwByKey.set(key, arr);
  }

  const weaponsByDs = new Map<string, DatasheetWeapon[]>();
  for (const w of weaponRows) {
    const arr = weaponsByDs.get(w.datasheet_id) ?? [];
    const key = `${w.datasheet_id}|${w.line}|${w.line_in_wargear}`;
    arr.push({
      snapshot: w.snapshot,
      datasheet_id: w.datasheet_id,
      line: w.line,
      line_in_wargear: w.line_in_wargear,
      name: w.name,
      melee: Boolean(w.melee),
      range_in: w.range_in,
      bs_ws: w.bs_ws,
      s: w.s,
      ap: w.ap,
      a_mean: w.a_mean,
      a_min: w.a_min,
      a_max: w.a_max,
      a_dist: JSON.parse(w.a_dist),
      a_raw: w.a_raw || String(w.a_mean),
      d_mean: w.d_mean,
      d_min: w.d_min,
      d_max: w.d_max,
      d_dist: JSON.parse(w.d_dist),
      d_raw: w.d_raw || String(w.d_mean),
      keywords: wkwByKey.get(key) ?? [],
    });
    weaponsByDs.set(w.datasheet_id, arr);
  }

  const costsByDs = new Map<string, DatasheetCost[]>();
  for (const c of costRows) {
    const arr = costsByDs.get(c.datasheet_id) ?? [];
    arr.push(c);
    costsByDs.set(c.datasheet_id, arr);
  }

  const wargearCostsByDs = new Map<string, Array<{ name: string; pts: number }>>();
  for (const wc of wargearCostRows) {
    const arr = wargearCostsByDs.get(wc.datasheet_id) ?? [];
    arr.push({ name: wc.name, pts: wc.pts });
    wargearCostsByDs.set(wc.datasheet_id, arr);
  }

  const kwsByDs = new Map<string, string[]>();
  const factionKwsByDs = new Map<string, string[]>();
  for (const k of kwRows) {
    const arr = kwsByDs.get(k.datasheet_id) ?? [];
    if (!arr.includes(k.keyword)) arr.push(k.keyword);
    kwsByDs.set(k.datasheet_id, arr);

    if (String(k.is_faction_keyword).toLowerCase() === 'true' || k.is_faction_keyword === '1') {
      const farr = factionKwsByDs.get(k.datasheet_id) ?? [];
      if (!farr.includes(k.keyword)) farr.push(k.keyword);
      factionKwsByDs.set(k.datasheet_id, farr);
    }
  }

  const absByDs = new Map<string, DatasheetAbility[]>();
  for (const a of abilityRows) {
    let effect: AbilityEffect | null = null;
    if (a.effect_json) {
      try {
        effect = JSON.parse(a.effect_json) as AbilityEffect;
      } catch {
        effect = null;
      }
    }
    const arr = absByDs.get(a.datasheet_id) ?? [];
    arr.push({
      snapshot: a.snapshot,
      datasheet_id: a.datasheet_id,
      line: a.line,
      model: a.model,
      name: a.name,
      type: a.type,
      parameter: a.parameter,
      effect,
    });
    absByDs.set(a.datasheet_id, arr);
  }

  const leadersForBodyguard = new Map<string, string[]>();
  const bodyguardsForLeader = new Map<string, string[]>();
  for (const lr of leaderRows) {
    const lArr = leadersForBodyguard.get(lr.attached_id) ?? [];
    if (!lArr.includes(lr.leader_id)) lArr.push(lr.leader_id);
    leadersForBodyguard.set(lr.attached_id, lArr);

    const bArr = bodyguardsForLeader.get(lr.leader_id) ?? [];
    if (!bArr.includes(lr.attached_id)) bArr.push(lr.attached_id);
    bodyguardsForLeader.set(lr.leader_id, bArr);
  }

  const loadoutsByDs = new Map<string, UnitLoadoutEntry[]>();
  for (const l of loadoutRows) {
    const arr = loadoutsByDs.get(l.datasheet_id) ?? [];
    arr.push(l);
    loadoutsByDs.set(l.datasheet_id, arr);
  }

  const variantsByDs = new Map<string, UnitVariant[]>();
  for (const v of variantRows) {
    let entries: UnitVariant['entries'] = [];
    try {
      entries = JSON.parse(v.entries_json);
    } catch {
      entries = [];
    }
    const arr = variantsByDs.get(v.datasheet_id) ?? [];
    arr.push({
      id: v.id,
      datasheet_id: v.datasheet_id,
      unit_size: v.unit_size,
      label: v.label,
      pts_override: v.pts_override,
      leader_id: v.leader_id ?? null,
      entries,
    });
    variantsByDs.set(v.datasheet_id, arr);
  }

  const dsOverrideRows = db
    .prepare(`SELECT datasheet_id, override_json, updated_at FROM datasheet_overrides`)
    .all() as Array<{ datasheet_id: string; override_json: string; updated_at: string }>;
  const dsOverrideMap = new Map<string, DatasheetOverride>();
  for (const row of dsOverrideRows) {
    try {
      const parsed = sanitizeDatasheetOverride({
        ...JSON.parse(row.override_json),
        datasheet_id: row.datasheet_id,
        updated_at: row.updated_at,
      });
      if (parsed) dsOverrideMap.set(row.datasheet_id, parsed);
    } catch {
      // Ignore malformed override JSON
    }
  }

  const datasheets: DatasheetFull[] = dsRows.map((d) => {
    const abs = absByDs.get(d.id) ?? [];
    const base: DatasheetFull = {
      ...d,
      faction_name: factionNameMap.get(d.faction_id) ?? d.faction_id,
      models: modelsByDs.get(d.id) ?? [],
      weapons: weaponsByDs.get(d.id) ?? [],
      costs: costsByDs.get(d.id) ?? [],
      wargearCosts: wargearCostsByDs.get(d.id) ?? [],
      keywords: kwsByDs.get(d.id) ?? [],
      factionKeywords: factionKwsByDs.get(d.id) ?? [],
      abilities: abs,
      leaderIds: leadersForBodyguard.get(d.id) ?? [],
      ledDatasheetIds: bodyguardsForLeader.get(d.id) ?? [],
      loadouts: loadoutsByDs.get(d.id) ?? [],
      variants: variantsByDs.get(d.id) ?? [],
      defenseOverride: defOverrideMap.get(d.id) ?? null,
      inferredFnp: inferFnpFromAbilities(abs),
      inferredDr: inferDrFromAbilities(abs),
      hasManualOverride: false,
      manualOverride: null,
    };
    const manualOv = dsOverrideMap.get(d.id);
    return manualOv ? applyDatasheetOverride(base, manualOv) : base;
  });

  const archetypesRaw = db
    .prepare(`SELECT * FROM target_archetypes ORDER BY t ASC, w ASC`)
    .all() as Array<Omit<TargetArchetype, 'keywords'> & { keywords: string }>;
  const archetypes: TargetArchetype[] = archetypesRaw.map((a) => ({
    ...a,
    keywords: JSON.parse(a.keywords),
  }));

  const parseIssues = db
    .prepare(`SELECT * FROM parse_issues WHERE snapshot = ? ORDER BY id DESC LIMIT 200`)
    .all(activeSnapshot) as ParseIssue[];

  const nameAliasesRaw = db
    .prepare(`SELECT * FROM name_aliases ORDER BY confirmed ASC, match_score DESC`)
    .all() as Array<Omit<NameAlias, 'confirmed'> & { confirmed: number }>;
  const nameAliases: NameAlias[] = nameAliasesRaw.map((a) => ({
    ...a,
    confirmed: Boolean(a.confirmed),
  }));

  const eventsRaw = db
    .prepare(`SELECT * FROM events ORDER BY start_date DESC`)
    .all() as Array<Omit<TournamentEvent, 'concluded'> & { concluded: number }>;
  const hasRealEvents = eventsRaw.some((e) => e.source !== 'demo');
  const events: TournamentEvent[] = eventsRaw
    .filter((e) => !hasRealEvents || e.source !== 'demo')
    .map((e) => ({
      ...e,
      concluded: Boolean(e.concluded),
    }));
  const activeEventIds = new Set(events.map((e) => e.id));

  const participantsRaw = db
    .prepare(`SELECT * FROM participants`)
    .all() as Array<
    Omit<TournamentParticipant, 'top_cut' | 'dropped'> & { top_cut: number; dropped: number }
  >;
  const participants: TournamentParticipant[] = participantsRaw
    .filter((p) => activeEventIds.has(p.event_id))
    .map((p) => ({
      ...p,
      top_cut: Boolean(p.top_cut),
      dropped: Boolean(p.dropped),
    }));

  const listsRaw = db.prepare(`SELECT * FROM lists`).all() as Array<
    Omit<ArmyList, 'disposition'> & { disposition: string }
  >;
  const lists: ArmyList[] = listsRaw
    .filter((l) => activeEventIds.has(l.event_id))
    .map((l) => ({
      ...l,
      raw_text: '',
      disposition: (l.disposition as ForceDisposition | '') || '',
    }));
  const activeListIds = new Set(lists.map((l) => l.id));

  const listUnitsRaw = db.prepare(`SELECT * FROM list_units`).all() as Array<
    Omit<ListUnit, 'wargear' | 'is_warlord'> & { wargear: string; is_warlord: number }
  >;
  const listUnits: ListUnit[] = listUnitsRaw
    .filter((lu) => activeListIds.has(lu.list_id))
    .map((lu) => ({
      ...lu,
      wargear: JSON.parse(lu.wargear || '{}'),
      is_warlord: Boolean(lu.is_warlord),
    }));

  if (activeSnapshot && lists.length > 0) {
    backfillListAttachmentsIfEmpty(activeSnapshot, db);
  }

  const listAttachmentsRaw = db.prepare(`SELECT * FROM list_attachments`).all() as Array<{
    list_id: string;
    bodyguard_id: string;
    leader_id: string;
    role: string;
  }>;
  const listAttachments: ListAttachment[] = listAttachmentsRaw
    .filter((la) => activeListIds.has(la.list_id))
    .map((la) => ({
      list_id: la.list_id,
      bodyguard_id: la.bodyguard_id,
      leader_id: la.leader_id,
      role: la.role === 'support' ? 'support' : 'leader',
    }));

  const games = (db.prepare(`SELECT * FROM games`).all() as TournamentGame[]).filter((g) =>
    activeEventIds.has(g.event_id)
  );

  // Compute point change markers across consecutive snapshots (never mixing demo and real snapshots)
  const pointChanges: PointChangeMarker[] = [];
  const activeSnapMeta = snapshots.find((s) => s.snapshot === activeSnapshot);
  const comparableSnaps = snapshots
    .filter((s) => !activeSnapMeta || s.isDemo === activeSnapMeta.isDemo)
    .sort((a, b) => a.snapshot.localeCompare(b.snapshot));
  if (comparableSnaps.length >= 2) {
    for (let i = 1; i < comparableSnaps.length; i++) {
      const prevSnap = comparableSnaps[i - 1].snapshot;
      const currSnap = comparableSnaps[i].snapshot;
      const diffs = db
        .prepare(
          `SELECT c2.datasheet_id, d2.name AS datasheet_name, c1.pts AS old_pts, c2.pts AS new_pts
           FROM costs c2
           JOIN costs c1 ON c1.datasheet_id = c2.datasheet_id AND c1.models = c2.models AND c1.snapshot = ?
           JOIN datasheets d2 ON d2.id = c2.datasheet_id AND d2.snapshot = c2.snapshot
           WHERE c2.snapshot = ? AND c1.pts <> c2.pts
           GROUP BY c2.datasheet_id`
        )
        .all(prevSnap, currSnap) as Array<{
        datasheet_id: string;
        datasheet_name: string;
        old_pts: number;
        new_pts: number;
      }>;
      const dateMatch = currSnap.match(/\d{4}-\d{2}-\d{2}/);
      const date = dateMatch ? dateMatch[0] : currSnap.slice(0, 10);
      for (const diff of diffs) {
        pointChanges.push({
          snapshot: currSnap,
          date,
          datasheet_id: diff.datasheet_id,
          datasheet_name: diff.datasheet_name,
          old_pts: diff.old_pts,
          new_pts: diff.new_pts,
        });
      }
    }
  }

  const lastHeraldRow = db
    .prepare(`SELECT MAX(fetched_at) AS ts FROM events WHERE source = 'herald'`)
    .get() as { ts: string | null };

  const lastWahaRow = db
    .prepare(`SELECT MAX(imported_at) AS ts FROM snapshots_meta WHERE source LIKE '%wahapedia%'`)
    .get() as { ts: string | null };

  const buffRulesRaw = db
    .prepare(
      `SELECT * FROM buff_rules WHERE snapshot = ? ORDER BY faction_id ASC, source_type ASC, detachment ASC, name ASC`
    )
    .all(activeSnapshot) as Array<{
    snapshot: string;
    id: string;
    source_type: StructuredBuffRule['sourceType'];
    faction_id: string;
    detachment: string;
    detachment_id: string;
    name: string;
    cost_label: string;
    cp_cost: number | null;
    pts_cost: number | null;
    category: StructuredBuffRule['category'];
    buff_summary: string;
    buff_bullets_json: string;
    phase: string;
    timing: string;
    unit_restriction_json: string;
    target_restriction: string;
    other_conditions_json: string;
    math_buffs_json: string;
  }>;

  const buffRules: StructuredBuffRule[] = buffRulesRaw.map((r) => ({
    id: r.id,
    snapshot: r.snapshot,
    sourceType: r.source_type,
    faction_id: r.faction_id,
    detachment: r.detachment,
    detachment_id: r.detachment_id,
    name: r.name,
    costLabel: r.cost_label,
    cpCost: r.cp_cost,
    ptsCost: r.pts_cost,
    category: r.category,
    buffSummary: r.buff_summary,
    buffBullets: JSON.parse(r.buff_bullets_json || '[]'),
    phase: r.phase,
    timing: r.timing,
    unitRestriction: JSON.parse(
      r.unit_restriction_json ||
        '{"requiredAll":[],"requiredAnyOf":[],"excluded":[],"label":"Beliebige Einheit"}'
    ),
    targetRestriction: r.target_restriction || '—',
    otherConditions: JSON.parse(r.other_conditions_json || '[]'),
    mathBuffs: r.math_buffs_json ? JSON.parse(r.math_buffs_json) : null,
  }));

  return {
    activeSnapshot,
    snapshots,
    factions,
    detachments,
    datasheets,
    buffRules,
    archetypes,
    parseIssues,
    nameAliases,
    events,
    participants,
    lists,
    listUnits,
    listAttachments,
    games,
    pointChanges,
    metaStatus: {
      heraldConfigured: Boolean(process.env.HERALD_USER && process.env.HERALD_PASS),
      lastHeraldSync: lastHeraldRow?.ts ?? null,
      lastWahapediaSync: lastWahaRow?.ts ?? null,
      totalEvents: events.length,
      totalLists: lists.length,
      totalGames: games.length,
    },
  };
}

export function getSanitizedListText(listId: string): string | null {
  const db = getDb();
  const row = db.prepare(`SELECT raw_text FROM lists WHERE id = ?`).get(listId) as
    | { raw_text: string }
    | undefined;
  if (!row) return null;
  return sanitizeArmyListText(row.raw_text || '');
}

export function getAllSanitizedListTexts(): Record<string, string> {
  const db = getDb();
  const hasRealEvents = Boolean(
    db.prepare(`SELECT 1 FROM events WHERE source <> 'demo' LIMIT 1`).get()
  );
  const rows = (
    hasRealEvents
      ? db
          .prepare(
            `SELECT l.id, l.raw_text
             FROM lists l
             JOIN events e ON e.id = l.event_id
             WHERE e.source <> 'demo' AND length(l.raw_text) > 0`
          )
          .all()
      : db.prepare(`SELECT id, raw_text FROM lists WHERE length(raw_text) > 0`).all()
  ) as Array<{ id: string; raw_text: string }>;

  const result: Record<string, string> = {};
  for (const r of rows) {
    const clean = sanitizeArmyListText(r.raw_text);
    if (clean) result[r.id] = clean;
  }
  return result;
}

export function saveDatasheetOverride(ov: DatasheetOverride): void {
  const db = getDb();
  const updatedAt = ov.updated_at || new Date().toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO datasheet_overrides (datasheet_id, override_json, updated_at)
     VALUES (?, ?, ?)`
  ).run(ov.datasheet_id, JSON.stringify({ ...ov, updated_at: updatedAt }), updatedAt);
}

export function deleteDatasheetOverride(datasheetId: string): void {
  const db = getDb();
  db.prepare(`DELETE FROM datasheet_overrides WHERE datasheet_id = ?`).run(datasheetId);
}


