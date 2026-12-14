import {
  BuffCategory,
  KeywordRestrictionSpec,
  StructuredBuffRule,
} from '../types/domain';
import { cleanUnitBuffs, UnitBuffs } from '../engine/unitBuffs';

// =============================================================================
// COPYRIGHT-SAFE MECHANICAL RULE PARSER
// =============================================================================
// Transforms Wahapedia CSV rows (Stratagems, Detachment Abilities, Enhancements,
// Faction Abilities) into strictly normalized German mechanical structures.
// NEVER copies or stores verbatim rule prose or flavor text.
// =============================================================================

const CANONICAL_KEYWORDS: string[] = [
  // Core unit types & roles
  'INFANTRY',
  'MOUNTED',
  'VEHICLE',
  'MONSTER',
  'WALKER',
  'CHARACTER',
  'EPIC HERO',
  'BATTLELINE',
  'DEDICATED TRANSPORT',
  'TRANSPORT',
  'AIRCRAFT',
  'FLY',
  'TITANIC',
  'TOWERING',
  'BEAST',
  'BEASTS',
  'SWARM',
  'PSYKER',
  'GRENADES',
  'SMOKE',
  'PRIMARCH',
  'DAEMON',
  'ARTILLERY',
  'FORTIFICATION',
  'CAVALRY',
  'BIKER',
  'WARLORD',
  // Common sub-unit / armour / detachment keywords
  'TERMINATOR',
  'GRAVIS',
  'PHOBOS',
  'TACTICUS',
  'JUMP PACK',
  'CENTURION',
  'DREADNOUGHT',
  'SPEEDER',
  'KILL TEAM',
  'DEATHWING',
  'RAVENWING',
  'DEATH COMPANY',
  'SANGUINARY GUARD',
  'WULFEN',
  'THUNDERWOLF',
  'BLOOD CLAWS',
  'GREY HUNTERS',
  'WOLF GUARD',
  'TECHMARINE',
  'APOTHECARY',
  'CHAPLAIN',
  'LIBRARIAN',
  'CAPTAIN',
  'SHIELD-CAPTAIN',
  'ANCIENT',
  'LIEUTENANT',
  'VETERAN',
  'SCOUT',
  'OUTRIDER',
  'INVADER',
  'LAND RAIDER',
  'REPULSOR',
  'IMPULSOR',
  'GLADIATOR',
  'PREDATOR',
  'VINDICATOR',
  'WHIRLWIND',
  'DROP POD',
  'SYNAPSE',
  'VANGUARD INVADER',
  'ENDLESS MULTITUDE',
  'HARVESTER',
  'ASSIMILATOR',
  'DAMNED',
  'HERETIC ASTARTES',
  'CULTIST',
  'POSSESSED',
  'OBLITERATOR',
  'DAEMON ENGINE',
  'WARP TALONS',
  'RAPTORS',
  'KHORNE',
  'NURGLE',
  'TZEENTCH',
  'SLAANESH',
  'CHAOS UNDIVIDED',
  'ASPECT WARRIOR',
  'WRAITH CONSTRUCT',
  'HARLEQUINS',
  'YNNARI',
  'GUARDIANS',
  'CORSAIRS',
  'KABAL',
  'WYCH CULT',
  'HAEMONCULUS COVEN',
  'BATTLESUIT',
  'KROOT',
  'VESPID',
  'MARKERLIGHT',
  'REGIMENT',
  'SQUADRON',
  'MILITARUM TEMPESTUS',
  'OGRYN',
  'RATLING',
  'CRYPTEK',
  'DESTROYER CULT',
  'CANOPTEK',
  'TRIARCH',
  'FLAYED ONE',
  'NOBLE',
  'C’TAN',
  "C'TAN",
  'PENITENT',
  'PARAGON',
  'JUMP PACK',
  'GROT',
  'SPEED FREEKS',
  'BEAST SNAGGA',
  'MEK',
  'MEGA ARMOUR',
  'ANATHEMA PSYKANA',
  'CUSTODIAN',
  'ALLARUS',
  'VERTUS',
  'SKITARII',
  'CULT MECHANICUS',
  'LEGIO CYBERNETICA',
  'ARMIGER',
  'QUESTORIS',
  'DOMINUS',
  'CERASTUS',
  'WAR DOG',
  'ABHORRENT',
  'TYRANT',
  'HEARTHGUARD',
  'BESERK',
  'HERNKYR',
  'IRON-MASTER',
  'KAHL',
  'GRIMNYR',
  'CHAMPION',
  'GRETCHIN',
  'SQUIGHOG',
  'NOB',
  'WARBOSS',
  'BERZERKER',
  'JAKHAL',
  'RUBRICAE',
  'SCARAB OCCULT',
  'TZAANGOR',
  'PLAGUE MARINES',
  'POXWALKERS',
  'NOISE MARINES',
  'FLAWLESS BLADES',
  'ADEPTUS ASTARTES',
  'ADEPTUS CUSTODES',
  'ADEPTUS MECHANICUS',
  'ADEPTA SORORITAS',
  'ASTRA MILITARUM',
  'GREY KNIGHTS',
  'IMPERIAL KNIGHTS',
  'IMPERIAL AGENTS',
  'AGENTS OF THE IMPERIUM',
  'CHAOS SPACE MARINES',
  'CHAOS DAEMONS',
  'CHAOS KNIGHTS',
  'DEATH GUARD',
  'THOUSAND SONS',
  'WORLD EATERS',
  "EMPEROR'S CHILDREN",
  'EMPEROR’S CHILDREN',
  'AELDARI',
  'DRUKHARI',
  'TYRANIDS',
  'GENESTEALER CULTS',
  'NECRONS',
  'ORKS',
  'T’AU EMPIRE',
  "T'AU EMPIRE",
  'LEAGUES OF VOTANN',
  'BLOOD ANGELS',
  'DARK ANGELS',
  'SPACE WOLVES',
  'BLACK TEMPLARS',
  'DEATHWATCH',
  'ULTRAMARINES',
  'IMPERIAL FISTS',
  'IRON HANDS',
  'RAVEN GUARD',
  'SALAMANDERS',
  'WHITE SCARS',
];

const FACTION_DEFAULT_KEYWORD: Record<string, string> = {
  SM: 'ADEPTUS ASTARTES',
  AC: 'ADEPTUS CUSTODES',
  AdM: 'ADEPTUS MECHANICUS',
  AS: 'ADEPTA SORORITAS',
  AM: 'ASTRA MILITARUM',
  GK: 'GREY KNIGHTS',
  QI: 'IMPERIAL KNIGHTS',
  AoI: 'AGENTS OF THE IMPERIUM',
  CSM: 'HERETIC ASTARTES',
  CD: 'LEGIONES DAEMONICA',
  QT: 'CHAOS KNIGHTS',
  DG: 'DEATH GUARD',
  TS: 'THOUSAND SONS',
  WE: 'WORLD EATERS',
  EC: "EMPEROR'S CHILDREN",
  AE: 'AELDARI',
  DRU: 'DRUKHARI',
  TYR: 'TYRANIDS',
  GC: 'GENESTEALER CULTS',
  NEC: 'NECRONS',
  ORK: 'ORKS',
  TAU: "T'AU EMPIRE",
  LoV: 'LEAGUES OF VOTANN',
};

const SKIPPED_FACTION_ABILITY_NAMES = new Set([
  'space marine chapters',
  'assigned agents',
  'sons of russ',
  'heirs of sigismund',
  'veteran recruits',
  'cult of the dark gods',
  'the ravenwing',
  'the deathwing',
  'daemonic pact',
  'dreadblades',
  'freeblades',
  'brood brothers',
  'reaper’s wager',
  'special move types',
  'kill team',
]);

