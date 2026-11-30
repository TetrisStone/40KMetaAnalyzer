import React, { useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { RulesConfig } from '../engine/rules';
import { computeMispricingAnalysis, MispricingPoint } from '../analytics/meta';
import { getDatasheetSubFaction } from '../analytics/mathhammer';
import {
  ArmyList,
  DatasheetFull,
  Faction,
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
  games: TournamentGame[];
  rules: RulesConfig;
  onSelectUnit: (datasheetId: string) => void;
}

type MarkerShape = 'circle' | 'diamond' | 'triangle' | 'square';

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

function getChapterVisual(chapter: string): SeriesVisual {
  return (
    SM_CHAPTER_VISUALS[chapter] ?? {
      fill: '#94A3B8',
      stroke: '#CBD5E1',
      shape: 'circle',
    }
  );
}

const MarkerGlyph: React.FC<{ visual: SeriesVisual; size?: number }> = ({ visual, size = 12 }) => {
  const half = size / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
      {visual.shape === 'circle' && (
        <circle
          cx={half}
          cy={half}
          r={half - 1.5}
          fill={visual.fill}
          stroke={visual.stroke}
          strokeWidth={1.6}
        />
      )}
      {visual.shape === 'diamond' && (
        <polygon
          points={`${half},1 ${size - 1},${half} ${half},${size - 1} 1,${half}`}
          fill={visual.fill}
          stroke={visual.stroke}
          strokeWidth={1.6}
        />
      )}
      {visual.shape === 'triangle' && (
        <polygon
          points={`${half},1 ${size - 1},${size - 1.5} 1,${size - 1.5}`}
          fill={visual.fill}
          stroke={visual.stroke}
          strokeWidth={1.6}
        />
      )}
      {visual.shape === 'square' && (
        <rect
          x={1.5}
          y={1.5}
          width={size - 3}
          height={size - 3}
          rx={1}
          fill={visual.fill}
          stroke={visual.stroke}
          strokeWidth={1.6}
        />
      )}
    </svg>
  );
};

