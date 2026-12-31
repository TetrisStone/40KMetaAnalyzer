import { DatasheetFull, DatasheetModel } from '../types/domain';
import rawGeo from './data/unitGeometry.json';
import { MM_PER_INCH, place, Poly } from './geometry';

interface UnitGeo {
  /** Hüllen-Umriss (40kdc-data) für Modelle ohne Base. */
  hull?: string;
  /** Ersatz für fehlende Base-Angabe. */
  base?: string;
  /** Geschätzte Grundfläche [Breite, Länge] in Zoll. */
  est?: [number, number];
  /** Zusammensetzung je Einheitengröße: [Modell-Zeile, Anzahl][] */
  comp?: Record<string, Array<[string, number]>>;
}

const GEO = rawGeo as unknown as { units: Record<string, UnitGeo>; hulls: Record<string, Poly> };

export interface BaseShape {
  kind: 'round' | 'oval' | 'rect' | 'hull';
  /** Breite × Länge in Zoll; „vorne“ zeigt bei Drehung 0° nach oben. */
  w: number;
  l: number;
  poly: Poly;
  label: string;
  flying: boolean;
  /** true = keine offizielle Größe vorhanden, Maß ist geschätzt. */
  estimated: boolean;
}

function ellipse(w: number, l: number, steps = 40): Poly {
  const out: Poly = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    out.push([(Math.cos(a) * w) / 2, (Math.sin(a) * l) / 2]);
  }
  return out;
}

function rect(w: number, l: number): Poly {
  return [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]];
}

/** Liest Wahapedia-Angaben wie „32mm“, „75 x 42mm“ oder „60mm flying base“. */
export function parseBaseSize(raw: string): BaseShape | null {
  const s = raw.trim().toLowerCase();
  const flying = s.includes('flying');
  const oval = s.match(/([\d.]+)\s*[x×]\s*([\d.]+)\s*mm/);
  if (oval) {
    const a = Number(oval[1]);
    const b = Number(oval[2]);
    const l = Math.max(a, b) / MM_PER_INCH;
    const w = Math.min(a, b) / MM_PER_INCH;
    return {
      kind: 'oval', w, l, poly: ellipse(w, l), flying, estimated: false,
      label: `${Math.max(a, b)} × ${Math.min(a, b)} mm oval${flying ? ' (Flugbase)' : ''}`,
    };
  }
  const round = s.match(/([\d.]+)\s*mm/);
  if (round) {
    const d = Number(round[1]) / MM_PER_INCH;
    return {
      kind: 'round', w: d, l: d, poly: ellipse(d, d), flying, estimated: false,
      label: `${Number(round[1])} mm rund${flying ? ' (Flugbase)' : ''}`,
    };
  }
  return null;
}

const FALLBACK = parseBaseSize('32mm')!;
const cache = new Map<string, BaseShape>();

export function baseForModel(ds: DatasheetFull, model: DatasheetModel | undefined): BaseShape {
  const raw = model?.base_size ?? '';
  const key = `${ds.id}|${raw}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const geo = GEO.units[ds.id];
  let shape = parseBaseSize(raw) ?? (geo?.base ? parseBaseSize(geo.base) : null);
  if (!shape && geo?.hull && GEO.hulls[geo.hull]) {
    const poly = GEO.hulls[geo.hull];
    const xs = poly.map((p) => p[0]);
    const ys = poly.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs);
    const l = Math.max(...ys) - Math.min(...ys);
    shape = {
      kind: 'hull', w, l, poly, flying: false, estimated: false,
      label: `Hülle ca. ${w.toFixed(1)} × ${l.toFixed(1)}″ (ohne Base)`,
    };
  }
  if (!shape) {
    const isBig = ds.keywords.some((k) => /^(vehicle|monster)$/i.test(k));
    const dims = geo?.est ?? (isBig ? ([4, 5.5] as [number, number]) : null);
    shape = dims
      ? {
          kind: 'rect', w: dims[0], l: dims[1], poly: rect(dims[0], dims[1]), flying: false,
          estimated: true, label: `ca. ${dims[0]} × ${dims[1]}″ (geschätzt)`,
        }
      : { ...FALLBACK, estimated: true, label: '32 mm rund (geschätzt)' };
  }
  cache.set(key, shape);
  return shape;
}

export function placeBase(base: BaseShape, x: number, y: number, rot: number): Poly {
  return place(base.poly, x, y, rot);
}

/** Modell-Zeilen einer Einheit in Reihenfolge; ohne hinterlegte Zusammensetzung nur Zeile 1. */
export function compositionLines(ds: DatasheetFull, size: number): string[] {
  const first = ds.models[0]?.line ?? '1';
  const comp = GEO.units[ds.id]?.comp;
  if (!comp || ds.models.length < 2) return Array.from({ length: size }, () => first);
  const known = Object.keys(comp).map(Number);
  const exact = comp[String(size)];
  const src =
    exact ?? comp[String(known.sort((a, b) => Math.abs(a - size) - Math.abs(b - size))[0])] ?? [];
  const valid = new Set(ds.models.map((m) => m.line));
  const out: string[] = [];
  for (const [line, n] of src) {
    for (let i = 0; i < n && out.length < size; i++) out.push(valid.has(line) ? line : first);
  }
  const filler = src.length > 0 ? [...src].sort((a, b) => b[1] - a[1])[0][0] : first;
  while (out.length < size) out.push(valid.has(filler) ? filler : first);
  return out;
}
