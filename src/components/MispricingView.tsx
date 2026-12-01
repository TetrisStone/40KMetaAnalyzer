import React, { useEffect, useMemo, useRef, useState } from 'react';
import { usePersistedState } from '../lib/viewStateStore';
import {
  CartesianGrid,
  ReferenceLine,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { Check, Plus, SlidersHorizontal } from 'lucide-react';
import { WeaponProfile } from '../engine/crunch';
import { RulesConfig } from '../engine/rules';
import { computeMispricingAnalysis, MispricingPoint } from '../analytics/meta';
import { AbilityMode, getDatasheetSubFaction } from '../analytics/mathhammer';
import { AddToListPayload } from '../lib/draftListStore';
import { ChartContainer } from './ChartContainer';
import { CollapsibleSection } from './CollapsibleSection';
import {
  ArmyList,
  DatasheetFull,
  Faction,
  ListAttachment,
  ListUnit,
  TargetArchetype,
  TournamentEvent,
  TournamentGame,
  TournamentParticipant,
} from '../types/domain';

interface MispricingViewProps {
  activeFactionId: string;
  factions: Faction[];
  datasheets: DatasheetFull[];
  archetypes: TargetArchetype[];
  events: TournamentEvent[];
  participants: TournamentParticipant[];
  lists: ArmyList[];
  listUnits: ListUnit[];
  listAttachments: ListAttachment[];
  games: TournamentGame[];
  rules: RulesConfig;
  onSelectUnit: (
    datasheetId: string,
    unitSize?: number,
    initialWeapons?: WeaponProfile[],
    initialVariantLabel?: string,
    initialLeaderId?: string | null
  ) => void;
  onAddToList?: (payload: AddToListPayload) => void;
}

type MarkerShape = 'circle' | 'diamond' | 'triangle' | 'square';
type ComboMode = 'both' | 'solo' | 'combos';

interface SeriesVisual {
  fill: string;
  stroke: string;
  shape: MarkerShape;
  labelHint?: string;
}

const FACTION_PALETTE = [
  '#F59E0B',
  '#10B981',
  '#38BDF8',
  '#A78BFA',
  '#FB7185',
  '#F97316',
  '#2DD4BF',
  '#FACC15',
  '#818CF8',
  '#34D399',
  '#F472B6',
  '#60A5FA',
];

const SM_CHAPTER_VISUALS: Record<string, SeriesVisual> = {
  'Adeptus Astartes': { fill: '#F97316', stroke: '#FDBA74', shape: 'circle' },
  'Dark Angels': { fill: '#15803D', stroke: '#4ADE80', shape: 'circle' },
  Salamanders: { fill: '#4ADE80', stroke: '#BBF7D0', shape: 'circle' },
  'Blood Angels': { fill: '#EF4444', stroke: '#FCA5A5', shape: 'circle' },
  'Imperial Fists': { fill: '#FACC15', stroke: '#FEF08A', shape: 'circle' },
  Ultramarines: { fill: '#3B82F6', stroke: '#93C5FD', shape: 'circle' },
  'White Scars': { fill: '#F8FAFC', stroke: '#94A3B8', shape: 'circle' },
  'Space Wolves': { fill: '#94A3B8', stroke: '#E2E8F0', shape: 'circle' },
  'Black Templars': {
    fill: '#0B111B',
    stroke: '#F8FAFC',
    shape: 'diamond',
    labelHint: 'Raute · Schwarz/Weiß',
  },
  'Raven Guard': {
    fill: '#0B111B',
    stroke: '#C084FC',
    shape: 'triangle',
    labelHint: 'Dreieck · Schwarz/Violett',
  },
  'Iron Hands': {
    fill: '#0B111B',
    stroke: '#38BDF8',
    shape: 'square',
    labelHint: 'Quadrat · Schwarz/Eisen',
  },
  Deathwatch: {
    fill: '#0B111B',
    stroke: '#F59E0B',
    shape: 'diamond',
    labelHint: 'Raute · Schwarz/Gold',
  },
};

const X_PRESETS = [
  { label: 'Allround + M/OC', off: 0.4, def: 0.35, move: 0.15, oc: 0.1 },
  { label: 'Schaden pur', off: 1, def: 0, move: 0, oc: 0 },
  { label: '50/50 Kampf', off: 0.5, def: 0.5, move: 0, oc: 0 },
  { label: 'Mission / Scoring', off: 0.2, def: 0.3, move: 0.25, oc: 0.25 },
  { label: 'Tanky', off: 0.25, def: 0.65, move: 0.05, oc: 0.05 },
];

function getChapterVisual(chapter: string): SeriesVisual {
  return (
    SM_CHAPTER_VISUALS[chapter] ?? {
      fill: '#94A3B8',
      stroke: '#CBD5E1',
      shape: 'circle',
    }
  );
}

const MarkerGlyph: React.FC<{ visual: SeriesVisual; size?: number; isCombo?: boolean }> = ({
  visual,
  size = 12,
  isCombo = false,
}) => {
  const half = size / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
      {isCombo && (
        <circle
          cx={half}
          cy={half}
          r={half - 0.7}
          fill="none"
          stroke="#F59E0B"
          strokeWidth={1.1}
        />
      )}
      {visual.shape === 'circle' && (
        <circle
          cx={half}
          cy={half}
          r={isCombo ? half - 2.3 : half - 1.5}
          fill={visual.fill}
          stroke={visual.stroke}
          strokeWidth={1.5}
        />
      )}
      {visual.shape === 'diamond' && (
        <polygon
          points={`${half},1.5 ${size - 1.5},${half} ${half},${size - 1.5} 1.5,${half}`}
          fill={visual.fill}
          stroke={visual.stroke}
          strokeWidth={1.5}
        />
      )}
      {visual.shape === 'triangle' && (
        <polygon
          points={`${half},1.5 ${size - 1.5},${size - 1.5} 1.5,${size - 1.5}`}
          fill={visual.fill}
          stroke={visual.stroke}
          strokeWidth={1.5}
        />
      )}
      {visual.shape === 'square' && (
        <rect
          x={2}
          y={2}
          width={size - 4}
          height={size - 4}
          rx={1}
          fill={visual.fill}
          stroke={visual.stroke}
          strokeWidth={1.5}
        />
      )}
    </svg>
  );
};

