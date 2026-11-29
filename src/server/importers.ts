import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { parseDiceExpr } from '../engine/dice';
import { FORCE_DISPOSITIONS, ForceDisposition } from '../engine/rules';
import {
  ensureDataDirs,
  getDb,
  purgeDemoSnapshots,
  purgeDemoTournaments,
  RAW_HERALD_DIR,
  RAW_WAHA_DIR,
} from './db';

const ALLOWED_WAHA_HOST = 'wahapedia.ru';
const ALLOWED_HERALD_HOST = 'api.tabletop-herald.com';

const KNOWN_WEAPON_KEYWORDS = new Set([
  'anti',
  'assault',
  'blast',
  'cleave',
  'close-quarters',
  'conversion',
  'pistol',
  'devastating wounds',
  'extra attacks',
  'hazardous',
  'heavy',
  'ignores cover',
  'indirect fire',
  'lance',
  'lethal hits',
  'melta',
  'one shot',
  'precision',
  'psychic',
  'rapid fire',
  'sustained hits',
  'torrent',
  'twin-linked',
]);

// =============================================================================
// 1. WAHAPEDIA IMPORTER (Live fetch + Manual CSV upload + Rebuild from raw)
// =============================================================================

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function parsePipeCsv(raw: string): Array<Record<string, string>> {
  const clean = raw.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split('|').map((h) => h.trim());
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('|');
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      if (headers[j]) {
        row[headers[j]] = (cols[j] ?? '').trim();
      }
    }
    rows.push(row);
  }
  return rows;
}

function parsePlusNumber(raw: string): number | null {
  const m = String(raw ?? '').match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

function parseWeaponKeywords(
  htmlDesc: string,
  snapshot: string,
  datasheetId: string,
  line: string,
  sub: string,
  issues: Array<{ snapshot: string; kind: string; datasheet_id: string; line: string; sub: string; detail: string }>
): Array<{ kw: string; arg: string | null; num: number | null }> {
  const text = stripHtml(htmlDesc);
  if (!text || text === '-') return [];
  const tokens = text
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  const out: Array<{ kw: string; arg: string | null; num: number | null }> = [];
  for (const tok of tokens) {
    const lower = tok.toLowerCase();

    // Anti-X N+ (including 11th Ed compound/negated targets like "ANTI-MONSTER/VEHICLE 4+", "ANTI-non-MONSTER/VEHICLE 2+")
    const antiMatch = tok.match(/^anti-([a-z0-9\s/-]+?)\s+(\d+)\+$/i);
    if (antiMatch) {
      out.push({ kw: 'Anti', arg: antiMatch[1].trim(), num: Number(antiMatch[2]) });
      continue;
    }

    // 11th Ed conditional Lethal Hits / Devastating Wounds (e.g. "LETHAL HITS: non-MONSTER/VEHICLE")
    const condSimpleMatch = tok.match(/^(lethal hits|devastating wounds)\s*:\s*(.+)$/i);
    if (condSimpleMatch) {
      const kwName = condSimpleMatch[1].toLowerCase() === 'lethal hits' ? 'Lethal Hits' : 'Devastating Wounds';
      out.push({ kw: kwName, arg: condSimpleMatch[2].trim(), num: null });
      continue;
    }

    // 11th Ed conditional Sustained Hits (e.g. "SUSTAINED HITS 2: non-MONSTER/VEHICLE")
    const condSustainedMatch = tok.match(/^sustained hits\s+([a-z0-9+]+)\s*:\s*(.+)$/i);
    if (condSustainedMatch) {
      const rawVal = condSustainedMatch[1].toUpperCase();
      const cond = condSustainedMatch[2].trim();
      const numVal = /^\d+$/.test(rawVal) ? Number(rawVal) : null;
      out.push({ kw: 'Sustained Hits', arg: `${rawVal}|${cond}`, num: numVal });
      continue;
    }

    // Blast X, Cleave X, Rapid Fire X, Melta X, Sustained Hits X / D3
    const paramMatch = lower.match(
      /^(blast|cleave|rapid fire|melta|sustained hits)(?:\s+([a-z0-9+]+))?$/i
    );
    if (paramMatch) {
      const kwName = paramMatch[1];
      const rawArg = paramMatch[2] ?? '1';
      const numVal = /^\d+$/.test(rawArg) ? Number(rawArg) : null;
      out.push({ kw: kwName, arg: rawArg.toUpperCase(), num: numVal });
      continue;
    }

    // Close-Quarters / Pistol alias (11th Ed)
    if (lower === 'pistol' || lower === 'close-quarters') {
      out.push({ kw: 'Close-Quarters', arg: null, num: null });
      continue;
    }

    if (KNOWN_WEAPON_KEYWORDS.has(lower)) {
      out.push({ kw: tok, arg: null, num: null });
    } else {
      issues.push({
        snapshot,
        kind: 'unknown_keyword',
        datasheet_id: datasheetId,
        line,
        sub,
        detail: `Unbekanntes Waffen-Keyword: "${tok}"`,
      });
    }
  }
  return out;
}

function sanitizeSnapshotName(input: string): string {
  const cleaned = input.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 40);
  return cleaned || new Date().toISOString().slice(0, 10);
}

function resolveConfinedPath(baseDir: string, subPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, subPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('Ungültiger Pfad außerhalb des Rohdaten-Verzeichnisses.');
  }
  return resolvedTarget;
}

