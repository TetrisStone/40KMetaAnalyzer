import { BootstrapPayload } from '../types/domain';
import { DEFAULT_CTX, EMPTY_MODS } from '../engine/crunch';
import { RulesConfig } from '../engine/rules';
import {
  buildWeightedTargets,
  computeFactionRankings,
  computeMetaArchetypeWeights,
} from '../analytics/mathhammer';
import { computeMetaAnalytics, computeMispricingAnalysis } from '../analytics/meta';

/**
 * Generates a structured Markdown briefing for the active faction (Ranking, Meta,
 * Force Dispositions, Mispricing) that can be pasted directly into Gemini Pro
 * without needing any paid API key.
 */
export function buildFactionMarkdownReport(
  data: BootstrapPayload,
  activeFactionId: string,
  rules: RulesConfig
): string {
  const factionName =
    activeFactionId === 'ALL'
      ? 'Alle Fraktionen'
      : data.factions.find((f) => f.id === activeFactionId)?.name ?? activeFactionId;

  const scopedDatasheets =
    activeFactionId === 'ALL'
      ? data.datasheets
      : data.datasheets.filter((d) => d.faction_id === activeFactionId);

  const metaWeights = computeMetaArchetypeWeights(
    data.archetypes,
    data.datasheets,
    data.listUnits
  );
  const weightedTargets = buildWeightedTargets(
    { scope: 'all', weighting: 'meta' },
    data.archetypes,
    data.datasheets,
    metaWeights
  );

  const mathRows = computeFactionRankings(
    scopedDatasheets,
    weightedTargets,
    'both',
    EMPTY_MODS,
    DEFAULT_CTX,
    rules
  ).filter((r) => r.hasKnownLoadout);

  // Deduplicate by datasheetId (highest combo score per unit)
  const bestByDs = new Map<string, (typeof mathRows)[number]>();
  for (const r of mathRows) {
    const prev = bestByDs.get(r.datasheetId);
    const score = Math.sqrt(Math.max(0, r.efficiency) * Math.max(0, r.durabilityPerPt));
    const prevScore = prev
      ? Math.sqrt(Math.max(0, prev.efficiency) * Math.max(0, prev.durabilityPerPt))
      : -1;
    if (!prev || score > prevScore) bestByDs.set(r.datasheetId, r);
  }

  const topMath = Array.from(bestByDs.values())
    .sort(
      (a, b) =>
        Math.sqrt(Math.max(0, b.efficiency) * Math.max(0, b.durabilityPerPt)) -
        Math.sqrt(Math.max(0, a.efficiency) * Math.max(0, a.durabilityPerPt))
    )
    .slice(0, 20);

  const filter = {
    factionId: activeFactionId,
    startDate: '2026-06-01',
    endDate: '2027-12-31',
    minPlayers: 16,
    minRounds: 3,
    minListCoverage: 0.7,
    country: 'ALL',
    onlyUndefeated: false,
    onlyTopCut: false,
    excludeMirrors: true,
  };

  const meta = computeMetaAnalytics(
    data.events,
    data.participants,
    data.lists,
    data.listUnits,
    data.games,
    data.datasheets,
    filter,
    rules
  );

  const mispricing = computeMispricingAnalysis(
    data.datasheets,
    data.archetypes,
    data.events,
    data.participants,
    data.lists,
    data.listUnits,
    data.games,
    filter,
    rules,
    { abilityMode: 'passive', comboMode: 'both' },
    data.listAttachments ?? []
  );

  const lines: string[] = [];
  lines.push(`# 40k Meta- & Mathhammer-Export: ${factionName} (Snapshot ${data.activeSnapshot})`);
  lines.push(
    `Datenbasis: ${meta.filteredEventsCount} Turniere · ${meta.filteredListsCount} Listen · ${meta.filteredGamesCount} Spiele · Basis-Winrate ${(meta.factionBaseWinRate * 100).toFixed(1)} %`
  );
  lines.push('');

  lines.push('## 1. Top 20 Einheiten nach Kombi-Effizienz (Meta-gewichtet, 11. Edition)');
  lines.push('| Einheit | Orden/Fraktion | Pkt | Schaden-Eff. | Haltbarkeit/Pkt | M | OC |');
  lines.push('|---|---|---:|---:|---:|---:|---:|');
  for (const r of topMath) {
    const grp = r.factionId === 'SM' ? r.subFaction : r.factionId;
    lines.push(
      `| ${r.name} | ${grp} | ${r.pts} | ${(r.efficiency * 100).toFixed(1)} % | ${r.durabilityPerPt.toFixed(2)}× | ${r.m}" | ${r.oc} |`
    );
  }
  lines.push('');

  lines.push('## 2. Turnier-Meta: Top 20 meistgespielte Einheiten (Usage & Shrunk Win-Delta)');
  lines.push('| Einheit | Usage | Ø Anz. | Spiele | Win-Delta (Shrunk) | 90%-Intervall | Top-Disposition |');
  lines.push('|---|---:|---:|---:|---:|---|---|');
  for (const u of meta.unitRows.slice(0, 20)) {
    const wd = `${u.winDelta >= 0 ? '+' : ''}${(u.winDelta * 100).toFixed(1)} pp`;
    const ci = `[${u.ci90Low >= 0 ? '+' : ''}${(u.ci90Low * 100).toFixed(1)} ; ${u.ci90High >= 0 ? '+' : ''}${(u.ci90High * 100).toFixed(1)}]`;
    lines.push(
      `| ${u.name} | ${(u.usageRate * 100).toFixed(1)} % | ${u.avgCountWhenTaken.toFixed(2)} | ${u.games} | ${wd} | ${ci} | ${u.topDisposition} |`
    );
  }
  lines.push('');

  lines.push('## 3. Force Dispositions');
  for (const d of meta.dispositionSummary) {
    lines.push(
      `- **${d.disposition}**: ${(d.share * 100).toFixed(1)} % (${d.lists} Listen, WR ${(d.winRate * 100).toFixed(1)} % aus ${d.games} Spielen)`
    );
  }
  lines.push('');

  lines.push(
    `## 4. Mispricing (R² = ${mispricing.rSquared.toFixed(3)}, ${mispricing.points.length} Einheiten)`
  );
  lines.push('### Top 10 Sleeper (Negative Residuen – gute Profilwerte, wenig gespielt)');
  for (const p of mispricing.topSleepers) {
    const grp = p.factionId === 'SM' ? p.subFaction : p.factionId;
    lines.push(
      `- **${p.name}** (${grp}, ${p.pts} Pkt): Effizienz ${(p.efficiency * 100).toFixed(1)} %, Usage ${(p.usageRate * 100).toFixed(1)} % (erwartet ${(p.predictedUsage * 100).toFixed(1)} %, Residuum ${(p.residual * 100).toFixed(1)} pp)`
    );
  }
  lines.push('');
  lines.push('### Top 10 Utility / Über Profilwert gespielt (Positive Residuen)');
  for (const p of mispricing.topOvervalued) {
    const grp = p.factionId === 'SM' ? p.subFaction : p.factionId;
    lines.push(
      `- **${p.name}** (${grp}, ${p.pts} Pkt): Effizienz ${(p.efficiency * 100).toFixed(1)} %, Usage ${(p.usageRate * 100).toFixed(1)} % (erwartet ${(p.predictedUsage * 100).toFixed(1)} %, Residuum +${(p.residual * 100).toFixed(1)} pp)`
    );
  }
  lines.push('');
  lines.push(
    'Bitte analysiere diese Daten mit mir (Listenbau, starke Kombinationen, mögliche Sleeper und Matchups).'
  );

  return lines.join('\n');
}
