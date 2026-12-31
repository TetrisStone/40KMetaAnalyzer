import React, { useState } from 'react';
import { Dices } from 'lucide-react';
import { AttackRoll, d6, RollStep } from '../../battlefield/combat';

export const Die: React.FC<{ v: number; ok?: boolean; crit?: boolean; rerolled?: boolean; big?: boolean }> = ({
  v,
  ok,
  crit,
  rerolled,
  big,
}) => (
  <span
    title={rerolled ? 'wiederholter Wurf' : undefined}
    className={`inline-flex items-center justify-center font-mono font-bold rounded ${
      big ? 'w-8 h-8 text-sm' : 'w-5 h-5 text-[11px]'
    } ${
      crit
        ? 'bg-amber-400 text-[#0A0F1A]'
        : ok === undefined
        ? 'bg-[#E6EDF5] text-[#0A0F1A]'
        : ok
        ? 'bg-emerald-500 text-[#04140c]'
        : 'bg-[#1E2B3E] text-[#8C9DB5]'
    } ${rerolled ? 'ring-1 ring-sky-400' : ''}`}
  >
    {v}
  </span>
);

const Step: React.FC<{ s: RollStep }> = ({ s }) => {
  const ok = s.dice.filter((d) => d.ok).length;
  return (
    <div>
      <div className="flex justify-between text-[11px] text-[#8C9DB5]">
        <span>
          {s.label} · {s.need}
        </span>
        <span className="font-mono text-[#CBD5E1]">
          {ok}/{s.dice.length}
        </span>
      </div>
      <div className="flex flex-wrap gap-0.5 mt-1">
        {[...s.dice].sort((a, b) => b.v - a.v).slice(0, 80).map((d, i) => (
          <Die key={i} {...d} />
        ))}
        {s.dice.length > 80 && <span className="text-[11px] text-[#8C9DB5]">+{s.dice.length - 80}</span>}
      </div>
    </div>
  );
};

export const AttackRollView: React.FC<{ roll: AttackRoll }> = ({ roll }) => (
  <div className="space-y-2">
    {roll.weapons.map((w, i) => (
      <div key={i} className="rounded-lg border border-[#1E2B3E] bg-[#0A0F1A] p-2 space-y-1.5">
        <div className="flex justify-between text-xs">
          <span className="font-medium text-[#E6EDF5]">
            {w.count}× {w.name}
          </span>
          <span className="font-mono text-[#8C9DB5]">{w.attacks} Attacken</span>
        </div>
        {w.steps.map((s, j) => (
          <Step key={j} s={s} />
        ))}
        <div className="text-[11px] text-[#8C9DB5]">
          Schaden:{' '}
          <span className="font-mono text-[#E6EDF5]">{w.damage.length ? w.damage.join(' + ') : '0'}</span>
        </div>
      </div>
    ))}
  </div>
);

interface FreeRoll {
  label: string;
  dice: Array<{ v: number; ok?: boolean; rerolled?: boolean }>;
  result: string;
}

const inputCls =
  'bg-[#0A0F1A] border border-[#253347] rounded-lg px-2 py-1.5 text-xs text-[#E6EDF5] focus:outline-none focus:border-amber-500';

export const DicePanel: React.FC = () => {
  const [count, setCount] = useState(10);
  const [need, setNeed] = useState(0);
  const [reroll, setReroll] = useState<'none' | 'ones' | 'fails'>('none');
  const [log, setLog] = useState<FreeRoll[]>([]);
  const push = (r: FreeRoll) => setLog((l) => [r, ...l].slice(0, 12));

  const roll = () => {
    const dice = Array.from({ length: count }, () => {
      let v = d6();
      let rerolled = false;
      if (need > 0 && v < need && (reroll === 'fails' || (reroll === 'ones' && v === 1))) {
        v = d6();
        rerolled = true;
      }
      return { v, ok: need > 0 ? v >= need : undefined, rerolled };
    }).sort((a, b) => b.v - a.v);
    const sum = dice.reduce((s, d) => s + d.v, 0);
    push({
      label: `${count}W6${need ? ` auf ${need}+` : ''}`,
      dice,
      result: need ? `${dice.filter((d) => d.ok).length} Erfolge` : `Summe ${sum}`,
    });
  };
  const quick = (label: string, n: number, f: (v: number[]) => string) => () => {
    const v = Array.from({ length: n }, () => d6());
    push({ label, dice: v.map((x) => ({ v: x })), result: f(v) });
  };
  const add = (v: number[]) => v.reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-[11px] text-[#8C9DB5] space-y-1">
          <span className="block">Anzahl W6</span>
          <input
            type="number" min={1} max={200} value={count} className={`${inputCls} w-20 font-mono`}
            onChange={(e) => setCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
          />
        </label>
        <label className="text-[11px] text-[#8C9DB5] space-y-1">
          <span className="block">Erfolg ab</span>
          <select value={need} onChange={(e) => setNeed(Number(e.target.value))} className={inputCls}>
            <option value={0}>nur Summe</option>
            {[2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>{n}+</option>
            ))}
          </select>
        </label>
        <label className="text-[11px] text-[#8C9DB5] space-y-1">
          <span className="block">Wiederholen</span>
          <select
            value={reroll} disabled={need === 0} className={`${inputCls} disabled:opacity-40`}
            onChange={(e) => setReroll(e.target.value as typeof reroll)}
          >
            <option value="none">nichts</option>
            <option value="ones">Einsen</option>
            <option value="fails">Fehlschläge</option>
          </select>
        </label>
        <button
          type="button" onClick={roll}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0A0F1A] cursor-pointer"
        >
          <Dices className="w-3.5 h-3.5" /> Würfeln
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {[
          { l: 'Charge 2W6', f: quick('Charge 2W6', 2, (v) => `${add(v)}″`) },
          { l: 'Advance W6', f: quick('Advance W6', 1, (v) => `${add(v)}″`) },
          { l: 'Battle-Shock 2W6', f: quick('Battle-Shock 2W6', 2, (v) => `${add(v)}`) },
          { l: 'W3', f: quick('W3', 1, (v) => `${Math.ceil(v[0] / 2)}`) },
        ].map((b) => (
          <button
            key={b.l} type="button" onClick={b.f}
            className="px-2.5 py-1 text-xs rounded-lg border border-[#253347] bg-[#0A0F1A] text-[#CBD5E1] hover:border-amber-500/60 cursor-pointer"
          >
            {b.l}
          </button>
        ))}
      </div>
      <div className="space-y-2">
        {log.map((r, i) => (
          <div key={log.length - i} className={`rounded-lg border border-[#1E2B3E] p-2 ${i === 0 ? 'bg-[#162235]' : 'bg-[#0A0F1A] opacity-75'}`}>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#8C9DB5]">{r.label}</span>
              <span className="font-semibold text-[#E6EDF5]">{r.result}</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {r.dice.slice(0, 100).map((d, j) => (
                <Die key={j} {...d} big={i === 0 && r.dice.length <= 20} />
              ))}
            </div>
          </div>
        ))}
        {log.length === 0 && <p className="text-xs text-[#6E8099]">Noch nicht gewürfelt.</p>}
      </div>
    </div>
  );
};