export function ingestWahapediaFiles(
  files: Record<string, string>,
  requestedSnapshot?: string,
  sourceLabel = 'wahapedia-csv'
): {
  snapshot: string;
  factions: number;
  datasheets: number;
  weapons: number;
  parseIssues: number;
  issueRatePct: number;
} {
  ensureDataDirs();

  let snapName = requestedSnapshot || '';
  if (!snapName && files['Last_update.csv']) {
    const rows = parsePipeCsv(files['Last_update.csv']);
    const ts = rows[0]?.last_update || Object.values(rows[0] ?? {})[0] || '';
    const dateMatch = ts.match(/\d{4}-\d{2}-\d{2}/);
    if (dateMatch) snapName = dateMatch[0];
  }
  snapName = sanitizeSnapshotName(snapName || new Date().toISOString().slice(0, 10));

  // Save untouched raw CSVs under data/raw/wahapedia/<snapshot>/
  const snapDir = resolveConfinedPath(RAW_WAHA_DIR, snapName);
  fs.mkdirSync(snapDir, { recursive: true });
  for (const [fname, content] of Object.entries(files)) {
    const safeName = path.basename(fname);
    if (!safeName.endsWith('.csv')) continue;
    const targetFile = resolveConfinedPath(snapDir, safeName);
    fs.writeFileSync(targetFile, content, 'utf8');
  }

  return rebuildWahapediaFromRaw(snapName, sourceLabel);
}

