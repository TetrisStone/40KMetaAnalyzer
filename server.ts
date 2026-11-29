import 'dotenv/config';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { clearAllDemoData, getBootstrapPayload, getDb } from './src/server/db';
import { seedIfEmpty } from './src/server/seedData';
import {
  fetchHeraldEvent,
  fetchWahapediaLive,
  ingestWahapediaFiles,
  parseArmyListText,
  rebuildWahapediaFromRaw,
} from './src/server/importers';
import { runMandatoryEngineTests } from './src/engine/tests';

async function startServer() {
  // Initialize SQLite DB and seed starter 11th-Ed dataset if empty
  seedIfEmpty(false);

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

  app.post('/api/import/herald/event', async (req, res) => {
    try {
      const eventId = typeof req.body?.eventId === 'string' ? req.body.eventId.trim() : '';
      if (!eventId) {
        res.status(400).json({ error: 'Bitte eine Tabletop-Herald Event-ID angeben.' });
        return;
      }
      const result = await fetchHeraldEvent(eventId);
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Herald-Abruf fehlgeschlagen.' });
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

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`40k Meta- & Mathhammer-Analyzer running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
