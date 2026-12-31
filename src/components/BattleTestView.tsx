import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  BoxSelect, ChevronDown, ChevronUp, Dices, Eye, Flag, Lightbulb, Map as MapIcon, Maximize, PanelRight, RotateCw, Ruler, Save, Swords, Trash2, Undo2, Users, ZoomIn, ZoomOut,
} from 'lucide-react';
import { buildDraftEntriesFromTournamentList, DraftListEntry, evaluateArmyList, ListCheckEvaluation } from '../analytics/listCheck';
import { AbilityMode } from '../analytics/mathhammer';
import { buildEnrichedTournamentLists, EnrichedTournamentList } from '../analytics/tournamentLists';
import {
  aliveModels, ArmyMeta, assignWeapons, autoDeploy, BattleModel, BattleUnit, buildUnits, DsMap,
  hasKeyword, isCoherent, modelBase, modelPoly, modelProfile, SideId,
} from '../battlefield/army';
import {
  AttackRoll, chargeChance, computeEngagement, computeReach, Phase, rollAttack, targetProfile, weaponKey,
} from '../battlefield/combat';
import { rolesOf, UnitRoles } from '../battlefield/roles';
import { ratingsFrom, tacticalDeploy, threatOf } from '../battlefield/deploy';
import { bbox, boxesOverlap, offsetPoly, Poly, polyDistance, polysOverlap, polyWithin, Pt } from '../battlefield/geometry';
import {
  DETECTION_RANGE, makeObserver, mapSolids, onBoard, samplePoints, SightStatus, sightStatus, visibilityPolygon,
} from '../battlefield/los';
import {
  areasTouching, BOARD_H, BOARD_W, buildMap, DEPLOYMENT_LABELS, Layout, LAYOUTS, layoutsFor, MAP_SOURCE, missionFor, parseDispositions,
} from '../battlefield/maps';
import {
  BoardRotation, dirFromScreen, isOnTable, layoutTray, offTableToReserve, trayEdges,
} from '../battlefield/tray';
import { unitTraits } from '../battlefield/traits';
import { CombatContext, Modifiers, WeaponProfile } from '../engine/crunch';
import { FORCE_DISPOSITIONS, ForceDisposition, RulesConfig } from '../engine/rules';
import { usePersistedState } from '../lib/viewStateStore';
import { BootstrapPayload } from '../types/domain';
import { ArmyPicker } from './battle/ArmyPicker';
import { BattleBoard, BoardHandle, BoardRegion, BoardRing, BoardToken, DENSE_COLOR, LIGHT_COLOR, WARN_COLOR } from './battle/BattleBoard';
import { DicePanel } from './battle/DicePanel';
import { EngagementPanel } from './battle/EngagementPanel';
import { btn, ModelPanel } from './battle/ModelPanel';
import { RoleLine } from './battle/RoleInfo';
import { TipsPanel } from './battle/TipsPanel';

export interface BattleDraft {
  entries: DraftListEntry[];
  label: string;
  factionId: string;
  disposition: ForceDisposition | '';
}

interface BattleState {
  own: ArmyMeta | null;
  enemy: ArmyMeta | null;
  disp: Record<SideId, ForceDisposition>;
  units: BattleUnit[];
  layoutId: string;
  attacker: SideId;
  first: SideId;
  /** 0 = Aufstellung, danach fortlaufende Spielerzüge. */
  turn: number;
}

interface SaveSlot {
  id: string;
  name: string;
  at: string;
  state: BattleState;
}

interface Options {
  /** Blick aus eigener Sicht; ist der Gegner Angreifer, dreht sich der Tisch um weitere 180°. */
  rotation: BoardRotation;
  sight: boolean;
  unlimited: boolean;
  walls: boolean;
  move: boolean;
  advance: boolean;
  shoot: boolean;
  threat: boolean;
  charge: boolean;
  detection: boolean;
  dims: boolean;
  grid: boolean;
  advRoll: number;
  chargeRoll: number;
  advCharge: boolean;
}

type Tab = 'select' | 'units' | 'map' | 'tips' | 'dice' | 'save';

const EMPTY_STATE: BattleState = {
  own: null, enemy: null, disp: { own: 'Take and Hold', enemy: 'Take and Hold' }, units: [],
  layoutId: LAYOUTS[0].id, attacker: 'own', first: 'own', turn: 0,
};

const defaultOptions = (): Options => ({
  rotation: typeof window !== 'undefined' && window.innerWidth >= 1024 ? 90 : 180,
  sight: true, unlimited: false, walls: true, move: true, advance: false, shoot: false, threat: true,
  charge: true, detection: false, dims: false, grid: false, advRoll: 4, chargeRoll: 7, advCharge: false,
});

const other = (s: SideId): SideId => (s === 'own' ? 'enemy' : 'own');
const SMALL = /^(infantry|beasts?|swarms?|mobile)$/i;
const STATUS_RANK: SightStatus[] = ['visible', 'cover', 'hidden', 'blocked'];
const RING = { move: '#34d399', shoot: '#38bdf8', threat: '#fb923c', charge: '#f87171', detection: '#c084fc' };

function initials(name: string): string {
  const words = name.split(' + ')[0].replace(/#\d+$/, '').split(/[\s-]+/).filter((w) => /^[A-Za-zÄÖÜ]/.test(w));
  const letters = words.length === 1 ? words[0].slice(0, 2) : words.slice(0, 2).map((w) => w[0]).join('');
  return letters.toUpperCase();
}

/** Kürzel je Einheit, innerhalb einer Armee eindeutig (SS1, SS2, …). */
function unitLabels(units: BattleUnit[]): Map<string, string> {
  const key = (u: BattleUnit) => `${u.side}|${initials(u.name)}`;
  const total = new Map<string, number>();
  for (const u of units) total.set(key(u), (total.get(key(u)) ?? 0) + 1);
  const seen = new Map<string, number>();
  return new Map(
    units.map((u) => {
      const n = (seen.get(key(u)) ?? 0) + 1;
      seen.set(key(u), n);
      return [u.id, `${initials(u.name)}${total.get(key(u))! > 1 ? n : ''}`];
    })
  );
}

/** Punkte, von denen aus die Sichtfläche berechnet wird: Mitte plus Rand der Base. */
function viewPoints(poly: Poly, center: Pt, n: number): Pt[] {
  return n > 0 ? [center, ...samplePoints(poly, n)] : [center];
}

function closest(a: Poly, b: Poly): { a: Pt; b: Pt } {
  let best = Infinity;
  let out = { a: a[0], b: b[0] };
  for (const p of a) {
    for (const q of b) {
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d < best) {
        best = d;
        out = { a: p, b: q };
      }
    }
  }
  return out;
}

/**
 * Hält das Layout passend zu den Dispositions. Auf einer neuen Karte stehen alle Einheiten
 * wieder neben dem Tisch, weil Gelände und Aufstellungszonen andere sind.
 */
function withLayout(prev: BattleState, next: BattleState): BattleState {
  const options = layoutsFor(next.disp.own, next.disp.enemy);
  const layoutId = options.some((l) => l.id === next.layoutId) ? next.layoutId : options[0].id;
  if (layoutId === prev.layoutId) return { ...next, layoutId };
  return { ...next, layoutId, turn: 0, units: next.units.map((u) => ({ ...u, reserve: true, plan: undefined })) };
}


function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 1024);
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 1024);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return narrow;
}

