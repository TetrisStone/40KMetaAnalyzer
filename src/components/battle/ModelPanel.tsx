import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { BaseShape } from '../../battlefield/bases';
import { BattleModel, BattleUnit } from '../../battlefield/army';
import { hasWeaponKw } from '../../battlefield/combat';
import { formatInvShort } from '../../lib/invFormat';
import { formatWeaponKeywords } from '../../lib/datasheetOverride';
import { WeaponProfile } from '../../engine/crunch';
import { UnitRoles } from '../../battlefield/roles';
import { DatasheetFull, DatasheetModel } from '../../types/domain';
import { RoleBox } from './RoleInfo';

export const btn =
  'px-2 py-1 text-[11px] font-medium rounded-md border border-[#253347] bg-[#0A0F1A] text-[#CBD5E1] hover:border-amber-500/60 disabled:opacity-40 cursor-pointer whitespace-nowrap';

const Stat: React.FC<{ l: string; v: React.ReactNode }> = ({ l, v }) => (
  <div className="text-center bg-[#0A0F1A] border border-[#1E2B3E] rounded-md py-1">
    <div className="text-[10px] text-[#8C9DB5]">{l}</div>
    <div className="font-mono text-sm font-bold text-[#E6EDF5]">{v}</div>
  </div>
);

interface Props {
  unit: BattleUnit;
  model: BattleModel;
  ds: DatasheetFull;
  profile: DatasheetModel | undefined;
  base: BaseShape;
  weapons: WeaponProfile[];
  roles: UnitRoles | undefined;
  /** OC aller lebenden Modelle der Einheit. */
  unitOc: number;
  selectedCount: number;
  warnings: string[];
  turn: number;
  onSelectUnit: () => void;
  onRotate: (deg: number) => void;
  onWounds: (delta: number) => void;
  onReserve: () => void;
  onToggleShot: () => void;
}

export const ModelPanel: React.FC<Props> = (p) => {
  const m = p.profile;
  const maxW = m?.w ?? 1;
  const alive = p.unit.models.filter((x) => x.w > 0).length;
  const shot = p.unit.shotTurn !== null && p.turn - p.unit.shotTurn <= 1;
  return (
    <div className="space-y-2.5">
      <div>
        <div className="text-sm font-semibold text-[#E6EDF5]">{p.unit.name}</div>
        <div className="text-[11px] text-[#8C9DB5]">
          {m?.model || p.ds.name} · {p.base.label} · {alive}/{p.unit.models.length} Modelle
          {p.selectedCount > 1 && ` · ${p.selectedCount} ausgewählt`}
        </div>
      </div>
      {m && (
        <div className="grid grid-cols-7 gap-1">
          <Stat l="M" v={`${m.m}″`} />
          <Stat l="T" v={m.t} />
          <Stat l="Sv" v={`${m.sv}+`} />
          <Stat l="Inv" v={formatInvShort(m) ?? '–'} />
          <Stat l="W" v={p.model.w < maxW ? <span className="text-red-300">{p.model.w}/{maxW}</span> : maxW} />
          <Stat l="Ld" v={`${m.ld}+`} />
          <Stat l="OC" v={m.oc} />
        </div>
      )}
      <RoleBox roles={p.roles} oc={p.unitOc} plan={p.turn === 0 ? p.unit.plan : undefined} />
      {p.weapons.length > 0 && (
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-[#6E8099] text-right">
              <th className="text-left font-medium">Waffe</th>
              {['Rw', 'A', 'BS/WS', 'S', 'AP', 'D'].map((h) => <th key={h} className="font-medium px-1">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {p.weapons.map((w, i) => (
              <tr key={i} className="border-t border-[#1A2434] text-right font-mono text-[#CBD5E1]">
                <td className="text-left font-sans py-1">
                  {w.count > 1 && `${w.count}× `}{w.name}
                  {w.kws.length > 0 && (
                    <div className="text-[10px] text-[#8C9DB5]">{formatWeaponKeywords(w.kws)}</div>
                  )}
                </td>
                <td className="px-1">{w.melee ? 'NK' : `${w.range_in}″`}</td>
                <td className="px-1">{w.attacks_raw}</td>
                <td className="px-1">{w.skill === null || hasWeaponKw(w, 'torrent') ? 'auto' : `${w.skill}+`}</td>
                <td className="px-1">{w.s}</td>
                <td className="px-1">{w.ap ? `−${w.ap}` : 0}</td>
                <td className="px-1">{w.damage_raw}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="text-[10px] text-[#6E8099] leading-relaxed">{p.ds.keywords.join(' · ')}</div>
      {p.ds.abilities.some((a) => a.name) && (
        <div className="text-[10px] text-[#8C9DB5] leading-relaxed">
          Fähigkeiten: {[...new Set(p.ds.abilities.filter((a) => a.name).map((a) => (a.parameter ? `${a.name} ${a.parameter}` : a.name)))].join(', ')}
        </div>
      )}
      {p.warnings.map((w) => (
        <div key={w} className="flex gap-1.5 items-start text-[11px] text-red-300">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" /> {w}
        </div>
      ))}
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={btn} onClick={p.onSelectUnit}>Ganze Einheit</button>
        <button type="button" className={btn} onClick={() => p.onRotate(-15)} title="Taste Q" aria-label="15 Grad nach links drehen">⟲ 15°</button>
        <button type="button" className={btn} onClick={() => p.onRotate(15)} title="Taste E" aria-label="15 Grad nach rechts drehen">⟳ 15°</button>
        <button type="button" className={btn} onClick={() => p.onWounds(-1)}>−1 LP</button>
        <button type="button" className={btn} onClick={() => p.onWounds(1)} disabled={p.model.w >= maxW}>+1 LP</button>
        <button type="button" className={btn} onClick={() => p.onWounds(-maxW)}>Ausschalten</button>
        <button type="button" className={btn} onClick={p.onReserve} disabled={p.unit.reserve}>In Reserve</button>
        <button
          type="button" onClick={p.onToggleShot} aria-pressed={shot}
          title="Einheiten, die in diesem oder im letzten Zug geschossen haben, sind nicht „Hidden“ (13.09)"
          className={`${btn} ${shot ? '!border-amber-500 !text-amber-200' : ''}`}
        >
          Hat geschossen {shot ? '✓' : ''}
        </button>
      </div>
    </div>
  );
};
