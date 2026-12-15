import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { parseDiceExpr } from '../engine/dice';
import { FORCE_DISPOSITIONS, ForceDisposition } from '../engine/rules';
import {
  AbilityEffect,
  AbilityPhase,
  AbilityScope,
  AbilityTargetCond,
  AbilityTiming,
  StructuredBuffRule,
} from '../types/domain';
import {
  parseDetachmentAbilityRows,
  parseEnhancementRows,
  parseFactionAbilityRows,
  parseStratagemRows,
} from './buffParser';
import {
  ensureDataDirs,
  getDb,
  purgeDemoSnapshots,
  purgeDemoTournaments,
  RAW_HERALD_DIR,
  RAW_WAHA_DIR,
  syncListAttachmentsForLists,
} from './db';

const ALLOWED_WAHA_HOST = 'wahapedia.ru';
const ALLOWED_HERALD_HOST = 'api.tabletop-herald.com';

const KNOWN_WEAPON_KEYWORDS = new Set([
  'anti',
  'assault',
  'blast',
  'cleave',
  'close-quarters',
  'conversion',
  'pistol',
  'devastating wounds',
  'extra attacks',
  'hazardous',
  'heavy',
  'ignores cover',
  'indirect fire',
  'lance',
  'lethal hits',
  'melta',
  'one shot',
  'precision',
  'psychic',
  'rapid fire',
  'sustained hits',
  'torrent',
  'twin-linked',
]);

// =============================================================================
// 1. WAHAPEDIA IMPORTER (Live fetch + Manual CSV upload + Rebuild from raw)
// =============================================================================

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function parsePipeCsv(raw: string): Array<Record<string, string>> {
  const clean = raw.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split('|').map((h) => h.trim());
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('|');
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      if (headers[j]) {
        row[headers[j]] = (cols[j] ?? '').trim();
      }
    }
    rows.push(row);
  }
  return rows;
}

function parsePlusNumber(raw: string): number | null {
  const m = String(raw ?? '').match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

export interface ParsedInvulnSpec {
  inv: number | null;
  inv_ranged: number | null;
  inv_melee: number | null;
  inv_conditional: boolean;
}

/**
 * Parses Wahapedia Datasheets_models.csv `inv_sv` + `inv_sv_descr` into phase-specific
 * invulnerable saves (`inv_ranged`, `inv_melee`) and `inv_conditional`.
 */
export function parseInvulnSpec(
  invRaw: string | null | undefined,
  descrRaw: string | null | undefined
): ParsedInvulnSpec {
  const inv = parsePlusNumber(invRaw ?? '');
  if (inv === null) {
    return { inv: null, inv_ranged: null, inv_melee: null, inv_conditional: false };
  }

  const descr = stripHtml(descrRaw ?? '').trim();
  if (!descr) {
    return { inv, inv_ranged: inv, inv_melee: inv, inv_conditional: false };
  }

  const low = descr.toLowerCase();

  // Base invuln + improved melee invuln (e.g. Howling Banshees 5++/4++ melee, Wyches 6++/4++ melee)
  const meleeImproved = low.match(/([2-6])\+\s*against\s+melee\s+attacks/);
  if (meleeImproved) {
    return {
      inv,
      inv_ranged: inv,
      inv_melee: Number(meleeImproved[1]),
      inv_conditional: false,
    };
  }

  // Base invuln + improved ranged invuln
  const rangedImproved = low.match(/([2-6])\+\s*against\s+ranged\s+attacks/);
  if (rangedImproved) {
    return {
      inv,
      inv_ranged: Number(rangedImproved[1]),
      inv_melee: inv,
      inv_conditional: false,
    };
  }

  // Ranged-only invuln (Imperial Knights, Chaos Knights, Armigers, War Dogs, Titans, Astraeus, Rangers, Shroud Runners)
  if (/\branged\s+attacks\s+only\b|\bagainst\s+ranged\s+attacks\b/.test(low)) {
    return { inv, inv_ranged: inv, inv_melee: null, inv_conditional: false };
  }

  // Melee-only invuln (e.g. Judiciar 4++ against melee attacks only)
  if (/\bmelee\s+attacks\s+only\b|\bagainst\s+melee\s+attacks\b/.test(low)) {
    return { inv, inv_ranged: null, inv_melee: inv, inv_conditional: false };
  }

  // Minor token exclusion (e.g. "*Excluding the Cyber-mastiff.")
  if (/^[\*\s]*excluding\b/.test(low)) {
    return { inv, inv_ranged: inv, inv_melee: inv, inv_conditional: false };
  }

  // Truly conditional or single-model-only invuln (e.g. Archon Shadowfield, Ibram Gaunt only)
  return { inv, inv_ranged: inv, inv_melee: inv, inv_conditional: true };
}

function parseWeaponKeywords(
  htmlDesc: string,
  snapshot: string,
  datasheetId: string,
  line: string,
  sub: string,
  issues: Array<{ snapshot: string; kind: string; datasheet_id: string; line: string; sub: string; detail: string }>
): Array<{ kw: string; arg: string | null; num: number | null }> {
  const text = stripHtml(htmlDesc);
  if (!text || text === '-') return [];
  const tokens = text
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  const out: Array<{ kw: string; arg: string | null; num: number | null }> = [];
  for (const tok of tokens) {
    const lower = tok.toLowerCase();

    // Anti-X N+ (including 11th Ed compound/negated targets like "ANTI-MONSTER/VEHICLE 4+", "ANTI-non-MONSTER/VEHICLE 2+")
    const antiMatch = tok.match(/^anti-([a-z0-9\s/-]+?)\s+(\d+)\+$/i);
    if (antiMatch) {
      out.push({ kw: 'Anti', arg: antiMatch[1].trim(), num: Number(antiMatch[2]) });
      continue;
    }

    // 11th Ed conditional Lethal Hits / Devastating Wounds (e.g. "LETHAL HITS: non-MONSTER/VEHICLE")
    const condSimpleMatch = tok.match(/^(lethal hits|devastating wounds)\s*:\s*(.+)$/i);
    if (condSimpleMatch) {
      const kwName = condSimpleMatch[1].toLowerCase() === 'lethal hits' ? 'Lethal Hits' : 'Devastating Wounds';
      out.push({ kw: kwName, arg: condSimpleMatch[2].trim(), num: null });
      continue;
    }

    // 11th Ed conditional Sustained Hits (e.g. "SUSTAINED HITS 2: non-MONSTER/VEHICLE")
    const condSustainedMatch = tok.match(/^sustained hits\s+([a-z0-9+]+)\s*:\s*(.+)$/i);
    if (condSustainedMatch) {
      const rawVal = condSustainedMatch[1].toUpperCase();
      const cond = condSustainedMatch[2].trim();
      const numVal = /^\d+$/.test(rawVal) ? Number(rawVal) : null;
      out.push({ kw: 'Sustained Hits', arg: `${rawVal}|${cond}`, num: numVal });
      continue;
    }

    // Blast X, Cleave X, Rapid Fire X, Melta X, Sustained Hits X / D3
    const paramMatch = lower.match(
      /^(blast|cleave|rapid fire|melta|sustained hits)(?:\s+([a-z0-9+]+))?$/i
    );
    if (paramMatch) {
      const kwName = paramMatch[1];
      const rawArg = paramMatch[2] ?? '1';
      const numVal = /^\d+$/.test(rawArg) ? Number(rawArg) : null;
      out.push({ kw: kwName, arg: rawArg.toUpperCase(), num: numVal });
      continue;
    }

    // Close-Quarters / Pistol alias (11th Ed)
    if (lower === 'pistol' || lower === 'close-quarters') {
      out.push({ kw: 'Close-Quarters', arg: null, num: null });
      continue;
    }

    if (KNOWN_WEAPON_KEYWORDS.has(lower)) {
      out.push({ kw: tok, arg: null, num: null });
    } else {
      issues.push({
        snapshot,
        kind: 'unknown_keyword',
        datasheet_id: datasheetId,
        line,
        sub,
        detail: `Unbekanntes Waffen-Keyword: "${tok}"`,
      });
    }
  }
  return out;
}

function sanitizeSnapshotName(input: string): string {
  const cleaned = input.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 40);
  return cleaned || new Date().toISOString().slice(0, 10);
}

function resolveConfinedPath(baseDir: string, subPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, subPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('Ungültiger Pfad außerhalb des Rohdaten-Verzeichnisses.');
  }
  return resolvedTarget;
}

export function ingestWahapediaFiles(
  files: Record<string, string>,
  requestedSnapshot?: string,
  sourceLabel = 'wahapedia-csv'
): {
  snapshot: string;
  factions: number;
  datasheets: number;
  weapons: number;
  parseIssues: number;
  issueRatePct: number;
} {
  ensureDataDirs();

  let snapName = requestedSnapshot || '';
  if (!snapName && files['Last_update.csv']) {
    const rows = parsePipeCsv(files['Last_update.csv']);
    const ts = rows[0]?.last_update || Object.values(rows[0] ?? {})[0] || '';
    const dateMatch = ts.match(/\d{4}-\d{2}-\d{2}/);
    if (dateMatch) snapName = dateMatch[0];
  }
  snapName = sanitizeSnapshotName(snapName || new Date().toISOString().slice(0, 10));

  // Save untouched raw CSVs under data/raw/wahapedia/<snapshot>/
  const snapDir = resolveConfinedPath(RAW_WAHA_DIR, snapName);
  fs.mkdirSync(snapDir, { recursive: true });
  for (const [fname, content] of Object.entries(files)) {
    const safeName = path.basename(fname);
    if (!safeName.endsWith('.csv')) continue;
    const targetFile = resolveConfinedPath(snapDir, safeName);
    fs.writeFileSync(targetFile, content, 'utf8');
  }

  return rebuildWahapediaFromRaw(snapName, sourceLabel);
}

/**
 * Extracts structured numeric combat modifiers from a Wahapedia ability row.
 * Returns null for purely utility/mission/aura abilities; NEVER retains copyrighted rule text.
 */
