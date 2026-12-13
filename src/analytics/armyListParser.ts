import { FORCE_DISPOSITIONS, ForceDisposition } from '../engine/rules';
import { DatasheetFull, Faction, NameAlias } from '../types/domain';
import { addUnitToDraftList } from '../lib/draftListStore';
import { DraftListEntry } from './listCheck';
import {
  generateLoadoutVariants,
  getDatasheetBasePts,
  getDatasheetSubFaction,
} from './mathhammer';

export interface ParsedWeaponEntry {
  name: string;
  count: number;
}

export interface ParsedAppUnitMatch {
  rawName: string;
  parsedPts: number;
  parsedModels: number | null;
  datasheet: DatasheetFull;
  resolvedUnitSize: number;
  resolvedVariantLabel: string;
  resolvedPts: number;
  parsedWeapons: ParsedWeaponEntry[];
  isWarlord: boolean;
  enhancement: string;
  attachedRole?: 'leader' | 'bodyguard' | 'support';
  attachedGroupIndex?: number;
}

export interface ParsedAppListResult {
  listName: string;
  detectedFactionId: string | null;
  detectedFactionName: string;
  detectedSubFaction: string | null;
  detectedDetachment: string;
  detectedDisposition: ForceDisposition | '';
  detectedPtsLimit: number | null;
  declaredTotalPts: number | null;
  resolvedTotalPts: number;
  entries: DraftListEntry[];
  matchedUnits: ParsedAppUnitMatch[];
  unmatchedUnits: Array<{ rawName: string; pts: number; reason: string }>;
  notes: string[];
}

interface RawUnitBlock {
  rawName: string;
  parsedPts: number;
  section: string;
  attachedGroupIndex: number | null;
  attachedRole: 'leader' | 'bodyguard' | 'support' | null;
  isWarlord: boolean;
  enhancement: string;
  modelGroups: Array<{ name: string; count: number }>;
  weapons: ParsedWeaponEntry[];
}

const SM_CHAPTERS = [
  'Dark Angels',
  'Blood Angels',
  'Space Wolves',
  'Black Templars',
  'Deathwatch',
  'Ultramarines',
  'Salamanders',
  'Iron Hands',
  'Imperial Fists',
  'White Scars',
  'Raven Guard',
] as const;

const FACTION_SYNONYMS: Array<[string, string]> = [
  ['chaos space marines', 'CSM'],
  ['heretic astartes', 'CSM'],
  ['adeptus astartes', 'SM'],
  ['space marines', 'SM'],
  ['adeptus custodes', 'AC'],
  ['adepta sororitas', 'AS'],
  ['sisters of battle', 'AS'],
  ['adeptus mechanicus', 'AdM'],
  ['astra militarum', 'AM'],
  ['imperial guard', 'AM'],
  ['aeldari', 'AE'],
  ['craftworlds', 'AE'],
  ['drukhari', 'DRU'],
  ['dark eldar', 'DRU'],
  ['chaos daemons', 'CD'],
  ['legiones daemonica', 'CD'],
  ['chaos knights', 'QT'],
  ['imperial knights', 'QI'],
  ['death guard', 'DG'],
  ['thousand sons', 'TS'],
  ['world eaters', 'WE'],
  ['emperors children', 'EC'],
  ['genestealer cults', 'GC'],
  ['grey knights', 'GK'],
  ['imperial agents', 'AoI'],
  ['agents of the imperium', 'AoI'],
  ['leagues of votann', 'LoV'],
  ['necrons', 'NEC'],
  ['orks', 'ORK'],
  ['tau empire', 'TAU'],
  ['tyranids', 'TYR'],
];

const DISPOSITION_SYNONYMS: Array<[string, ForceDisposition]> = [
  ['take and hold', 'Take and Hold'],
  ['einnehmen und halten', 'Take and Hold'],
  ['purge the foe', 'Purge the Foe'],
  ['losche den feind aus', 'Purge the Foe'],
  ['loesche den feind aus', 'Purge the Foe'],
  ['disruption', 'Disruption'],
  ['storung', 'Disruption'],
  ['stoerung', 'Disruption'],
  ['reconnaissance', 'Reconnaissance'],
  ['aufklarung', 'Reconnaissance'],
  ['aufklaerung', 'Reconnaissance'],
  ['priority assets', 'Priority Assets'],
  ['vorrangige ziele', 'Priority Assets'],
];

