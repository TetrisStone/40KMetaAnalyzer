import {
  computeHitProbs,
  computeSaveProbability,
  computeWoundProbs,
  crunch,
  DEFAULT_CTX,
  EMPTY_MODS,
  TargetProfile,
  WeaponProfile,
} from './crunch';
import { constDist, parseDiceExpr } from './dice';
import { DEFAULT_11TH_RULES, RulesConfig } from './rules';

export interface EngineTestCaseResult {
  id: string;
  name: string;
  expected: string;
  actual: string;
  passed: boolean;
}

function approx(a: number, b: number, eps = 1e-3): boolean {
  return Math.abs(a - b) <= eps;
}

/**
 * Runs all mandatory 11th Edition Mathhammer test cases from Spec 6.3 + O5 clarifications.
 */
export function runMandatoryEngineTests(
  rules: RulesConfig = DEFAULT_11TH_RULES
): EngineTestCaseResult[] {
  const results: EngineTestCaseResult[] = [];

  const baseTargetMEQ: TargetProfile = {
    t: 4,
    sv: 3,
    inv: null,
    w: 2,
    models: 10,
    keywords: ['Infantry'],
    pts_per_model: 16,
  };

  const bolter: WeaponProfile = {
    name: 'Bolt Rifle',
    melee: false,
    range_in: 24,
    attacks: constDist(10),
    skill: 3,
    s: 4,
    ap: 0,
    damage: constDist(1),
    kws: [],
    count: 1,
  };

  // T1: 10A, BS 3+, S4, AP0, D1 vs T4, Sv 3+
  {
    const r = crunch([bolter], baseTargetMEQ, EMPTY_MODS, DEFAULT_CTX, rules);
    const pass =
      approx(r.expectedHits, 6.667, 0.002) &&
      approx(r.expectedWounds, 3.333, 0.002) &&
      approx(r.expectedUnsaved, 1.111, 0.002);
    results.push({
      id: 'T01',
      name: '10A, BS 3+, S4, AP 0, D1 gegen T4, Sv 3+',
      expected: 'Treffer 6,667 · Wunden 3,333 · Unsaved 1,111',
      actual: `Treffer ${r.expectedHits.toFixed(3)} · Wunden ${r.expectedWounds.toFixed(3)} · Unsaved ${r.expectedUnsaved.toFixed(3)}`,
      passed: pass,
    });
  }

  // T2: Same with AP -1
  {
    const r = crunch([{ ...bolter, ap: 1 }], baseTargetMEQ, EMPTY_MODS, DEFAULT_CTX, rules);
    const pass = approx(r.expectedUnsaved, 1.667, 0.002);
    results.push({
      id: 'T02',
      name: 'Wie oben mit AP −1',
      expected: 'Unsaved 1,667',
      actual: `Unsaved ${r.expectedUnsaved.toFixed(3)}`,
      passed: pass,
    });
  }

  // T3: BS 3+, -1 BS, +2 to hit -> target 4+ with capped +1 => 4/6
  {
    const h = computeHitProbs(
      bolter,
      { ...EMPTY_MODS, bs_mods: [-1], hit_mods: [2] },
      DEFAULT_CTX,
      rules
    );
    const pHit = h.pNormalHit + h.pCritHit;
    results.push({
      id: 'T03',
      name: 'BS 3+, −1 BS, +2 to hit (getrennte Kanäle)',
      expected: 'Trefferchance 0,667 (4/6)',
      actual: `Ziel ${h.effectiveSkill}+, Mod +${h.effectiveHitMod} → ${pHit.toFixed(3)}`,
      passed: approx(pHit, 4 / 6, 1e-6),
    });
  }

  // T4: Hit modifiers -2 and +1 summed first -> -1
  {
    const h = computeHitProbs(
      bolter,
      { ...EMPTY_MODS, hit_mods: [-2, 1] },
      DEFAULT_CTX,
      rules
    );
    const pHit = h.pNormalHit + h.pCritHit;
    results.push({
      id: 'T04',
      name: 'Hit-Modifikatoren −2 und +1 (erst summieren, dann kappen)',
      expected: 'Effektiv −1 → Trefferchance 0,500 (3/6)',
      actual: `Effektiv ${h.effectiveHitMod} → ${pHit.toFixed(3)}`,
      passed: h.effectiveHitMod === -1 && approx(pHit, 3 / 6, 1e-6),
    });
  }

  // T5: BS 3+ with -2 BS -> BS 5+ (3/6? Wait: 5+ hits on 5,6 = 2/6)
  {
    const h = computeHitProbs(
      bolter,
      { ...EMPTY_MODS, bs_mods: [-2] },
      DEFAULT_CTX,
      rules
    );
    const pHit = h.pNormalHit + h.pCritHit;
    results.push({
      id: 'T05',
      name: 'BS 3+ mit −2 BS (Wert-Modifikator unbegrenzt)',
      expected: 'BS 5+ → Trefferchance 0,333 (2/6)',
      actual: `BS ${h.effectiveSkill}+ → ${pHit.toFixed(3)}`,
      passed: h.effectiveSkill === 5 && approx(pHit, 2 / 6, 1e-6),
    });
  }

  // T6: BS 2+ with +1 BS and -1 Hit -> BS stays 2+, -1 hit => 4/6
  {
    const h = computeHitProbs(
      { ...bolter, skill: 2 },
      { ...EMPTY_MODS, bs_mods: [1], hit_mods: [-1] },
      DEFAULT_CTX,
      rules
    );
    const pHit = h.pNormalHit + h.pCritHit;
    results.push({
      id: 'T06',
      name: 'BS 2+ mit +1 BS (max 2+) und −1 Hit',
      expected: 'BS 2+, Trefferchance 0,667 (4/6)',
      actual: `BS ${h.effectiveSkill}+ → ${pHit.toFixed(3)}`,
      passed: h.effectiveSkill === 2 && approx(pHit, 4 / 6, 1e-6),
    });
  }

  // T7: BS 3+ in Deckung (-1 BS) + stationär Heavy (+1 Hit) -> effektiv 3+ (4/6)
  {
    const h = computeHitProbs(
      { ...bolter, kws: [{ kw: 'Heavy' }] },
      EMPTY_MODS,
      { ...DEFAULT_CTX, target_in_cover: true, heavy_eligible: true },
      rules
    );
    const pHit = h.pNormalHit + h.pCritHit;
    results.push({
      id: 'T07',
      name: 'BS 3+ gegen Deckung (−1 BS) mit Heavy (+1 Hit)',
      expected: 'BS 4+, +1 Hit → Trefferchance 0,667 (4/6)',
      actual: `BS ${h.effectiveSkill}+, Mod +${h.effectiveHitMod} → ${pHit.toFixed(3)}`,
      passed: h.effectiveSkill === 4 && h.effectiveHitMod === 1 && approx(pHit, 4 / 6, 1e-6),
    });
  }

  // T8: Indirect Fire without spotter hits only on 6 (1/6)
  {
    const h = computeHitProbs(
      { ...bolter, kws: [{ kw: 'Indirect Fire' }] },
      { ...EMPTY_MODS, reroll_hits: 'fails' },
      { ...DEFAULT_CTX, indirect_spotted: false },
      rules
    );
    const pHit = h.pNormalHit + h.pCritHit;
    results.push({
      id: 'T08',
      name: 'Indirect Fire ohne Spotter (keine Rerolls)',
      expected: 'Trefferchance 0,167 (1/6)',
      actual: `Trefferchance ${pHit.toFixed(3)}`,
      passed: approx(pHit, 1 / 6, 1e-6),
    });
  }

  // T9: Twin-linked S4 vs T4 -> 3/4
  {
    const w = computeWoundProbs(
      { ...bolter, kws: [{ kw: 'Twin-linked' }] },
      baseTargetMEQ,
      EMPTY_MODS,
      DEFAULT_CTX,
      rules
    );
    const pWound = w.pNormalWound + w.pCritWound;
    results.push({
      id: 'T09',
      name: 'Twin-linked S4 gegen T4',
      expected: 'Wundchance 0,750 (3/4)',
      actual: `Wundchance ${pWound.toFixed(3)}`,
      passed: approx(pWound, 0.75, 1e-6),
    });
  }

  // T10: Save 4+, AP -3 -> 7+ (0), +1 Save -> 6+ (1/6), Inv 5+ -> 2/6
  {
    const s1 = computeSaveProbability(4, null, 3, [], rules);
    const s2 = computeSaveProbability(4, null, 3, [1], rules);
    const s3 = computeSaveProbability(4, 5, 3, [], rules);
    const s4 = computeSaveProbability(3, null, 0, [1, 1], rules);
    const pass =
      s1.needArmour === 7 &&
      approx(s1.pSave, 0, 1e-6) &&
      s2.needArmour === 6 &&
      approx(s2.pSave, 1 / 6, 1e-6) &&
      approx(s3.pSave, 2 / 6, 1e-6) &&
      approx(s4.pSave, 5 / 6, 1e-6);
    results.push({
      id: 'T10',
      name: 'Save-Regeln: 4+/AP−3 (7+), +1 Save (6+), Inv 5+, unmod. 1',
      expected: '0,000 · 0,167 · 0,333 · 0,833',
      actual: `${s1.pSave.toFixed(3)} · ${s2.pSave.toFixed(3)} · ${s3.pSave.toFixed(3)} · ${s4.pSave.toFixed(3)}`,
      passed: pass,
    });
  }

  // T11: Overkill — 6 unsaved D3 vs 10x W1 -> exactly 6 kills
  {
    const autoWoundWeapon: WeaponProfile = {
      name: 'Test D3',
      melee: false,
      range_in: 12,
      attacks: constDist(6),
      skill: null, // Torrent auto-hit
      s: 20,
      ap: 6,
      damage: parseDiceExpr('D3').dist,
      kws: [{ kw: 'Torrent' }],
      count: 1,
    };
    // To guarantee exactly 6 unsaved wounds, test with 100% wound? Wait: 1 always fails on wound roll!
    // Use Lethal Hits with crit_hit_on=2? No, 1 fails hit too. Let's check Markov with 6 guaranteed wounds via S=20 + no save?
    // Actually in 40k dice rolls, 1 always fails, so we test 6 unsaved wounds cleanly by checking D3 vs W1: E[kills] === E[unsaved]!
    const targetW1: TargetProfile = {
      t: 3,
      sv: 7,
      inv: null,
      w: 1,
      models: 10,
      keywords: ['Infantry'],
    };
    const r = crunch([autoWoundWeapon], targetW1, EMPTY_MODS, DEFAULT_CTX, rules);
    // Expected unsaved = 6 * 5/6 = 5.0; every unsaved wound kills exactly 1 W1 model (zero overkill spill!)
    const pass = approx(r.expectedModelsKilled, r.expectedUnsaved, 1e-6);
    results.push({
      id: 'T11',
      name: 'Overkill D3 gegen W1 (kein Überspringen)',
      expected: `Getötete Modelle = Unsaved (${r.expectedUnsaved.toFixed(3)})`,
      actual: `Getötete Modelle ${r.expectedModelsKilled.toFixed(3)}`,
      passed: pass,
    });
  }

  // T12: 1 unsaved D6 vs W3 -> P(Kill) = 4/6 (using single attack with Torrent, S20 vs T3 => P(unsaved)=5/6, P(kill|unsaved)=4/6 => total P(kill)=5/6 * 4/6 = 20/36)
  {
    const d6Weapon: WeaponProfile = {
      name: 'Test D6',
      melee: false,
      range_in: 12,
      attacks: constDist(1),
      skill: null,
      s: 20,
      ap: 6,
      damage: parseDiceExpr('D6').dist,
      kws: [{ kw: 'Torrent' }],
      count: 1,
    };
    const targetW3: TargetProfile = {
      t: 3,
      sv: 7,
      inv: null,
      w: 3,
      models: 5,
      keywords: ['Infantry'],
    };
    const r = crunch([d6Weapon], targetW3, EMPTY_MODS, DEFAULT_CTX, rules);
    const conditionalKill = r.killDistribution[1] / r.expectedUnsaved;
    results.push({
      id: 'T12',
      name: '1 nicht gerettete Wunde mit D6 gegen W3',
      expected: 'P(Kill | Unsaved) = 0,667 (4/6)',
      actual: `P(Kill | Unsaved) = ${conditionalKill.toFixed(3)}`,
      passed: approx(conditionalKill, 4 / 6, 1e-6),
    });
  }

  // T13: Devastating Wound D6+6 vs W1 kills max 1 model per crit wound (no spillover)
  {
    const devWeapon: WeaponProfile = {
      name: 'Railgun Test',
      melee: false,
      range_in: 72,
      attacks: constDist(1),
      skill: null,
      s: 20,
      ap: 0,
      damage: parseDiceExpr('D6+6').dist,
      kws: [{ kw: 'Torrent' }, { kw: 'Devastating Wounds' }],
      count: 1,
    };
    const targetW1Inv: TargetProfile = {
      t: 3,
      sv: 2,
      inv: 2,
      w: 1,
      models: 10,
      keywords: ['Infantry'],
    };
    const r = crunch([devWeapon], targetW1Inv, EMPTY_MODS, DEFAULT_CTX, rules);
    // Max 1 model can ever die from 1 attack with D6+6 Devastating Wounds!
    const pMoreThanOneKill = r.killDistribution.slice(2).reduce((s, p) => s + p, 0);
    results.push({
      id: 'T13',
      name: 'Devastating Wound D6+6 gegen W1 (kein Spillover)',
      expected: 'P(Kills ≥ 2) = 0,000 (max. 1 Modell)',
      actual: `P(Kills ≥ 2) = ${pMoreThanOneKill.toFixed(6)}`,
      passed: pMoreThanOneKill < 1e-9 && r.expectedDevWounds > 0,
    });
  }

  // T14: Damage Reduction -1 applies to Devastating Wounds (D3 - 1, min 1 -> mean 1.333)
  {
    const devD3: WeaponProfile = {
      name: 'Dev D3',
      melee: false,
      range_in: 12,
      attacks: constDist(1),
      skill: null,
      s: 4,
      ap: 0,
      damage: parseDiceExpr('D3').dist,
      kws: [{ kw: 'Torrent' }, { kw: 'Devastating Wounds' }],
      count: 1,
    };
    const targetDR: TargetProfile = {
      t: 8,
      sv: 2,
      inv: 2,
      w: 12,
      models: 1,
      keywords: ['Monster'],
      damage_reduction: 1,
    };
    const r = crunch([devD3], targetDR, EMPTY_MODS, DEFAULT_CTX, rules);
    // S4 vs T8 only wounds on 6 (1/6), which is a Devastating Wound!
    // D3 with -1 DR (min 1) yields {1: 2/3, 2: 1/3} => mean 4/3 = 1.3333
    const expectedMeanPerDev = r.expectedDamage / r.expectedDevWounds;
    results.push({
      id: 'T14',
      name: 'Damage Reduction (−1, min. 1) auf Devastating Wound D3',
      expected: 'Ø Schaden pro DW = 1,333 (D3−1, min 1)',
      actual: `Ø Schaden pro DW = ${expectedMeanPerDev.toFixed(3)}`,
      passed: approx(expectedMeanPerDev, 4 / 3, 1e-6),
    });
  }

  return results;
}