function extractAbilityEffect(
  name: string,
  rawHtmlDesc: string,
  type: string,
  parameter: string
): AbilityEffect | null {
  const lowerName = name.toLowerCase().trim();

  // 1. Core abilities (Stealth, Feel No Pain)
  if (type === 'Core') {
    if (lowerName === 'stealth') {
      return {
        timing: 'always',
        scope: 'unit',
        phase: 'ranged',
        defBsMod: -1,
        summary: 'Stealth (−1 BS Beschuss)',
      };
    }
    if (lowerName === 'feel no pain') {
      const m = `${name} ${parameter}`.match(/([2-6])\+/);
      if (m) {
        const val = Number(m[1]);
        return {
          timing: 'always',
          scope: 'unit',
          phase: 'all',
          defFnpOverride: val,
          summary: `Feel No Pain ${val}+`,
        };
      }
    }
    return null;
  }

  const text = stripHtml(rawHtmlDesc || '');
  if (!text) return null;
  const low = text.toLowerCase();

  // Skip external buffs targeting OTHER friendly units or pure debuffs applied to enemy units
  const targetsSelfUnit =
    /\bthis unit\b|\bmodels in this unit\b|\bwhile this model is leading a unit\b|\bthat unit['’]s\b|\bthat unit has\b/.test(
      low
    );
  const targetsSelfModel = /\bthis model\b|\bthe bearer\b/.test(low);
  if (!targetsSelfUnit && !targetsSelfModel) return null;

  // Exclude pure "select one friendly X unit within Y"" buffing other units (unless it explicitly says "this unit's attacks" / "attacks that target this unit")
  if (
    /select (up to )?one (visible )?(other )?friendly /.test(low) &&
    !/this unit['’]s (ranged |melee )?attacks|attacks that target this unit|this unit has \d\+\s*insv/.test(
      low
    )
  ) {
    return null;
  }

  // Determine scope: unit-wide vs model-only (critical for Leader transfer!)
  const isUnitScoped =
    /\bthis unit['’]s\b|\bthis unit has\b|\bmodels in this unit\b|\btarget this unit\b|\bwhile this model is leading a unit\b|\bthat unit['’]s\b|\bthat unit has\b/.test(
      low
    ) && !/^\s*(this model|the bearer)\b/.test(low);
  const scope: AbilityScope = isUnitScoped ? 'unit' : 'model';

  // Detect narrow target conditions (CHARACTER, FLY, TITANIC, battle-shocked, within 9", etc.)
  // so they are NEVER falsely applied unconditionally in 'passive' mode!
  const targetsCharacter = /that target(s)? (an? )?(enemy )?character\b/.test(low);
  const targetsFly = /that target(s)? (an? )?(enemy )?unit that (can|cannot) fly\b/.test(low);
  const targetsTitanic = /that target(s)? (an? )?(enemy )?(titanic|towering)\b/.test(low);
  const hasNarrowTargetCond =
    targetsCharacter ||
    targetsFly ||
    targetsTitanic ||
    /that target(s)? (an? )?(enemy )?(psyker|battleline|mounted|beast|walker|daemon|primarch|fortification|unit that|unit with|unit within)/.test(
      low
    );

  // Detect own-unit damaged conditions (below Starting Strength / at or below Half-Strength),
  // which are impossible at full Starting Strength and must never auto-apply even in 'all' mode.
  const isSelfDamagedCond =
    /(?:while|if)\s+(?:this unit|this model|it|the bearer(?:'s|’s)? unit)\s+is\s+(?:also\s+)?(?:at or )?below\s+(?:its\s+)?(?:half[- ]strength|starting strength)/.test(
      low
    ) ||
    (/while this model is leading a unit/.test(low) &&
      /while that unit is\s+(?:at or )?below\s+(?:its\s+)?(?:half[- ]strength|starting strength)/.test(
        low
      ));

  // Determine timing
  let timing: AbilityTiming = 'always';
  if (/once per battle/.test(lowerName) || /once per battle/.test(low)) {
    timing = 'once_per_battle';
  } else if (
    isSelfDamagedCond ||
    hasNarrowTargetCond ||
    (/\bif\b|\bwhen\b|\bwithin range of an objective\b|\bmade a charge move\b|\bbelow half-strength\b|\bremained stationary\b|\bclosest eligible target\b|\bselect one of the following\b|\bpsychic roll\b|\buntil the end of the phase\b|\bwithin \d+" of\b|\bengaged with\b|\bin the fight phase,\s*if\b|\bin your shooting phase,\s*if\b/.test(
      low
    ) &&
      // Pure "Attacks that target this unit with a S greater than this unit's T have -1 to wound rolls" is ALWAYS passive (condition handled by targetCond!)
      !/^attacks that target this (unit|model) with a s greater than/.test(low) &&
      !/^(ranged |melee )?attacks that target this (unit|model) have /.test(low) &&
      !/^each time an attack is allocated to this (unit|model), halve/.test(low))
  ) {
    timing = 'conditional';
  }

  // Determine phase (ranged vs melee vs all)
  let phase: AbilityPhase = 'all';
  const hasRanged = /\branged attacks?\b|\bshooting phase\b/.test(low);
  const hasMelee = /\bmelee attacks?\b|\bfight phase\b/.test(low);
  if (hasRanged && !hasMelee) phase = 'ranged';
  else if (hasMelee && !hasRanged) phase = 'melee';

  // Determine target condition
  let targetCond: AbilityTargetCond | undefined;
  if (/with a s greater than this unit['’]s t|strength characteristic is greater than/.test(low)) {
    targetCond = 's_gt_t';
  } else if (/non-monster\/vehicle|excluding monster|excluding vehicle/.test(low)) {
    targetCond = 'non_monster_vehicle';
  } else if (/target(s|ing)? (an? )?(enemy )?(monster\s*\/\s*vehicle|monster or vehicle|vehicle or monster|vehicle\/monster)/.test(low)) {
    targetCond = 'monster_vehicle';
  } else if (/target(s|ing)? (an? )?(enemy )?infantry\b/.test(low)) {
    targetCond = 'infantry';
  }

  const eff: AbilityEffect = {
    timing,
    scope,
    phase,
    ...(targetCond ? { targetCond } : {}),
    ...(isSelfDamagedCond ? { requiresDamagedState: true } : {}),
    summary: '',
  };
  const parts: string[] = [];

  // ----- DEFENSIVE EFFECTS -----
  const isDefensiveTarget =
    /(ranged |melee )?attacks that target this (unit|model)|allocated to this (unit|model)|targeting this (unit|model)/.test(
      low
    );

  if (isDefensiveTarget) {
    if (/-1 d\b|subtract 1 from the d(amage)?\b/.test(low)) {
      eff.defDamageReduction = 1;
      parts.push('−1 Schaden');
    }
    if (/halve the d(amage)?\b/.test(low)) {
      eff.defHalveDamage = true;
      parts.push('½ Schaden');
    }
    if (/-1 to wound|subtract 1 from (the )?wound/.test(low)) {
      eff.defWoundMod = -1;
      parts.push(targetCond === 's_gt_t' ? '−1 Verwunden (S>T)' : '−1 Verwunden');
    }
    if (/-1 to hit|subtract 1 from (the )?hit/.test(low)) {
      eff.defHitMod = -1;
      parts.push('−1 Hit (gegner.)');
    }
    if (/-1 ap\b|worsen the ap\b|worsen the armour penetration/.test(low)) {
      eff.defApMod = -1;
      parts.push('−1 AP (gegner.)');
    }
  }

  // Invulnerable save (e.g. "This unit has 4+ InSv" / "This model has a 4+ InSv")
  const invMatch = low.match(
    /(?:this unit|models in this unit|this model|the bearer)\s+(?:has|have)\s+(?:a\s+)?([2-6])\+\s*(?:insv|invulnerable)/
  );
  if (invMatch && !/mortal wounds/.test(low)) {
    const invVal = Number(invMatch[1]);
    eff.defInvOverride = invVal;
    parts.push(`${invVal}++ Retter`);
  }

  // General Feel No Pain (exclude mortal-wound-only / psychic-only FNP!)
  const fnpMatch = low.match(/feel no pain\s+([2-6])\+/);
  if (fnpMatch && !/against mortal wounds|against psychic/.test(low)) {
    const fnpVal = Number(fnpMatch[1]);
    eff.defFnpOverride = fnpVal;
    parts.push(`FNP ${fnpVal}+`);
  }

  // +1 to saving throws
  if (/\+1 to (armour )?saving throws|add 1 to saving throws/.test(low)) {
    eff.defSaveMod = 1;
    parts.push('+1 Save');
  }

  // Extra Wounds (e.g. Storm Shield / Relic Shield: "This model has +1 W.")
  const extraWMatch = low.match(
    /(?:this model|the bearer|models in this unit|this unit)\s+(?:has|have)\s+\+(\d+)\s*w\b|add\s+(\d+)\s+to\s+the\s+(?:bearer['’]s|model['’]s)\s+w(?:ounds)?\b/
  );
  if (extraWMatch) {
    const val = Number(extraWMatch[1] || extraWMatch[2]);
    if (val >= 1 && val <= 6) {
      eff.defExtraWounds = val;
      parts.push(`+${val} W`);
    }
  }

  // ----- OFFENSIVE EFFECTS -----
  const isOffensiveSelf =
    /(?:this unit['’]s|this model['’]s|that unit['’]s|the bearer['’]s)\s+(?:ranged |melee )?attacks|makes? (?:a |an )?(?:ranged |melee )?attack/.test(
      low
    );

  if (isOffensiveSelf) {
    if (/\+1 to hit|\+1 to the hit|add 1 to (the )?hit/.test(low)) {
      eff.hitMod = 1;
      parts.push('+1 Hit');
    }
    if (/\+1 to wound|\+1 to the wound|add 1 to (the )?wound/.test(low)) {
      eff.woundMod = 1;
      parts.push('+1 Wound');
    }
    if (/\+1 ap\b|improve the ap|improve the armour penetration/.test(low)) {
      eff.apMod = 1;
      parts.push('+1 AP');
    }
    const extraAMatch = low.match(/\+(\d+)\s*a\b|add (\d+) to the a\b/);
    if (extraAMatch) {
      const val = Number(extraAMatch[1] || extraAMatch[2]);
      if (val >= 1 && val <= 6) {
        eff.extraAttacks = val;
        parts.push(`+${val} A`);
      }
    }
    const extraSMatch = low.match(/\+(\d+)\s*s\b|add (\d+) to the s\b/);
    if (extraSMatch) {
      const val = Number(extraSMatch[1] || extraSMatch[2]);
      if (val >= 1 && val <= 6) {
        eff.extraStrength = val;
        parts.push(`+${val} S`);
      }
    }
    const extraDMatch = low.match(/\+(\d+)\s*d\b|add (\d+) to the d\b/);
    if (extraDMatch) {
      const val = Number(extraDMatch[1] || extraDMatch[2]);
      if (val >= 1 && val <= 3) {
        eff.dmgMod = val;
        parts.push(`+${val} D`);
      }
    }

    // Rerolls
    if (/re-?roll (a )?hit rolls? of 1|re-?roll 1s to hit/.test(low)) {
      eff.rerollHits = 'ones';
      parts.push('Hit-RR 1er');
    } else if (/re-?roll (the )?hit rolls?/.test(low) && !/cannot re-?roll/.test(low)) {
      eff.rerollHits = 'fails';
      parts.push('Hit-RR alle');
    }

    if (/re-?roll (a )?wound rolls? of 1|re-?roll 1s to wound/.test(low)) {
      eff.rerollWounds = 'ones';
      parts.push('Wound-RR 1er');
    } else if (/re-?roll (the )?wound rolls?/.test(low) && !/cannot re-?roll/.test(low)) {
      eff.rerollWounds = 'fails';
      parts.push('Wound-RR alle');
    }

    // Granted weapon keywords
    if (/\[lethal hits[^\]]*\]/.test(low) || /\bhave lethal hits\b/.test(low)) {
      eff.addLethal = true;
      parts.push('Lethal Hits');
    }
    const susMatch = low.match(/\[sustained hits\s+(\d+)[^\]]*\]|sustained hits\s+(\d+)/);
    if (susMatch) {
      const val = Number(susMatch[1] || susMatch[2]);
      if (val >= 1 && val <= 3) {
        eff.addSustained = val;
        parts.push(`Sustained ${val}`);
      }
    }
    if (/\[devastating wounds[^\]]*\]/.test(low)) {
      eff.addDev = true;
      parts.push('Dev. Wounds');
    }
    if (/\[twin-linked[^\]]*\]/.test(low)) {
      eff.addTwinLinked = true;
      parts.push('Twin-Linked');
    }
    if (/\[ignores cover[^\]]*\]/.test(low)) {
      eff.ignoresCover = true;
      parts.push('Ignores Cover');
    }
    if (/\[lance[^\]]*\]/.test(low)) {
      eff.addLance = true;
      parts.push('Lance (bei Charge)');
    }
  }

  if (parts.length === 0) return null;

  const phaseTag = phase === 'ranged' ? ' (Fernk.)' : phase === 'melee' ? ' (Nahk.)' : '';
  const condTag =
    targetCond === 'non_monster_vehicle'
      ? ' [Nicht-Fzg/Mon]'
      : targetCond === 'monster_vehicle'
      ? ' [Fzg/Mon]'
      : targetCond === 'infantry'
      ? ' [Infantry]'
      : targetsCharacter
      ? ' [gg. Character]'
      : targetsFly
      ? ' [gg. Fly]'
      : targetsTitanic
      ? ' [gg. Titanic]'
      : '';
  eff.summary = `${parts.join(' · ')}${phaseTag}${condTag}`;
  return eff;
}

