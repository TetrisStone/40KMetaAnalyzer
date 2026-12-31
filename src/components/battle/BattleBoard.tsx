import React, { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { BaseShape } from '../../battlefield/bases';
import { polyPath, Poly, Pt } from '../../battlefield/geometry';
import { SightStatus, VisibleRegion } from '../../battlefield/los';
import { BattleMap, BOARD_H, BOARD_W, ObjectiveKind, pieceCorners } from '../../battlefield/maps';
import { SideId } from '../../battlefield/army';
import { BoardRotation, toScreen, Tray } from '../../battlefield/tray';

export const SIDE_COLORS: Record<SideId, { fill: string; stroke: string }> = {
  own: { fill: '#0369a1', stroke: '#7dd3fc' },
  enemy: { fill: '#9f1239', stroke: '#fda4af' },
};

export const DENSE_COLOR = '#22c55e';
export const LIGHT_COLOR = '#fb923c';

export const WARN_COLOR = '#ff3b30';

const STATUS_COLORS: Record<SightStatus, string> = {
  visible: '#4ade80',
  cover: '#facc15',
  hidden: '#c084fc',
  blocked: '#64748b',
};

const OBJECTIVE_LETTERS: Record<ObjectiveKind, string> = {
  'attacker-home': 'H', 'defender-home': 'H', central: 'Z', expansion: 'E',
};

export interface BoardToken {
  id: string;
  side: SideId;
  x: number;
  y: number;
  rot: number;
  base: BaseShape;
  label: string;
  title: string;
  leader: boolean;
  wounds: string;
  selected: boolean;
  targeted: boolean;
  warn: boolean;
  status: SightStatus | null;
  inRange: boolean;
  /** Startposition, falls eine Bewegungsspur gezeigt werden soll. */
  from: Pt | null;
}

export interface BoardRing {
  key: string;
  color: string;
  dashed: boolean;
  polys: Poly[];
}

export interface BoardRegion {
  region: VisibleRegion[];
  clip: Poly | null;
}

export interface BoardHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
}

export interface BoardProps {
  ref?: React.Ref<BoardHandle>;
  map: BattleMap;
  rotation: BoardRotation;
  tokens: BoardToken[];
  rings: BoardRing[];
  sight: BoardRegion[];
  attackerSide: SideId;
  trays: Record<SideId, Tray & { title: string }>;
  /** Hervorgehobene Einheit (aus der Einheitenliste). */
  focus: { id: string; at: Pt; r: number } | null;
  showDims: boolean;
  showGrid: boolean;
  objectiveControl: Map<number, { own: number; enemy: number }>;
  targetLine: { a: Pt; b: Pt; label: string } | null;
  dragLabel: { at: Pt; text: string; bad: boolean } | null;
  tool: 'select' | 'measure';
  /** Mehrfachauswahl: Tippen ergänzt, Ziehen auf freier Fläche zieht einen Rahmen. */
  multi: boolean;
  onTap: (id: string, additive: boolean, whole: boolean) => void;
  onEmptyTap: () => void;
  onDrag: (id: string, dx: number, dy: number, done: boolean) => void;
  onDragCancel: () => void;
  onMarquee: (a: Pt, b: Pt) => void;
}

const MATRIX: Record<BoardRotation, string> = {
  0: 'matrix(1 0 0 1 0 0)',
  90: `matrix(0 -1 1 0 0 ${BOARD_W})`,
  180: `matrix(-1 0 0 -1 ${BOARD_W} ${BOARD_H})`,
  270: `matrix(0 1 -1 0 ${BOARD_H} 0)`,
};
/** Drehung, die Text auf dem gedrehten Tisch wieder aufrecht stellt. */
const UPRIGHT: Record<BoardRotation, number> = { 0: 0, 90: 90, 180: 180, 270: -90 };

