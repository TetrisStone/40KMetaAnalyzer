import React from 'react';
import { Plus, RotateCcw, SlidersHorizontal, X, Zap } from 'lucide-react';
import { CombatContext, DEFAULT_CTX, EMPTY_MODS, Modifiers } from '../engine/crunch';
import { RulesConfig } from '../engine/rules';
import { CollapsibleSection } from './CollapsibleSection';

interface ModifierPanelProps {
  mods: Modifiers;
  ctx: CombatContext;
  rules: RulesConfig;
  onChangeMods: (next: Modifiers) => void;
  onChangeCtx: (next: CombatContext) => void;
  compact?: boolean;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
}

function sum(arr: number[]): number {
  return arr.reduce((a, b) => a + b, 0);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function fmtSigned(v: number): string {
  return v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : '0';
}

export function getActiveModifierChips(mods: Modifiers, ctx: CombatContext): string[] {
  const chips: string[] = [];
  const bsSum = sum(mods.bs_mods);
  const hitSum = sum(mods.hit_mods);
  const woundSum = sum(mods.wound_mods);
  const saveSum = sum(mods.save_mods);

  if (mods.bs_mods.length > 0) chips.push(`${fmtSigned(bsSum)} BS`);
  if (mods.hit_mods.length > 0) chips.push(`${fmtSigned(hitSum)} Hit`);
  if (mods.wound_mods.length > 0) chips.push(`${fmtSigned(woundSum)} Wound`);
  if (mods.ap_mod !== 0) chips.push(`AP ${fmtSigned(mods.ap_mod)}`);
  if (saveSum !== 0) chips.push(`${fmtSigned(saveSum)} Save`);
  if (mods.dmg_mod !== 0) chips.push(`D ${fmtSigned(mods.dmg_mod)}`);
  if (mods.reroll_hits !== 'none') chips.push(mods.reroll_hits === 'fails' ? 'Hit-RR alle' : 'Hit-RR 1er');
  if (mods.reroll_wounds !== 'none') chips.push(mods.reroll_wounds === 'fails' ? 'Wound-RR alle' : 'Wound-RR 1er');
  if (mods.crit_hit_on !== 6) chips.push(`Crit Hit ${mods.crit_hit_on}+`);
  if (mods.crit_wound_on !== 6) chips.push(`Crit Wound ${mods.crit_wound_on}+`);
  if (mods.add_lethal) chips.push('Lethal');
  if (mods.add_sustained > 0) chips.push(`Sustained ${mods.add_sustained}`);
  if (mods.add_dev) chips.push('Dev. Wounds');
  if (ctx.target_in_cover) chips.push('Deckung');
  if (ctx.target_stealth) chips.push('Stealth');
  if (ctx.half_range) chips.push('Half Range');
  if (ctx.heavy_eligible) chips.push('Heavy');
  if (ctx.charged) chips.push('Charge');
  if (ctx.plunging_fire) chips.push('Plunging');
  if (ctx.indirect_spotted) chips.push('Indirect Spotter');
  if (ctx.target_inv_active) chips.push('Bed. Invul');
  return chips;
}

export const ModifierPanel: React.FC<ModifierPanelProps> = ({
  mods,
  ctx,
  rules,
  onChangeMods,
  onChangeCtx,
  defaultOpen = false,
  open,
  onOpenChange,
}) => {
  const activeChips = getActiveModifierChips(mods, ctx);
  const hasAnyActive = activeChips.length > 0;

  const pushMod = (key: 'bs_mods' | 'hit_mods' | 'wound_mods' | 'save_mods', val: number) => {
    onChangeMods({ ...mods, [key]: [...mods[key], val] });
  };

  const removeModAt = (key: 'bs_mods' | 'hit_mods' | 'wound_mods' | 'save_mods', idx: number) => {
    onChangeMods({ ...mods, [key]: mods[key].filter((_, i) => i !== idx) });
  };

  const togglePlusOneWound = () => {
    const idx = mods.wound_mods.indexOf(1);
    if (idx >= 0) {
      removeModAt('wound_mods', idx);
    } else {
      pushMod('wound_mods', 1);
    }
  };

  const rawHitSum = sum(mods.hit_mods);
  const effHitSum = clamp(rawHitSum, -rules.HIT_WOUND_MOD_CAP, rules.HIT_WOUND_MOD_CAP);

  const rawWoundSum = sum(mods.wound_mods);
  const effWoundSum = clamp(rawWoundSum, -rules.HIT_WOUND_MOD_CAP, rules.HIT_WOUND_MOD_CAP);

  const rawBsSum = sum(mods.bs_mods);
  const rawSaveSum = sum(mods.save_mods);

  return (
    <CollapsibleSection
      title="Modifikatoren & Kampf-Kontext"
      subtitle="11. Edition: Hit/Wound erst summieren dann ±1 · BS/WS & Save stapeln frei"
      icon={<SlidersHorizontal className="w-4 h-4 text-amber-400" />}
      badge={hasAnyActive ? `${activeChips.length} aktiv` : null}
      badgeTone="amber"
      defaultOpen={defaultOpen}
      open={open}
      onOpenChange={onOpenChange}
      summary={
        hasAnyActive ? (
          <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-amber-200/90 font-mono truncate max-w-md">
            {activeChips.slice(0, 4).join(' · ')}
            {activeChips.length > 4 ? ` +${activeChips.length - 4}` : ''}
          </span>
        ) : (
          <span className="hidden sm:inline text-[11px] text-[#6E8099]">
            Standard-Profil · Zum Simulieren öffnen
          </span>
        )
      }
      headerActions={
        hasAnyActive ? (
          <button
            type="button"
            onClick={() => {
              onChangeMods({ ...EMPTY_MODS });
              onChangeCtx({ ...DEFAULT_CTX });
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Zurücksetzen
          </button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {/* 1-Click Quick Scenarios */}
        <div className="flex flex-wrap items-center gap-1.5 pb-3 border-b border-[#1E2B3E]">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8C9DB5] mr-1">
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            Schnell-Szenarien:
          </span>
          <button
            type="button"
            onClick={() => onChangeCtx({ ...ctx, target_in_cover: !ctx.target_in_cover })}
            className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
              ctx.target_in_cover
                ? 'bg-amber-500/20 border-amber-500/70 text-amber-200 font-medium'
                : 'bg-[#0B111B] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5]'
            }`}
          >
            Deckung (−1 BS)
          </button>
          <button
            type="button"
            onClick={() => onChangeCtx({ ...ctx, half_range: !ctx.half_range })}
            className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
              ctx.half_range
                ? 'bg-amber-500/20 border-amber-500/70 text-amber-200 font-medium'
                : 'bg-[#0B111B] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5]'
            }`}
          >
            Half Range (Melta/RF)
          </button>
          <button
            type="button"
            onClick={() => onChangeCtx({ ...ctx, charged: !ctx.charged })}
            className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
              ctx.charged
                ? 'bg-amber-500/20 border-amber-500/70 text-amber-200 font-medium'
                : 'bg-[#0B111B] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5]'
            }`}
          >
            Charge (+Lance)
          </button>
          <button
            type="button"
            onClick={() => onChangeCtx({ ...ctx, heavy_eligible: !ctx.heavy_eligible })}
            className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
              ctx.heavy_eligible
                ? 'bg-amber-500/20 border-amber-500/70 text-amber-200 font-medium'
                : 'bg-[#0B111B] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5]'
            }`}
          >
            Heavy (≤3&quot;)
          </button>
          <button
            type="button"
            onClick={() =>
              onChangeMods({
                ...mods,
                reroll_hits: mods.reroll_hits === 'fails' ? 'none' : 'fails',
              })
            }
            className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
              mods.reroll_hits === 'fails'
                ? 'bg-amber-500/20 border-amber-500/70 text-amber-200 font-medium'
                : 'bg-[#0B111B] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5]'
            }`}
          >
            Hit-RR alle
          </button>
          <button
            type="button"
            onClick={togglePlusOneWound}
            className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
              mods.wound_mods.includes(1)
                ? 'bg-amber-500/20 border-amber-500/70 text-amber-200 font-medium'
                : 'bg-[#0B111B] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5]'
            }`}
          >
            +1 Wound
          </button>
        </div>

        {/* Stackable channels grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* BS/WS Characteristic Channel */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#CBD5E1]">BS/WS-Wert</span>
              <span className="font-mono tabular-nums text-[#8C9DB5]">
                Summe {fmtSigned(rawBsSum)} (min {rules.SKILL_BEST}+)
              </span>
            </div>
            <div className="flex items-center gap-1">
              {[-2, -1, 1].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => pushMod('bs_mods', v)}
                  className="flex-1 py-1.5 px-2 text-xs font-mono tabular-nums bg-[#161F2E] hover:bg-[#1E2A3D] border border-[#253347] text-[#E6EDF5] rounded transition-colors cursor-pointer"
                >
                  {fmtSigned(v)} BS
                </button>
              ))}
            </div>
            {mods.bs_mods.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {mods.bs_mods.map((m, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => removeModAt('bs_mods', idx)}
                    title="Klicken zum Entfernen"
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-mono tabular-nums bg-amber-500/15 text-amber-300 border border-amber-500/30 rounded hover:bg-amber-500/25 cursor-pointer"
                  >
                    {fmtSigned(m)}
                    <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Hit Roll Modifier Channel */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#CBD5E1]">Hit-Wurf</span>
              <span className="font-mono tabular-nums text-[#8C9DB5]">
                Σ {fmtSigned(rawHitSum)} →{' '}
                <strong className={effHitSum > 0 ? 'text-emerald-400' : effHitSum < 0 ? 'text-red-400' : 'text-[#E6EDF5]'}>
                  {fmtSigned(effHitSum)}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-1">
              {[-2, -1, 1, 2].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => pushMod('hit_mods', v)}
                  className="flex-1 py-1.5 px-1.5 text-xs font-mono tabular-nums bg-[#161F2E] hover:bg-[#1E2A3D] border border-[#253347] text-[#E6EDF5] rounded transition-colors cursor-pointer"
                >
                  {fmtSigned(v)}
                </button>
              ))}
            </div>
            {mods.hit_mods.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {mods.hit_mods.map((m, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => removeModAt('hit_mods', idx)}
                    title="Klicken zum Entfernen"
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-mono tabular-nums bg-amber-500/15 text-amber-300 border border-amber-500/30 rounded hover:bg-amber-500/25 cursor-pointer"
                  >
                    {fmtSigned(m)}
                    <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Wound Roll Modifier Channel */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#CBD5E1]">Wound-Wurf</span>
              <span className="font-mono tabular-nums text-[#8C9DB5]">
                Σ {fmtSigned(rawWoundSum)} →{' '}
                <strong className={effWoundSum > 0 ? 'text-emerald-400' : effWoundSum < 0 ? 'text-red-400' : 'text-[#E6EDF5]'}>
                  {fmtSigned(effWoundSum)}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-1">
              {[-2, -1, 1, 2].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => pushMod('wound_mods', v)}
                  className="flex-1 py-1.5 px-1.5 text-xs font-mono tabular-nums bg-[#161F2E] hover:bg-[#1E2A3D] border border-[#253347] text-[#E6EDF5] rounded transition-colors cursor-pointer"
                >
                  {fmtSigned(v)}
                </button>
              ))}
            </div>
            {mods.wound_mods.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {mods.wound_mods.map((m, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => removeModAt('wound_mods', idx)}
                    title="Klicken zum Entfernen"
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-mono tabular-nums bg-amber-500/15 text-amber-300 border border-amber-500/30 rounded hover:bg-amber-500/25 cursor-pointer"
                  >
                    {fmtSigned(m)}
                    <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Save & AP / Damage Channel */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#CBD5E1]">AP / Save / Schaden</span>
              <span className="font-mono tabular-nums text-[#8C9DB5]">
                Save {fmtSigned(rawSaveSum)} · AP {fmtSigned(mods.ap_mod)} · D {fmtSigned(mods.dmg_mod)}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <select
                aria-label="AP-Modifikator"
                value={mods.ap_mod}
                onChange={(e) => onChangeMods({ ...mods, ap_mod: Number(e.target.value) })}
                className="bg-[#161F2E] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5] focus:outline-none focus:border-amber-500"
              >
                <option value={-1}>AP −1 (AoC)</option>
                <option value={0}>AP ±0</option>
                <option value={1}>AP +1</option>
                <option value={2}>AP +2</option>
              </select>
              <button
                type="button"
                onClick={() => pushMod('save_mods', 1)}
                className="inline-flex items-center justify-center gap-1 py-1.5 px-2 text-xs font-mono bg-[#161F2E] hover:bg-[#1E2A3D] border border-[#253347] text-[#E6EDF5] rounded transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />1 Sv
              </button>
              <select
                aria-label="Schaden-Modifikator"
                value={mods.dmg_mod}
                onChange={(e) => onChangeMods({ ...mods, dmg_mod: Number(e.target.value) })}
                className="bg-[#161F2E] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5] focus:outline-none focus:border-amber-500"
              >
                <option value={-1}>D −1</option>
                <option value={0}>D ±0</option>
                <option value={1}>D +1</option>
                <option value={2}>D +2</option>
              </select>
            </div>
            {mods.save_mods.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {mods.save_mods.map((m, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => removeModAt('save_mods', idx)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-mono bg-amber-500/15 text-amber-300 border border-amber-500/30 rounded hover:bg-amber-500/25 cursor-pointer"
                  >
                    {fmtSigned(m)} Save
                    <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Rerolls, Crits & Added Weapon Keywords */}
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-2.5 pt-3 border-t border-[#1E2B3E]">
          <label className="space-y-1">
            <span className="block text-xs text-[#8C9DB5]">Hit-Reroll</span>
            <select
              value={mods.reroll_hits}
              onChange={(e) =>
                onChangeMods({ ...mods, reroll_hits: e.target.value as Modifiers['reroll_hits'] })
              }
              className="w-full bg-[#161F2E] border border-[#253347] rounded px-2 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
            >
              <option value="none">Kein Reroll</option>
              <option value="ones">1er wiederholen</option>
              <option value="fails">Alle Fehlwürfe</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-xs text-[#8C9DB5]">Wound-Reroll</span>
            <select
              value={mods.reroll_wounds}
              onChange={(e) =>
                onChangeMods({ ...mods, reroll_wounds: e.target.value as Modifiers['reroll_wounds'] })
              }
              className="w-full bg-[#161F2E] border border-[#253347] rounded px-2 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500"
            >
              <option value="none">Kein Reroll</option>
              <option value="ones">1er wiederholen</option>
              <option value="fails">Alle Fehlwürfe</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-xs text-[#8C9DB5]">Crit Hit ab</span>
            <select
              value={mods.crit_hit_on}
              onChange={(e) => onChangeMods({ ...mods, crit_hit_on: Number(e.target.value) })}
              className="w-full bg-[#161F2E] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5] focus:outline-none focus:border-amber-500"
            >
              <option value={6}>6+ (Standard)</option>
              <option value={5}>5+</option>
              <option value={4}>4+</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-xs text-[#8C9DB5]">Crit Wound ab</span>
            <select
              value={mods.crit_wound_on}
              onChange={(e) => onChangeMods({ ...mods, crit_wound_on: Number(e.target.value) })}
              className="w-full bg-[#161F2E] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5] focus:outline-none focus:border-amber-500"
            >
              <option value={6}>6+ (Standard)</option>
              <option value={5}>5+</option>
              <option value={4}>4+</option>
            </select>
          </label>

          <div className="col-span-2 space-y-1">
            <span className="block text-xs text-[#8C9DB5]">Zusätzliche Waffen-Keywords</span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => onChangeMods({ ...mods, add_lethal: !mods.add_lethal })}
                className={`px-2.5 py-1.5 text-xs rounded border transition-colors whitespace-nowrap cursor-pointer ${
                  mods.add_lethal
                    ? 'bg-amber-500/20 border-amber-500 text-amber-200 font-medium'
                    : 'bg-[#161F2E] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5]'
                }`}
              >
                +Lethal Hits
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeMods({
                    ...mods,
                    add_sustained: mods.add_sustained === 0 ? 1 : mods.add_sustained === 1 ? 2 : 0,
                  })
                }
                className={`px-2.5 py-1.5 text-xs rounded border transition-colors whitespace-nowrap cursor-pointer ${
                  mods.add_sustained > 0
                    ? 'bg-amber-500/20 border-amber-500 text-amber-200 font-medium'
                    : 'bg-[#161F2E] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5]'
                }`}
              >
                +Sustained {mods.add_sustained > 0 ? mods.add_sustained : 'X'}
              </button>
              <button
                type="button"
                onClick={() => onChangeMods({ ...mods, add_dev: !mods.add_dev })}
                className={`px-2.5 py-1.5 text-xs rounded border transition-colors whitespace-nowrap cursor-pointer ${
                  mods.add_dev
                    ? 'bg-amber-500/20 border-amber-500 text-amber-200 font-medium'
                    : 'bg-[#161F2E] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5]'
                }`}
              >
                +Devastating Wounds
              </button>
            </div>
          </div>
        </div>

        {/* 11th Edition Combat Context Toggles */}
        <div className="pt-3 border-t border-[#1E2B3E]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-[#8C9DB5] mr-1">Alle Kontext-Regeln:</span>
            {(
              [
                ['half_range', 'Half Range (RF / Melta)'],
                ['heavy_eligible', '≤ 3" bewegt (Heavy +1 Hit)'],
                ['charged', 'Charged (Lance +1 Wound)'],
                ['target_in_cover', 'Deckung (−1 BS)'],
                ['target_stealth', 'Stealth (−1 BS, gg. Ignores Cover immun)'],
                ['plunging_fire', 'Plunging Fire (+1 BS)'],
                ['indirect_spotted', 'Indirect Spotter (4+)'],
                ['target_inv_active', 'Bedingter Invul aktiv (z. B. Shadowfield)'],
              ] as Array<[keyof CombatContext, string]>
            ).map(([key, label]) => {
              const active = Boolean(ctx[key]);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onChangeCtx({ ...ctx, [key]: !active })}
                  className={`px-2.5 py-1 text-xs rounded border transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-amber-500/20 border-amber-500/80 text-amber-200 font-medium'
                      : 'bg-[#0B111B] border-[#1E2B3E] text-[#94A3B8] hover:text-[#E6EDF5] hover:border-[#2E3F59]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </CollapsibleSection>
  );
};
