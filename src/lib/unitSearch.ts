export interface UnitSearchMatch {
  matched: boolean;
  /** Higher = better match: 3 = exact/compact name hit, 2 = fuzzy/token name hit, 1 = keyword/reason hit */
  score: number;
  matchedByKeywordOnly: boolean;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`\-_/.,:;()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compact(text: string): string {
  return normalize(text).replace(/\s+/g, '');
}

/**
 * Computes bounded Levenshtein distance (returns maxDist + 1 if exceeded).
 * Fast for short unit-name tokens and catches 1-char typos like "deathing" -> "deathwing".
 */
function boundedEditDistance(a: string, b: string, maxDist: number): number {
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

function tokenMatchesWord(queryToken: string, candidateWord: string): boolean {
  if (candidateWord.includes(queryToken)) return true;
  if (queryToken.length < 4 || candidateWord.length < 4) return false;
  // Allow 1 edit typo against prefix or full word for tokens >= 5 chars (e.g. "deathing" vs "deathwing")
  const maxDist = queryToken.length >= 5 ? 1 : 0;
  if (maxDist === 0) return false;
  if (boundedEditDistance(queryToken, candidateWord, maxDist) <= maxDist) return true;
  // Also compare against candidate prefix of similar length (e.g. "impulser" vs "impulsor", "terminat" vs "terminator")
  if (candidateWord.length > queryToken.length) {
    const prefix = candidateWord.slice(0, queryToken.length + 1);
    if (boundedEditDistance(queryToken, prefix, maxDist) <= maxDist) return true;
    const exactPrefix = candidateWord.slice(0, queryToken.length);
    if (boundedEditDistance(queryToken, exactPrefix, maxDist) <= maxDist) return true;
  }
  return false;
}

/**
 * Matches a user search query against a unit's name, keywords, and optional extra texts (e.g. advisor reasons).
 * Prioritizes direct name matches over keyword-only matches and tolerates missing spaces ("landraider")
 * as well as minor 1-character typos ("deathing knight" -> "Deathwing Knights").
 */
export function matchUnitSearch(
  rawQuery: string,
  name: string,
  keywords: string[],
  extraTexts?: string[]
): UnitSearchMatch {
  const qNorm = normalize(rawQuery);
  if (!qNorm) {
    return { matched: true, score: 0, matchedByKeywordOnly: false };
  }

  const qCompact = qNorm.replace(/\s+/g, '');
  const nameNorm = normalize(name);
  const nameCompact = nameNorm.replace(/\s+/g, '');

  // 1. Direct name substring or space-insensitive substring ("landraider" -> "Land Raider")
  if (nameNorm.includes(qNorm) || (qCompact.length >= 3 && nameCompact.includes(qCompact))) {
    const startsBonus = nameNorm.startsWith(qNorm) || nameCompact.startsWith(qCompact) ? 0.5 : 0;
    return { matched: true, score: 3 + startsBonus, matchedByKeywordOnly: false };
  }

  const qTokens = qNorm.split(' ').filter(Boolean);
  const nameWords = nameNorm.split(' ').filter(Boolean);

  // 2. All query tokens match words in unit name (exact substring or 1-char typo tolerance)
  if (
    qTokens.length > 0 &&
    qTokens.every((qt) => nameWords.some((nw) => tokenMatchesWord(qt, nw)))
  ) {
    return { matched: true, score: 2.5, matchedByKeywordOnly: false };
  }

  // 3. Direct keyword substring match
  const kwNorms = keywords.map(normalize);
  if (kwNorms.some((k) => k.includes(qNorm) || (qCompact.length >= 3 && compact(k).includes(qCompact)))) {
    return { matched: true, score: 1.5, matchedByKeywordOnly: true };
  }

  // 4. Extra texts (e.g. advisor recommendation reasons) direct substring match
  const extraNorms = extraTexts ? extraTexts.map(normalize) : [];
  if (extraNorms.some((e) => e.includes(qNorm))) {
    return { matched: true, score: 1.2, matchedByKeywordOnly: true };
  }

  // 5. All query tokens match across combined name + keywords + extraTexts (with typo tolerance)
  const combinedWords = [
    ...nameWords,
    ...kwNorms.flatMap((k) => k.split(' ')),
    ...extraNorms.flatMap((e) => e.split(' ')),
  ].filter(Boolean);

  if (
    qTokens.length > 0 &&
    qTokens.every((qt) => combinedWords.some((w) => tokenMatchesWord(qt, w)))
  ) {
    const anyNameHit = qTokens.some((qt) => nameWords.some((nw) => tokenMatchesWord(qt, nw)));
    return {
      matched: true,
      score: anyNameHit ? 1.8 : 1.0,
      matchedByKeywordOnly: !anyNameHit,
    };
  }

  return { matched: false, score: 0, matchedByKeywordOnly: false };
}
