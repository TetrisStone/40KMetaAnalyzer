import React, { useState } from 'react';
import { Dices, X } from 'lucide-react';
import { AttackRoll, Engagement, Phase } from '../../battlefield/combat';
import { AttackRollView } from './DicePanel';
import { btn } from './ModelPanel';

interface Props {
  attackerLabel: string;
  targetLabel: string;
  engagement: Engagement | null;
  phase: Phase;
  onPhase: (p: Phase) => void;
  charged: boolean;
  onCharged: (v: boolean) => void;
  heavy: boolean;
  onHeavy: (v: boolean) => void;
  ignorePositions: boolean;
  onIgnorePositions: (v: boolean) => void;
  disabledWeapons: Set<string>;
  onToggleWeapon: (key: string) => void;
  onRoll: () => AttackRoll | null;
  onApply: (r: AttackRoll) => void;
  onClear: () => void;
}

const f1 = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const pct = (n: number) => {
  const v = n * 100;
  return v > 0 && v < 1 ? '<1 %' : v < 100 && v > 99 ? '>99 %' : `${Math.round(v)} %`;
};

const Check: React.FC<{ v: boolean; on: (v: boolean) => void; children: React.ReactNode; title?: string }> = ({
  v, on, children, title,
}) => (
  <label title={title} className="inline-flex items-center gap-1.5 text-[11px] text-[#CBD5E1] cursor-pointer">
    <input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} className="accent-amber-500" />
    {children}
  </label>
);