const Chip: React.FC<{
  on: boolean;
  onClick: () => void;
  color?: string;
  title?: string;
  children: React.ReactNode;
}> = ({ on, onClick, color, title, children }) => (
  <button
    type="button" onClick={onClick} aria-pressed={on} title={title}
    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
      on ? 'bg-[#1B273A] border-[#4b6285] text-[#E6EDF5]' : 'bg-[#0A0F1A] border-[#1E2B3E] text-[#6E8099]'
    }`}
  >
    {color && <span className="w-2.5 h-2.5 rounded-full" style={{ background: color, opacity: on ? 1 : 0.35 }} />}
    {children}
  </button>
);

interface Props {
  data: BootstrapPayload;
  draft: BattleDraft;
  /** Vom Listen-Check übergebene Liste, die beim Öffnen geladen werden soll. */
  launch: BattleDraft | null;
  onLaunched: () => void;
  onOpenListCheck: () => void;
  mods: Modifiers;
  ctx: CombatContext;
  rules: RulesConfig;
}

export const BattleTestView: React.FC<Props> = ({
  data, draft, launch, onLaunched, onOpenListCheck, mods, ctx, rules,
}) => {
  const dsMap = useMemo<DsMap>(() => new Map(data.datasheets.map((d) => [d.id, d])), [data.datasheets]);
  const [state, setState] = usePersistedState<BattleState>('battle.current.v1', EMPTY_STATE, (s, fb) =>
    LAYOUTS.some((l) => l.id === s.layoutId) && Array.isArray(s.units)
      ? { ...s, units: offTableToReserve(s.units) }
      : fb
  );
  const [saves, setSaves] = usePersistedState<SaveSlot[]>('battle.saves.v1', []);
  const [opt, setOpt] = usePersistedState<Options>('battle.options.v1', defaultOptions);
  const [tab, setTab] = usePersistedState<Tab>('battle.tab', 'map');
  const [setupOpen, setSetupOpen] = usePersistedState('battle.setupOpen', true);
  const [panelOpen, setPanelOpen] = usePersistedState('battle.panelOpen', true);
  const [abilityMode, setAbilityMode] = usePersistedState<AbilityMode>('battle.abilityMode', 'passive');
  const set = <K extends keyof Options>(k: K, v: Options[K]) => setOpt((o) => ({ ...o, [k]: v }));

  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [targetId, setTargetId] = useState<string | null>(null);
  const boardRef = useRef<BoardHandle>(null);
  const [focusUnit, setFocusUnit] = useState<string | null>(null);
  const [wholeUnits, setWholeUnits] = useState(false);
  const [multi, setMulti] = useState(false);
  const [measure, setMeasure] = useState(false);
  const [drag, setDrag] = useState<{ ids: Set<string>; id: string; dx: number; dy: number } | null>(null);
  const [picker, setPicker] = useState<SideId | null>(null);
  const [phase, setPhase] = useState<Phase>('ranged');
  const [charged, setCharged] = useState(false);
  const [heavy, setHeavy] = useState(false);
  const [ignorePositions, setIgnorePositions] = useState(false);
  const [disabledWeapons, setDisabledWeapons] = useState<Set<string>>(new Set());
  const [rangeKey, setRangeKey] = useState('max');
  const [saveName, setSaveName] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [deploying, setDeploying] = useState<SideId | null>(null);

  // Rückgängig: Zustände vor jeder Änderung
  const history = useRef<BattleState[]>([]);
  const [undoCount, setUndoCount] = useState(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  const commit = useCallback(
    (fn: (s: BattleState) => BattleState) => {
      const prev = stateRef.current;
      const next = fn(prev);
      if (next === prev) return;
      history.current = [...history.current.slice(-39), prev];
      setUndoCount(history.current.length);
      stateRef.current = next;
      setState(next);
    },
    [setState]
  );
  const undo = useCallback(() => {
    const prev = history.current.pop();
    if (!prev) return;
    setUndoCount(history.current.length);
    stateRef.current = prev;
    setState(prev);
  }, [setState]);

  const clearSelection = useCallback(() => {
    setSelection(new Set());
    setTargetId(null);
    setFocusUnit(null);
    setRangeKey('max');
  }, []);

  const loadArmy = useCallback(
    (side: SideId, entries: DraftListEntry[], meta: Omit<ArmyMeta, 'disposition'> & { disposition: ForceDisposition | '' }) => {
      commit((s) => {
        const disposition = meta.disposition || s.disp[side];
        const next: BattleState = {
          ...s,
          [side]: { ...meta, disposition },
          disp: { ...s.disp, [side]: disposition },
          units: [...s.units.filter((u) => u.side !== side), ...buildUnits(side, entries, dsMap)],
          turn: 0,
        };
        return withLayout(s, next);
      });
      clearSelection();
      setNote(
        meta.disposition ? null : `Disposition von „${meta.label}“ ist nicht bekannt – bitte oben auswählen.`
      );
    },
    [commit, dsMap, clearSelection]
  );

  useEffect(() => {
    if (!launch) return;
    if (launch.entries.length > 0) loadArmy('own', launch.entries, launch);
    onLaunched();
  }, [launch, loadArmy, onLaunched]);

  const lists = useMemo(
    () =>
      picker === null
        ? []
        : buildEnrichedTournamentLists(
            data.events, data.participants, data.lists, data.listUnits, data.listAttachments ?? [],
            data.games, data.factions, data.detachments, data.datasheets
          ),
    [picker, data]
  );
  const pickList = (l: EnrichedTournamentList) => {
    if (!picker) return;
    loadArmy(
      picker,
      buildDraftEntriesFromTournamentList(l.listId, data.datasheets, data.listUnits, data.listAttachments ?? []),
      {
        label: `${l.effectiveFactionLabel}${l.placement ? ` · Platz ${l.placement}` : ''} · ${l.eventName}`,
        factionId: l.factionId,
        disposition: l.disposition,
      }
    );
    setPicker(null);
  };

  // --- Karte und Modelle ----------------------------------------------------
  const layout: Layout = LAYOUTS.find((l) => l.id === state.layoutId) ?? LAYOUTS[0];
  const map = useMemo(() => buildMap(layout), [layout]);
  const layoutOptions = useMemo(() => layoutsFor(state.disp.own, state.disp.enemy), [state.disp]);
  const units = state.units;
  const unitOf = useMemo(() => {
    const m = new Map<string, BattleUnit>();
    for (const u of units) for (const x of u.models) m.set(x.id, u);
    return m;
  }, [units]);
  const weaponsOf = useMemo(() => {
    const cache = new Map<string, Map<string, WeaponProfile[]>>();
    return (u: BattleUnit) => {
      let w = cache.get(u.id);
      if (!w) {
        w = assignWeapons(u, dsMap);
        cache.set(u.id, w);
      }
      return w;
    };
    // Die Verteilung hängt nur von der Zusammensetzung ab, nicht von Positionen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dsMap, units.map((u) => `${u.id}:${u.dsId}:${u.size}:${u.leaderId}:${u.variantLabel}`).join('|')]);

  const table = useMemo(
    () =>
      units.flatMap((u) =>
        u.reserve ? [] : aliveModels(u).map((m) => ({ u, m, poly: modelPoly(dsMap, m) }))
      ),
    [units, dsMap]
  );

  // Ablagen neben dem Tisch: beim Aufstellen fester Platz je Einheit, im Spiel nur die Reserven
  const narrow = useNarrow();
  const rotation = ((opt.rotation + (state.attacker === 'enemy' ? 180 : 0)) % 360) as BoardRotation;
  const trays = useMemo(() => {
    const edges = trayEdges(opt.rotation, narrow);
    const of = (side: SideId) => ({
      ...layoutTray(
        units.filter((u) => u.side === side && aliveModels(u).length > 0 && (state.turn === 0 || u.reserve)),
        edges[side], rotation, dsMap
      ),
      title: state.turn > 0 ? 'Reserve' : side === 'own' ? 'Deine Armee' : 'Gegner',
    });
    return { own: of('own'), enemy: of('enemy') };
  }, [units, state.turn, opt.rotation, rotation, narrow, dsMap]);

  /** Modelle auf dem Tisch und in den Ablagen, jeweils mit der gezeigten Position. */
  const shown = useMemo(
    () => [
      ...table,
      ...units.flatMap((u) =>
        u.reserve
          ? aliveModels(u).map((x) => {
              const m = { ...x, ...trays[u.side].positions.get(x.id) };
              return { u, m, poly: modelPoly(dsMap, m) };
            })
          : []
      ),
    ],
    [table, units, trays, dsMap]
  );

  const selected = useMemo(() => shown.filter((t) => selection.has(t.m.id)), [shown, selection]);
  const placed = useMemo(() => selected.filter((t) => !t.u.reserve), [selected]);
  const selSide = selected[0]?.u.side ?? null;
  const lead = selected[0] ?? null;
  const target = useMemo(
    () => units.find((u) => u.id === targetId && aliveModels(u).length > 0) ?? null,
    [units, targetId]
  );

  /** Reichweite, die für Sicht und Ringe eines Modells gilt. */
  const modelRange = useCallback(
    (u: BattleUnit, m: BattleModel): { weapons: WeaponProfile[]; range: number } => {
      const all = (weaponsOf(u).get(m.id) ?? []).filter((w) => !w.melee);
      const weapons = rangeKey === 'max' ? all : all.filter((w) => weaponKey(w) === rangeKey);
      return { weapons, range: Math.max(0, ...weapons.map((w) => w.range_in)) };
    },
    [weaponsOf, rangeKey]
  );
  const rangeOptions = useMemo(() => {
    const m = new Map<string, WeaponProfile>();
    for (const s of selected) {
      for (const w of weaponsOf(s.u).get(s.m.id) ?? []) if (!w.melee) m.set(weaponKey(w), w);
    }
    return [...m.entries()].sort((a, b) => b[1].range_in - a[1].range_in);
  }, [selected, weaponsOf]);

  // --- Regelhinweise ----------------------------------------------------------
  const problems = useMemo(() => {
    const out = new Map<string, string[]>();
    const add = (id: string, s: string) => out.set(id, [...(out.get(id) ?? []), s]);
    const boxes = table.map((t) => bbox(t.poly));
    const solids = mapSolids(map);
    table.forEach((t, i) => {
      if (!onBoard(t.poly)) add(t.m.id, 'Modell ragt über den Tischrand.');
      if (solids.some((s) => boxesOverlap(s.box, boxes[i]) && polysOverlap(s.poly, t.poly))) {
        add(t.m.id, 'Base steht in Dense-Gelände.');
      }
      for (let j = i + 1; j < table.length; j++) {
        if (boxesOverlap(boxes[i], boxes[j]) && polysOverlap(t.poly, table[j].poly)) {
          add(t.m.id, 'Bases überlappen.');
          add(table[j].m.id, 'Bases überlappen.');
        }
      }
    });
    return out;
  }, [table, map]);

  /** Rollen und Schadenswerte aus dem Listen-Check; Positionen spielen dafür keine Rolle. */
  const evalCache = useRef(new Map<string, ListCheckEvaluation>());
  const evaluateSide = useCallback(
    (us: BattleUnit[]): ListCheckEvaluation => {
      const entries = us.map((u) => ({
        uid: u.id, datasheetId: u.dsId, unitSize: u.size, quantity: 1,
        variantLabel: u.variantLabel, leaderId: u.leaderId, buffs: u.buffs,
      }));
      const key = JSON.stringify(entries);
      let result = evalCache.current.get(key);
      if (!result) {
        result = evaluateArmyList(entries, data.datasheets, data.archetypes, data.listUnits, abilityMode, mods, ctx, rules);
        evalCache.current.set(key, result);
      }
      return result;
    },
    [data, abilityMode, mods, ctx, rules]
  );
  const rosterKey = units.map((u) => `${u.id}|${u.dsId}|${u.leaderId}|${u.size}|${u.variantLabel}`).join();
  const [roles, setRoles] = useState<Map<string, UnitRoles>>(new Map());
  useEffect(() => {
    // Neue Einstellungen machen alte Ergebnisse ungültig; gerechnet wird erst nach dem Zeichnen
    evalCache.current.clear();
    const t = window.setTimeout(() => {
      const all = stateRef.current.units;
      const next = new Map<string, UnitRoles>();
      for (const side of ['own', 'enemy'] as SideId[]) {
        const mine = all.filter((u) => u.side === side);
        if (mine.length === 0) continue;
        const rows = new Map(evaluateSide(mine).unitRows.map((r) => [r.uid, r]));
        for (const u of mine) if (rows.has(u.id)) next.set(u.id, rolesOf(u, rows.get(u.id)!, dsMap));
      }
      setRoles(next);
    }, 50);
    return () => window.clearTimeout(t);
  }, [rosterKey, evaluateSide, dsMap]);

  const warnings = useMemo(() => {
    if (!lead || lead.u.reserve) return [];
    const out = new Set<string>();
    for (const s of placed) problems.get(s.m.id)?.forEach((p) => out.add(p));
    if (!isCoherent(lead.u, dsMap)) out.add('Einheit ist nicht in Kohärenz (≤ 2″ zu einem, ≤ 9″ zu allen Modellen).');
    if (state.turn === 0) {
      const zone = lead.u.side === state.attacker ? map.zones.attacker : map.zones.defender;
      const outside = placed.filter((s) => !polyWithin(s.poly, zone));
      if (outside.some((s) => !unitTraits(s.u, dsMap).infiltrators)) {
        out.add('Steht nicht vollständig in der Aufstellungszone.');
      } else if (outside.length > 0) {
        const enemyZone = lead.u.side === state.attacker ? map.zones.defender : map.zones.attacker;
        const foes = table.filter((t) => t.u.side !== lead.u.side);
        if (outside.some((s) => polyDistance(s.poly, enemyZone) <= 8 || foes.some((f) => polyDistance(s.poly, f.poly) <= 8))) {
          out.add('Infiltrators müssen mehr als 8″ von der gegnerischen Zone und allen Gegnern entfernt stehen.');
        }
      }
    } else {
      for (const s of placed) {
        const d = Math.hypot(s.m.x - s.m.sx, s.m.y - s.m.sy);
        const mv = modelProfile(dsMap.get(s.m.dsId), s.m.line)?.m ?? 0;
        if (d > mv + 0.05) out.add(`Weiter als die Bewegung von ${mv}″ bewegt (nur mit Advance oder Charge erlaubt).`);
        const ds = dsMap.get(s.m.dsId);
        if (d > 0.05 && !hasKeyword(ds, SMALL)) {
          const seg: Poly = [[s.m.sx, s.m.sy], [s.m.x, s.m.y], [s.m.x + 0.01, s.m.y + 0.01]];
          if (map.parts.some((p) => p.density === 'dense' && p.solids.some((q) => polysOverlap(q, seg)))) {
            out.add('Der direkte Weg führt durch Dense-Gelände; dieses Modell muss außen herum.');
          }
        }
      }
    }
    return [...out];
  }, [lead, placed, problems, dsMap, state.turn, state.attacker, map]);

  // --- Sicht und Ringe (folgen dem Ziehen leicht verzögert) ----------------------
  const slowDrag = useDeferredValue(drag);
  const overlayModels = useMemo(
    () =>
      selected
        .slice(0, 24)
        .map((s) => {
          if (!slowDrag?.ids.has(s.m.id)) return s;
          const m = { ...s.m, x: s.m.x + slowDrag.dx, y: s.m.y + slowDrag.dy };
          return { ...s, m, poly: modelPoly(dsMap, m) };
        })
        // Neben dem Tisch gibt es weder Sicht noch Reichweite, beim Hereinziehen schon
        .filter((s) => isOnTable(s.m.x, s.m.y)),
    [selected, slowDrag, dsMap]
  );

  const sight = useMemo<BoardRegion[]>(() => {
    if (!opt.sight || overlayModels.length === 0) return [];
    const n = overlayModels.length === 1 ? 12 : overlayModels.length <= 6 ? 4 : 0;
    return overlayModels.flatMap((s) => {
      const { range } = modelRange(s.u, s.m);
      if (!opt.unlimited && range === 0) return [];
      const own = new Set(areasTouching(map, s.poly).map((a) => a.id));
      return [{
        region: viewPoints(s.poly, [s.m.x, s.m.y], n).map((p) =>
          visibilityPolygon(map, p, own, { walls: opt.walls }, opt.unlimited ? 90 : range + 6)
        ),
        clip: opt.unlimited ? null : offsetPoly(s.poly, range),
      }];
    });
  }, [overlayModels, opt.sight, opt.unlimited, opt.walls, map, modelRange]);

  const reaches = useMemo(
    () =>
      overlayModels.map((s) => ({
        poly: s.poly,
        r: computeReach({
          move: modelProfile(dsMap.get(s.m.dsId), s.m.line)?.m ?? 0,
          advance: opt.advance ? opt.advRoll : 0,
          charge: opt.chargeRoll,
          advanceAndCharge: opt.advance && opt.advCharge,
          weapons: modelRange(s.u, s.m).weapons,
        }),
      })),
    [overlayModels, dsMap, opt.advance, opt.advRoll, opt.chargeRoll, opt.advCharge, modelRange]
  );
  const rings = useMemo<BoardRing[]>(() => {
    const out: BoardRing[] = [];
    const add = (key: string, color: string, dashed: boolean, f: (r: ReturnType<typeof computeReach>) => number) => {
      const polys = reaches.flatMap((x) => (f(x.r) > 0 ? [offsetPoly(x.poly, f(x.r), 60)] : []));
      if (polys.length > 0) out.push({ key, color, dashed, polys });
    };
    if (opt.detection) add('detection', RING.detection, true, () => DETECTION_RANGE);
    if (opt.shoot) add('shoot', RING.shoot, false, (r) => r.shoot);
    if (opt.threat) {
      add('threat', RING.threat, false, (r) => r.threatShoot);
      if (opt.advance) add('threatAdv', RING.threat, true, (r) => r.threatShootAdvance);
    }
    if (opt.charge) add('charge', RING.charge, false, (r) => r.threatCharge);
    if (opt.move) {
      add('move', RING.move, false, (r) => r.move);
      if (opt.advance) add('moveAdv', RING.move, true, (r) => r.moveAdvance);
    }
    return out;
  }, [reaches, opt.detection, opt.shoot, opt.threat, opt.advance, opt.charge, opt.move]);
  const maxReach = (f: (r: ReturnType<typeof computeReach>) => number) => Math.max(0, ...reaches.map((x) => f(x.r)));

  // --- Was sieht die Auswahl? ---------------------------------------------------
  const statuses = useMemo(() => {
    const out = new Map<string, { status: SightStatus; inRange: boolean }>();
    if (!selSide || placed.length === 0) return out;
    const obs = placed.map((s) => ({
      o: makeObserver(map, s.poly, [s.m.x, s.m.y], placed.length > 5 ? 6 : 12),
      range: modelRange(s.u, s.m).range,
    }));
    for (const t of table) {
      if (t.u.side === selSide) continue;
      const to = makeObserver(map, t.poly, [t.m.x, t.m.y], placed.length > 5 ? 6 : 12);
      const info = {
        keywords: dsMap.get(t.m.dsId)?.keywords ?? [],
        shotRecently: t.u.shotTurn !== null && state.turn - t.u.shotTurn <= 1,
      };
      let best: SightStatus = 'blocked';
      let inRange = false;
      for (const { o, range } of obs) {
        const r = sightStatus(map, o, to, info, { walls: opt.walls });
        if (STATUS_RANK.indexOf(r.status) < STATUS_RANK.indexOf(best)) best = r.status;
        if ((r.status === 'visible' || r.status === 'cover') && (opt.unlimited || r.distance <= range + 1e-3)) inRange = true;
        if (best === 'visible' && inRange) break;
      }
      out.set(t.m.id, { status: best, inRange });
    }
    return out;
  }, [placed, selSide, table, map, dsMap, modelRange, opt.walls, opt.unlimited, state.turn]);

  const seenUnits = useMemo(() => {
    const m = new Map<string, { name: string; id: string; best: SightStatus; inRange: boolean }>();
    for (const t of table) {
      const s = statuses.get(t.m.id);
      if (!s) continue;
      const prev = m.get(t.u.id);
      const best = prev && STATUS_RANK.indexOf(prev.best) < STATUS_RANK.indexOf(s.status) ? prev.best : s.status;
      m.set(t.u.id, { id: t.u.id, name: t.u.name, best, inRange: (prev?.inRange ?? false) || s.inRange });
    }
    return [...m.values()].sort((a, b) => Number(b.inRange) - Number(a.inRange) || STATUS_RANK.indexOf(a.best) - STATUS_RANK.indexOf(b.best));
  }, [statuses, table]);

  // --- Mathhammer -----------------------------------------------------------------
  const engagement = useMemo(() => {
    if (!target || selected.length === 0 || target.side === selSide) return null;
    const byUnit = new Map<string, { unit: BattleUnit; modelIds: Set<string> }>();
    for (const s of selected) {
      const e = byUnit.get(s.u.id) ?? { unit: s.u, modelIds: new Set<string>() };
      e.modelIds.add(s.m.id);
      byUnit.set(s.u.id, e);
    }
    return computeEngagement({
      map, dsMap, attackers: [...byUnit.values()], target, phase, turn: state.turn, abilityMode, mods, rules,
      ctx: { ...ctx, charged: ctx.charged || charged, heavy_eligible: ctx.heavy_eligible || heavy },
      los: { walls: opt.walls }, ignorePositions, disabledWeapons,
    });
  }, [target, selected, selSide, map, dsMap, phase, state.turn, abilityMode, mods, ctx, rules, charged, heavy, opt.walls, ignorePositions, disabledWeapons]);

  const targetLine = useMemo(() => {
    if (!target || target.reserve || placed.length === 0) return null;
    let best: { d: number; a: Poly; b: Poly } | null = null;
    for (const m of aliveModels(target)) {
      const p = modelPoly(dsMap, m);
      for (const s of placed) {
        const d = polyDistance(s.poly, p);
        if (!best || d < best.d) best = { d, a: s.poly, b: p };
      }
    }
    return best ? { ...closest(best.a, best.b), label: `${best.d.toFixed(1)}″` } : null;
  }, [target, placed, dsMap]);

  const objectiveControl = useMemo(() => {
    const m = new Map<number, { own: number; enemy: number }>();
    for (const t of table) {
      const oc = modelProfile(dsMap.get(t.m.dsId), t.m.line)?.oc ?? 0;
      if (!oc) continue;
      for (const a of areasTouching(map, t.poly)) {
        if (!a.objective) continue;
        const e = m.get(a.id) ?? { own: 0, enemy: 0 };
        e[t.u.side] += oc;
        m.set(a.id, e);
      }
    }
    return m;
  }, [table, map, dsMap]);

  const labels = useMemo(() => unitLabels(units), [units]);
  const tokens = useMemo<BoardToken[]>(() => {
    return shown.map(({ u, m }) => {
      const d = drag?.ids.has(m.id) ? drag : null;
      const x = m.x + (d?.dx ?? 0);
      const y = m.y + (d?.dy ?? 0);
      const prof = modelProfile(dsMap.get(m.dsId), m.line);
      const st = statuses.get(m.id);
      const leader = m.dsId === u.leaderId;
      return {
        id: m.id, side: u.side, x, y, rot: m.rot, base: modelBase(dsMap, m),
        label: leader ? '' : labels.get(u.id)!, title: `${u.name}${prof?.model ? ` · ${prof.model}` : ''}`, leader,
        wounds: prof && m.w < prof.w ? String(m.w) : '',
        selected: selection.has(m.id), targeted: u.id === targetId, warn: !u.reserve && problems.has(m.id) && !d,
        status: st?.status ?? null, inRange: st?.inRange ?? false,
        from: state.turn > 0 && !u.reserve && Math.hypot(x - m.sx, y - m.sy) > 0.05 ? [m.sx, m.sy] : null,
      };
    });
  }, [shown, labels, drag, dsMap, statuses, selection, targetId, problems, state.turn]);

  const dragLabel = useMemo(() => {
    if (!drag) return null;
    const t = shown.find((x) => x.m.id === drag.id);
    if (!t || t.u.reserve) return null;
    const x = t.m.x + drag.dx;
    const y = t.m.y + drag.dy;
    const base = modelBase(dsMap, t.m);
    const above = dirFromScreen(rotation, [0, -(base.l / 2 + 1)]);
    const at: Pt = [x + above[0], y + above[1]];
    if (state.turn === 0) return { at, text: `${Math.hypot(drag.dx, drag.dy).toFixed(1)}″`, bad: false };
    const d = Math.hypot(x - t.m.sx, y - t.m.sy);
    const mv = (modelProfile(dsMap.get(t.m.dsId), t.m.line)?.m ?? 0) + (opt.advance ? opt.advRoll : 0);
    return { at, text: `${d.toFixed(1)} / ${mv}″`, bad: d > mv + 0.05 };
  }, [drag, shown, dsMap, state.turn, opt.advance, opt.advRoll, rotation]);

  const focus = useMemo(() => {
    const own = shown.filter((t) => t.u.id === focusUnit);
    if (own.length === 0 || drag) return null;
    const b = bbox(own.flatMap((t) => t.poly));
    const at: Pt = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    return { id: focusUnit!, at, r: Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2 + 0.7 };
  }, [shown, focusUnit, drag]);

  // --- Eingaben -------------------------------------------------------------------
  const selectIds = (ids: string[]) => {
    setSelection(new Set(ids));
    setFocusUnit(null);
    setRangeKey('max');
    setDisabledWeapons(new Set());
    setTab('select');
  };
  const unitIds = (u: BattleUnit) => aliveModels(u).map((m) => m.id);

  /** Aus der Einheitenliste: nur auf dem Feld hervorheben, die Liste bleibt offen. */
  const highlightUnit = (u: BattleUnit) => {
    setSelection(new Set(unitIds(u)));
    setTargetId(null);
    setRangeKey('max');
    setDisabledWeapons(new Set());
    setFocusUnit(u.id);
  };

  const onTap = (id: string, additive: boolean, whole: boolean) => {
    const u = unitOf.get(id);
    if (!u) return;
    const ids = whole || wholeUnits ? unitIds(u) : [id];
    if (selSide && u.side !== selSide) {
      setTargetId((t) => (t === u.id ? null : u.id));
      setTab('select');
      return;
    }
    if (additive && selSide) {
      const next = new Set(selection);
      const remove = !whole && ids.every((x) => next.has(x));
      ids.forEach((x) => (remove ? next.delete(x) : next.add(x)));
      setSelection(next);
      setTab('select');
      return;
    }
    selectIds(ids);
  };

  const onDrag = (id: string, dx: number, dy: number, done: boolean) => {
    const u = unitOf.get(id);
    if (!u) return;
    let ids = drag?.ids;
    if (!ids) {
      const base = selection.has(id) ? selection : new Set(wholeUnits ? unitIds(u) : [id]);
      // Aus der Ablage kommt immer die ganze Einheit auf den Tisch
      ids = new Set([...base].flatMap((x) => (unitOf.get(x)?.reserve ? unitIds(unitOf.get(x)!) : [x])));
      if (!selection.has(id) && (!selSide || selSide === u.side)) selectIds([...ids]);
    }
    if (!done) {
      setDrag({ ids, id, dx, dy });
      return;
    }
    const moved = ids;
    setDrag(null);
    commit((s) => {
      let changed = false;
      const units = s.units.map((x) => {
        if (!x.models.some((m) => moved.has(m.id))) return x;
        if (x.reserve) {
          const spots = trays[x.side].positions;
          const models = x.models.map((m) => {
            const p = spots.get(m.id);
            if (!p) return m;
            const at = { x: p.x + dx, y: p.y + dy };
            return { ...m, ...at, rot: p.rot, sx: at.x, sy: at.y };
          });
          if (!aliveModels({ ...x, models }).some((m) => isOnTable(m.x, m.y))) return x;
          changed = true;
          return { ...x, reserve: false, plan: undefined, models };
        }
        changed = true;
        return { ...x, plan: undefined, models: x.models.map((m) => (moved.has(m.id) ? { ...m, x: m.x + dx, y: m.y + dy } : m)) };
      });
      return changed ? { ...s, units: offTableToReserve(units) } : s;
    });
  };

  const onMarquee = (a: Pt, b: Pt) => {
    const hit = shown.filter(
      ({ m }) =>
        m.x >= Math.min(a[0], b[0]) && m.x <= Math.max(a[0], b[0]) &&
        m.y >= Math.min(a[1], b[1]) && m.y <= Math.max(a[1], b[1])
    );
    if (hit.length === 0) return;
    const side = selSide ?? (hit.some((h) => h.u.side === 'own') ? 'own' : 'enemy');
    const ids = hit.filter((h) => h.u.side === side).flatMap((h) => (wholeUnits ? unitIds(h.u) : [h.m.id]));
    if (ids.length === 0) return;
    setSelection((prev) => new Set([...(selSide ? prev : []), ...ids]));
    setTab('select');
  };

  const editModels = useCallback(
    (fn: (m: BattleModel, u: BattleUnit) => BattleModel) =>
      commit((s) => ({
        ...s,
        units: s.units.map((u) =>
          u.models.some((m) => selection.has(m.id))
            ? { ...u, models: u.models.map((m) => (selection.has(m.id) ? fn(m, u) : m)) }
            : u
        ),
      })),
    [commit, selection]
  );
  /** Dreht die Auswahl um ihren gemeinsamen Mittelpunkt. */
  const rotateSelection = useCallback(
    (deg: number) => {
      if (placed.length === 0) return;
      const cx = placed.reduce((s, x) => s + x.m.x, 0) / placed.length;
      const cy = placed.reduce((s, x) => s + x.m.y, 0) / placed.length;
      const a = (deg * Math.PI) / 180;
      editModels((m, u) => {
        if (u.reserve) return m;
        const dx = m.x - cx;
        const dy = m.y - cy;
        return {
          ...m,
          x: cx + dx * Math.cos(a) - dy * Math.sin(a),
          y: cy + dx * Math.sin(a) + dy * Math.cos(a),
          rot: (m.rot + deg + 360) % 360,
        };
      });
    },
    [placed, editModels]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && /^(input|textarea|select)$/i.test(el.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undo();
      } else if (e.ctrlKey || e.metaKey || e.altKey) return;
      else if (e.key === 'Escape') clearSelection();
      else if (e.key.toLowerCase() === 'q') rotateSelection(-15);
      else if (e.key.toLowerCase() === 'e') rotateSelection(15);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, rotateSelection, clearSelection]);

  const setUnit = (id: string, fn: (u: BattleUnit) => BattleUnit) =>
    commit((s) => ({ ...s, units: s.units.map((u) => (u.id === id ? fn(u) : u)) }));

  const placeFromReserve = (u: BattleUnit) => {
    const zone = u.side === state.attacker ? map.zones.attacker : map.zones.defender;
    const spot = autoDeploy([u], zone, map, dsMap, table.map((t) => t.poly))[0];
    if (spot.reserve) {
      setNote(`Für „${u.name}“ ist in der Aufstellungszone kein Platz frei.`);
      return;
    }
    setUnit(u.id, () => spot);
    setNote(null);
    highlightUnit(spot);
  };

  const doRoll = (): AttackRoll | null => {
    if (!engagement || !target) return null;
    const tp = targetProfile(target, dsMap);
    if (!tp) return null;
    if (phase === 'ranged' && state.turn > 0) {
      const ids = new Set(selected.map((s) => s.u.id));
      commit((s) => ({ ...s, units: s.units.map((u) => (ids.has(u.id) ? { ...u, shotTurn: s.turn } : u)) }));
    }
    return rollAttack(engagement.batches, engagement.target, rules, Math.min(...tp.models.map((m) => m.w)));
  };
  const applyRoll = (r: AttackRoll) => {
    if (!target) return;
    const tp = targetProfile(target, dsMap);
    if (!tp) return;
    // Angeschlagenes Modell zuerst, danach von hinten
    const order = [...tp.models].reverse().sort((a, b) => a.w - b.w).map((m) => m.id);
    const dead = new Set(order.slice(0, r.kills));
    const hurt = r.modelsLeft > 0 ? order[r.kills] : null;
    setUnit(target.id, (u) => ({
      ...u,
      models: u.models.map((m) =>
        dead.has(m.id) ? { ...m, w: 0 } : m.id === hurt ? { ...m, w: Math.min(m.w, r.woundsLeft) } : m
      ),
    }));
  };

  const nextTurn = () => {
    if (state.turn === 0) setSetupOpen(false);
    commit((s) => ({
      ...s,
      turn: s.turn + 1,
      units: s.units.map((u) => ({ ...u, models: u.models.map((m) => ({ ...m, sx: m.x, sy: m.y })) })),
    }));
    setCharged(false);
    setHeavy(false);
  };

  const changeSetup = (fn: (s: BattleState) => BattleState) => {
    commit((s) => withLayout(s, fn(s)));
    clearSelection();
  };
  /** Rollen tauschen; die Karten sind punktsymmetrisch, die Aufstellung wandert daher mit. */
  const swapSides = () =>
    changeSetup((s) => ({
      ...s,
      attacker: other(s.attacker),
      units: s.units.map((u) => ({
        ...u,
        models: u.models.map((m) => ({
          ...m, x: BOARD_W - m.x, y: BOARD_H - m.y, sx: BOARD_W - m.sx, sy: BOARD_H - m.sy, rot: (m.rot + 180) % 360,
        })),
      })),
    }));

  const autoPlace = (side: SideId) => {
    setDeploying(side);
    // Erst den Hinweis zeichnen lassen, die Rechnung dauert ein bis zwei Sekunden
    window.setTimeout(() => {
      try {
        const s = stateRef.current;
        const mine = s.units.filter((u) => u.side === side);
        const foes = s.units.filter((u) => u.side !== side);
        const done = new Map(
          tacticalDeploy({
            units: mine,
            enemyOnTable: foes.flatMap((u) => (u.reserve ? [] : aliveModels(u).map((m) => modelPoly(dsMap, m)))),
            role: side === s.attacker ? 'attacker' : 'defender',
            map, dsMap, ratings: ratingsFrom(evaluateSide(mine)), threat: threatOf(foes, ratingsFrom(evaluateSide(foes)), dsMap),
          }).map((u) => [u.id, u])
        );
        // Ohne Änderung kein leerer Schritt für „Zurück“
        if (mine.some((u) => done.get(u.id)!.reserve !== u.reserve || done.get(u.id)!.plan !== u.plan)) {
          commit((x) => ({ ...x, units: x.units.map((u) => done.get(u.id) ?? u) }));
        }
        const left = [...done.values()].filter((u) => u.reserve && aliveModels(u).length > 0 && !u.plan?.startsWith('Reserve'));
        setNote(
          left.length > 0
            ? `${left.length} ${left.length === 1 ? 'Einheit passt' : 'Einheiten passen'} nicht mehr in die Aufstellungszone und ${left.length === 1 ? 'steht' : 'stehen'} noch neben dem Tisch.`
            : 'Aufgestellt. Klicke eine Einheit an, um den Grund für ihren Platz zu sehen.'
        );
      } finally {
        setDeploying(null);
      }
    }, 30);
  };

  const activeSide: SideId | null =
    state.turn === 0 ? null : state.turn % 2 === 1 ? state.first : other(state.first);
  const reserves = units.filter((u) => u.reserve && aliveModels(u).length > 0);
  const attackerLabel = lead
    ? new Set(selected.map((s) => s.u.id)).size > 1
      ? `${selected.length} Modelle`
      : `${selected.length < aliveModels(lead.u).length ? `${selected.length}× ` : ''}${lead.u.name}`
    : '';

  const saveBattle = () => {
    const name = saveName.trim() || `${state.own?.label ?? 'Spiel'} – ${new Date().toLocaleString('de-DE')}`;
    setSaves((s) => [{ id: `${Date.now()}`, name, at: new Date().toISOString(), state }, ...s]);
    setSaveName('');
  };

  const armyHeader = (side: SideId) => {
    const meta = state[side];
    const role = side === state.attacker ? 'Angreifer' : 'Verteidiger';
    const dets = data.detachments
      .filter((d) => d.faction_id === meta?.factionId)
      .map((d) => ({ d, disp: parseDispositions(d.force_disposition) }))
      .filter((x) => x.disp.length > 0)
      .sort((a, b) => a.d.name.localeCompare(b.d.name));
    return (
      <div className={`flex-1 min-w-0 rounded-lg border px-3 py-2 space-y-1.5 bg-[#0A0F1A] ${side === 'own' ? 'border-sky-500/40' : 'border-rose-500/40'}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className={`text-[11px] font-semibold ${side === 'own' ? 'text-sky-300' : 'text-rose-300'}`}>
              {side === 'own' ? 'Deine Armee' : 'Gegner'} · {role}
            </div>
            <div className="text-xs text-[#E6EDF5] truncate" title={meta?.label}>{meta?.label ?? 'Noch keine Liste gewählt'}</div>
          </div>
          <button type="button" className={`${btn} ${meta ? '' : '!border-amber-500 !text-amber-200'}`} onClick={() => setPicker(side)}>
            {meta ? 'Liste wechseln' : 'Liste wählen'}
          </button>
        </div>
        <div className="flex gap-1.5">
          <select
            value={state.disp[side]} aria-label={`Disposition ${side === 'own' ? 'eigene Armee' : 'Gegner'}`}
            onChange={(e) => {
              const d = e.target.value as ForceDisposition;
              setNote(null);
              changeSetup((s) => ({ ...s, disp: { ...s.disp, [side]: d } }));
            }}
            className="flex-1 min-w-0 bg-[#101826] border border-[#253347] rounded-md px-2 py-1 text-xs text-[#E6EDF5]"
          >
            {FORCE_DISPOSITIONS.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          {dets.length > 0 && (
            <select
              value="" aria-label="Disposition aus Detachment übernehmen"
              onChange={(e) => {
                const hit = dets.find((x) => x.d.id === e.target.value);
                if (!hit) return;
                setNote(hit.disp.length > 1 ? `${hit.d.name} erlaubt ${hit.disp.join(' oder ')} – bei Bedarf links ändern.` : null);
                changeSetup((s) => ({ ...s, disp: { ...s.disp, [side]: hit.disp[0] } }));
              }}
              className="w-36 bg-[#101826] border border-[#253347] rounded-md px-2 py-1 text-xs text-[#94A3B8]"
            >
              <option value="">aus Detachment…</option>
              {dets.map((x) => <option key={x.d.id} value={x.d.id}>{x.d.name}</option>)}
            </select>
          )}
        </div>
      </div>
    );
  };

  const tabs: Array<{ id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'select', label: 'Auswahl', icon: Swords },
    { id: 'units', label: 'Einheiten', icon: Users },
    { id: 'map', label: 'Karte', icon: MapIcon },
    { id: 'tips', label: 'Tipps', icon: Lightbulb },
    { id: 'dice', label: 'Würfel', icon: Dices },
    { id: 'save', label: 'Speichern', icon: Save },
  ];

  return (
    <div className="space-y-3">
      <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl p-3 space-y-2.5">
        {setupOpen && (
          <div className="flex flex-col md:flex-row gap-2.5">
            {armyHeader('own')}
            {armyHeader('enemy')}
          </div>
        )}
        {note && <div className="text-xs text-amber-200">{note}</div>}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button" onClick={() => setSetupOpen((v) => !v)} aria-expanded={setupOpen}
            className={`${btn} inline-flex items-center gap-1`}
          >
            {setupOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            Armeen
          </button>
          {!setupOpen && (
            <span className="text-xs truncate max-w-full lg:max-w-[36rem]">
              <span className="text-sky-300">{state.own?.label ?? 'Keine Liste'}</span>
              <span className="text-[#6E8099]"> gegen </span>
              <span className="text-rose-300">{state.enemy?.label ?? 'keine Liste'}</span>
            </span>
          )}
          <div className="flex rounded-lg border border-[#253347] bg-[#0A0F1A] p-0.5" role="group" aria-label="Kartenlayout">
            {layoutOptions.map((l) => (
              <button
                key={l.id} type="button" aria-pressed={l.id === state.layoutId}
                onClick={() => l.id !== state.layoutId && changeSetup((s) => ({ ...s, layoutId: l.id }))}
                className={`px-3 py-1 text-xs rounded-md cursor-pointer ${l.id === state.layoutId ? 'bg-amber-500 text-[#0A0F1A] font-semibold' : 'text-[#94A3B8] hover:text-white'}`}
              >
                Layout {l.letter}
              </button>
            ))}
          </div>
          <span className="text-xs text-[#8C9DB5]">{DEPLOYMENT_LABELS[layout.deployment]}</span>
          <button type="button" className={btn} onClick={swapSides}>
            Seiten tauschen
          </button>
          <span className="flex-1" />
          <span className="text-xs text-[#CBD5E1]">
            {state.turn === 0
              ? 'Aufstellung'
              : `Runde ${Math.ceil(state.turn / 2)} · ${activeSide === 'own' ? 'dein Zug' : 'Zug des Gegners'}`}
          </span>
          {state.turn === 0 && (
            <select
              value={state.first} aria-label="Wer beginnt"
              onChange={(e) => commit((s) => ({ ...s, first: e.target.value as SideId }))}
              className="bg-[#0A0F1A] border border-[#253347] rounded-md px-2 py-1 text-xs text-[#E6EDF5]"
            >
              <option value="own">Du beginnst</option>
              <option value="enemy">Gegner beginnt</option>
            </select>
          )}
          <button
            type="button" onClick={nextTurn} disabled={units.length === 0}
            className="px-3 py-1 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[#0A0F1A] cursor-pointer"
          >
            {state.turn === 0 ? 'Spiel starten' : 'Zug beenden'}
          </button>
        </div>
      </div>

      <div className={`grid grid-cols-1 gap-3 items-start ${panelOpen ? 'lg:grid-cols-[minmax(0,1fr)_340px]' : ''}`}>
        <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl overflow-hidden">
          <div className="flex flex-wrap items-center gap-1.5 p-2 border-b border-[#1E2B3E]">
            <div className="flex rounded-lg border border-[#253347] bg-[#0A0F1A] p-0.5" role="group" aria-label="Auswahl per Klick">
              {[false, true].map((v) => (
                <button
                  key={String(v)} type="button" onClick={() => setWholeUnits(v)} aria-pressed={wholeUnits === v}
                  className={`px-2.5 py-0.5 text-[11px] rounded-md cursor-pointer ${wholeUnits === v ? 'bg-[#253347] text-white' : 'text-[#8C9DB5]'}`}
                >
                  {v ? 'Einheit' : 'Modell'}
                </button>
              ))}
            </div>
            <Chip on={multi} onClick={() => setMulti((v) => !v)} title="Tippen ergänzt die Auswahl, Ziehen zieht einen Rahmen (auch mit Umschalttaste)">
              <BoxSelect className="w-3.5 h-3.5" /> Mehrere
            </Chip>
            <Chip on={measure} onClick={() => setMeasure((v) => !v)}><Ruler className="w-3.5 h-3.5" /> Messen</Chip>
            <button type="button" className={`${btn} inline-flex items-center gap-1`} onClick={undo} disabled={undoCount === 0}>
              <Undo2 className="w-3.5 h-3.5" /> Zurück
            </button>
            <button
              type="button" className={`${btn} inline-flex items-center gap-1`} title="Tisch um 90° drehen"
              onClick={() => set('rotation', ((opt.rotation + 90) % 360) as BoardRotation)}
            >
              <RotateCw className="w-3.5 h-3.5" /> Tisch
            </button>
            <Chip on={opt.dims} onClick={() => set('dims', !opt.dims)} title="Gedruckte Geländemaße des Event Companion">Maße</Chip>
            <Chip on={opt.grid} onClick={() => set('grid', !opt.grid)} title="Raster: 1″, kräftig alle 6″">Raster</Chip>
            {[
              { Icon: ZoomIn, l: 'Vergrößern', f: () => boardRef.current?.zoomIn() },
              { Icon: ZoomOut, l: 'Verkleinern', f: () => boardRef.current?.zoomOut() },
              { Icon: Maximize, l: 'Alles zeigen', f: () => boardRef.current?.reset() },
            ].map(({ Icon, l, f }) => (
              <button key={l} type="button" onClick={f} aria-label={l} title={l} className={btn}>
                <Icon className="w-3.5 h-3.5" />
              </button>
            ))}
            <span className="flex-1" />
            <button
              type="button" onClick={() => setPanelOpen((v) => !v)} aria-pressed={panelOpen}
              title={panelOpen ? 'Seitenbereich ausblenden, mehr Platz für den Tisch' : 'Werte, Einheiten, Karte, Würfel und Speichern einblenden'}
              className={`${btn} hidden lg:inline-flex items-center gap-1`}
            >
              <PanelRight className="w-3.5 h-3.5" /> {panelOpen ? 'Bereich ausblenden' : 'Bereich einblenden'}
            </button>
          </div>
          <div>
            <BattleBoard
              ref={boardRef}
              map={map} rotation={rotation} trays={trays} focus={focus} tokens={tokens} rings={rings} sight={sight} attackerSide={state.attacker}
              showDims={opt.dims} showGrid={opt.grid} objectiveControl={objectiveControl}
              targetLine={drag ? null : targetLine} dragLabel={dragLabel}
              tool={measure ? 'measure' : 'select'} multi={multi}
              onTap={onTap} onEmptyTap={clearSelection} onDrag={onDrag} onDragCancel={() => setDrag(null)} onMarquee={onMarquee}
            />
          </div>
          <div className="p-2 border-t border-[#1E2B3E] space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip on={opt.sight} onClick={() => set('sight', !opt.sight)} color="#fde68a"><Eye className="w-3.5 h-3.5" /> Sicht</Chip>
              <Chip on={opt.move} onClick={() => set('move', !opt.move)} color={RING.move}>
                Bewegung{reaches.length > 0 && ` ${maxReach((r) => r.move)}″`}
              </Chip>
              <Chip on={opt.shoot} onClick={() => set('shoot', !opt.shoot)} color={RING.shoot}>
                Schuss{maxReach((r) => r.shoot) > 0 && ` ${maxReach((r) => r.shoot)}″`}
              </Chip>
              <Chip on={opt.threat} onClick={() => set('threat', !opt.threat)} color={RING.threat} title="Bewegung + Schussreichweite">
                Bewegung + Schuss{maxReach((r) => r.threatShoot) > 0 && ` ${maxReach((r) => r.threatShoot)}″`}
              </Chip>
              <Chip on={opt.charge} onClick={() => set('charge', !opt.charge)} color={RING.charge} title="Bewegung + angenommener Charge-Wurf">
                Bewegung + Charge{reaches.length > 0 && ` ${maxReach((r) => r.threatCharge)}″`}
              </Chip>
              <Chip on={opt.advance} onClick={() => set('advance', !opt.advance)} title="Rechnet den Advance-Wurf dazu (gestrichelte Ringe)">+ Advance</Chip>
              <Chip on={opt.detection} onClick={() => set('detection', !opt.detection)} color={RING.detection} title="Ab hier ist versteckte Infanterie sichtbar (13.09)">Hidden 15″</Chip>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-[#8C9DB5]">
              <label className="inline-flex items-center gap-1.5">
                Charge-Wurf
                <input type="range" min={2} max={12} value={opt.chargeRoll} onChange={(e) => set('chargeRoll', Number(e.target.value))} className="w-24 accent-red-400" />
                <span className="font-mono text-[#E6EDF5]">{opt.chargeRoll}″ ({Math.round(chargeChance(opt.chargeRoll) * 100)} %)</span>
              </label>
              {opt.advance && (
                <>
                  <label className="inline-flex items-center gap-1.5">
                    Advance-Wurf
                    <input type="range" min={1} max={6} value={opt.advRoll} onChange={(e) => set('advRoll', Number(e.target.value))} className="w-20 accent-emerald-400" />
                    <span className="font-mono text-[#E6EDF5]">{opt.advRoll}″</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer" title="Nur einschalten, wenn eine Fähigkeit Charge nach Advance erlaubt">
                    <input type="checkbox" checked={opt.advCharge} onChange={(e) => set('advCharge', e.target.checked)} className="accent-amber-500" />
                    Charge nach Advance erlaubt
                  </label>
                </>
              )}
              {rangeOptions.length > 1 && (
                <label className="inline-flex items-center gap-1.5">
                  Waffe
                  <select value={rangeKey} onChange={(e) => setRangeKey(e.target.value)} className="bg-[#0A0F1A] border border-[#253347] rounded-md px-1.5 py-0.5 text-[11px] text-[#E6EDF5] max-w-[200px]">
                    <option value="max">größte Reichweite</option>
                    {rangeOptions.map(([k, w]) => <option key={k} value={k}>{w.name} ({w.range_in}″)</option>)}
                  </select>
                </label>
              )}
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={opt.unlimited} onChange={(e) => set('unlimited', e.target.checked)} className="accent-amber-500" />
                Sicht ohne Reichweitenlimit
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer" title="Aus = nur die Geländezonen blockieren (Obscuring)">
                <input type="checkbox" checked={opt.walls} onChange={(e) => set('walls', e.target.checked)} className="accent-amber-500" />
                Dense-Wände blockieren
              </label>
            </div>
          </div>
        </div>

        <aside className={`bg-[#101826] border border-[#1E2B3E] rounded-xl lg:max-h-[calc(100vh-7rem)] flex flex-col ${panelOpen ? '' : 'lg:hidden'}`}>
          <div className="grid grid-cols-6 border-b border-[#1E2B3E]" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                className={`flex flex-col items-center gap-0.5 py-2 text-[10px] cursor-pointer border-b-2 ${tab === t.id ? 'border-amber-500 text-amber-200' : 'border-transparent text-[#8C9DB5] hover:text-white'}`}
              >
                <t.icon className="w-4 h-4" />
                {t.label}
              </button>
            ))}
          </div>
          <div className="p-3 overflow-y-auto space-y-4">
            {tab === 'select' && (
              <>
                {lead ? (
                  <ModelPanel
                    unit={lead.u} model={lead.m} ds={dsMap.get(lead.m.dsId)!}
                    profile={modelProfile(dsMap.get(lead.m.dsId), lead.m.line)} base={modelBase(dsMap, lead.m)}
                    roles={roles.get(lead.u.id)}
                    unitOc={aliveModels(lead.u).reduce((s, m) => s + (modelProfile(dsMap.get(m.dsId), m.line)?.oc ?? 0), 0)}
                    weapons={weaponsOf(lead.u).get(lead.m.id) ?? []} selectedCount={selected.length} warnings={warnings} turn={state.turn}
                    onSelectUnit={() => setSelection(new Set(unitIds(lead.u)))}
                    onRotate={rotateSelection}
                    onWounds={(d) =>
                      editModels((m) => ({
                        ...m, w: Math.max(0, Math.min(modelProfile(dsMap.get(m.dsId), m.line)?.w ?? 1, m.w + d)),
                      }))
                    }
                    onReserve={() => {
                      const ids = new Set(selected.map((s) => s.u.id));
                      commit((s) => ({ ...s, units: s.units.map((u) => (ids.has(u.id) ? { ...u, reserve: true, plan: undefined } : u)) }));
                      clearSelection();
                    }}
                    onToggleShot={() =>
                      setUnit(lead.u.id, (u) => ({
                        ...u, shotTurn: u.shotTurn !== null && state.turn - u.shotTurn <= 1 ? null : state.turn,
                      }))
                    }
                  />
                ) : (
                  <p className="text-xs text-[#94A3B8] leading-relaxed">
                    Tippe eine Base an, um Werte, Sicht und Reichweiten zu sehen. Danach eine gegnerische Einheit
                    antippen: Dann erscheinen hier die Wahrscheinlichkeiten. Doppelklick wählt die ganze Einheit,
                    Ziehen bewegt. Neue Listen und Reserven stehen neben dem Tisch: Einheit aufs Feld ziehen zum
                    Aufstellen, zurück neben den Tisch ziehen für Reserve.
                  </p>
                )}
                {lead && target && target.side !== selSide && (
                  <div className="pt-3 border-t border-[#1E2B3E] space-y-2">
                    <EngagementPanel
                      key={`${target.id}|${[...selection].sort().join()}`}
                      attackerLabel={attackerLabel} targetLabel={target.name} engagement={engagement} phase={phase} onPhase={setPhase}
                      charged={charged} onCharged={setCharged} heavy={heavy} onHeavy={setHeavy}
                      ignorePositions={ignorePositions} onIgnorePositions={setIgnorePositions}
                      disabledWeapons={disabledWeapons}
                      onToggleWeapon={(k) =>
                        setDisabledWeapons((p) => {
                          const n = new Set(p);
                          if (n.has(k)) n.delete(k);
                          else n.add(k);
                          return n;
                        })
                      }
                      onRoll={doRoll} onApply={applyRoll} onClear={() => setTargetId(null)}
                    />
                    <label className="flex items-center gap-1.5 text-[11px] text-[#8C9DB5]">
                      Fähigkeiten
                      <select value={abilityMode} onChange={(e) => setAbilityMode(e.target.value as AbilityMode)} className="bg-[#0A0F1A] border border-[#253347] rounded-md px-1.5 py-0.5 text-[11px] text-[#E6EDF5]">
                        <option value="off">aus</option>
                        <option value="passive">dauerhaft aktive</option>
                        <option value="all">alle</option>
                      </select>
                    </label>
                  </div>
                )}
                {lead && !target && seenUnits.length > 0 && (
                  <div className="pt-3 border-t border-[#1E2B3E] space-y-1">
                    <div className="text-[11px] font-semibold text-[#8C9DB5]">Gegnerische Einheiten aus Sicht der Auswahl</div>
                    {seenUnits.map((u) => (
                      <button key={u.id} type="button" onClick={() => setTargetId(u.id)} className="w-full flex justify-between gap-2 text-left text-[11px] py-0.5 hover:text-white text-[#CBD5E1] cursor-pointer">
                        <span className="truncate">{u.name}</span>
                        <span className={u.inRange ? 'text-emerald-300 whitespace-nowrap' : 'text-[#6E8099] whitespace-nowrap'}>
                          {u.best === 'blocked' ? 'keine Sicht' : u.best === 'hidden' ? 'Hidden' : `${u.best === 'cover' ? 'Deckung' : 'frei'}${u.inRange ? ', in Reichweite' : ', zu weit'}`}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {tab === 'units' && (
              <>
                {(['own', 'enemy'] as SideId[]).map((side) => (
                  <div key={side} className="space-y-1">
                    <div className={`text-xs font-semibold ${side === 'own' ? 'text-sky-300' : 'text-rose-300'}`}>
                      {side === 'own' ? 'Deine Armee' : 'Gegner'}
                    </div>
                    {units.filter((u) => u.side === side).map((u) => {
                      const alive = aliveModels(u).length;
                      const active = u.models.some((m) => selection.has(m.id));
                      return (
                        <div
                          key={u.id}
                          className={`flex items-center gap-2 text-[11px] border-t border-[#1A2434] px-1.5 rounded ${active ? 'bg-yellow-300/15' : 'hover:bg-[#162235]'}`}
                        >
                          <button
                            type="button" disabled={alive === 0} aria-pressed={active} onClick={() => highlightUnit(u)}
                            className={`flex-1 min-w-0 text-left truncate py-1.5 disabled:text-[#6E8099] cursor-pointer disabled:cursor-default ${active ? 'text-yellow-200' : 'text-[#E6EDF5]'}`}
                          >
                            <span className="font-mono text-[#8C9DB5]">{labels.get(u.id)}</span> {u.name}
                            {roles.get(u.id) && <RoleLine roles={roles.get(u.id)!} />}
                            {active && u.plan && state.turn === 0 && (
                              <span className="block whitespace-normal text-[10px] leading-snug text-amber-200/90">{u.plan}</span>
                            )}
                          </button>
                          <span className={`font-mono ${alive < u.models.length ? 'text-red-300' : 'text-[#8C9DB5]'}`}>{alive}/{u.models.length}</span>
                          {alive < u.models.length && (
                            <button
                              type="button" className={btn} title="Letztes ausgeschaltetes Modell zurückholen"
                              onClick={() =>
                                setUnit(u.id, (x) => {
                                  const m = x.models.find((y) => y.w <= 0);
                                  if (!m) return x;
                                  const w = modelProfile(dsMap.get(m.dsId), m.line)?.w ?? 1;
                                  return { ...x, models: x.models.map((y) => (y.id === m.id ? { ...y, w } : y)) };
                                })
                              }
                            >
                              +1
                            </button>
                          )}
                          {u.reserve && alive > 0 && (
                            <button type="button" className={btn} onClick={() => placeFromReserve(u)}>Aufstellen</button>
                          )}
                        </div>
                      );
                    })}
                    {units.some((u) => u.side === side) ? (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <button
                          type="button" className={btn} onClick={() => autoPlace(side)}
                          disabled={deploying !== null || state.turn > 0 || !reserves.some((u) => u.side === side)}
                          title="Nach Rolle aus dem Listen-Check, immer so, als hättest du den zweiten Zug"
                        >
                          {deploying === side ? 'Wird aufgestellt …' : 'Automatisch aufstellen'}
                        </button>
                        <button
                          type="button" className={btn}
                          disabled={!units.some((u) => u.side === side && !u.reserve)}
                          onClick={() =>
                            commit((s) => ({ ...s, units: s.units.map((u) => (u.side === side ? { ...u, reserve: true, plan: undefined } : u)) }))
                          }
                        >
                          Alle neben den Tisch
                        </button>
                      </div>
                    ) : (
                      <p className="text-[11px] text-[#6E8099]">Noch keine Liste gewählt.</p>
                    )}
                  </div>
                ))}
                {reserves.length > 0 && (
                  <p className="text-[11px] text-amber-200">
                    {reserves.length} {reserves.length === 1 ? 'Einheit steht' : 'Einheiten stehen'} neben dem Tisch.
                  </p>
                )}
              </>
            )}

            {tab === 'map' && (
              <div className="space-y-3 text-xs text-[#CBD5E1]">
                <div>
                  <div className="font-semibold text-[#E6EDF5]">
                    {state.disp.own} gegen {state.disp.enemy}, Layout {layout.letter}
                  </div>
                  <div className="text-[11px] text-[#8C9DB5]">Aufstellung {DEPLOYMENT_LABELS[layout.deployment]} · Event Companion S. {layout.page}</div>
                </div>
                <div className="space-y-1 text-[11px]">
                  {[
                    { c: DENSE_COLOR, t: 'Dense: blockiert Sicht; nur Infanterie, Bestien, Schwarm und Mobile dürfen hindurch' },
                    { c: LIGHT_COLOR, t: 'Light: alle dürfen hindurch' },
                    { c: '#94a3b8', t: 'Grundfläche (Geländezone): verdeckt, was dahinter steht' },
                    { c: '#fbbf24', t: 'Missionsziel: H = Home, Z = Zentrum, E = Expansion; sobald Modelle darin stehen, OC du : Gegner' },
                  ].map((l) => (
                    <div key={l.t} className="flex items-start gap-2">
                      <span className="w-3 h-3 rounded-sm shrink-0 mt-0.5" style={{ background: l.c }} /> {l.t}
                    </div>
                  ))}
                </div>
                <div className="space-y-1 text-[11px]">
                  <div className="font-semibold text-[#8C9DB5]">Ränder gegnerischer Bases bei aktiver Auswahl</div>
                  {[
                    { c: '#4ade80', t: 'frei sichtbar' },
                    { c: '#facc15', t: 'sichtbar mit Deckung (−1 BS)' },
                    { c: '#c084fc', t: 'Hidden: Infanterie in Dense-Zone, weiter als 15″ weg' },
                  ].map((l) => (
                    <div key={l.t} className="flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full border-2" style={{ borderColor: l.c }} /> {l.t}
                    </div>
                  ))}
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full border-2" style={{ borderColor: WARN_COLOR }} /> Regelproblem
                    (überlappt, ragt über den Tischrand, steht in Dense-Gelände)
                  </div>
                  <div className="text-[#6E8099]">Blasser Rand: außer Reichweite. Abgedunkelt: keine Sicht.</div>
                </div>
                {(['own', 'enemy'] as SideId[]).map((side) => {
                  const m = missionFor(state.disp[side], state.disp[other(side)]);
                  return m ? (
                    <div key={side} className="rounded-lg border border-[#1E2B3E] bg-[#0A0F1A] p-2.5 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <Flag className={`w-3.5 h-3.5 ${side === 'own' ? 'text-sky-300' : 'text-rose-300'}`} />
                        <span className="font-semibold text-[#E6EDF5]">{m.name}</span>
                        <span className="text-[11px] text-[#8C9DB5]">{side === 'own' ? 'deine Mission' : 'Mission des Gegners'}</span>
                      </div>
                      <p lang="en" className="text-[11px] text-[#94A3B8] leading-relaxed">{m.text}</p>
                    </div>
                  ) : null;
                })}
                <p className="text-[10px] text-[#6E8099] leading-relaxed">
                  Karte: {MAP_SOURCE}. Missionszusammenfassung und Hüllen-Umrisse:{' '}
                  <a href="https://40kdc.alpacasoft.dev" target="_blank" rel="noreferrer" className="underline">Powered by 40kdc-data</a>.
                  Der offizielle Plan nennt keine Geländehöhen, daher gelten Dense-Teile hier als höher als jedes Modell.
                </p>
              </div>
            )}

            {tab === 'tips' && <TipsPanel units={units} enemy={state.enemy} dsMap={dsMap} />}

            {tab === 'dice' && <DicePanel />}

            {tab === 'save' && (
              <div className="space-y-3">
                <div className="flex gap-1.5">
                  <input
                    value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="Name (optional)" aria-label="Name des Spielstands"
                    className="flex-1 min-w-0 bg-[#0A0F1A] border border-[#253347] rounded-lg px-2.5 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
                  />
                  <button type="button" onClick={saveBattle} disabled={units.length === 0} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[#0A0F1A] cursor-pointer">
                    Speichern
                  </button>
                </div>
                <p className="text-[11px] text-[#6E8099]">
                  Spielstände liegen nur in diesem Browser. Das laufende Spiel bleibt auch ohne Speichern erhalten.
                </p>
                {saves.map((s) => (
                  <div key={s.id} className="flex items-center gap-1.5 border-t border-[#1A2434] pt-2">
                    <div className="flex-1 min-w-0">
                      <div className="text-xs text-[#E6EDF5] truncate" title={s.name}>{s.name}</div>
                      <div className="text-[10px] text-[#6E8099]">
                        {new Date(s.at).toLocaleString('de-DE')} · {s.state.turn === 0 ? 'Aufstellung' : `Runde ${Math.ceil(s.state.turn / 2)}`}
                      </div>
                    </div>
                    <button type="button" className={btn} onClick={() => { commit(() => ({ ...s.state, units: offTableToReserve(s.state.units) })); clearSelection(); }}>Laden</button>
                    <button
                      type="button" className={btn} title="Mit dem aktuellen Stand überschreiben"
                      onClick={() => setSaves((all) => all.map((x) => (x.id === s.id ? { ...x, at: new Date().toISOString(), state } : x)))}
                    >
                      Ersetzen
                    </button>
                    <button type="button" className={btn} aria-label={`„${s.name}“ löschen`} onClick={() => setSaves((all) => all.filter((x) => x.id !== s.id))}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {units.length === 0 && (
        <p className="text-xs text-[#8C9DB5]">
          Noch keine Armee auf dem Tisch. Wähle oben eine Liste oder{' '}
          <button type="button" onClick={onOpenListCheck} className="underline text-amber-200 cursor-pointer">stelle eine im Listen-Check zusammen</button>.
        </p>
      )}

      {picker && (
        <ArmyPicker
          side={picker}
          title={picker === 'own' ? 'Eigene Armee wählen' : 'Gegnerliste wählen'}
          lists={lists}
          draft={draft.entries.length > 0 ? { label: draft.label, units: draft.entries.reduce((s, e) => s + Math.max(1, e.quantity), 0) } : null}
          onPickDraft={() => { loadArmy(picker, draft.entries, draft); setPicker(null); }}
          onPick={pickList}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
};

export default BattleTestView;