export function rebuildWahapediaFromRaw(
  snapshotName: string,
  sourceLabel = 'wahapedia-rebuild'
): {
  snapshot: string;
  factions: number;
  datasheets: number;
  weapons: number;
  parseIssues: number;
  issueRatePct: number;
} {
  const safeSnap = sanitizeSnapshotName(snapshotName);
  const snapDir = resolveConfinedPath(RAW_WAHA_DIR, safeSnap);
  if (!fs.existsSync(snapDir)) {
    throw new Error(`Kein Rohdaten-Ordner für Snapshot "${safeSnap}" gefunden.`);
  }

  const readCsv = (name: string) => {
    const f = resolveConfinedPath(snapDir, name);
    return fs.existsSync(f) ? parsePipeCsv(fs.readFileSync(f, 'utf8')) : [];
  };

  const factionsRows = readCsv('Factions.csv');
  const sourceRows = readCsv('Source.csv');
  const dsRowsRaw = readCsv('Datasheets.csv');
  const modelRows = readCsv('Datasheets_models.csv');
  const wargearRows = readCsv('Datasheets_wargear.csv');
  const costRows = readCsv('Datasheets_models_cost.csv');
  const kwRows = readCsv('Datasheets_keywords.csv');
  const abRows = readCsv('Datasheets_abilities.csv');
  const coreAbRows = readCsv('Abilities.csv');
  const leaderRows = readCsv('Datasheets_leader.csv');
  const detRows = readCsv('Detachments.csv');
  const stratRows = readCsv('Stratagems.csv');
  const detAbRows = readCsv('Detachment_abilities.csv');
  const enhRows = readCsv('Enhancements.csv');

  const coreAbilityNames = new Map<string, string>();
  for (const ca of coreAbRows) {
    if (ca.id && ca.name) coreAbilityNames.set(ca.id, ca.name);
  }

  // Exclude Warhammer Legends sources & virtual placeholder datasheets (Matched Play only)
  const legendSourceIds = new Set(
    sourceRows.filter((s) => /legends/i.test(s.name || '')).map((s) => s.id)
  );
  const dsRows = dsRowsRaw.filter((d) => {
    if (!d.id || !d.name) return false;
    if (String(d.virtual || '').toLowerCase() === 'true') return false;
    if (d.source_id && legendSourceIds.has(d.source_id)) return false;
    return true;
  });
  const allowedDsIds = new Set(dsRows.map((d) => d.id));

  const db = getDb();
  const issues: Array<{
    snapshot: string;
    kind: string;
    datasheet_id: string;
    line: string;
    sub: string;
    detail: string;
  }> = [];

  let weaponsCount = 0;

  const tx = db.transaction(() => {
    // Wipe previous records for this snapshot (idempotent rebuild!)
    for (const tbl of [
      'factions',
      'datasheets',
      'models',
      'weapons',
      'weapon_kw',
      'costs',
      'wargear_costs',
      'keywords',
      'abilities',
      'datasheet_leaders',
      'detachments',
      'buff_rules',
      'parse_issues',
    ]) {
      db.prepare(`DELETE FROM ${tbl} WHERE snapshot = ?`).run(safeSnap);
    }

    db.prepare(
      `INSERT OR REPLACE INTO snapshots_meta (snapshot, source, is_demo, imported_at) VALUES (?, ?, 0, ?)`
    ).run(safeSnap, sourceLabel, new Date().toISOString());

    // Remove demo snapshots automatically once real Wahapedia data is imported
    purgeDemoSnapshots(db);

    const insFaction = db.prepare(`INSERT OR REPLACE INTO factions (snapshot, id, name) VALUES (?, ?, ?)`);
    for (const r of factionsRows) {
      if (r.id && r.name) insFaction.run(safeSnap, r.id, r.name);
    }

    const insDet = db.prepare(
      `INSERT OR REPLACE INTO detachments (snapshot, id, faction_id, name, type, force_disposition) VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const r of detRows) {
      if (r.id && r.name) {
        insDet.run(
          safeSnap,
          r.id,
          r.faction_id || '',
          r.name,
          r.type || '',
          r.force_disposition || ''
        );
      }
    }

    const insDs = db.prepare(
      `INSERT OR REPLACE INTO datasheets (snapshot, id, name, faction_id, role, virtual, link) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of dsRows) {
      if (r.id && r.name) {
        insDs.run(
          safeSnap,
          r.id,
          r.name,
          r.faction_id || '',
          r.role || 'Other',
          r.virtual || '',
          r.link || ''
        );
      }
    }

    const insModel = db.prepare(
      `INSERT INTO models (snapshot, datasheet_id, line, model, m, t, sv, inv, inv_ranged, inv_melee, inv_conditional, w, ld, oc, base_size)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of modelRows) {
      if (!allowedDsIds.has(r.datasheet_id)) continue;
      const mVal = parsePlusNumber(r.M) ?? 6;
      const tVal = parsePlusNumber(r.T) ?? 4;
      const svVal = parsePlusNumber(r.Sv) ?? 4;
      const invSpec = parseInvulnSpec(r.inv_sv, r.inv_sv_descr);
      const wVal = parsePlusNumber(r.W) ?? 1;
      const ldVal = parsePlusNumber(r.Ld) ?? 7;
      const ocVal = parsePlusNumber(r.OC) ?? 1;
      insModel.run(
        safeSnap,
        r.datasheet_id,
        r.line || '1',
        r.name || 'Model',
        mVal,
        tVal,
        svVal,
        invSpec.inv,
        invSpec.inv_ranged,
        invSpec.inv_melee,
        invSpec.inv_conditional ? 1 : 0,
        wVal,
        ldVal,
        ocVal,
        r.base_size || ''
      );
    }

    const insWeapon = db.prepare(
      `INSERT INTO weapons (snapshot, datasheet_id, line, line_in_wargear, name, melee, range_in, bs_ws, s, ap, a_mean, a_min, a_max, a_dist, a_raw, d_mean, d_min, d_max, d_dist, d_raw)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insWkw = db.prepare(
      `INSERT INTO weapon_kw (snapshot, datasheet_id, line, line_in_wargear, kw, arg, num) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    for (const r of wargearRows) {
      if (!r.datasheet_id || !r.name || !allowedDsIds.has(r.datasheet_id)) continue;
      const rangeStr = (r.range || '').toLowerCase();
      const melee = rangeStr.includes('melee') ? 1 : 0;
      const rangeIn = melee ? 0 : parsePlusNumber(r.range) ?? 0;
      const bsWs = r.BS_WS && r.BS_WS.toUpperCase() !== 'N/A' ? parsePlusNumber(r.BS_WS) : null;
      const sVal = parsePlusNumber(r.S) ?? 4;
      const apVal = Math.abs(parsePlusNumber(r.AP) ?? 0);

      const aParsed = parseDiceExpr(r.A || '1');
      const dParsed = parseDiceExpr(r.D || '1');

      if (!aParsed.valid) {
        issues.push({
          snapshot: safeSnap,
          kind: 'attacks_parse',
          datasheet_id: r.datasheet_id,
          line: r.line || '1',
          sub: r.line_in_wargear || '1',
          detail: `Attacken-Ausdruck nicht geparst: "${r.A}"`,
        });
      }
      if (!dParsed.valid) {
        issues.push({
          snapshot: safeSnap,
          kind: 'damage_parse',
          datasheet_id: r.datasheet_id,
          line: r.line || '1',
          sub: r.line_in_wargear || '1',
          detail: `Schadens-Ausdruck nicht geparst: "${r.D}"`,
        });
      }

      insWeapon.run(
        safeSnap,
        r.datasheet_id,
        r.line || '1',
        r.line_in_wargear || '1',
        r.name,
        melee,
        rangeIn,
        bsWs,
        sVal,
        apVal,
        aParsed.mean,
        aParsed.min,
        aParsed.max,
        JSON.stringify(aParsed.dist),
        r.A || '1',
        dParsed.mean,
        dParsed.min,
        dParsed.max,
        JSON.stringify(dParsed.dist),
        r.D || '1'
      );
      weaponsCount += 1;

      const kws = parseWeaponKeywords(
        r.description || '',
        safeSnap,
        r.datasheet_id,
        r.line || '1',
        r.line_in_wargear || '1',
        issues
      );
      for (const wk of kws) {
        insWkw.run(
          safeSnap,
          r.datasheet_id,
          r.line || '1',
          r.line_in_wargear || '1',
          wk.kw,
          wk.arg,
          wk.num
        );
      }
    }

    const insCost = db.prepare(
      `INSERT INTO costs (snapshot, datasheet_id, line, description, models, pts) VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insWargearCost = db.prepare(
      `INSERT OR REPLACE INTO wargear_costs (snapshot, datasheet_id, name, pts) VALUES (?, ?, ?, ?)`
    );
    // Filter out 11th Ed section headers (empty/0 cost) and duplicate-unit surcharge sections (2nd+/3rd+/4th+ unit costs),
    // while capturing 11th Ed wargear upgrade costs ("per <WeaponName> | <pts>").
    const unitSizesByDs = new Map<string, number[]>();
    const seenCostByDs = new Set<string>();
    const inSurchargeByDs = new Map<string, boolean>();
    const pricedWargearByDs = new Map<string, Set<string>>();

    for (const r of costRows) {
      if (!r.datasheet_id || !allowedDsIds.has(r.datasheet_id)) continue;
      const desc = stripHtml(r.description || '');
      const upperDesc = desc.toUpperCase();
      const pts = parsePlusNumber(r.cost) ?? 0;

      if (pts <= 0) {
        if (
          /YOUR\s+(2ND|3RD|4TH)\+/.test(upperDesc) ||
          upperDesc.includes('WARGEAR OPTIONS') ||
          upperDesc.includes('ASSIGNED AGENT')
        ) {
          inSurchargeByDs.set(r.datasheet_id, true);
        } else if (/YOUR\s+(UNIT|1ST)/.test(upperDesc)) {
          inSurchargeByDs.set(r.datasheet_id, false);
        }
        continue;
      }

      if (/^per\s+/i.test(desc)) {
        const wgName = desc.replace(/^per\s+/i, '').trim();
        if (wgName && pts > 0) {
          insWargearCost.run(safeSnap, r.datasheet_id, wgName, pts);
          const set = pricedWargearByDs.get(r.datasheet_id) ?? new Set<string>();
          set.add(wgName.toLowerCase());
          pricedWargearByDs.set(r.datasheet_id, set);
        }
        continue;
      }
      if (inSurchargeByDs.get(r.datasheet_id)) continue;

      const modelsMatch = desc.match(/(\d+)\s*model/i);
      const models = modelsMatch ? Number(modelsMatch[1]) : 1;
      const dedupeKey = `${r.datasheet_id}:${models}`;
      if (seenCostByDs.has(dedupeKey)) continue;
      seenCostByDs.add(dedupeKey);

      const sizes = unitSizesByDs.get(r.datasheet_id) ?? [];
      sizes.push(models);
      unitSizesByDs.set(r.datasheet_id, sizes);

      insCost.run(safeSnap, r.datasheet_id, r.line || '1', desc, models, pts);
    }

    // Derive structured default loadouts from Datasheets.csv -> loadout column (NO rule text stored!)
    // Generated for EVERY valid unit size (e.g. 3 Mod & 6 Mod Aggressors, 5 Mod & 10 Mod Intercessors).
    const weaponsByDs = new Map<
      string,
      Array<{ line: string; sub: string; name: string; norm: string; melee: number }>
    >();
    const normWep = (s: string) =>
      s
        .toLowerCase()
        .replace(/['’`]/g, '')
        .replace(/[–—\u2011]/g, '-')
        .replace(/[^a-z0-9\s-]/g, ' ')
        .replace(/\s*-\s*/g, ' - ')
        .replace(/\s+/g, ' ')
        .trim();

    for (const r of wargearRows) {
      if (!r.datasheet_id || !r.name || !allowedDsIds.has(r.datasheet_id)) continue;
      const arr = weaponsByDs.get(r.datasheet_id) ?? [];
      const melee = (r.range || '').toLowerCase().includes('melee') ? 1 : 0;
      arr.push({
        line: r.line || '1',
        sub: r.line_in_wargear || '1',
        name: r.name,
        norm: normWep(r.name),
        melee,
      });
      weaponsByDs.set(r.datasheet_id, arr);
    }

    // Refresh auto-derived standard loadouts (never touch 'manual' or 'list-derived')
    db.prepare(`DELETE FROM unit_loadouts WHERE source = '40kdc'`).run();
    const insLoadout = db.prepare(
      `INSERT INTO unit_loadouts (datasheet_id, unit_size, weapon_line, weapon_line_in_wargear, count, source)
       VALUES (?, ?, ?, ?, ?, '40kdc')`
    );

    for (const ds of dsRows) {
      if (!ds.id || !ds.loadout) continue;
      const dsWeapons = weaponsByDs.get(ds.id);
      if (!dsWeapons || dsWeapons.length === 0) continue;

      const sizes = unitSizesByDs.get(ds.id) ?? [1];
      const cleanLoadout = stripHtml(ds.loadout);
      const clauses = cleanLoadout
        .split(/\.\s+|\n+/)
        .map((c) => c.trim())
        .filter(Boolean);

      // Count specific single-model leader clauses (e.g. "The Knight Master is equipped with:")
      const singleModelClauseCount = clauses.filter((cl) => {
        const ci = cl.indexOf(':');
        if (ci < 0) return false;
        const p = cl.slice(0, ci).toLowerCase().trim();
        return (
          !p.includes('every ') &&
          !p.includes('each ') &&
          !p.includes('this model') &&
          !/^\d+\s+/.test(p)
        );
      }).length;

      for (const unitSize of sizes) {
        const countMap = new Map<string, { line: string; sub: string; count: number }>();

        for (const clause of clauses) {
          const colonIdx = clause.indexOf(':');
          if (colonIdx < 0) continue;
          const prefix = clause.slice(0, colonIdx).toLowerCase().trim();
          const itemsStr = clause.slice(colonIdx + 1).replace(/\.$/, '').trim();
          if (!itemsStr) continue;

          let multiplier = 1;
          if (prefix.includes('every model')) {
            multiplier = unitSize;
          } else if (prefix.includes('this model')) {
            multiplier = 1;
          } else if (/^\d+\s+/.test(prefix)) {
            const m = prefix.match(/^(\d+)/);
            multiplier = m ? Number(m[1]) : 1;
          } else if (prefix.includes('every ') || prefix.includes('each ')) {
            multiplier =
              unitSize > 1 ? Math.max(1, unitSize - Math.min(unitSize - 1, singleModelClauseCount)) : 1;
          }

          const items = itemsStr
            .split(/[;,]/)
            .map((x) => x.trim())
            .filter(Boolean);

          for (const item of items) {
            const m = item.match(/^(\d+)\s+(.+)$/);
            const perModelCount = m ? Number(m[1]) : 1;
            const rawWepName = (m ? m[2] : item)
              .replace(/^(?:a|an)\s+/i, '')
              .replace(/\.$/, '')
              .trim();
            const targetNorm = normWep(rawWepName);
            if (!targetNorm) continue;
            const singularNorm = targetNorm.endsWith('s') ? targetNorm.slice(0, -1) : targetNorm;

            // Match exact weapon name or base name before " - " (avoid double-counting Strike+Sweep profiles)
            const matches = dsWeapons.filter(
              (w) =>
                w.norm === targetNorm ||
                w.norm === singularNorm ||
                w.norm.startsWith(`${targetNorm} - `) ||
                w.norm.startsWith(`${singularNorm} - `)
            );

            if (matches.length === 0) continue;

            // Keep at most one profile per melee/ranged type for multi-profile weapons.
            // Prefer Ranged over Close Quarters (Close Quarters omits Blast!), Strike over Sweep,
            // Standard over Supercharge, High Intensity over Low Intensity, otherwise lowest sub.
            const profilePriority = (w: typeof matches[number]): number => {
              if (/-\s*close[\s-]*quarters/.test(w.norm)) return 0;
              if (/-\s*ranged$/.test(w.norm)) return 100;
              if (w.melee === 1 && /-\s*strike$/.test(w.norm)) return 95;
              if (w.melee === 1 && /-\s*sweep$/.test(w.norm)) return 40;
              if (/-\s*standard$/.test(w.norm)) return 90;
              if (/-\s*high intensity$/.test(w.norm)) return 90;
              if (/-\s*supercharge$/.test(w.norm)) return 45;
              if (/-\s*low intensity$/.test(w.norm)) return 45;
              return w.sub === '1' ? 60 : 50;
            };

            const chosenByMode = new Map<number, typeof matches[number]>();
            for (const w of matches) {
              const existing = chosenByMode.get(w.melee);
              if (!existing || profilePriority(w) > profilePriority(existing)) {
                chosenByMode.set(w.melee, w);
              }
            }

            for (const w of chosenByMode.values()) {
              const key = `${w.line}:${w.sub}`;
              const cur = countMap.get(key);
              const add = perModelCount * multiplier;
              countMap.set(key, {
                line: w.line,
                sub: w.sub,
                count: (cur?.count ?? 0) + add,
              });
            }
          }
        }

        for (const entry of countMap.values()) {
          if (entry.count > 0) {
            insLoadout.run(ds.id, unitSize, entry.line, entry.sub, entry.count);
          }
        }
      }
    }

    const insKw = db.prepare(
      `INSERT INTO keywords (snapshot, datasheet_id, keyword, model, is_faction_keyword) VALUES (?, ?, ?, ?, ?)`
    );
    for (const r of kwRows) {
      if (r.datasheet_id && r.keyword && allowedDsIds.has(r.datasheet_id)) {
        insKw.run(
          safeSnap,
          r.datasheet_id,
          r.keyword,
          r.model || '',
          r.is_faction_keyword || 'false'
        );
      }
    }

    // Store ONLY ability names, types, parameters & structured numeric effects — NEVER rule text!
    const insAb = db.prepare(
      `INSERT INTO abilities (snapshot, datasheet_id, line, model, name, type, parameter, effect_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const seenCoreByDs = new Set<string>();
    for (const r of abRows) {
      if (!r.datasheet_id || !allowedDsIds.has(r.datasheet_id)) continue;
      const abType = (r.type || '').trim();
      let abName = (r.name || '').trim();
      if (!abName && r.ability_id) {
        abName = coreAbilityNames.get(r.ability_id) || '';
      }
      if (!abName) continue;
      if (abType === 'Core' || abType === 'Faction') {
        const dedupeKey = `${r.datasheet_id}|${abType}|${abName}|${r.parameter || ''}`;
        if (seenCoreByDs.has(dedupeKey)) continue;
        seenCoreByDs.add(dedupeKey);
      }

      const effect = extractAbilityEffect(abName, r.description || '', abType, r.parameter || '');
      if (
        effect &&
        abType === 'Wargear' &&
        effect.timing === 'always' &&
        pricedWargearByDs.get(r.datasheet_id)?.has(abName.toLowerCase())
      ) {
        effect.timing = 'conditional';
      }
      insAb.run(
        safeSnap,
        r.datasheet_id,
        r.line || '1',
        r.model || '',
        abName,
        abType,
        r.parameter || '',
        effect ? JSON.stringify(effect) : ''
      );
    }

    // Store official Leader -> Attached Bodyguard mappings from Datasheets_leader.csv
    const insLeader = db.prepare(
      `INSERT OR IGNORE INTO datasheet_leaders (snapshot, leader_id, attached_id) VALUES (?, ?, ?)`
    );
    for (const r of leaderRows) {
      const lid = (r.leader_id || '').trim();
      const aid = (r.attached_id || '').trim();
      if (lid && aid && allowedDsIds.has(lid) && allowedDsIds.has(aid)) {
        insLeader.run(safeSnap, lid, aid);
      }
    }

    const insIssue = db.prepare(
      `INSERT INTO parse_issues (snapshot, kind, datasheet_id, line, sub, detail) VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const iss of issues) {
      insIssue.run(iss.snapshot, iss.kind, iss.datasheet_id, iss.line, iss.sub, iss.detail);
    }

    // Parse & store structured buff rules (Stratagems, Detachment Rules, Enhancements, Faction Rules)
    // Strictly copyright-safe: stores ONLY normalized mechanical structures, NEVER raw prose!
    const snapshotKeywords = kwRows.map((k) => k.keyword || '').filter(Boolean);
    const parsedBuffRules: StructuredBuffRule[] = [
      ...parseStratagemRows(stratRows, safeSnap, snapshotKeywords),
      ...parseDetachmentAbilityRows(detAbRows, safeSnap, snapshotKeywords),
      ...parseEnhancementRows(enhRows, safeSnap, snapshotKeywords),
      ...parseFactionAbilityRows(coreAbRows, safeSnap, snapshotKeywords),
    ];
    insertBuffRulesIntoDb(db, parsedBuffRules);
  });

  tx();

  return {
    snapshot: safeSnap,
    factions: factionsRows.length,
    datasheets: dsRows.length,
    weapons: weaponsCount,
    parseIssues: issues.length,
    issueRatePct: weaponsCount > 0 ? (issues.length / weaponsCount) * 100 : 0,
  };
}

export async function fetchWahapediaLive(editionPath = 'wh40k11ed'): Promise<{
  snapshot: string;
  factions: number;
  datasheets: number;
  weapons: number;
  parseIssues: number;
  issueRatePct: number;
}> {
  const safeEdition = editionPath.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeEdition) throw new Error('Ungültiger Wahapedia-Editions-Pfad.');

  const fileList = [
    'Last_update.csv',
    'Source.csv',
    'Factions.csv',
    'Datasheets.csv',
    'Datasheets_models.csv',
    'Datasheets_wargear.csv',
    'Datasheets_models_cost.csv',
    'Datasheets_keywords.csv',
    'Datasheets_abilities.csv',
    'Datasheets_leader.csv',
    'Abilities.csv',
    'Detachments.csv',
    'Stratagems.csv',
    'Detachment_abilities.csv',
    'Enhancements.csv',
  ];
  const optionalFiles = new Set([
    'Datasheets_leader.csv',
    'Abilities.csv',
    'Stratagems.csv',
    'Detachment_abilities.csv',
    'Enhancements.csv',
  ]);

  const downloaded: Record<string, string> = {};
  for (const file of fileList) {
    const url = new URL(`https://${ALLOWED_WAHA_HOST}/${safeEdition}/${file}`);
    if (url.hostname !== ALLOWED_WAHA_HOST) {
      throw new Error('Host nicht erlaubt.');
    }
    const resp = await fetch(url.toString(), {
      headers: {
        'User-Agent': process.env.HERALD_USER_AGENT || '40k-Meta-Mathhammer-Analyzer/1.0',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) {
      if (optionalFiles.has(file)) continue;
      throw new Error(
        `Wahapedia-Download fehlgeschlagen (${file}: HTTP ${resp.status}). Nutze den manuellen CSV-Upload als Ausweichweg.`
      );
    }
    downloaded[file] = await resp.text();
  }

  return ingestWahapediaFiles(downloaded, undefined, `wahapedia-live (${safeEdition})`);
}

function insertBuffRulesIntoDb(db: ReturnType<typeof getDb>, rules: StructuredBuffRule[]): void {
  const ins = db.prepare(
    `INSERT OR REPLACE INTO buff_rules (
      snapshot, id, source_type, faction_id, detachment, detachment_id, name,
      cost_label, cp_cost, pts_cost, category, buff_summary, buff_bullets_json,
      phase, timing, unit_restriction_json, target_restriction, other_conditions_json, math_buffs_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const r of rules) {
    ins.run(
      r.snapshot,
      r.id,
      r.sourceType,
      r.faction_id,
      r.detachment,
      r.detachment_id,
      r.name,
      r.costLabel,
      r.cpCost,
      r.ptsCost,
      r.category,
      r.buffSummary,
      JSON.stringify(r.buffBullets),
      r.phase,
      r.timing,
      JSON.stringify(r.unitRestriction),
      r.targetRestriction,
      JSON.stringify(r.otherConditions),
      r.mathBuffs ? JSON.stringify(r.mathBuffs) : ''
    );
  }
}

export async function syncBuffRulesLive(
  snapshotName?: string,
  editionPath = 'wh40k11ed'
): Promise<{
  snapshot: string;
  stratagems: number;
  detachments: number;
  enhancements: number;
  factions: number;
  total: number;
}> {
  const safeEdition = editionPath.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeEdition) throw new Error('Ungültiger Wahapedia-Editions-Pfad.');

  const db = getDb();
  let targetSnap = snapshotName?.trim() || '';
  if (!targetSnap) {
    const row = db
      .prepare(`SELECT snapshot FROM snapshots_meta ORDER BY is_demo ASC, imported_at DESC LIMIT 1`)
      .get() as { snapshot: string } | undefined;
    targetSnap = row?.snapshot || new Date().toISOString().slice(0, 10);
  }
  const safeSnap = sanitizeSnapshotName(targetSnap);
  ensureDataDirs();
  const snapDir = resolveConfinedPath(RAW_WAHA_DIR, safeSnap);
  fs.mkdirSync(snapDir, { recursive: true });

  const buffFiles = [
    'Stratagems.csv',
    'Detachment_abilities.csv',
    'Enhancements.csv',
    'Abilities.csv',
  ];

  for (const file of buffFiles) {
    const url = new URL(`https://${ALLOWED_WAHA_HOST}/${safeEdition}/${file}`);
    if (url.hostname !== ALLOWED_WAHA_HOST) {
      throw new Error('Host nicht erlaubt.');
    }
    const resp = await fetch(url.toString(), {
      headers: {
        'User-Agent': process.env.HERALD_USER_AGENT || '40k-Meta-Mathhammer-Analyzer/1.0',
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!resp.ok) {
      throw new Error(`Wahapedia-Download fehlgeschlagen (${file}: HTTP ${resp.status}).`);
    }
    const text = await resp.text();
    fs.writeFileSync(resolveConfinedPath(snapDir, file), text, 'utf8');
  }

  const readCsv = (name: string) => {
    const f = resolveConfinedPath(snapDir, name);
    return fs.existsSync(f) ? parsePipeCsv(fs.readFileSync(f, 'utf8')) : [];
  };

  const kwRows = db
    .prepare(`SELECT DISTINCT keyword FROM keywords WHERE snapshot = ?`)
    .all(safeSnap) as Array<{ keyword: string }>;
  const snapshotKeywords = kwRows.map((k) => k.keyword).filter(Boolean);

  const stratRules = parseStratagemRows(readCsv('Stratagems.csv'), safeSnap, snapshotKeywords);
  const detRules = parseDetachmentAbilityRows(
    readCsv('Detachment_abilities.csv'),
    safeSnap,
    snapshotKeywords
  );
  const enhRules = parseEnhancementRows(readCsv('Enhancements.csv'), safeSnap, snapshotKeywords);
  const facRules = parseFactionAbilityRows(readCsv('Abilities.csv'), safeSnap, snapshotKeywords);
  const allRules = [...stratRules, ...detRules, ...enhRules, ...facRules];

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM buff_rules WHERE snapshot = ?`).run(safeSnap);
    insertBuffRulesIntoDb(db, allRules);
  });
  tx();

  return {
    snapshot: safeSnap,
    stratagems: stratRules.length,
    detachments: detRules.length,
    enhancements: enhRules.length,
    factions: facRules.length,
    total: allRules.length,
  };
}

// =============================================================================
// 2. TABLETOP HERALD ADAPTER (Rate-Limited 2s, Strict Privacy Scrubbing,
//    Rounds + Authenticated Army Lists with Resumable Raw Cache)
// =============================================================================

let lastHeraldRequestAt = 0;

async function waitForHeraldSlot(): Promise<void> {
  const now = Date.now();
  const waitMs = Math.max(0, 2000 - (now - lastHeraldRequestAt));
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
  lastHeraldRequestAt = Date.now();
}

function getHeraldUserAgent(): string {
  return process.env.HERALD_USER_AGENT || '40k-Meta-Mathhammer-Analyzer/1.0 (private)';
}

async function heraldRateLimitedFetchRaw(
  endpointPath: string,
  token?: string
): Promise<{ status: number; contentType: string; text: string; json: unknown | null }> {
  await waitForHeraldSlot();

  const url = new URL(`https://${ALLOWED_HERALD_HOST}${endpointPath}`);
  if (url.hostname !== ALLOWED_HERALD_HOST) {
    throw new Error('Ungültiger Herald-Zielhost.');
  }

  const headers: Record<string, string> = {
    'User-Agent': getHeraldUserAgent(),
    Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const resp = await fetch(url.toString(), {
    headers,
    signal: AbortSignal.timeout(15000),
  });

  // Spec 5.2: Bei 401, 403 oder 429 sofort abbrechen, nicht wiederholen!
  if (resp.status === 401 || resp.status === 403 || resp.status === 429) {
    throw new Error(
      `Tabletop Herald HTTP ${resp.status} – Lauf gemäß Fairness-Regeln sofort abgebrochen (kein Retry).`
    );
  }
  if (!resp.ok) {
    throw new Error(`Tabletop Herald Anfrage fehlgeschlagen (HTTP ${resp.status}).`);
  }

  const contentType = resp.headers.get('content-type') || '';
  const text = await resp.text();
  let json: unknown | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: resp.status, contentType, text, json };
}

async function heraldRateLimitedFetch(endpointPath: string, token?: string): Promise<unknown> {
  const res = await heraldRateLimitedFetchRaw(endpointPath, token);
  if (res.json === null) {
    throw new Error('Tabletop Herald Antwort war kein gültiges JSON.');
  }
  return res.json;
}

/**
 * Authenticates against Tabletop Herald (/v1/auth/signin) using server-side env vars.
 * Credentials and JWT never leave server memory and are never logged.
 */
async function heraldSignIn(): Promise<{ token: string; tokenField: string }> {
  const user = (process.env.HERALD_USER || '').trim();
  const pass = (process.env.HERALD_PASS || '').trim();
  if (!user || !pass) {
    throw new Error('HERALD_USER oder HERALD_PASS ist serverseitig nicht gesetzt.');
  }

  const tryPayload = async (bodyObj: Record<string, string>) => {
    await waitForHeraldSlot();
    const url = new URL(`https://${ALLOWED_HERALD_HOST}/v1/auth/signin`);
    if (url.hostname !== ALLOWED_HERALD_HOST) {
      throw new Error('Ungültiger Herald-Zielhost.');
    }
    const resp = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': getHeraldUserAgent(),
      },
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(15000),
    });

    if (resp.status === 401 || resp.status === 403 || resp.status === 429) {
      throw new Error(
        `Tabletop Herald Login abgelehnt (HTTP ${resp.status}) – bitte HERALD_USER und HERALD_PASS in den Secrets prüfen (kein Retry).`
      );
    }
    return resp;
  };

  // Standard Spring Boot LoginRequest: { username, password } (or email fallback only on 400 validation error)
  let resp = await tryPayload({ username: user, password: pass });
  if (resp.status === 400) {
    resp = await tryPayload({ email: user, password: pass });
  }
  if (!resp.ok) {
    throw new Error(`Tabletop Herald Login fehlgeschlagen (HTTP ${resp.status}).`);
  }

  const authHeader = resp.headers.get('authorization') || '';
  const text = await resp.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = {};
  }

  for (const field of ['accessToken', 'token', 'jwt', 'idToken', 'bearerToken']) {
    const val = data[field];
    if (typeof val === 'string' && val.length > 10) {
      return { token: val.replace(/^Bearer\s+/i, ''), tokenField: field };
    }
  }
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return { token: authHeader.slice(7).trim(), tokenField: 'header:Authorization' };
  }

  throw new Error(
    `Tabletop Herald Login erfolgreich, aber kein JWT-Token in der Antwort gefunden (Felder: ${Object.keys(data).join(', ')}).`
  );
}

function hashHeraldPlayer(userId: string): string {
  const salt = process.env.PLAYER_HASH_SALT || 'local_private_salt_40k';
  return crypto.createHash('sha256').update(`${salt}:herald:${userId}`).digest('hex').slice(0, 20);
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Strips all PII / real names recursively BEFORE writing raw responses to disk.
 */
function scrubPiiRecursive(obj: unknown): unknown {
  if (Array.isArray(obj)) return obj.map(scrubPiiRecursive);
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    const piiKeys = new Set([
      'firstname',
      'lastname',
      'fullname',
      'nickname',
      'username',
      'displayname',
      'email',
      'playername',
      'realname',
      'clubname',
      'externaluserid',
    ]);
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (piiKeys.has(k.toLowerCase())) continue;
      if ((k === 'userId' || k === 'ownerId') && typeof v === 'string') {
        out.playerHash = hashHeraldPlayer(v);
        continue;
      }
      out[k] = scrubPiiRecursive(v);
    }
    return out;
  }
  return obj;
}

/**
 * Scrubs raw player UUIDs inside Herald round pairings (players[], playerScores, gameResults, etc.)
 * BEFORE writing rounds/round_<n>.json to disk.
 */
function scrubRoundPii(roundData: Record<string, unknown>): Record<string, unknown> {
  const remapUserIdDict = (dict: unknown): Record<string, unknown> => {
    if (!dict || typeof dict !== 'object' || Array.isArray(dict)) return {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(dict as Record<string, unknown>)) {
      const hashedKey = UUID_REGEX.test(k) ? hashHeraldPlayer(k) : hashHeraldPlayer(k);
      out[hashedKey] = scrubPiiRecursive(v);
    }
    return out;
  };

  const scrubbed = scrubPiiRecursive(roundData) as Record<string, unknown>;
  if (Array.isArray(roundData.pairings)) {
    scrubbed.pairings = (roundData.pairings as Array<Record<string, unknown>>).map((pairing) => {
      const pCopy = scrubPiiRecursive(pairing) as Record<string, unknown>;
      if (Array.isArray(pairing.players)) {
        pCopy.players = (pairing.players as unknown[]).map((entry) => {
          if (typeof entry === 'string') return hashHeraldPlayer(entry);
          if (entry && typeof entry === 'object') {
            const eObj = entry as Record<string, unknown>;
            if (typeof eObj.userId === 'string') return hashHeraldPlayer(eObj.userId);
            return scrubPiiRecursive(eObj);
          }
          return entry;
        });
      }
      if (pairing.playerScores) pCopy.playerScores = remapUserIdDict(pairing.playerScores);
      if (pairing.calculatedPlayerScores) {
        pCopy.calculatedPlayerScores = remapUserIdDict(pairing.calculatedPlayerScores);
      }
      if (pairing.gameResults) pCopy.gameResults = remapUserIdDict(pairing.gameResults);
      if (pairing.playerBonusPoints) {
        pCopy.playerBonusPoints = remapUserIdDict(pairing.playerBonusPoints);
      }
      if (pairing.playerPairingTags) {
        pCopy.playerPairingTags = remapUserIdDict(pairing.playerPairingTags);
      }
      if (pairing.participantPairingTags) {
        pCopy.participantPairingTags = remapUserIdDict(pairing.participantPairingTags);
      }
      return pCopy;
    });
  }
  return scrubbed;
}

/**
 * Extracts raw army list text from Herald's armyList API payload (JSON or plain text).
 */
function extractArmyListText(rawPayload: unknown): string {
  if (typeof rawPayload === 'string') return rawPayload.trim();
  if (!rawPayload || typeof rawPayload !== 'object') return '';
  const obj = rawPayload as Record<string, unknown>;
  for (const key of ['listText', 'armyList', 'content', 'text', 'list', 'rawText', 'armyListText', 'body', 'data']) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
    if (val && typeof val === 'object') {
      const nested = extractArmyListText(val);
      if (nested) return nested;
    }
  }
  return '';
}