export const EngagementPanel: React.FC<Props> = (p) => {
  const [roll, setRoll] = useState<AttackRoll | null>(null);
  const e = p.engagement;
  const r = e?.result ?? null;
  const shown = e?.weapons ?? [];
  return (
    <div className="space-y-2.5" data-testid="engagement">
      <div className="flex justify-between gap-2">
        <div className="text-xs text-[#CBD5E1]">
          <span className="text-sky-200 font-semibold">{p.attackerLabel}</span>
          <span className="text-[#6E8099]"> gegen </span>
          <span className="text-rose-200 font-semibold">{p.targetLabel}</span>
          {e && Number.isFinite(e.minDistance) && (
            <span className="font-mono text-[#8C9DB5]"> · {f1(e.minDistance)}″</span>
          )}
        </div>
        <button type="button" onClick={p.onClear} aria-label="Ziel aufheben" className="text-[#94A3B8] hover:text-white cursor-pointer shrink-0">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex rounded-lg border border-[#253347] bg-[#0A0F1A] p-0.5 w-fit">
        {(['ranged', 'melee'] as Phase[]).map((ph) => (
          <button
            key={ph} type="button" onClick={() => { p.onPhase(ph); setRoll(null); }}
            className={`px-3 py-1 text-xs rounded-md cursor-pointer ${p.phase === ph ? 'bg-amber-500 text-[#0A0F1A] font-semibold' : 'text-[#94A3B8]'}`}
          >
            {ph === 'ranged' ? 'Fernkampf' : 'Nahkampf'}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {p.phase === 'ranged' ? (
          <>
            <Check v={p.heavy} on={p.onHeavy} title="Höchstens 3″ bewegt, nicht im Nahkampf">Heavy aktiv</Check>
            <Check v={p.ignorePositions} on={p.onIgnorePositions} title="Alle Waffen rechnen, unabhängig von Reichweite, Sicht und Deckung">
              Position ignorieren
            </Check>
          </>
        ) : (
          <Check v={p.charged} on={p.onCharged}>Hat gecharged</Check>
        )}
      </div>

      {shown.length === 0 && (
        <p className="text-xs text-[#8C9DB5]">
          Die gewählten Modelle haben keine {p.phase === 'ranged' ? 'Fernkampf' : 'Nahkampf'}waffen in den Daten.
        </p>
      )}
      <div className="space-y-1">
        {shown.map((w) => {
          const off = p.disabledWeapons.has(w.key);
          const hints = [
            w.halfRange > 0 && `${w.halfRange}× halbe Reichweite`,
            w.cover > 0 && `${w.cover}× gegen Deckung`,
            w.outOfRange > 0 && `${w.outOfRange}× außer Reichweite`,
            w.noSight > 0 && `${w.noSight}× ohne Sicht in Reichweite`,
          ].filter(Boolean);
          return (
            <label key={w.key} className="flex items-start gap-2 text-[11px] cursor-pointer">
              <input type="checkbox" checked={!off} onChange={() => p.onToggleWeapon(w.key)} className="accent-amber-500 mt-0.5" />
              <span className={off || w.count === 0 ? 'text-[#6E8099]' : 'text-[#E6EDF5]'}>
                {w.count}× {w.weapon.name}
                {hints.length > 0 && <span className="text-[#8C9DB5]"> · {hints.join(' · ')}</span>}
              </span>
            </label>
          );
        })}
      </div>

      {r && e ? (
        <>
          <div className="grid grid-cols-5 gap-1 text-center">
            {[
              ['Attacken', r.expectedAttacks],
              ['Treffer', r.expectedHits],
              ['Wunden', r.expectedWounds],
              ['Schaden', r.expectedDamage],
              ['Kills', r.expectedModelsKilled],
            ].map(([l, v]) => (
              <div key={l as string} className="bg-[#0A0F1A] border border-[#1E2B3E] rounded-md py-1">
                <div className="text-[10px] text-[#8C9DB5]">{l}</div>
                <div className="font-mono text-sm font-bold text-[#E6EDF5]">{f1(v as number)}</div>
              </div>
            ))}
          </div>
          <KillChances dist={r.killDistribution} />
          {e.target.models === 1 && (
            <div className="text-[11px] text-[#8C9DB5]">
              Erwarteter Schaden: {f1(r.expectedDamage)} von {e.target.w} Lebenspunkten
            </div>
          )}
          <button
            type="button" onClick={() => setRoll(p.onRoll())}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0A0F1A] cursor-pointer"
          >
            <Dices className="w-3.5 h-3.5" /> Angriff auswürfeln
          </button>
        </>
      ) : (
        shown.length > 0 && (
          <p className="text-xs text-amber-200">Von hier aus trifft keine der gewählten Waffen dieses Ziel.</p>
        )
      )}
      {e?.notes.map((n) => <div key={n} className="text-[11px] text-[#8C9DB5]">{n}</div>)}
      {roll && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#162235] border border-amber-500/40 px-3 py-2">
            <span className="text-xs text-[#E6EDF5]">
              Ergebnis: <strong>{roll.damage} Schaden, {roll.kills} ausgeschaltet</strong>
            </span>
            <button type="button" className={btn} onClick={() => { p.onApply(roll); setRoll(null); }}>
              Schaden übernehmen
            </button>
          </div>
          <AttackRollView roll={roll} />
        </div>
      )}
    </div>
  );
};

const KillChances: React.FC<{ dist: number[] }> = ({ dist }) => {
  const n = dist.length - 1;
  const atLeast = dist.map((_, k) => dist.slice(k).reduce((a, b) => a + b, 0));
  const rows = atLeast.map((v, k) => ({ k, v })).filter(({ k, v }) => k > 0 && (v >= 0.005 || k === n || k === 1));
  return (
    <div className="space-y-0.5">
      <div className="text-[11px] text-[#8C9DB5]">Wahrscheinlichkeit, mindestens … Modelle auszuschalten</div>
      {rows.map(({ k, v }) => (
        <div key={k} className="flex items-center gap-2 text-[11px]">
          <span className="w-16 text-[#CBD5E1]">{k === n ? (n === 1 ? 'zerstört' : `alle ${n}`) : `≥ ${k}`}</span>
          <span className="flex-1 h-2.5 rounded bg-[#0A0F1A] overflow-hidden">
            <span className="block h-full bg-amber-500" style={{ width: `${Math.min(100, v * 100)}%` }} />
          </span>
          <span className="w-11 text-right font-mono text-[#E6EDF5]">{pct(v)}</span>
        </div>
      ))}
    </div>
  );
};