const Label: React.FC<{
  x: number;
  y: number;
  up: number;
  size: number;
  fill: string;
  children: React.ReactNode;
  weight?: number;
  halo?: boolean;
}> = ({ x, y, up, size, fill, children, weight = 600, halo = false }) => (
  <text
    transform={`translate(${x} ${y}) rotate(${up})`}
    fontSize={size}
    fontWeight={weight}
    fill={fill}
    textAnchor="middle"
    dominantBaseline="central"
    stroke={halo ? '#0A0F1A' : undefined}
    strokeWidth={halo ? size * 0.4 : undefined}
    strokeLinejoin="round"
    paintOrder="stroke"
    style={{ pointerEvents: 'none', userSelect: 'none' }}
  >
    {children}
  </text>
);

function zoneLabelPos(id: string): Pt {
  switch (id) {
    case 'dawn-of-war':
      return [1.2, 30];
    case 'sweeping-engagement':
      return [1.2, 30];
    case 'crucible-of-battle':
      return [12, 1.2];
    case 'search-and-destroy':
      return [11, 1.2];
    default:
      return [22, 1.2];
  }
}

const Terrain = memo(function Terrain({
  map,
  up,
  attackerSide,
  showDims,
  showGrid,
}: {
  map: BattleMap;
  up: number;
  attackerSide: SideId;
  showDims: boolean;
  showGrid: boolean;
}) {
  const zones: Array<{ poly: Poly; side: SideId; text: string; at: Pt }> = [
    {
      poly: map.zones.attacker,
      side: attackerSide,
      text: `Angreifer · ${attackerSide === 'own' ? 'Du' : 'Gegner'}`,
      at: zoneLabelPos(map.layout.deployment),
    },
    {
      poly: map.zones.defender,
      side: attackerSide === 'own' ? 'enemy' : 'own',
      text: `Verteidiger · ${attackerSide === 'own' ? 'Gegner' : 'Du'}`,
      at: (([x, y]) => [BOARD_W - x, BOARD_H - y] as Pt)(zoneLabelPos(map.layout.deployment)),
    },
  ];
  const sideText = map.layout.deployment === 'dawn-of-war' || map.layout.deployment === 'sweeping-engagement';
  return (
    <g>
      <rect width={BOARD_W} height={BOARD_H} fill="#1b2536" />
      {showGrid && (
        <g stroke="#94a3b8" strokeWidth={0.025} opacity={0.22}>
          {Array.from({ length: BOARD_W - 1 }, (_, i) => (
            <line key={`v${i}`} x1={i + 1} x2={i + 1} y1={0} y2={BOARD_H} strokeWidth={(i + 1) % 6 ? 0.02 : 0.06} />
          ))}
          {Array.from({ length: BOARD_H - 1 }, (_, i) => (
            <line key={`h${i}`} y1={i + 1} y2={i + 1} x1={0} x2={BOARD_W} strokeWidth={(i + 1) % 6 ? 0.02 : 0.06} />
          ))}
        </g>
      )}
      {zones.map((z) => (
        <g key={z.text}>
          <path
            d={polyPath(z.poly)}
            fill={SIDE_COLORS[z.side].stroke}
            fillOpacity={0.1}
            stroke={SIDE_COLORS[z.side].stroke}
            strokeWidth={0.12}
            strokeOpacity={0.85}
          />
          <Label
            x={z.at[0]} y={z.at[1]} size={0.95} fill={SIDE_COLORS[z.side].stroke}
            up={sideText && (up === 0 || up === 180) ? up - 90 : !sideText && Math.abs(up) === 90 ? up - 90 : up}
          >
            {z.text}
          </Label>
        </g>
      ))}
      <g stroke="#cbd5e1" strokeWidth={0.07} opacity={0.45} strokeDasharray="0.15 0.45" strokeLinecap="round">
        <line x1={BOARD_W / 2} x2={BOARD_W / 2} y1={0} y2={BOARD_H} />
        <line x1={0} x2={BOARD_W} y1={BOARD_H / 2} y2={BOARD_H / 2} />
      </g>
      <line
        x1={map.territory[0][0]} y1={map.territory[0][1]} x2={map.territory[1][0]} y2={map.territory[1][1]}
        stroke="#f8fafc" strokeWidth={0.12} opacity={0.7} strokeDasharray="0.7 0.5"
      />
      {map.areas.map((a) => (
        <g key={a.id}>
          {a.polys.map((p, i) => (
            <path
              key={i}
              d={polyPath(p)}
              fill={a.objective ? '#a16207' : '#64748b'}
              fillOpacity={a.objective ? 0.34 : 0.32}
              stroke={a.objective ? '#fbbf24' : '#94a3b8'}
              strokeWidth={a.objective ? 0.14 : 0.07}
            />
          ))}
        </g>
      ))}
      {map.parts.map((p, i) => {
        const c = p.density === 'dense' ? DENSE_COLOR : LIGHT_COLOR;
        const walls = p.solids.length > 1;
        return (
          <g key={i}>
            <title>{`${p.label} (${p.density === 'dense' ? 'Dense' : 'Light'})`}</title>
            <path
              d={polyPath(p.poly)}
              fill={c}
              fillOpacity={p.density === 'light' ? 0.5 : walls ? 0.16 : 0.6}
              stroke={c}
              strokeWidth={0.05}
              strokeDasharray={p.density === 'light' ? '0.25 0.15' : undefined}
            />
            {walls && p.solids.map((w, j) => <path key={j} d={polyPath(w)} fill={c} />)}
          </g>
        );
      })}
      {showDims &&
        map.layout.dims.map(([pi, ci, edge, inches], i) => {
          const [x, y] = pieceCorners(map.layout.pieces[pi])[ci];
          const end: Pt =
            edge === 'L' ? [0, y] : edge === 'R' ? [BOARD_W, y] : edge === 'T' ? [x, 0] : [x, BOARD_H];
          const t = 0.45 + (i % 3) * 0.12;
          return (
            <g key={i}>
              <line x1={x} y1={y} x2={end[0]} y2={end[1]} stroke="#67e8f9" strokeWidth={0.045} opacity={0.75} />
              <circle cx={x} cy={y} r={0.14} fill="#67e8f9" />
              <Label x={x + (end[0] - x) * t} y={y + (end[1] - y) * t} up={up} size={0.75} fill="#a5f3fc" halo>
                {`${inches}″`}
              </Label>
            </g>
          );
        })}
    </g>
  );
});