export interface HeraldSyncStatus {
  running: boolean;
  cancelRequested: boolean;
  eventId: string;
  eventName: string;
  queueIndex: number;
  queueTotal: number;
  eventsCompleted: number;
  stage: 'idle' | 'auth' | 'metadata' | 'rounds' | 'lists' | 'rebuilding' | 'done' | 'cancelled' | 'error';
  message: string;
  current: number;
  total: number;
  playersImported: number;
  gamesImported: number;
  listsImported: number;
  listsDownloaded: number;
  listsCached: number;
  listsSkipped: number;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface HeraldSearchParams {
  startDate: string; // YYYY-MM-DD (default 2026-06-01 for 11th Edition)
  endDate: string; // YYYY-MM-DD
  minPlayers: number;
  minRounds: number;
  countryCode?: string; // '' or 'ALL' for all countries
  onlyConcluded?: boolean;
  excludeLeagues?: boolean;
  excludeTeamEvents?: boolean;
  maxPages?: number;
}

export interface HeraldTournamentSummary {
  tournamentId: string;
  name: string;
  startDate: string;
  endDate: string;
  country: string;
  city: string;
  players: number;
  rounds: number;
  concluded: boolean;
  gameSystemVersion: string;
  type: string;
  alreadyImported: boolean;
  existingListsCount: number;
  existingGamesCount: number;
}

const heraldSyncState: HeraldSyncStatus = {
  running: false,
  cancelRequested: false,
  eventId: '',
  eventName: '',
  queueIndex: 0,
  queueTotal: 0,
  eventsCompleted: 0,
  stage: 'idle',
  message: '',
  current: 0,
  total: 0,
  playersImported: 0,
  gamesImported: 0,
  listsImported: 0,
  listsDownloaded: 0,
  listsCached: 0,
  listsSkipped: 0,
  error: null,
  startedAt: null,
  finishedAt: null,
};

export function getHeraldSyncStatus(): HeraldSyncStatus {
  return { ...heraldSyncState };
}

export function cancelHeraldSync(): HeraldSyncStatus {
  if (heraldSyncState.running) {
    heraldSyncState.cancelRequested = true;
    heraldSyncState.message = 'Abbruch angefordert – schließe aktuellen Schritt sauber ab...';
  }
  return { ...heraldSyncState };
}

/**
 * Deletes a tournament event and all its associated participants, games, lists, list_units,
 * and (for Herald events) its raw archive folder under data/raw/herald/<sourceId>.
 */
export function deleteTournamentEvent(rawEventId: string): { deleted: boolean; eventId: string; rawRemoved: boolean } {
  const cleanId = rawEventId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanId) throw new Error('Ungültige Event-ID.');
  if (heraldSyncState.running) {
    throw new Error('Bitte zuerst den laufenden Herald-Sync stoppen.');
  }

  const db = getDb();
  const row = db
    .prepare(`SELECT id, source, source_id FROM events WHERE id = ? OR source_id = ? LIMIT 1`)
    .get(cleanId, cleanId) as { id: string; source: string; source_id: string } | undefined;

