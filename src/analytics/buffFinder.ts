import {
  AbilityEffect,
  BuffCategory,
  BuffSourceType,
  DatasheetFull,
  KeywordRestrictionSpec,
  StructuredBuffRule,
} from '../types/domain';
import { cleanUnitBuffs, UnitBuffs } from '../engine/unitBuffs';
import { getDatasheetBasePts, getDatasheetSubFaction } from './mathhammer';

export type BuffMatchMode = 'direct' | 'via-leader';

export interface MatchedBuffEntry {
  rule: StructuredBuffRule;
  matchMode: BuffMatchMode;
  viaLeaders: string[]; // Leader names that unlock this Enhancement / Character rule for a bodyguard unit
}

export interface BuffFinderFilters {
  sourceType: 'all' | BuffSourceType;
  category: 'all' | BuffCategory;
  detachment: string; // 'ALL' | 'CORE' | specific detachment name
  phase: string; // 'ALL' | phase group key
  smChapter: string; // 'ALL' | 'Adeptus Astartes' | 'Dark Angels' | 'Blood Angels' | ...
  smChapterOnly: boolean; // true = nur Ordens-eigene (ohne generische Codex SM)
  includeViaLeader: boolean;
  includeCoreStratagems: boolean;
  onlyMathApplicable: boolean;
  search: string;
}

export const DEFAULT_BUFF_FINDER_FILTERS: BuffFinderFilters = {
  sourceType: 'all',
  category: 'all',
  detachment: 'ALL',
  phase: 'ALL',
  smChapter: 'ALL',
  smChapterOnly: false,
  includeViaLeader: true,
  includeCoreStratagems: true,
  onlyMathApplicable: false,
  search: '',
};

export const SM_CHAPTER_LIST: string[] = [
  'Dark Angels',
  'Blood Angels',
  'Space Wolves',
  'Black Templars',
  'Deathwatch',
  'Ultramarines',
  'Imperial Fists',
  'Salamanders',
  'Iron Hands',
  'Raven Guard',
  'White Scars',
];

const BOARDING_ACTION_DETACHMENT_NAMES = new Set([
  'boarding strike',
  'pilum strike team',
  'shield of the void',
  'terminator assault',
]);

const SM_DETACHMENT_CHAPTER_MAP: Record<string, string> = {
  // Dark Angels
  'inner circle task force': 'Dark Angels',
  'wrath of the rock': 'Dark Angels',
  'darkflight pursuit': 'Dark Angels',
  'unforgiven task force': 'Dark Angels',
  'company of hunters': 'Dark Angels',
  "lion's blade task force": 'Dark Angels',
  // Blood Angels
  'angelic inheritors': 'Blood Angels',
  'encarmine speartip': 'Blood Angels',
  'wrath of the doomed': 'Blood Angels',
  'liberators assault group': 'Blood Angels',
  'liberator assault group': 'Blood Angels',
  'the lost brethren': 'Blood Angels',
  'angelic host': 'Blood Angels',
  'sons of sanguinius': 'Blood Angels',
  // Space Wolves
  'champions of fenris': 'Space Wolves',
  'saga of the beastslayer': 'Space Wolves',
  'saga of the great wolf': 'Space Wolves',
  'saga of the bold': 'Space Wolves',
  'saga of the hunter': 'Space Wolves',
  'champions of russ': 'Space Wolves',
  // Black Templars
  "marshal's household": 'Black Templars',
  'vow-sworn crusaders': 'Black Templars',
  'fist of the god-emperor': 'Black Templars',
  'righteous crusaders': 'Black Templars',
  // Deathwatch
  'black spear task force': 'Deathwatch',
  'deathwatch support': 'Deathwatch',
  // First Founding Codex Chapters
  'blade of ultramar': 'Ultramarines',
  'ceramite sentinels': 'Imperial Fists',
  "forgefather's seekers": 'Salamanders',
  "medusa's wrath": 'Iron Hands',
  'shadowmark talon': 'Raven Guard',
  'spearpoint task force': 'White Scars',
};

const SM_FACTION_RULE_CHAPTER_MAP: Record<string, string> = {
  'curse of the wulfen': 'Space Wolves',
  'the deathwing': 'Dark Angels',
  'the ravenwing': 'Dark Angels',
  'mission tactics': 'Deathwatch',
  'black templars vows': 'Black Templars',
  'templar vows': 'Black Templars',
};

