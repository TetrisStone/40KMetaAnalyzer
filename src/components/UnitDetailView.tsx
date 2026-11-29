import React, { useMemo, useState, useEffect } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDown, ArrowLeft, ArrowUp } from 'lucide-react';
import {
  CombatContext,
  crunch,
  Modifiers,
  TargetProfile,
  WeaponProfile,
} from '../engine/crunch';
import { RulesConfig } from '../engine/rules';
import {
  datasheetToTarget,
  evaluateUnitAcrossArchetypes,
  resolveUnitLoadout,
  WeaponModeFilter,
} from '../analytics/mathhammer';
import { DatasheetFull, TargetArchetype } from '../types/domain';
import { ModifierPanel } from './ModifierPanel';

interface UnitDetailViewProps {
  datasheet: DatasheetFull;
  allDatasheets: DatasheetFull[];
  archetypes: TargetArchetype[];
  mods: Modifiers;
  ctx: CombatContext;
  rules: RulesConfig;
  onChangeMods: (m: Modifiers) => void;
  onChangeCtx: (c: CombatContext) => void;
  onSelectUnit: (datasheetId: string) => void;
  onBackToRanking: () => void;
}

export const UnitDetailView: React.FC<UnitDetailViewProps> = ({
  datasheet,
  allDatasheets,
  archetypes,
  mods,
  ctx,
  rules,
  onChangeMods,
  onChangeCtx,
  onSelectUnit,
  onBackToRanking,
}) => {
  const [weaponMode, setWeaponMode] = useState<WeaponModeFilter>('both');
  const [targetType, setTargetType] = useState<'archetype' | 'datasheet'>('archetype');
  const [selectedArchId, setSelectedArchId] = useState<string>(archetypes[2]?.id ?? archetypes[0]?.id ?? '');
  const [selectedTargetDsId, setSelectedTargetDsId] = useState<string>(allDatasheets[0]?.id ?? '');

  const resolvedLoadout = useMemo(
    () => resolveUnitLoadout(datasheet, weaponMode),
    [datasheet, weaponMode]
  );

  // Allow user to reorder weapons and adjust counts locally to test overkill ordering
  const [orderedWeapons, setOrderedWeapons] = useState<WeaponProfile[]>([]);

  useEffect(() => {
    // Default order: highest expected damage per wound first (Spec 6.2)
    const sorted = [...resolvedLoadout.weapons].sort((a, b) => {
      const meanA = Object.entries(a.damage).reduce((s, [k, p]) => s + Number(k) * p, 0);
      const meanB = Object.entries(b.damage).reduce((s, [k, p]) => s + Number(k) * p, 0);
      return meanB - meanA;
    });
    setOrderedWeapons(sorted);
  }, [resolvedLoadout]);

  const activeTarget: TargetProfile = useMemo(() => {
    if (targetType === 'datasheet') {
      const ds = allDatasheets.find((d) => d.id === selectedTargetDsId);
      if (ds) return datasheetToTarget(ds);
    }
    const arch = archetypes.find((a) => a.id === selectedArchId) ?? archetypes[0];
    return {
      id: arch.id,
      label: arch.label,
      t: arch.t,
      sv: arch.sv,
      inv: arch.inv,
      w: arch.w,
      fnp: arch.fnp,
      damage_reduction: arch.damage_reduction,
      models: arch.models,
      keywords: arch.keywords,
      pts_per_model: arch.pts_per_model,
    };
  }, [targetType, selectedArchId, selectedTargetDsId, archetypes, allDatasheets]);

  const detailResult = useMemo(
    () => crunch(orderedWeapons, activeTarget, mods, ctx, rules, true),
    [orderedWeapons, activeTarget, mods, ctx, rules]
  );

  const archetypeComparison = useMemo(
    () =>
      evaluateUnitAcrossArchetypes(
        datasheet,
        archetypes,
        weaponMode,
        mods,
        ctx,
        rules,
        orderedWeapons,
        true
      ),
    [datasheet, archetypes, weaponMode, mods, ctx, rules, orderedWeapons]
  );

  const moveWeapon = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= orderedWeapons.length) return;
    const next = [...orderedWeapons];
    [next[index], next[targetIdx]] = [next[targetIdx], next[index]];
    setOrderedWeapons(next);
  };

  const updateWeaponCount = (index: number, nextCount: number) => {
    setOrderedWeapons((prev) =>
      prev.map((w, i) => (i === index ? { ...w, count: Math.max(0, Math.min(30, nextCount)) } : w))
    );
  };

  const model = datasheet.models[0];
  const efficiency = resolvedLoadout.pts > 0 ? detailResult.expectedPtsKilled / resolvedLoadout.pts : 0;

  // Funnel / Attack chain data
  const funnelData = [
    { step: 'Attacken', value: Number(detailResult.expectedAttacks.toFixed(2)), fill: '#475569' },
    { step: 'Treffer', value: Number(detailResult.expectedHits.toFixed(2)), fill: '#64748B' },
    { step: 'Wunden', value: Number(detailResult.expectedWounds.toFixed(2)), fill: '#3B82F6' },
    { step: 'Nicht gerettet', value: Number(detailResult.expectedUnsaved.toFixed(2)), fill: '#F59E0B' },
    { step: 'Schaden (LP)', value: Number(detailResult.expectedDamage.toFixed(2)), fill: '#EA580C' },
    { step: 'Kills (Mod.)', value: Number(detailResult.expectedModelsKilled.toFixed(2)), fill: '#10B981' },
  ];

  // Kill distribution chart data
  let cumProb = 1;
  const killDistData = detailResult.killDistribution.map((prob, k) => {
    const atLeastK = Math.max(0, cumProb);
    cumProb -= prob;
    return {
      kills: `${k}`,
      probPct: Number((prob * 100).toFixed(1)),
      atLeastPct: Number((atLeastK * 100).toFixed(1)),
    };
  });

  return (
    <div className="space-y-5">
      {/* Header strip */}
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToRanking}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-[#94A3B8] hover:text-[#E6EDF5] bg-[#0B111B] border border-[#1F2A3C] rounded transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Ranking
            </button>
            <div>
              <h2 className="text-lg font-bold text-[#E6EDF5]">{datasheet.name}</h2>
              <div className="text-xs text-[#8C9DB5] mt-0.5">
                {datasheet.faction_name} · {datasheet.role} · {resolvedLoadout.unitSize} Modelle ·{' '}
                <span className="font-mono tabular-nums text-[#E6EDF5]">{resolvedLoadout.pts} Pkt</span> ·{' '}
                Quelle: {resolvedLoadout.source}
              </div>
            </div>
          </div>

          <select
            value={datasheet.id}
            onChange={(e) => onSelectUnit(e.target.value)}
            className="bg-[#0B111B] border border-[#253347] rounded-md px-3 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
          >
            {allDatasheets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.faction_name} — {d.name}
              </option>
            ))}
          </select>
        </div>

        {/* Statline */}
        {model && (
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 pt-3 border-t border-[#1F2A3C]">
            {[
              ['M', `${model.m}"`],
              ['T', `${model.t}`],
              ['Sv', `${model.sv}+`],
              ['Inv', model.inv ? `${model.inv}++${model.inv_conditional ? '*' : ''}` : '—'],
              ['W', `${model.w}`],
              ['Ld', `${model.ld}+`],
              ['OC', `${model.oc}`],
              [
                'FNP / DR',
                `${datasheet.defenseOverride?.fnp ?? datasheet.inferredFnp ? `${datasheet.defenseOverride?.fnp ?? datasheet.inferredFnp}+` : '—'} / ${
                  datasheet.defenseOverride?.damage_reduction ?? datasheet.inferredDr
                    ? `−${datasheet.defenseOverride?.damage_reduction ?? datasheet.inferredDr}D`
                    : '—'
                }`,
              ],
            ].map(([label, val]) => (
              <div key={label} className="bg-[#0B111B] border border-[#1A2434] rounded px-3 py-2">
                <div className="text-[11px] text-[#6E8099]">{label}</div>
                <div className="font-mono tabular-nums text-sm font-semibold text-[#E6EDF5] mt-0.5">
                  {val}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="text-xs text-[#8C9DB5]">
          Keywords: <span className="text-[#CBD5E1]">{datasheet.keywords.join(' · ')}</span>
        </div>
      </div>

      {/* Target & Weapon Order Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Target selection & Weapon Sequence */}
        <div className="lg:col-span-5 bg-[#111827] border border-[#1F2A3C] rounded-lg p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#E6EDF5]">Ziel &amp; Waffen-Reihenfolge</h3>
            <div className="inline-flex bg-[#0B111B] p-0.5 rounded border border-[#1F2A3C]">
              {(['both', 'ranged', 'melee'] as WeaponModeFilter[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setWeaponMode(m)}
                  className={`px-2 py-1 text-[11px] rounded cursor-pointer ${
                    weaponMode === m ? 'bg-[#1F2A3C] text-[#E6EDF5]' : 'text-[#8C9DB5]'
                  }`}
                >
                  {m === 'both' ? 'Alle' : m === 'ranged' ? 'Fern' : 'Nah'}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setTargetType('archetype')}
                className={`flex-1 py-1.5 text-xs rounded border cursor-pointer ${
                  targetType === 'archetype'
                    ? 'bg-[#1F2A3C] border-amber-500/50 text-amber-200'
                    : 'bg-[#0B111B] border-[#1F2A3C] text-[#8C9DB5]'
                }`}
              >
                Archetyp
              </button>
              <button
                type="button"
                onClick={() => setTargetType('datasheet')}
                className={`flex-1 py-1.5 text-xs rounded border cursor-pointer ${
                  targetType === 'datasheet'
                    ? 'bg-[#1F2A3C] border-amber-500/50 text-amber-200'
                    : 'bg-[#0B111B] border-[#1F2A3C] text-[#8C9DB5]'
                }`}
              >
                Datasheet
              </button>
            </div>

            {targetType === 'archetype' ? (
              <select
                value={selectedArchId}
                onChange={(e) => setSelectedArchId(e.target.value)}
                className="w-full bg-[#0B111B] border border-[#253347] rounded-md px-3 py-2 text-xs text-[#E6EDF5]"
              >
                {archetypes.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={selectedTargetDsId}
                onChange={(e) => setSelectedTargetDsId(e.target.value)}
                className="w-full bg-[#0B111B] border border-[#253347] rounded-md px-3 py-2 text-xs text-[#E6EDF5]"
              >
                {allDatasheets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.faction_name} — {d.name}
                  </option>
                ))}
              </select>
            )}

            <div className="text-xs font-mono tabular-nums text-[#8C9DB5]">
              Zielprofil: {activeTarget.models}× T{activeTarget.t} · Sv {activeTarget.sv}+
              {activeTarget.inv ? ` / ${activeTarget.inv}++` : ''} · W{activeTarget.w}
              {activeTarget.fnp ? ` · FNP ${activeTarget.fnp}+` : ''}
            </div>
          </div>

          {/* Weapons list with order & count controls */}
          <div className="space-y-2 pt-2 border-t border-[#1F2A3C]">
            <div className="text-xs text-[#8C9DB5]">
              Abhandlungsreihenfolge (Standard: höchster Ø Schaden zuerst)
            </div>
            {orderedWeapons.length === 0 ? (
              <div className="text-xs text-[#6E8099] py-4 text-center">
                Keine Waffen für diese Auswahl hinterlegt. Unter „Datenpflege“ kann ein manuelles Loadout zugewiesen werden.
              </div>
            ) : (
              <div className="divide-y divide-[#1A2434] border border-[#1A2434] rounded-md">
                {orderedWeapons.map((w, idx) => {
                  const bd = detailResult.weaponBreakdowns[idx];
                  return (
                    <div key={`${w.id}-${idx}`} className="p-2.5 flex items-center justify-between gap-2 bg-[#0E1522]">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#E6EDF5] truncate">
                          {idx + 1}. {w.name}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#8C9DB5] mt-0.5">
                          A {w.attacks_raw ?? '?'} · {w.skill ? `${w.skill}+` : 'Auto'} · S{w.s} · AP−{w.ap} · D {w.damage_raw ?? '?'}
                          {w.kws.length > 0 && ` · ${w.kws.map((k) => (k.arg ? `${k.kw} ${k.arg}` : k.num ? `${k.kw} ${k.num}` : k.kw)).join(', ')}`}
                        </div>
                        {bd && bd.lethalUsed !== null && (
                          <div className="text-[11px] text-amber-300 mt-0.5">
                            Lethal Hits: {bd.lethalUsed ? 'aktiviert (optimal)' : 'bewusst verzichtet (Wundwurf besser)'}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="number"
                          min={0}
                          max={30}
                          value={w.count}
                          onChange={(e) => updateWeaponCount(idx, Number(e.target.value))}
                          className="w-12 bg-[#0B111B] border border-[#253347] rounded px-1.5 py-1 text-xs font-mono text-right text-[#E6EDF5]"
                        />
                        <button
                          type="button"
                          onClick={() => moveWeapon(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 text-[#8C9DB5] hover:text-[#E6EDF5] disabled:opacity-30 cursor-pointer"
                          title="Nach oben"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveWeapon(idx, 1)}
                          disabled={idx === orderedWeapons.length - 1}
                          className="p-1 text-[#8C9DB5] hover:text-[#E6EDF5] disabled:opacity-30 cursor-pointer"
                          title="Nach unten"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Attack Chain Funnel + Kill Probability Distribution */}
        <div className="lg:col-span-7 space-y-5">
          {/* Summary KPI strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ['Ø Schaden', detailResult.expectedDamage.toFixed(2), 'LP Verlust'],
              ['Ø Kills', detailResult.expectedModelsKilled.toFixed(2), `von ${activeTarget.models} Mod.`],
              ['Effizienz', `${(efficiency * 100).toFixed(1)} %`, `${detailResult.expectedPtsKilled.toFixed(0)} Pkt getötet`],
              ['Wipe-Chance', `${(detailResult.wipeProbability * 100).toFixed(1)} %`, `DW: ${detailResult.expectedDevWounds.toFixed(2)}`],
            ].map(([title, val, sub]) => (
              <div key={title} className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-3">
                <div className="text-xs text-[#8C9DB5]">{title}</div>
                <div className="font-mono tabular-nums text-xl font-semibold text-[#E6EDF5] mt-1">
                  {val}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#6E8099] mt-0.5">{sub}</div>
              </div>
            ))}
          </div>

          {/* Attack Chain Funnel BarChart */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4">
            <h3 className="text-sm font-semibold text-[#E6EDF5] mb-3">
              Angriffskette: Attacken → Treffer → Wunden → Nicht gerettet → Schaden → Kills
            </h3>
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={funnelData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke="#1F2A3C" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="step" stroke="#8C9DB5" tick={{ fontSize: 11 }} />
                  <YAxis stroke="#8C9DB5" tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0E1522',
                      border: '1px solid #253347',
                      borderRadius: 6,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                    {funnelData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Kill Distribution P(models_killed = k) */}
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-4">
            <h3 className="text-sm font-semibold text-[#E6EDF5] mb-3">
              Exakte Verteilung der getöteten Modelle P(Kills = k)
            </h3>
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={killDistData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke="#1F2A3C" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="kills" stroke="#8C9DB5" tick={{ fontSize: 11 }} />
                  <YAxis stroke="#8C9DB5" tick={{ fontSize: 11 }} unit="%" />
                  <Tooltip
                    formatter={(val: unknown, name: unknown) => [
                      `${val}%`,
                      name === 'probPct' ? 'Exakt k Kills' : 'Mindestens k Kills',
                    ]}
                    contentStyle={{
                      backgroundColor: '#0E1522',
                      border: '1px solid #253347',
                      borderRadius: 6,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="probPct" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* Modifier Panel */}
      <ModifierPanel
        mods={mods}
        ctx={ctx}
        rules={rules}
        onChangeMods={onChangeMods}
        onChangeCtx={onChangeCtx}
      />

      {/* Comparison across ALL Archetypes */}
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1F2A3C]">
          <h3 className="text-sm font-semibold text-[#E6EDF5]">
            Vergleich gegen alle 11 Ziel-Archetypen
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-xs font-medium text-[#8C9DB5]">
                <th className="py-2.5 px-4">Ziel-Archetyp</th>
                <th className="py-2.5 px-3 text-right">Profil</th>
                <th className="py-2.5 px-3 text-right">Ø Schaden</th>
                <th className="py-2.5 px-3 text-right">Ø Kills</th>
                <th className="py-2.5 px-3 text-right">Wipe %</th>
                <th className="py-2.5 px-3 text-right">Ø Pkt getötet</th>
                <th className="py-2.5 px-4 text-right">Effizienz</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2434] text-xs">
              {archetypeComparison.map(({ archetype, result, efficiency: eff }) => (
                <tr
                  key={archetype.id}
                  onClick={() => {
                    setTargetType('archetype');
                    setSelectedArchId(archetype.id);
                  }}
                  className={`h-9 hover:bg-[#162033] cursor-pointer ${
                    targetType === 'archetype' && selectedArchId === archetype.id ? 'bg-[#172236]' : ''
                  }`}
                >
                  <td className="py-2 px-4 font-medium text-[#E6EDF5]">{archetype.label}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#8C9DB5]">
                    T{archetype.t} · {archetype.sv}+{archetype.inv ? `/${archetype.inv}++` : ''} · W{archetype.w}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                    {result.expectedDamage.toFixed(2)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                    {result.expectedModelsKilled.toFixed(2)} / {archetype.models}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                    {(result.wipeProbability * 100).toFixed(1)} %
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                    {result.expectedPtsKilled.toFixed(0)}
                  </td>
                  <td className="py-2 px-4 text-right font-mono tabular-nums font-semibold text-amber-300">
                    {(eff * 100).toFixed(1)} %
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