  const targetDbId = row?.id ?? cleanId;
  const sourceId = row?.source_id ?? cleanId.replace(/^herald_/, '');

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM list_units WHERE list_id IN (SELECT id FROM lists WHERE event_id = ?)`).run(targetDbId);
    db.prepare(`DELETE FROM list_attachments WHERE list_id IN (SELECT id FROM lists WHERE event_id = ?)`).run(targetDbId);
    db.prepare(`DELETE FROM lists WHERE event_id = ?`).run(targetDbId);
    db.prepare(`DELETE FROM games WHERE event_id = ?`).run(targetDbId);
    db.prepare(`DELETE FROM participants WHERE event_id = ?`).run(targetDbId);
    db.prepare(`DELETE FROM events WHERE id = ?`).run(targetDbId);
  });
  tx();

  let rawRemoved = false;
  if (!row || row.source === 'herald') {
    const safeSourceId = sourceId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (safeSourceId) {
      const rawDir = resolveConfinedPath(RAW_HERALD_DIR, safeSourceId);
      if (fs.existsSync(rawDir)) {
        fs.rmSync(rawDir, { recursive: true, force: true });
        rawRemoved = true;
      }
    }
  }

  return { deleted: Boolean(row) || rawRemoved, eventId: targetDbId, rawRemoved };
}

/**
 * Searches Tabletop Herald Warhammer 40k tournaments via /v2/search/tournamentsV2
 * with strict 2s rate-limiting and zero PII returned.
 */
export async function searchHeraldTournaments(
  params: HeraldSearchParams
): Promise<{
  tournaments: HeraldTournamentSummary[];
  scannedTotal: number;
  pagesFetched: number;
}> {
  if (heraldSyncState.running) {
    throw new Error('Es läuft bereits ein Herald-Sync. Bitte warten oder zuerst stoppen.');
  }

  const startMs = Date.parse(`${params.startDate || '2026-06-01'}T00:00:00Z`);
  const endMs = Date.parse(`${params.endDate || new Date().toISOString().slice(0, 10)}T23:59:59Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    throw new Error('Ungültiger Suchzeitraum (Von-/Bis-Datum prüfen).');
  }

  const minPlayers = Math.max(2, Math.min(500, Number(params.minPlayers) || 12));
  const minRounds = Math.max(1, Math.min(12, Number(params.minRounds) || 3));
  const onlyConcluded = params.onlyConcluded !== false;
  const excludeLeagues = params.excludeLeagues !== false;
  const excludeTeamEvents = params.excludeTeamEvents !== false;
  const maxPages = Math.max(1, Math.min(10, Number(params.maxPages) || 6));
  const country = (params.countryCode || '').trim().toUpperCase();
  const validCountry = /^[A-Z]{2}$/.test(country) ? country : '';

  const db = getDb();
  const existingEvents = db
    .prepare(
      `SELECT e.source_id,
              (SELECT COUNT(*) FROM lists l WHERE l.event_id = e.id) AS lists_cnt,
              (SELECT COUNT(*) FROM games g WHERE g.event_id = e.id) AS games_cnt
       FROM events e WHERE e.source = 'herald'`
    )
    .all() as Array<{ source_id: string; lists_cnt: number; games_cnt: number }>;
  const existingMap = new Map(existingEvents.map((e) => [e.source_id, e]));

  const results: HeraldTournamentSummary[] = [];
  const seenIds = new Set<string>();
  let scannedTotal = 0;
  let pagesFetched = 0;

  for (let page = 0; page < maxPages; page++) {
    const qs = new URLSearchParams({
      gameSystem: 'WARHAMMER_40000',
      startDateGte: String(startMs),
      startDateLt: String(endMs + 1000),
      pageSize: '50',
      pageNumber: String(page),
      order: 'DESCENDING',
    });
    if (excludeLeagues) qs.set('isLeague', 'false');
    if (validCountry) qs.set('countryCode', validCountry);

    const payload = await heraldRateLimitedFetch(`/v2/search/tournamentsV2?${qs.toString()}`);
    pagesFetched += 1;
    const batch = Array.isArray(payload)
      ? (payload as Array<Record<string, unknown>>)
      : Array.isArray((payload as Record<string, unknown>)?.content)
      ? ((payload as Record<string, unknown>).content as Array<Record<string, unknown>>)
      : [];

    scannedTotal += batch.length;

    for (const item of batch) {
      const tid = String(item.tournamentId || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (!tid || seenIds.has(tid)) continue;
      seenIds.add(tid);

      const concluded = Boolean(item.hasConcluded);
      if (onlyConcluded && !concluded) continue;
      if (excludeLeagues && Boolean(item.isLeague)) continue;

      const evType = String(item.type || 'CLASSIC');
      const isTeam = evType.toUpperCase().includes('TEAM') || Number(item.numberOfTeams || 0) > 0;
      if (excludeTeamEvents && isTeam) continue;

      const checkedIn = Number(
        item.numberOfCheckedInPlayers ?? item.numberOfApprovedPlayers ?? item.numberOfPlayers ?? 0
      );
      const rounds = Number(item.numberOfRounds ?? 0);
      if (checkedIn < minPlayers) continue;
      if (rounds < minRounds) continue;

      const loc = (item.location as Record<string, unknown> | null) ?? {};
      const itemCountry = String(loc.countryCode || '').toUpperCase() || '—';
      if (validCountry && itemCountry !== validCountry) continue;

      const existing = existingMap.get(tid);
      results.push({
        tournamentId: tid,
        name: String(item.tournamentName || item.name || tid),
        startDate: item.startDate ? new Date(Number(item.startDate)).toISOString().slice(0, 10) : '',
        endDate: item.endDate ? new Date(Number(item.endDate)).toISOString().slice(0, 10) : '',
        country: itemCountry,
        city: String(loc.city || ''),
        players: checkedIn,
        rounds,
        concluded,
        gameSystemVersion: String(item.gameSystemVersion || ''),
        type: evType,
        alreadyImported: Boolean(existing),
        existingListsCount: existing?.lists_cnt ?? 0,
        existingGamesCount: existing?.games_cnt ?? 0,
      });
    }

    if (batch.length < 50) break;
  }

  results.sort((a, b) => b.startDate.localeCompare(a.startDate) || b.players - a.players);
  return { tournaments: results, scannedTotal, pagesFetched };
}

/**
 * Safely tests Herald login using server-side secrets and optionally fetches 1 sample army list
 * to verify credentials & schema. Never returns credentials or tokens.
 */
export async function testHeraldLoginAndSampleList(rawEventId = ''): Promise<{
  ok: boolean;
  tokenField: string;
  sampleListFetched: boolean;
  sampleFormat?: string;
  sampleUnitsDetected?: number;
  samplePayloadKeys?: string[];
  message: string;
}> {
  if (heraldSyncState.running) {
    throw new Error('Es läuft bereits ein Herald-Sync. Bitte warten oder zuerst stoppen.');
  }
  const eventId = rawEventId.replace(/[^a-zA-Z0-9_-]/g, '');
  const { token, tokenField } = await heraldSignIn();

  if (!eventId) {
    return {
      ok: true,
      tokenField,
      sampleListFetched: false,
      message: 'Herald-Login erfolgreich! Zugangsdaten sind gültig.',
    };
  }

  // Try fetching 1 single player with an army list from the given event to verify list access
  const playersData = (await heraldRateLimitedFetch(
    `/v2/tournaments/${eventId}/players?pageSize=25&pageNumber=0`,
    token
  )) as Record<string, unknown>;
  const plist = Array.isArray(playersData)
    ? playersData
    : Array.isArray(playersData.content)
    ? playersData.content
    : Array.isArray(playersData.players)
    ? playersData.players
    : [];

  const candidate = (plist as Array<Record<string, unknown>>).find(
    (p) => typeof p.userId === 'string' && (p.hasSentArmyList || p.armyListId)
  );
  if (!candidate) {
    return {
      ok: true,
      tokenField,
      sampleListFetched: false,
      message: 'Herald-Login erfolgreich! In diesem Event wurden noch keine eingereichten Listen gefunden.',
    };
  }

  const roundMap = (candidate.armyListForRound as Record<string, unknown> | undefined) ?? {};
  const roundKey = Object.keys(roundMap)[0] || '1';
  const alRes = await heraldRateLimitedFetchRaw(
    `/v2/tournaments/${eventId}/players/${encodeURIComponent(String(candidate.userId))}/round/${encodeURIComponent(roundKey)}/armyList`,
    token
  );

  const rawPayload = alRes.json ?? alRes.text;
  const listText = extractArmyListText(rawPayload);
  const samplePayloadKeys =
    alRes.json && typeof alRes.json === 'object' && !Array.isArray(alRes.json)
      ? Object.keys(alRes.json as Record<string, unknown>)
      : ['text/plain'];

  let sampleFormat = 'unbekannt';
  let sampleUnitsDetected = 0;
  if (listText) {
    const db = getDb();
    const latestSnap = db
      .prepare(`SELECT snapshot FROM snapshots_meta ORDER BY is_demo ASC, snapshot DESC LIMIT 1`)
      .get() as { snapshot: string } | undefined;
    if (latestSnap) {
      const parsed = parseArmyListText(listText, latestSnap.snapshot, false);
      sampleFormat = parsed.format;
      sampleUnitsDetected = parsed.units.length;
    }
  }

  return {
    ok: true,
    tokenField,
    sampleListFetched: listText.length > 0,
    sampleFormat,
    sampleUnitsDetected,
    samplePayloadKeys,
    message:
      listText.length > 0
        ? `Herald-Login & Listen-Abruf erfolgreich! Beispiel-Liste erkannt (${sampleFormat}, ${sampleUnitsDetected} Einheiten).`
        : 'Herald-Login erfolgreich, aber die Beispiel-Liste war leer.',
  };
}

/**
 * Starts a non-blocking Tabletop Herald sync job for a single event.
 */
export function startHeraldEventSync(
  rawEventId: string,
  options: { includeLists?: boolean; forceRefresh?: boolean } = {}
): HeraldSyncStatus {
  const eventId = rawEventId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!eventId) throw new Error('Ungültige Tabletop-Herald Event-ID.');
  return startHeraldBatchSync([eventId], options);
}

/**
 * Starts a non-blocking sequential Tabletop Herald batch sync queue for 1..N events.
 * Reuses a single JWT login, enforces >=2s spacing globally, and caches every round & list on disk.
 */
export function startHeraldBatchSync(
  rawEventIds: string[],
  options: { includeLists?: boolean; forceRefresh?: boolean } = {}
): HeraldSyncStatus {
  const cleanIds = Array.from(
    new Set(rawEventIds.map((id) => String(id || '').replace(/[^a-zA-Z0-9_-]/g, '')).filter(Boolean))
  ).slice(0, 50);
  if (cleanIds.length === 0) throw new Error('Bitte mindestens ein Turnier zum Importieren auswählen.');
  if (heraldSyncState.running) {
    throw new Error(`Herald-Sync läuft bereits für Event "${heraldSyncState.eventId}".`);
  }

  const includeLists = options.includeLists !== false;
  const forceRefresh = Boolean(options.forceRefresh);

  Object.assign(heraldSyncState, {
    running: true,
    cancelRequested: false,
    eventId: cleanIds[0],
    eventName: cleanIds[0],
    queueIndex: 1,
    queueTotal: cleanIds.length,
    eventsCompleted: 0,
    stage: 'metadata',
    message:
      cleanIds.length > 1
        ? `Starte Batch-Import für ${cleanIds.length} Turniere...`
        : 'Starte Tabletop-Herald-Abruf...',
    current: 0,
    total: 0,
    playersImported: 0,
    gamesImported: 0,
    listsImported: 0,
    listsDownloaded: 0,
    listsCached: 0,
    listsSkipped: 0,
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  } satisfies HeraldSyncStatus);

  void runHeraldBatchSyncJob(cleanIds, { includeLists, forceRefresh });
  return getHeraldSyncStatus();
}

async function runHeraldBatchSyncJob(
  eventIds: string[],
  options: { includeLists: boolean; forceRefresh: boolean }
): Promise<void> {
  let token: string | undefined;
  const hasCreds = Boolean(process.env.HERALD_USER?.trim() && process.env.HERALD_PASS?.trim());
  let totalPlayersAll = 0;
  let totalGamesAll = 0;
  let totalListsAll = 0;
  let lastEventId = eventIds[0];

  try {
    ensureDataDirs();

    // Authenticate once for the entire queue when credentials exist & lists are requested
    if (hasCreds && options.includeLists) {
      heraldSyncState.stage = 'auth';
      heraldSyncState.message = 'Melde serverseitig bei Tabletop Herald an...';
      const auth = await heraldSignIn();
      token = auth.token;
    }

    for (let qIdx = 0; qIdx < eventIds.length; qIdx++) {
      if (heraldSyncState.cancelRequested) break;
      const eventId = eventIds[qIdx];
      lastEventId = eventId;
      heraldSyncState.queueIndex = qIdx + 1;
      heraldSyncState.eventId = eventId;
      heraldSyncState.eventName = eventId;

      const res = await syncSingleHeraldEvent(eventId, token, options);
      totalPlayersAll += res.playersImported;
      totalGamesAll += res.gamesImported;
      totalListsAll += res.listsImported;
      heraldSyncState.playersImported = totalPlayersAll;
      heraldSyncState.gamesImported = totalGamesAll;
      heraldSyncState.listsImported = totalListsAll;
      if (!heraldSyncState.cancelRequested) {
        heraldSyncState.eventsCompleted = qIdx + 1;
      }
    }

    const wasCancelled = heraldSyncState.cancelRequested;
    const multi = eventIds.length > 1;
    Object.assign(heraldSyncState, {
      running: false,
      cancelRequested: false,
      stage: wasCancelled ? 'cancelled' : 'done',
      message: wasCancelled
        ? `Abruf gestoppt – ${heraldSyncState.eventsCompleted}/${eventIds.length} Turniere abgeschlossen (${totalPlayersAll} Spieler, ${totalGamesAll} Spiele, ${totalListsAll} Listen gespeichert).`
        : multi
        ? `${heraldSyncState.eventsCompleted} Turniere importiert (${totalPlayersAll} Spieler, ${totalGamesAll} Spiele, ${totalListsAll} Turnierlisten).`
        : !options.includeLists
        ? `Event "${heraldSyncState.eventName}" importiert (${totalPlayersAll} Spieler, ${totalGamesAll} Spiele).`
        : !hasCreds
        ? `Event "${heraldSyncState.eventName}" importiert (${totalPlayersAll} Spieler, ${totalGamesAll} Spiele). Für Armeelisten bitte HERALD_USER & HERALD_PASS in den Secrets eintragen.`
        : `Event "${heraldSyncState.eventName}" importiert (${totalPlayersAll} Spieler, ${totalGamesAll} Spiele, ${totalListsAll} Turnierlisten).`,
      finishedAt: new Date().toISOString(),
    });
  } catch (err) {
    try {
      const partial = rebuildHeraldEventFromRaw(lastEventId);
      heraldSyncState.playersImported = Math.max(heraldSyncState.playersImported, partial.playersImported);
      heraldSyncState.gamesImported = Math.max(heraldSyncState.gamesImported, partial.gamesImported);
      heraldSyncState.listsImported = Math.max(heraldSyncState.listsImported, partial.listsImported);
    } catch {
      // Ignore if core files weren't downloaded yet
    }
    const errMsg = err instanceof Error ? err.message : 'Herald-Abruf fehlgeschlagen.';
    Object.assign(heraldSyncState, {
      running: false,
      cancelRequested: false,
      stage: 'error',
      error: errMsg,
      message: errMsg,
      finishedAt: new Date().toISOString(),
    });
  }
}