function makeScatterShape(visual: SeriesVisual) {
  return (props: unknown) => {
    const { cx, cy, payload } = props as {
      cx?: number;
      cy?: number;
      payload?: MispricingPoint;
    };
    if (typeof cx !== 'number' || typeof cy !== 'number') return null;
    const isCombo = Boolean(payload?.isAttachedCombo);
    const r = isCombo ? 5.8 : 5.2;

    const halo = isCombo ? (
      <circle
        cx={cx}
        cy={cy}
        r={r + 3.2}
        fill="none"
        stroke="#F59E0B"
        strokeWidth={1.4}
        strokeDasharray="2.5 1.5"
        opacity={0.95}
      />
    ) : null;

    if (visual.shape === 'diamond') {
      const d = r + 1.2;
      return (
        <g>
          {halo}
          <polygon
            points={`${cx},${cy - d} ${cx + d},${cy} ${cx},${cy + d} ${cx - d},${cy}`}
            fill={visual.fill}
            stroke={visual.stroke}
            strokeWidth={1.8}
          />
        </g>
      );
    }
    if (visual.shape === 'triangle') {
      const d = r + 1.2;
      return (
        <g>
          {halo}
          <polygon
            points={`${cx},${cy - d} ${cx + d},${cy + d * 0.85} ${cx - d},${cy + d * 0.85}`}
            fill={visual.fill}
            stroke={visual.stroke}
            strokeWidth={1.8}
          />
        </g>
      );
    }
    if (visual.shape === 'square') {
      const s = r * 1.75;
      return (
        <g>
          {halo}
          <rect
            x={cx - s / 2}
            y={cy - s / 2}
            width={s}
            height={s}
            rx={1.5}
            fill={visual.fill}
            stroke={visual.stroke}
            strokeWidth={1.8}
          />
        </g>
      );
    }
    return (
      <g>
        {halo}
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill={visual.fill}
          stroke={visual.stroke}
          strokeWidth={1.5}
          fillOpacity={0.92}
        />
      </g>
    );
  };
}