export function rebuildWahapediaFromRaw(
  snapshotName: string,
  sourceLabel = 'wahapedia-rebuild'
): {
  snapshot: string;
  factions: number;
  datasheets: number;
  weapons: number;
  parseIssues: number;
  issueRatePct: number;
} {
  const safeSnap = sanitizeSnapshotName(snapshotName);
  const snapDir = resolveConfinedPath(RAW_WAHA_DIR, safeSnap);
  if (!fs.existsSync(snapDir)) {
    throw new Error(`Kein Rohdaten-Ordner für Snapshot "${safeSnap}" gefunden.`);
  }

  const readCsv = (name: string) => {
    const f = resolveConfinedPath(snapDir, name);
    return fs.existsSync(f) ? parsePipeCsv(fs.readFileSync(f, 'utf8')) : [];
  };

  const factionsRows = readCsv('Factions.csv');
  const dsRows = readCsv('Datasheets.csv');
  const modelRows = readCsv('Datasheets_models.csv');
  const wargearRows = readCsv('Datasheets_wargear.csv');
  const costRows = readCsv('Datasheets_models_cost.csv');
  const kwRows = readCsv('Datasheets_keywords.csv');
  const abRows = readCsv('Datasheets_abilities.csv');
  const detRows = readCsv('Detachments.csv');

  const db = getDb();
  const issues: Array<{
    snapshot: string;
    kind: string;
    datasheet_id: string;
    line: string;
    sub: string;
    detail: string;
  }> = [];

  let weaponsCount = 0;

  const tx = db.transaction(() => {
    // Wipe previous records for this snapshot (idempotent rebuild!)
    for (const tbl of [
      'factions',
      'datasheets',
      'models',
      'weapons',
      'weapon_kw',
      'costs',
      'keywords',
      'abilities',
      'detachments',
      'parse_issues',
    ]) {
      db.prepare(`DELETE FROM ${tbl} WHERE snapshot = ?`).run(safeSnap);
    }

    db.prepare(
      `INSERT OR REPLACE INTO snapshots_meta (snapshot, source, is_demo, imported_at) VALUES (?, ?, 0, ?)`
    ).run(safeSnap, sourceLabel, new Date().toISOString());

    // Remove demo snapshots automatically once real Wahapedia data is imported
    purgeDemoSnapshots(db);

    const insFaction = db.prepare(`INSERT OR REPLACE INTO factions (snapshot, id, name) VALUES (?, ?, ?)`);
    for (const r of factionsRows) {
      if (r.id && r.name) insFaction.run(safeSnap, r.id, r.name);
    }

    const insDet = db.prepare(
      `INSERT OR REPLACE INTO detachments (snapshot, id, faction_id, name, type, force_disposition) VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const r of detRows) {
      if (r.id && r.name) {
        insDet.run(
          safeSnap,
          r.id,
          r.faction_id || '',
          r.name,
          r.type || '',
          r.force_disposition || ''
        );
      }
    }

    const insDs = db.prepare(
      `INSERT OR REPLACE INTO datasheets (snapshot, id, name, faction_id, role, virtual, link) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of dsRows) {
      if (r.id && r.name) {
        insDs.run(
          safeSnap,
          r.id,
          r.name,
          r.faction_id || '',
          r.role || 'Other',
          r.virtual || '',
          r.link || ''
        );
      }
    }

    const insModel = db.prepare(
      `INSERT INTO models (snapshot, datasheet_id, line, model, m, t, sv, inv, inv_conditional, w, ld, oc, base_size)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of modelRows) {
      const mVal = parsePlusNumber(r.M) ?? 6;
      const tVal = parsePlusNumber(r.T) ?? 4;
      const svVal = parsePlusNumber(r.Sv) ?? 4;
      const invVal = parsePlusNumber(r.inv_sv);
      const invCond = r.inv_sv_descr && r.inv_sv_descr.trim().length > 0 ? 1 : 0;
      const wVal = parsePlusNumber(r.W) ?? 1;
      const ldVal = parsePlusNumber(r.Ld) ?? 7;
      const ocVal = parsePlusNumber(r.OC) ?? 1;
      insModel.run(
        safeSnap,
        r.datasheet_id,
        r.line || '1',
        r.name || 'Model',
        mVal,
        tVal,
        svVal,
        invVal,
        invCond,
        wVal,
        ldVal,
        ocVal,
        r.base_size || ''
      );
    }

    const insWeapon = db.prepare(
      `INSERT INTO weapons (snapshot, datasheet_id, line, line_in_wargear, name, melee, range_in, bs_ws, s, ap, a_mean, a_min, a_max, a_dist, a_raw, d_mean, d_min, d_max, d_dist, d_raw)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insWkw = db.prepare(
      `INSERT INTO weapon_kw (snapshot, datasheet_id, line, line_in_wargear, kw, arg, num) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    for (const r of wargearRows) {
      if (!r.datasheet_id || !r.name) continue;
      const rangeStr = (r.range || '').toLowerCase();
      const melee = rangeStr.includes('melee') ? 1 : 0;
      const rangeIn = melee ? 0 : parsePlusNumber(r.range) ?? 0;
      const bsWs = r.BS_WS && r.BS_WS.toUpperCase() !== 'N/A' ? parsePlusNumber(r.BS_WS) : null;
      const sVal = parsePlusNumber(r.S) ?? 4;
      const apVal = Math.abs(parsePlusNumber(r.AP) ?? 0);

      const aParsed = parseDiceExpr(r.A || '1');
      const dParsed = parseDiceExpr(r.D || '1');

      if (!aParsed.valid) {
        issues.push({
          snapshot: safeSnap,
          kind: 'attacks_parse',
          datasheet_id: r.datasheet_id,
          line: r.line || '1',
          sub: r.line_in_wargear || '1',
          detail: `Attacken-Ausdruck nicht geparst: "${r.A}"`,
        });
      }
      if (!dParsed.valid) {
        issues.push({
          snapshot: safeSnap,
          kind: 'damage_parse',
          datasheet_id: r.datasheet_id,
          line: r.line || '1',
          sub: r.line_in_wargear || '1',
          detail: `Schadens-Ausdruck nicht geparst: "${r.D}"`,
        });
      }

      insWeapon.run(
        safeSnap,
        r.datasheet_id,
        r.line || '1',
        r.line_in_wargear || '1',
        r.name,
        melee,
        rangeIn,
        bsWs,
        sVal,
        apVal,
        aParsed.mean,
        aParsed.min,
        aParsed.max,
        JSON.stringify(aParsed.dist),
        r.A || '1',
        dParsed.mean,
        dParsed.min,
        dParsed.max,
        JSON.stringify(dParsed.dist),
        r.D || '1'
      );
      weaponsCount += 1;

      const kws = parseWeaponKeywords(
        r.description || '',
        safeSnap,
        r.datasheet_id,
        r.line || '1',
        r.line_in_wargear || '1',
        issues
      );
      for (const wk of kws) {
        insWkw.run(
          safeSnap,
          r.datasheet_id,
          r.line || '1',
          r.line_in_wargear || '1',
          wk.kw,
          wk.arg,
          wk.num
        );
      }
    }

    const insCost = db.prepare(
      `INSERT INTO costs (snapshot, datasheet_id, line, description, models, pts) VALUES (?, ?, ?, ?, ?, ?)`
    );
    // Filter out 11th Ed section headers (empty/0 cost), wargear upgrade surcharges ("per ..."),
    // and duplicate-unit surcharge sections (2nd+/3rd+/4th+ unit costs).
    const baseUnitSizeByDs = new Map<string, number>();
    const seenCostByDs = new Set<string>();
    const inSurchargeByDs = new Map<string, boolean>();

    for (const r of costRows) {
      if (!r.datasheet_id) continue;
      const desc = stripHtml(r.description || '');
      const upperDesc = desc.toUpperCase();
      const pts = parsePlusNumber(r.cost) ?? 0;

      if (pts <= 0) {
        if (
          /YOUR\s+(2ND|3RD|4TH)\+/.test(upperDesc) ||
          upperDesc.includes('WARGEAR OPTIONS') ||
          upperDesc.includes('ASSIGNED AGENT')
        ) {
          inSurchargeByDs.set(r.datasheet_id, true);
        } else if (/YOUR\s+(UNIT|1ST)/.test(upperDesc)) {
          inSurchargeByDs.set(r.datasheet_id, false);
        }
        continue;
      }

      if (/^per\s+/i.test(desc)) continue;
      if (inSurchargeByDs.get(r.datasheet_id)) continue;

      const modelsMatch = desc.match(/(\d+)\s*model/i);
      const models = modelsMatch ? Number(modelsMatch[1]) : 1;
      const dedupeKey = `${r.datasheet_id}:${models}`;
      if (seenCostByDs.has(dedupeKey)) continue;
      seenCostByDs.add(dedupeKey);

      if (!baseUnitSizeByDs.has(r.datasheet_id)) {
        baseUnitSizeByDs.set(r.datasheet_id, models);
      }

      insCost.run(safeSnap, r.datasheet_id, r.line || '1', desc, models, pts);
    }

    // Derive structured default loadouts from Datasheets.csv -> loadout column (NO rule text stored!)
    // Saved as source='40kdc' fallback (priority #2 after list-derived, overridden by manual if set).
    const weaponsByDs = new Map<
      string,
      Array<{ line: string; sub: string; name: string; norm: string; melee: number }>
    >();
    const normWep = (s: string) =>
      s
        .toLowerCase()
        .replace(/['’`]/g, '')
        .replace(/[^a-z0-9\s-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    for (const r of wargearRows) {
      if (!r.datasheet_id || !r.name) continue;
      const arr = weaponsByDs.get(r.datasheet_id) ?? [];
      const melee = (r.range || '').toLowerCase().includes('melee') ? 1 : 0;
      arr.push({
        line: r.line || '1',
        sub: r.line_in_wargear || '1',
        name: r.name,
        norm: normWep(r.name),
        melee,
      });
      weaponsByDs.set(r.datasheet_id, arr);
    }

    // Refresh auto-derived standard loadouts (never touch 'manual' or 'list-derived')
    db.prepare(`DELETE FROM unit_loadouts WHERE source = '40kdc'`).run();
    const insLoadout = db.prepare(
      `INSERT INTO unit_loadouts (datasheet_id, unit_size, weapon_line, weapon_line_in_wargear, count, source)
       VALUES (?, ?, ?, ?, ?, '40kdc')`
    );

    for (const ds of dsRows) {
      if (!ds.id || !ds.loadout) continue;
      const dsWeapons = weaponsByDs.get(ds.id);
      if (!dsWeapons || dsWeapons.length === 0) continue;

      const unitSize = baseUnitSizeByDs.get(ds.id) ?? 1;
      const cleanLoadout = stripHtml(ds.loadout);
      const clauses = cleanLoadout
        .split(/\.\s+|\n+/)
        .map((c) => c.trim())
        .filter(Boolean);

      const countMap = new Map<string, { line: string; sub: string; count: number }>();

      for (const clause of clauses) {
        const colonIdx = clause.indexOf(':');
        if (colonIdx < 0) continue;
        const prefix = clause.slice(0, colonIdx).toLowerCase();
        const itemsStr = clause.slice(colonIdx + 1).replace(/\.$/, '').trim();
        if (!itemsStr) continue;

        let multiplier = 1;
        if (prefix.includes('every model')) {
          multiplier = unitSize;
        } else if (prefix.includes('this model')) {
          multiplier = 1;
        } else if (/^\d+\s+/.test(prefix)) {
          const m = prefix.match(/^(\d+)/);
          multiplier = m ? Number(m[1]) : 1;
        } else if (prefix.includes('each ')) {
          multiplier = unitSize > 1 ? Math.max(1, unitSize - 1) : 1;
        }

        const items = itemsStr
          .split(/[;,]/)
          .map((x) => x.trim())
          .filter(Boolean);

        for (const item of items) {
          const m = item.match(/^(\d+)\s+(.+)$/);
          const perModelCount = m ? Number(m[1]) : 1;
          const rawWepName = (m ? m[2] : item).replace(/\.$/, '').trim();
          const targetNorm = normWep(rawWepName);
          if (!targetNorm) continue;

          // Match exact weapon name or base name before " - " (avoid double-counting Strike+Sweep profiles)
          const matches = dsWeapons.filter(
            (w) =>
              w.norm === targetNorm ||
              w.norm === targetNorm.replace(/s$/, '') ||
              w.norm.startsWith(`${targetNorm} -`) ||
              w.norm.startsWith(`${targetNorm} –`)
          );

          if (matches.length === 0) continue;

          // Keep at most one profile per melee/ranged type for multi-profile weapons (prefer sub === '1')
          const chosenByMode = new Map<number, typeof matches[number]>();
          for (const w of matches) {
            const existing = chosenByMode.get(w.melee);
            if (!existing || (existing.sub !== '1' && w.sub === '1')) {
              chosenByMode.set(w.melee, w);
            }
          }

          for (const w of chosenByMode.values()) {
            const key = `${w.line}:${w.sub}`;
            const cur = countMap.get(key);
            const add = perModelCount * multiplier;
            countMap.set(key, {
              line: w.line,
              sub: w.sub,
              count: (cur?.count ?? 0) + add,
            });
          }
        }
      }

      for (const entry of countMap.values()) {
        if (entry.count > 0) {
          insLoadout.run(ds.id, unitSize, entry.line, entry.sub, entry.count);
        }
      }
    }

    const insKw = db.prepare(
      `INSERT INTO keywords (snapshot, datasheet_id, keyword, model, is_faction_keyword) VALUES (?, ?, ?, ?, ?)`
    );
    for (const r of kwRows) {
      if (r.datasheet_id && r.keyword) {
        insKw.run(
          safeSnap,
          r.datasheet_id,
          r.keyword,
          r.model || '',
          r.is_faction_keyword || 'false'
        );
      }
    }

    // Store ONLY ability names, types & numeric parameters — NEVER rule text!
    const insAb = db.prepare(
      `INSERT INTO abilities (snapshot, datasheet_id, line, model, name, type, parameter) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of abRows) {
      if (r.datasheet_id && r.name) {
        insAb.run(
          safeSnap,
          r.datasheet_id,
          r.line || '1',
          r.model || '',
          r.name,
          r.type || '',
          r.parameter || ''
        );
      }
    }

    const insIssue = db.prepare(
      `INSERT INTO parse_issues (snapshot, kind, datasheet_id, line, sub, detail) VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const iss of issues) {
      insIssue.run(iss.snapshot, iss.kind, iss.datasheet_id, iss.line, iss.sub, iss.detail);
    }
  });

  tx();

  return {
    snapshot: safeSnap,
    factions: factionsRows.length,
    datasheets: dsRows.length,
    weapons: weaponsCount,
    parseIssues: issues.length,
    issueRatePct: weaponsCount > 0 ? (issues.length / weaponsCount) * 100 : 0,
  };
}

export async function fetchWahapediaLive(editionPath = 'wh40k11ed'): Promise<{
  snapshot: string;
  factions: number;
  datasheets: number;
  weapons: number;
  parseIssues: number;
  issueRatePct: number;
}> {
  const safeEdition = editionPath.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeEdition) throw new Error('Ungültiger Wahapedia-Editions-Pfad.');

  const fileList = [
    'Last_update.csv',
    'Factions.csv',
    'Datasheets.csv',
    'Datasheets_models.csv',
    'Datasheets_wargear.csv',
    'Datasheets_models_cost.csv',
    'Datasheets_keywords.csv',
    'Datasheets_abilities.csv',
    'Detachments.csv',
  ];

  const downloaded: Record<string, string> = {};
  for (const file of fileList) {
    const url = new URL(`https://${ALLOWED_WAHA_HOST}/${safeEdition}/${file}`);
    if (url.hostname !== ALLOWED_WAHA_HOST) {
      throw new Error('Host nicht erlaubt.');
    }
    const resp = await fetch(url.toString(), {
      headers: {
        'User-Agent': process.env.HERALD_USER_AGENT || '40k-Meta-Mathhammer-Analyzer/1.0',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) {
      throw new Error(
        `Wahapedia-Download fehlgeschlagen (${file}: HTTP ${resp.status}). Nutze den manuellen CSV-Upload als Ausweichweg.`
      );
    }
    downloaded[file] = await resp.text();
  }

  return ingestWahapediaFiles(downloaded, undefined, `wahapedia-live (${safeEdition})`);
}

// =============================================================================
// 2. TABLETOP HERALD ADAPTER (Rate-Limited 2s, Strict Privacy Scrubbing)
// =============================================================================

let lastHeraldRequestAt = 0;

async function heraldRateLimitedFetch(endpointPath: string, token?: string): Promise<unknown> {
  const now = Date.now();
  const waitMs = Math.max(0, 2000 - (now - lastHeraldRequestAt));
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
  lastHeraldRequestAt = Date.now();

  const url = new URL(`https://${ALLOWED_HERALD_HOST}${endpointPath}`);
  if (url.hostname !== ALLOWED_HERALD_HOST) {
    throw new Error('Ungültiger Herald-Zielhost.');
  }

  const headers: Record<string, string> = {
    'User-Agent': process.env.HERALD_USER_AGENT || '40k-Meta-Mathhammer-Analyzer/1.0 (private)',
    Accept: 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const resp = await fetch(url.toString(), {
    headers,
    signal: AbortSignal.timeout(15000),
  });

  // Spec 5.2: Bei 401, 403 oder 429 sofort abbrechen, nicht wiederholen!
  if (resp.status === 401 || resp.status === 403 || resp.status === 429) {
    throw new Error(
      `Tabletop Herald HTTP ${resp.status} – Lauf gemäß Fairness-Regeln sofort abgebrochen (kein Retry).`
    );
  }
  if (!resp.ok) {
    throw new Error(`Tabletop Herald Anfrage fehlgeschlagen (HTTP ${resp.status}).`);
  }
  return resp.json();
}

function hashHeraldPlayer(userId: string): string {
  const salt = process.env.PLAYER_HASH_SALT || 'local_private_salt_40k';
  return crypto.createHash('sha256').update(`${salt}:herald:${userId}`).digest('hex').slice(0, 20);
}

/**
 * Strips all PII / real names recursively BEFORE writing raw responses to disk.
 */
function scrubPiiRecursive(obj: unknown): unknown {
  if (Array.isArray(obj)) return obj.map(scrubPiiRecursive);
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    const piiKeys = new Set([
      'firstname',
      'lastname',
      'fullname',
      'nickname',
      'username',
      'displayname',
      'email',
      'playername',
      'realname',
      'clubname',
    ]);
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (piiKeys.has(k.toLowerCase())) continue;
      if (k === 'userId' && typeof v === 'string') {
        out.playerHash = hashHeraldPlayer(v);
        continue;
      }
      out[k] = scrubPiiRecursive(v);
    }
    return out;
  }
  return obj;
}

export async function fetchHeraldEvent(rawEventId: string): Promise<{
  eventId: string;
  name: string;
  playersImported: number;
  gamesImported: number;
  cached: boolean;
}> {
  const eventId = rawEventId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!eventId) throw new Error('Ungültige Tabletop-Herald Event-ID.');

  const db = getDb();
  const existing = db
    .prepare(`SELECT id, name, concluded, players FROM events WHERE source = 'herald' AND source_id = ?`)
    .get(eventId) as { id: string; name: string; concluded: number; players: number } | undefined;

  if (existing && existing.concluded) {
    return {
      eventId: existing.id,
      name: existing.name,
      playersImported: existing.players,
      gamesImported: 0,
      cached: true,
    };
  }

  ensureDataDirs();

  // Optional JWT login if server env credentials exist
  let token: string | undefined;
  if (process.env.HERALD_USER && process.env.HERALD_PASS) {
    const loginResp = await fetch(`https://${ALLOWED_HERALD_HOST}/v1/auth/signin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': process.env.HERALD_USER_AGENT || '40k-Meta-Mathhammer-Analyzer/1.0 (private)',
      },
      body: JSON.stringify({
        username: process.env.HERALD_USER,
        password: process.env.HERALD_PASS,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (loginResp.ok) {
      const data = (await loginResp.json()) as Record<string, unknown>;
      token = String(data.accessToken || data.token || data.jwt || '');
    }
  }

  const tournament = (await heraldRateLimitedFetch(`/v2/tournaments/${eventId}`, token)) as Record<
    string,
    unknown
  >;

  // Paged players (pageSize=100)
  const playersData = (await heraldRateLimitedFetch(
    `/v2/tournaments/${eventId}/players?pageSize=100&pageNumber=0`,
    token
  )) as Record<string, unknown>;
  const rawPlayers = Array.isArray(playersData)
    ? playersData
    : Array.isArray(playersData.content)
    ? playersData.content
    : Array.isArray(playersData.players)
    ? playersData.players
    : [];

  const rankingData = (await heraldRateLimitedFetch(
    `/v2/tournaments/${eventId}/ranking`,
    token
  )) as Record<string, unknown>;

  // Scrub all PII before saving raw JSON to data/raw/herald/<eventId>/
  const eventRawDir = resolveConfinedPath(RAW_HERALD_DIR, eventId);
  fs.mkdirSync(eventRawDir, { recursive: true });
  fs.writeFileSync(
    resolveConfinedPath(eventRawDir, 'tournament.json'),
    JSON.stringify(scrubPiiRecursive(tournament), null, 2),
    'utf8'
  );
  fs.writeFileSync(
    resolveConfinedPath(eventRawDir, 'players.json'),
    JSON.stringify(scrubPiiRecursive(rawPlayers), null, 2),
    'utf8'
  );
  fs.writeFileSync(
    resolveConfinedPath(eventRawDir, 'ranking.json'),
    JSON.stringify(scrubPiiRecursive(rankingData), null, 2),
    'utf8'
  );

  return rebuildHeraldEventFromRaw(eventId);
}

/**
 * Deterministically rebuilds a Tabletop Herald event from scrubbed raw JSON under data/raw/herald/<eventId>/.
 * Handles real Herald v2 schemas (tournamentName, object-keyed rankedPlayers, players.json factionPaths).
 */
export function rebuildHeraldEventFromRaw(rawEventId: string): {
  eventId: string;
  name: string;
  playersImported: number;
  gamesImported: number;
  cached: boolean;
} {
  const eventId = rawEventId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!eventId) throw new Error('Ungültige Tabletop-Herald Event-ID.');

  const eventRawDir = resolveConfinedPath(RAW_HERALD_DIR, eventId);
  const tFile = resolveConfinedPath(eventRawDir, 'tournament.json');
  const pFile = resolveConfinedPath(eventRawDir, 'players.json');
  const rFile = resolveConfinedPath(eventRawDir, 'ranking.json');
  if (!fs.existsSync(tFile)) {
    throw new Error(`Keine Herald-Rohdaten für Event "${eventId}" gefunden.`);
  }

  const tournament = JSON.parse(fs.readFileSync(tFile, 'utf8')) as Record<string, unknown>;
  const rawPlayers = fs.existsSync(pFile)
    ? (JSON.parse(fs.readFileSync(pFile, 'utf8')) as Array<Record<string, unknown>>)
    : [];
  const rankingData = fs.existsSync(rFile)
    ? (JSON.parse(fs.readFileSync(rFile, 'utf8')) as Record<string, unknown>)
    : {};

  const db = getDb();

  // Build faction slug -> Wahapedia faction_id map from latest snapshot
  const latestSnap = db
    .prepare(`SELECT snapshot FROM snapshots_meta ORDER BY is_demo ASC, snapshot DESC LIMIT 1`)
    .get() as { snapshot: string } | undefined;
  const factionLookup = new Map<string, string>();
  if (latestSnap) {
    const fRows = db
      .prepare(`SELECT id, name FROM factions WHERE snapshot = ?`)
      .all(latestSnap.snapshot) as Array<{ id: string; name: string }>;
    for (const f of fRows) {
      const slug = f.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      factionLookup.set(slug, f.id);
      factionLookup.set(f.id.toLowerCase(), f.id);
    }
  }
  const mapHeraldFaction = (rawSlug: string): string => {
    const clean = rawSlug.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!clean) return 'UNK';
    if (factionLookup.has(clean)) return factionLookup.get(clean)!;
    // Common Herald slug aliases
    const alias: Record<string, string> = {
      space_marines: 'SM',
      adeptus_astartes: 'SM',
      blood_angels: 'SM',
      dark_angels: 'SM',
      space_wolves: 'SM',
      black_templars: 'SM',
      tyranids: 'TYR',
      necrons: 'NEC',
      aeldari: 'AE',
      craftworlds: 'AE',
      drukhari: 'DRU',
      orks: 'ORK',
      tau_empire: 'TAU',
      t_au_empire: 'TAU',
      adeptus_custodes: 'AC',
      adepta_sororitas: 'AS',
      astra_militarum: 'AM',
      imperial_knights: 'QI',
      chaos_knights: 'QT',
      chaos_space_marines: 'CSM',
      chaos_daemons: 'CD',
      death_guard: 'DG',
      thousand_sons: 'TS',
      world_eaters: 'WE',
      emperors_children: 'EC',
      grey_knights: 'GK',
      adeptus_mechanicus: 'AdM',
      genestealer_cults: 'GC',
      leagues_of_votann: 'LoV',
      imperial_agents: 'AoI',
    };
    return alias[clean] ?? clean.toUpperCase().slice(0, 4);
  };

  // Index players.json by playerHash
  const playerMetaByHash = new Map<
    string,
    { factionId: string; detachmentId: string; dropped: boolean; checkedIn: boolean; hasList: boolean }
  >();
  let checkedInCount = 0;
  let checkedInWithListCount = 0;

  for (const p of Array.isArray(rawPlayers) ? rawPlayers : []) {
    const hash = String(p.playerHash || '');
    if (!hash) continue;
    const fPath = Array.isArray(p.factionPath) ? (p.factionPath as string[]) : [];
    const factionSlug = fPath[1] || String(p.faction || '');
    const detSlug = fPath[2] || String(p.subFaction || '');
    const checkedIn = Boolean(p.hasCheckedIn);
    const hasList = Boolean(p.hasSentArmyList || p.armyListId);
    if (checkedIn) {
      checkedInCount += 1;
      if (hasList) checkedInWithListCount += 1;
    }
    playerMetaByHash.set(hash, {
      factionId: mapHeraldFaction(factionSlug),
      detachmentId: detSlug,
      dropped: Boolean(p.hasDropped),
      checkedIn,
      hasList,
    });
  }

  const evDbId = `herald_${eventId}`;
  const evName = String(
    tournament.tournamentName || tournament.name || `Herald Event ${eventId}`
  );
  const startMs = Number(tournament.startDate || Date.now());
  const startDate = new Date(startMs).toISOString().slice(0, 10);
  const numPlayers = Number(
    tournament.numberOfCheckedInPlayers ||
      tournament.numberOfPlayers ||
      checkedInCount ||
      rawPlayers.length
  );
  const numRounds = Number(tournament.numberOfRounds || tournament.rounds || 5);
  const concluded = Boolean(tournament.hasConcluded || tournament.status === 'CONCLUDED');
  const locObj = (tournament.location as Record<string, unknown> | null) ?? {};
  const ownerObj = (tournament.owner as Record<string, unknown> | null) ?? {};
  const country = String(
    locObj.countryCode || tournament.country || ownerObj.countryCode || 'DE'
  );
  const listCoverage =
    checkedInCount > 0 ? Math.round((checkedInWithListCount / checkedInCount) * 100) / 100 : 0;

  // Flatten rankedPlayers whether it is an Array OR Herald's Rank-Map { "1": [...], "2": [...] }
  const rankedEntries: Array<{ rank: number; rp: Record<string, unknown> }> = [];
  const rawRanked = rankingData.rankedPlayers;
  if (Array.isArray(rawRanked)) {
    rawRanked.forEach((item, idx) => {
      const rp = item as Record<string, unknown>;
      rankedEntries.push({ rank: Number(rp.rank || idx + 1), rp });
    });
  } else if (rawRanked && typeof rawRanked === 'object') {
    for (const [rankKey, list] of Object.entries(rawRanked as Record<string, unknown>)) {
      const rankNum = Number(rankKey) || 0;
      if (Array.isArray(list)) {
        for (const item of list) {
          rankedEntries.push({ rank: rankNum, rp: item as Record<string, unknown> });
        }
      }
    }
    rankedEntries.sort((a, b) => a.rank - b.rank);
  }

  let playersImported = 0;
  const tx = db.transaction(() => {
    // Remove demo tournament data automatically once real Herald data is imported
    purgeDemoTournaments(db);

    db.prepare(`DELETE FROM participants WHERE event_id = ?`).run(evDbId);
    db.prepare(
      `INSERT OR REPLACE INTO events (id, source, source_id, name, country, start_date, players, rounds, concluded, list_coverage, fetched_at)
       VALUES (?, 'herald', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      evDbId,
      eventId,
      evName,
      country,
      startDate,
      numPlayers,
      numRounds,
      concluded ? 1 : 0,
      listCoverage,
      new Date().toISOString()
    );

    const insPart = db.prepare(
      `INSERT OR REPLACE INTO participants (event_id, player_hash, faction_id, detachment_id, placement, wins, losses, draws, top_cut, dropped)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const { rank, rp } of rankedEntries) {
      const pHash = String(
        rp.playerHash || (rp.userId ? hashHeraldPlayer(String(rp.userId)) : `idx_${rank}_${playersImported}`)
      );
      const pMeta = playerMetaByHash.get(pHash);
      const fPath = Array.isArray(rp.factionPath) ? (rp.factionPath as string[]) : [];
      const factionId = pMeta?.factionId || mapHeraldFaction(fPath[1] || '');
      const detRaw = pMeta?.detachmentId || fPath[2] || '';
      const stats = (rp.resultStats as Record<string, number> | undefined) ?? {};
      const wins = Number(stats.WIN ?? stats.wins ?? 0);
      const losses = Number(stats.LOSS ?? stats.losses ?? 0);
      const draws = Number(stats.DRAW ?? stats.draws ?? 0);
      const tags = Array.isArray(rp.tags) ? (rp.tags as string[]) : [];

      insPart.run(
        evDbId,
        pHash,
        factionId,
        detRaw,
        rank,
        wins,
        losses,
        draws,
        tags.includes('TOP_CUT') ? 1 : 0,
        pMeta?.dropped ? 1 : 0
      );
      playersImported += 1;
    }
  });
  tx();

  return {
    eventId: evDbId,
    name: evName,
    playersImported,
    gamesImported: 0,
    cached: false,
  };
}

// =============================================================================
// 3. PLUGGABLE ARMY LIST PARSER (GW App & New Recruit + 3-Step Name Matching)
// =============================================================================

function normalizeUnitName(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/s\b/, '');
}

function similarityScore(a: string, b: string): number {
  const na = normalizeUnitName(a);
  const nb = normalizeUnitName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 100;

  // Bigram Dice coefficient (fast, accurate for unit names)
  const bigrams = (s: string) => {
    const set: string[] = [];
    for (let i = 0; i < s.length - 1; i++) set.push(s.slice(i, i + 2));
    return set;
  };
  const ba = bigrams(na);
  const bb = bigrams(nb);
  if (ba.length === 0 || bb.length === 0) return 0;

  const map = new Map<string, number>();
  for (const g of ba) map.set(g, (map.get(g) ?? 0) + 1);
  let overlap = 0;
  for (const g of bb) {
    const cnt = map.get(g) ?? 0;
    if (cnt > 0) {
      overlap += 1;
      map.set(g, cnt - 1);
    }
  }
  return (200 * overlap) / (ba.length + bb.length);
}

export interface ParsedListResult {
  format: 'gw-app' | 'new-recruit' | 'generic';
  factionId: string;
  detachmentName: string;
  disposition: ForceDisposition | '';
  totalPts: number;
  units: Array<{
    rawName: string;
    datasheetId: string | null;
    matchedName: string | null;
    matchStep: 'alias' | 'normalized' | 'fuzzy_suggested' | 'unmatched';
    matchScore: number;
    pts: number;
    models: number;
    isWarlord: boolean;
  }>;
}

export function parseArmyListText(
  rawText: string,
  snapshot: string,
  saveToDb = false,
  eventId = 'manual_import'
): ParsedListResult {
  const db = getDb();
  const lines = rawText.split(/\r?\n/).map((l) => l.trim());

  // Format detection
  const format: ParsedListResult['format'] = rawText.includes('++')
    ? 'new-recruit'
    : /\(\d+\s*Points?\)/i.test(rawText)
    ? 'gw-app'
    : 'generic';

  // Detect Force Disposition in list header (all 5 official 11th Ed dispositions)
  let disposition: ForceDisposition | '' = '';
  for (const disp of FORCE_DISPOSITIONS) {
    if (rawText.toLowerCase().includes(disp.toLowerCase())) {
      disposition = disp;
      break;
    }
  }

  // Detect faction
  const factions = db
    .prepare(`SELECT id, name FROM factions WHERE snapshot = ?`)
    .all(snapshot) as Array<{ id: string; name: string }>;
  let factionId = factions[0]?.id ?? 'SM';
  for (const f of factions) {
    if (rawText.toLowerCase().includes(f.name.toLowerCase())) {
      factionId = f.id;
      break;
    }
  }

  // Detect detachment
  const detachments = db
    .prepare(`SELECT id, name FROM detachments WHERE snapshot = ? AND faction_id = ?`)
    .all(snapshot, factionId) as Array<{ id: string; name: string }>;
  let detachmentId = detachments[0]?.id ?? '';
  let detachmentName = detachments[0]?.name ?? '';
  for (const d of detachments) {
    if (rawText.toLowerCase().includes(d.name.toLowerCase())) {
      detachmentId = d.id;
      detachmentName = d.name;
      break;
    }
  }

  const factionDatasheets = db
    .prepare(`SELECT id, name FROM datasheets WHERE snapshot = ? AND faction_id = ?`)
    .all(snapshot, factionId) as Array<{ id: string; name: string }>;

  const aliases = db
    .prepare(`SELECT raw_name, datasheet_id, confirmed FROM name_aliases`)
    .all() as Array<{ raw_name: string; datasheet_id: string | null; confirmed: number }>;
  const aliasMap = new Map(aliases.map((a) => [a.raw_name.toLowerCase(), a]));

  const units: ParsedListResult['units'] = [];
  let totalPts = 0;

  // Match lines like "Hellblaster Squad (230 Points)" or "Exocrine (135 pts)" or "10x Genestealers [150pts]"
  const unitLineRegex = /^(\d+x?\s+)?([A-Za-z0-9’'’\-\s]+?)\s*(?:\(|\[)(\d+)\s*(?:pts?|points?)(?:\)|\])/i;

  for (const line of lines) {
    if (
      !line ||
      line.startsWith('Faction:') ||
      line.startsWith('Detachment:') ||
      line.startsWith('Force Disposition:') ||
      line.startsWith('+') ||
      line.startsWith('#')
    ) {
      continue;
    }
    const m = line.match(unitLineRegex);
    if (!m) continue;

    const rawName = m[2].trim();
    const pts = Number(m[3]);
    const modelPrefix = m[1] ? Number(m[1].replace(/\D/g, '')) : 0;
    const modelBracket = line.match(/\[(\d+)\s*Mod/i);
    const models = modelPrefix || (modelBracket ? Number(modelBracket[1]) : 1);
    const isWarlord = /warlord/i.test(line);
    totalPts += pts;

    // 3-step matching order (Spec 5.3)
    let datasheetId: string | null = null;
    let matchedName: string | null = null;
    let matchStep: ParsedListResult['units'][number]['matchStep'] = 'unmatched';
    let matchScore = 0;

    // Step 1: exact match in name_aliases
    const exactAlias = aliasMap.get(rawName.toLowerCase());
    if (exactAlias && exactAlias.datasheet_id) {
      const ds = factionDatasheets.find((d) => d.id === exactAlias.datasheet_id);
      datasheetId = exactAlias.datasheet_id;
      matchedName = ds?.name ?? exactAlias.datasheet_id;
      matchStep = 'alias';
      matchScore = 100;
    }

    // Step 2: normalized name against datasheets.name of faction
    if (!datasheetId) {
      const normRaw = normalizeUnitName(rawName);
      const normHit = factionDatasheets.find((d) => normalizeUnitName(d.name) === normRaw);
      if (normHit) {
        datasheetId = normHit.id;
        matchedName = normHit.name;
        matchStep = 'normalized';
        matchScore = 100;
      }
    }

    // Step 3: fuzzy score >= 90 as unconfirmed suggestion
    if (!datasheetId) {
      let bestDs: { id: string; name: string } | null = null;
      let bestSc = 0;
      for (const d of factionDatasheets) {
        const sc = similarityScore(rawName, d.name);
        if (sc > bestSc) {
          bestSc = sc;
          bestDs = d;
        }
      }
      matchScore = Math.round(bestSc * 10) / 10;
      if (bestDs && bestSc >= 90) {
        datasheetId = bestDs.id;
        matchedName = bestDs.name;
        matchStep = 'fuzzy_suggested';
      } else {
        matchStep = 'unmatched';
      }
    }

    units.push({
      rawName,
      datasheetId,
      matchedName,
      matchStep,
      matchScore,
      pts,
      models,
      isWarlord,
    });
  }

  if (saveToDb && units.length > 0) {
    const insAlias = db.prepare(
      `INSERT OR IGNORE INTO name_aliases (source, raw_name, datasheet_id, confirmed, match_score, faction_id)
       VALUES ('manual-parser', ?, ?, 0, ?, ?)`
    );

    const tx = db.transaction(() => {
      // Remove demo tournament data automatically so real lists are never mixed with demo tournaments
      purgeDemoTournaments(db);

      // Ensure manual event exists
      db.prepare(
        `INSERT OR IGNORE INTO events (id, source, source_id, name, country, start_date, players, rounds, concluded, list_coverage, fetched_at)
         VALUES (?, 'manual', ?, 'Manuell importierte Listen', 'DE', ?, 16, 5, 1, 1.0, ?)`
      ).run(eventId, eventId, new Date().toISOString().slice(0, 10), new Date().toISOString());

      const listId = `manual_${Date.now()}`;
      const pHash = hashHeraldPlayer(listId);
      const allMatched = units.every((u) => u.datasheetId !== null);
      const anyMatched = units.some((u) => u.datasheetId !== null);
      const status = allMatched ? 'ok' : anyMatched ? 'partial' : 'failed';

      db.prepare(
        `INSERT INTO participants (event_id, player_hash, faction_id, detachment_id, placement, wins, losses, draws, top_cut, dropped)
         VALUES (?, ?, ?, ?, 1, 5, 0, 0, 1, 0)`
      ).run(eventId, pHash, factionId, detachmentId);

      db.prepare(
        `INSERT INTO lists (id, event_id, player_hash, raw_text, faction_id, detachment_id, disposition, total_pts, parse_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(listId, eventId, pHash, rawText, factionId, detachmentId, disposition, totalPts, status);

      const insLU = db.prepare(
        `INSERT INTO list_units (list_id, datasheet_id, models, pts, wargear, enhancement, is_warlord, match_score)
         VALUES (?, ?, ?, ?, '{}', '', ?, ?)`
      );

      for (const u of units) {
        if (u.matchStep === 'fuzzy_suggested' || u.matchStep === 'unmatched') {
          insAlias.run(u.rawName, u.datasheetId, u.matchScore, factionId);
        }
        if (u.datasheetId) {
          insLU.run(listId, u.datasheetId, u.models, u.pts, u.isWarlord ? 1 : 0, u.matchScore);
        }
      }
    });
    tx();
  }

  return {
    format,
    factionId,
    detachmentName,
    disposition,
    totalPts,
    units,
  };
}