async function syncSingleHeraldEvent(
  eventId: string,
  token: string | undefined,
  options: { includeLists: boolean; forceRefresh: boolean }
): Promise<{ playersImported: number; gamesImported: number; listsImported: number }> {
  const eventRawDir = resolveConfinedPath(RAW_HERALD_DIR, eventId);
  const roundsDir = resolveConfinedPath(eventRawDir, 'rounds');
  const listsDir = resolveConfinedPath(eventRawDir, 'lists');
  fs.mkdirSync(roundsDir, { recursive: true });
  fs.mkdirSync(listsDir, { recursive: true });

  const qPrefix =
    heraldSyncState.queueTotal > 1
      ? `[Turnier ${heraldSyncState.queueIndex}/${heraldSyncState.queueTotal}] `
      : '';

  // 1. Tournament metadata, all player pages (keep raw userId ONLY in memory!), and ranking
  heraldSyncState.stage = 'metadata';
  heraldSyncState.current = 0;
  heraldSyncState.total = 0;
  heraldSyncState.message = `${qPrefix}Lade Turnier-Eckdaten, Spielerliste und Ranking...`;

  const tournament = (await heraldRateLimitedFetch(`/v2/tournaments/${eventId}`, token)) as Record<
    string,
    unknown
  >;
  heraldSyncState.eventName = String(
    tournament.tournamentName || tournament.name || `Herald Event ${eventId}`
  );

  // Paged players (pageSize=100)
  const rawPlayersInMemory: Array<Record<string, unknown>> = [];
  for (let page = 0; page < 20; page++) {
    if (heraldSyncState.cancelRequested) break;
    const playersData = (await heraldRateLimitedFetch(
      `/v2/tournaments/${eventId}/players?pageSize=100&pageNumber=${page}`,
      token
    )) as Record<string, unknown>;
    const batch = Array.isArray(playersData)
      ? (playersData as Array<Record<string, unknown>>)
      : Array.isArray(playersData.content)
      ? (playersData.content as Array<Record<string, unknown>>)
      : Array.isArray(playersData.players)
      ? (playersData.players as Array<Record<string, unknown>>)
      : [];
    rawPlayersInMemory.push(...batch);
    const totalPages = typeof playersData.totalPages === 'number' ? playersData.totalPages : null;
    if (batch.length < 100 || (totalPages !== null && page + 1 >= totalPages)) {
      break;
    }
  }

  if (heraldSyncState.cancelRequested) {
    return { playersImported: 0, gamesImported: 0, listsImported: 0 };
  }

  const rankingData = (await heraldRateLimitedFetch(
    `/v2/tournaments/${eventId}/ranking`,
    token
  )) as Record<string, unknown>;

  // Immediately save PII-scrubbed core files
  fs.writeFileSync(
    resolveConfinedPath(eventRawDir, 'tournament.json'),
    JSON.stringify(scrubPiiRecursive(tournament), null, 2),
    'utf8'
  );
  fs.writeFileSync(
    resolveConfinedPath(eventRawDir, 'players.json'),
    JSON.stringify(scrubPiiRecursive(rawPlayersInMemory), null, 2),
    'utf8'
  );
  fs.writeFileSync(
    resolveConfinedPath(eventRawDir, 'ranking.json'),
    JSON.stringify(scrubPiiRecursive(rankingData), null, 2),
    'utf8'
  );

  // 2. Fetch all tournament rounds (public endpoint -> games table!)
  const numRounds = Math.min(12, Math.max(0, Number(tournament.numberOfRounds || tournament.rounds || 0)));
  const concluded = Boolean(tournament.hasConcluded || tournament.status === 'CONCLUDED');
  heraldSyncState.stage = 'rounds';
  heraldSyncState.total = numRounds;
  heraldSyncState.current = 0;

  for (let r = 1; r <= numRounds; r++) {
    if (heraldSyncState.cancelRequested) break;
    heraldSyncState.current = r;
    const roundFile = resolveConfinedPath(roundsDir, `round_${r}.json`);
    if (concluded && !options.forceRefresh && fs.existsSync(roundFile)) {
      heraldSyncState.message = `${qPrefix}Runde ${r}/${numRounds} bereits im Cache.`;
      continue;
    }
    heraldSyncState.message = `${qPrefix}Lade Runden-Paarungen: Runde ${r}/${numRounds}...`;
    const roundRaw = (await heraldRateLimitedFetch(
      `/v2/tournaments/${eventId}/rounds/${r}`,
      token
    )) as Record<string, unknown>;
    fs.writeFileSync(roundFile, JSON.stringify(scrubRoundPii(roundRaw), null, 2), 'utf8');
  }

  // Rebuild now so participants + games are immediately available
  rebuildHeraldEventFromRaw(eventId);

  if (heraldSyncState.cancelRequested) {
    const partial = rebuildHeraldEventFromRaw(eventId);
    return {
      playersImported: partial.playersImported,
      gamesImported: partial.gamesImported,
      listsImported: partial.listsImported,
    };
  }

  // 3. Fetch public army lists when enabled & authenticated
  const publicRoundMap = (tournament.isArmyListsPublicForRound as Record<string, boolean> | undefined) ?? {};
  const anyListsPublic =
    Boolean(tournament.isArmyListsPublic) ||
    Object.values(publicRoundMap).some((v) => Boolean(v));

  if (options.includeLists && token && anyListsPublic) {
    const eligiblePlayers = rawPlayersInMemory.filter((p) => {
      if (typeof p.userId !== 'string' || !p.userId) return false;
      const roundLists = (p.armyListForRound as Record<string, unknown> | undefined) ?? {};
      return Boolean(p.hasSentArmyList || p.armyListId || Object.keys(roundLists).length > 0);
    });

    heraldSyncState.stage = 'lists';
    heraldSyncState.total = eligiblePlayers.length;
    heraldSyncState.current = 0;

    let fetchedSinceRebuild = 0;

    for (let i = 0; i < eligiblePlayers.length; i++) {
      if (heraldSyncState.cancelRequested) break;
      const p = eligiblePlayers[i];
      const rawUid = String(p.userId);
      const pHash = hashHeraldPlayer(rawUid);
      const listFile = resolveConfinedPath(listsDir, `${pHash}.json`);

      heraldSyncState.current = i + 1;

      if (!options.forceRefresh && fs.existsSync(listFile)) {
        heraldSyncState.listsCached += 1;
        heraldSyncState.message = `${qPrefix}Armeelisten: ${i + 1}/${eligiblePlayers.length} (${heraldSyncState.listsDownloaded} neu, ${heraldSyncState.listsCached} aus Cache)`;
        continue;
      }

      const roundLists = (p.armyListForRound as Record<string, unknown> | undefined) ?? {};
      const roundKey =
        Object.keys(roundLists).find((rk) => publicRoundMap[rk] !== false) ||
        Object.keys(roundLists)[0] ||
        '1';

      heraldSyncState.message = `${qPrefix}Lade Armeeliste ${i + 1}/${eligiblePlayers.length} (2s Pause)...`;
      try {
        const alRes = await heraldRateLimitedFetchRaw(
          `/v2/tournaments/${eventId}/players/${encodeURIComponent(rawUid)}/round/${encodeURIComponent(roundKey)}/armyList`,
          token
        );

        const scrubbedPayload =
          alRes.json !== null ? scrubPiiRecursive(alRes.json) : alRes.text;
        const record = {
          playerHash: pHash,
          round: Number(roundKey) || 1,
          factionPath: Array.isArray(p.factionPath) ? p.factionPath : [],
          fetchedAt: new Date().toISOString(),
          contentType: alRes.contentType,
          rawPayload: scrubbedPayload,
        };
        fs.writeFileSync(listFile, JSON.stringify(record, null, 2), 'utf8');
        heraldSyncState.listsDownloaded += 1;
        fetchedSinceRebuild += 1;

        if (fetchedSinceRebuild >= 10) {
          rebuildHeraldEventFromRaw(eventId);
          fetchedSinceRebuild = 0;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // Spec 5.2: Immediately abort entire run on 401/403/429 (no retry!)
        if (/HTTP (401|403|429)/.test(msg)) {
          throw err;
        }
        if (/HTTP 404/.test(msg)) {
          heraldSyncState.listsSkipped += 1;
          continue;
        }
        throw err;
      }
    }
  }

  // 4. Final deterministic rebuild from scrubbed raw data
  heraldSyncState.stage = 'rebuilding';
  heraldSyncState.message = `${qPrefix}Werte Spiele und Armeelisten aus...`;
  const finalRes = rebuildHeraldEventFromRaw(eventId);
  return {
    playersImported: finalRes.playersImported,
    gamesImported: finalRes.gamesImported,
    listsImported: finalRes.listsImported,
  };
}

export async function fetchHeraldEvent(rawEventId: string): Promise<{
  eventId: string;
  name: string;
  playersImported: number;
  gamesImported: number;
  listsImported: number;
  cached: boolean;
}> {
  const eventId = rawEventId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!eventId) throw new Error('Ungültige Tabletop-Herald Event-ID.');
  await runHeraldBatchSyncJob([eventId], { includeLists: true, forceRefresh: false });
  if (heraldSyncState.stage === 'error' && heraldSyncState.error) {
    throw new Error(heraldSyncState.error);
  }
  return {
    eventId: `herald_${eventId}`,
    name: heraldSyncState.eventName,
    playersImported: heraldSyncState.playersImported,
    gamesImported: heraldSyncState.gamesImported,
    listsImported: heraldSyncState.listsImported,
    cached: false,
  };
}

/**
 * Deterministically rebuilds a Tabletop Herald event from scrubbed raw JSON under
 * data/raw/herald/<eventId>/ (tournament, players, ranking, rounds/*, lists/*).
 */
