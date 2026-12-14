import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  clearAllDemoData,
  deleteDatasheetOverride,
  getBootstrapPayload,
  getDb,
  getSanitizedListText,
  RAW_HERALD_DIR,
  RAW_WAHA_DIR,
  saveDatasheetOverride,
} from './src/server/db';
import { sanitizeDatasheetOverride } from './src/lib/datasheetOverride';
import { seedIfEmpty } from './src/server/seedData';
import {
  cancelHeraldSync,
  deleteTournamentEvent,
  fetchWahapediaLive,
  getHeraldSyncStatus,
  ingestWahapediaFiles,
  parseArmyListText,
  rebuildHeraldEventFromRaw,
  rebuildWahapediaFromRaw,
  searchHeraldTournaments,
  startHeraldBatchSync,
  startHeraldEventSync,
  syncBuffRulesLive,
  testHeraldLoginAndSampleList,
} from './src/server/importers';
import { runMandatoryEngineTests } from './src/engine/tests';

async function startServer() {
  // Initialize SQLite DB and seed starter 11th-Ed dataset if empty
  seedIfEmpty(false);

  // Self-heal: if raw Wahapedia CSV snapshot exists on disk but SQLite has no real snapshot yet, rebuild it
  try {
    const db = getDb();
    const realSnapCount = (
      db.prepare(`SELECT COUNT(*) AS n FROM snapshots_meta WHERE is_demo = 0`).get() as { n: number }
    ).n;
    if (realSnapCount === 0 && fs.existsSync(RAW_WAHA_DIR)) {
      const snaps = fs
        .readdirSync(RAW_WAHA_DIR)
        .filter((d) => fs.existsSync(path.join(RAW_WAHA_DIR, d, 'Datasheets.csv')))
        .sort();
      const latestSnap = snaps[snaps.length - 1];
      if (latestSnap) {
        rebuildWahapediaFromRaw(latestSnap, 'wahapedia-rebuild');
        console.log(`[startup] Restored Wahapedia snapshot "${latestSnap}" from disk.`);
      }
    }
  } catch (err) {
    console.warn('[startup] Wahapedia raw restore check failed:', err);
  }

  // Self-heal: if raw Herald archives exist on disk but SQLite has 0 Herald events, rebuild them automatically
  try {
    const db = getDb();
    const heraldCount = (
      db.prepare(`SELECT COUNT(*) AS n FROM events WHERE source = 'herald'`).get() as { n: number }
    ).n;
    if (heraldCount === 0 && fs.existsSync(RAW_HERALD_DIR)) {
      const dirs = fs
        .readdirSync(RAW_HERALD_DIR)
        .filter((d) => fs.existsSync(path.join(RAW_HERALD_DIR, d, 'tournament.json')));
      if (dirs.length > 0) {
        let restored = 0;
        for (const id of dirs) {
          try {
            rebuildHeraldEventFromRaw(id);
            restored++;
          } catch {
            // Skip incomplete archive
          }
        }
        console.log(`[startup] Restored ${restored}/${dirs.length} archived Herald tournaments from disk.`);
      }
    }
  } catch (err) {
    console.warn('[startup] Herald raw restore check failed:', err);
  }

  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // =========================================================================
  // API ROUTES
  // =========================================================================

  app.get('/api/bootstrap', (req, res) => {
    try {
      const snapshot = typeof req.query.snapshot === 'string' ? req.query.snapshot : undefined;
      const payload = getBootstrapPayload(snapshot);
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Bootstrap fehlgeschlagen.' });
    }
  });

  app.get('/api/engine/tests', (_req, res) => {
    res.json({ results: runMandatoryEngineTests() });
  });

  app.post('/api/import/wahapedia/live', async (req, res) => {
    try {
      const edition = typeof req.body?.edition === 'string' ? req.body.edition : 'wh40k11ed';
      const summary = await fetchWahapediaLive(edition);
      res.json({ ok: true, summary });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Wahapedia-Abruf fehlgeschlagen.' });
    }
  });

  app.post('/api/import/wahapedia/upload', (req, res) => {
    try {
      const files = req.body?.files;
      const snapshotName =
        typeof req.body?.snapshotName === 'string' ? req.body.snapshotName : undefined;
      if (!files || typeof files !== 'object' || Object.keys(files).length === 0) {
        res.status(400).json({ error: 'Keine CSV-Dateien übermittelt.' });
        return;
      }
      const summary = ingestWahapediaFiles(files as Record<string, string>, snapshotName, 'wahapedia-upload');
      res.json({ ok: true, summary });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'CSV-Import fehlgeschlagen.' });
    }
  });

  app.post('/api/import/wahapedia/rebuild', (req, res) => {
    try {
      const snapshot = typeof req.body?.snapshot === 'string' ? req.body.snapshot : '';
      if (!snapshot) {
        res.status(400).json({ error: 'Snapshot-Name fehlt.' });
        return;
      }
      const summary = rebuildWahapediaFromRaw(snapshot);
      res.json({ ok: true, summary });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rebuild fehlgeschlagen.' });
    }
  });

  app.post('/api/import/wahapedia/sync-buffs', async (req, res) => {
    try {
      const snapshot = typeof req.body?.snapshot === 'string' ? req.body.snapshot : undefined;
      const edition = typeof req.body?.edition === 'string' ? req.body.edition : 'wh40k11ed';
      const summary = await syncBuffRulesLive(snapshot, edition);
      res.json({ ok: true, summary });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Buff-Regel-Synchronisierung fehlgeschlagen.',
      });
    }
  });

  app.post('/api/import/herald/event', (req, res) => {
    try {
      const eventId = typeof req.body?.eventId === 'string' ? req.body.eventId.trim() : '';
      const includeLists = req.body?.includeLists !== false;
      const forceRefresh = Boolean(req.body?.forceRefresh);
      if (!eventId) {
        res.status(400).json({ error: 'Bitte eine Tabletop-Herald Event-ID angeben.' });
        return;
      }
      const status = startHeraldEventSync(eventId, { includeLists, forceRefresh });
      res.json({ ok: true, status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Herald-Abruf fehlgeschlagen.' });
    }
  });

  app.get('/api/import/herald/status', (_req, res) => {
    res.json({ ok: true, status: getHeraldSyncStatus() });
  });

  app.post('/api/import/herald/cancel', (_req, res) => {
    res.json({ ok: true, status: cancelHeraldSync() });
  });

  app.post('/api/import/herald/rebuild', (req, res) => {
    try {
      const eventId = typeof req.body?.eventId === 'string' ? req.body.eventId.trim() : '';
      if (!eventId) {
        res.status(400).json({ error: 'Bitte eine Tabletop-Herald Event-ID angeben.' });
        return;
      }
      const result = rebuildHeraldEventFromRaw(eventId);
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Herald-Rebuild fehlgeschlagen.' });
    }
  });

  app.post('/api/import/herald/search', async (req, res) => {
    try {
      const startDate =
        typeof req.body?.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.startDate)
          ? req.body.startDate
          : '2026-06-01';
      const endDate =
        typeof req.body?.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.endDate)
          ? req.body.endDate
          : new Date().toISOString().slice(0, 10);
      const minPlayers = Number(req.body?.minPlayers) || 16;
      const minRounds = Number(req.body?.minRounds) || 3;
      const countryCode = typeof req.body?.countryCode === 'string' ? req.body.countryCode : '';
      const onlyConcluded = req.body?.onlyConcluded !== false;
      const excludeLeagues = req.body?.excludeLeagues !== false;
      const excludeTeamEvents = req.body?.excludeTeamEvents !== false;
      const maxPages = Number(req.body?.maxPages) || 6;

      const result = await searchHeraldTournaments({
        startDate,
        endDate,
        minPlayers,
        minRounds,
        countryCode,
        onlyConcluded,
        excludeLeagues,
        excludeTeamEvents,
        maxPages,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Herald-Turniersuche fehlgeschlagen.' });
    }
  });

  app.post('/api/import/herald/batch', (req, res) => {
    try {
      const eventIds = Array.isArray(req.body?.eventIds)
        ? (req.body.eventIds as unknown[]).filter((x): x is string => typeof x === 'string')
        : [];
      const includeLists = req.body?.includeLists !== false;
      const forceRefresh = Boolean(req.body?.forceRefresh);
      if (eventIds.length === 0) {
        res.status(400).json({ error: 'Bitte mindestens ein Turnier auswählen.' });
        return;
      }
      const status = startHeraldBatchSync(eventIds, { includeLists, forceRefresh });
      res.json({ ok: true, status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Batch-Import fehlgeschlagen.' });
    }
  });

  app.delete('/api/events/:id', (req, res) => {
    try {
      const result = deleteTournamentEvent(req.params.id);
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Löschen fehlgeschlagen.' });
    }
  });

  app.get('/api/lists/:id/text', (req, res) => {
    try {
      const listId = String(req.params.id || '').trim();
      if (!listId) {
        res.status(400).json({ error: 'Listen-ID fehlt.' });
        return;
      }
      const text = getSanitizedListText(listId);
      if (text === null) {
        res.status(404).json({ error: 'Liste nicht gefunden.' });
        return;
      }
      res.json({ ok: true, id: listId, text });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Listentext konnte nicht geladen werden.',
      });
    }
  });

  app.post('/api/import/herald/test-login', async (req, res) => {
    try {
      const eventId = typeof req.body?.eventId === 'string' ? req.body.eventId.trim() : '';
      const result = await testHeraldLoginAndSampleList(eventId);
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Herald-Login-Test fehlgeschlagen.' });
    }
  });

  app.post('/api/import/list-text', (req, res) => {
    try {
      const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText : '';
      const snapshot = typeof req.body?.snapshot === 'string' ? req.body.snapshot : '';
      const saveToDb = Boolean(req.body?.saveToDb);
      if (!rawText.trim()) {
        res.status(400).json({ error: 'Bitte einen Listentext einfügen.' });
        return;
      }
      const parsed = parseArmyListText(rawText, snapshot, saveToDb);
      res.json({ ok: true, parsed });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Listen-Parsing fehlgeschlagen.' });
    }
  });

  app.post('/api/aliases/resolve', (req, res) => {
    try {
      const source = typeof req.body?.source === 'string' ? req.body.source : '';
      const rawName = typeof req.body?.raw_name === 'string' ? req.body.raw_name : '';
      const datasheetId = typeof req.body?.datasheet_id === 'string' ? req.body.datasheet_id : null;
      const confirmed = Boolean(req.body?.confirmed);
      if (!source || !rawName) {
        res.status(400).json({ error: 'source und raw_name erforderlich.' });
        return;
      }
      const db = getDb();
      db.prepare(
        `UPDATE name_aliases SET datasheet_id = ?, confirmed = ? WHERE source = ? AND raw_name = ?`
      ).run(datasheetId, confirmed ? 1 : 0, source, rawName);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Alias-Update fehlgeschlagen.' });
    }
  });

  app.post('/api/overrides/defense', (req, res) => {
    try {
      const dsId = typeof req.body?.datasheet_id === 'string' ? req.body.datasheet_id : '';
      if (!dsId) {
        res.status(400).json({ error: 'datasheet_id erforderlich.' });
        return;
      }
      const fnp = req.body.fnp === null || req.body.fnp === '' ? null : Number(req.body.fnp);
      const dr = Number(req.body.damage_reduction) || 0;
      const wMod = Number(req.body.wound_mod) || 0;
      const hMod = Number(req.body.hit_mod) || 0;
      const note = typeof req.body.note === 'string' ? req.body.note.slice(0, 200) : '';

      const db = getDb();
      db.prepare(
        `INSERT OR REPLACE INTO defense_overrides (datasheet_id, fnp, damage_reduction, wound_mod, hit_mod, note)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(dsId, fnp, dr, wMod, hMod, note);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Defense-Override fehlgeschlagen.' });
    }
  });

  app.post('/api/overrides/datasheet', (req, res) => {
    try {
      const clean = sanitizeDatasheetOverride({
        ...(req.body ?? {}),
        updated_at: new Date().toISOString(),
      });
      if (!clean) {
        res.status(400).json({ error: 'Ungültige Datasheet-Override-Daten (datasheet_id fehlt).' });
        return;
      }
      saveDatasheetOverride(clean);
      res.json({ ok: true, override: clean });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Datasheet-Override konnte nicht gespeichert werden.',
      });
    }
  });

  app.post('/api/overrides/datasheet/import', (req, res) => {
    try {
      const raw = req.body?.overrides ?? req.body;
      const items = Array.isArray(raw)
        ? raw
        : raw && typeof raw === 'object'
        ? Object.values(raw as Record<string, unknown>)
        : [];
      let imported = 0;
      for (const item of items) {
        const clean = sanitizeDatasheetOverride(item);
        if (clean) {
          saveDatasheetOverride(clean);
          imported += 1;
        }
      }
      res.json({ ok: true, imported });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Import der manuellen Overrides fehlgeschlagen.',
      });
    }
  });

  app.delete('/api/overrides/datasheet/:datasheetId', (req, res) => {
    try {
      const dsId = String(req.params.datasheetId || '').trim();
      if (!dsId) {
        res.status(400).json({ error: 'datasheetId fehlt.' });
        return;
      }
      deleteDatasheetOverride(dsId);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Datasheet-Override konnte nicht zurückgesetzt werden.',
      });
    }
  });

  app.post('/api/overrides/loadout', (req, res) => {
    try {
      const dsId = typeof req.body?.datasheet_id === 'string' ? req.body.datasheet_id : '';
      const unitSize = Number(req.body?.unit_size) || 1;
      const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
      if (!dsId) {
        res.status(400).json({ error: 'datasheet_id erforderlich.' });
        return;
      }

      const db = getDb();
      const tx = db.transaction(() => {
        db.prepare(`DELETE FROM unit_loadouts WHERE datasheet_id = ? AND source = 'manual'`).run(dsId);
        const ins = db.prepare(
          `INSERT INTO unit_loadouts (datasheet_id, unit_size, weapon_line, weapon_line_in_wargear, count, source)
           VALUES (?, ?, ?, ?, ?, 'manual')`
        );
        for (const e of entries) {
          const count = Number(e.count) || 0;
          if (count > 0) {
            ins.run(dsId, unitSize, String(e.weapon_line), String(e.weapon_line_in_wargear), count);
          }
        }
        // Also clear missing_loadout parse issue for this datasheet
        db.prepare(`DELETE FROM parse_issues WHERE datasheet_id = ? AND kind = 'missing_loadout'`).run(dsId);
      });
      tx();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Loadout-Speicherung fehlgeschlagen.' });
    }
  });

  app.delete('/api/overrides/loadout/:datasheetId', (req, res) => {
    try {
      const dsId = req.params.datasheetId;
      const unitSizeParam = req.query.unitSize ? Number(req.query.unitSize) : null;
      const db = getDb();
      if (unitSizeParam && Number.isFinite(unitSizeParam)) {
        db.prepare(
          `DELETE FROM unit_loadouts WHERE datasheet_id = ? AND unit_size = ? AND source = 'manual'`
        ).run(dsId, unitSizeParam);
      } else {
        db.prepare(`DELETE FROM unit_loadouts WHERE datasheet_id = ? AND source = 'manual'`).run(dsId);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Loadout-Reset fehlgeschlagen.' });
    }
  });

  app.post('/api/variants', (req, res) => {
    try {
      const dsId = typeof req.body?.datasheet_id === 'string' ? req.body.datasheet_id.trim() : '';
      const unitSize = Number(req.body?.unit_size) || 1;
      const label = typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 60) : '';
      const ptsOverride =
        req.body?.pts_override === null ||
        req.body?.pts_override === undefined ||
        req.body?.pts_override === ''
          ? null
          : Number(req.body.pts_override);
      const leaderId =
        typeof req.body?.leader_id === 'string' && req.body.leader_id.trim()
          ? req.body.leader_id.trim()
          : null;
      const entries = Array.isArray(req.body?.entries)
        ? req.body.entries
            .map((e: Record<string, unknown>) => ({
              weapon_line: String(e.weapon_line ?? ''),
              weapon_line_in_wargear: String(e.weapon_line_in_wargear ?? '1'),
              count: Math.max(0, Math.min(30, Math.round(Number(e.count) || 0))),
            }))
            .filter((e: { weapon_line: string; count: number }) => e.weapon_line && e.count > 0)
        : [];

      if (!dsId || !label || entries.length === 0) {
        res.status(400).json({ error: 'Einheit, Varianten-Name und mindestens 1 aktive Waffe erforderlich.' });
        return;
      }

      const id =
        typeof req.body?.id === 'string' && req.body.id.trim()
          ? req.body.id.trim()
          : `var_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      const db = getDb();
      db.prepare(
        `INSERT OR REPLACE INTO unit_variants (id, datasheet_id, unit_size, label, pts_override, leader_id, entries_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        dsId,
        unitSize,
        label,
        ptsOverride !== null && Number.isFinite(ptsOverride) && ptsOverride > 0 ? Math.round(ptsOverride) : null,
        leaderId,
        JSON.stringify(entries),
        new Date().toISOString()
      );
      res.json({ ok: true, id });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Variante konnte nicht gespeichert werden.' });
    }
  });

  app.delete('/api/variants/:id', (req, res) => {
    try {
      const db = getDb();
      db.prepare(`DELETE FROM unit_variants WHERE id = ?`).run(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Variante konnte nicht gelöscht werden.' });
    }
  });

  app.post('/api/archetypes/weights', (req, res) => {
    try {
      const weights = req.body?.weights;
      if (!weights || typeof weights !== 'object') {
        res.status(400).json({ error: 'Gewichtungen fehlen.' });
        return;
      }
      const db = getDb();
      const upd = db.prepare(`UPDATE target_archetypes SET weight_manual = ? WHERE id = ?`);
      const tx = db.transaction(() => {
        for (const [id, val] of Object.entries(weights as Record<string, number>)) {
          const num = Number(val);
          if (Number.isFinite(num) && num >= 0 && num <= 100) {
            upd.run(num, id);
          }
        }
      });
      tx();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Speichern fehlgeschlagen.' });
    }
  });

  app.delete('/api/parse-issues/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'Ungültige ID.' });
        return;
      }
      getDb().prepare(`DELETE FROM parse_issues WHERE id = ?`).run(id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Löschen fehlgeschlagen.' });
    }
  });

  app.post('/api/clear-demo', (_req, res) => {
    try {
      const summary = clearAllDemoData();
      res.json({ ok: true, summary });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Entfernen fehlgeschlagen.' });
    }
  });

  app.post('/api/reset-demo', (_req, res) => {
    try {
      seedIfEmpty(true);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Reset fehlgeschlagen.' });
    }
  });

  // =========================================================================
  // VITE / STATIC SERVING
  // =========================================================================

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: disableHmr ? false : { server: httpServer },
        hmr: !disableHmr,
        watch: disableHmr ? null : {},
      },
      appType: 'spa',
    });

    if (disableHmr) {
      const NO_HMR_VITE_CLIENT = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay {}
`;
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(NO_HMR_VITE_CLIENT);
      });
    }

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`40k Meta- & Mathhammer-Analyzer running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