const NON_MODEL_TOKENS = [
  'watcher in the dark',
  'aspect shrine token',
  'armorium cherub',
  'cherub',
  'ammo runt',
  'bomb squig',
  'grot oiler',
  'distraction grot',
  'homing beacon',
  'teleport homer',
  'plasma syphon',
  'plaguebearer icon',
  'nurgling',
  'drones',
  'gun drone',
  'shield drone',
  'marker drone',
  'missile drone',
  'guardian drone',
];

function normName(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’'`´]/g, '')
    .replace(/[\-\u2010-\u2015_/.,:;()[\]+]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactName(raw: string): string {
  return normName(raw).replace(/\s+/g, '');
}

function parseIntPoints(rawNum: string): number {
  const digits = rawNum.replace(/[.,\s]/g, '');
  const n = Number(digits);
  return Number.isFinite(n) ? n : 0;
}

function isSectionHeaderLine(trimmed: string): string | null {
  const cleaned = trimmed.replace(/[^A-Za-zÄÖÜäöüß\s]/g, '').trim().toUpperCase();
  if (!cleaned) return null;
  if (cleaned === 'ATTACHED UNITS' || cleaned === 'ANGESCHLOSSENE EINHEITEN') return 'ATTACHED UNITS';
  if (
    cleaned === 'CHARACTER' ||
    cleaned === 'CHARACTERS' ||
    cleaned === 'CHARAKTERMODELLE' ||
    cleaned === 'EPIC HEROES' ||
    cleaned === 'EPISCHE HELDEN'
  ) {
    return 'CHARACTERS';
  }
  if (cleaned === 'BATTLELINE' || cleaned === 'LINIENTRUPPEN') return 'BATTLELINE';
  if (
    cleaned === 'DEDICATED TRANSPORTS' ||
    cleaned === 'ANGESCHLOSSENE TRANSPORTFAHRZEUGE'
  ) {
    return 'DEDICATED TRANSPORTS';
  }
  if (cleaned === 'OTHER DATASHEETS' || cleaned === 'ANDERE DATENBLÄTTER' || cleaned === 'ANDERE DATENBLATTER') {
    return 'OTHER DATASHEETS';
  }
  if (cleaned === 'ALLIED UNITS' || cleaned === 'VERBÜNDETE EINHEITEN' || cleaned === 'VERBUENDETE EINHEITEN') {
    return 'ALLIED UNITS';
  }
  if (cleaned === 'FORTIFICATIONS' || cleaned === 'BEFESTIGUNGEN') return 'FORTIFICATIONS';
  return null;
}

function detectDispositionFromLine(line: string): ForceDisposition | '' {
  const n = normName(line);
  for (const disp of FORCE_DISPOSITIONS) {
    if (n === normName(disp) || n.includes(`disposition ${normName(disp)}`)) {
      return disp;
    }
  }
  for (const [syn, disp] of DISPOSITION_SYNONYMS) {
    if (n === syn || n.endsWith(` ${syn}`) || n.includes(`disposition ${syn}`)) {
      return disp;
    }
  }
  return '';
}

function detectPtsLimitFromLine(line: string): number | null {
  const m = line.match(
    /(?:incursion|überfall|ueberfall|strike\s+force|einsatzverband|onslaught|ansturm|battle\s+size)\s*(?::|\()?\s*(\d[\d.,]*)\s*(?:points?|pts?|punkte)\)?/i
  );
  if (!m) return null;
  const val = parseIntPoints(m[1]);
  if (val === 1000 || val === 2000 || val === 3000) return val;
  if (val > 0 && val <= 1250) return 1000;
  if (val > 1250 && val <= 2500) return 2000;
  if (val > 2500) return 3000;
  return null;
}

function detectFactionFromHeader(
  headerLines: string[],
  factions: Faction[]
): { factionId: string | null; subFaction: string | null } {
  let factionId: string | null = null;
  let subFaction: string | null = null;

  const factionByNorm = new Map<string, string>();
  for (const f of factions) {
    factionByNorm.set(normName(f.name), f.id);
  }
  // Sort longest synonym first so "chaos space marines" beats "space marines"
  const sortedSynonyms = [...FACTION_SYNONYMS].sort((a, b) => b[0].length - a[0].length);

  for (const rawLine of headerLines) {
    const clean = rawLine.replace(/^\s*[+*•\-]+\s*/, '').trim();
    if (!clean) continue;
    const n = normName(clean);

    // Check Space Marine chapters first
    for (const ch of SM_CHAPTERS) {
      const chNorm = normName(ch);
      if (n === chNorm || n.endsWith(` ${chNorm}`) || n.includes(`adeptus astartes ${chNorm}`)) {
        subFaction = ch;
        factionId = 'SM';
      }
    }

    if (factionId) continue;

    // Exact faction name match from Wahapedia catalog
    if (factionByNorm.has(n)) {
      factionId = factionByNorm.get(n)!;
      continue;
    }

    // Synonym match (exact line or "+ FACTION KEYWORD: ...")
    for (const [syn, fId] of sortedSynonyms) {
      if (n === syn || n.includes(`faction keyword ${syn}`) || n.endsWith(` ${syn}`)) {
        factionId = fId;
        break;
      }
    }
  }

  return { factionId, subFaction };
}

function levenshteinBounded(a: string, b: string, maxDist: number): number {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function pickBestCandidateFromPool(
  rawName: string,
  parsedPts: number,
  parsedWeapons: ParsedWeaponEntry[],
  pool: DatasheetFull[],
  preferredSubFaction: string | null
): DatasheetFull | null {
  if (pool.length === 0) return null;
  const qNorm = normName(rawName);
  const qCompact = compactName(rawName);
  const qSingular = qNorm.endsWith('s') ? qNorm.slice(0, -1) : qNorm;

  const tieBreak = (candidates: DatasheetFull[]): DatasheetFull => {
    if (candidates.length === 1) return candidates[0];
    const weaponNamesNorm = new Set(parsedWeapons.map((w) => normName(w.name)));

    return [...candidates].sort((a, b) => {
      const sfA = getDatasheetSubFaction(a);
      const sfB = getDatasheetSubFaction(b);

      // Prefer chapter-matching or core Adeptus Astartes datasheet over e.g. Black Templars duplicate
      const chScore = (sf: string) => {
        if (preferredSubFaction && sf === preferredSubFaction) return 3;
        if (sf === 'Adeptus Astartes' || sf === '') return 2;
        return 1;
      };
      const csDiff = chScore(sfB) - chScore(sfA);
      if (csDiff !== 0) return csDiff;

      // Weapon overlap (e.g. Multi-melta distinguishes Black Templars vehicles)
      const wScore = (ds: DatasheetFull) =>
        ds.weapons.reduce((acc, w) => (weaponNamesNorm.has(normName(w.name)) ? acc + 1 : acc), 0);
      const wsDiff = wScore(b) - wScore(a);
      if (wsDiff !== 0) return wsDiff;

      // Closest points match
      const ptsDiff = (ds: DatasheetFull) =>
        ds.costs.length > 0
          ? Math.min(...ds.costs.map((c) => Math.abs(c.pts - parsedPts)))
          : 9999;
      return ptsDiff(a) - ptsDiff(b);
    })[0];
  };

  // 1. Exact normalized / compact name match
  const exact = pool.filter((d) => normName(d.name) === qNorm || compactName(d.name) === qCompact);
  if (exact.length > 0) return tieBreak(exact);

  // 2. Singular/plural exact match
  const singular = pool.filter((d) => {
    const dn = normName(d.name);
    const ds = dn.endsWith('s') ? dn.slice(0, -1) : dn;
    return ds === qSingular;
  });
  if (singular.length > 0) return tieBreak(singular);

  // 3. Fuzzy token / edit distance match
  const qTokens = qNorm.split(' ').filter(Boolean);
  let bestScore = 0;
  let bestMatches: DatasheetFull[] = [];

  for (const ds of pool) {
    const dNorm = normName(ds.name);
    const dCompact = compactName(ds.name);

    const maxLen = Math.max(qCompact.length, dCompact.length);
    const maxAllowedEdit = Math.max(1, Math.floor(maxLen * 0.18));
    const ed = levenshteinBounded(qCompact, dCompact, maxAllowedEdit);
    let score = ed <= maxAllowedEdit ? 1 - ed / Math.max(1, maxLen) : 0;

    if (score === 0 && qTokens.length > 0) {
      const dTokens = dNorm.split(' ').filter(Boolean);
      const common = qTokens.filter((t) => dTokens.includes(t)).length;
      const jaccard = common / Math.max(1, new Set([...qTokens, ...dTokens]).size);
      if (jaccard >= 0.72) score = jaccard * 0.92;
    }

    if (score >= 0.8) {
      if (score > bestScore + 0.001) {
        bestScore = score;
        bestMatches = [ds];
      } else if (Math.abs(score - bestScore) <= 0.001) {
        bestMatches.push(ds);
      }
    }
  }

  return bestMatches.length > 0 ? tieBreak(bestMatches) : null;
}

function resolveDatasheetForUnit(
  block: RawUnitBlock,
  detectedFactionId: string | null,
  detectedSubFaction: string | null,
  allDatasheets: DatasheetFull[],
  aliasMap: Map<string, string>,
  dsById: Map<string, DatasheetFull>
): DatasheetFull | null {
  const isAllied = block.section === 'ALLIED UNITS';

  if (detectedFactionId && !isAllied) {
    const factionPool = allDatasheets.filter((d) => d.faction_id === detectedFactionId);

    // If Space Marines with a detected chapter, search chapter + core Adeptus Astartes first
    if (detectedFactionId === 'SM' && detectedSubFaction) {
      const allowed = new Set(['Adeptus Astartes', detectedSubFaction]);
      const chapterPool = factionPool.filter((d) => allowed.has(getDatasheetSubFaction(d)));
      const hit = pickBestCandidateFromPool(
        block.rawName,
        block.parsedPts,
        block.weapons,
        chapterPool,
        detectedSubFaction
      );
      if (hit) return hit;
    }

    const factionHit = pickBestCandidateFromPool(
      block.rawName,
      block.parsedPts,
      block.weapons,
      factionPool,
      detectedSubFaction
    );
    if (factionHit) return factionHit;
  }

  // Confirmed alias table fallback
  const aliasId = aliasMap.get(normName(block.rawName));
  if (aliasId && dsById.has(aliasId)) {
    return dsById.get(aliasId)!;
  }

  // Global fallback (covers Allied Units or pastes without a faction header)
  return pickBestCandidateFromPool(
    block.rawName,
    block.parsedPts,
    block.weapons,
    allDatasheets,
    detectedSubFaction
  );
}

function resolveUnitSizeForBlock(block: RawUnitBlock, ds: DatasheetFull): {
  unitSize: number;
  parsedModels: number | null;
} {
  const validCosts = [...ds.costs].filter((c) => c.models > 0).sort((a, b) => a.models - b.models);
  const nonTokenGroups = block.modelGroups.filter(
    (g) => !NON_MODEL_TOKENS.some((tok) => normName(g.name).includes(tok))
  );
  const sumModels = nonTokenGroups.reduce((acc, g) => acc + g.count, 0);
  const parsedModels = sumModels > 0 ? sumModels : null;

  if (validCosts.length === 0) {
    return { unitSize: parsedModels ?? 1, parsedModels };
  }
  if (validCosts.length === 1) {
    return { unitSize: validCosts[0].models, parsedModels };
  }

  // 1. Exact match from model count bullets (e.g. 1x Scout Sergeant + 4x Scout = 5)
  if (parsedModels !== null) {
    const exactModelCost = validCosts.find((c) => c.models === parsedModels);
    if (exactModelCost) {
      return { unitSize: exactModelCost.models, parsedModels };
    }
  }

  // 2. Match via declared points against datasheet cost brackets
  if (block.parsedPts > 0) {
    const underOrNear = validCosts.filter((c) => c.pts <= block.parsedPts + 5);
    const pool = underOrNear.length > 0 ? underOrNear : validCosts;
    const bestByPts = [...pool].sort(
      (a, b) => Math.abs(a.pts - block.parsedPts) - Math.abs(b.pts - block.parsedPts)
    )[0];
    if (bestByPts) {
      return { unitSize: bestByPts.models, parsedModels };
    }
  }

  // 3. Snap parsedModels to closest available cost size
  if (parsedModels !== null) {
    const closest = [...validCosts].sort(
      (a, b) => Math.abs(a.models - parsedModels) - Math.abs(b.models - parsedModels)
    )[0];
    return { unitSize: closest.models, parsedModels };
  }

  return { unitSize: validCosts[0].models, parsedModels: null };
}

function weaponMatchesParsedList(weaponName: string, parsedWeapons: ParsedWeaponEntry[]): boolean {
  const wNorm = normName(weaponName);
  const wBase = normName(weaponName.split(/\s[-–—]\s/)[0]);

  for (const pw of parsedWeapons) {
    const pNorm = normName(pw.name);
    const pBase = normName(pw.name.split(/\s[-–—]\s/)[0]);
    if (wNorm === pNorm || wBase === pNorm || wNorm === pBase || wBase === pBase) {
      return true;
    }
    // Singular/plural match (e.g. "Power Weapons" vs "Power Weapon")
    const wSing = wBase.endsWith('s') ? wBase.slice(0, -1) : wBase;
    const pSing = pBase.endsWith('s') ? pBase.slice(0, -1) : pBase;
    if (wSing.length >= 4 && wSing === pSing) {
      return true;
    }
  }
  return false;
}

function resolveVariantForBlock(
  block: RawUnitBlock,
  ds: DatasheetFull,
  unitSize: number
): { variantLabel: string; resolvedPts: number } {
  const variants = generateLoadoutVariants(ds, 'both', unitSize, true);
  if (variants.length === 0) {
    return { variantLabel: '', resolvedPts: getDatasheetBasePts(ds) };
  }
  if (variants.length === 1 || block.weapons.length === 0) {
    return { variantLabel: variants[0].variantLabel || '', resolvedPts: variants[0].pts };
  }

  // Find weapons that are common to ALL variants so distinctive weapons carry the real signal
  const weaponPresenceCount = new Map<string, number>();
  for (const v of variants) {
    const uniq = new Set(v.weapons.map((w) => normName(w.name)));
    for (const wn of uniq) {
      weaponPresenceCount.set(wn, (weaponPresenceCount.get(wn) ?? 0) + 1);
    }
  }

  let bestIdx = 0;
  let bestScore = -Infinity;

  variants.forEach((v, idx) => {
    let score = 0;
    const uniqWeapons = new Set(v.weapons.map((w) => w.name));
    for (const wName of uniqWeapons) {
      const wn = normName(wName);
      const isDistinctive = (weaponPresenceCount.get(wn) ?? 0) < variants.length;
      const matched = weaponMatchesParsedList(wName, block.weapons);
      if (isDistinctive) {
        score += matched ? 4 : -2;
      } else if (matched) {
        score += 0.5;
      }
    }

    // Also reward direct variantLabel match (e.g. "Power Weapon", "Macro Plasma Incinerator")
    if (v.variantLabel) {
      if (weaponMatchesParsedList(v.variantLabel, block.weapons)) {
        score += 3;
      }
    }

    // Small points tie-breaker when weapons match equally (e.g. Supercharge vs Standard or +10pt wargear)
    if (block.parsedPts > 0 && v.pts === block.parsedPts) {
      score += 1.5;
    }
    // Prefer default variant slightly on exact ties
    if (idx === 0) score += 0.1;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });

  const chosen = variants[bestIdx];
  return {
    variantLabel: chosen.variantLabel || '',
    resolvedPts: chosen.pts,
  };
}

function parseRawUnitBlocks(rawText: string): {
  headerLines: string[];
  listName: string;
  declaredTotalPts: number | null;
  blocks: RawUnitBlock[];
} {
  const normalizedText = rawText.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ');
  const lines = normalizedText.split('\n');

  const headerLines: string[] = [];
  const blocks: RawUnitBlock[] = [];
  let inSections = false;
  let currentSection = '';
  let currentAttachedGroup: number | null = null;
  let nextAttachedGroupId = 1;
  let currentBlock: RawUnitBlock | null = null;

  const unitHeaderRe =
    /^(?:Char\d+:\s*)?(?:(\d+)x?\s+)?(.+?)\s*(?:\(|\[)(\d[\d.,]*)\s*(?:points?|pts?|punkte)(?:\)|\])\s*$/i;
  const bulletCountRe = /^(\d+)x?\s+(.+)$/i;

  const isFooterOrNoise = (trimmed: string) =>
    /^exported\s+with\s+app/i.test(trimmed) ||
    /^exportiert\s+mit\s+app/i.test(trimmed) ||
    /^created\s+with\s+/i.test(trimmed) ||
    /^\+{5,}$/.test(trimmed) ||
    /^[-–—=]{4,}$/.test(trimmed);

  // Extract list title & total points from first non-empty line if applicable
  let listName = '';
  let declaredTotalPts: number | null = null;
  const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0 && !isFooterOrNoise(l.trim()));
  if (firstNonEmptyIdx >= 0) {
    const firstTrim = lines[firstNonEmptyIdx].trim();
    const titleMatch = firstTrim.match(/^(.+?)\s*\((\d[\d.,]*)\s*(?:points?|pts?|punkte)\)\s*$/i);
    if (titleMatch && !isSectionHeaderLine(firstTrim)) {
      listName = titleMatch[1].trim();
      declaredTotalPts = parseIntPoints(titleMatch[2]);
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (isFooterOrNoise(trimmed)) continue;

    // Check section headers
    const sec = isSectionHeaderLine(trimmed);
    if (sec) {
      inSections = true;
      currentSection = sec;
      currentBlock = null;
      if (sec !== 'ATTACHED UNITS') currentAttachedGroup = null;
      continue;
    }

    // Check "Attached Unit N" / "Angeschlossene Einheit N"
    if (/^(?:attached\s+unit|angeschlossene\s+einheit)\s+\d+/i.test(trimmed)) {
      inSections = true;
      currentSection = 'ATTACHED UNITS';
      currentAttachedGroup = nextAttachedGroupId++;
      currentBlock = null;
      continue;
    }

    // Header metadata lines before the first section or unit
    const leadingSpaces = rawLine.length - rawLine.trimStart().length;
    const isBullet = /^[•◦▪▫\-*]\s*/.test(trimmed);

    if (!inSections) {
      if (i === firstNonEmptyIdx && listName) {
        headerLines.push(trimmed);
        continue;
      }
      // Check if user pasted raw units directly without section headers (after header block)
      const looksLikeBattleSize = detectPtsLimitFromLine(trimmed) !== null;
      const looksLikeDetachmentPts = /\(\d+\s*(?:detachment\s+points?|kontingentspunkte)\)/i.test(trimmed);
      if (
        !looksLikeBattleSize &&
        !looksLikeDetachmentPts &&
        !isBullet &&
        leadingSpaces === 0 &&
        unitHeaderRe.test(trimmed) &&
        headerLines.length >= 2
      ) {
        inSections = true;
        currentSection = 'OTHER DATASHEETS';
      } else {
        headerLines.push(trimmed);
        continue;
      }
    }

    // Inside sections: detect new unit header (non-indented, non-bullet, has "(N points)")
    if (leadingSpaces <= 1 && !isBullet) {
      const m = trimmed.match(unitHeaderRe);
      if (m) {
        const prefixCount = m[1] ? Number(m[1]) : null;
        const unitName = m[2].trim();
        const pts = parseIntPoints(m[3]);
        currentBlock = {
          rawName: unitName,
          parsedPts: pts,
          section: currentSection,
          attachedGroupIndex: currentAttachedGroup,
          attachedRole: null,
          isWarlord: false,
          enhancement: '',
          modelGroups:
            prefixCount && prefixCount > 1 ? [{ name: unitName, count: prefixCount }] : [],
          weapons: [],
        };
        blocks.push(currentBlock);
        continue;
      }
    }

    // Child lines of current unit block
    if (!currentBlock) continue;

    const cleanBullet = trimmed.replace(/^[•◦▪▫\-*]\s*/, '').trim();
    if (!cleanBullet) continue;

    if (/^(?:warlord|kriegsherr)$/i.test(cleanBullet)) {
      currentBlock.isWarlord = true;
      continue;
    }

    const enhMatch = cleanBullet.match(/^(?:enhancements?|verbesserungen?)\s*:\s*(.+)$/i);
    if (enhMatch) {
      currentBlock.enhancement = enhMatch[1].replace(/\s*\(\+?\d+\s*(?:pts?|points?|punkte)\)\s*$/i, '').trim();
      continue;
    }

    const roleMatch = cleanBullet.match(/^(?:attached\s+as|angeschlossen\s+als)\s*:\s*(.+)$/i);
    if (roleMatch) {
      const rt = roleMatch[1].toLowerCase();
      if (rt.includes('bodyguard') || rt.includes('leibwächter') || rt.includes('leibwaechter')) {
        currentBlock.attachedRole = 'bodyguard';
      } else if (rt.includes('support') || rt.includes('unterstützung') || rt.includes('unterstuetzung')) {
        currentBlock.attachedRole = 'support';
      } else if (rt.includes('leader') || rt.includes('anführer') || rt.includes('anfuehrer')) {
        currentBlock.attachedRole = 'leader';
      }
      continue;
    }

    // Determine whether this is a Level-1 model header (followed by deeper indented weapon lines)
    // vs a weapon/wargear entry.
    const countMatch = cleanBullet.match(bulletCountRe);
    if (countMatch) {
      const cnt = Number(countMatch[1]) || 1;
      const itemName = countMatch[2].trim();

      // Peek at next non-empty line indentation
      let nextIndent = 0;
      let nextIsBullet = false;
      for (let j = i + 1; j < lines.length; j++) {
        const nxtRaw = lines[j];
        const nxtTrim = nxtRaw.trim();
        if (!nxtTrim) break;
        nextIndent = nxtRaw.length - nxtRaw.trimStart().length;
        nextIsBullet = /^[•◦▪▫\-*]\s*/.test(nxtTrim);
        break;
      }

      // In GW 40k App:
      //   • 4x Deathwing Knights    (indent 2, bullet)
      //     • 4x Power Weapon       (indent 4, bullet)  -> parent is a model group!
      // vs
      //   • 1x Arma Luminis         (indent 2, bullet)
      //     1x Fealty               (indent 4, NO bullet!) -> both are weapons on a single model!
      const isModelGroup = isBullet && leadingSpaces <= 3 && nextIsBullet && nextIndent > leadingSpaces;
      if (isModelGroup) {
        currentBlock.modelGroups.push({ name: itemName, count: cnt });
      } else {
        currentBlock.weapons.push({ name: itemName, count: cnt });
      }
    }
  }

  return { headerLines, listName, declaredTotalPts, blocks };
}

/**
 * Parses a pasted Warhammer 40,000 Official App army list (EN or DE, plus standard text formats)
 * directly into Listen-Check DraftListEntry items with automatic faction, chapter, unit size,
 * weapon variant, and 11th-Ed Attached Unit leader resolution.
 */
export function parseWarhammerAppList(
  rawText: string,
  allDatasheets: DatasheetFull[],
  factions: Faction[],
  nameAliases: NameAlias[] = []
): ParsedAppListResult {
  const { headerLines, listName, declaredTotalPts, blocks } = parseRawUnitBlocks(rawText);

  let { factionId: detectedFactionId, subFaction: detectedSubFaction } = detectFactionFromHeader(
    headerLines,
    factions
  );

  let detectedPtsLimit: number | null = null;
  let detectedDisposition: ForceDisposition | '' = '';
  let detectedDetachment = '';

  for (const hl of headerLines) {
    const clean = hl.replace(/^\s*[+*•\-]+\s*/, '').trim();
    if (!clean) continue;

    if (detectedPtsLimit === null) {
      const lim = detectPtsLimitFromLine(clean);
      if (lim !== null) {
        detectedPtsLimit = lim;
        continue;
      }
    }

    if (!detectedDisposition) {
      const disp = detectDispositionFromLine(clean);
      if (disp) {
        detectedDisposition = disp;
        continue;
      }
    }

    if (
      !detectedDetachment &&
      (/\(\d+\s*(?:detachment\s+points?|kontingentspunkte)\)/i.test(clean) ||
        /^detachment\s*:/i.test(clean))
    ) {
      detectedDetachment = clean.replace(/^detachment\s*:\s*/i, '').trim();
    }
  }

  const dsById = new Map(allDatasheets.map((d) => [d.id, d]));
  const aliasMap = new Map<string, string>();
  for (const a of nameAliases) {
    if (a.datasheet_id && a.confirmed) {
      aliasMap.set(normName(a.raw_name), a.datasheet_id);
    }
  }

  const matchedUnits: ParsedAppUnitMatch[] = [];
  const unmatchedUnits: Array<{ rawName: string; pts: number; reason: string }> = [];
  const notes: string[] = [];

  for (const block of blocks) {
    const ds = resolveDatasheetForUnit(
      block,
      detectedFactionId,
      detectedSubFaction,
      allDatasheets,
      aliasMap,
      dsById
    );
    if (!ds) {
      unmatchedUnits.push({
        rawName: block.rawName,
        pts: block.parsedPts,
        reason: 'Kein passendes Datasheet im aktiven Snapshot gefunden',
      });
      continue;
    }

    const { unitSize, parsedModels } = resolveUnitSizeForBlock(block, ds);
    const { variantLabel, resolvedPts } = resolveVariantForBlock(block, ds, unitSize);

    matchedUnits.push({
      rawName: block.rawName,
      parsedPts: block.parsedPts,
      parsedModels,
      datasheet: ds,
      resolvedUnitSize: unitSize,
      resolvedVariantLabel: variantLabel,
      resolvedPts,
      parsedWeapons: block.weapons,
      isWarlord: block.isWarlord,
      enhancement: block.enhancement,
      attachedRole: block.attachedRole ?? undefined,
      attachedGroupIndex: block.attachedGroupIndex ?? undefined,
    });
  }

  // If header didn't specify a faction, infer majority faction (and SM chapter) from matched units
  if (!detectedFactionId && matchedUnits.length > 0) {
    const counts = new Map<string, number>();
    for (const mu of matchedUnits) {
      counts.set(mu.datasheet.faction_id, (counts.get(mu.datasheet.faction_id) ?? 0) + 1);
    }
    const topFaction = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    detectedFactionId = topFaction;
  }

  if (detectedFactionId === 'SM' && !detectedSubFaction) {
    for (const mu of matchedUnits) {
      const sf = getDatasheetSubFaction(mu.datasheet);
      if (sf && sf !== 'Adeptus Astartes') {
        detectedSubFaction = sf;
        break;
      }
    }
  }

  // Build DraftListEntry[] preserving 11th-Ed Attached Units and aggregating identical squads
  let entries: DraftListEntry[] = [];
  const consumedIndices = new Set<number>();

  // 1. Handle Attached Unit groups
  const groupsMap = new Map<number, Array<{ idx: number; item: ParsedAppUnitMatch }>>();
  matchedUnits.forEach((item, idx) => {
    if (item.attachedGroupIndex !== undefined) {
      const arr = groupsMap.get(item.attachedGroupIndex);
      if (arr) arr.push({ idx, item });
      else groupsMap.set(item.attachedGroupIndex, [{ idx, item }]);
    }
  });

  for (const grpItems of groupsMap.values()) {
    const bodyguards = grpItems.filter((g) => g.item.attachedRole === 'bodyguard');
    const leaders = grpItems.filter(
      (g) => g.item.attachedRole === 'leader' || g.item.attachedRole === 'support'
    );

    if (bodyguards.length >= 1 && leaders.length >= 1) {
      const bg = bodyguards[0];
      const primaryLeader =
        leaders.find((l) => l.item.attachedRole === 'leader') ?? leaders[0];

      consumedIndices.add(bg.idx);
      consumedIndices.add(primaryLeader.idx);

      entries = addUnitToDraftList(entries, {
        datasheetId: bg.item.datasheet.id,
        unitSize: bg.item.resolvedUnitSize,
        variantLabel: bg.item.resolvedVariantLabel || undefined,
        leaderId: primaryLeader.item.datasheet.id,
      });

      // Any extra support/2nd leader in the same attached group -> add standalone + note
      for (const extra of leaders) {
        if (extra.idx === primaryLeader.idx) continue;
        consumedIndices.add(extra.idx);
        entries = addUnitToDraftList(entries, {
          datasheetId: extra.item.datasheet.id,
          unitSize: extra.item.resolvedUnitSize,
          variantLabel: extra.item.resolvedVariantLabel || undefined,
          leaderId: null,
        });
        notes.push(
          `Zusätzlicher Leader „${extra.item.datasheet.name}“ wurde als eigener Eintrag übernommen (Listen-Check unterstützt 1 Leader pro Trupp).`
        );
      }
    }
  }

  // 2. Add all remaining units
  matchedUnits.forEach((item, idx) => {
    if (consumedIndices.has(idx)) return;
    entries = addUnitToDraftList(entries, {
      datasheetId: item.datasheet.id,
      unitSize: item.resolvedUnitSize,
      variantLabel: item.resolvedVariantLabel || undefined,
      leaderId: null,
    });
  });

  const resolvedTotalPts = matchedUnits.reduce((sum, u) => sum + u.resolvedPts, 0);
  const detectedFactionName =
    (detectedFactionId && factions.find((f) => f.id === detectedFactionId)?.name) ||
    detectedFactionId ||
    'Unbekannt';

  if (
    declaredTotalPts !== null &&
    resolvedTotalPts > 0 &&
    Math.abs(declaredTotalPts - resolvedTotalPts) >= 5
  ) {
    notes.push(
      `Punktedifferenz zur 40k App (${declaredTotalPts} Pkt vs. ${resolvedTotalPts} Pkt im Listen-Check) – meist durch Enhancements, Wargear-Optionen oder ein neueres Punkte-Update.`
    );
  }

  return {
    listName,
    detectedFactionId,
    detectedFactionName,
    detectedSubFaction,
    detectedDetachment,
    detectedDisposition,
    detectedPtsLimit,
    declaredTotalPts,
    resolvedTotalPts,
    entries,
    matchedUnits,
    unmatchedUnits,
    notes,
  };
}