export function rebuildHeraldEventFromRaw(rawEventId: string): {
  eventId: string;
  name: string;
  playersImported: number;
  gamesImported: number;
  listsImported: number;
  cached: boolean;
} {
  const eventId = rawEventId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!eventId) throw new Error('Ungültige Tabletop-Herald Event-ID.');

  const eventRawDir = resolveConfinedPath(RAW_HERALD_DIR, eventId);
  const tFile = resolveConfinedPath(eventRawDir, 'tournament.json');
  const pFile = resolveConfinedPath(eventRawDir, 'players.json');
  const rFile = resolveConfinedPath(eventRawDir, 'ranking.json');
  const roundsDir = resolveConfinedPath(eventRawDir, 'rounds');
  const listsDir = resolveConfinedPath(eventRawDir, 'lists');

  if (!fs.existsSync(tFile)) {
    throw new Error(`Keine Herald-Rohdaten für Event "${eventId}" gefunden.`);
  }

  const tournament = JSON.parse(fs.readFileSync(tFile, 'utf8')) as Record<string, unknown>;
  const rawPlayers = fs.existsSync(pFile)
    ? (JSON.parse(fs.readFileSync(pFile, 'utf8')) as Array<Record<string, unknown>>)
    : [];
  const rankingData = fs.existsSync(rFile)
    ? (JSON.parse(fs.readFileSync(rFile, 'utf8')) as Record<string, unknown>)
    : {};

  const db = getDb();

  // Build faction slug -> Wahapedia faction_id map from latest snapshot
  const latestSnap = db
    .prepare(`SELECT snapshot FROM snapshots_meta ORDER BY is_demo ASC, snapshot DESC LIMIT 1`)
    .get() as { snapshot: string } | undefined;
  const activeSnap = latestSnap?.snapshot ?? '';

  const factionLookup = new Map<string, string>();
  const detachmentLookupByFaction = new Map<string, Map<string, string>>();
  if (activeSnap) {
    const fRows = db
      .prepare(`SELECT id, name FROM factions WHERE snapshot = ?`)
      .all(activeSnap) as Array<{ id: string; name: string }>;
    for (const f of fRows) {
      const slug = f.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      factionLookup.set(slug, f.id);
      factionLookup.set(f.id.toLowerCase(), f.id);
    }

    const dRows = db
      .prepare(`SELECT id, faction_id, name FROM detachments WHERE snapshot = ?`)
      .all(activeSnap) as Array<{ id: string; faction_id: string; name: string }>;
    for (const d of dRows) {
      const slug = d.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      const map = detachmentLookupByFaction.get(d.faction_id) ?? new Map<string, string>();
      map.set(slug, d.id);
      detachmentLookupByFaction.set(d.faction_id, map);
    }
  }

  const mapHeraldFaction = (rawSlug: string): string => {
    const clean = rawSlug.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!clean) return 'UNK';
    if (factionLookup.has(clean)) return factionLookup.get(clean)!;
    const alias: Record<string, string> = {
      space_marines: 'SM',
      adeptus_astartes: 'SM',
      blood_angels: 'SM',
      dark_angels: 'SM',
      space_wolves: 'SM',
      black_templars: 'SM',
      deathwatch: 'SM',
      ultramarines: 'SM',
      imperial_fists: 'SM',
      salamanders: 'SM',
      raven_guard: 'SM',
      iron_hands: 'SM',
      white_scars: 'SM',
      tyranids: 'TYR',
      necrons: 'NEC',
      aeldari: 'AE',
      craftworlds: 'AE',
      harlequins: 'AE',
      ynnari: 'AE',
      drukhari: 'DRU',
      orks: 'ORK',
      tau_empire: 'TAU',
      t_au_empire: 'TAU',
      tau: 'TAU',
      adeptus_custodes: 'AC',
      adepta_sororitas: 'AS',
      astra_militarum: 'AM',
      imperial_knights: 'QI',
      chaos_knights: 'QT',
      chaos_space_marines: 'CSM',
      chaos_daemons: 'CD',
      death_guard: 'DG',
      thousand_sons: 'TS',
      world_eaters: 'WE',
      emperors_children: 'EC',
      emperor_s_children: 'EC',
      grey_knights: 'GK',
      adeptus_mechanicus: 'AdM',
      genestealer_cults: 'GC',
      leagues_of_votann: 'LoV',
      imperial_agents: 'AoI',
      agents_of_the_imperium: 'AoI',
    };
    return alias[clean] ?? clean.toUpperCase().slice(0, 4);
  };

  const mapHeraldDetachment = (factionId: string, rawSlug: string): string => {
    const clean = rawSlug.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!clean) return '';
    const fMap = detachmentLookupByFaction.get(factionId);
    if (fMap?.has(clean)) return fMap.get(clean)!;
    return rawSlug;
  };

  const mapHeraldSubFaction = (fPath: string[], factionId: string, rawText = ''): string => {
    if (factionId !== 'SM') return '';
    const chapterMap: Record<string, string> = {
      dark_angels: 'Dark Angels',
      blood_angels: 'Blood Angels',
      space_wolves: 'Space Wolves',
      black_templars: 'Black Templars',
      deathwatch: 'Deathwatch',
      ultramarines: 'Ultramarines',
      salamanders: 'Salamanders',
      iron_hands: 'Iron Hands',
      white_scars: 'White Scars',
      raven_guard: 'Raven Guard',
      imperial_fists: 'Imperial Fists',
      space_marines: 'Codex SM',
    };
    for (const seg of fPath) {
      const clean = String(seg || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      if (chapterMap[clean] && clean !== 'space_marines') return chapterMap[clean];
    }
    if (rawText) {
      const head = rawText.replace(/\u00a0/g, ' ').split(/\r?\n/).slice(0, 14).join('\n').toLowerCase();
      for (const [slug, label] of Object.entries(chapterMap)) {
        if (slug === 'space_marines') continue;
        if (head.includes(label.toLowerCase())) return label;
      }
    }
    return 'Codex SM';
  };

  // Index players.json by playerHash
  const playerMetaByHash = new Map<
    string,
    {
      factionId: string;
      subFaction: string;
      detachmentId: string;
      dropped: boolean;
      checkedIn: boolean;
      hasList: boolean;
    }
  >();
  let checkedInCount = 0;
  let checkedInNotDroppedCount = 0;
  let checkedInWithListCount = 0;

  for (const p of Array.isArray(rawPlayers) ? rawPlayers : []) {
    const hash = String(p.playerHash || '');
    if (!hash) continue;
    const fPath = Array.isArray(p.factionPath) ? (p.factionPath as string[]) : [];
    const factionSlug = fPath[1] || fPath[0] || String(p.faction || '');
    const detSlug = fPath[2] || String(p.subFaction || '');
    const factionId = mapHeraldFaction(factionSlug);
    const subFaction = mapHeraldSubFaction(fPath, factionId);
    const detachmentId = mapHeraldDetachment(factionId, detSlug);
    const checkedIn = Boolean(p.hasCheckedIn);
    const dropped = Boolean(p.hasDropped);
    const hasList = Boolean(p.hasSentArmyList || p.armyListId);
    if (checkedIn) {
      checkedInCount += 1;
      if (!dropped) checkedInNotDroppedCount += 1;
      if (hasList) checkedInWithListCount += 1;
    }
    playerMetaByHash.set(hash, {
      factionId,
      subFaction,
      detachmentId,
      dropped,
      checkedIn,
      hasList,
    });
  }

  const evDbId = `herald_${eventId}`;
  const evName = String(
    tournament.tournamentName || tournament.name || `Herald Event ${eventId}`
  );
  const startMs = Number(tournament.startDate || Date.now());
  const startDate = new Date(startMs).toISOString().slice(0, 10);
  const numPlayers = Number(
    tournament.numberOfCheckedInPlayers ||
      tournament.numberOfPlayers ||
      checkedInCount ||
      rawPlayers.length
  );
  const numRounds = Number(tournament.numberOfRounds || tournament.rounds || 5);
  const concluded = Boolean(tournament.hasConcluded || tournament.status === 'CONCLUDED');
  const locObj = (tournament.location as Record<string, unknown> | null) ?? {};
  const ownerObj = (tournament.owner as Record<string, unknown> | null) ?? {};
  const country = String(
    locObj.countryCode || tournament.country || ownerObj.countryCode || 'DE'
  );
  const city = String(locObj.city || tournament.city || '').trim();

  // Flatten rankedPlayers whether it is an Array OR Herald's Rank-Map { "1": [...], "2": [...] }
  const rankedEntries: Array<{ rank: number; rp: Record<string, unknown> }> = [];
  const rawRanked = rankingData.rankedPlayers;
  if (Array.isArray(rawRanked)) {
    rawRanked.forEach((item, idx) => {
      const rp = item as Record<string, unknown>;
      rankedEntries.push({ rank: Number(rp.rank || idx + 1), rp });
    });
  } else if (rawRanked && typeof rawRanked === 'object') {
    for (const [rankKey, list] of Object.entries(rawRanked as Record<string, unknown>)) {
      const rankNum = Number(rankKey) || 0;
      if (Array.isArray(list)) {
        for (const item of list) {
          rankedEntries.push({ rank: rankNum, rp: item as Record<string, unknown> });
        }
      }
    }
    rankedEntries.sort((a, b) => a.rank - b.rank);
  }

  // Read all cached rounds/*.json
  const parsedGames: Array<{
    round: number;
    playerHash: string;
    oppHash: string;
    result: 'WIN' | 'LOSS' | 'DRAW';
    score: number;
    oppScore: number;
  }> = [];

  if (fs.existsSync(roundsDir)) {
    const roundFiles = fs
      .readdirSync(roundsDir)
      .filter((f) => /^round_\d+\.json$/.test(f))
      .sort((a, b) => Number(a.match(/\d+/)?.[0] ?? 0) - Number(b.match(/\d+/)?.[0] ?? 0));

    for (const rf of roundFiles) {
      const roundNum = Number(rf.match(/\d+/)?.[0] ?? 1);
      const rJson = JSON.parse(
        fs.readFileSync(resolveConfinedPath(roundsDir, rf), 'utf8')
      ) as Record<string, unknown>;
      const pairings = Array.isArray(rJson.pairings)
        ? (rJson.pairings as Array<Record<string, unknown>>)
        : [];

      for (const pairing of pairings) {
        if (pairing.hasConcluded === false) continue;
        const players = Array.isArray(pairing.players) ? (pairing.players as unknown[]) : [];
        const pHashes = players
          .map((x) => (typeof x === 'string' ? x : String((x as Record<string, unknown>)?.playerHash || '')))
          .filter(Boolean);
        if (pHashes.length < 2) continue;

        const [pA, pB] = pHashes;
        const scores = (pairing.playerScores as Record<string, number> | undefined) ?? {};
        const results = (pairing.gameResults as Record<string, string> | undefined) ?? {};
        const scoreA = Number(scores[pA] ?? 0);
        const scoreB = Number(scores[pB] ?? 0);

        const normRes = (raw: string | undefined, mySc: number, oppSc: number): 'WIN' | 'LOSS' | 'DRAW' => {
          const u = String(raw || '').toUpperCase();
          if (u === 'WIN' || u === 'W') return 'WIN';
          if (u === 'LOSS' || u === 'L') return 'LOSS';
          if (u === 'DRAW' || u === 'D' || u === 'TIE') return 'DRAW';
          if (mySc > oppSc) return 'WIN';
          if (mySc < oppSc) return 'LOSS';
          return 'DRAW';
        };

        const resA = normRes(results[pA], scoreA, scoreB);
        const resB = normRes(results[pB], scoreB, scoreA);

        parsedGames.push({ round: roundNum, playerHash: pA, oppHash: pB, result: resA, score: scoreA, oppScore: scoreB });
        parsedGames.push({ round: roundNum, playerHash: pB, oppHash: pA, result: resB, score: scoreB, oppScore: scoreA });
      }
    }
  }

  // Read & parse all cached lists/*.json
  const parsedLists: Array<{
    listId: string;
    playerHash: string;
    rawText: string;
    factionId: string;
    subFaction: string;
    detachmentId: string;
    disposition: string;
    totalPts: number;
    parseStatus: 'ok' | 'partial' | 'failed';
    units: ParsedListResult['units'];
  }> = [];

  if (fs.existsSync(listsDir) && activeSnap) {
    const listFiles = fs.readdirSync(listsDir).filter((f) => f.endsWith('.json'));
    for (const lf of listFiles) {
      const rec = JSON.parse(
        fs.readFileSync(resolveConfinedPath(listsDir, lf), 'utf8')
      ) as Record<string, unknown>;
      const pHash = String(rec.playerHash || lf.replace(/\.json$/, ''));
      const rawText = extractArmyListText(rec.rawPayload ?? rec);
      if (!rawText) continue;

      const pMeta = playerMetaByHash.get(pHash);
      const fPath = Array.isArray(rec.factionPath) ? (rec.factionPath as string[]) : [];
      const hintFaction = pMeta?.factionId || mapHeraldFaction(fPath[1] || fPath[0] || '');
      const hintDetachment = pMeta?.detachmentId || mapHeraldDetachment(hintFaction, fPath[2] || '');

      const parsed = parseArmyListText(rawText, activeSnap, false, evDbId, {
        hintFactionId: hintFaction !== 'UNK' ? hintFaction : undefined,
        hintDetachmentId: hintDetachment || undefined,
      });

      const matchedUnits = parsed.units.filter((u) => u.datasheetId !== null);
      const status: 'ok' | 'partial' | 'failed' =
        parsed.units.length === 0
          ? 'failed'
          : matchedUnits.length === parsed.units.length
          ? 'ok'
          : matchedUnits.length > 0
          ? 'partial'
          : 'failed';

      const payloadObj =
        rec.rawPayload && typeof rec.rawPayload === 'object'
          ? (rec.rawPayload as Record<string, unknown>)
          : {};
      const heraldDisposition =
        typeof payloadObj.forceDisposition === 'string'
          ? normalizeForceDisposition(payloadObj.forceDisposition)
          : '';
      const finalFactionId = parsed.factionId || hintFaction;
      const subFaction = mapHeraldSubFaction(fPath, finalFactionId, rawText) || (finalFactionId === pMeta?.factionId ? pMeta?.subFaction ?? '' : '');

      parsedLists.push({
        listId: `${evDbId}_${pHash}`,
        playerHash: pHash,
        rawText,
        factionId: finalFactionId,
        subFaction,
        detachmentId: parsed.detachmentId || hintDetachment,
        disposition: parsed.disposition || heraldDisposition,
        totalPts: parsed.totalPts,
        parseStatus: status,
        units: parsed.units,
      });
    }
  }

  const parsedUsableListCount = parsedLists.filter(
    (l) => l.parseStatus === 'ok' || l.parseStatus === 'partial'
  ).length;
  const covDenom = checkedInNotDroppedCount || checkedInCount || rankedEntries.length;
  const listCoverage =
    parsedLists.length > 0 && covDenom > 0
      ? Math.min(1, Math.round((parsedUsableListCount / covDenom) * 100) / 100)
      : checkedInCount > 0
      ? Math.round((checkedInWithListCount / checkedInCount) * 100) / 100
      : 0;

  let playersImported = 0;
  let listsImported = 0;

  const tx = db.transaction(() => {
    // Remove demo tournament data automatically once real Herald data is imported
    purgeDemoTournaments(db);

    // Wipe previous event-scoped rows (idempotent rebuild!)
    db.prepare(`DELETE FROM list_units WHERE list_id IN (SELECT id FROM lists WHERE event_id = ?)`).run(evDbId);
    db.prepare(`DELETE FROM list_attachments WHERE list_id IN (SELECT id FROM lists WHERE event_id = ?)`).run(evDbId);
    db.prepare(`DELETE FROM lists WHERE event_id = ?`).run(evDbId);
    db.prepare(`DELETE FROM games WHERE event_id = ?`).run(evDbId);
    db.prepare(`DELETE FROM participants WHERE event_id = ?`).run(evDbId);

    db.prepare(
      `INSERT OR REPLACE INTO events (id, source, source_id, name, country, city, start_date, players, rounds, concluded, list_coverage, fetched_at)
       VALUES (?, 'herald', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      evDbId,
      eventId,
      evName,
      country,
      city,
      startDate,
      numPlayers,
      numRounds,
      concluded ? 1 : 0,
      listCoverage,
      new Date().toISOString()
    );

    const parsedListByHash = new Map(parsedLists.map((pl) => [pl.playerHash, pl]));
    const topCutCutoff = Math.max(3, Math.min(8, Math.ceil(Math.max(numPlayers, rankedEntries.length) * 0.2)));

    const insPart = db.prepare(
      `INSERT OR REPLACE INTO participants (event_id, player_hash, faction_id, sub_faction, detachment_id, placement, wins, losses, draws, top_cut, dropped)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const { rank, rp } of rankedEntries) {
      const pHash = String(
        rp.playerHash || (rp.userId ? hashHeraldPlayer(String(rp.userId)) : `idx_${rank}_${playersImported}`)
      );
      const pMeta = playerMetaByHash.get(pHash);
      const parsedL = parsedListByHash.get(pHash);
      const fPath = Array.isArray(rp.factionPath) ? (rp.factionPath as string[]) : [];
      const factionId = parsedL?.factionId || pMeta?.factionId || mapHeraldFaction(fPath[1] || fPath[0] || '');
      const subFaction =
        parsedL?.subFaction ||
        (factionId === pMeta?.factionId ? pMeta?.subFaction ?? '' : '') ||
        mapHeraldSubFaction(fPath, factionId);
      const detRaw = parsedL?.detachmentId || pMeta?.detachmentId || mapHeraldDetachment(factionId, fPath[2] || '');
      const stats = (rp.resultStats as Record<string, number> | undefined) ?? {};
      const wins = Number(stats.WIN ?? stats.wins ?? 0);
      const losses = Number(stats.LOSS ?? stats.losses ?? 0);
      const draws = Number(stats.DRAW ?? stats.draws ?? 0);
      const tags = Array.isArray(rp.tags) ? (rp.tags as string[]) : [];
      const isTopCut = tags.includes('TOP_CUT') || (rank > 0 && rank <= topCutCutoff);

      insPart.run(
        evDbId,
        pHash,
        factionId,
        subFaction,
        detRaw,
        rank,
        wins,
        losses,
        draws,
        isTopCut ? 1 : 0,
        pMeta?.dropped ? 1 : 0
      );
      playersImported += 1;
    }

    const insGame = db.prepare(
      `INSERT INTO games (event_id, round, player_hash, opp_hash, result, score, opp_score)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const g of parsedGames) {
      insGame.run(evDbId, g.round, g.playerHash, g.oppHash, g.result, g.score, g.oppScore);
    }

    const insList = db.prepare(
      `INSERT OR REPLACE INTO lists (id, event_id, player_hash, raw_text, faction_id, sub_faction, detachment_id, disposition, total_pts, parse_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insLU = db.prepare(
      `INSERT INTO list_units (list_id, datasheet_id, models, pts, wargear, enhancement, is_warlord, match_score)
       VALUES (?, ?, ?, ?, '{}', ?, ?, ?)`
    );
    const insAlias = db.prepare(
      `INSERT OR IGNORE INTO name_aliases (source, raw_name, datasheet_id, confirmed, match_score, faction_id)
       VALUES ('herald-list', ?, ?, 0, ?, ?)`
    );

    for (const pl of parsedLists) {
      insList.run(
        pl.listId,
        evDbId,
        pl.playerHash,
        pl.rawText,
        pl.factionId,
        pl.subFaction,
        pl.detachmentId,
        pl.disposition,
        pl.totalPts,
        pl.parseStatus
      );
      listsImported += 1;

      for (const u of pl.units) {
        if (u.matchStep === 'fuzzy_suggested' || u.matchStep === 'unmatched') {
          insAlias.run(u.rawName, u.datasheetId, u.matchScore, pl.factionId);
        }
        if (u.datasheetId) {
          insLU.run(
            pl.listId,
            u.datasheetId,
            u.models,
            u.pts,
            u.enhancement || '',
            u.isWarlord ? 1 : 0,
            u.matchScore
          );
        }
      }
    }
    syncListAttachmentsForLists(
      parsedLists.map((pl) => ({ id: pl.listId, rawText: pl.rawText, factionId: pl.factionId })),
      activeSnap,
      db
    );
  });
  tx();

  return {
    eventId: evDbId,
    name: evName,
    playersImported,
    gamesImported: parsedGames.length,
    listsImported,
    cached: false,
  };
}

// =============================================================================
// 3. PLUGGABLE ARMY LIST PARSER (GW App & New Recruit + 3-Step Name Matching)
// =============================================================================

function normalizeUnitName(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/s\b/, '');
}

function similarityScore(a: string, b: string): number {
  const na = normalizeUnitName(a);
  const nb = normalizeUnitName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 100;

  // Bigram Dice coefficient (fast, accurate for unit names)
  const bigrams = (s: string) => {
    const set: string[] = [];
    for (let i = 0; i < s.length - 1; i++) set.push(s.slice(i, i + 2));
    return set;
  };
  const ba = bigrams(na);
  const bb = bigrams(nb);
  if (ba.length === 0 || bb.length === 0) return 0;

  const map = new Map<string, number>();
  for (const g of ba) map.set(g, (map.get(g) ?? 0) + 1);
  let overlap = 0;
  for (const g of bb) {
    const cnt = map.get(g) ?? 0;
    if (cnt > 0) {
      overlap += 1;
      map.set(g, cnt - 1);
    }
  }
  return (200 * overlap) / (ba.length + bb.length);
}

export interface ParsedListResult {
  format: 'gw-app' | 'new-recruit' | 'generic';
  factionId: string;
  detachmentId: string;
  detachmentName: string;
  disposition: ForceDisposition | '';
  totalPts: number;
  units: Array<{
    rawName: string;
    datasheetId: string | null;
    matchedName: string | null;
    matchStep: 'alias' | 'normalized' | 'fuzzy_suggested' | 'unmatched';
    matchScore: number;
    pts: number;
    models: number;
    enhancement: string;
    isWarlord: boolean;
  }>;
}

const SKIP_UNIT_HEADERS = new Set([
  'strike force',
  'incursion',
  'onslaught',
  'combat patrol',
  'einsatzverband',
  'aufmarsch',
  'ansturm',
  'kampfpatrouille',
  'characters',
  'character',
  'charaktermodelle',
  'battleline',
  'linientruppen',
  'dedicated transports',
  'dedicated transport',
  'angeschlossene transportfahrzeuge',
  'other datasheets',
  'weitere datenblätter',
  'allied units',
  'verbündete einheiten',
  'attached units',
  'angeschlossene einheiten',
  'epic hero',
  'epic heroes',
  'epische helden',
  'fortifications',
  'befestigungen',
  'battle size',
  'total',
  'army',
]);

export function normalizeForceDisposition(raw: string): ForceDisposition | '' {
  const norm = String(raw || '')
    .replace(/\u00a0/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9äöüß]+/g, ' ')
    .trim();
  if (!norm) return '';
  if (
    norm.includes('take and hold') ||
    norm.includes('take hold') ||
    norm.includes('einnehmen und halten') ||
    norm.includes('battlefield dominance')
  ) {
    return 'Take and Hold';
  }
  if (
    norm.includes('purge the foe') ||
    norm.includes('lösche den feind aus') ||
    norm.includes('den feind auslöschen') ||
    norm.includes('den feind vernichten')
  ) {
    return 'Purge the Foe';
  }
  if (
    norm.includes('disruption') ||
    norm.includes('störung') ||
    norm.includes('zerrüttung')
  ) {
    return 'Disruption';
  }
  if (
    norm.includes('reconnaissance') ||
    norm.includes('reconnaisance') ||
    norm === 'recon' ||
    norm.includes('auskundschaften') ||
    norm.includes('aufklärung')
  ) {
    return 'Reconnaissance';
  }
  if (norm.includes('priority assets') || norm.includes('prioritätsziele')) {
    return 'Priority Assets';
  }
  return '';
}

