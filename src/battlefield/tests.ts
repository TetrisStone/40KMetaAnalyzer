import { EngineTestCaseResult } from '../engine/tests';
import { DEFAULT_CTX, EMPTY_MODS, TargetProfile, WeaponProfile, crunchBatches } from '../engine/crunch';
import { constDist, parseDiceExpr } from '../engine/dice';
import { DEFAULT_11TH_RULES, FORCE_DISPOSITIONS } from '../engine/rules';
import { parseBaseSize, placeBase } from './bases';
import { computeReach, rollAttack } from './combat';
import { place, pointInPoly, polyDistance, polysOverlap, polyWithin, Poly, Pt } from './geometry';
import { makeObserver, sightBetween, sightStatus, visibilityPolygon } from './los';
import { DatasheetFull } from '../types/domain';
import { autoDeploy, BattleUnit, DsMap, modelPoly } from './army';
import { tacticalDeploy, unitExposure, UnitRating, UNKNOWN_THREAT } from './deploy';
import { isOnTable, layoutTray, offTableToReserve } from './tray';
import { BOARD_H, BOARD_W, buildMap, LAYOUTS, layoutsFor, pieceCorners } from './maps';

/** Tests für Karten, Sichtlinien und Reichweiten des Battle Test. */
export function runBattlefieldTests(): EngineTestCaseResult[] {
  const out: EngineTestCaseResult[] = [];
  const add = (id: string, name: string, expected: string, actual: string, passed: boolean) =>
    out.push({ id, name, expected, actual, passed });

  // B1: jedes im Event Companion gedruckte Maß gegen die gespeicherten Koordinaten
  {
    let n = 0;
    let within1mm = 0;
    let worst = 0;
    let worstPage = 0;
    for (const l of LAYOUTS) {
      for (const [pi, ci, edge, inches] of l.dims) {
        const [x, y] = pieceCorners(l.pieces[pi])[ci];
        const v = edge === 'L' ? x : edge === 'R' ? BOARD_W - x : edge === 'T' ? y : BOARD_H - y;
        const err = Math.abs(v - inches);
        n++;
        if (err <= 1 / 25.4) within1mm++;
        if (err > worst) {
          worst = err;
          worstPage = l.page;
        }
      }
    }
    add(
      'B1', 'Alle 45 Karten: gedruckte Geländemaße des Event Companion',
      'Abweichung ≤ 2,5 mm, mindestens 99 % ≤ 1 mm',
      `${n} Maße · ${((within1mm / n) * 100).toFixed(1)} % ≤ 1 mm · max ${(worst * 25.4).toFixed(1)} mm (S. ${worstPage})`,
      n > 600 && worst * 25.4 <= 2.5 && within1mm / n >= 0.99
    );
  }

  // B2: je Dispositions-Paarung genau die drei Layouts A, B, C
  {
    let ok = 0;
    let total = 0;
    for (let i = 0; i < FORCE_DISPOSITIONS.length; i++) {
      for (let j = i; j < FORCE_DISPOSITIONS.length; j++) {
        total++;
        const letters = layoutsFor(FORCE_DISPOSITIONS[i], FORCE_DISPOSITIONS[j]).map((l) => l.letter);
        const swapped = layoutsFor(FORCE_DISPOSITIONS[j], FORCE_DISPOSITIONS[i]).map((l) => l.id);
        if (letters.join('') === 'ABC' && swapped.length === 3) ok++;
      }
    }
    add('B2', 'Dispositions-Paarung → 3 Layouts', '15/15', `${ok}/${total}`, ok === 15 && total === 15);
  }

  // B3: Gelände liegt auf dem Tisch, 16 Grundflächen je Karte
  {
    let bad = 0;
    for (const l of LAYOUTS) {
      const m = buildMap(l);
      const inBoard = (p: Poly) =>
        p.every(([x, y]) => x > -0.01 && y > -0.01 && x < BOARD_W + 0.01 && y < BOARD_H + 0.01);
      if (m.pieces.length !== 16 || !m.pieces.every((p) => inBoard(p.poly))) bad++;
    }
    add('B3', '16 Grundflächen je Karte, alle auf 44″ × 60″', '0 Fehler', `${bad} Fehler`, bad === 0);
  }

  // B4: Base-Größen
  {
    const r = parseBaseSize('32mm')!;
    const o = parseBaseSize('75 x 42mm')!;
    const d = polyDistance(placeBase(r, 10, 10, 0), placeBase(r, 10 + 6 + 32 / 25.4, 10, 0));
    add(
      'B4', 'Base-Größen (32 mm rund, 75 × 42 mm oval) & Abstand Base zu Base',
      '1.260″ · 2.953 × 1.654″ · 6.00″',
      `${r.w.toFixed(3)}″ · ${o.l.toFixed(3)} × ${o.w.toFixed(3)}″ · ${d.toFixed(2)}″`,
      Math.abs(r.w - 1.26) < 0.001 && Math.abs(o.l - 2.953) < 0.001 && Math.abs(d - 6) < 0.01
    );
  }

  // Sichtlinien auf einer echten Karte: eine Zone mit Dense-Gelände aussuchen
  const map = buildMap(LAYOUTS[0]);
  const base = parseBaseSize('32mm')!;
  const at = (x: number, y: number) => makeObserver(map, placeBase(base, x, y, 0), [x, y]);

  // B5: Obscuring – hinter der Zone unsichtbar, in der Zone sichtbar
  {
    // Turm-Zone (long) um (7.05, 15.25), Blick von unten nach oben
    const area = map.areas.find((a) => Math.hypot(a.center[0] - 7.05, a.center[1] - 15.25) < 0.3)!;
    const from = at(area.center[0], area.box.y1 + 3);
    const behind = at(area.center[0], area.box.y0 - 1.2);
    const inside = at(area.box.x0 + 1.2, area.box.y1 - 0.4);
    const noWalls = { walls: false };
    const a = sightBetween(map, from, behind, noWalls).visible;
    const b = sightBetween(map, from, inside, noWalls).visible;
    add(
      'B5', 'Obscuring (13.10): hinter der Zone verdeckt, in der Zone sichtbar',
      'verdeckt · sichtbar', `${a ? 'sichtbar' : 'verdeckt'} · ${b ? 'sichtbar' : 'verdeckt'}`, !a && b
    );
  }

  // B6: Hidden – Infanterie in Dense-Zone erst ab 15″ sichtbar, nach Beschuss immer
  {
    const area = map.areas.find((a) => Math.hypot(a.center[0] - 7.05, a.center[1] - 15.25) < 0.3)!;
    const target = at(area.box.x0 + 1.2, area.box.y1 - 0.4);
    const inf = { keywords: ['Infantry'], shotRecently: false };
    let far = '';
    let near = '';
    let shot = '';
    for (let y = target.center[1] + 3; y < 58; y += 0.5) {
      const o = at(target.center[0], y);
      const s = sightStatus(map, o, target, inf, { walls: false });
      if (s.status === 'blocked') continue;
      if (s.distance <= 15) near = s.status;
      else if (!far) {
        far = s.status;
        shot = sightStatus(map, o, target, { ...inf, shotRecently: true }, { walls: false }).status;
      }
    }
    add(
      'B6', 'Hidden (13.09): Infanterie in Dense-Zone', '≤15″ cover · >15″ hidden · nach Schuss cover',
      `≤15″ ${near} · >15″ ${far} · nach Schuss ${shot}`,
      near === 'cover' && far === 'hidden' && shot === 'cover'
    );
  }

  // B7: Dense-Wand blockiert auch innerhalb derselben Zone
  {
    const wall = map.parts.find((p) => p.name === 'AB')!;
    const w = wall.solids.map((s) => {
      const xs = s.map((p) => p[0]);
      const ys = s.map((p) => p[1]);
      return { s, l: Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) };
    }).sort((a, b) => b.l - a.l)[0].s;
    const cx = w.reduce((s, p) => s + p[0], 0) / 4;
    const cy = w.reduce((s, p) => s + p[1], 0) / 4;
    // Normale der langen Seite
    const e = [0, 1, 2, 3]
      .map((i): Pt => [w[(i + 1) % 4][0] - w[i][0], w[(i + 1) % 4][1] - w[i][1]])
      .sort((a, b) => Math.hypot(b[0], b[1]) - Math.hypot(a[0], a[1]))[0];
    const len = Math.hypot(e[0], e[1]);
    const nx = -e[1] / len;
    const ny = e[0] / len;
    const a = at(cx + nx * 0.9, cy + ny * 0.9);
    const b = at(cx - nx * 0.9, cy - ny * 0.9);
    const on = sightBetween(map, a, b, { walls: true }).visible;
    const off = sightBetween(map, a, b, { walls: false }).visible;
    add(
      'B7', 'Solid (13.11): Dense-Wand blockiert in derselben Zone', 'mit Wand verdeckt · ohne sichtbar',
      `mit Wand ${on ? 'sichtbar' : 'verdeckt'} · ohne ${off ? 'sichtbar' : 'verdeckt'}`, !on && off
    );
  }

  // B8: Sichtfläche und Modell-zu-Modell-Prüfung stimmen überein (Stichproben je Karte)
  {
    let bad = 0;
    let n = 0;
    for (const l of LAYOUTS.filter((_, i) => i % 5 === 0)) {
      const m = buildMap(l);
      const p: Pt = [22, 58.5];
      const own = new Set<number>();
      const region = visibilityPolygon(m, p, own, { walls: true });
      const dot = place([[-0.01, -0.01], [0.01, -0.01], [0.01, 0.01], [-0.01, 0.01]], 0, 0, 0);
      for (let x = 1.3; x < 44; x += 3.1) {
        for (let y = 1.3; y < 57; y += 3.1) {
          const t = makeObserver(m, dot.map(([a, b]) => [a + x, b + y] as Pt), [x, y]);
          const o = { poly: dot.map(([a, b]) => [a + p[0], b + p[1]] as Pt), points: [p], areaIds: own, center: p };
          const direct = sightBetween(m, o, t, { walls: true }).full;
          const any = sightBetween(m, o, t, { walls: true }).visible;
          // Punkte in einer Wand sind kein Standplatz
          if (m.parts.some((q) => q.solids.some((w) => pointInPoly([x, y], w)))) continue;
          const inPoly = [region.main, ...region.extra].some((r) => polyDistance(t.poly, r) === 0);
          n++;
          // Grenzfälle (teilweise sichtbar) dürfen in beide Richtungen fallen
          if (direct === any && direct !== inPoly) bad++;
        }
      }
    }
    add('B8', 'Sichtfläche = Einzelprüfung (Raster auf 9 Karten)', '≥ 99,5 % gleich',
      `${n - bad}/${n}`, bad / n <= 0.005);
  }

  // B9: Bedrohungsreichweiten
  {
    const gun = (range: number, assault: boolean): WeaponProfile => ({
      name: 'x', melee: false, range_in: range, attacks: constDist(1), skill: 3, s: 4, ap: 0,
      damage: constDist(1), kws: assault ? [{ kw: 'Assault' }] : [], count: 1,
    });
    const r = computeReach({
      move: 6, advance: 4, charge: 7, advanceAndCharge: false, weapons: [gun(24, false), gun(18, true)],
    });
    add(
      'B9', 'Bedrohung M6″, 24″-Waffe, 18″-Assault, Charge 7, Advance 4',
      'Schuss 30 · Advance+Assault 28 · Charge 13 (max 18)',
      `Schuss ${r.threatShoot} · Advance+Assault ${r.threatShootAdvance} · Charge ${r.threatCharge} (max ${r.threatChargeMax})`,
      r.threatShoot === 30 && r.threatShootAdvance === 28 && r.threatCharge === 13 && r.threatChargeMax === 18
    );
  }

  // B10: Würfelsimulator trifft im Mittel die Wahrscheinlichkeitsrechnung
  {
    let seed = 12345;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const target: TargetProfile = {
      t: 4, sv: 3, inv: null, w: 2, models: 10, keywords: ['INFANTRY'], fnp: 6,
    };
    const weapons: WeaponProfile[] = [
      {
        name: 'A', melee: false, range_in: 24, attacks: constDist(2), skill: 3, s: 5, ap: 1,
        damage: constDist(1), count: 10,
        kws: [{ kw: 'Lethal Hits' }, { kw: 'Sustained Hits', num: 1 }, { kw: 'Rapid Fire', num: 1 }],
      },
      {
        name: 'B', melee: false, range_in: 36, attacks: parseDiceExpr('D6').dist, skill: 4, s: 9, ap: 3,
        damage: parseDiceExpr('D3').dist, count: 2,
        kws: [{ kw: 'Devastating Wounds' }, { kw: 'Blast', num: 1 }, { kw: 'Twin-linked' }],
      },
    ];
    // Lethal Hits ist hier immer im Vorteil (Verwundung 3+), daher direkt vergleichbar
    const batches = [{ weapons, mods: { ...EMPTY_MODS, reroll_hits: 'ones' as const }, ctx: { ...DEFAULT_CTX, half_range: true } }];
    const exact = crunchBatches(batches, target, DEFAULT_11TH_RULES);
    const N = 6000;
    let dmg = 0;
    let kills = 0;
    for (let i = 0; i < N; i++) {
      const r = rollAttack(batches, target, DEFAULT_11TH_RULES, 2, rng);
      dmg += r.damage;
      kills += r.kills;
    }
    const a = dmg / N;
    const k = kills / N;
    add(
      'B10', 'Würfelsimulator vs. exakte Rechnung (6000 Angriffe)',
      `${exact.expectedDamage.toFixed(2)} Schaden · ${exact.expectedModelsKilled.toFixed(2)} Kills (± 2 %)`,
      `${a.toFixed(2)} Schaden · ${k.toFixed(2)} Kills`,
      Math.abs(a - exact.expectedDamage) / exact.expectedDamage < 0.02 &&
        Math.abs(k - exact.expectedModelsKilled) / exact.expectedModelsKilled < 0.025
    );
  }

  // B11: Ablagen neben dem Tisch, in jeder Drehung und an jeder Kante
  {
    const none: DsMap = new Map();
    const units: BattleUnit[] = [1, 5, 10, 20, 3, 6, 10, 10, 5, 5, 1, 1].map((n, i) => ({
      id: `u${i}`, side: 'own', name: `U${i}`, dsId: 'x', leaderId: null, size: n, reserve: true, shotTurn: null,
      models: Array.from({ length: n }, (_, k) => ({
        id: `u${i}-${k}`, dsId: 'x', line: '1', x: 0, y: 0, rot: 0, sx: 0, sy: 0, w: 1,
      })),
    }));
    let bad = 0;
    for (const rot of [0, 90, 180, 270] as const) {
      for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
        const t = layoutTray(units, edge, rot, none);
        const polys = units.flatMap((u) =>
          u.models.map((m) => modelPoly(none, { ...m, ...t.positions.get(m.id) }))
        );
        polys.forEach((p, i) => {
          if (p.some(([x, y]) => isOnTable(x, y))) bad++;
          for (let j = i + 1; j < polys.length; j++) if (polysOverlap(p, polys[j])) bad++;
        });
      }
    }
    const off = offTableToReserve([
      { ...units[1], reserve: false, models: units[1].models.map((m) => ({ ...m, x: -5, y: 10 })) },
      { ...units[1], reserve: false, models: units[1].models.map((m, i) => ({ ...m, x: i ? -5 : 5, y: 10 })) },
    ]).map((u) => u.reserve);
    add(
      'B11', 'Ablage neben dem Tisch: nichts überlappt oder ragt aufs Feld',
      '0 Fehler · ganz daneben = Reserve, teilweise nicht',
      `${bad} Fehler · ${off[0]}/${off[1]}`,
      bad === 0 && off[0] && !off[1]
    );
  }

  // B12: Taktische Aufstellung bleibt regelkonform und steht verdeckter als die einfache
  {
    const sheet = (id: string, keywords: string[], m: number, range: number, abilities: string[]) =>
      ({
        id, name: id, keywords, factionKeywords: [], leaderIds: [],
        costs: [], wargearCosts: [], loadouts: [], variants: [], ledDatasheetIds: [],
        models: [{ line: '1', m, oc: 2, w: 3, base_size: '' }],
        weapons: [{ melee: range === 0, range_in: range, keywords: [] }],
        abilities: abilities.map((name) => ({ name, parameter: '', type: 'Core' })),
      }) as unknown as DatasheetFull;
    const sheets = [
      sheet('tank', ['Vehicle'], 10, 48, []), sheet('melee', ['Infantry'], 6, 0, []),
      sheet('cheap', ['Infantry'], 6, 24, []), sheet('infil', ['Infantry'], 6, 24, ['Infiltrators']),
      sheet('slow', ['Infantry'], 5, 0, ['Deep Strike']),
    ];
    const dsMap = new Map(sheets.map((d) => [d.id, d]));
    const units: BattleUnit[] = sheets.map((d, i) => ({
      id: d.id, side: 'own', name: d.name, dsId: d.id, leaderId: null, size: i ? 5 : 1, reserve: true, shotTurn: null,
      models: Array.from({ length: i ? 5 : 1 }, (_, k) => ({
        id: `${d.id}-${k}`, dsId: d.id, line: '1', x: 0, y: 0, rot: 0, sx: 0, sy: 0, w: 3,
      })),
    }));
    const ratings = new Map<string, UnitRating>([
      ['tank', { role: 'Hammer', ranged: 100, melee: 5, pts: 200 }],
      ['melee', { role: 'Hammer', ranged: 0, melee: 100, pts: 200 }],
      ['cheap', { role: 'Utility', ranged: 5, melee: 5, pts: 80 }],
      ['infil', { role: 'Utility', ranged: 5, melee: 5, pts: 80 }],
      ['slow', { role: 'Hammer & Anvil', ranged: 0, melee: 100, pts: 250 }],
    ]);
    let bad = 0;
    let smart = 0;
    let plain = 0;
    let reserved = 0;
    for (const layout of [LAYOUTS[0], LAYOUTS[22], LAYOUTS[44]]) {
      const map = buildMap(layout);
      const done = tacticalDeploy({ units, enemyOnTable: [], role: 'defender', map, dsMap, ratings, threat: UNKNOWN_THREAT });
      const seen = (us: BattleUnit[]) =>
        us.filter((u) => !u.reserve && u.id !== 'infil').reduce((s, u) => s + unitExposure(u, map, 'defender', dsMap).start, 0);
      smart += seen(done);
      plain += seen(autoDeploy(units.filter((u) => u.id !== 'slow'), map.zones.defender, map, dsMap));
      if (done.find((u) => u.id === 'slow')!.reserve) reserved++;
      const polys = done.filter((u) => !u.reserve).flatMap((u) => u.models.map((m) => ({ u, p: modelPoly(dsMap, m) })));
      polys.forEach(({ u, p }, i) => {
        const ok = u.id === 'infil' ? polyDistance(p, map.zones.attacker) > 8 : polyWithin(p, map.zones.defender);
        if (!ok || polys.slice(i + 1).some((q) => polysOverlap(p, q.p))) bad++;
      });
    }
    add(
      'B12', 'Taktische Aufstellung: regelkonform, verdeckter, langsame Deep-Strike-Einheiten in Reserve',
      '0 Verstöße · nicht offener als einfach · 3/3 in Reserve',
      `${bad} Verstöße · ${smart.toFixed(3)} statt ${plain.toFixed(3)} · ${reserved}/3`,
      bad === 0 && smart <= plain && reserved === 3
    );
  }

  return out;
}
