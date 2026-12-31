import React from 'react';
import { ExternalLink } from 'lucide-react';
import { BootstrapPayload } from '../types/domain';

interface SourcesViewProps {
  data: BootstrapPayload;
}

export const SourcesView: React.FC<SourcesViewProps> = ({ data }) => {
  return (
    <div className="space-y-5 max-w-4xl">
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[#E6EDF5]">
            Datenquellen, Lizenzhinweise &amp; Fairness
          </h2>
          <p className="text-xs text-[#8C9DB5] mt-1">
            Pflicht-Attribution für den privaten Betrieb sowie Übersicht über gespeicherte Snapshots und Datenschutzmaßnahmen.
          </p>
        </div>

        <div className="divide-y divide-[#1F2A3C] border-t border-[#1F2A3C]">
          {/* Tabletop Herald */}
          <div className="py-4 flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="text-sm font-semibold text-[#E6EDF5]">
                Turnierdaten: Tabletop Herald
              </div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Turniere, Paarungen, Platzierungen und Armeelisten stammen aus der Tabletop Herald API (private Nutzung nach Rücksprache mit dem Team, max. 1 Abruf pro 2 Sekunden, sofortiger Abbruch bei 401/403/429). Vor- und Nachnamen werden vor dem Speichern aus allen Rohdaten entfernt; Spieler werden ausschließlich über einen gesalzenen SHA-256-Hash (<span className="font-mono text-[#CBD5E1]">player_hash</span>) referenziert.
              </p>
              <div className="text-xs font-mono text-[#6E8099]">
                Letzter Herald-Sync: {data.metaStatus.lastHeraldSync ?? 'Noch kein Live-Abruf (Demo-Turniere aktiv)'} · {data.metaStatus.totalEvents} Events · {data.metaStatus.totalLists} Listen · {data.metaStatus.totalGames} Spiele
              </div>
            </div>
            <a
              href="https://tabletop-herald.com"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-md whitespace-nowrap"
            >
              tabletop-herald.com
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          {/* Wahapedia */}
          <div className="py-4 flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="text-sm font-semibold text-[#E6EDF5]">
                Stammdaten: powered by Wahapedia
              </div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Datasheets, Modellprofile, Waffenwerte, Punkte, Keywords und Detachments basieren auf den offiziellen pipe-getrennten CSV-Exporten von Wahapedia. Es werden keine Regeltexte gespeichert oder angezeigt – ausschließlich numerische Profilwerte, Keywords und Namen von Fähigkeiten.
              </p>
              <div className="text-xs font-mono text-[#6E8099]">
                Aktiver Snapshot: {data.activeSnapshot} · Letzter Wahapedia-Import: {data.metaStatus.lastWahapediaSync ?? 'Beispiel-Datensatz (11. Edition)'}
              </div>
            </div>
            <a
              href="https://wahapedia.ru"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-md whitespace-nowrap"
            >
              wahapedia.ru
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          {/* Event Companion */}
          <div className="py-4 flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="text-sm font-semibold text-[#E6EDF5]">
                Battle-Test-Karten: Games Workshop Event Companion
              </div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Die 45 Turnier-Layouts (Geländepositionen, Aufstellungszonen, Missionsziele) sind aus dem offiziellen „Warhammer 40,000 Event Companion“ v1.4 vom 09.12.2026 übernommen, S. 9–53. Gespeichert sind nur Koordinaten, keine Grafiken oder Regeltexte.
              </p>
            </div>
          </div>

          {/* 40kdc-data */}
          <div className="py-4 flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="text-sm font-semibold text-[#E6EDF5]">
                Standardausrüstung &amp; Referenz: Powered by 40kdc-data
              </div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Strukturierte Standardausrüstungen (Fallback nach häufigster Turnier-Ausrüstung) sowie Referenz-Testfälle orientieren sich an 40kdc-data (Daten CC BY 4.0, Code MIT). Für den Battle Test stammen daraus außerdem die Umrisse von Modellen ohne Base, die Truppzusammensetzungen und die englischen Missionszusammenfassungen; sie wurden in ein eigenes Format umgewandelt. Urheber: Alpaca Software und die 40kdc-Community.
              </p>
            </div>
            <a
              href="https://40kdc.alpacasoft.dev"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-md whitespace-nowrap"
            >
              40kdc.alpacasoft.dev
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>

      {/* Snapshot Table */}
      <div className="bg-[#111827] border border-[#1F2A3C] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1F2A3C]">
          <h3 className="text-sm font-semibold text-[#E6EDF5]">Snapshot-Historie</h3>
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#1F2A3C] bg-[#0E1522] text-[#8C9DB5]">
              <th className="py-2.5 px-4">Snapshot</th>
              <th className="py-2.5 px-3">Quelle</th>
              <th className="py-2.5 px-3 text-right">Datasheets</th>
              <th className="py-2.5 px-3 text-right">Waffen</th>
              <th className="py-2.5 px-3 text-right">Parse-Issues</th>
              <th className="py-2.5 px-4 text-right">Importiert am</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1A2434]">
            {data.snapshots.map((s) => (
              <tr key={s.snapshot} className="h-9">
                <td className="py-2 px-4 font-mono text-[#E6EDF5]">{s.snapshot}</td>
                <td className="py-2 px-3 text-[#94A3B8]">{s.source}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">{s.datasheetsCount}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">{s.weaponsCount}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">{s.parseIssuesCount}</td>
                <td className="py-2 px-4 text-right font-mono tabular-nums text-[#8C9DB5]">
                  {s.importedAt.slice(0, 16).replace('T', ' ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
