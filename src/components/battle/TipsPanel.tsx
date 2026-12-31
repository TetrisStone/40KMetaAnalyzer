import React, { useMemo } from 'react';
import { ArmyMeta, BattleUnit, DsMap } from '../../battlefield/army';
import { unitTraits, UnitTraits } from '../../battlefield/traits';
import { usePersistedState } from '../../lib/viewStateStore';

interface Tip {
  t: string;
  d: string;
}

const SECTIONS: Array<{ id: string; title: string; tips: Tip[] }> = [
  {
    id: 'pregame',
    title: '1. Vor dem Spiel: Gegner, Mission und Liste',
    tips: [
      { t: 'Regeln abfragen', d: 'Kläre Armee- und Detachment-Regeln sowie Stratagems des Gegners, bevor das erste Modell steht.' },
      { t: 'Bewegung und Aufstellung', d: 'Hat der Gegner Scouts, Infiltrators oder Redeploys? Redeploys kommen nach der Aufstellung und vor dem Wurf um den ersten Zug.' },
      { t: 'Reaktionen und Nahkampf', d: 'Achte auf Surge-Bewegungen nach Beschuss (z. B. Khorne Berzerkers mit W6+2″, die im Nahkampf enden können), auf Bewegungen bei Annäherung, auf Fights First (z. B. durch einen Judiciar) und auf Kämpfen nach dem Tod.' },
      { t: 'Overwatch', d: 'Fire Overwatch trifft nur auf unmodifizierte 6 und bis 24″. Gefährlich sind deshalb vor allem Torrent-Waffen, die automatisch treffen.' },
      { t: 'Wiederbelebung', d: 'Manche Einheiten holen Modelle zurück, z. B. Neophyte Hybrids mit Cult Icon in der Command-Phase: bis zu 3, an einem kontrollierten Ziel W3+3. Solche Einheiten ganz ausschalten oder in Ruhe lassen.' },
      { t: 'Reserven des Gegners', d: 'Frag nach Deep Strike, nach Einheiten, die im Spiel wieder in Reserve gehen (z. B. Inceptors), und nach Charge-Boni (z. B. Kaldor Draigo mit einmalig +3 nach Deep Strike).' },
      { t: 'Primärmission verstehen', d: 'Beide Spieler haben je nach Disposition eine eigene Primärmission, beide stehen unter „Karte“. Musst du dein Home-Ziel halten? Dann brauchst du dort einen Halter und Screening. Zählen eher Zentrum, Expansionen oder Kills? Danach richtet sich, was vorne steht.' },
      { t: 'Gegnerliste lesen', d: 'Hat der Gegner genug Beschuss, um Laufwege zu kontrollieren, oder Nahkampf, der dich aus der Deckung holt? Achte auf billige Einheiten, die Wege zustellen (z. B. Gretchin), und auf Masse: Gegen viele Einheiten ab 13 Modellen lohnt sich „A Grievous Blow“. Sonst sind gezogene Secondaries meist besser als feste.' },
    ],
  },
  {
    id: 'deploy',
    title: '2. Aufstellung: für Zug 1 und Zug 2 planen',
    tips: [
      { t: 'Der häufigste Fehler', d: 'Nur für den eigenen ersten Zug aufzustellen. Der erste Zug wird erst nach der Aufstellung ausgewürfelt. Deine erste Bewegungsphase sollte für beide Fälle feststehen und nicht von gezogenen Secondaries abhängen.' },
      { t: 'Sicher', d: 'Hinter Ruinen und Wänden außer Sicht. Das ist der Normalfall: Was gesehen wird, wird meist zerstört.' },
      { t: 'Offen', d: 'Nur sinnvoll, wenn der Gegner kaum Beschuss und keine extreme Bewegung im ersten Zug hat.' },
      { t: 'Als Falle', d: 'So, dass der Gegner die Einheit zwar sehen kann, sich dafür aber dorthin stellen muss, wo deine übrigen Einheiten ihn kontern.' },
      { t: 'Reichweiten vorher messen', d: '6″ Bewegung + 24″ Waffe = 30″: Bei 30,1″ stehst du sicher. Im Nahkampf sind es 6″ Bewegung + höchstens 12″ Charge = 18″. Klicke dafür gegnerische Einheiten an, die Ringe zeigen beides.' },
      { t: 'Schusslinien prüfen', d: 'Wo kannst du selbst schießen, und wo bleibst du im ersten Zug unsichtbar? Klicke die Einheit an und verschiebe sie, das Sichtfeld wandert mit.' },
      { t: 'Karte lesen', d: 'Suche Plätze, die offen wirken, aber nicht einsehbar sind. Welche Ziele lassen sich leicht verteidigen, und wo passt eine Falle?' },
    ],
  },
  {
    id: 'infiltrate',
    title: '3. Infiltrators, Scouts und Roadblocks',
    tips: [
      { t: 'Reihenfolge', d: 'Beide stellen abwechselnd auf, der Defender beginnt. Haben beide Infiltrators, stell deine früh auf, bevor der Gegner dich über den 8″-Abstand aussperrt. Hat er keine, heb deine bis zum Schluss auf und reagiere auf seine Aufstellung.' },
      { t: 'Nicht einsperren lassen', d: 'Die erste Infiltrator-Einheit sichert deine natürliche Expansion und den Ausgang aus deiner Zone. Notfalls stehen Infiltrators dafür offen, oder du verlagerst dich auf die andere Flanke.' },
      { t: 'Roadblocks gegen Nahkampf', d: 'Als Beschussarmee nie direkt an der vorderen Linie stehen. Davor gehören Infiltrators, Scouts, Transporter und Einheiten mit gefährlichem Overwatch.' },
      { t: 'Wege zustellen', d: 'Eine günstige Einheit in einem Korridor hält Panzer auf. Scout-Bewegungen müssen aber mehr als 8″ von allen Gegnern entfernt enden, ganz nah herangehen kannst du erst in deiner Bewegungsphase.' },
    ],
  },
  {
    id: 'secondaries',
    title: '4. Secondaries, gesicherte Ziele und Screening',
    tips: [
      { t: 'Klare Aufgaben', d: 'Günstige Einheiten (z. B. Scouts, Chaos Spawn, Callidus oder Vindicare) übernehmen Aktionen. Einheiten für 400–500 Punkte sollen kämpfen und Druck machen.' },
      { t: 'Zug-1-Secondaries abdecken', d: 'Stell so auf, dass du früh punkten kannst, was du selbst in der Hand hast: Secure No Man’s Land, Cleanse, Plunder, Engage on All Fronts, Centre Ground, Outflank, Display of Might, A Tempting Target. Vom Gegner hängen ab: Assassination, No Prisoners, Bring It Down, Overwhelming Force.' },
      { t: 'Ziele dauerhaft sichern', d: 'Einheiten wie Cultists, Neophyte Hybrids, Battle Sisters, Cadian Shock Troops oder Gretchin behalten ein Ziel, auch wenn sie weiterziehen. Sie starten auf dem Home-Ziel und sind danach frei. Wann genau das zählt, steht im Datasheet.' },
      { t: 'Taxi', d: 'Eine Einheit steigt aus dem Transporter aus. Die Einheit, die in der Command-Phase das Home-Ziel gesichert hat, läuft im selben Zug heran und steigt ein.' },
      { t: 'Hinterland sichern', d: 'Deep Strike muss mehr als 8″ Abstand halten. Verteile hinten günstige Einheiten so, dass keine Lücke bleibt, in die der Gegner passt. Frag nach Regeln, die näher heran dürfen oder den Charge verbessern.' },
    ],
  },
  {
    id: 'reserves',
    title: '5. Reserven und Deep Strike',
    tips: [
      { t: 'Wann in Reserve?', d: 'Wenn es keinen Platz außer Sicht gibt, wenn der Weg zur nächsten Deckung nur mit hohem Advance klappt, wenn die Einheit ohne Transporter zu langsam ist (z. B. Terminators mit 5″), wenn der Gegner deine Wege zustellen kann oder wenn du ein bestimmtes Ziel im Hinterland ausschalten willst.' },
      { t: 'Grenzen', d: 'Höchstens die Hälfte der Armeepunkte. Ankunft frühestens in Runde 2. Was bis Ende von Runde 3 nicht da ist, gilt als zerstört.' },
      { t: 'Wo ankommen?', d: 'Ohne Deep Strike ganz innerhalb von 6″ zum Tischrand, mehr als 8″ vom Gegner und vor Runde 3 nicht in seiner Zone. Mit Deep Strike überall, mehr als 8″ vom Gegner.' },
      { t: 'Vom Feld zurück in Reserve', d: 'Manche Einheiten gehen während des Spiels in Reserve. Im ersten eigenen Zug wiederkommen dürfen sie nur, wenn die Regel es ausdrücklich sagt, z. B. beim Callidus Assassin oder bei Lion El’Jonson.' },
      { t: 'Karte beachten', d: 'Auf Search and Destroy kann der Gegner dich leichter aussperren. Crucible of Battle und Hammer and Anvil sind für die meisten Armeen zu weit zum vollständigen Screenen.' },
      { t: 'Rapid Ingress', d: '1 CP am Ende der gegnerischen Bewegungsphase, nicht in Runde 1. Gut, um Konter-Einheiten hinter Deckung zu stellen, die danach mit Heroic Intervention (1 CP, Gegner innerhalb von 12″) eingreifen.' },
    ],
  },
];