export const MispricingView: React.FC<MispricingViewProps> = ({
  activeFactionId,
  factions,
  datasheets,
  archetypes,
  events,
  participants,
  lists,
  listUnits,
  listAttachments,
  games,
  rules,
  onSelectUnit,
  onAddToList,
}) => {
  const [yMetric, setYMetric] = usePersistedState<'usage' | 'winDelta'>(
    'mispricing.yMetric',
    'usage'
  );
  const [justAddedPointId, setJustAddedPointId] = useState<string | null>(null);

  const handleQuickAddPoint = (e: React.MouseEvent, pt: MispricingPoint) => {
    e.stopPropagation();
    if (!onAddToList) return;
    onAddToList({
      datasheetId: pt.datasheetId,
      unitSize: pt.unitSize,
      leaderId: pt.leaderId ?? null,
      displayName: pt.name,
    });
    setJustAddedPointId(pt.pointId);
    window.setTimeout(() => {
      setJustAddedPointId((prev) => (prev === pt.pointId ? null : prev));
    }, 1200);
  };
  const [scopeAllFactions, setScopeAllFactions] = usePersistedState<boolean>(
    'mispricing.scopeAllFactions',
    activeFactionId === 'ALL'
  );
  const [selectedGroups, setSelectedGroups] = usePersistedState<string[]>(
    'mispricing.selectedGroups',
    []
  );
  const [abilityMode, setAbilityMode] = usePersistedState<AbilityMode>(
    'mispricing.abilityMode',
    'passive'
  );
  const [comboMode, setComboMode] = usePersistedState<ComboMode>('mispricing.comboMode', 'both');

  // 4-Factor X-Axis Kombi weights (matching RankingView defaults)
  const [offenseWeight, setOffenseWeight] = usePersistedState<number>(
    'mispricing.offenseWeight',
    0.4
  );
  const [defenseWeight, setDefenseWeight] = usePersistedState<number>(
    'mispricing.defenseWeight',
    0.35
  );
  const [moveWeight, setMoveWeight] = usePersistedState<number>('mispricing.moveWeight', 0.15);
  const [ocWeight, setOcWeight] = usePersistedState<number>('mispricing.ocWeight', 0.1);

  // Follow top-bar faction switch automatically ONLY when faction actually changes (not on mount)
  const prevFactionRef = useRef<string>(activeFactionId);
  useEffect(() => {
    if (prevFactionRef.current === activeFactionId) return;
    prevFactionRef.current = activeFactionId;
    setScopeAllFactions(activeFactionId === 'ALL');
    setSelectedGroups([]);
  }, [activeFactionId, setScopeAllFactions, setSelectedGroups]);

  const isSpaceMarinesChapterView = !scopeAllFactions && activeFactionId === 'SM';

  const weightNorm = useMemo(() => {
    const rawSum = offenseWeight + defenseWeight + moveWeight + ocWeight;
    if (rawSum <= 0) return { off: 1, def: 0, move: 0, oc: 0 };
    return {
      off: offenseWeight / rawSum,
      def: defenseWeight / rawSum,
      move: moveWeight / rawSum,
      oc: ocWeight / rawSum,
    };
  }, [offenseWeight, defenseWeight, moveWeight, ocWeight]);

  const isPureOffenseX =
    weightNorm.def === 0 && weightNorm.move === 0 && weightNorm.oc === 0 && weightNorm.off > 0;

  const computeXScore = (pt: MispricingPoint): number => {
    if (isPureOffenseX) {
      return pt.efficiency * 100;
    }
    const { off: wOff, def: wDef, move: wMove, oc: wOc } = weightNorm;
    if ((wOff > 0 && pt.efficiency <= 0) || (wDef > 0 && pt.durabilityPerPt <= 0)) {
      return 0;
    }
    const moveVal = Math.max(1, pt.move) / 6;
    const ocVal = Math.max(0.2, pt.ocPer100Pts);
    const combined =
      (wOff > 0 ? Math.pow(pt.efficiency, wOff) : 1) *
      (wDef > 0 ? Math.pow(pt.durabilityPerPt, wDef) : 1) *
      (wMove > 0 ? Math.pow(moveVal, wMove) : 1) *
      (wOc > 0 ? Math.pow(ocVal, wOc) : 1);
    return combined * 100;
  };

  // Available selectable groups (Space Marines chapters OR all factions)
  const availableGroups = useMemo(() => {
    if (isSpaceMarinesChapterView) {
      const counts = new Map<string, number>();
      for (const ds of datasheets) {
        if (ds.faction_id !== 'SM') continue;
        const ch = getDatasheetSubFaction(ds);
        counts.set(ch, (counts.get(ch) ?? 0) + 1);
      }
      return Array.from(counts.entries())
        .sort(([a], [b]) => {
          if (a === 'Adeptus Astartes') return -1;
          if (b === 'Adeptus Astartes') return 1;
          return a.localeCompare(b);
        })
        .map(([chapter, count]) => ({
          key: chapter,
          label: chapter,
          count,
          visual: getChapterVisual(chapter),
        }));
    }

    if (scopeAllFactions) {
      const counts = new Map<string, number>();
      for (const ds of datasheets) {
        counts.set(ds.faction_id, (counts.get(ds.faction_id) ?? 0) + 1);
      }
      return factions
        .filter((f) => (counts.get(f.id) ?? 0) > 0)
        .map((f, idx) => ({
          key: f.id,
          label: f.name,
          count: counts.get(f.id) ?? 0,
          visual: {
            fill: FACTION_PALETTE[idx % FACTION_PALETTE.length],
            stroke: FACTION_PALETTE[idx % FACTION_PALETTE.length],
            shape: 'circle',
          } as SeriesVisual,
        }));
    }

    return [];
  }, [isSpaceMarinesChapterView, scopeAllFactions, datasheets, factions]);

  const toggleGroup = (key: string) => {
    setSelectedGroups((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const analysis = useMemo(
    () =>
      computeMispricingAnalysis(
        datasheets,
        archetypes,
        events,
        participants,
        lists,
        listUnits,
        games,
        {
          factionId: scopeAllFactions ? 'ALL' : activeFactionId,
          startDate: '2026-06-01',
          endDate: '2027-12-31',
          minPlayers: 16,
          minRounds: 3,
          minListCoverage: 0.7,
          country: 'ALL',
          onlyUndefeated: false,
          onlyTopCut: false,
          excludeMirrors: true,
        },
        rules,
        {
          ...(isSpaceMarinesChapterView && selectedGroups.length > 0
            ? { allowedSubFactions: selectedGroups }
            : scopeAllFactions && selectedGroups.length > 0
            ? { allowedFactionIds: selectedGroups }
            : {}),
          abilityMode,
          comboMode,
        },
        listAttachments
      ),
    [
      datasheets,
      archetypes,
      events,
      participants,
      lists,
      listUnits,
      listAttachments,
      games,
      scopeAllFactions,
      activeFactionId,
      rules,
      isSpaceMarinesChapterView,
      selectedGroups,
      abilityMode,
      comboMode,
    ]
  );

  const xScoreById = useMemo(() => {
    const map = new Map<string, number>();
    for (const pt of analysis.points) {
      map.set(pt.pointId, computeXScore(pt));
    }
    return map;
  }, [analysis.points, weightNorm, isPureOffenseX]);

  const seriesList = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        visual: SeriesVisual;
        data: Array<MispricingPoint & { xVal: number; yVal: number }>;
      }
    >();

    if (isSpaceMarinesChapterView) {
      for (const g of availableGroups) {
        map.set(g.key, { key: g.key, name: g.label, visual: g.visual, data: [] });
      }
      for (const pt of analysis.points) {
        const key = pt.subFaction || 'Adeptus Astartes';
        const entry = map.get(key) ?? {
          key,
          name: key,
          visual: getChapterVisual(key),
          data: [],
        };
        entry.data.push({
          ...pt,
          xVal: Number((xScoreById.get(pt.pointId) ?? 0).toFixed(1)),
          yVal:
            yMetric === 'usage'
              ? Number((pt.usageRate * 100).toFixed(1))
              : Number((pt.winDelta * 100).toFixed(2)),
        });
        map.set(key, entry);
      }
      return Array.from(map.values()).filter((s) => s.data.length > 0);
    }

    factions.forEach((f, idx) => {
      const color = FACTION_PALETTE[idx % FACTION_PALETTE.length];
      map.set(f.id, {
        key: f.id,
        name: f.name,
        visual: { fill: color, stroke: color, shape: 'circle' },
        data: [],
      });
    });

    for (const pt of analysis.points) {
      const entry = map.get(pt.factionId) ?? {
        key: pt.factionId,
        name: pt.factionName,
        visual: { fill: '#94A3B8', stroke: '#CBD5E1', shape: 'circle' },
        data: [],
      };
      entry.data.push({
        ...pt,
        xVal: Number((xScoreById.get(pt.pointId) ?? 0).toFixed(1)),
        yVal:
          yMetric === 'usage'
            ? Number((pt.usageRate * 100).toFixed(1))
            : Number((pt.winDelta * 100).toFixed(2)),
      });
      map.set(pt.factionId, entry);
    }

    return Array.from(map.values()).filter((s) => s.data.length > 0);
  }, [analysis.points, availableGroups, factions, isSpaceMarinesChapterView, yMetric, xScoreById]);

  const avgX = useMemo(() => {
    if (analysis.points.length === 0) return 0;
    let sum = 0;
    for (const pt of analysis.points) sum += xScoreById.get(pt.pointId) ?? 0;
    return sum / analysis.points.length;
  }, [analysis.points, xScoreById]);

  const avgY = useMemo(() => {
    if (analysis.points.length === 0) return 0;
    if (yMetric === 'winDelta') return 0;
    return (
      (analysis.points.reduce((s, p) => s + p.usageRate, 0) / analysis.points.length) * 100
    );
  }, [analysis.points, yMetric]);

  const openPointDetail = (pt: MispricingPoint) => {
    onSelectUnit(pt.datasheetId, pt.unitSize, undefined, undefined, pt.leaderId);
  };

  return (
    <div className="space-y-4">
      {/* Compact Header Bar (Primary Y-Axis & Scope Controls) */}
      <div className="bg-[#101826] border border-[#1E2B3E] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div>
          <h2 className="text-sm font-semibold text-[#E6EDF5]">
            Mispricing: Rechnerisches Profil vs. Turnier-Realität
          </h2>
          <p className="text-xs text-[#8C9DB5] mt-0.5">
            R² ={' '}
            <span className="font-mono text-amber-300">{analysis.rSquared.toFixed(3)}</span> ·{' '}
            {analysis.soloCount} Solo
            {analysis.comboCount > 0 && (
              <>
                {' '}
                + <span className="text-amber-300 font-medium">{analysis.comboCount} Leader-Kombis</span>
              </>
            )}{' '}
            · Ø {isPureOffenseX ? 'Effizienz' : 'Profil-Score'}{' '}
            <span className="font-mono text-[#CBD5E1]">
              {avgX.toFixed(1)}
              {isPureOffenseX ? ' %' : ''}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Y-Axis Toggle */}
          <div className="inline-flex bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]">
            <button
              type="button"
              onClick={() => setYMetric('usage')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                yMetric === 'usage' ? 'bg-amber-500 text-[#0A0F1A] font-semibold' : 'text-[#94A3B8]'
              }`}
            >
              Y: Usage (%)
            </button>
            <button
              type="button"
              onClick={() => setYMetric('winDelta')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                yMetric === 'winDelta'
                  ? 'bg-amber-500 text-[#0A0F1A] font-semibold'
                  : 'text-[#94A3B8]'
              }`}
            >
              Y: Win-Delta (pp)
            </button>
          </div>

          {/* Scope Toggle */}
          <div className="inline-flex bg-[#0A0F1A] p-1 rounded-lg border border-[#1E2B3E]">
            <button
              type="button"
              onClick={() => {
                setScopeAllFactions(true);
                setSelectedGroups([]);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                scopeAllFactions ? 'bg-[#1E2B3E] text-[#E6EDF5]' : 'text-[#8C9DB5]'
              }`}
            >
              Alle Fraktionen
            </button>
            <button
              type="button"
              disabled={activeFactionId === 'ALL'}
              onClick={() => {
                setScopeAllFactions(false);
                setSelectedGroups([]);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer disabled:opacity-40 ${
                !scopeAllFactions ? 'bg-[#1E2B3E] text-[#E6EDF5]' : 'text-[#8C9DB5]'
              }`}
            >
              Nur aktive Fraktion
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Profile Weighting, Abilities & Group Filter */}
      <CollapsibleSection
        title="Profil-Gewichtung & Filter"
        icon={<SlidersHorizontal className="w-4 h-4 text-amber-400" />}
        badge={selectedGroups.length > 0 ? `${selectedGroups.length} Gruppen` : null}
        badgeTone="amber"
        defaultOpen={false}
        summary={
          <span className="text-[11px] text-[#8C9DB5] font-mono truncate">
            Abilities: {abilityMode === 'off' ? 'Aus' : abilityMode === 'passive' ? 'Immer aktiv' : 'Alle'} ·{' '}
            {comboMode === 'both' ? 'Solo + Kombis' : comboMode === 'solo' ? 'Nur Solo' : 'Nur Kombis'} ·{' '}
            X: {Math.round(weightNorm.off * 100)}/{Math.round(weightNorm.def * 100)}/{Math.round(weightNorm.move * 100)}/{Math.round(weightNorm.oc * 100)}
          </span>
        }
      >
        <div className="space-y-3.5">
          {/* Abilities & Attached Leader Combos Row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {/* Abilities Mode */}
              <div
                className="flex items-center gap-2"
                title="Datasheet- & Leader-Abilities (offensiv & defensiv): Immer aktiv = dauerhaft gültige Fähigkeiten, Alle (+ bedingt) = zusätzlich situative & 1×/Spiel-Fähigkeiten"
              >
                <span className="text-[11px] text-[#8C9DB5] font-medium">Abilities:</span>
                <div className="inline-flex bg-[#0A0F1A] p-0.5 rounded-lg border border-[#1E2B3E]">
                  {(
                    [
                      { id: 'off', label: 'Aus' },
                      { id: 'passive', label: 'Immer aktiv' },
                      { id: 'all', label: 'Alle (+ bedingt)' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAbilityMode(opt.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                        abilityMode === opt.id
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Attached Leader Combos Mode */}
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#8C9DB5] font-medium">Einheiten:</span>
                <div className="inline-flex bg-[#0A0F1A] p-0.5 rounded-lg border border-[#1E2B3E]">
                  {(
                    [
                      { id: 'both', label: 'Solo + Echte Leader-Kombis' },
                      { id: 'solo', label: 'Nur Solo' },
                      { id: 'combos', label: 'Nur Leader-Kombis' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setComboMode(opt.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                        comboMode === opt.id
                          ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                          : 'text-[#8C9DB5] hover:text-[#E6EDF5]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {comboMode !== 'solo' && (
              <div className="flex items-center gap-1.5 text-[11px] text-[#8C9DB5]">
                <MarkerGlyph
                  visual={{ fill: '#3B82F6', stroke: '#93C5FD', shape: 'circle' }}
                  size={13}
                  isCombo
                />
                <span>Goldener Ring = echte Turnier-Kombi (Bodyguard + Leader aus Listen)</span>
              </div>
            )}
          </div>

          {/* 4-Factor X-Axis Kombi Sliders */}
          <div className="pt-3 border-t border-[#1E2B3E] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[#8C9DB5] font-medium mr-1">
                  X-Achse Gewichtung:
                </span>
                {X_PRESETS.map((p) => {
                  const isActive =
                    Math.abs(weightNorm.off - p.off) < 0.02 &&
                    Math.abs(weightNorm.def - p.def) < 0.02 &&
                    Math.abs(weightNorm.move - p.move) < 0.02 &&
                    Math.abs(weightNorm.oc - p.oc) < 0.02;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setOffenseWeight(p.off);
                        setDefenseWeight(p.def);
                        setMoveWeight(p.move);
                        setOcWeight(p.oc);
                      }}
                      className={`px-2 py-0.5 text-[11px] rounded border transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-amber-500/20 border-amber-500/60 text-amber-200 font-medium'
                          : 'bg-[#0A0F1A] border-[#1E2B3E] text-[#94A3B8] hover:text-[#E6EDF5]'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
              <span className="text-[11px] text-[#6E8099]">
                Regression: <span className="font-mono">usage ~ eff + haltb + oc/100 + m</span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-[#0A0F1A]/70 border border-[#1A2434] rounded-lg px-3 py-2.5">
              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-amber-300 font-medium">Schaden</span>
                  <span className="font-mono text-[#E6EDF5] tabular-nums">
                    {Math.round(weightNorm.off * 100)} %
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(offenseWeight * 100)}
                  onChange={(e) => setOffenseWeight(Number(e.target.value) / 100)}
                  className="w-full accent-amber-500 cursor-pointer h-1.5"
                />
              </label>

              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-sky-300 font-medium">Haltbarkeit</span>
                  <span className="font-mono text-[#E6EDF5] tabular-nums">
                    {Math.round(weightNorm.def * 100)} %
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(defenseWeight * 100)}
                  onChange={(e) => setDefenseWeight(Number(e.target.value) / 100)}
                  className="w-full accent-sky-400 cursor-pointer h-1.5"
                />
              </label>

              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-emerald-300 font-medium">Bewegung (M)</span>
                  <span className="font-mono text-[#E6EDF5] tabular-nums">
                    {Math.round(weightNorm.move * 100)} %
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(moveWeight * 100)}
                  onChange={(e) => setMoveWeight(Number(e.target.value) / 100)}
                  className="w-full accent-emerald-400 cursor-pointer h-1.5"
                />
              </label>

              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-violet-300 font-medium">OC / 100 Pkt</span>
                  <span className="font-mono text-[#E6EDF5] tabular-nums">
                    {Math.round(weightNorm.oc * 100)} %
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(ocWeight * 100)}
                  onChange={(e) => setOcWeight(Number(e.target.value) / 100)}
                  className="w-full accent-violet-400 cursor-pointer h-1.5"
                />
              </label>
            </div>
          </div>

          {/* Multi-Select Chapter / Faction Filter & Color Legend */}
          {availableGroups.length > 1 && (
            <div className="pt-3 border-t border-[#1E2B3E] flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#8C9DB5] mr-1">
                {isSpaceMarinesChapterView
                  ? 'Orden filtern (Mehrfachauswahl):'
                  : 'Fraktionen filtern:'}
              </span>
              <button
                type="button"
                onClick={() => setSelectedGroups([])}
                className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                  selectedGroups.length === 0
                    ? 'bg-amber-500/20 border-amber-500/60 text-amber-200 font-medium'
                    : 'bg-[#0A0F1A] border-[#1E2B3E] text-[#94A3B8] hover:text-[#E6EDF5]'
                }`}
              >
                {isSpaceMarinesChapterView ? 'Alle Orden' : 'Alle'}
              </button>
              {availableGroups.map((g) => {
                const active = selectedGroups.includes(g.key);
                const dimmed = selectedGroups.length > 0 && !active;
                return (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => toggleGroup(g.key)}
                    title={g.visual.labelHint ? `${g.label} (${g.visual.labelHint})` : g.label}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#182334] border-amber-400/70 text-[#E6EDF5] font-medium'
                        : dimmed
                        ? 'bg-[#0A0F1A] border-[#1E2B3E] text-[#64748B] opacity-60 hover:opacity-100'
                        : 'bg-[#0A0F1A] border-[#1E2B3E] text-[#CBD5E1] hover:border-[#334663]'
                    }`}
                  >
                    <MarkerGlyph visual={g.visual} size={11} />
                    <span>{g.label}</span>
                    <span className="font-mono text-[10px] text-[#6E8099]">{g.count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </CollapsibleSection>

      {/* Scatter Chart */}
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs text-[#8C9DB5]">
          <span>
            {isPureOffenseX
              ? `X-Achse: Meta-gewichtete Offensiv-Effizienz (% getötete Punkte pro eigenem Punkt · Schnitt ${avgX.toFixed(1)} %)`
              : `X-Achse: Profil-Kombi-Score (${Math.round(weightNorm.off * 100)}% Schaden · ${Math.round(weightNorm.def * 100)}% Haltb. · ${Math.round(weightNorm.move * 100)}% M · ${Math.round(weightNorm.oc * 100)}% OC · Schnitt ${avgX.toFixed(1)})`}
          </span>
          <span>
            Unten rechts = potenzielle Sleeper · Oben links = Utility / Meta-Überschätzung
          </span>
        </div>

        <ChartContainer className="h-96 w-full">
            <ScatterChart margin={{ top: 16, right: 24, bottom: 24, left: 8 }}>
              <CartesianGrid stroke="#1F2A3C" strokeDasharray="3 3" />
              <XAxis
                type="number"
                dataKey="xVal"
                name={isPureOffenseX ? 'Effizienz' : 'Profil-Score'}
                unit={isPureOffenseX ? '%' : ''}
                stroke="#8C9DB5"
                tick={{ fontSize: 11 }}
                label={{
                  value: isPureOffenseX ? 'Meta-Effizienz (%)' : 'Profil-Kombi-Score',
                  position: 'insideBottom',
                  offset: -12,
                  fill: '#8C9DB5',
                  fontSize: 11,
                }}
              />
              <YAxis
                type="number"
                dataKey="yVal"
                name={yMetric === 'usage' ? 'Usage' : 'Win-Delta'}
                unit={yMetric === 'usage' ? '%' : ' pp'}
                stroke="#8C9DB5"
                tick={{ fontSize: 11 }}
              />
              <ZAxis range={[70, 140]} />
              <ReferenceLine x={avgX} stroke="#334663" strokeDasharray="4 4" />
              <ReferenceLine y={avgY} stroke="#334663" strokeDasharray="4 4" />
              <Tooltip
                cursor={{ strokeDasharray: '3 3', stroke: '#475569' }}
                content={({ active, payload }) => {
                  if (!active || !payload || !payload.length) return null;
                  const pt = payload[0].payload as MispricingPoint & { xVal: number };
                  const factionLabel =
                    pt.factionId === 'SM' && pt.subFaction
                      ? `${pt.factionName} · ${pt.subFaction}`
                      : pt.factionName;
                  return (
                    <div className="bg-[#0E1522] border border-[#253347] rounded-md p-3 text-xs space-y-1.5 shadow-xl max-w-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-[#E6EDF5] leading-snug">{pt.name}</div>
                        {pt.isAttachedCombo && (
                          <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                            Leader-Kombi
                          </span>
                        )}
                      </div>
                      <div className="text-[#8C9DB5]">
                        {factionLabel} · {pt.pts} Pkt · M{pt.move}&quot; · OC {pt.totalOc} (
                        {pt.ocPer100Pts.toFixed(1)}/100)
                      </div>
                      {pt.abilityBadges.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {pt.abilityBadges.slice(0, 4).map((b, idx) => (
                            <span
                              key={idx}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300"
                            >
                              {b}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="font-mono tabular-nums pt-1 border-t border-[#1F2A3C] space-y-0.5">
                        {!isPureOffenseX && (
                          <div>
                            Profil-Score:{' '}
                            <span className="text-amber-200 font-semibold">
                              {pt.xVal.toFixed(1)}
                            </span>
                          </div>
                        )}
                        <div>
                          Effizienz:{' '}
                          <span className="text-amber-300">
                            {(pt.efficiency * 100).toFixed(1)} %
                          </span>
                        </div>
                        <div>
                          Haltbarkeit/Pkt:{' '}
                          <span className="text-sky-300">{pt.durabilityPerPt.toFixed(2)}×</span>
                        </div>
                        <div>
                          Usage:{' '}
                          <span className="text-[#E6EDF5]">
                            {(pt.usageRate * 100).toFixed(1)} %
                          </span>{' '}
                          <span className="text-[#6E8099]">
                            ({pt.listsCount} Listen · Erw. {(pt.predictedUsage * 100).toFixed(1)} %)
                          </span>
                        </div>
                        <div>
                          Win-Delta:{' '}
                          <span className={pt.winDelta >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                            {pt.winDelta >= 0 ? '+' : ''}
                            {(pt.winDelta * 100).toFixed(1)} pp
                          </span>{' '}
                          <span className="text-[#6E8099]">({pt.games} Spiele)</span>
                        </div>
                        <div>
                          Residuum:{' '}
                          <span className={pt.residual < 0 ? 'text-emerald-400' : 'text-amber-300'}>
                            {pt.residual >= 0 ? '+' : ''}
                            {(pt.residual * 100).toFixed(1)} pp
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                }}
              />
              {seriesList.map((s) => (
                <Scatter
                  key={s.key}
                  name={s.name}
                  data={s.data}
                  fill={s.visual.fill}
                  shape={makeScatterShape(s.visual)}
                  onClick={(point: unknown) => {
                    const p = point as { payload?: MispricingPoint } & Partial<MispricingPoint>;
                    const target = p?.payload ?? (p?.datasheetId ? (p as MispricingPoint) : null);
                    if (target) openPointDetail(target);
                  }}
                  style={{ cursor: 'pointer' }}
                />
              ))}
            </ScatterChart>
        </ChartContainer>
      </div>

      {/* Top 10 Negative & Positive Residuals Tables */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Top 10 Negative Residuals (Sleepers) */}
        <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1F2A3C]">
            <h3 className="text-sm font-semibold text-emerald-400">
              Top 10 Negative Residuen (Von der Meta übersehen / Sleeper)
            </h3>
            <p className="text-xs text-[#8C9DB5] mt-0.5">
              Starke Profilwerte (inkl. aktiver Abilities), aber deutlich seltener gespielt als erwartet
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                  <th className="py-2 px-3">Einheit / Kombi</th>
                  <th className="py-2 px-2 text-right">
                    {isPureOffenseX ? 'Effizienz' : 'Profil-Score'}
                  </th>
                  <th className="py-2 px-2 text-right">Usage</th>
                  <th className="py-2 px-2 text-right">Erwartet</th>
                  <th className="py-2 px-3 text-right">Residuum</th>
                  {onAddToList && <th className="py-2 px-2 w-16" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2434] text-xs">
                {analysis.topSleepers.map((pt) => {
                  const score = xScoreById.get(pt.pointId) ?? 0;
                  return (
                    <tr
                      key={pt.pointId}
                      onClick={() => openPointDetail(pt)}
                      className="h-9 hover:bg-[#162033] cursor-pointer"
                    >
                      <td className="py-2 px-3">
                        <span className="inline-flex items-center gap-1.5 flex-wrap">
                          {isSpaceMarinesChapterView && (
                            <MarkerGlyph
                              visual={getChapterVisual(pt.subFaction)}
                              size={11}
                              isCombo={pt.isAttachedCombo}
                            />
                          )}
                          <span className="font-medium text-[#E6EDF5]">{pt.name}</span>
                          {pt.isAttachedCombo && (
                            <span className="text-[10px] px-1 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              Kombi
                            </span>
                          )}
                          <span className="text-[#6E8099]">
                            {pt.factionId === 'SM' ? pt.subFaction : pt.factionId}
                          </span>
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-amber-300">
                        {score.toFixed(1)}
                        {isPureOffenseX ? ' %' : ''}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-[#CBD5E1]">
                        {(pt.usageRate * 100).toFixed(1)} %
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-[#8C9DB5]">
                        {(pt.predictedUsage * 100).toFixed(1)} %
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-emerald-400">
                        {(pt.residual * 100).toFixed(1)} pp
                      </td>
                      {onAddToList && (
                        <td className="py-1.5 px-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => handleQuickAddPoint(e, pt)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border transition-colors cursor-pointer ${
                              justAddedPointId === pt.pointId
                                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300'
                            }`}
                            title="Direkt zur Armeeliste hinzufügen"
                          >
                            {justAddedPointId === pt.pointId ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Plus className="w-3 h-3" />
                            )}
                            Liste
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Top 10 Positive Residuals (Overvalued / Utility Stars) */}
        <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1F2A3C]">
            <h3 className="text-sm font-semibold text-amber-300">
              Top 10 Positive Residuen (Stark über Profilwert gespielt)
            </h3>
            <p className="text-xs text-[#8C9DB5] mt-0.5">
              Deutlich häufiger gespielt als Profilwerte erklären – meist wegen Utility, Synergien oder Turnier-Tech
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                  <th className="py-2 px-3">Einheit / Kombi</th>
                  <th className="py-2 px-2 text-right">
                    {isPureOffenseX ? 'Effizienz' : 'Profil-Score'}
                  </th>
                  <th className="py-2 px-2 text-right">Usage</th>
                  <th className="py-2 px-2 text-right">Erwartet</th>
                  <th className="py-2 px-3 text-right">Residuum</th>
                  {onAddToList && <th className="py-2 px-2 w-16" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2434] text-xs">
                {analysis.topOvervalued.map((pt) => {
                  const score = xScoreById.get(pt.pointId) ?? 0;
                  return (
                    <tr
                      key={pt.pointId}
                      onClick={() => openPointDetail(pt)}
                      className="h-9 hover:bg-[#162033] cursor-pointer"
                    >
                      <td className="py-2 px-3">
                        <span className="inline-flex items-center gap-1.5 flex-wrap">
                          {isSpaceMarinesChapterView && (
                            <MarkerGlyph
                              visual={getChapterVisual(pt.subFaction)}
                              size={11}
                              isCombo={pt.isAttachedCombo}
                            />
                          )}
                          <span className="font-medium text-[#E6EDF5]">{pt.name}</span>
                          {pt.isAttachedCombo && (
                            <span className="text-[10px] px-1 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              Kombi
                            </span>
                          )}
                          <span className="text-[#6E8099]">
                            {pt.factionId === 'SM' ? pt.subFaction : pt.factionId}
                          </span>
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-[#CBD5E1]">
                        {score.toFixed(1)}
                        {isPureOffenseX ? ' %' : ''}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-[#E6EDF5]">
                        {(pt.usageRate * 100).toFixed(1)} %
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-[#8C9DB5]">
                        {(pt.predictedUsage * 100).toFixed(1)} %
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-amber-300">
                        +{(pt.residual * 100).toFixed(1)} pp
                      </td>
                      {onAddToList && (
                        <td className="py-1.5 px-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => handleQuickAddPoint(e, pt)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border transition-colors cursor-pointer ${
                              justAddedPointId === pt.pointId
                                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                : 'bg-[#0A0F1A] border-[#253347] text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300'
                            }`}
                            title="Direkt zur Armeeliste hinzufügen"
                          >
                            {justAddedPointId === pt.pointId ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Plus className="w-3 h-3" />
                            )}
                            Liste
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