function sameToken(a: { t: BoardToken; up: number }, b: { t: BoardToken; up: number }): boolean {
  if (a.up !== b.up) return false;
  return (Object.keys(a.t) as Array<keyof BoardToken>).every((k) =>
    k === 'from' ? String(a.t.from) === String(b.t.from) : a.t[k] === b.t[k]
  );
}

const Token = memo(function Token({ t, up }: { t: BoardToken; up: number }) {
  const c = SIDE_COLORS[t.side];
  const s = t.status;
  const size = Math.min(t.base.w, t.base.l);
  const dim = s === 'blocked' && !t.targeted;
  return (
    <g data-mid={t.id} style={{ cursor: 'grab' }} opacity={dim ? 0.45 : 1}>
      <title>{t.title}</title>
      {t.from && (
        <line
          x1={t.from[0]} y1={t.from[1]} x2={t.x} y2={t.y}
          stroke={c.stroke} strokeWidth={0.07} strokeDasharray="0.3 0.2" opacity={0.7}
          style={{ pointerEvents: 'none' }}
        />
      )}
      <g transform={`translate(${t.x} ${t.y}) rotate(${t.rot})`}>
        {t.warn && (
          <path
            d={polyPath(t.base.poly)} fill="none" stroke={WARN_COLOR} strokeLinejoin="round"
            strokeWidth={s && s !== 'blocked' ? 0.9 : 0.55}
          />
        )}
        {s && s !== 'blocked' && (
          <path
            d={polyPath(t.base.poly)} fill="none" stroke={STATUS_COLORS[s]} strokeWidth={0.42}
            strokeOpacity={t.inRange ? 0.95 : 0.4} strokeDasharray={s === 'hidden' ? '0.25 0.2' : undefined}
          />
        )}
        <path
          d={polyPath(t.base.poly)}
          fill={c.fill}
          fillOpacity={0.92}
          stroke={t.selected ? '#fde047' : t.targeted ? '#ffffff' : c.stroke}
          strokeWidth={t.selected || t.targeted ? 0.2 : 0.09}
          strokeDasharray={t.base.flying ? '0.3 0.12' : undefined}
        />
        {t.base.kind !== 'round' && (
          <path
            d={`M${-size * 0.13} ${-t.base.l / 2 + size * 0.22}L0 ${-t.base.l / 2 + size * 0.08}L${size * 0.13} ${-t.base.l / 2 + size * 0.22}`}
            fill="none" stroke={c.stroke} strokeWidth={0.09}
          />
        )}
      </g>
      <Label x={t.x} y={t.y} up={up} size={Math.min(1.3, size * (t.label.length > 2 ? 0.36 : 0.46))} fill="#f8fafc" weight={700}>
        {t.leader ? `★${t.label}` : t.label}
      </Label>
      {t.wounds && (
        <g transform={`translate(${t.x} ${t.y}) rotate(${up}) translate(${size * 0.36} ${size * 0.36})`} style={{ pointerEvents: 'none' }}>
          <circle r={0.38} fill="#0A0F1A" stroke="#f87171" strokeWidth={0.06} />
          <text fontSize={0.45} fill="#fecaca" textAnchor="middle" dominantBaseline="central" fontWeight={700}>
            {t.wounds}
          </text>
        </g>
      )}
    </g>
  );
}, sameToken);