const CHECKS: Array<{ label: string; has: (t: UnitTraits) => boolean }> = [
  { label: 'Infiltrators', has: (t) => t.infiltrators },
  { label: 'Scouts', has: (t) => t.scouts > 0 },
  { label: 'Deep Strike', has: (t) => t.deepStrike },
  { label: 'Geht im Spiel in Reserve', has: (t) => t.leavesTable },
  { label: 'Bewegt sich in deinem Zug', has: (t) => t.reactive },
  { label: 'Fights First', has: (t) => t.fightsFirst },
  { label: 'Torrent (Overwatch)', has: (t) => t.torrent },
  { label: 'Lone Operative', has: (t) => t.loneOperative },
  { label: 'Sichert Ziele dauerhaft', has: (t) => t.secures },
];

/** Aufstellungstipps und ein kurzer Steckbrief der gegnerischen Liste. */
export function TipsPanel({ units, enemy, dsMap }: { units: BattleUnit[]; enemy: ArmyMeta | null; dsMap: DsMap }) {
  const [open, setOpen] = usePersistedState<string[]>('battle.tips.open', ['deploy']);
  const foes = useMemo(
    () => units.filter((u) => u.side === 'enemy').map((u) => ({ u, t: unitTraits(u, dsMap) })),
    [units, dsMap]
  );
  const found = CHECKS.map((c) => {
    const counts = new Map<string, number>();
    foes.filter((f) => c.has(f.t)).forEach(({ u }) => {
      const name = u.name.replace(/ #\d+$/, '');
      counts.set(name, (counts.get(name) ?? 0) + 1);
    });
    return { label: c.label, names: [...counts].map(([n, k]) => (k > 1 ? `${k}× ${n}` : n)) };
  });
  return (
    <div className="space-y-3 text-xs text-[#CBD5E1]">
      <div className="rounded-lg border border-[#1E2B3E] bg-[#0A0F1A] p-2.5 space-y-1.5">
        <div className="font-semibold text-[#E6EDF5]">Gegner-Check{enemy ? `: ${enemy.label}` : ''}</div>
        {foes.length === 0 ? (
          <p className="text-[11px] text-[#8C9DB5]">Wähle eine Gegnerliste, dann steht hier, worauf du achten musst.</p>
        ) : (
          <>
            <dl className="space-y-1 text-[11px]">
              {found.filter((f) => f.names.length > 0).map((f) => (
                <div key={f.label} className="flex gap-2">
                  <dt className="w-28 shrink-0 text-amber-200">{f.label}</dt>
                  <dd className="min-w-0">{f.names.join(', ')}</dd>
                </div>
              ))}
            </dl>
            <p className="text-[10px] text-[#6E8099]">
              {found.some((f) => f.names.length === 0) &&
                `Nicht dabei: ${found.filter((f) => f.names.length === 0).map((f) => f.label).join(', ')}. `}
              Nur Datasheets; Detachment-Regeln und Enhancements bitte abfragen.
            </p>
          </>
        )}
      </div>
      {SECTIONS.map((s) => {
        const isOpen = open.includes(s.id);
        return (
          <section key={s.id} className="border-t border-[#1A2434] pt-2">
            <button
              type="button" aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? open.filter((x) => x !== s.id) : [...open, s.id])}
              className="w-full flex items-center justify-between gap-2 text-left font-semibold text-[#E6EDF5] hover:text-white cursor-pointer py-1"
            >
              {s.title}
              <span aria-hidden className="text-[#8C9DB5]">{isOpen ? '−' : '+'}</span>
            </button>
            {isOpen && (
              <ul className="space-y-2 pt-1 pb-1">
                {s.tips.map((x) => (
                  <li key={x.t} className="text-[11px] leading-relaxed">
                    <span className="font-semibold text-amber-200">{/\?$/.test(x.t) ? x.t : `${x.t}.`}</span> {x.d}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
