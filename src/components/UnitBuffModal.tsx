import React from 'react';
import { RotateCcw, Shield, Swords, X, Zap } from 'lucide-react';
import { cleanUnitBuffs, getUnitBuffChips, UnitBuffs } from '../engine/unitBuffs';

interface UnitBuffModalProps {
  open: boolean;
  unitName: string;
  unitSubtitle?: string;
  buffs?: UnitBuffs;
  onChange: (next: UnitBuffs | undefined) => void;
  onClose: () => void;
}

export const UnitBuffModal: React.FC<UnitBuffModalProps> = ({
  open,
  unitName,
  unitSubtitle,
  buffs,
  onChange,
  onClose,
}) => {
  if (!open) return null;

  const cur: UnitBuffs = buffs ?? {};
  const activeChips = getUnitBuffChips(cur);

  const patch = (delta: Partial<UnitBuffs>) => {
    onChange(cleanUnitBuffs({ ...cur, ...delta }));
  };

  const toggleNum = <K extends keyof UnitBuffs>(key: K, val: NonNullable<UnitBuffs[K]>) => {
    patch({ [key]: cur[key] === val ? undefined : val } as Partial<UnitBuffs>);
  };

  const btnCls = (active: boolean, tone: 'amber' | 'cyan' = 'amber') =>
    `px-2.5 py-1.5 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap font-mono tabular-nums ${
      active
        ? tone === 'cyan'
          ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-200 font-semibold'
          : 'bg-amber-500/20 border-amber-400/70 text-amber-200 font-semibold'
        : 'bg-[#0B111B] border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5] hover:border-[#3A4D6B]'
    }`;

  const isOathActive = cur.rerollHits === 'fails';
  const isOathPlusActive = cur.rerollHits === 'fails' && cur.woundMod === 1;
  const isChargeLanceActive = Boolean(cur.charged && cur.addLance);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-[#111827] border border-[#253347] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#1E2B3E] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Zap className="w-4 h-4 text-amber-400 shrink-0" />
              <h3 className="font-display font-semibold text-sm text-[#E6EDF5] truncate">
                Buffs: {unitName}
              </h3>
            </div>
            {unitSubtitle && (
              <div className="text-[11px] text-[#8C9DB5] mt-0.5 truncate">{unitSubtitle}</div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="p-1 text-[#94A3B8] hover:text-[#E6EDF5] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Active Chips Bar */}
        {activeChips.length > 0 && (
          <div className="px-4 py-2 bg-[#0B111B] border-b border-[#1E2B3E] flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6E8099] mr-1">
              Aktiv:
            </span>
            {activeChips.map((chip) => (
              <span
                key={chip}
                className="text-[11px] font-mono px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-200"
              >
                {chip}
              </span>
            ))}
          </div>
        )}

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-4">
          {/* Quick 1-Click Tabletop Presets */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7D8FA8]">
              Schnell-Buffs (Stratagems &amp; Fähigkeiten)
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() =>
                  patch({
                    rerollHits: isOathActive && !cur.woundMod ? undefined : 'fails',
                  })
                }
                className={btnCls(isOathActive)}
              >
                Oath (Hit-RR)
              </button>
              <button
                type="button"
                onClick={() =>
                  isOathPlusActive
                    ? patch({ rerollHits: undefined, woundMod: undefined })
                    : patch({ rerollHits: 'fails', woundMod: 1 })
                }
                className={btnCls(isOathPlusActive)}
              >
                Oath +1 Wound
              </button>
              <button
                type="button"
                onClick={() => toggleNum('defApMod', -1)}
                className={btnCls(cur.defApMod === -1, 'cyan')}
              >
                Armor of Contempt (−1 AP)
              </button>
              <button
                type="button"
                onClick={() => toggleNum('defHitMod', -1)}
                className={btnCls(cur.defHitMod === -1, 'cyan')}
              >
                Smoke / Stealth (−1 Hit)
              </button>
              <button
                type="button"
                onClick={() => patch({ halfRange: !cur.halfRange })}
                className={btnCls(Boolean(cur.halfRange))}
              >
                Half Range (Melta/RF)
              </button>
              <button
                type="button"
                onClick={() =>
                  isChargeLanceActive
                    ? patch({ charged: undefined, addLance: undefined })
                    : patch({ charged: true, addLance: true })
                }
                className={btnCls(isChargeLanceActive)}
              >
                Charge + Lance
              </button>
            </div>
          </div>

          {/* Offense Section */}
          <div className="space-y-3 pt-3 border-t border-[#1E2B3E]">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <Swords className="w-3.5 h-3.5" />
              <span>Offensiv-Buffs (nur für diese Einheit)</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <div className="text-[11px] text-[#8C9DB5]">Hit-Wurf / BS-Wert</div>
                <div className="flex flex-wrap gap-1">
                  <button type="button" onClick={() => toggleNum('hitMod', 1)} className={btnCls(cur.hitMod === 1)}>
                    +1 Hit
                  </button>
                  <button type="button" onClick={() => toggleNum('hitMod', -1)} className={btnCls(cur.hitMod === -1)}>
                    −1 Hit
                  </button>
                  <button type="button" onClick={() => toggleNum('bsMod', 1)} className={btnCls(cur.bsMod === 1)}>
                    +1 BS/WS
                  </button>
                  <button type="button" onClick={() => toggleNum('bsMod', -1)} className={btnCls(cur.bsMod === -1)}>
                    −1 BS/WS
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] text-[#8C9DB5]">Wound-Wurf</div>
                <div className="flex flex-wrap gap-1">
                  <button type="button" onClick={() => toggleNum('woundMod', 1)} className={btnCls(cur.woundMod === 1)}>
                    +1 Wound
                  </button>
                  <button type="button" onClick={() => toggleNum('woundMod', -1)} className={btnCls(cur.woundMod === -1)}>
                    −1 Wound
                  </button>
                  <button type="button" onClick={() => patch({ charged: !cur.charged })} className={btnCls(Boolean(cur.charged))}>
                    Charged
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] text-[#8C9DB5]">Hit- &amp; Wound-Rerolls</div>
                <div className="flex flex-wrap gap-1">
                  <button type="button" onClick={() => toggleNum('rerollHits', 'ones')} className={btnCls(cur.rerollHits === 'ones')}>
                    Hit-RR 1er
                  </button>
                  <button type="button" onClick={() => toggleNum('rerollHits', 'fails')} className={btnCls(cur.rerollHits === 'fails')}>
                    Hit-RR alle
                  </button>
                  <button type="button" onClick={() => toggleNum('rerollWounds', 'ones')} className={btnCls(cur.rerollWounds === 'ones')}>
                    Wound-RR 1er
                  </button>
                  <button type="button" onClick={() => toggleNum('rerollWounds', 'fails')} className={btnCls(cur.rerollWounds === 'fails')}>
                    Wound-RR alle
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] text-[#8C9DB5]">AP / Schaden / Attacken / Stärke</div>
                <div className="flex flex-wrap gap-1">
                  <button type="button" onClick={() => toggleNum('apMod', 1)} className={btnCls(cur.apMod === 1)}>
                    +1 AP
                  </button>
                  <button type="button" onClick={() => toggleNum('apMod', 2)} className={btnCls(cur.apMod === 2)}>
                    +2 AP
                  </button>
                  <button type="button" onClick={() => toggleNum('dmgMod', 1)} className={btnCls(cur.dmgMod === 1)}>
                    +1 D
                  </button>
                  <button type="button" onClick={() => toggleNum('extraAttacks', 1)} className={btnCls(cur.extraAttacks === 1)}>
                    +1 A
                  </button>
                  <button type="button" onClick={() => toggleNum('extraAttacks', 2)} className={btnCls(cur.extraAttacks === 2)}>
                    +2 A
                  </button>
                  <button type="button" onClick={() => toggleNum('extraStrength', 1)} className={btnCls(cur.extraStrength === 1)}>
                    +1 S
                  </button>
                  <button type="button" onClick={() => toggleNum('extraStrength', 2)} className={btnCls(cur.extraStrength === 2)}>
                    +2 S
                  </button>
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] text-[#8C9DB5]">Waffen-Keywords &amp; Crits</div>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => patch({ addLethal: !cur.addLethal })} className={btnCls(Boolean(cur.addLethal))}>
                  Lethal Hits
                </button>
                <button type="button" onClick={() => toggleNum('addSustained', 1)} className={btnCls(cur.addSustained === 1)}>
                  Sustained 1
                </button>
                <button type="button" onClick={() => toggleNum('addSustained', 2)} className={btnCls(cur.addSustained === 2)}>
                  Sustained 2
                </button>
                <button type="button" onClick={() => patch({ addDev: !cur.addDev })} className={btnCls(Boolean(cur.addDev))}>
                  Dev. Wounds
                </button>
                <button type="button" onClick={() => toggleNum('critHitOn', 5)} className={btnCls(cur.critHitOn === 5)}>
                  Crit Hit 5+
                </button>
                <button type="button" onClick={() => toggleNum('critHitOn', 4)} className={btnCls(cur.critHitOn === 4)}>
                  Crit Hit 4+
                </button>
                <button type="button" onClick={() => patch({ ignoresCover: !cur.ignoresCover })} className={btnCls(Boolean(cur.ignoresCover))}>
                  Ignores Cover
                </button>
                <button type="button" onClick={() => patch({ heavyEligible: !cur.heavyEligible })} className={btnCls(Boolean(cur.heavyEligible))}>
                  Heavy (≤3&quot;)
                </button>
              </div>
            </div>
          </div>

          {/* Defense Section */}
          <div className="space-y-2.5 pt-3 border-t border-[#1E2B3E]">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
              <Shield className="w-3.5 h-3.5" />
              <span>Defensiv-Buffs (Haltbarkeit / Anvil)</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => toggleNum('defApMod', -1)} className={btnCls(cur.defApMod === -1, 'cyan')}>
                −1 AP (AoC)
              </button>
              <button type="button" onClick={() => toggleNum('defSaveMod', 1)} className={btnCls(cur.defSaveMod === 1, 'cyan')}>
                +1 Save
              </button>
              <button type="button" onClick={() => toggleNum('defHitMod', -1)} className={btnCls(cur.defHitMod === -1, 'cyan')}>
                −1 to be Hit
              </button>
              <button type="button" onClick={() => toggleNum('defWoundMod', -1)} className={btnCls(cur.defWoundMod === -1, 'cyan')}>
                −1 to be Wounded
              </button>
              <button type="button" onClick={() => toggleNum('defDamageReduction', 1)} className={btnCls(cur.defDamageReduction === 1, 'cyan')}>
                −1 Schaden
              </button>
              <button type="button" onClick={() => toggleNum('defInvOverride', 4)} className={btnCls(cur.defInvOverride === 4, 'cyan')}>
                4++ Invul
              </button>
              <button type="button" onClick={() => toggleNum('defInvOverride', 5)} className={btnCls(cur.defInvOverride === 5, 'cyan')}>
                5++ Invul
              </button>
              <button type="button" onClick={() => toggleNum('defFnpOverride', 4)} className={btnCls(cur.defFnpOverride === 4, 'cyan')}>
                4+++ FNP
              </button>
              <button type="button" onClick={() => toggleNum('defFnpOverride', 5)} className={btnCls(cur.defFnpOverride === 5, 'cyan')}>
                5+++ FNP
              </button>
              <button type="button" onClick={() => toggleNum('defFnpOverride', 6)} className={btnCls(cur.defFnpOverride === 6, 'cyan')}>
                6+++ FNP
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[#1E2B3E] bg-[#0B111B] flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={activeChips.length === 0}
            onClick={() => onChange(undefined)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#253347] text-[#94A3B8] hover:text-red-300 hover:border-red-500/40 disabled:opacity-35 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Zurücksetzen
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0A0F1A] transition-colors cursor-pointer"
          >
            Fertig
          </button>
        </div>
      </div>
    </div>
  );
};
