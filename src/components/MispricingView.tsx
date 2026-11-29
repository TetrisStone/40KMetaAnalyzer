import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Legend,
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

const FACTION_COLORS = ['#F59E0B', '#10B981', '#38BDF8', '#A78BFA', '#FB7185', '#F97316', '#2DD4BF'];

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
  const [scopeAllFactions, setScopeAllFactions] = useState<boolean>(true);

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
        rules
      ),
    [datasheets, archetypes, events, participants, lists, listUnits, games, scopeAllFactions, activeFactionId, rules]
  );

  const seriesByFaction = useMemo(() => {
    const map = new Map<string, { name: string; color: string; data: Array<MispricingPoint & { xVal: number; yVal: number }> }>();
    factions.forEach((f, idx) => {
      map.set(f.id, {
        name: f.name,
        color: FACTION_COLORS[idx % FACTION_COLORS.length],
        data: [],
      });
    });

    for (const pt of analysis.points) {
      const entry = map.get(pt.factionId) ?? {
        name: pt.factionName,
        color: '#94A3B8',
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
  }, [analysis.points, factions, yMetric]);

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
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-[#E6EDF5]">
            Mispricing: Rechnerische Effizienz vs. Turnier-Realität
          </h2>
          <p className="text-xs text-[#8C9DB5] mt-0.5">
            Lineare Regression <span className="font-mono text-[#CBD5E1]">usage ~ effizienz + haltbarkeit + oc + move</span> · R² ={' '}
            <span className="font-mono text-amber-300">{analysis.rSquared.toFixed(3)}</span> · {analysis.points.length} Einheiten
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
                yMetric === 'winDelta' ? 'bg-amber-500 text-[#0B111B] font-semibold' : 'text-[#94A3B8]'
              }`}
            >
              Y: Win-Delta (pp)
            </button>
          </div>

          <div className="inline-flex bg-[#0B111B] p-1 rounded-md border border-[#1F2A3C]">
            <button
              type="button"
              onClick={() => setScopeAllFactions(true)}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                scopeAllFactions ? 'bg-[#1F2A3C] text-[#E6EDF5]' : 'text-[#8C9DB5]'
              }`}
            >
              Alle Fraktionen
            </button>
            <button
              type="button"
              onClick={() => setScopeAllFactions(false)}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                !scopeAllFactions ? 'bg-[#1F2A3C] text-[#E6EDF5]' : 'text-[#8C9DB5]'
              }`}
            >
              Nur aktive Fraktion
            </button>
          </div>
        </div>
      </div>

      {/* Scatter Chart */}
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs text-[#8C9DB5]">
          <span>
            X-Achse: Meta-gewichtete Offensiv-Effizienz (% getötete Punkte pro eigenem Punkt)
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
                label={{ value: 'Meta-Effizienz (%)', position: 'insideBottom', offset: -12, fill: '#8C9DB5', fontSize: 11 }}
              />
              <YAxis
                type="number"
                dataKey="yVal"
                name={yMetric === 'usage' ? 'Usage' : 'Win-Delta'}
                unit={yMetric === 'usage' ? '%' : ' pp'}
                stroke="#8C9DB5"
                tick={{ fontSize: 11 }}
              />
              <ZAxis range={[60, 140]} />
              <ReferenceLine x={avgX} stroke="#334663" strokeDasharray="4 4" />
              <ReferenceLine y={avgY} stroke="#334663" strokeDasharray="4 4" />
              <Tooltip
                cursor={{ strokeDasharray: '3 3', stroke: '#475569' }}
                content={({ active, payload }) => {
                  if (!active || !payload || !payload.length) return null;
                  const pt = payload[0].payload as MispricingPoint;
                  return (
                    <div className="bg-[#0E1522] border border-[#253347] rounded-md p-3 text-xs space-y-1 shadow-xl">
                      <div className="font-semibold text-[#E6EDF5]">{pt.name}</div>
                      <div className="text-[#8C9DB5]">
                        {pt.factionName} · {pt.pts} Pkt · M{pt.move}&quot; · OC {pt.oc}
                      </div>
                      <div className="font-mono tabular-nums pt-1 border-t border-[#1F2A3C] space-y-0.5">
                        <div>Effizienz: <span className="text-amber-300">{(pt.efficiency * 100).toFixed(1)} %</span></div>
                        <div>Haltbarkeit/Pkt: <span className="text-[#CBD5E1]">{pt.durabilityPerPt.toFixed(2)}</span></div>
                        <div>Usage: <span className="text-[#E6EDF5]">{(pt.usageRate * 100).toFixed(1)} %</span> (Erwartet {(pt.predictedUsage * 100).toFixed(1)} %)</div>
                        <div>Win-Delta: <span className={pt.winDelta >= 0 ? 'text-emerald-400' : 'text-red-400'}>{pt.winDelta >= 0 ? '+' : ''}{(pt.winDelta * 100).toFixed(1)} pp</span></div>
                        <div>Residuum: <span className={pt.residual < 0 ? 'text-emerald-400' : 'text-amber-300'}>{pt.residual >= 0 ? '+' : ''}{(pt.residual * 100).toFixed(1)} pp</span></div>
                      </div>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
              {seriesByFaction.map((s) => (
                <Scatter
                  key={s.name}
                  name={s.name}
                  data={s.data}
                  fill={s.color}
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
              Starke rechnerische Effizienz &amp; Profilwerte, aber deutlich unter erwarteter Turnier-Usage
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
                      <span className="font-medium text-[#E6EDF5]">{pt.name}</span>
                      <span className="text-[#6E8099] ml-1.5">{pt.factionId}</span>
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
              Deutlich häufiger gespielt als Effizienz, Haltbarkeit, OC und Bewegung allein erklären (Utility / ggf. überschätzt)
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
                      <span className="font-medium text-[#E6EDF5]">{pt.name}</span>
                      <span className="text-[#6E8099] ml-1.5">{pt.factionId}</span>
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