export function parseArmyListText(
  rawText: string,
  snapshot: string,
  saveToDb = false,
  eventId = 'manual_import',
  hints?: { hintFactionId?: string; hintDetachmentId?: string }
): ParsedListResult {
  const db = getDb();
  const cleanRawText = rawText.replace(/\u00a0/g, ' ');
  const rawLines = cleanRawText.split(/\r?\n/);

  // Format detection
  const format: ParsedListResult['format'] =
    cleanRawText.includes('++') || /\[\d+\s*pts\]/i.test(cleanRawText)
      ? 'new-recruit'
      : /\([\d.,]+\s*(?:Points?|Punkte?)\)/i.test(cleanRawText)
      ? 'gw-app'
      : 'generic';

  // Detect Force Disposition in list header (all 5 official 11th Ed dispositions, EN + DE)
  let disposition: ForceDisposition | '' = '';
  const headerBlock = rawLines.slice(0, 18).join('\n');
  for (const disp of FORCE_DISPOSITIONS) {
    if (headerBlock.toLowerCase().includes(disp.toLowerCase())) {
      disposition = disp;
      break;
    }
  }
  if (!disposition) {
    const dispMatch = headerBlock.match(/(?:force\s+)?disposition\s*[:\-]\s*([^\r\n+]+)/i);
    if (dispMatch) disposition = normalizeForceDisposition(dispMatch[1]);
  }
  if (!disposition) {
    for (const line of rawLines.slice(0, 14)) {
      const n = normalizeForceDisposition(line);
      if (n) {
        disposition = n;
        break;
      }
    }
  }

  // Detect faction LINE-BY-LINE from top to bottom (skipping Show/Hide Options & Allies lines!)
  // so line 1 "Chaos - Death Guard" ALWAYS beats line 6 "Show/Hide Options: Chaos Knights are visible".
  const factions = db
    .prepare(`SELECT id, name FROM factions WHERE snapshot = ?`)
    .all(snapshot) as Array<{ id: string; name: string }>;
  const sortedFactions = [...factions].sort((a, b) => b.name.length - a.name.length);
  const headerAliases: Array<[RegExp, string]> = [
    [/\bimperiale\s+ritter\b/, 'QI'],
    [/\bchaos[\s-]?ritter\b/, 'QT'],
    [/\bhäretiker[\s-]?astartes\b/, 'CSM'],
    [/\bkonglomerate\s+der\s+votann\b/, 'LoV'],
    [/\bsternenreich\s+der\s+t['’]?au\b|\bt['’]?au[\s-]?reich\b/, 'TAU'],
    [/\bagenten\s+des\s+imperiums\b|\bimperial\s+agents\b/, 'AoI'],
    [/\bsymbiokulte?\b/, 'GSC'],
    [/\badeptus\s+astartes\b/, 'SM'],
    [/\bt['’]?au\s+empire\b/, 'TAU'],
    [/\bemperor['’]?s\s+children\b/, 'EC'],
    [/\bdark\s+angels\b|\bblood\s+angels\b|\bspace\s+wolves\b|\bblack\s+templars\b|\bdeathwatch\b/, 'SM'],
  ];

  let detectedFromHeader: string | null = null;
  for (const rawLine of rawLines.slice(0, 14)) {
    const lineLower = rawLine.trim().toLowerCase();
    if (!lineLower) continue;
    if (
      lineLower.startsWith('show/hide') ||
      lineLower.startsWith('allies') ||
      lineLower.startsWith('allied') ||
      lineLower.startsWith('army enhancements') ||
      lineLower.startsWith('enhancements') ||
      lineLower.includes('are visible')
    ) {
      continue;
    }
    for (const f of sortedFactions) {
      if (lineLower.includes(f.name.toLowerCase())) {
        detectedFromHeader = f.id;
        break;
      }
    }
    if (detectedFromHeader) break;
    for (const [re, fid] of headerAliases) {
      if (re.test(lineLower)) {
        detectedFromHeader = fid;
        break;
      }
    }
    if (detectedFromHeader) break;
  }
  const factionId = detectedFromHeader || hints?.hintFactionId || factions[0]?.id || 'SM';

  // Detect detachment
  const detachments = db
    .prepare(`SELECT id, name FROM detachments WHERE snapshot = ? AND faction_id = ?`)
    .all(snapshot, factionId) as Array<{ id: string; name: string }>;
  let detachmentId = hints?.hintDetachmentId || '';
  let detachmentName = '';
  for (const d of detachments) {
    if (rawText.toLowerCase().includes(d.name.toLowerCase())) {
      detachmentId = d.id;
      detachmentName = d.name;
      break;
    }
  }
  if (!detachmentName && detachmentId) {
    const matchedDet = detachments.find((d) => d.id === detachmentId);
    detachmentName = matchedDet?.name ?? detachmentId;
  }

  const allDatasheets = db
    .prepare(`SELECT id, name, faction_id FROM datasheets WHERE snapshot = ?`)
    .all(snapshot) as Array<{ id: string; name: string; faction_id: string }>;
  const factionDatasheets = allDatasheets.filter((d) => d.faction_id === factionId);

  // Cost tiers per datasheet for accurate model-count inference when list omits explicit model bullets
  const costRows = db
    .prepare(`SELECT datasheet_id, models, pts FROM costs WHERE snapshot = ? ORDER BY models ASC`)
    .all(snapshot) as Array<{ datasheet_id: string; models: number; pts: number }>;
  const costsByDs = new Map<string, Array<{ models: number; pts: number }>>();
  for (const c of costRows) {
    const arr = costsByDs.get(c.datasheet_id) ?? [];
    arr.push({ models: c.models, pts: c.pts });
    costsByDs.set(c.datasheet_id, arr);
  }

  const aliases = db
    .prepare(`SELECT raw_name, datasheet_id, confirmed FROM name_aliases`)
    .all() as Array<{ raw_name: string; datasheet_id: string | null; confirmed: number }>;
  const aliasMap = new Map(aliases.map((a) => [a.raw_name.toLowerCase(), a]));

  const units: ParsedListResult['units'] = [];
  let totalPts = 0;
  let inAlliedSection = false;
  let seenSectionHeader = false;

  // Match lines like "Hellblaster Squad (230 Points)", "Cerastus Knight Lancer (430 Punkte)",
  // "Char2: 1x Shield-Captain (185 pts)", or "Great Unclean One [270 pts]: ..."
  const unitLineRegex =
    /^(?:[•*\-]\s*)?(?:(?:char|epic|hero|battleline|infantry|vehicle|monster)\d*:\s*)?(\d+x?\s+)?([A-Za-z0-9ÄÖÜäöüß’'’‘\-\u2010-\u2015&,.\s]+?)\s*(?:\(|\[)([\d.,]+)\s*(?:pts?|points?|punkte?|pkt)(?:\)|\])/i;

  for (let idx = 0; idx < rawLines.length; idx++) {
    const rawLine = rawLines[idx];
    const line = rawLine.trim();
    if (!line) continue;

    // Track NewRecruit markdown headers (## Character [270 pts], ## Allies: Chaos Knights [380 pts])
    if (line.startsWith('#')) {
      seenSectionHeader = true;
      if (/allie|verbündet/i.test(line)) {
        inAlliedSection = true;
      } else if (/^##\s/.test(line) && !/configuration/i.test(line)) {
        inAlliedSection = false;
      }
      continue;
    }

    // Track GW App (EN + DE) section headers
    const upperLine = line.replace(/[^A-ZÄÖÜß\s]/g, '').trim();
    if (
      upperLine === 'CHARACTERS' ||
      upperLine === 'CHARAKTERMODELLE' ||
      upperLine === 'BATTLELINE' ||
      upperLine === 'LINIENTRUPPEN' ||
      upperLine === 'DEDICATED TRANSPORTS' ||
      upperLine === 'ANGESCHLOSSENE TRANSPORTFAHRZEUGE' ||
      upperLine === 'OTHER DATASHEETS' ||
      upperLine === 'WEITERE DATENBLÄTTER' ||
      upperLine === 'EPIC HEROES' ||
      upperLine === 'EPISCHE HELDEN' ||
      upperLine === 'FORTIFICATIONS' ||
      upperLine === 'BEFESTIGUNGEN' ||
      upperLine === 'ATTACHED UNITS' ||
      upperLine === 'ANGESCHLOSSENE EINHEITEN'
    ) {
      seenSectionHeader = true;
      inAlliedSection = false;
      continue;
    }
    if (upperLine === 'ALLIED UNITS' || upperLine === 'VERBÜNDETE EINHEITEN') {
      seenSectionHeader = true;
      inAlliedSection = true;
      continue;
    }

    if (
      line.startsWith('Faction:') ||
      line.startsWith('Detachment:') ||
      line.startsWith('Detachment [') ||
      line.startsWith('Force Disposition:') ||
      line.startsWith('Battle Size:') ||
      line.startsWith('Show/Hide Options:') ||
      line.startsWith('Exported with') ||
      line.startsWith('Created with') ||
      line.startsWith('+') ||
      line.startsWith('===') ||
      line.startsWith('---') ||
      /detachment\s+points|kontingentspunkte|point\s+limit/i.test(line)
    ) {
      continue;
    }

    const isIndented = /^\s{2,}/.test(rawLine) || /^[◦▪▫]/.test(line);
    const isSubBullet = /^[•◦▪▫\-*]\s/.test(line);

    // Sub-lines belonging to the previous unit (Warlord, Enhancement, model bullets in GW App & NewRecruit)
    if (
      units.length > 0 &&
      (isIndented || ((format === 'gw-app' || format === 'new-recruit') && isSubBullet))
    ) {
      const prev = units[units.length - 1];
      if (/\b(?:warlord|kriegsherr)\b/i.test(line)) {
        prev.isWarlord = true;
      }
      const enhMatch = line.match(/(?:enhancements?|verbesserungen?)\s*:\s*([^(+\[\n]+)/i);
      if (enhMatch) {
        prev.enhancement = enhMatch[1].trim();
        continue;
      }
      // Don't parse indented wargear/enhancement/model sub-bullets as new units
      continue;
    }

    const m = line.match(unitLineRegex);
    if (!m) continue;

    const rawName = m[2].trim();
    const lowerRawName = rawName.toLowerCase();
    // Parse points cleanly (strip thousands dot/comma like "2.000" or "1,995")
    const pts = Number(m[3].replace(/[.,]/g, ''));
    if (!Number.isFinite(pts) || pts <= 0) continue;

    // Skip army-header total lines (e.g. "Strike Force (2000 Points)", "Einsatzverband (2.000 Punkte)")
    if (SKIP_UNIT_HEADERS.has(lowerRawName)) continue;
    if (/^(?:enhancements?|verbesserungen?):/i.test(rawName)) {
      if (units.length > 0) {
        units[units.length - 1].enhancement = rawName
          .replace(/^(?:enhancements?|verbesserungen?):/i, '')
          .trim();
      }
      continue;
    }
    // Skip top-of-list army title line before first section header if points >= 900 (any format: GW App, NewRecruit, etc.)
    if (!seenSectionHeader && idx <= 5 && pts >= 900) {
      continue;
    }
    // Skip malformed giant army-total lines anywhere in header
    if (pts >= 1500 && !allDatasheets.some((d) => normalizeUnitName(d.name) === normalizeUnitName(rawName))) {
      continue;
    }

    const modelPrefix = m[1] ? Number(m[1].replace(/\D/g, '')) : 0;
    const modelBracket = line.match(/\[(\d+)\s*Mod/i);
    let models = modelPrefix || (modelBracket ? Number(modelBracket[1]) : 0);
    const isWarlord = /warlord/i.test(line);

    // 3-step matching order (Spec 5.3)
    let datasheetId: string | null = null;
    let matchedName: string | null = null;
    let matchStep: ParsedListResult['units'][number]['matchStep'] = 'unmatched';
    let matchScore = 0;

    const searchPool = inAlliedSection ? allDatasheets : factionDatasheets;

    // Step 1: exact match in name_aliases
    const exactAlias = aliasMap.get(lowerRawName);
    if (exactAlias && exactAlias.datasheet_id) {
      const ds = allDatasheets.find((d) => d.id === exactAlias.datasheet_id);
      datasheetId = exactAlias.datasheet_id;
      matchedName = ds?.name ?? exactAlias.datasheet_id;
      matchStep = 'alias';
      matchScore = 100;
    }

    // Step 2: normalized name against datasheets.name of faction (then allied fallback across all factions)
    if (!datasheetId) {
      const normRaw = normalizeUnitName(rawName);
      const normHit =
        searchPool.find((d) => normalizeUnitName(d.name) === normRaw) ??
        allDatasheets.find((d) => normalizeUnitName(d.name) === normRaw);
      if (normHit) {
        datasheetId = normHit.id;
        matchedName = normHit.name;
        matchStep = 'normalized';
        matchScore = 100;
      }
    }

    // Step 3: fuzzy score >= 90 as unconfirmed suggestion
    if (!datasheetId) {
      let bestDs: { id: string; name: string } | null = null;
      let bestSc = 0;
      for (const d of searchPool) {
        const sc = similarityScore(rawName, d.name);
        if (sc > bestSc) {
          bestSc = sc;
          bestDs = d;
        }
      }
      matchScore = Math.round(bestSc * 10) / 10;
      if (bestDs && bestSc >= 90) {
        datasheetId = bestDs.id;
        matchedName = bestDs.name;
        matchStep = 'fuzzy_suggested';
      } else {
        matchStep = 'unmatched';
      }
    }

    // Infer model count from Wahapedia cost tier closest to listed pts if not explicitly in header
    if (models <= 0 && datasheetId) {
      const dsCosts = costsByDs.get(datasheetId);
      if (dsCosts && dsCosts.length > 0) {
        let bestTier = dsCosts[0];
        let bestDiff = Math.abs(dsCosts[0].pts - pts);
        for (const c of dsCosts) {
          const diff = Math.abs(c.pts - pts);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestTier = c;
          }
        }
        models = bestTier.models;
      }
    }
    if (models <= 0) models = 1;

    totalPts += pts;
    units.push({
      rawName,
      datasheetId,
      matchedName,
      matchStep,
      matchScore,
      pts,
      models,
      enhancement: '',
      isWarlord,
    });
  }

  if (saveToDb && units.length > 0) {
    const insAlias = db.prepare(
      `INSERT OR IGNORE INTO name_aliases (source, raw_name, datasheet_id, confirmed, match_score, faction_id)
       VALUES ('manual-parser', ?, ?, 0, ?, ?)`
    );

    const tx = db.transaction(() => {
      // Remove demo tournament data automatically so real lists are never mixed with demo tournaments
      purgeDemoTournaments(db);

      // Ensure manual event exists
      db.prepare(
        `INSERT OR IGNORE INTO events (id, source, source_id, name, country, start_date, players, rounds, concluded, list_coverage, fetched_at)
         VALUES (?, 'manual', ?, 'Manuell importierte Listen', 'DE', ?, 16, 5, 1, 1.0, ?)`
      ).run(eventId, eventId, new Date().toISOString().slice(0, 10), new Date().toISOString());

      const listId = `manual_${Date.now()}`;
      const pHash = hashHeraldPlayer(listId);
      const allMatched = units.every((u) => u.datasheetId !== null);
      const anyMatched = units.some((u) => u.datasheetId !== null);
      const status = allMatched ? 'ok' : anyMatched ? 'partial' : 'failed';

      db.prepare(
        `INSERT INTO participants (event_id, player_hash, faction_id, detachment_id, placement, wins, losses, draws, top_cut, dropped)
         VALUES (?, ?, ?, ?, 1, 5, 0, 0, 1, 0)`
      ).run(eventId, pHash, factionId, detachmentId);

      db.prepare(
        `INSERT INTO lists (id, event_id, player_hash, raw_text, faction_id, detachment_id, disposition, total_pts, parse_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(listId, eventId, pHash, rawText, factionId, detachmentId, disposition, totalPts, status);

      const insLU = db.prepare(
        `INSERT INTO list_units (list_id, datasheet_id, models, pts, wargear, enhancement, is_warlord, match_score)
         VALUES (?, ?, ?, ?, '{}', ?, ?, ?)`
      );

      for (const u of units) {
        if (u.matchStep === 'fuzzy_suggested' || u.matchStep === 'unmatched') {
          insAlias.run(u.rawName, u.datasheetId, u.matchScore, factionId);
        }
        if (u.datasheetId) {
          insLU.run(listId, u.datasheetId, u.models, u.pts, u.enhancement || '', u.isWarlord ? 1 : 0, u.matchScore);
        }
      }
      syncListAttachmentsForLists([{ id: listId, rawText, factionId }], snapshot, db);
    });
    tx();
  }

  return {
    format,
    factionId,
    detachmentId,
    detachmentName,
    disposition,
    totalPts,
    units,
  };
}