function normKey(s: string): string {
  return (s || '')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function isBoardingActionDetachmentName(detachmentName: string): boolean {
  return BOARDING_ACTION_DETACHMENT_NAMES.has(normKey(detachmentName));
}

export function getSmDetachmentChapter(detachmentName: string): string {
  return SM_DETACHMENT_CHAPTER_MAP[normKey(detachmentName)] ?? 'Adeptus Astartes';
}

export function getSmRuleChapter(
  rule: StructuredBuffRule,
  leaderDatasheetMap?: Map<string, DatasheetFull>
): string {
  if (rule.faction_id !== 'SM') return '';

  if (rule.sourceType === 'leader' && rule.leaderDatasheetId && leaderDatasheetMap) {
    const leader = leaderDatasheetMap.get(rule.leaderDatasheetId);
    if (leader) return getDatasheetSubFaction(leader);
  }

  if (rule.detachment && rule.detachment !== 'Fraktionsregel' && rule.detachment !== 'Allgemein') {
    const detCh = SM_DETACHMENT_CHAPTER_MAP[normKey(rule.detachment)];
    if (detCh) return detCh;
  }

  const ruleCh = SM_FACTION_RULE_CHAPTER_MAP[normKey(rule.name)];
  if (ruleCh) return ruleCh;

  // Check explicit chapter keywords inside unitRestriction
  const allKws = [
    ...rule.unitRestriction.requiredAll,
    ...rule.unitRestriction.requiredAnyOf.flatMap((g) => g.flatMap((e) => e.split('+'))),
  ].map(normKey);
  if (allKws.some((k) => k === 'dark angels' || k === 'deathwing' || k === 'ravenwing')) {
    return 'Dark Angels';
  }
  if (allKws.some((k) => k === 'blood angels' || k === 'death company' || k === 'sanguinary guard')) {
    return 'Blood Angels';
  }
  if (
    allKws.some(
      (k) =>
        k === 'space wolves' ||
        k === 'wulfen' ||
        k === 'thunderwolf' ||
        k === 'blood claws' ||
        k === 'wolf guard'
    )
  ) {
    return 'Space Wolves';
  }
  if (allKws.some((k) => k === 'black templars' || k === 'crusader')) {
    return 'Black Templars';
  }
  if (allKws.some((k) => k === 'deathwatch' || k === 'kill team')) {
    return 'Deathwatch';
  }
  for (const ch of SM_CHAPTER_LIST) {
    if (allKws.includes(ch.toLowerCase())) return ch;
  }

  return 'Adeptus Astartes';
}

/**
 * Checks whether a Space Marines item (unit, leader, detachment, or buff rule)
 * is accessible under the chosen SM chapter filter.
 * - 'ALL': everything
 * - 'Adeptus Astartes': generic Codex SM only
 * - e.g. 'Dark Angels': generic Codex SM + Dark Angels (unless chapterOnly === true)
 */
export function isSmChapterAccessible(
  itemChapter: string,
  selectedChapter: string,
  chapterOnly = false
): boolean {
  if (!selectedChapter || selectedChapter === 'ALL') return true;
  if (selectedChapter === 'Adeptus Astartes') {
    return itemChapter === 'Adeptus Astartes';
  }
  if (chapterOnly) {
    return itemChapter === selectedChapter;
  }
  return itemChapter === 'Adeptus Astartes' || itemChapter === selectedChapter;
}

function normKw(s: string): string {
  return s
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function getUnitKeywordSet(unit: DatasheetFull): Set<string> {
  const set = new Set<string>();
  for (const k of unit.keywords) {
    const n = normKw(k);
    if (n) set.add(n);
  }
  for (const fk of unit.factionKeywords) {
    const n = normKw(fk);
    if (n) set.add(n);
  }
  if (unit.role) {
    const nr = normKw(unit.role);
    if (nr) set.add(nr);
    if (nr.includes('CHARACTER')) set.add('CHARACTER');
    if (nr.includes('EPIC HERO')) set.add('EPIC HERO');
    if (nr.includes('BATTLELINE')) set.add('BATTLELINE');
    if (nr.includes('DEDICATED TRANSPORT')) {
      set.add('DEDICATED TRANSPORT');
      set.add('TRANSPORT');
    }
  }

  // Name-level fallback tokens for specific sub-keywords (e.g. Dreadnought, Captain, Speeder)
  const nameUp = normKw(unit.name);
  if (nameUp) set.add(nameUp);
  if (nameUp.includes('DREADNOUGHT')) set.add('DREADNOUGHT');
  if (nameUp.includes('LAND RAIDER')) set.add('LAND RAIDER');
  if (nameUp.includes('SPEEDER')) set.add('SPEEDER');
  if (nameUp.includes('TERMINATOR')) set.add('TERMINATOR');
  if (nameUp.includes('GRAVIS')) set.add('GRAVIS');
  if (nameUp.includes('PHOBOS')) set.add('PHOBOS');
  if (nameUp.includes('JUMP PACK')) set.add('JUMP PACK');
  if (nameUp.includes('CAPTAIN')) set.add('CAPTAIN');
  if (nameUp.includes('SHIELD-CAPTAIN')) set.add('SHIELD-CAPTAIN');
  if (nameUp.includes('CHAPLAIN')) set.add('CHAPLAIN');
  if (nameUp.includes('LIBRARIAN')) set.add('LIBRARIAN');
  if (nameUp.includes('APOTHECARY')) set.add('APOTHECARY');
  if (nameUp.includes('TECHMARINE')) set.add('TECHMARINE');
  if (nameUp.includes('LIEUTENANT')) set.add('LIEUTENANT');
  if (nameUp.includes('ANCIENT')) set.add('ANCIENT');

  // Plurals / synonyms normalization
  if (set.has('BEASTS')) set.add('BEAST');
  if (set.has('BEAST')) set.add('BEASTS');

  return set;
}

function satisfiesKeywordSpec(
  kwSet: Set<string>,
  spec: KeywordRestrictionSpec,
  isEnhancement: boolean
): boolean {
  // Epic Heroes cannot take Enhancements in Warhammer 40k
  if (isEnhancement && kwSet.has('EPIC HERO')) {
    return false;
  }

  // Exclusions first
  for (const ex of spec.excluded) {
    if (kwSet.has(normKw(ex))) return false;
  }

  // Character-only check
  if (spec.characterOnly && !kwSet.has('CHARACTER')) {
    return false;
  }

  // Required ALL
  for (const req of spec.requiredAll) {
    const n = normKw(req);
    if (!kwSet.has(n)) return false;
  }

  // Required ANY OF groups (supports compound branches like "SKITARII + INFANTRY")
  for (const group of spec.requiredAnyOf) {
    if (group.length === 0) continue;
    const anyHit = group.some((entry) => {
      if (entry.includes('+')) {
        const parts = entry
          .split('+')
          .map((p) => normKw(p))
          .filter(Boolean);
        return parts.length > 0 && parts.every((p) => kwSet.has(p));
      }
      return kwSet.has(normKw(entry));
    });
    if (!anyHit) return false;
  }

  return true;
}

function abilityEffectToUnitBuffs(eff: AbilityEffect): UnitBuffs | null {
  const b: UnitBuffs = {};
  if (eff.hitMod) b.hitMod = eff.hitMod;
  if (eff.woundMod) b.woundMod = eff.woundMod;
  if (eff.bsMod) b.bsMod = eff.bsMod;
  if (eff.apMod) b.apMod = eff.apMod;
  if (eff.dmgMod) b.dmgMod = eff.dmgMod;
  if (eff.extraAttacks) b.extraAttacks = eff.extraAttacks;
  if (eff.extraStrength) b.extraStrength = eff.extraStrength;
  if (eff.rerollHits) b.rerollHits = eff.rerollHits;
  if (eff.rerollWounds) b.rerollWounds = eff.rerollWounds;
  if (eff.addLethal) b.addLethal = true;
  if (eff.addSustained === 1 || eff.addSustained === 2) b.addSustained = eff.addSustained;
  if (eff.addDev) b.addDev = true;
  if (eff.addLance) b.addLance = true;
  if (eff.ignoresCover) b.ignoresCover = true;
  if (eff.defSaveMod) b.defSaveMod = eff.defSaveMod;
  if (eff.defApMod) b.defApMod = eff.defApMod;
  if (eff.defHitMod || eff.defBsMod) b.defHitMod = eff.defHitMod ?? eff.defBsMod;
  if (eff.defWoundMod) b.defWoundMod = eff.defWoundMod;
  if (eff.defDamageReduction) b.defDamageReduction = eff.defDamageReduction;
  if (eff.defInvOverride === 4 || eff.defInvOverride === 5) b.defInvOverride = eff.defInvOverride;
  if (eff.defFnpOverride === 4 || eff.defFnpOverride === 5 || eff.defFnpOverride === 6) {
    b.defFnpOverride = eff.defFnpOverride;
  }
  return cleanUnitBuffs(b) ?? null;
}

function classifyAbilityEffect(eff: AbilityEffect): BuffCategory {
  const hasDef = Boolean(
    eff.defApMod ||
      eff.defBsMod ||
      eff.defHitMod ||
      eff.defWoundMod ||
      eff.defSaveMod ||
      eff.defDamageReduction ||
      eff.defHalveDamage ||
      eff.defInvOverride ||
      eff.defFnpOverride
  );
  const hasOff = Boolean(
    eff.hitMod ||
      eff.woundMod ||
      eff.bsMod ||
      eff.apMod ||
      eff.dmgMod ||
      eff.extraAttacks ||
      eff.extraStrength ||
      eff.rerollHits ||
      eff.rerollWounds ||
      eff.addLethal ||
      eff.addSustained ||
      eff.addDev ||
      eff.addTwinLinked ||
      eff.ignoresCover ||
      eff.addLance
  );
  if (hasOff && !hasDef) return 'offense';
  if (hasDef && !hasOff) return 'defense';
  if (hasOff) return 'offense';
  return 'utility';
}

function formatAbilityBullets(eff: AbilityEffect): string[] {
  const out: string[] = [];
  if (eff.rerollHits === 'fails') out.push('Trefferwürfe wiederholen (alle)');
  else if (eff.rerollHits === 'ones') out.push('Trefferwürfe von 1 wiederholen');
  if (eff.rerollWounds === 'fails') out.push('Verwundungswürfe wiederholen (alle)');
  else if (eff.rerollWounds === 'ones') out.push('Verwundungswürfe von 1 wiederholen');
  if (eff.bsMod) out.push(`+${eff.bsMod} BS/WS`);
  if (eff.hitMod) out.push(`${eff.hitMod > 0 ? '+' : '−'}${Math.abs(eff.hitMod)} Treffen`);
  if (eff.woundMod) out.push(`${eff.woundMod > 0 ? '+' : '−'}${Math.abs(eff.woundMod)} Verwunden`);
  if (eff.extraStrength) out.push(`+${eff.extraStrength} Stärke`);
  if (eff.extraAttacks) out.push(`+${eff.extraAttacks} Attacken`);
  if (eff.apMod) out.push(`+${eff.apMod} AP`);
  if (eff.dmgMod) out.push(`+${eff.dmgMod} Schaden`);
  if (eff.addLethal) out.push('[LETHAL HITS]');
  if (eff.addSustained) out.push(`[SUSTAINED HITS ${eff.addSustained}]`);
  if (eff.addDev) out.push('[DEVASTATING WOUNDS]');
  if (eff.addTwinLinked) out.push('[TWIN-LINKED]');
  if (eff.ignoresCover) out.push('[IGNORES COVER]');
  if (eff.addLance) out.push('[LANCE]');
  if (eff.defApMod) out.push(`−${Math.abs(eff.defApMod)} AP eingehend`);
  if (eff.defSaveMod) out.push(`+${eff.defSaveMod} Rüstungswurf`);
  if (eff.defHitMod || eff.defBsMod) out.push('−1 Treffen eingehend');
  if (eff.defWoundMod) out.push('−1 Verwunden eingehend');
  if (eff.defDamageReduction) out.push(`−${eff.defDamageReduction} Schaden eingehend`);
  if (eff.defHalveDamage) out.push('Eingehenden Schaden halbieren');
  if (eff.defInvOverride) out.push(`${eff.defInvOverride}++ Rettungswurf`);
  if (eff.defFnpOverride) out.push(`${eff.defFnpOverride}+ Feel No Pain`);
  return out.length > 0 ? out : [eff.summary || 'Leader-Fähigkeit'];
}

function buildLeaderCardsForSingleLeader(
  leader: DatasheetFull,
  bodyguardLabel: string
): StructuredBuffRule[] {
  const pts = getDatasheetBasePts(leader);
  const cards: StructuredBuffRule[] = [];

  const unitEffects = leader.abilities.filter(
    (ab) => ab.effect && ab.effect.scope === 'unit' && ab.type !== 'Core' && ab.type !== 'Faction'
  );

  if (unitEffects.length === 0) {
    const notable = leader.abilities.filter(
      (ab) =>
        ab.type === 'Datasheet' &&
        !/^leader$/i.test(ab.name) &&
        !/^damaged:/i.test(ab.name) &&
        !/^supreme commander$/i.test(ab.name)
    );
    if (notable.length === 0) return cards;

    cards.push({
      id: `leader:${leader.id}:utility`,
      snapshot: leader.snapshot,
      sourceType: 'leader',
      faction_id: leader.faction_id,
      detachment: 'Angehängter Leader',
      detachment_id: '',
      name: `${leader.name} (${notable.map((a) => a.name).slice(0, 2).join(', ')})`,
      costLabel: pts > 0 ? `${pts} Pkt` : 'Leader',
      cpCost: null,
      ptsCost: pts > 0 ? pts : null,
      category: 'utility',
      buffSummary: `Taktische Leader-Fähigkeit: ${notable.map((a) => a.name).slice(0, 2).join(' · ')}`,
      buffBullets: notable.map((a) => a.name).slice(0, 3),
      phase: 'Passiv / Immer',
      timing: 'Solange dieser Leader eine Einheit anführt',
      unitRestriction: {
        requiredAll: [],
        requiredAnyOf: [],
        excluded: [],
        label: bodyguardLabel,
      },
      targetRestriction: '—',
      otherConditions: ['Leader an Einheit angeschlossen'],
      mathBuffs: null,
      leaderDatasheetId: leader.id,
    });
    return cards;
  }

  for (const ab of unitEffects) {
    const eff = ab.effect!;
    const bullets = formatAbilityBullets(eff);
    const otherConditions: string[] = [];
    if (eff.phase === 'ranged') otherConditions.push('Nur Fernkampf');
    else if (eff.phase === 'melee') otherConditions.push('Nur Nahkampf');
    if (eff.timing === 'once_per_battle') otherConditions.push('1× pro Schlacht');
    if (eff.requiresDamagedState) otherConditions.push('Einheit unter Sollstärke');
    otherConditions.push('Leader an Einheit angeschlossen');

    const targetRestriction =
      eff.targetCond === 'monster_vehicle'
        ? 'Ziel: Monster / Vehicle'
        : eff.targetCond === 'non_monster_vehicle'
        ? 'Ziel: Nicht-Monster / Nicht-Vehicle'
        : eff.targetCond === 'infantry'
        ? 'Ziel: Infantry'
        : eff.targetCond === 's_gt_t'
        ? 'Eingehend mit Stärke > Widerstand'
        : '—';

    const phase =
      eff.phase === 'ranged'
        ? 'Eigene Schussphase'
        : eff.phase === 'melee'
        ? 'Nahkampfphase'
        : 'Passiv / Immer';

    const timing =
      eff.timing === 'once_per_battle'
        ? 'Einmal pro Schlacht (aktivierbar)'
        : eff.timing === 'conditional'
        ? 'Bedingt (solange Leader angeschlossen)'
        : 'Dauerhaft (solange Leader angeschlossen)';

    cards.push({
      id: `leader:${leader.id}:${ab.line}:${ab.name}`,
      snapshot: leader.snapshot,
      sourceType: 'leader',
      faction_id: leader.faction_id,
      detachment: 'Angehängter Leader',
      detachment_id: '',
      name: `${leader.name} — ${ab.name}`,
      costLabel: pts > 0 ? `${pts} Pkt` : 'Leader',
      cpCost: null,
      ptsCost: pts > 0 ? pts : null,
      category: classifyAbilityEffect(eff),
      buffSummary: bullets.join(' · '),
      buffBullets: bullets,
      phase,
      timing,
      unitRestriction: {
        requiredAll: [],
        requiredAnyOf: [],
        excluded: [],
        label: bodyguardLabel,
      },
      targetRestriction,
      otherConditions,
      mathBuffs: abilityEffectToUnitBuffs(eff),
      leaderDatasheetId: leader.id,
    });
  }

  return cards;
}

/**
 * Synthesizes StructuredBuffRule cards for all official attached Leaders of a specific unit.
 */
export function buildLeaderBuffCardsForUnit(
  unit: DatasheetFull,
  allDatasheets: DatasheetFull[]
): StructuredBuffRule[] {
  if (!unit.leaderIds || unit.leaderIds.length === 0) return [];
  const dsMap = new Map(allDatasheets.map((d) => [d.id, d]));
  const cards: StructuredBuffRule[] = [];

  for (const leaderId of unit.leaderIds) {
    const leader = dsMap.get(leaderId);
    if (!leader) continue;
    cards.push(...buildLeaderCardsForSingleLeader(leader, `Bodyguard: ${unit.name}`));
  }

  return cards;
}

/**
 * Synthesizes StructuredBuffRule cards for all Leaders in the active faction (or all factions)
 * when searching buffs without a unit filter.
 */
export function buildAllLeaderBuffCards(
  allDatasheets: DatasheetFull[],
  activeFactionId: string,
  smChapter = 'ALL',
  smChapterOnly = false
): StructuredBuffRule[] {
  const dsMap = new Map(allDatasheets.map((d) => [d.id, d]));
  const cards: StructuredBuffRule[] = [];

  for (const ds of allDatasheets) {
    if (activeFactionId !== 'ALL' && ds.faction_id !== activeFactionId) continue;
    if (!ds.ledDatasheetIds || ds.ledDatasheetIds.length === 0) continue;

    if (ds.faction_id === 'SM' && smChapter !== 'ALL') {
      const ch = getDatasheetSubFaction(ds);
      if (!isSmChapterAccessible(ch, smChapter, smChapterOnly)) continue;
    }

    const bodyguardNames = ds.ledDatasheetIds
      .map((id) => dsMap.get(id))
      .filter((bg): bg is DatasheetFull => {
        if (!bg) return false;
        if (bg.faction_id === 'SM' && smChapter !== 'ALL') {
          return isSmChapterAccessible(getDatasheetSubFaction(bg), smChapter, false);
        }
        return true;
      })
      .map((bg) => bg.name);
    const label =
      bodyguardNames.length > 0
        ? `Kann anführen: ${bodyguardNames.slice(0, 3).join(', ')}${
            bodyguardNames.length > 3 ? ` (+${bodyguardNames.length - 3})` : ''
          }`
        : 'Angehängter Leader';

    cards.push(...buildLeaderCardsForSingleLeader(ds, label));
  }

  return cards;
}

export function matchesPhaseBucket(phaseLabel: string, bucket: string): boolean {
  if (bucket === 'ALL') return true;
  const p = phaseLabel.toLowerCase();
  if (bucket === 'command') return p.includes('command');
  if (bucket === 'movement') return p.includes('bewegung');
  if (bucket === 'shooting') return p.includes('schuss');
  if (bucket === 'charge') return p.includes('charge');
  if (bucket === 'fight') return p.includes('nahkampf');
  if (bucket === 'passive')
    return p.includes('passiv') || p.includes('beliebig') || p.includes('schlachtrunde');
  return true;
}

function normalizeSearchText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[−–—]/g, '-')
    .replace(/[\[\]()]/g, ' ')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesBuffSearch(entry: MatchedBuffEntry, rawQuery: string): boolean {
  const qNorm = normalizeSearchText(rawQuery);
  if (!qNorm) return true;

  const r = entry.rule;
  const hay = normalizeSearchText(
    [
      r.name,
      r.buffSummary,
      r.buffBullets.join(' '),
      r.detachment,
      r.phase,
      r.timing,
      r.unitRestriction.label,
      r.targetRestriction,
      r.otherConditions.join(' '),
      entry.viaLeaders.join(' '),
    ].join(' ')
  );

  // Direct substring match first
  if (hay.includes(qNorm)) return true;

  // Token-by-token match (allows e.g. "sustained 1" -> "sustained hits 1", or "reroll hit" -> "trefferwürfe wiederholen")
  const tokens = qNorm.split(' ').filter(Boolean);
  return tokens.every((tok) => {
    if (hay.includes(tok)) return true;
    if (tok === 'reroll' || tok === 're-roll') return hay.includes('wiederholen');
    if (tok === 'fnp') return hay.includes('feel no pain');
    if (tok === 'inv' || tok === 'invuln') return hay.includes('rettungswurf') || hay.includes('++');
    if (tok === 'strength') return hay.includes('stärke');
    if (tok === 'attacks') return hay.includes('attacken');
    if (tok === 'damage') return hay.includes('schaden');
    if (tok === 'wound' || tok === 'wounds') return hay.includes('verwund');
    if (tok === 'hit' || tok === 'hits') return hay.includes('treffer') || hay.includes('hits');
    if (tok === 'melee') return hay.includes('nahkampf');
    if (tok === 'ranged') return hay.includes('fernkampf');
    return false;
  });
}

function filterAndSortMatchedBuffs(
  matched: MatchedBuffEntry[],
  filters: BuffFinderFilters
): MatchedBuffEntry[] {
  const qNorm = normalizeSearchText(filters.search);

  const filtered = matched.filter((entry) => {
    const r = entry.rule;
    if (filters.sourceType !== 'all' && r.sourceType !== filters.sourceType) return false;
    if (filters.category !== 'all' && r.category !== filters.category) return false;
    if (filters.detachment !== 'ALL') {
      if (filters.detachment === 'CORE') {
        if (r.faction_id !== 'CORE') return false;
      } else {
        const isDetScoped =
          r.sourceType === 'stratagem' ||
          r.sourceType === 'detachment' ||
          r.sourceType === 'enhancement';
        if (isDetScoped && r.faction_id !== 'CORE' && r.detachment !== filters.detachment) {
          return false;
        }
      }
    }
    if (!matchesPhaseBucket(r.phase, filters.phase)) return false;
    if (filters.onlyMathApplicable && !r.mathBuffs) return false;
    if (qNorm && !matchesBuffSearch(entry, filters.search)) return false;
    return true;
  });

  const sourceOrder: Record<BuffSourceType, number> = {
    faction: 0,
    detachment: 1,
    stratagem: 2,
    enhancement: 3,
    leader: 4,
  };

  filtered.sort((a, b) => {
    // When actively searching for a buff (e.g. "Sustained Hits 1"), rank direct buff-summary hits first!
    if (qNorm) {
      const aInBuff = normalizeSearchText(a.rule.buffSummary).includes(qNorm) ? 0 : 1;
      const bInBuff = normalizeSearchText(b.rule.buffSummary).includes(qNorm) ? 0 : 1;
      if (aInBuff !== bInBuff) return aInBuff - bInBuff;
    }
    if (a.matchMode !== b.matchMode) return a.matchMode === 'direct' ? -1 : 1;
    const sa = sourceOrder[a.rule.sourceType];
    const sb = sourceOrder[b.rule.sourceType];
    if (sa !== sb) return sa - sb;
    const ma = a.rule.mathBuffs ? 0 : 1;
    const mb = b.rule.mathBuffs ? 0 : 1;
    if (ma !== mb) return ma - mb;
    return a.rule.name.localeCompare(b.rule.name, 'de');
  });

  return filtered;
}

/**
 * Finds and ranks all buffs across the active faction (or all factions) WITHOUT a unit filter.
 * Includes Stratagems, Detachment Rules, Faction Rules, Enhancements, and all Leaders.
 */
export function findBuffsAcrossFaction(
  activeFactionId: string,
  allBuffRules: StructuredBuffRule[],
  allDatasheets: DatasheetFull[],
  filters: BuffFinderFilters
): MatchedBuffEntry[] {
  const matched: MatchedBuffEntry[] = [];
  const dsMap = new Map(allDatasheets.map((d) => [d.id, d]));

  for (const rule of allBuffRules) {
    if (isBoardingActionDetachmentName(rule.detachment)) continue;

    const isCore = rule.faction_id === 'CORE';
    if (isCore && !filters.includeCoreStratagems) continue;
    if (!isCore && activeFactionId !== 'ALL' && rule.faction_id !== activeFactionId) continue;

    if (!isCore && rule.faction_id === 'SM' && filters.smChapter !== 'ALL') {
      const ruleCh = getSmRuleChapter(rule, dsMap);
      if (!isSmChapterAccessible(ruleCh, filters.smChapter, filters.smChapterOnly)) continue;
    }

    matched.push({
      rule,
      matchMode: 'direct',
      viaLeaders: [],
    });
  }

  const allLeaderCards = buildAllLeaderBuffCards(
    allDatasheets,
    activeFactionId,
    filters.smChapter,
    filters.smChapterOnly
  );
  for (const lc of allLeaderCards) {
    matched.push({
      rule: lc,
      matchMode: 'direct',
      viaLeaders: [],
    });
  }

  return filterAndSortMatchedBuffs(matched, filters);
}

/**
 * Finds and ranks all applicable buffs for a chosen unit across all 5 sources:
 * Stratagems, Detachment Rules, Faction Rules, Enhancements, and Leaders.
 */
export function findBuffsForUnit(
  unit: DatasheetFull,
  allBuffRules: StructuredBuffRule[],
  allDatasheets: DatasheetFull[],
  filters: BuffFinderFilters
): MatchedBuffEntry[] {
  const unitKws = getUnitKeywordSet(unit);
  const dsMap = new Map(allDatasheets.map((d) => [d.id, d]));

  // Effective SM chapter: if user picked a chapter use it; else if unit itself belongs to a specific chapter (e.g. Deathwing Knights -> Dark Angels), automatically enforce Dark Angels + Generic!
  const unitChapter = unit.faction_id === 'SM' ? getDatasheetSubFaction(unit) : '';
  const effectiveSmChapter =
    unit.faction_id !== 'SM'
      ? 'ALL'
      : filters.smChapter !== 'ALL'
      ? filters.smChapter
      : unitChapter !== 'Adeptus Astartes'
      ? unitChapter
      : 'ALL';

  const eligibleLeaders = (unit.leaderIds || [])
    .map((id) => dsMap.get(id))
    .filter((d): d is DatasheetFull => {
      if (!d) return false;
      if (unit.faction_id === 'SM' && effectiveSmChapter !== 'ALL') {
        const lCh = getDatasheetSubFaction(d);
        if (!isSmChapterAccessible(lCh, effectiveSmChapter, false)) return false;
      }
      return true;
    })
    .map((leader) => ({
      leader,
      kws: getUnitKeywordSet(leader),
    }));

  const matched: MatchedBuffEntry[] = [];

  for (const rule of allBuffRules) {
    if (isBoardingActionDetachmentName(rule.detachment)) continue;

    const isCore = rule.faction_id === 'CORE';
    if (!isCore && rule.faction_id !== unit.faction_id) continue;
    if (isCore && !filters.includeCoreStratagems) continue;

    if (!isCore && unit.faction_id === 'SM' && effectiveSmChapter !== 'ALL') {
      const ruleCh = getSmRuleChapter(rule, dsMap);
      if (!isSmChapterAccessible(ruleCh, effectiveSmChapter, filters.smChapterOnly)) continue;
    }

    const isEnh = rule.sourceType === 'enhancement';

    if (satisfiesKeywordSpec(unitKws, rule.unitRestriction, isEnh)) {
      matched.push({
        rule,
        matchMode: 'direct',
        viaLeaders: [],
      });
      continue;
    }

    if (filters.includeViaLeader && eligibleLeaders.length > 0) {
      const needsChar =
        isEnh ||
        Boolean(rule.unitRestriction.characterOnly) ||
        rule.unitRestriction.requiredAll.includes('CHARACTER') ||
        rule.unitRestriction.requiredAnyOf.some((g) => g.includes('CHARACTER'));

      if (needsChar) {
        const qualifyingLeaders: string[] = [];
        for (const { leader, kws } of eligibleLeaders) {
          const checkSet = isEnh ? kws : new Set<string>([...kws, ...unitKws]);
          if (satisfiesKeywordSpec(checkSet, rule.unitRestriction, isEnh)) {
            qualifyingLeaders.push(leader.name);
          }
        }
        if (qualifyingLeaders.length > 0) {
          matched.push({
            rule,
            matchMode: 'via-leader',
            viaLeaders: qualifyingLeaders,
          });
        }
      }
    }
  }

  // Only include leaders compatible with effectiveSmChapter
  const filteredLeaderCards = buildLeaderBuffCardsForUnit(unit, allDatasheets).filter((lc) => {
    if (unit.faction_id !== 'SM' || effectiveSmChapter === 'ALL') return true;
    const lCh = getSmRuleChapter(lc, dsMap);
    return isSmChapterAccessible(lCh, effectiveSmChapter, filters.smChapterOnly);
  });

  for (const lc of filteredLeaderCards) {
    matched.push({
      rule: lc,
      matchMode: 'direct',
      viaLeaders: [],
    });
  }

  return filterAndSortMatchedBuffs(matched, filters);
}

/**
 * Merges a buff rule's mathBuffs into an existing UnitBuffs object cleanly.
 */
export function mergeRuleMathBuffs(
  base: UnitBuffs | undefined | null,
  addition: UnitBuffs
): UnitBuffs {
  const cur: UnitBuffs = { ...(base ?? {}) };
  if (addition.hitMod) cur.hitMod = Math.max(-1, Math.min(1, (cur.hitMod ?? 0) + addition.hitMod));
  if (addition.woundMod)
    cur.woundMod = Math.max(-1, Math.min(1, (cur.woundMod ?? 0) + addition.woundMod));
  if (addition.bsMod) cur.bsMod = Math.max(-1, Math.min(1, (cur.bsMod ?? 0) + addition.bsMod));
  if (addition.apMod) cur.apMod = Math.min(3, (cur.apMod ?? 0) + addition.apMod);
  if (addition.dmgMod) cur.dmgMod = Math.min(3, (cur.dmgMod ?? 0) + addition.dmgMod);
  if (addition.extraAttacks)
    cur.extraAttacks = Math.min(4, (cur.extraAttacks ?? 0) + addition.extraAttacks);
  if (addition.extraStrength)
    cur.extraStrength = Math.min(6, (cur.extraStrength ?? 0) + addition.extraStrength);
  if (addition.rerollHits === 'fails' || cur.rerollHits === 'fails') cur.rerollHits = 'fails';
  else if (addition.rerollHits === 'ones') cur.rerollHits = 'ones';
  if (addition.rerollWounds === 'fails' || cur.rerollWounds === 'fails') cur.rerollWounds = 'fails';
  else if (addition.rerollWounds === 'ones') cur.rerollWounds = 'ones';
  if (addition.critHitOn) {
    cur.critHitOn = cur.critHitOn
      ? (Math.min(cur.critHitOn, addition.critHitOn) as 4 | 5)
      : addition.critHitOn;
  }
  if (addition.addLethal) cur.addLethal = true;
  if (addition.addSustained) {
    cur.addSustained = Math.max(cur.addSustained ?? 0, addition.addSustained) as 1 | 2;
  }
  if (addition.addDev) cur.addDev = true;
  if (addition.addLance) cur.addLance = true;
  if (addition.ignoresCover) cur.ignoresCover = true;
  if (addition.defSaveMod) cur.defSaveMod = Math.min(1, (cur.defSaveMod ?? 0) + addition.defSaveMod);
  if (addition.defApMod) cur.defApMod = Math.max(-2, (cur.defApMod ?? 0) + addition.defApMod);
  if (addition.defHitMod) cur.defHitMod = Math.max(-1, (cur.defHitMod ?? 0) + addition.defHitMod);
  if (addition.defWoundMod)
    cur.defWoundMod = Math.max(-1, (cur.defWoundMod ?? 0) + addition.defWoundMod);
  if (addition.defDamageReduction) {
    cur.defDamageReduction = Math.max(cur.defDamageReduction ?? 0, addition.defDamageReduction);
  }
  if (addition.defInvOverride) {
    cur.defInvOverride = cur.defInvOverride
      ? (Math.min(cur.defInvOverride, addition.defInvOverride) as 4 | 5)
      : addition.defInvOverride;
  }
  if (addition.defFnpOverride) {
    cur.defFnpOverride = cur.defFnpOverride
      ? (Math.min(cur.defFnpOverride, addition.defFnpOverride) as 4 | 5 | 6)
      : addition.defFnpOverride;
  }
  return cleanUnitBuffs(cur) ?? {};
}
