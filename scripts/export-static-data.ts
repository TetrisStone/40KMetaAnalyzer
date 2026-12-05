import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const dbPath = path.resolve(process.cwd(), 'data', '40k.sqlite');
const outPath = path.resolve(process.cwd(), 'public', 'static-bootstrap.json');

if (!fs.existsSync(dbPath)) {
  if (fs.existsSync(outPath)) {
    console.log(
      '[export-static-data] data/40k.sqlite not found -> keeping existing public/static-bootstrap.json.'
    );
    process.exit(0);
  }
  console.error('[export-static-data] Neither data/40k.sqlite nor public/static-bootstrap.json exists.');
  process.exit(1);
}

const { getAllSanitizedListTexts, getBootstrapPayload } = await import('../src/server/db');
const payload = getBootstrapPayload();

if (payload.datasheets.length === 0 && fs.existsSync(outPath)) {
  console.log(
    '[export-static-data] SQLite database is empty -> keeping existing public/static-bootstrap.json.'
  );
  process.exit(0);
}

// Strip bulky raw army list text from initial bootstrap to keep initial load ultra-compact
const slimPayload = {
  ...payload,
  lists: payload.lists.map(({ raw_text: _raw, ...rest }) => ({
    ...rest,
    raw_text: '',
  })),
  metaStatus: {
    ...payload.metaStatus,
    heraldConfigured: false,
  },
};

const json = JSON.stringify(slimPayload);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, json, 'utf8');

// Export strictly anonymized list texts into a separate lazy-loaded JSON file
const listTextsPath = path.resolve(process.cwd(), 'public', 'static-list-texts.json');
const sanitizedTexts = getAllSanitizedListTexts();
const textsJson = JSON.stringify(sanitizedTexts);
fs.writeFileSync(listTextsPath, textsJson, 'utf8');

const rawMb = (Buffer.byteLength(json) / 1024 / 1024).toFixed(2);
const gzKb = (zlib.gzipSync(json).length / 1024).toFixed(0);
const txtMb = (Buffer.byteLength(textsJson) / 1024 / 1024).toFixed(2);
const txtGzKb = (zlib.gzipSync(textsJson).length / 1024).toFixed(0);
console.log(
  `[export-static-data] Exported snapshot "${payload.activeSnapshot}" ` +
    `(${payload.datasheets.length} Datasheets, ${payload.events.length} Events, ${payload.lists.length} Lists) ` +
    `-> public/static-bootstrap.json (${rawMb} MB raw, ~${gzKb} KB gzip) + ` +
    `public/static-list-texts.json (${txtMb} MB raw, ~${txtGzKb} KB gzip).`
);