function stripHtmlKeepBreaks(html: string): string {
  return (html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[’‘]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeKw(kw: string): string {
  return kw
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function prettyKw(kw: string): string {
  const clean = kw.trim();
  if (!clean) return '';
  return clean
    .toLowerCase()
    .split(' ')
    .map((w) => {
      if (w === 'of' || w === 'the' || w === 'and') return w;
      return w
        .split('-')
        .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : p))
        .join('-');
    })
    .join(' ');
}

function buildKeywordPool(extraKeywords?: Iterable<string>): string[] {
  const set = new Set<string>(CANONICAL_KEYWORDS.map(normalizeKw));
  if (extraKeywords) {
    for (const k of extraKeywords) {
      const n = normalizeKw(k);
      if (n.length >= 3 && !/^(THE|AND|FOR|WITH|UNIT|MODEL|ARMY|ENEMY|FRIENDLY)$/.test(n)) {
        set.add(n);
      }
    }
  }
  // Sort longest first so multi-word keywords match before substrings
  return [...set].sort((a, b) => b.length - a.length);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function singularizeKw(kw: string): string {
  const n = normalizeKw(kw);
  const map: Record<string, string> = {
    MONSTERS: 'MONSTER',
    VEHICLES: 'VEHICLE',
    WALKERS: 'WALKER',
    CHARACTERS: 'CHARACTER',
    PSYKERS: 'PSYKER',
    BEASTS: 'BEAST',
    SWARMS: 'SWARM',
    TRANSPORTS: 'TRANSPORT',
    'DEDICATED TRANSPORTS': 'DEDICATED TRANSPORT',
    TERMINATORS: 'TERMINATOR',
    DREADNOUGHTS: 'DREADNOUGHT',
    SPEEDERS: 'SPEEDER',
    BIKERS: 'BIKER',
    AIRCRAFTS: 'AIRCRAFT',
    'EPIC HEROES': 'EPIC HERO',
    'JUMP PACKS': 'JUMP PACK',
    'WAR DOGS': 'WAR DOG',
    ARMIGERS: 'ARMIGER',
    'ASPECT WARRIORS': 'ASPECT WARRIOR',
    'WRAITH CONSTRUCTS': 'WRAITH CONSTRUCT',
    BATTLESUITS: 'BATTLESUIT',
    TITANICS: 'TITANIC',
    'DAEMON ENGINES': 'DAEMON ENGINE',
    CULTISTS: 'CULTIST',
    OBLITERATORS: 'OBLITERATOR',
    'PLAGUE MARINES': 'PLAGUE MARINES',
    'NOISE MARINES': 'NOISE MARINES',
    BERZERKERS: 'BERZERKER',
    JAKHALS: 'JAKHAL',
    TZAANGORS: 'TZAANGOR',
  };
  return map[n] ?? n;
}

const FACTION_KEYWORD_SET = new Set<string>([
  ...Object.values(FACTION_DEFAULT_KEYWORD),
  'ASURYANI',
  'YNNARI',
  'HARLEQUINS',
  'BLOOD ANGELS',
  'DARK ANGELS',
  'SPACE WOLVES',
  'BLACK TEMPLARS',
  'DEATHWATCH',
  'ULTRAMARINES',
  'IMPERIAL FISTS',
  'IRON HANDS',
  'RAVEN GUARD',
  'SALAMANDERS',
  'WHITE SCARS',
  'DEATHWING',
  'RAVENWING',
  'DEATH COMPANY',
  'KHORNE',
  'NURGLE',
  'TZEENTCH',
  'SLAANESH',
  'IMPERIUM',
  'CHAOS',
]);

function findKeywordsInSnippet(snippet: string, keywordPool: string[]): string[] {
  if (!snippet) return [];
  let work = normalizeKw(snippet);
  // Normalize common plurals before matching
  work = work
    .replace(/\bMONSTERS\b/g, 'MONSTER')
    .replace(/\bVEHICLES\b/g, 'VEHICLE')
    .replace(/\bWALKERS\b/g, 'WALKER')
    .replace(/\bCHARACTERS\b/g, 'CHARACTER')
    .replace(/\bPSYKERS\b/g, 'PSYKER')
    .replace(/\bTRANSPORTS\b/g, 'TRANSPORT')
    .replace(/\bTERMINATORS\b/g, 'TERMINATOR')
    .replace(/\bDREADNOUGHTS\b/g, 'DREADNOUGHT')
    .replace(/\bSPEEDERS\b/g, 'SPEEDER')
    .replace(/\bEPIC HEROES\b/g, 'EPIC HERO')
    .replace(/\bWAR DOGS\b/g, 'WAR DOG')
    .replace(/\bARMIGERS\b/g, 'ARMIGER')
    .replace(/\bBATTLESUITS\b/g, 'BATTLESUIT')
    .replace(/\bOBLITERATORS\b/g, 'OBLITERATOR');

  const hits: Array<{ kw: string; idx: number }> = [];
  for (const kw of keywordPool) {
    if (kw.length < 3) continue;
    const re = new RegExp(`(?<![A-Z0-9])${escapeRe(kw)}(?![A-Z0-9])`);
    const m = re.exec(work);
    if (m) {
      const canonical = singularizeKw(kw);
      if (!hits.some((h) => h.kw === canonical)) {
        hits.push({ kw: canonical, idx: m.index });
      }
      // Blank out matched span so sub-words (e.g. TRANSPORT inside DEDICATED TRANSPORT) don't double-match
      work = work.slice(0, m.index) + ' '.repeat(m[0].length) + work.slice(m.index + m[0].length);
    }
  }
  // Preserve natural left-to-right reading order from the rule
  hits.sort((a, b) => a.idx - b.idx);
  return hits.map((h) => h.kw);
}

function dedupeContainedKeywords(kws: string[]): string[] {
  return kws.filter((k) => {
    // Drop a shorter keyword if another keyword in the same list already contains it as a whole word (e.g. CHAOS inside CHAOS KNIGHTS)
    return !kws.some(
      (other) =>
        other !== k &&
        other.length > k.length &&
        new RegExp(`(?<![A-Z0-9])${escapeRe(k)}(?![A-Z0-9])`).test(other)
    );
  });
}

function prettyBranchKw(kw: string): string {
  return kw
    .split(/\s*\+\s*/)
    .map(prettyKw)
    .filter(Boolean)
    .join(' ');
}

function formatRestrictionLabel(spec: Omit<KeywordRestrictionSpec, 'label'>): string {
  // Order requiredAll so Faction keywords appear first (e.g. "Adeptus Astartes Terminator")
  const orderedReq = [...spec.requiredAll].sort((a, b) => {
    const aFac = FACTION_KEYWORD_SET.has(a) ? 0 : 1;
    const bFac = FACTION_KEYWORD_SET.has(b) ? 0 : 1;
    return aFac - bFac;
  });

  const reqPart = orderedReq.map(prettyKw).join(' ');
  const anyParts = spec.requiredAnyOf
    .filter((grp) => grp.length > 0)
    .map((grp) => {
      const joined = grp.map(prettyBranchKw).join(' / ');
      // Use parentheses only when combined with a leading prefix or multiple OR groups
      return reqPart || spec.requiredAnyOf.length > 1 ? `(${joined})` : joined;
    });

  let base = [reqPart, ...anyParts].filter(Boolean).join(' ') || 'Beliebige Einheit';
  if (spec.characterOnly && !spec.requiredAll.includes('CHARACTER')) {
    base = reqPart || anyParts.length > 0 ? `${base} (Charaktermodell)` : 'Charaktermodell';
  }
  if (spec.excluded.length > 0) {
    base += ` (ohne ${spec.excluded.map(prettyKw).join(', ')})`;
  }
  return base;
}

function parseUnitRestriction(
  rawText: string,
  factionId: string,
  keywordPool: string[],
  isEnhancement = false
): KeywordRestrictionSpec {
  const clean = stripHtmlKeepBreaks(rawText);
  const excluded: string[] = [];
  let mainClause = clean;

  // Remove parenthetical cross-references like "(see Codex: Chaos Space Marines)" and "(Aura)"
  mainClause = mainClause
    .replace(/\(\s*see\s+[^)]+\)/gi, ' ')
    .replace(/\bdepending\s+on\s+your\s+chosen\b[^.,;]*/gi, ' ');

  // Extract exclusions like "(excluding WALKER and MONSTER units)" or "excluding Dedicated Transport/Fly/Walker units"
  const exclMatches = clean.matchAll(/\(?\bexcluding\s+([^).;]+)\)?/gi);
  for (const m of exclMatches) {
    const exclText = m[1] || '';
    const kws = findKeywordsInSnippet(exclText, keywordPool);
    for (const k of kws) {
      if (!excluded.includes(k)) excluded.push(k);
    }
    mainClause = mainClause.replace(m[0], ' ');
  }

  // Strip trailing relative conditions & post-subject predicates
  // ("that disembarked from a Transport...", "embarked within a Transport", "have Stealth", "within 6\" of...")
  const subjectOnly = mainClause
    .split(
      /\b(?:that\s+(?:is|was|has|have|did|can|made|just|are|were|does|disembarked|embarked|battle-shock)|which\s+|embarked\s+(?:within|in)\b|disembarked\s+from\b|within\s+\d|if\s+|when\s+|while\s+|whose\s+|and\s+is\s+)\b/i
    )[0]
    .replace(
      /\b(units?|models?)(?:\s+from\s+your\s+army)?\s+(?:have|has|gain|gains|can|cannot|may|must|are|is|makes?|takes?|do|does|in\s+your\s+army\s+(?:have|has|gain|gains|can))\b[\s\S]*$/i,
      '$1'
    )
    .replace(/\s+/g, ' ')
    .trim();

  const characterOnly =
    isEnhancement || /\b(?:character\s+model|model\s+only|warlord\s+only)\b/i.test(clean);

  const requiredAll: string[] = [];
  const requiredAnyOf: string[][] = [];

  const pushAnyOfGroup = (group: string[]) => {
    const cleaned = group.filter(
      (k, idx, arr) => !excluded.includes(k) && !requiredAll.includes(k) && arr.indexOf(k) === idx
    );
    if (cleaned.length < 2) {
      if (cleaned.length === 1 && !requiredAll.includes(cleaned[0])) {
        requiredAll.push(cleaned[0]);
      }
      return;
    }
    const sig = [...cleaned].sort().join('|');
    const exists = requiredAnyOf.some((g) => [...g].sort().join('|') === sig);
    if (!exists) requiredAnyOf.push(cleaned);
  };

  // Case 1: Multi-unit target clause joined by ", and one ..." / "and up to two ..."
  // e.g. "One Imperial Knights Titanic model, and one Armiger model"
  const multiUnitSplitRe =
    /,?\s+\band\s+(?:one|two|three|up\s+to\s+(?:one|two|three|four))\b/i;
  if (multiUnitSplitRe.test(subjectOnly)) {
    const branches = subjectOnly.split(multiUnitSplitRe).map((b) => b.trim()).filter(Boolean);
    const branchKwLists = branches
      .map((b) => findKeywordsInSnippet(b, keywordPool).filter((k) => !excluded.includes(k)))
      .filter((arr) => arr.length > 0);

    if (branchKwLists.length >= 2) {
      // Any faction keyword appearing in the first branch (or shared) stays in requiredAll
      const factionKws = new Set<string>();
      for (const k of branchKwLists[0]) {
        if (FACTION_KEYWORD_SET.has(k)) factionKws.add(k);
      }
      for (const fk of factionKws) {
        if (!requiredAll.includes(fk)) requiredAll.push(fk);
      }
      const altKws: string[] = [];
      for (const arr of branchKwLists) {
        const nonFac = arr.filter((k) => !factionKws.has(k));
        if (nonFac.length > 0) {
          const compound = dedupeContainedKeywords(nonFac).join(' + ');
          if (compound && !altKws.includes(compound)) altKws.push(compound);
        } else {
          const compound = dedupeContainedKeywords(arr).join(' + ');
          if (compound && !altKws.includes(compound)) altKws.push(compound);
        }
      }
      if (altKws.length >= 2) {
        pushAnyOfGroup(altKws);
      }
      const dedupedReq = dedupeContainedKeywords(requiredAll);
      const specCore = {
        requiredAll: dedupedReq,
        requiredAnyOf,
        excluded,
        ...(characterOnly ? { characterOnly: true } : {}),
      };
      return { ...specCore, label: formatRestrictionLabel(specCore) };
    }
  }

  // Case 2: Standard subject — strip filler quantifiers and parse comma + "or" / "/" / "and" unit lists
  // Note: In 40k rule prose, a single unit with multiple keywords is written without "and"
  // (e.g. "ADEPTUS ASTARTES TERMINATOR unit"), whereas "X and Y units" / "X, Y and Z models"
  // enumerates multiple eligible unit types (OR matching for any single unit).
  let work = subjectOnly
    .replace(/\b(?:one|two|three|up to two|up to three|that|your|a|an|all|friendly|from your army|unengaged|each)\b/gi, ' ')
    .replace(/\b(?:units?|models?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Check if the subject contains an alternative/list connector ("/", " or ", or " and ")
  if (/(?:\/|\bor\b|\band\b)/i.test(work)) {
    // Split entire subject across commas, slashes, "or", and "and"
    // Catches "A, B or C", "Faction A or Faction B", "Faction A and Faction B", "A, B and C"
    const rawPieces = work
      .split(/\s*(?:,|\/|\bor\b|\band\b)\s*/i)
      .map((p) => p.trim())
      .filter(Boolean);

    const pieceKwLists = rawPieces
      .map((p) =>
        dedupeContainedKeywords(
          findKeywordsInSnippet(p, keywordPool).filter((k) => !excluded.includes(k))
        )
      )
      .filter((arr) => arr.length > 0);

    if (pieceKwLists.length >= 2) {
      // Detect leading shared prefix (e.g. Faction keyword like ADEPTUS ASTARTES, HERETIC ASTARTES, NECRONS, HARLEQUINS, RAVENWING)
      const sharedPrefixes: string[] = [];
      const firstList = pieceKwLists[0];
      if (firstList.length > 1) {
        for (const k of firstList.slice(0, -1)) {
          // A faction/subfaction keyword leading the first branch is shared unless later branches carry a different faction keyword
          const repeatedInAll = pieceKwLists.every((arr) => arr.includes(k));
          const laterHasOtherFaction = pieceKwLists
            .slice(1)
            .some((arr) => arr.some((x) => FACTION_KEYWORD_SET.has(x) && x !== k));
          if (repeatedInAll || (FACTION_KEYWORD_SET.has(k) && !laterHasOtherFaction)) {
            if (!sharedPrefixes.includes(k)) sharedPrefixes.push(k);
          }
        }
      }
      // Also check if any faction keyword appears in EVERY branch (e.g. "Necrons Vehicle or Necrons Mounted")
      for (const k of firstList) {
        if (
          FACTION_KEYWORD_SET.has(k) &&
          pieceKwLists.every((arr) => arr.includes(k)) &&
          !sharedPrefixes.includes(k)
        ) {
          sharedPrefixes.push(k);
        }
      }

      for (const sp of sharedPrefixes) {
        if (!requiredAll.includes(sp)) requiredAll.push(sp);
      }

      // Extract the distinguishing keyword(s) from each branch after stripping sharedPrefixes
      // Preserve compound multi-keyword branches (e.g. "SKITARII + INFANTRY", "ORDO HERETICUS + INFANTRY")
      const orCandidates: string[] = [];
      for (const arr of pieceKwLists) {
        const stripped = arr.filter((k) => !sharedPrefixes.includes(k));
        if (stripped.length > 0) {
          const branchKw = stripped.join(' + ');
          if (!orCandidates.includes(branchKw)) orCandidates.push(branchKw);
        }
      }

      if (orCandidates.length >= 2) {
        pushAnyOfGroup(orCandidates);
        work = '';
      }
    }
  }

  // Remaining keywords in subject are requiredAll
  if (work) {
    const remainingKws = findKeywordsInSnippet(work, keywordPool);
    for (const kw of remainingKws) {
      if (
        !excluded.includes(kw) &&
        !requiredAll.includes(kw) &&
        !requiredAnyOf.some((g) => g.includes(kw))
      ) {
        requiredAll.push(kw);
      }
    }
  }

  // If faction-scoped rule has no keywords extracted, add default faction keyword unless CORE
  if (
    requiredAll.length === 0 &&
    requiredAnyOf.length === 0 &&
    factionId &&
    factionId !== 'CORE' &&
    FACTION_DEFAULT_KEYWORD[factionId]
  ) {
    requiredAll.push(FACTION_DEFAULT_KEYWORD[factionId]);
  }

  const dedupedReq = dedupeContainedKeywords(requiredAll);

  const specCore = {
    requiredAll: dedupedReq,
    requiredAnyOf,
    excluded,
    ...(characterOnly ? { characterOnly: true } : {}),
  };

  return {
    ...specCore,
    label: formatRestrictionLabel(specCore),
  };
}

// =============================================================================
// PHASE & TIMING NORMALIZATION (NO VERBATIM PROSE)
// =============================================================================

function normalizePhase(turnCol: string, phaseCol: string, whenText: string): string {
  const t = (turnCol || '').toLowerCase();
  const p = (phaseCol || '').toLowerCase();
  const w = (whenText || '').toLowerCase();

  const isYour = t.includes('your') || /\byour\s+(?:command|movement|shooting|charge|fight)/i.test(w);
  const isOpp =
    t.includes('opponent') ||
    /\bopponent'?s?\s+(?:command|movement|shooting|charge|fight)/i.test(w);
  const isEither = t.includes('either') || /\beither\s+player/i.test(w);

  const prefix = isEither ? '' : isOpp ? 'Gegnerische ' : isYour ? 'Eigene ' : '';

  if (p.includes('shooting') && p.includes('fight')) {
    return isOpp ? 'Gegnerische Schuss- oder Nahkampfphase' : 'Schuss- oder Nahkampfphase';
  }
  if (p.includes('movement') && p.includes('charge')) {
    return `${prefix}Bewegungs- oder Charge-Phase`.trim();
  }
  if (p.includes('shooting') || /\bshooting\s+phase\b/.test(w)) {
    return `${prefix}Schussphase`.trim();
  }
  if (p.includes('fight') || /\bfight\s+phase\b/.test(w)) {
    return isYour && !isOpp && !isEither ? 'Eigene Nahkampfphase' : isOpp && !isEither ? 'Gegnerische Nahkampfphase' : 'Nahkampfphase';
  }
  if (p.includes('charge') || /\bcharge\s+phase\b/.test(w)) {
    return `${prefix}Charge-Phase`.trim();
  }
  if (p.includes('movement') || /\bmovement\s+phase\b/.test(w)) {
    return `${prefix}Bewegungsphase`.trim();
  }
  if (p.includes('command') || /\bcommand\s+phase\b/.test(w)) {
    return `${prefix}Command-Phase`.trim();
  }
  if (p.includes('any') || /\bany\s+phase\b/.test(w)) {
    return 'Beliebige Phase';
  }
  if (/\bbattle\s+round\b/.test(w)) {
    return 'Beginn der Schlachtrunde';
  }
  return 'Passiv / Immer';
}

function normalizeTiming(whenText: string, sourceType: StructuredBuffRule['sourceType']): string {
  const w = whenText.toLowerCase();
  if (!w) {
    if (sourceType === 'enhancement') return 'Dauerhaft (Träger / geführte Einheit)';
    if (sourceType === 'detachment') return 'Dauerhaft / Armeeregel';
    if (sourceType === 'faction') return 'Armeeregel';
    return 'In der angegebenen Phase';
  }

  const hits: string[] = [];

  if (/\bselected\s+to\s+shoot\b/.test(w) || /\bselected\s+to\s+attack\b/.test(w) && /\bshooting\b/.test(w)) {
    hits.push('Wenn eine Einheit zum Schießen gewählt wird');
  } else if (/\bselected\s+to\s+fight\b/.test(w)) {
    hits.push('Wenn eine Einheit zum Kämpfen gewählt wird');
  } else if (/\bselected\s+to\s+shoot\s+or\s+fight\b/.test(w) || /\bselected\s+to\s+attack\b/.test(w)) {
    hits.push('Wenn eine Einheit zum Schießen oder Kämpfen gewählt wird');
  } else if (/\bselected\s+to\s+charge\b|\bdeclares?\s+a\s+charge\b|\bends?\s+a\s+charge\s+move\b/.test(w)) {
    if (/\bends?\s+a\s+charge\b|\bafter.*charge\s+move\b/.test(w)) {
      hits.push('Nach erfolgreichem Charge');
    } else {
      hits.push('Wenn eine Einheit einen Charge ansagt');
    }
  } else if (/\bselected\s+to\s+(?:move|make\s+a\s+(?:normal|advance|fall[- ]?back))\b/.test(w)) {
    hits.push('Wenn eine Einheit zur Bewegung gewählt wird');
  } else if (/\btargets?\s+a\b|\bselected\s+as\s+the\s+target\b|\bjust\s+after\s+an\s+enemy\s+unit\s+has\s+selected\s+its\s+targets\b/.test(w)) {
    hits.push('Wenn eine eigene Einheit als Ziel gewählt wird');
  } else if (/\bjust\s+after\s+an\s+enemy\s+unit\s+(?:has\s+)?(?:fought|finished\s+making\s+its\s+attacks)\b/.test(w)) {
    hits.push('Direkt nachdem eine gegnerische Einheit gekämpft/geschossen hat');
  } else if (/\benemy\s+unit\s+(?:ends|finishes|is\s+set\s+up|makes)\s+a?\s*(?:normal|advance|fall[- ]?back|charge|move)\b|\benemy\s+unit\s+is\s+set\s+up\b/.test(w)) {
    hits.push('Nachdem eine gegnerische Einheit sich bewegt oder aufgestellt wird');
  } else if (/\bmodel\s+in.*destroyed\b|\bunit.*destroyed\b/.test(w)) {
    hits.push('Wenn ein Modell oder eine Einheit zerstört wird');
  } else if (/\bfailed\s+a\s+battle-?shock\b/.test(w)) {
    hits.push('Nach verpatztem Battle-shock-Test');
  } else if (/\bjust\s+after\s+you\s+have\s+made\s+a\s+hit\s+roll\b|\broll\s+a\s+dice\b/.test(w)) {
    hits.push('Direkt nach einem Wurf');
  } else if (/\breinforcements?\s+step\b/.test(w)) {
    hits.push('Verstärkungsschritt');
  } else if (/\bbattle-?shock\s+step\b/.test(w)) {
    hits.push('Battle-shock-Schritt');
  } else if (/\bstart\s+of\s+(?:your|the|either|opponent'?s?)\b|\bstart\s+of\s+any\b/.test(w)) {
    hits.push('Beginn der Phase');
  } else if (/\bend\s+of\s+(?:your|the|either|opponent'?s?)\b|\bend\s+of\s+any\b/.test(w)) {
    hits.push('Ende der Phase');
  } else if (/\bpile-?in\b|\bconsolidation\b/.test(w)) {
    hits.push('Bei Pile-in / Konsolidierung');
  } else if (/\bdisembark/i.test(w)) {
    hits.push('Beim Aussteigen aus einem Transporter');
  } else if (/\bstart\s+of\s+the\s+battle\s+round\b/.test(w)) {
    hits.push('Beginn der Schlachtrunde');
  }

  if (hits.length === 0) {
    if (sourceType === 'enhancement') return 'Dauerhaft (Träger / geführte Einheit)';
    if (sourceType === 'detachment') return 'Dauerhaft / Armeeregel';
    if (sourceType === 'faction') return 'Armeeregel';
    return 'Während der Phase (bei Aktivierung)';
  }
  return hits[0];
}

// =============================================================================
// TARGET RESTRICTION & OTHER CONDITIONS (INCL. "NUR FERNKAMPF" / "NUR NAHKAMPF")
// =============================================================================

function extractTargetRestriction(fullText: string, effectText: string): string {
  const src = `${effectText} ${fullText}`.toLowerCase();
  const parts: string[] = [];

  // Target keywords
  if (/\b(?:targeting|target(?:s|ing)?\s+(?:an?\s+)?enemy|against\s+(?:an?\s+)?enemy)[^.\n]{0,40}\bmonsters?\s*(?:or|and|\/)\s*vehicles?\b/.test(src) || /\banti-monster\b.*\banti-vehicle\b/.test(src)) {
    parts.push('Ziel: Monster / Vehicle');
  } else if (/\b(?:targeting|against)\s+(?:an?\s+)?(?:enemy\s+)?vehicles?\b/.test(src)) {
    parts.push('Ziel: Vehicle');
  } else if (/\b(?:targeting|against)\s+(?:an?\s+)?(?:enemy\s+)?monsters?\b/.test(src)) {
    parts.push('Ziel: Monster');
  } else if (/\b(?:targeting|against)\s+(?:an?\s+)?(?:enemy\s+)?infantry\b/.test(src)) {
    parts.push('Ziel: Infantry');
  } else if (/\b(?:targeting|against)\s+(?:an?\s+)?(?:enemy\s+)?character\b/.test(src)) {
    parts.push('Ziel: Character');
  } else if (/\bnon-vehicle\b/.test(src)) {
    parts.push('Ziel: Nicht-Vehicle');
  }

  // Range to target
  const rangeMatch = src.match(/(?:target|enemy\s+unit)[^.\n]{0,35}\bwithin\s+(\d+)"/i);
  if (rangeMatch) {
    parts.push(`Ziel innerhalb ${rangeMatch[1]}"`);
  } else if (/\bclosest\s+eligible\s+target\b|\bclosest\s+enemy\s+unit\b/.test(src)) {
    parts.push('Nächstes gültiges Ziel');
  }

  // Target status
  if (/\boath\s+of\s+moment\s+target\b/.test(src)) {
    parts.push('Oath-of-Moment-Ziel');
  }
  if (/\btarget[^.\n]{0,35}\bwithin\s+range\s+of\s+(?:an|one\s+or\s+more)\s+objective\b|\benemy\s+unit[^.\n]{0,35}\bobjective\s+marker\b/.test(src)) {
    parts.push('Ziel auf Missionsziel');
  }
  if (/\btarget[^.\n]{0,30}\bbelow\s+half-?strength\b/.test(src)) {
    parts.push('Ziel unter halber Sollstärke');
  } else if (/\btarget[^.\n]{0,30}\bbelow\s+starting\s+strength\b/.test(src)) {
    parts.push('Ziel unter Sollstärke');
  }
  if (/\btarget[^.\n]{0,30}\bbattle-?shocked\b/.test(src)) {
    parts.push('Ziel ist Battle-shocked');
  }
  if (/\bvisible\s+to\b/.test(src) && /\bmortal\s+wound|select\s+one\s+enemy\b/.test(src)) {
    parts.push('Ziel sichtbar');
  }

  return parts.length > 0 ? parts.join(' · ') : '—';
}

function extractOtherConditions(
  whenText: string,
  targetText: string,
  effectText: string,
  restrictionsText: string,
  sourceType: StructuredBuffRule['sourceType']
): string[] {
  const conds: string[] = [];
  const add = (c: string) => {
    if (!conds.includes(c)) conds.push(c);
  };

  const effLow = effectText.toLowerCase();
  const allLow = `${whenText}\n${targetText}\n${effectText}\n${restrictionsText}`.toLowerCase();

  // Explicit user requirement: "Nur Fernkampf" / "Nur Nahkampf" belong in Sonstige Voraussetzungen!
  const mentionsRanged =
    /\branged\s+attacks?\b|\branged\s+weapons?\b|\bshooting\s+attacks?\b/.test(effLow);
  const mentionsMelee =
    /\bmelee\s+attacks?\b|\bmelee\s+weapons?\b/.test(effLow);

  if (mentionsRanged && !mentionsMelee) {
    add('Nur Fernkampf');
  } else if (mentionsMelee && !mentionsRanged) {
    add('Nur Nahkampf');
  }

  if (/\bpsychic\s+(?:attacks?|weapons?)\b/.test(effLow)) {
    add('Nur Psychische Attacken');
  }
  if (/\bexcluding\s+\[devastating\s+wounds\]\b/.test(effLow)) {
    add('Ohne [DEVASTATING WOUNDS]-Waffen');
  }
  if (/\bthis\s+model'?s?\s+(?:melee\s+|ranged\s+)?attacks\b|\bbearer'?s?\s+(?:melee\s+|ranged\s+)?weapons\b/.test(effLow)) {
    add('Nur Waffen des Trägers');
  } else if (sourceType === 'enhancement' && /\bwhile\s+(?:this\s+model\s+is\s+)?leading\s+a\s+unit\b|\bmodels?\s+in\s+(?:the\s+bearer'?s?|this)\s+unit\b/.test(effLow)) {
    add('Gilt für gesamte geführte Einheit');
  }

  // Situational triggers & restrictions
  if (/\bmade\s+a\s+charge\s+move\s+this\s+turn\b|\bcharged\s+this\s+turn\b/.test(allLow)) {
    add('Nach Charge');
  }
  if (/\bremained\s+stationary\b/.test(allLow)) {
    add('Stationär geblieben');
  }
  if (/\bmade\s+an?\s+advance\s+move\b|\badvanced\s+this\s+turn\b/.test(allLow)) {
    add('Nach Advance');
  }
  if (/\bfell\s+back\s+this\s+turn\b|\bfall[- ]?back\s+move\b/.test(allLow)) {
    add('Nach Fall Back');
  }
  if (/\bdisembarked\s+from\s+a\s+transport\b/.test(allLow)) {
    add('Nach Aussteigen aus Transporter');
  }
  if (/\bunengaged\b|\bnot\s+within\s+engagement\s+range\b/.test(allLow)) {
    add('Nicht im Nahkampf');
  }
  if (/\bwithin\s+engagement\s+range\s+of\s+one\s+or\s+more\s+enemy\b/.test(targetText.toLowerCase())) {
    add('Im Nahkampf gebunden');
  }
  if (/\bnot\s+battle-?shocked\b/.test(allLow)) {
    add('Nicht Battle-shocked');
  }
  if (/\bonce\s+per\s+battle\b/.test(allLow)) {
    add('1× pro Schlacht');
  } else if (/\bonce\s+per\s+(?:battle\s+)?round\b/.test(allLow)) {
    add('1× pro Schlachtrunde');
  }
  if (/\bwithin\s+range\s+of\s+(?:an|one\s+or\s+more)\s+objective\s+marker\b/.test(targetText.toLowerCase())) {
    add('Einheit auf Missionsziel');
  }
  if (/\bbelow\s+half-?strength\b/.test(targetText.toLowerCase())) {
    add('Einheit unter halber Sollstärke');
  } else if (/\bbelow\s+starting\s+strength\b/.test(targetText.toLowerCase())) {
    add('Einheit unter Sollstärke');
  }
  if (/\bhas\s+not\s+(?:already\s+)?been\s+selected\s+to\s+shoot\b/.test(targetText.toLowerCase())) {
    add('Noch nicht geschossen');
  }
  if (/\bhas\s+not\s+(?:already\s+)?been\s+selected\s+to\s+fight\b/.test(targetText.toLowerCase())) {
    add('Noch nicht gekämpft');
  }
  if (/\bwithin\s+(\d+)"\s+of\s+(?:a\s+)?friendly\b/.test(allLow)) {
    const m = allLow.match(/\bwithin\s+(\d+)"\s+of\s+(?:a\s+)?friendly\b/);
    if (m) add(`Innerhalb ${m[1]}" einer befreundeten Einheit`);
  }
  if (/\bin\s+(?:assault|devastator|tactical)\s+doctrine\b/.test(allLow)) {
    const m = allLow.match(/\bin\s+(assault|devastator|tactical)\s+doctrine\b/);
    if (m) add(`Nur in ${prettyKw(m[1])} Doctrine`);
  }
  if (/\bhalf\s+range\b/.test(effLow)) {
    add('Innerhalb halber Reichweite');
  }
  if (/\bcannot\s+declare\s+a\s+charge\b/.test(allLow)) {
    add('Danach kein Charge erlaubt');
  }
  if (/\bhas\s+the\s+deep\s+strike\b|\bin\s+reserves\b/.test(targetText.toLowerCase())) {
    add('Einheit in Reserve');
  }

  return conds;
}

// =============================================================================
// MECHANICAL EFFECT & MATHHAMMER BUFF EXTRACTOR (NO VERBATIM PROSE)
// =============================================================================

interface ExtractedMechanics {
  bullets: string[];
  category: BuffCategory;
  mathBuffs: UnitBuffs | null;
}

function extractMechanics(
  effectText: string,
  fullText: string,
  ruleName: string
): ExtractedMechanics {
  const txt = effectText || fullText;
  const low = txt.toLowerCase();
  const bullets: string[] = [];
  const buffs: UnitBuffs = {};

  let offScore = 0;
  let defScore = 0;
  let mobScore = 0;
  let utilScore = 0;

  const addBullet = (b: string, cat: BuffCategory, weight = 1) => {
    if (!bullets.includes(b)) bullets.push(b);
    if (cat === 'offense') offScore += weight;
    else if (cat === 'defense') defScore += weight;
    else if (cat === 'mobility') mobScore += weight;
    else utilScore += weight;
  };

  // --- OFFENSIVE STAT MODIFIERS ---
  const addS = txt.match(/\+(\d+)\s*(?:\bS\b|Strength)/i) || txt.match(/add\s+(\d+)\s+to\s+the\s+Strength/i);
  if (addS) {
    const v = Number(addS[1]);
    if (v > 0 && v <= 6) {
      addBullet(`+${v} Stärke`, 'offense', 2);
      buffs.extraStrength = Math.max(buffs.extraStrength ?? 0, v);
    }
  }

  const addA =
    txt.match(/\+(\d+|D3)\s*(?:\bA\b|Attacks?)(?!\s*P\b)/i) ||
    txt.match(/add\s+(\d+|D3)\s+to\s+the\s+Attacks/i);
  if (addA) {
    const raw = addA[1].toUpperCase();
    addBullet(`+${raw} Attacken`, 'offense', 2);
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0 && num <= 4) {
      buffs.extraAttacks = Math.max(buffs.extraAttacks ?? 0, num);
    }
  }

  // Incoming vs outgoing AP! Check defensive Armour of Contempt style first
  const isIncomingCtx =
    /\battacks?\s+that\s+target\s+(?:your|this)\s+unit\b|\bwhen\s+an\s+attack\s+targets\b|\beach\s+time\s+an\s+attack\s+targets\b|\bworsen\s+the\s+armour\s+penetration\b/i.test(
      txt
    );

  if (
    /\bworsen\s+the\s+(?:armour\s+penetration|AP)\b[^.\n]{0,25}\bby\s+(\d+)\b/i.test(txt) ||
    (isIncomingCtx && /(?:\+1|−1|-1)\s*\bAP\b/i.test(txt)) ||
    /armour\s+of\s+contempt/i.test(ruleName)
  ) {
    const m = txt.match(/by\s+(\d+)/i);
    const v = m ? Math.min(2, Number(m[1])) : 1;
    addBullet(`−${v} AP auf eingehende Attacken`, 'defense', 3);
    buffs.defApMod = -v;
  } else {
    const impAp =
      txt.match(/improve\s+the\s+(?:Armour\s+Penetration|AP)[^.\n]{0,35}\bby\s+(\d+)/i) ||
      txt.match(/(?:have|gain|add)\s+(?:-|\+)(\d+)\s*\bAP\b/i) ||
      txt.match(/(?:^|[\s•])(?:-)(\d+)\s*\bAP\b/m);
    if (impAp) {
      const v = Math.min(3, Number(impAp[1]));
      if (v > 0) {
        addBullet(`+${v} AP (Durchschlag verbessert)`, 'offense', 2);
        buffs.apMod = Math.max(buffs.apMod ?? 0, v);
      }
    }
  }

  // Damage
  if (
    /\bsubtract\s+(\d+)\s+from\s+the\s+Damage\b/i.test(txt) ||
    (isIncomingCtx && /(?:-|−)(\d+)\s*\bD\b/i.test(txt))
  ) {
    const m = txt.match(/(?:subtract\s+|(?:-|−))(\d+)/i);
    const v = m ? Math.min(2, Number(m[1])) : 1;
    addBullet(`−${v} Schaden eingehend`, 'defense', 3);
    buffs.defDamageReduction = Math.max(buffs.defDamageReduction ?? 0, v);
  } else if (/\bhalve\s+the\s+Damage\b/i.test(txt)) {
    addBullet('Eingehenden Schaden halbieren', 'defense', 3);
  } else {
    const addD =
      txt.match(/\+(\d+)\s*(?:\bD\b|Damage)/i) || txt.match(/add\s+(\d+)\s+to\s+the\s+Damage/i);
    if (addD) {
      const v = Math.min(3, Number(addD[1]));
      if (v > 0) {
        addBullet(`+${v} Schaden`, 'offense', 2);
        buffs.dmgMod = Math.max(buffs.dmgMod ?? 0, v);
      }
    }
  }

  // Hit rolls
  if (
    (isIncomingCtx && /\bsubtract\s+1\s+from\s+the\s+Hit\s+roll\b|(?:-|−)1\s+to\s+hit\b/i.test(txt)) ||
    /\bstealth\b/i.test(txt)
  ) {
    if (/\bstealth\b/i.test(txt)) {
      addBullet('Stealth (−1 Treffen Fernkampf)', 'defense', 2);
    } else {
      addBullet('−1 auf gegnerische Trefferwürfe', 'defense', 2);
    }
    buffs.defHitMod = -1;
  } else if (/\badd\s+1\s+to\s+(?:the\s+)?hit\s+roll|\+1\s+to\s+hit\b/i.test(txt)) {
    addBullet('+1 auf Trefferwürfe', 'offense', 2);
    buffs.hitMod = 1;
  }

  // BS / WS
  if (/\bimprove\s+(?:the\s+)?(?:Ballistic\s+Skill|Weapon\s+Skill|BS|WS)\b|\+1\s*(?:BS|WS)\b/i.test(txt)) {
    addBullet('+1 BS / WS verbessert', 'offense', 2);
    buffs.bsMod = 1;
  }

  // Wound rolls
  if (
    isIncomingCtx &&
    /\bsubtract\s+1\s+from\s+(?:the\s+)?wound\s+roll|(?:-|−)1\s+to\s+wound/i.test(txt)
  ) {
    addBullet('−1 auf gegnerische Verwundungswürfe', 'defense', 3);
    buffs.defWoundMod = -1;
  } else if (/\bsubtract\s+1\s+from\s+(?:the\s+)?wound\s+roll|(?:-|−)1\s+to\s+wound/i.test(txt) && !/\bmodels?\s+in\s+(?:this|your)\s+unit\s+make/i.test(txt)) {
    addBullet('−1 auf gegnerische Verwundungswürfe', 'defense', 3);
    buffs.defWoundMod = -1;
  } else if (/\badd\s+1\s+to\s+(?:the\s+)?wound\s+roll|\+1\s+to\s+wound\b/i.test(txt)) {
    addBullet('+1 auf Verwundungswürfe', 'offense', 2);
    buffs.woundMod = 1;
  }

  // Rerolls
  if (/\bre-?roll\s+(?:the\s+|all\s+)?hit\s+rolls?\b(?!\s+of\s+1)/i.test(txt)) {
    addBullet('Trefferwürfe wiederholen (alle)', 'offense', 3);
    buffs.rerollHits = 'fails';
  } else if (/\bre-?roll\s+(?:a\s+)?hit\s+rolls?\s+of\s+1\b/i.test(txt)) {
    addBullet('Trefferwürfe von 1 wiederholen', 'offense', 2);
    if (buffs.rerollHits !== 'fails') buffs.rerollHits = 'ones';
  } else if (/\bre-?roll\s+one\s+hit\s+roll\b/i.test(txt)) {
    addBullet('1 Trefferwurf wiederholen', 'offense', 2);
  }

  if (/\bre-?roll\s+(?:the\s+|all\s+)?wound\s+rolls?\b(?!\s+of\s+1)/i.test(txt)) {
    addBullet('Verwundungswürfe wiederholen (alle)', 'offense', 3);
    buffs.rerollWounds = 'fails';
  } else if (/\bre-?roll\s+(?:a\s+)?wound\s+rolls?\s+of\s+1\b/i.test(txt)) {
    addBullet('Verwundungswürfe von 1 wiederholen', 'offense', 2);
    if (buffs.rerollWounds !== 'fails') buffs.rerollWounds = 'ones';
  } else if (/\bre-?roll\s+one\s+wound\s+roll\b/i.test(txt)) {
    addBullet('1 Verwundungswurf wiederholen', 'offense', 2);
  }

  // Critical hits / wounds on 5+
  if (/\bcritical\s+hit\s+on\s+(?:an?\s+unmodified\s+)?5\+/i.test(txt) || /\bunmodified\s+hit\s+roll\s+of\s+5\+\s+scores?\s+a\s+critical\b/i.test(txt)) {
    addBullet('Kritische Treffer auf 5+', 'offense', 3);
    buffs.critHitOn = 5;
  }
  if (/\bcritical\s+wound\s+on\s+(?:an?\s+unmodified\s+)?5\+/i.test(txt)) {
    addBullet('Kritische Verwundungen auf 5+', 'offense', 3);
  }

  // Weapon Keywords granted (supports 11th-edition conditional syntax like [Sustained Hits 1: non-Monster/Vehicle])
  if (/\[lethal\s+hits(?::[^\]]+)?\]/i.test(txt)) {
    const cond = txt.match(/\[lethal\s+hits:\s*([^\]]+)\]/i);
    addBullet(cond ? `[LETHAL HITS: ${cond[1].trim()}]` : '[LETHAL HITS]', 'offense', 2);
    buffs.addLethal = true;
  }
  const sustMatch = txt.match(/\[sustained\s+hits\s+(\d+|D3)(?::\s*([^\]]+))?\]/i);
  if (sustMatch) {
    const val = sustMatch[1].toUpperCase();
    const cond = sustMatch[2]?.trim();
    addBullet(cond ? `[SUSTAINED HITS ${val}: ${cond}]` : `[SUSTAINED HITS ${val}]`, 'offense', 2);
    const num = Number(val);
    if (num === 1 || num === 2) buffs.addSustained = num;
  }
  if (/\[devastating\s+wounds(?::[^\]]+)?\]/i.test(txt)) {
    const cond = txt.match(/\[devastating\s+wounds:\s*([^\]]+)\]/i);
    addBullet(cond ? `[DEVASTATING WOUNDS: ${cond[1].trim()}]` : '[DEVASTATING WOUNDS]', 'offense', 2);
    buffs.addDev = true;
  }
  if (/\[lance(?::[^\]]+)?\]/i.test(txt)) {
    addBullet('[LANCE] (+1 Verwunden nach Charge)', 'offense', 2);
    buffs.addLance = true;
  }
  if (/\[ignores?\s+cover(?::[^\]]+)?\]/i.test(txt)) {
    addBullet('[IGNORES COVER]', 'offense', 2);
    buffs.ignoresCover = true;
  }
  if (/\[twin-?linked(?::[^\]]+)?\]/i.test(txt)) {
    addBullet('[TWIN-LINKED] (Verwundungs-Re-Roll)', 'offense', 2);
    buffs.rerollWounds = 'fails';
  }
  if (/\[precision(?::[^\]]+)?\]/i.test(txt)) {
    addBullet('[PRECISION]', 'offense', 1);
  }
  if (/\[assault(?::[^\]]+)?\]/i.test(txt)) {
    addBullet('[ASSAULT]', 'mobility', 2);
  }
  if (/\[heavy(?::[^\]]+)?\]/i.test(txt)) {
    addBullet('[HEAVY]', 'offense', 1);
  }
  if (/benefit\s+from\s+\[rapid\s+fire\].*maximum\s+range/i.test(txt)) {
    addBullet('[RAPID FIRE] auf volle Reichweite aktiv', 'offense', 2);
  } else {
    const rfMatch = txt.match(/\[rapid\s+fire\s+(\d+)(?::[^\]]+)?\]/i);
    if (rfMatch) {
      addBullet(`[RAPID FIRE ${rfMatch[1]}]`, 'offense', 2);
    }
  }
  const meltaMatch = txt.match(/\[melta\s+(\d+)(?::[^\]]+)?\]/i);
  if (meltaMatch) {
    addBullet(`[MELTA ${meltaMatch[1]}]`, 'offense', 2);
  }
  const antiMatch = txt.match(/\[anti-([a-z0-9 -]+?)\s+(\d\+)\]/i);
  if (antiMatch) {
    addBullet(`[ANTI-${antiMatch[1].toUpperCase()} ${antiMatch[2]}]`, 'offense', 2);
  }
  if (/\[hazardous\]/i.test(txt)) {
    addBullet('[HAZARDOUS] (Risiko)', 'utility', 0);
  }
  if (/\bre-?roll\s+(?:the\s+|a\s+)?damage\s+rolls?\b/i.test(txt)) {
    addBullet('Schadenswürfe wiederholen', 'offense', 2);
  }
  if (/\bthis\s+model\s+has\s+the\s+following\s+weapon\b|\badditional\s+weapon\b/i.test(txt)) {
    addBullet('Zusätzliche Bonus-Waffe (Enhancement)', 'offense', 2);
  }
  if (/\bignore\s+any\s+or\s+all\s+modifiers\b/i.test(txt)) {
    addBullet('Ignoriert negative Modifikatoren', 'utility', 2);
  }
  if (/\bcannot\s+(?:be\s+selected\s+as\s+the\s+target\s+of|use)\s+(?:the\s+)?(?:fire\s+)?overwatch\b/i.test(txt)) {
    addBullet('Immun gegen Abwehrfeuer (Overwatch)', 'defense', 2);
  }
  if (/\bcountercharge\b/i.test(txt)) {
    addBullet('Gegen-Charge (Countercharge)', 'mobility', 2);
  }
  if (/\bre-?roll\s+(?:a\s+)?saving\s+throws?\s+of\s+1\b/i.test(txt)) {
    addBullet('Rüstungswürfe von 1 wiederholen', 'defense', 2);
  } else if (/\bre-?roll\s+(?:a\s+|failed\s+)?saving\s+throws?\b/i.test(txt)) {
    addBullet('Rüstungswürfe wiederholen', 'defense', 3);
  }
  if (/\bre-?roll\s+(?:an?\s+)?advance\s+rolls?\b/i.test(txt)) {
    addBullet('Advance-Würfe wiederholen', 'mobility', 2);
  }
  if (/\b(?:assault|devastator|tactical)\s+doctrine\b[^.\n]{0,60}\badditional\s+time\b/i.test(txt)) {
    const m = txt.match(/\b(assault|devastator|tactical)\s+doctrine\b/i);
    addBullet(
      m
        ? `${prettyKw(m[1])} Doctrine 1× zusätzlich pro Schlacht wählbar`
        : 'Combat Doctrine 1× zusätzlich pro Schlacht wählbar',
      'utility',
      2
    );
  }
  if (/\b(?:once\s+per\s+battle|return\s+this\s+model\s+to\s+the\s+battlefield)\b.*\bdestroyed\b|\bset\s+it\s+back\s+up\s+on\s+the\s+battlefield\b/i.test(txt)) {
    addBullet('Wiederaufstehen nach Zerstörung', 'defense', 3);
  }
  if (/\bsubtract\s+1\s+from\s+(?:the\s+)?leadership\b|\b\+(\d+)\s*(?:Ld|Leadership)\b/i.test(txt)) {
    addBullet('Leadership-Modifikator', 'utility', 1);
  }
  if (/\bembark\b/i.test(txt) && /\btransport\b/i.test(txt)) {
    addBullet('Reaktives Einsteigen in Transporter', 'mobility', 2);
  }
  if (/\bexplode|deadly\s+demise\b/i.test(txt)) {
    addBullet('Deadly Demise auslösen / verstärken', 'offense', 2);
  }

  // Range boost / penalty
  const rangeBoost = txt.match(/\+(\d+)"\s*(?:\bR\b|Range)/i) || txt.match(/add\s+(\d+)"\s+to\s+the\s+Range/i);
  if (rangeBoost) {
    addBullet(`+${rangeBoost[1]}" Waffenreichweite`, 'offense', 1);
  }
  const oppRangeRed = txt.match(/(?:-|−)(\d+)"\s*(?:\bR\b|Range)/i);
  if (oppRangeRed && isIncomingCtx) {
    addBullet(`−${oppRangeRed[1]}" gegnerische Schussreichweite`, 'defense', 2);
  }

  // Fight on death & Fights First
  if (/\bfights?\s+first\b/i.test(txt)) {
    addBullet('Fights First', 'offense', 2);
  }
  if (/\bdo\s+not\s+remove\s+it\s+from\s+play\b|\bdestroyed.*can\s+fight\s+after\b|\bmodel\s+in\s+your\s+unit\s+is\s+destroyed\b.*\bfight\b/i.test(txt)) {
    const rollM = txt.match(/on\s+a\s+(\d\+)/i);
    addBullet(rollM ? `Fight on Death (${rollM[1]})` : 'Fight on Death', 'offense', 2);
  }

  // Mortal wounds (ignore purely self-inflicted hazard drawbacks like "on a 1, that unit suffers D3 mortal wounds")
  if (/\bmortal\s+wounds?\b/i.test(txt)) {
    const mwDice = txt.match(/(\d+|D3|D6)\s+mortal\s+wounds?/i);
    const isSelfHazardOnly =
      /\bon\s+a\s+1[^.\n]{0,40}(?:that|this|your)\s+(?:unit|model)\s+suffers?\s+(?:\d+|D3|D6)\s+mortal\s+wounds?/i.test(
        txt
      ) && !/\benemy\s+unit\s+suffers?\b|\binflicts?\s+(?:\d+|D3|D6)\s+mortal\s+wounds?/i.test(txt);
    if (/\bfeel\s+no\s+pain\b[^.\n]{0,25}mortal/i.test(txt)) {
      const fnpM = txt.match(/(\d\+)\s*(?:feel\s+no\s+pain|fnp)/i);
      addBullet(fnpM ? `${fnpM[1]} Feel No Pain gegen Mortal Wounds` : 'Feel No Pain gegen Mortal Wounds', 'defense', 2);
    } else if (!isSelfHazardOnly) {
      addBullet(mwDice ? `Mortal Wounds (${mwDice[1].toUpperCase()})` : 'Mortal Wounds verursachen', 'offense', 2);
    }
  }

  // --- DEFENSIVE MODIFIERS ---
  const invMatch = txt.match(/(\d)\+\s*(?:invulnerable\s+save|InSv)/i);
  if (invMatch) {
    const v = Number(invMatch[1]);
    addBullet(`${v}++ Rettungswurf`, 'defense', 3);
    if (v === 4 || v === 5) buffs.defInvOverride = v;
  }

  const fnpMatch = txt.match(/(?:feel\s+no\s+pain|FNP)\s*(\d)\+|(\d)\+\s*(?:feel\s+no\s+pain|FNP)/i);
  if (fnpMatch && !/\bmortal\s+wounds?\b/i.test(txt)) {
    const v = Number(fnpMatch[1] || fnpMatch[2]);
    addBullet(`${v}+ Feel No Pain`, 'defense', 3);
    if (v === 4 || v === 5 || v === 6) buffs.defFnpOverride = v;
  }

  if (/\bbenefit\s+of\s+cover\b/i.test(txt)) {
    addBullet('Deckung (+1 Rüstungswurf gegen Fernkampf)', 'defense', 2);
    buffs.defSaveMod = 1;
  } else if (/\badd\s+1\s+to\s+(?:the\s+)?saving\s+throw|\+1\s*(?:Sv|to\s+saving\s+throws?)\b/i.test(txt)) {
    addBullet('+1 auf Rüstungswürfe', 'defense', 2);
    buffs.defSaveMod = 1;
  }

  if (/\blone\s+operative\b|\bcannot\s+be\s+targeted.*outside\s+(?:12|18)"/i.test(txt)) {
    const dist = txt.match(/outside\s+(12|18)"/i);
    addBullet(dist ? `Nicht anvisierbar über ${dist[1]}"` : 'Lone Operative (12" Schutz)', 'defense', 3);
  }

  if (/\bregains?\s+(?:up\s+to\s+)?(\d+|D3|D6)\s+lost\s+wounds?\b|\breturn\s+(?:one|1|D3)\s+destroyed\s+model/i.test(txt)) {
    const m = txt.match(/\bregains?\s+(?:up\s+to\s+)?(\d+|D3|D6)\s+lost\s+wounds?/i);
    addBullet(m ? `Heilt ${m[1].toUpperCase()} Wunden` : 'Modell wiederbeleben / Wunden heilen', 'defense', 2);
  }

  if (/\bsubtract\s+(\d+)\s+from\s+(?:that\s+)?charge\s+roll/i.test(txt)) {
    const m = txt.match(/\bsubtract\s+(\d+)\s+from/i);
    addBullet(`−${m?.[1] ?? '2'} auf gegnerische Charge-Würfe`, 'defense', 2);
  }

  // --- MOBILITY ---
  const moveBoost = txt.match(/\+(\d+|D6)"\s*(?:\bM\b|Move)/i) || txt.match(/add\s+(\d+|D6)"\s+to\s+the\s+Move/i);
  if (moveBoost) {
    addBullet(`+${moveBoost[1].toUpperCase()}" Bewegung`, 'mobility', 2);
  }

  const advCharge =
    /\beligible\s+to\s+(?:shoot\s+and\s+)?declare\s+a\s+charge\s+in\s+a\s+turn\s+in\s+which\s+it\s+advanced\b|\badvance\s+move\s+does\s+not\s+prevent.*declare\s+a\s+charge\b/i.test(
      txt
    );
  const advShoot =
    /\beligible\s+to\s+shoot[^.\n]{0,40}\badvanced\b|\badvance\s+move\s+does\s+not\s+prevent.*shoot\b/i.test(
      txt
    );
  const fbShoot =
    /\beligible\s+to\s+shoot[^.\n]{0,40}\bfell\s+back\b|\bfall[- ]?back\s+move\s+does\s+not\s+prevent.*shoot\b/i.test(
      txt
    );
  const fbCharge =
    /\beligible\s+to\s+(?:shoot\s+and\s+)?declare\s+a\s+charge[^.\n]{0,40}\bfell\s+back\b|\bfall[- ]?back\s+move\s+does\s+not\s+prevent.*charge\b/i.test(
      txt
    );

  if (advShoot && advCharge) addBullet('Advance & Shoot + Charge', 'mobility', 3);
  else if (advCharge) addBullet('Advance & Charge', 'mobility', 3);
  else if (advShoot) addBullet('Advance & Shoot', 'mobility', 2);

  if (fbShoot && fbCharge) addBullet('Fall Back & Shoot + Charge', 'mobility', 3);
  else if (fbCharge) addBullet('Fall Back & Charge', 'mobility', 2);
  else if (fbShoot) addBullet('Fall Back & Shoot', 'mobility', 2);

  if (/\bstrategic\s+reserves?\b/i.test(txt) && /\bplace|remove\b/i.test(txt)) {
    addBullet('In Strategische Reserve (Up/Down)', 'mobility', 3);
  }
  if (/\bdeep\s+strike\b/i.test(txt)) {
    const ds6 = txt.match(/(?:more\s+than|outside)\s+6"/i);
    addBullet(ds6 ? 'Deep Strike innerhalb 6"' : 'Deep Strike', 'mobility', 2);
  }
  if (/\bmake\s+a\s+normal\s+move\s+of\s+up\s+to\s+(\d+|D6)"/i.test(txt)) {
    const m = txt.match(/up\s+to\s+(\d+|D6)"/i);
    addBullet(`Reaktive Bewegung (bis ${m?.[1].toUpperCase() ?? '6'}")`, 'mobility', 3);
  }
  if (/\bpile-?in\b|\bconsolidation\b/i.test(txt)) {
    const dist = txt.match(/up\s+to\s+(\d+)"/i);
    addBullet(dist ? `Pile-in / Konsolidierung bis ${dist[1]}"` : 'Erweiterte Pile-in / Konsolidierung', 'mobility', 2);
  }
  if (/\bmove\s+(?:horizontally\s+)?(?:through|over)\s+(?:enemy\s+|friendly\s+|other\s+)?(?:models|sections\s+of\s+terrain|terrain)/i.test(txt)) {
    addBullet('Durch Modelle / Gelände bewegen', 'mobility', 2);
  }
  if (/\bre-?roll\s+(?:a\s+)?charge\s+roll/i.test(txt)) {
    addBullet('Charge-Wurf wiederholen', 'mobility', 2);
  }
  if (/\badd\s+(\d+)\s+to\s+(?:advance|charge)\s+rolls?\b|\+(\d+)\s+to\s+(?:advance|charge)/i.test(txt)) {
    const m = txt.match(/(?:add\s+|\+)(\d+)\s+to\s+(advance|charge)/i);
    if (m) addBullet(`+${m[1]} auf ${m[2][0].toUpperCase() + m[2].slice(1)}-Würfe`, 'mobility', 2);
  }
  if (/\bautomatically\s+advance\s+6"|do\s+not\s+make\s+an\s+advance\s+roll.*add\s+6"/i.test(txt)) {
    addBullet('Auto-Advance +6"', 'mobility', 2);
  }
  if (/\bscouts?\s+(\d+)"/i.test(txt)) {
    const m = txt.match(/\bscouts?\s+(\d+)"/i);
    addBullet(`Scouts ${m?.[1]}"`, 'mobility', 2);
  }
  if (/\binfiltrators?\b/i.test(txt)) {
    addBullet('Infiltrators', 'mobility', 2);
  }
  if (/\bdisembark/i.test(txt) && /\bcharge\b/i.test(txt)) {
    addBullet('Charge nach Aussteigen', 'mobility', 2);
  }

  // --- UTILITY ---
  const ocBoost = txt.match(/\+(\d+)\s*\bOC\b|add\s+(\d+)\s+to\s+the\s+Objective\s+Control/i);
  if (ocBoost) {
    addBullet(`+${ocBoost[1] || ocBoost[2]} OC`, 'utility', 2);
  }
  if (/\bobjective\s+marker\s+remains\s+under\s+your\s+control\b|\bsticky\b/i.test(txt)) {
    addBullet('Missionsziel dauerhaft sichern (Sticky)', 'utility', 2);
  }
  if (/\bgain\s+1\s*CP\b|\breduce\s+the\s+CP\s+cost\b/i.test(txt)) {
    addBullet('CP generieren / Stratagem −1 CP', 'utility', 2);
  }
  if (/\bcombat\s+doctrine\b/i.test(txt)) {
    if (/\badditional\s+time\b/i.test(txt)) {
      addBullet('Combat Doctrine 1× zusätzlich wählbar', 'utility', 2);
    } else {
      addBullet('Combat Doctrine gezielt aktivieren', 'utility', 2);
    }
  }
  if (/\btreated\s+as\s+having\s+passed\s+that\s+(?:battle-?shock\s+)?test\b/i.test(txt)) {
    addBullet('Battle-shock-Test automatisch bestanden', 'utility', 2);
  } else if (/\btake\s+a\s+battle-?shock\s+test\b/i.test(txt)) {
    addBullet('Gegner muss Battle-shock-Test ablegen', 'utility', 2);
  }
  if (/\bhas\s+character\s+until\b|\bgains?\s+the\s+character\s+keyword\b/i.test(low)) {
    addBullet('Erhält [CHARACTER]-Keyword', 'utility', 2);
  }
  if (/\bfights?\s+next\b/i.test(txt)) {
    addBullet('Einheit kämpft sofort als Nächstes (Interrupt)', 'offense', 2);
  }
  if (/\bshoot\s+as\s+if\s+it\s+were\s+your\s+shooting\s+phase\b/i.test(txt)) {
    if (/overwatch/i.test(ruleName) || /\bunmodified\s+hit\s+roll\s+of\s+6\b/i.test(txt)) {
      addBullet('Abwehrfeuer (Treffer auf unmodifizierte 6)', 'offense', 2);
    } else {
      addBullet('Reaktives Schießen außerhalb der eigenen Phase', 'offense', 3);
    }
  }
  if (/rapid\s+ingress/i.test(ruleName)) {
    addBullet('Einheit in gegnerischer Bewegungsphase aus Reserve aufstellen', 'mobility', 3);
  }
  if (/heroic\s+intervention/i.test(ruleName)) {
    addBullet('Gegen-Charge in gegnerischer Charge-Phase', 'mobility', 2);
  }
  if (/command\s+re-?roll/i.test(ruleName)) {
    addBullet('1 einzelnen Wurf (Hit/Wound/Save/Charge/Schaden) wiederholen', 'utility', 3);
  }
  if (/\bsynapse\b/i.test(ruleName)) {
    addBullet('+1 Stärke im Nahkampf & 3W6 Battle-shock (in Synapse-Reichweite)', 'offense', 3);
    buffs.extraStrength = 1;
  }
  if (/\bdark\s+pacts\b/i.test(ruleName)) {
    addBullet('Wahlweise [LETHAL HITS] oder [SUSTAINED HITS 1] (gegen Leadership-Test)', 'offense', 3);
  }
  if (/\boath\s+of\s+moment\b/i.test(ruleName)) {
    addBullet('Trefferwürfe gegen markiertes Ziel wiederholen (+1 Verwunden)', 'offense', 3);
    buffs.rerollHits = 'fails';
  }
  if (/\bblessings\s+of\s+khorne\b/i.test(ruleName)) {
    addBullet('Runden-Buffs (z.B. +2" M, [LETHAL HITS], [SUSTAINED HITS 1], 6+ FNP)', 'offense', 3);
  }
  if (/\bnurgle'?s\s+gift\b/i.test(ruleName)) {
    addBullet('Contagion-Aura: −1 Widerstand (+ Seucheneffekt) für nahe Gegner', 'offense', 3);
  }
  if (/\bshadow\s+in\s+the\s+warp\b/i.test(ruleName)) {
    addBullet('Alle gegnerischen Einheiten müssen Battle-shock-Test ablegen (1×/Schlacht)', 'utility', 3);
  }
  if (/\bcabal\s+of\s+sorcerers\b/i.test(ruleName)) {
    addBullet('Psikräfte / Rituale (z.B. AP-Bonus, Mortal Wounds, Zusatzbewegung)', 'utility', 3);
  }
  if (/\bpower\s+from\s+pain\b/i.test(ruleName)) {
    addBullet('Pain-Token: Treffer-Re-Rolls & Advance/Charge-Boni', 'offense', 3);
  }
  if (/\bforthe\s+greater\s+good|for\s+the\s+greater\s+good\b/i.test(ruleName)) {
    addBullet('Guided: +1 BS & [IGNORES COVER] (mit Markerlight)', 'offense', 3);
    buffs.bsMod = 1;
  }
  if (/\bacts\s+of\s+faith\b/i.test(ruleName)) {
    addBullet('Wunderwürfel ersetzen Treffer-, Verwundungs-, Save- oder Charge-Würfe', 'utility', 3);
  }
  if (/\bwaaagh!\b/i.test(ruleName)) {
    addBullet('Waaagh!-Runde: Advance & Charge, +1 S/A im Nahkampf, 5++ Rettungswurf', 'offense', 3);
  }
  if (/\breanimation\s+protocols\b/i.test(ruleName)) {
    addBullet('Reanimation: W3 Wunden heilen / Modelle zurückholen', 'defense', 3);
  }
  if (/\bstrands\s+of\s+fate\b|\bbattle\s+focus\b/i.test(ruleName)) {
    addBullet('Taktische Agilitäts- & Schicksalswürfel-Boni', 'mobility', 3);
  }
  if (/\blibrarius\b/i.test(ruleName)) {
    addBullet('Psikräfte je Psyker-Stufe nutzbar', 'utility', 2);
  }
  if (/\bcurse\s+of\s+the\s+wulfen\b/i.test(ruleName)) {
    addBullet('+1 OC & Kampfboni in Reichweite von Space-Wolves-Charakteren', 'utility', 2);
  }
  if (/\bcombat\s+doctrines\b/i.test(ruleName)) {
    addBullet('Rundenweise Wahl: Devastator ([ASSAULT]), Tactical (Fall Back) oder Assault (Advance & Charge)', 'mobility', 3);
  }

  // Fallback generic tactical categorization (never raw text!)
  if (bullets.length === 0) {
    if (/\btarget|attack|shoot|fight|weapon|wound|hit\b/i.test(low)) {
      addBullet('Spezifischer Kampf-/Angriffs-Modifikator', 'offense', 1);
    } else if (/\bsave|armour|damage|wound\s+lost|destroy/i.test(low)) {
      addBullet('Spezifischer Schutz-/Defensiv-Effekt', 'defense', 1);
    } else if (/\bmove|advance|charge|reserve|deploy|disembark|embark\b/i.test(low)) {
      addBullet('Spezifischer Bewegungs-/Positionierungs-Effekt', 'mobility', 1);
    } else {
      addBullet('Taktischer Sonder-Effekt (Detachment/Fraktion)', 'utility', 1);
    }
  }

  const scores: Array<{ cat: BuffCategory; score: number }> = [
    { cat: 'offense', score: offScore },
    { cat: 'defense', score: defScore },
    { cat: 'mobility', score: mobScore },
    { cat: 'utility', score: utilScore },
  ];
  scores.sort((a, b) => b.score - a.score);
  const category = scores[0].cat;

  const cleanedMath = cleanUnitBuffs(buffs) ?? null;

  return {
    bullets,
    category,
    mathBuffs: cleanedMath,
  };
}

// =============================================================================
// SECTION SPLITTER FOR STRATAGEMS
// =============================================================================

function splitStratagemSections(rawHtml: string): {
  when: string;
  target: string;
  effect: string;
  restrictions: string;
} {
  const text = stripHtmlKeepBreaks(rawHtml);
  const extract = (label: string): string => {
    const re = new RegExp(
      `(?:^|\\n)\\s*${label}:\\s*([\\s\\S]*?)(?=(?:\\n\\s*(?:WHEN|TARGET|EFFECT|RESTRICTIONS?):)|$)`,
      'i'
    );
    const m = text.match(re);
    return m ? m[1].trim() : '';
  };

  return {
    when: extract('WHEN'),
    target: extract('TARGET'),
    effect: extract('EFFECT'),
    restrictions: extract('RESTRICTIONS?'),
  };
}

function titleCaseName(raw: string): string {
  const s = raw.trim();
  if (!s) return s;
  // Convert ALL CAPS stratagem names to readable Title Case without capitalizing possessive 's
  if (s === s.toUpperCase() && s.length > 3) {
    return s
      .toLowerCase()
      .replace(/(^|[\s\-–])\p{L}/gu, (c) => c.toUpperCase())
      .replace(/\b(Of|The|In|To|And|For|A|An|On|At|By|From|With)\b/g, (w, _g, idx) =>
        idx === 0 ? w : w.toLowerCase()
      );
  }
  return s;
}

// =============================================================================
// PUBLIC CSV PARSERS
// =============================================================================

export function parseStratagemRows(
  rows: Record<string, string>[],
  snapshot: string,
  extraKeywords?: Iterable<string>
): StructuredBuffRule[] {
  const pool = buildKeywordPool(extraKeywords);
  const out: StructuredBuffRule[] = [];
  const seenCoreNames = new Set<string>();

  // Check if 11th-ed pure "Core Stratagem" rows exist so we skip legacy "Core – Battle Tactic Stratagem" dupes
  const has11thCore = rows.some(
    (r) => !r.faction_id && (r.type || '').trim().toLowerCase() === 'core stratagem'
  );

  for (const r of rows) {
    const id = (r.id || '').trim();
    const rawName = (r.name || '').trim();
    const typeStr = (r.type || '').trim();
    const cpRaw = (r.cp_cost || '').trim();
    const factionRaw = (r.faction_id || '').trim();

    if (!id || !rawName || !cpRaw) continue;
    // Skip non-matched-play modes
    if (/boarding\s+actions|challenger|combat\s+patrol|crusade|movement\s+ability|shooting\s+ability/i.test(typeStr)) {
      continue;
    }

    const isCore = !factionRaw && /core/i.test(typeStr);
    if (isCore) {
      if (has11thCore && typeStr.toLowerCase() !== 'core stratagem') continue;
      const normName = rawName.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (seenCoreNames.has(normName)) continue;
      seenCoreNames.add(normName);
    } else if (!factionRaw) {
      continue;
    }

    const cpNum = Number.parseInt(cpRaw, 10);
    const cpCost = Number.isFinite(cpNum) ? cpNum : 1;

    const sections = splitStratagemSections(r.description || '');
    const factionId = isCore ? 'CORE' : factionRaw;
    const detachment = isCore ? 'Core Stratagem' : (r.detachment || '').trim() || 'Allgemein';
    const detachmentId = isCore ? 'CORE' : (r.detachment_id || '').trim();

    // Unit restriction comes from TARGET first; only fall back to WHEN if TARGET has no specific keywords (e.g. "That unit.")
    const targetKwsCheck = findKeywordsInSnippet(sections.target, pool);
    const restrictionSource =
      targetKwsCheck.length > 0
        ? sections.target
        : `${sections.target} ${sections.when}`;
    const unitRestriction = parseUnitRestriction(restrictionSource, factionId, pool, false);

    const phase = normalizePhase(r.turn || '', r.phase || '', sections.when);
    const timing = normalizeTiming(sections.when, 'stratagem');
    const targetRestriction = extractTargetRestriction(
      `${sections.when} ${sections.target} ${sections.restrictions}`,
      sections.effect
    );
    const otherConditions = extractOtherConditions(
      sections.when,
      sections.target,
      sections.effect,
      sections.restrictions,
      'stratagem'
    );
    const mech = extractMechanics(sections.effect, stripHtmlKeepBreaks(r.description || ''), rawName);

    out.push({
      id: `strat:${id}`,
      snapshot,
      sourceType: 'stratagem',
      faction_id: factionId,
      detachment,
      detachment_id: detachmentId,
      name: titleCaseName(rawName),
      costLabel: `${cpCost} CP`,
      cpCost,
      ptsCost: null,
      category: mech.category,
      buffSummary: mech.bullets.join(' · '),
      buffBullets: mech.bullets,
      phase,
      timing,
      unitRestriction,
      targetRestriction,
      otherConditions,
      mathBuffs: mech.mathBuffs,
    });
  }

  return out;
}

export function parseDetachmentAbilityRows(
  rows: Record<string, string>[],
  snapshot: string,
  extraKeywords?: Iterable<string>
): StructuredBuffRule[] {
  const pool = buildKeywordPool(extraKeywords);
  const out: StructuredBuffRule[] = [];

  for (const r of rows) {
    const id = (r.id || '').trim();
    const name = (r.name || '').trim();
    const factionId = (r.faction_id || '').trim();
    const detachment = (r.detachment || '').trim();
    const detachmentId = (r.detachment_id || '').trim();
    const clean = stripHtmlKeepBreaks(r.description || '');

    if (!id || !name || !factionId || !clean) continue;
    // Skip pure army-building restriction blocks
    if (/^your\s+army\s+cannot\s+include\b/i.test(clean)) continue;

    // First sentence usually defines the affected units
    const firstSentence = clean.split(/(?<=\.)\s+|\n/)[0] || clean;
    const unitRestriction = parseUnitRestriction(firstSentence, factionId, pool, false);
    const phase = normalizePhase('', '', clean);
    const timing = normalizeTiming(clean, 'detachment');
    const targetRestriction = extractTargetRestriction(clean, clean);
    const otherConditions = extractOtherConditions(clean, firstSentence, clean, '', 'detachment');
    const mech = extractMechanics(clean, clean, name);

    out.push({
      id: `det:${id}`,
      snapshot,
      sourceType: 'detachment',
      faction_id: factionId,
      detachment: detachment || 'Detachment',
      detachment_id: detachmentId,
      name: titleCaseName(name),
      costLabel: 'Detachment-Regel',
      cpCost: null,
      ptsCost: null,
      category: mech.category,
      buffSummary: mech.bullets.join(' · '),
      buffBullets: mech.bullets,
      phase,
      timing,
      unitRestriction,
      targetRestriction,
      otherConditions,
      mathBuffs: mech.mathBuffs,
    });
  }

  return out;
}

export function parseEnhancementRows(
  rows: Record<string, string>[],
  snapshot: string,
  extraKeywords?: Iterable<string>
): StructuredBuffRule[] {
  const pool = buildKeywordPool(extraKeywords);
  const out: StructuredBuffRule[] = [];

  for (const r of rows) {
    const id = (r.id || '').trim();
    const name = (r.name || '').trim();
    const factionId = (r.faction_id || '').trim();
    const detachment = (r.detachment || '').trim();
    const detachmentId = (r.detachment_id || '').trim();
    const clean = stripHtmlKeepBreaks(r.description || '');
    if (!id || !name || !factionId || !clean) continue;

    const ptsNum = Number.parseInt((r.cost || '').trim(), 10);
    const ptsCost = Number.isFinite(ptsNum) ? ptsNum : null;

    // First sentence in Enhancements is almost always the bearer restriction, e.g. "Adeptus Astartes Gravis model only."
    const dotIdx = clean.indexOf('.');
    const firstSentence = dotIdx > 0 ? clean.slice(0, dotIdx + 1) : clean;
    const effectPart = dotIdx > 0 ? clean.slice(dotIdx + 1).trim() : clean;

    const isUnitUpgrade = String(r.upgrade || '').toLowerCase() === 'true';
    const unitRestriction = parseUnitRestriction(firstSentence, factionId, pool, !isUnitUpgrade);
    const phase = normalizePhase('', '', effectPart);
    const timing = normalizeTiming(effectPart, 'enhancement');
    const targetRestriction = extractTargetRestriction(clean, effectPart);
    const otherConditions = extractOtherConditions(effectPart, firstSentence, effectPart, '', 'enhancement');
    const mech = extractMechanics(effectPart, clean, name);

    out.push({
      id: `enh:${id}`,
      snapshot,
      sourceType: 'enhancement',
      faction_id: factionId,
      detachment: detachment || 'Detachment',
      detachment_id: detachmentId,
      name: titleCaseName(name),
      costLabel: ptsCost !== null ? `${ptsCost} Pkt` : 'Enhancement',
      cpCost: null,
      ptsCost,
      category: mech.category,
      buffSummary: mech.bullets.join(' · '),
      buffBullets: mech.bullets,
      phase,
      timing,
      unitRestriction,
      targetRestriction,
      otherConditions,
      mathBuffs: mech.mathBuffs,
    });
  }

  return out;
}

export function parseFactionAbilityRows(
  rows: Record<string, string>[],
  snapshot: string,
  extraKeywords?: Iterable<string>
): StructuredBuffRule[] {
  const pool = buildKeywordPool(extraKeywords);
  const out: StructuredBuffRule[] = [];
  const seenKey = new Set<string>();

  for (const r of rows) {
    const id = (r.id || '').trim();
    const name = (r.name || '').trim();
    const factionId = (r.faction_id || '').trim();
    const clean = stripHtmlKeepBreaks(r.description || '');

    if (!id || !name || !factionId || !clean) continue;
    if (SKIPPED_FACTION_ABILITY_NAMES.has(name.toLowerCase())) continue;
    if (/^(?:your\s+army\s+cannot\s+include|if\s+an\s+.*second\s+faction\s+keyword|you\s+can\s+include\s+any\s+of\s+the\s+following)/i.test(clean)) {
      continue;
    }

    const dedupe = `${factionId}|${name.toLowerCase()}`;
    if (seenKey.has(dedupe)) continue;
    seenKey.add(dedupe);

    const firstSentence = clean.split(/(?<=\.)\s+|\n/)[0] || clean;
    const unitRestriction = parseUnitRestriction(firstSentence, factionId, pool, false);
    const phase = normalizePhase('', '', clean);
    const timing = normalizeTiming(clean, 'faction');
    const targetRestriction = extractTargetRestriction(clean, clean);
    const otherConditions = extractOtherConditions(clean, firstSentence, clean, '', 'faction');
    const mech = extractMechanics(clean, clean, name);

    out.push({
      id: `fac:${id}`,
      snapshot,
      sourceType: 'faction',
      faction_id: factionId,
      detachment: 'Fraktionsregel',
      detachment_id: '',
      name: titleCaseName(name),
      costLabel: 'Fraktionsregel',
      cpCost: null,
      ptsCost: null,
      category: mech.category,
      buffSummary: mech.bullets.join(' · '),
      buffBullets: mech.bullets,
      phase,
      timing,
      unitRestriction,
      targetRestriction,
      otherConditions,
      mathBuffs: mech.mathBuffs,
    });
  }

  return out;
}