type Gesture =
  | { kind: 'token'; id: string; start: Pt; moved: boolean; additive: boolean }
  | { kind: 'pan'; sx: number; sy: number; ox: number; oy: number; moved: boolean }
  | { kind: 'marquee'; start: Pt; moved: boolean }
  | { kind: 'measure'; start: Pt }
  | { kind: 'pinch'; dist: number; z: number };

const MARGIN = 0.8;

export const BattleBoard: React.FC<BoardProps> = (props) => {
  const { map, rotation, tokens, rings, sight, tool, multi, trays, focus } = props;
  const up = UPRIGHT[rotation];
  const landscape = rotation === 90 || rotation === 270;
  const W = landscape ? BOARD_H : BOARD_W;
  const H = landscape ? BOARD_W : BOARD_H;
  // Gesamte Ansicht: Tisch plus beide Ablagen
  const rects = [trays.own.rect, trays.enemy.rect];
  const x0 = Math.min(0, ...rects.map((q) => q.x)) - MARGIN;
  const y0 = Math.min(0, ...rects.map((q) => q.y)) - MARGIN;
  const fullW = Math.max(W, ...rects.map((q) => q.x + q.w)) + MARGIN - x0;
  const fullH = Math.max(H, ...rects.map((q) => q.y + q.h)) + MARGIN - y0;
  const homeX = x0 + fullW / 2;
  const homeY = y0 + fullH / 2;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const boardRef = useRef<SVGGElement | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Pt>());
  const lastTap = useRef<{ id: string; t: number } | null>(null);
  const [zoom, setZoom] = useState({ z: 1, cx: homeX, cy: homeY });
  const view = zoom.z === 1 ? { z: 1, cx: homeX, cy: homeY } : zoom;
  const [box, setBox] = useState<{ a: Pt; b: Pt } | null>(null);
  const [ruler, setRuler] = useState<{ a: Pt; b: Pt } | null>(null);

  useEffect(() => setZoom((v) => ({ ...v, z: 1 })), [rotation]);
  // Beim Durchklicken der Einheitenliste vergrößerte Ansicht zur Einheit schieben
  const focusId = focus?.id;
  useEffect(() => {
    if (!focus) return;
    const [cx, cy] = toScreen(rotation, focus.at);
    setZoom((v) => (v.z === 1 ? v : { ...v, cx, cy }));
    // Nur beim Wechsel der Einheit, nicht bei jeder Bewegung
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);
  useEffect(() => {
    if (tool !== 'measure') setRuler(null);
  }, [tool]);

  const zoomTo = useCallback(
    (z: number) =>
      setZoom((v) => ({
        z: Math.max(1, Math.min(8, z)),
        cx: v.z === 1 ? homeX : v.cx,
        cy: v.z === 1 ? homeY : v.cy,
      })),
    [homeX, homeY]
  );

  useImperativeHandle(
    props.ref,
    () => ({
      zoomIn: () => zoomTo(view.z * 1.5),
      zoomOut: () => zoomTo(view.z / 1.5),
      reset: () => zoomTo(1),
    }),
    [zoomTo, view.z]
  );

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const m = el.getScreenCTM();
      if (!m) return;
      const px = (e.clientX - m.e) / m.a;
      const py = (e.clientY - m.f) / m.d;
      setZoom((v) => {
        const nz = Math.max(1, Math.min(8, v.z * Math.exp(-e.deltaY * 0.0015)));
        const k = v.z / nz;
        const cx = v.z === 1 ? homeX : v.cx;
        const cy = v.z === 1 ? homeY : v.cy;
        return { z: nz, cx: px + (cx - px) * k, cy: py + (cy - py) * k };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [homeX, homeY]);

  const toBoard = (e: { clientX: number; clientY: number }): Pt => {
    const m = boardRef.current?.getScreenCTM();
    if (!m) return [0, 0];
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [p.x, p.y];
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    svgRef.current?.setPointerCapture(e.pointerId);
    if (pointers.current.size === 2) {
      if (gesture.current?.kind === 'token') props.onDragCancel();
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: 'pinch', dist: Math.hypot(a[0] - b[0], a[1] - b[1]), z: view.z };
      setBox(null);
      return;
    }
    const p = toBoard(e);
    if (tool === 'measure' && e.button === 0) {
      gesture.current = { kind: 'measure', start: p };
      setRuler({ a: p, b: p });
      return;
    }
    const mid = (e.target as Element).closest?.('[data-mid]')?.getAttribute('data-mid');
    const additive = multi || e.shiftKey || e.ctrlKey || e.metaKey;
    if (mid && e.button === 0) {
      gesture.current = { kind: 'token', id: mid, start: p, moved: false, additive };
    } else if (additive && e.button === 0) {
      gesture.current = { kind: 'marquee', start: p, moved: false };
    } else {
      gesture.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: view.cx, oy: view.cy, moved: false };
    }
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const from = pointers.current.get(e.pointerId)!;
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pinch') {
      pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
      const [a, b] = [...pointers.current.values()];
      if (b) zoomTo((g.z * Math.hypot(a[0] - b[0], a[1] - b[1])) / Math.max(1, g.dist));
      return;
    }
    const px = Math.hypot(e.clientX - from[0], e.clientY - from[1]);
    if (g.kind === 'pan') {
      if (!g.moved && px < 5) return;
      g.moved = true;
      const m = svgRef.current?.getScreenCTM();
      if (m && view.z > 1) {
        setZoom((v) => ({ ...v, cx: g.ox - (e.clientX - g.sx) / m.a, cy: g.oy - (e.clientY - g.sy) / m.d }));
      }
      return;
    }
    const p = toBoard(e);
    if (g.kind === 'measure') {
      setRuler({ a: g.start, b: p });
      return;
    }
    if (!g.moved && px < 5) return;
    g.moved = true;
    if (g.kind === 'token') props.onDrag(g.id, p[0] - g.start[0], p[1] - g.start[1], false);
    else setBox({ a: g.start, b: p });
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (g?.kind === 'pinch') {
      if (pointers.current.size === 0) gesture.current = null;
      return;
    }
    gesture.current = null;
    if (!g) return;
    const p = toBoard(e);
    if (g.kind === 'token') {
      if (g.moved) {
        props.onDrag(g.id, p[0] - g.start[0], p[1] - g.start[1], true);
        return;
      }
      const now = performance.now();
      const dbl = lastTap.current?.id === g.id && now - lastTap.current.t < 350;
      lastTap.current = { id: g.id, t: now };
      props.onTap(g.id, g.additive, dbl);
    } else if (g.kind === 'marquee') {
      setBox(null);
      if (g.moved) props.onMarquee(g.start, p);
    } else if (g.kind === 'pan' && !g.moved) {
      props.onEmptyTap();
    }
  };

  const onPointerCancel = (e: React.PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    if (gesture.current?.kind === 'token') props.onDragCancel();
    gesture.current = null;
    setBox(null);
  };

  const vw = fullW / view.z;
  const vh = fullH / view.z;
  const ringPaths = useMemo(
    () => rings.map((r) => ({ ...r, d: r.polys.map(polyPath).join('') })),
    [rings]
  );

  return (
    <div
      className="relative w-full mx-auto max-h-[66vh] lg:max-h-[calc(100vh-16.5rem)] min-h-[320px]"
      style={{ aspectRatio: `${fullW} / ${fullH}` }}
    >
      <svg
        ref={svgRef}
        data-testid="battle-board"
        viewBox={`${view.cx - vw / 2} ${view.cy - vh / 2} ${vw} ${vh}`}
        className="w-full h-full block select-none"
        style={{ touchAction: 'none', cursor: tool === 'measure' ? 'crosshair' : 'default' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        role="application"
        aria-label="Schlachtfeld"
      >
        <defs>
          <clipPath id="bt-board">
            <rect width={BOARD_W} height={BOARD_H} />
          </clipPath>
          {sight.map((s, i) =>
            s.clip ? (
              <clipPath key={i} id={`bt-range-${i}`}>
                <path d={polyPath(s.clip)} />
              </clipPath>
            ) : null
          )}
          {ringPaths.map((r) => (
            <mask key={r.key} id={`bt-ring-${r.key}`} maskUnits="userSpaceOnUse" x={-90} y={-90} width={240} height={240}>
              <rect x={-90} y={-90} width={240} height={240} fill="white" />
              <path d={r.d} fill="black" fillRule="nonzero" />
            </mask>
          ))}
        </defs>
        {(['own', 'enemy'] as SideId[]).map((side) => {
          const { rect: q, edge, title } = trays[side];
          const c = SIDE_COLORS[side].stroke;
          return (
            <g key={side} data-tray={side} style={{ pointerEvents: 'none' }}>
              <rect
                x={q.x} y={q.y} width={q.w} height={q.h} rx={0.6} fill={c} fillOpacity={0.05}
                stroke={c} strokeOpacity={0.45} strokeWidth={0.08} strokeDasharray="0.5 0.35"
              />
              <Label x={q.x + q.w / 2} y={edge === 'bottom' ? q.y + q.h - 0.85 : q.y + 0.85} up={0} size={0.82} fill={c}>
                {title}
              </Label>
            </g>
          );
        })}
        <g ref={boardRef} transform={MATRIX[rotation]}>
          <Terrain
            map={map} up={up} attackerSide={props.attackerSide}
            showDims={props.showDims} showGrid={props.showGrid}
          />
          <g clipPath="url(#bt-board)" style={{ pointerEvents: 'none' }}>
            {sight.length > 0 && (
              <g opacity={0.26} fill="#fde68a">
                {sight.map((s, i) => (
                  <g key={i} clipPath={s.clip ? `url(#bt-range-${i})` : undefined}>
                    {s.region.map((r, j) => (
                      <path key={j} d={[r.main, ...r.extra].map(polyPath).join('')} />
                    ))}
                  </g>
                ))}
              </g>
            )}
            {ringPaths.map((r) => (
              <g key={r.key}>
                <path d={r.d} fill={r.color} fillOpacity={0.05} />
                <path
                  d={r.d} fill="none" stroke={r.color} strokeWidth={0.32} mask={`url(#bt-ring-${r.key})`}
                  strokeDasharray={r.dashed ? '0.8 0.5' : undefined}
                />
              </g>
            ))}
          </g>
          {tokens.map((t) => (
            <Token key={t.id} t={t} up={up} />
          ))}
          {focus && (
            <circle
              key={focus.id} className="battle-focus" cx={focus.at[0]} cy={focus.at[1]} r={focus.r}
              fill="none" stroke="#fde047" strokeWidth={0.22} style={{ pointerEvents: 'none' }}
            />
          )}
          {map.areas.filter((a) => a.objective).map((a) => {
            const oc = props.objectiveControl.get(a.id) ?? { own: 0, enemy: 0 };
            const holder = oc.own > oc.enemy ? 'own' : oc.enemy > oc.own ? 'enemy' : null;
            return (
              <g key={a.id} style={{ pointerEvents: 'none' }}>
                <circle
                  cx={a.center[0]} cy={a.center[1]} r={0.8} fill="#0A0F1A" fillOpacity={0.75}
                  stroke={holder ? SIDE_COLORS[holder].stroke : '#fbbf24'} strokeWidth={0.14}
                />
                <Label x={a.center[0]} y={a.center[1]} up={up} size={oc.own || oc.enemy ? 0.55 : 0.8} fill="#fde68a">
                  {oc.own || oc.enemy ? `${oc.own}:${oc.enemy}` : OBJECTIVE_LETTERS[a.objective!]}
                </Label>
              </g>
            );
          })}
          {props.targetLine && (
            <g style={{ pointerEvents: 'none' }}>
              <line
                x1={props.targetLine.a[0]} y1={props.targetLine.a[1]} x2={props.targetLine.b[0]} y2={props.targetLine.b[1]}
                stroke="#ffffff" strokeWidth={0.1} strokeDasharray="0.4 0.25"
              />
              <Label
                x={(props.targetLine.a[0] + props.targetLine.b[0]) / 2} y={(props.targetLine.a[1] + props.targetLine.b[1]) / 2}
                up={up} size={0.95} fill="#ffffff" halo
              >
                {props.targetLine.label}
              </Label>
            </g>
          )}
          {ruler && (
            <g style={{ pointerEvents: 'none' }}>
              <line x1={ruler.a[0]} y1={ruler.a[1]} x2={ruler.b[0]} y2={ruler.b[1]} stroke="#22d3ee" strokeWidth={0.13} />
              <circle cx={ruler.a[0]} cy={ruler.a[1]} r={0.2} fill="#22d3ee" />
              <circle cx={ruler.b[0]} cy={ruler.b[1]} r={0.2} fill="#22d3ee" />
              <Label x={(ruler.a[0] + ruler.b[0]) / 2} y={(ruler.a[1] + ruler.b[1]) / 2} up={up} size={1.1} fill="#a5f3fc" halo>
                {`${Math.hypot(ruler.b[0] - ruler.a[0], ruler.b[1] - ruler.a[1]).toFixed(1)}″`}
              </Label>
            </g>
          )}
          {box && (
            <rect
              x={Math.min(box.a[0], box.b[0])} y={Math.min(box.a[1], box.b[1])}
              width={Math.abs(box.a[0] - box.b[0])} height={Math.abs(box.a[1] - box.b[1])}
              fill="#fde047" fillOpacity={0.12} stroke="#fde047" strokeWidth={0.08} strokeDasharray="0.3 0.2"
            />
          )}
          {props.dragLabel && (
            <Label x={props.dragLabel.at[0]} y={props.dragLabel.at[1]} up={up} size={1.1} fill={props.dragLabel.bad ? '#fca5a5' : '#bbf7d0'} halo>
              {props.dragLabel.text}
            </Label>
          )}
        </g>
      </svg>
    </div>
  );
};