function makeScatterShape(visual: SeriesVisual) {
  return (props: unknown) => {
    const { cx, cy } = props as { cx?: number; cy?: number };
    if (typeof cx !== 'number' || typeof cy !== 'number') return null;
    const r = 5.5;
    if (visual.shape === 'diamond') {
      const d = r + 1.2;
      return (
        <polygon
          points={`${cx},${cy - d} ${cx + d},${cy} ${cx},${cy + d} ${cx - d},${cy}`}
          fill={visual.fill}
          stroke={visual.stroke}
          strokeWidth={1.8}
        />
      );
    }
    if (visual.shape === 'triangle') {
      const d = r + 1.2;
      return (
        <polygon
          points={`${cx},${cy - d} ${cx + d},${cy + d * 0.85} ${cx - d},${cy + d * 0.85}`}
          fill={visual.fill}
          stroke={visual.stroke}
          strokeWidth={1.8}
        />
      );
    }
    if (visual.shape === 'square') {
      const s = r * 1.75;
      return (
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
      );
    }
    return (
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill={visual.fill}
        stroke={visual.stroke}
        strokeWidth={1.5}
        fillOpacity={0.92}
      />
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
  games,
  rules,
  onSelectUnit,
}) => {
  const [yMetric, setYMetric] = useState<'usage' | 'winDelta'>('usage');
  const [scopeAllFactions, setScopeAllFactions] = useState<boolean>(activeFactionId === 'ALL');
  const [selectedGroups, setSelectedGroups] = useState<string[]>([]);

  // Follow top-bar faction switch automatically and reset multi-select filters
  useEffect(() => {
    setScopeAllFactions(activeFactionId === 'ALL');
    setSelectedGroups([]);
  }, [activeFactionId]);

  const isSpaceMarinesChapterView = !scopeAllFactions && activeFactionId === 'SM';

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
        isSpaceMarinesChapterView && selectedGroups.length > 0
          ? { allowedSubFactions: selectedGroups }
          : scopeAllFactions && selectedGroups.length > 0
          ? { allowedFactionIds: selectedGroups }
          : undefined
      ),
    [
      datasheets,
      archetypes,
      events,
      participants,
      lists,
      listUnits,
      games,
      scopeAllFactions,
      activeFactionId,
      rules,
      isSpaceMarinesChapterView,
      selectedGroups,
    ]
  );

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
          xVal: Number((pt.efficiency * 100).toFixed(1)),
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
        xVal: Number((pt.efficiency * 100).toFixed(1)),
        yVal:
          yMetric === 'usage'
            ? Number((pt.usageRate * 100).toFixed(1))
            : Number((pt.winDelta * 100).toFixed(2)),
      });
      map.set(pt.factionId, entry);
    }

    return Array.from(map.values()).filter((s) => s.data.length > 0);
  }, [analysis.points, availableGroups, factions, isSpaceMarinesChapterView, yMetric]);

  const avgX = useMemo(() => {
    if (analysis.points.length === 0) return 0;
    return (
      (analysis.points.reduce((s, p) => s + p.efficiency, 0) / analysis.points.length) * 100
    );
  }, [analysis.points]);

  const avgY = useMemo(() => {
    if (analysis.points.length === 0) return 0;
    if (yMetric === 'winDelta') return 0;
    return (
      (analysis.points.reduce((s, p) => s + p.usageRate, 0) / analysis.points.length) * 100
    );
  }, [analysis.points, yMetric]);

  return (
    <div className="space-y-5">
      {/* Controls & Regression Summary */}
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#E6EDF5]">
              Mispricing: Rechnerische Effizienz vs. Turnier-Realität
            </h2>
            <p className="text-xs text-[#8C9DB5] mt-0.5">
              Lineare Regression{' '}
              <span className="font-mono text-[#CBD5E1]">
                usage ~ effizienz + haltbarkeit + oc + move
              </span>{' '}
              · R² ={' '}
              <span className="font-mono text-amber-300">{analysis.rSquared.toFixed(3)}</span> ·{' '}
              {analysis.points.length} Einheiten · Ø Effizienz{' '}
              <span className="font-mono text-[#CBD5E1]">{avgX.toFixed(1)} %</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-[#0B111B] p-1 rounded-md border border-[#1F2A3C]">
              <button
                type="button"
                onClick={() => setYMetric('usage')}
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                  yMetric === 'usage' ? 'bg-amber-500 text-[#0B111B] font-semibold' : 'text-[#94A3B8]'
                }`}
              >
                Y: Usage (%)
              </button>
              <button
                type="button"
                onClick={() => setYMetric('winDelta')}
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                  yMetric === 'winDelta'
                    ? 'bg-amber-500 text-[#0B111B] font-semibold'
                    : 'text-[#94A3B8]'
                }`}
              >
                Y: Win-Delta (pp)
              </button>
            </div>

            <div className="inline-flex bg-[#0B111B] p-1 rounded-md border border-[#1F2A3C]">
              <button
                type="button"
                onClick={() => {
                  setScopeAllFactions(true);
                  setSelectedGroups([]);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                  scopeAllFactions ? 'bg-[#1F2A3C] text-[#E6EDF5]' : 'text-[#8C9DB5]'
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
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer disabled:opacity-40 ${
                  !scopeAllFactions ? 'bg-[#1F2A3C] text-[#E6EDF5]' : 'text-[#8C9DB5]'
                }`}
              >
                Nur aktive Fraktion
              </button>
            </div>
          </div>
        </div>

        {/* Multi-Select Chapter / Faction Filter & Color Legend */}
        {availableGroups.length > 1 && (
          <div className="pt-3 border-t border-[#1F2A3C] flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#8C9DB5] mr-1">
              {isSpaceMarinesChapterView ? 'Orden filtern (Mehrfachauswahl):' : 'Fraktionen filtern:'}
            </span>
            <button
              type="button"
              onClick={() => setSelectedGroups([])}
              className={`px-2.5 py-1 text-xs rounded border transition-colors cursor-pointer ${
                selectedGroups.length === 0
                  ? 'bg-amber-500/20 border-amber-500/60 text-amber-200 font-medium'
                  : 'bg-[#0B111B] border-[#1F2A3C] text-[#94A3B8] hover:text-[#E6EDF5]'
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
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#182334] border-amber-400/70 text-[#E6EDF5] font-medium'
                      : dimmed
                      ? 'bg-[#0B111B] border-[#1F2A3C] text-[#64748B] opacity-60 hover:opacity-100'
                      : 'bg-[#0B111B] border-[#1F2A3C] text-[#CBD5E1] hover:border-[#334663]'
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

      {/* Scatter Chart */}
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs text-[#8C9DB5]">
          <span>
            X-Achse: Meta-gewichtete Offensiv-Effizienz (% getötete Punkte pro eigenem Punkt · gestrichelte Linie = Schnitt {avgX.toFixed(1)} %)
          </span>
          <span>
            Unten rechts = potenzielle Sleeper · Oben links = Utility / Meta-Überschätzung
          </span>
        </div>

        <div className="h-96">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 16, right: 24, bottom: 24, left: 8 }}>
              <CartesianGrid stroke="#1F2A3C" strokeDasharray="3 3" />
              <XAxis
                type="number"
                dataKey="xVal"
                name="Effizienz"
                unit="%"
                stroke="#8C9DB5"
                tick={{ fontSize: 11 }}
                label={{
                  value: 'Meta-Effizienz (%)',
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
                  const pt = payload[0].payload as MispricingPoint;
                  const factionLabel =
                    pt.factionId === 'SM' && pt.subFaction
                      ? `${pt.factionName} · ${pt.subFaction}`
                      : pt.factionName;
                  return (
                    <div className="bg-[#0E1522] border border-[#253347] rounded-md p-3 text-xs space-y-1 shadow-xl">
                      <div className="font-semibold text-[#E6EDF5]">{pt.name}</div>
                      <div className="text-[#8C9DB5]">
                        {factionLabel} · {pt.pts} Pkt · M{pt.move}&quot; · OC {pt.oc}
                      </div>
                      <div className="font-mono tabular-nums pt-1 border-t border-[#1F2A3C] space-y-0.5">
                        <div>
                          Effizienz:{' '}
                          <span className="text-amber-300">
                            {(pt.efficiency * 100).toFixed(1)} %
                          </span>
                        </div>
                        <div>
                          Haltbarkeit/Pkt:{' '}
                          <span className="text-[#CBD5E1]">{pt.durabilityPerPt.toFixed(2)}×</span>
                        </div>
                        <div>
                          Usage:{' '}
                          <span className="text-[#E6EDF5]">
                            {(pt.usageRate * 100).toFixed(1)} %
                          </span>{' '}
                          (Erwartet {(pt.predictedUsage * 100).toFixed(1)} %)
                        </div>
                        <div>
                          Win-Delta:{' '}
                          <span className={pt.winDelta >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                            {pt.winDelta >= 0 ? '+' : ''}
                            {(pt.winDelta * 100).toFixed(1)} pp
                          </span>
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
                    const p = point as { datasheetId?: string; payload?: MispricingPoint };
                    const id = p?.payload?.datasheetId ?? p?.datasheetId;
                    if (id) onSelectUnit(id);
                  }}
                  style={{ cursor: 'pointer' }}
                />
              ))}
            </ScatterChart>
          </ResponsiveContainer>
        </div>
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
              Starke Profilwerte (Schaden, Haltbarkeit, OC, Bewegung), aber deutlich seltener gespielt als erwartet
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                  <th className="py-2 px-3">Einheit</th>
                  <th className="py-2 px-2 text-right">Effizienz</th>
                  <th className="py-2 px-2 text-right">Usage</th>
                  <th className="py-2 px-2 text-right">Erwartet</th>
                  <th className="py-2 px-3 text-right">Residuum</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2434] text-xs">
                {analysis.topSleepers.map((pt) => (
                  <tr
                    key={pt.datasheetId}
                    onClick={() => onSelectUnit(pt.datasheetId)}
                    className="h-9 hover:bg-[#162033] cursor-pointer"
                  >
                    <td className="py-2 px-3">
                      <span className="inline-flex items-center gap-1.5">
                        {isSpaceMarinesChapterView && (
                          <MarkerGlyph visual={getChapterVisual(pt.subFaction)} size={10} />
                        )}
                        <span className="font-medium text-[#E6EDF5]">{pt.name}</span>
                        <span className="text-[#6E8099]">
                          {pt.factionId === 'SM' ? pt.subFaction : pt.factionId}
                        </span>
                      </span>
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-amber-300">
                      {(pt.efficiency * 100).toFixed(1)} %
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
                  </tr>
                ))}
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
              Wird deutlich häufiger gespielt, als reine Profilwerte erklären – meist wegen Sonderregeln (Scoring, Transporter, Infiltrate)
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                  <th className="py-2 px-3">Einheit</th>
                  <th className="py-2 px-2 text-right">Effizienz</th>
                  <th className="py-2 px-2 text-right">Usage</th>
                  <th className="py-2 px-2 text-right">Erwartet</th>
                  <th className="py-2 px-3 text-right">Residuum</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2434] text-xs">
                {analysis.topOvervalued.map((pt) => (
                  <tr
                    key={pt.datasheetId}
                    onClick={() => onSelectUnit(pt.datasheetId)}
                    className="h-9 hover:bg-[#162033] cursor-pointer"
                  >
                    <td className="py-2 px-3">
                      <span className="inline-flex items-center gap-1.5">
                        {isSpaceMarinesChapterView && (
                          <MarkerGlyph visual={getChapterVisual(pt.subFaction)} size={10} />
                        )}
                        <span className="font-medium text-[#E6EDF5]">{pt.name}</span>
                        <span className="text-[#6E8099]">
                          {pt.factionId === 'SM' ? pt.subFaction : pt.factionId}
                        </span>
                      </span>
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-[#CBD5E1]">
                      {(pt.efficiency * 100).toFixed(1)} %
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
