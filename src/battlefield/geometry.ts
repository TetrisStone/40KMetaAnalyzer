/** Ebene Geometrie für das Battle-Test-Schlachtfeld. Alle Längen in Zoll, y zeigt nach unten. */
export type Pt = [number, number];
export type Poly = Pt[];

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const MM_PER_INCH = 25.4;

export function rotate(p: Pt, deg: number): Pt {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
}

/** Spiegeln (optional), drehen, verschieben. */
export function place(poly: Poly, x: number, y: number, deg: number, mirror: Pt = [1, 1]): Poly {
  return poly.map((p) => {
    const [rx, ry] = rotate([p[0] * mirror[0], p[1] * mirror[1]], deg);
    return [rx + x, ry + y];
  });
}

export function bbox(poly: Poly): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of poly) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

export function boxesOverlap(a: Box, b: Box, pad = 0): boolean {
  return a.x0 <= b.x1 + pad && b.x0 <= a.x1 + pad && a.y0 <= b.y1 + pad && b.y0 <= a.y1 + pad;
}

/** Schneidet die Strecke a→b das Rechteck? (schneller Vorabtest) */
export function segmentHitsBox(a: Pt, b: Pt, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 2; i++) {
    const lo = i === 0 ? box.x0 : box.y0;
    const hi = i === 0 ? box.x1 : box.y1;
    const d = b[i] - a[i];
    if (Math.abs(d) < 1e-12) {
      if (a[i] < lo || a[i] > hi) return false;
      continue;
    }
    const p = (lo - a[i]) / d;
    const q = (hi - a[i]) / d;
    t0 = Math.max(t0, Math.min(p, q));
    t1 = Math.min(t1, Math.max(p, q));
    if (t0 > t1) return false;
  }
  return true;
}

export function centroid(poly: Poly): Pt {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    const c = x0 * y1 - x1 * y0;
    a += c;
    cx += (x0 + x1) * c;
    cy += (y0 + y1) * c;
  }
  if (Math.abs(a) < 1e-9) return poly[0];
  return [cx / (3 * a), cy / (3 * a)];
}

export function pointInPoly(p: Pt, poly: Poly): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

export function segmentsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const den = cross(rx, ry, sx, sy);
  if (Math.abs(den) < 1e-12) return false;
  const t = cross(c[0] - a[0], c[1] - a[1], sx, sy) / den;
  const u = cross(c[0] - a[0], c[1] - a[1], rx, ry) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

export function polysOverlap(a: Poly, b: Poly): boolean {
  if (!boxesOverlap(bbox(a), bbox(b))) return false;
  if (pointInPoly(a[0], b) || pointInPoly(b[0], a)) return true;
  for (let i = 0; i < a.length; i++) {
    const a2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      if (segmentsIntersect(a[i], a2, b[j], b[(j + 1) % b.length])) return true;
    }
  }
  return false;
}

/** Liegt `inner` vollständig in `outer`? */
export function polyWithin(inner: Poly, outer: Poly): boolean {
  if (!inner.every((p) => pointInPoly(p, outer))) return false;
  for (let i = 0; i < inner.length; i++) {
    const n = inner[(i + 1) % inner.length];
    for (let j = 0; j < outer.length; j++) {
      if (segmentsIntersect(inner[i], n, outer[j], outer[(j + 1) % outer.length])) return false;
    }
  }
  return true;
}

export function pointSegDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t =
    l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Kürzester Abstand zweier Umrisse (0 bei Überlappung). */
export function polyDistance(a: Poly, b: Poly): number {
  if (polysOverlap(a, b)) return 0;
  let best = Infinity;
  for (let i = 0; i < a.length; i++) {
    const a2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      const b2 = b[(j + 1) % b.length];
      best = Math.min(best, pointSegDist(a[i], b[j], b2), pointSegDist(b[j], a[i], a2));
    }
  }
  return best;
}

export function convexHull(points: Poly): Poly {
  const pts = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  if (pts.length < 4) return pts;
  const half = (src: Poly): Poly => {
    const out: Poly = [];
    for (const p of src) {
      while (out.length >= 2) {
        const a = out[out.length - 2];
        const b = out[out.length - 1];
        if (cross(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(pts), ...half([...pts].reverse())];
}

/** Alle Punkte, die höchstens `r` vom Umriss entfernt sind (Umriss wird als konvex genähert). */
export function offsetPoly(poly: Poly, r: number, steps = 72): Poly {
  if (r <= 0) return convexHull(poly);
  // Umkreisradius so wählen, dass das Vieleck den echten Kreis im Mittel trifft.
  const k = 1 / Math.cos(Math.PI / steps / 2);
  const pts: Poly = [];
  for (const p of convexHull(poly)) {
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      pts.push([p[0] + Math.cos(a) * r * k, p[1] + Math.sin(a) * r * k]);
    }
  }
  return convexHull(pts);
}

/**
 * Abschnitte (als Parameter 0…1) der Strecke a→b, die im Inneren des Vielecks liegen.
 */
export function insideIntervals(a: Pt, b: Pt, poly: Poly): Array<[number, number]> {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const n = poly.length;
  // Schnitte mit dem Strahl ab a; ihre Anzahl sagt zugleich, ob a innen liegt (Paritätsregel).
  let ts: number[] | null = null;
  let j = n - 1;
  let sj = rx * (poly[j][1] - a[1]) - ry * (poly[j][0] - a[0]);
  for (let i = 0; i < n; i++) {
    const si = rx * (poly[i][1] - a[1]) - ry * (poly[i][0] - a[0]);
    if (si > 0 !== sj > 0) {
      const k = sj / (sj - si);
      const x = poly[j][0] + (poly[i][0] - poly[j][0]) * k - a[0];
      const y = poly[j][1] + (poly[i][1] - poly[j][1]) * k - a[1];
      const t = Math.abs(rx) > Math.abs(ry) ? x / rx : y / ry;
      if (t > 0) (ts ??= []).push(t);
    }
    j = i;
    sj = si;
  }
  if (!ts) return [];
  ts.sort((p, q) => p - q);
  const out: Array<[number, number]> = [];
  let start = ts.length % 2 === 1 ? 0 : -1;
  for (const t of ts) {
    if (start < 0) {
      if (t >= 1) break;
      start = t;
    } else {
      out.push([start, Math.min(1, t)]);
      start = -1;
      if (t >= 1) break;
    }
  }
  return out;
}

/** Schiebt jede Kante um `d` nach außen (kleine Beträge, beliebige einfache Vielecke). */
export function grow(poly: Poly, d: number): Poly {
  let area = 0;
  poly.forEach(([x, y], i) => {
    const [x2, y2] = poly[(i + 1) % poly.length];
    area += x * y2 - x2 * y;
  });
  const sign = area > 0 ? 1 : -1;
  const normal = (a: Pt, b: Pt): Pt => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(sign * (b[1] - a[1])) / l, (-sign * (b[0] - a[0])) / l];
  };
  return poly.map((p, i) => {
    const n1 = normal(poly[(i + poly.length - 1) % poly.length], p);
    const n2 = normal(p, poly[(i + 1) % poly.length]);
    const k = d / Math.max(0.35, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k];
  });
}

export function polyPath(poly: Poly): string {
  return `M${poly.map((p) => `${p[0].toFixed(3)} ${p[1].toFixed(3)}`).join('L')}Z`;
}
