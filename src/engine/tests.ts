import {
  computeHitProbs,
  computeSaveProbability,
  computeWoundProbs,
  crunch,
  crunchBatches,
  DEFAULT_CTX,
  EMPTY_MODS,
  TargetProfile,
  WeaponProfile,
} from './crunch';
import { constDist, parseDiceExpr } from './dice';
import { DEFAULT_11TH_RULES, RulesConfig } from './rules';
import { computeUnitDurability, crunchWithAbilityEffects } from '../analytics/mathhammer';
import { evaluateArmyList } from '../analytics/listCheck';
import { DatasheetFull, TargetArchetype } from '../types/domain';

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

  // T15: Dice keyword arguments (Rapid Fire D6+3 & Melta D3 after halve-damage)
  {
    const rfWeapon: WeaponProfile = {
      name: 'Battle Cannon',
      melee: false,
      range_in: 72,
      attacks: constDist(3),
      skill: 3,
      s: 10,
      ap: 1,
      damage: constDist(3),
      kws: [{ kw: 'rapid fire', arg: 'D6+3', num: null }],
      count: 1,
    };
    const rRf = crunch(
      [rfWeapon],
      baseTargetMEQ,
      EMPTY_MODS,
      { ...DEFAULT_CTX, half_range: true },
      rules
    );
    const meltaWeapon: WeaponProfile = {
      name: 'Melta D3',
      melee: false,
      range_in: 12,
      attacks: constDist(1),
      skill: null,
      s: 20,
      ap: 6,
      damage: constDist(3),
      kws: [{ kw: 'Torrent' }, { kw: 'melta', arg: 'D3', num: null }],
      count: 1,
    };
    const rMelta = crunch(
      [meltaWeapon],
      { t: 4, sv: 7, inv: null, w: 12, models: 1, keywords: ['Monster'], halve_damage: true },
      EMPTY_MODS,
      { ...DEFAULT_CTX, half_range: true },
      rules
    );
    const meanDmgPerUnsaved = rMelta.expectedDamage / rMelta.expectedUnsaved;
    const pass = approx(rRf.expectedAttacks, 9.5, 1e-6) && approx(meanDmgPerUnsaved, 4.0, 1e-6);
    results.push({
      id: 'T15',
      name: 'Würfel-Keywords: Rapid Fire D6+3 & Melta D3 (nach ½ Schaden)',
      expected: 'RF Ø Attacken = 9,500 · Melta Ø Dmg/Unsaved = 4,000',
      actual: `RF Ø Attacken = ${rRf.expectedAttacks.toFixed(3)} · Melta Ø Dmg = ${meanDmgPerUnsaved.toFixed(3)}`,
      passed: pass,
    });
  }

  // T16: crunchBatches Markov carryover across batches (partial wounds + multi-batch tank wipe)
  {
    const ping: WeaponProfile = {
      name: 'Ping',
      melee: false,
      range_in: 24,
      attacks: constDist(1),
      skill: null,
      s: 20,
      ap: 6,
      damage: constDist(1),
      kws: [{ kw: 'Torrent' }],
      count: 1,
    };
    const targetW2: TargetProfile = {
      t: 3,
      sv: 7,
      inv: null,
      w: 2,
      models: 1,
      keywords: ['Infantry'],
    };
    const rW2 = crunchBatches([{ weapons: [ping] }, { weapons: [ping] }], targetW2, rules);

    const chip10: WeaponProfile = { ...ping, attacks: constDist(10) };
    const tankW12: TargetProfile = {
      t: 3,
      sv: 7,
      inv: null,
      w: 12,
      models: 1,
      keywords: ['Vehicle'],
    };
    const rTank = crunchBatches([{ weapons: [chip10] }, { weapons: [chip10] }], tankW12, rules);
    const pass = approx(rW2.wipeProbability, 25 / 36, 1e-6) && rTank.wipeProbability > 0.99;
    results.push({
      id: 'T16',
      name: 'crunchBatches: Markov-Rest-LP-Übertrag über Batches',
      expected: 'W2 Wipe = 0,694 (25/36) · W12-Tank (2×10×D1) Wipe > 0,990',
      actual: `W2 Wipe = ${rW2.wipeProbability.toFixed(3)} · W12 Wipe = ${rTank.wipeProbability.toFixed(3)}`,
      passed: pass,
    });
  }

  // T17: Case-insensitive Extra Attacks protection in crunchWithAbilityEffects
  {
    const extraWep: WeaponProfile = {
      name: 'Tail',
      melee: true,
      range_in: 0,
      attacks: constDist(2),
      skill: 3,
      s: 5,
      ap: 1,
      damage: constDist(1),
      kws: [{ kw: 'EXTRA ATTACKS' }],
      count: 1,
    };
    const mainWep: WeaponProfile = {
      name: 'Claws',
      melee: true,
      range_in: 0,
      attacks: constDist(4),
      skill: 3,
      s: 5,
      ap: 1,
      damage: constDist(1),
      kws: [],
      count: 1,
    };
    const r = crunchWithAbilityEffects(
      [mainWep, extraWep],
      baseTargetMEQ,
      EMPTY_MODS,
      DEFAULT_CTX,
      rules,
      [{ timing: 'always', scope: 'model', phase: 'melee', extraAttacks: 2, summary: '+2 A' }],
      true
    );
    const pass = approx(r.weaponBreakdowns[0]?.expectedAttacks ?? 0, 6, 1e-6) &&
      approx(r.weaponBreakdowns[1]?.expectedAttacks ?? 0, 2, 1e-6);
    results.push({
      id: 'T17',
      name: 'Extra Attacks Case-Insensitivität (+2 A blockiert)',
      expected: 'Hauptwaffe 6,000 A · EXTRA ATTACKS 2,000 A',
      actual: `Hauptwaffe ${(r.weaponBreakdowns[0]?.expectedAttacks ?? 0).toFixed(3)} · Extra ${(r.weaponBreakdowns[1]?.expectedAttacks ?? 0).toFixed(3)}`,
      passed: pass,
    });
  }

  // T18: Non-saturating Harmonic Mean durability (no 100-pt floor & heavy tank > chaff)
  {
    const makeDs = (
      id: string,
      name: string,
      t: number,
      sv: number,
      w: number,
      models: number,
      pts: number,
      kws: string[]
    ): DatasheetFull => ({
      snapshot: 'test',
      id,
      name,
      faction_id: 'TEST',
      faction_name: 'Test',
      role: 'Infantry',
      virtual: '',
      link: '',
      models: [{ snapshot: 'test', datasheet_id: id, line: '1', model: name, m: 6, t, sv, inv: null, inv_conditional: false, w, ld: 7, oc: 1, base_size: '32mm' }],
      weapons: [],
      costs: [{ snapshot: 'test', datasheet_id: id, line: '1', description: `${models} models`, models, pts }],
      wargearCosts: [],
      keywords: kws,
      factionKeywords: ['TEST'],
      abilities: [],
      leaderIds: [],
      ledDatasheetIds: [],
      loadouts: [],
      variants: [],
      defenseOverride: null,
      inferredFnp: null,
      inferredDr: 0,
    });

    const fragile10 = makeDs('fragile10', 'Fragile 10pt', 3, 6, 1, 1, 10, ['Infantry']);
    const chaff45 = makeDs('chaff45', 'Chaff 10x', 2, 6, 1, 10, 45, ['Infantry']);
    const landRaider = makeDs('lr220', 'Tank T12 2+', 12, 2, 16, 1, 220, ['Vehicle']);

    const dFragile = computeUnitDurability(fragile10, EMPTY_MODS, DEFAULT_CTX, rules, 'all', 1);
    const dChaff = computeUnitDurability(chaff45, EMPTY_MODS, DEFAULT_CTX, rules, 'all', 10);
    const dTank = computeUnitDurability(landRaider, EMPTY_MODS, DEFAULT_CTX, rules, 'all', 1);

    const pass = dFragile.ptsToKill < 50 && dTank.durabilityPerPt > dChaff.durabilityPerPt;
    results.push({
      id: 'T18',
      name: 'Haltbarkeit: Kein 100-Pkt-Floor & T12-Panzer > Chaff',
      expected: '10-Pkt-Modell < 50 Pkt · Tank/Pkt > Chaff/Pkt',
      actual: `10-Pkt=${dFragile.ptsToKill.toFixed(1)} Pkt · Tank=${dTank.durabilityPerPt.toFixed(2)}× vs Chaff=${dChaff.durabilityPerPt.toFixed(2)}×`,
      passed: pass,
    });
  }

  // T19: evaluateArmyList phaseMode='both' caps single-squad kills cleanly (no ranged+melee double counting)
  {
    const hybridDs: DatasheetFull = {
      snapshot: 'test',
      id: 'hybrid_1',
      name: 'Hybrid Squad',
      faction_id: 'TEST',
      faction_name: 'Test',
      role: 'Infantry',
      virtual: '',
      link: '',
      models: [{ snapshot: 'test', datasheet_id: 'hybrid_1', line: '1', model: 'Hybrid', m: 6, t: 5, sv: 3, inv: null, inv_conditional: false, w: 2, ld: 6, oc: 2, base_size: '32mm' }],
      weapons: [
        {
          snapshot: 'test',
          datasheet_id: 'hybrid_1',
          line: '1',
          line_in_wargear: '1',
          name: 'Heavy Rifle',
          melee: false,
          range_in: 24,
          bs_ws: 2,
          s: 12,
          ap: 4,
          a_mean: 4,
          a_min: 4,
          a_max: 4,
          a_dist: constDist(4),
          a_raw: '4',
          d_mean: 4,
          d_min: 4,
          d_max: 4,
          d_dist: constDist(4),
          d_raw: '4',
          keywords: [{ kw: 'Torrent' }],
        },
        {
          snapshot: 'test',
          datasheet_id: 'hybrid_1',
          line: '2',
          line_in_wargear: '1',
          name: 'Power Fist',
          melee: true,
          range_in: 0,
          bs_ws: 2,
          s: 12,
          ap: 4,
          a_mean: 4,
          a_min: 4,
          a_max: 4,
          a_dist: constDist(4),
          a_raw: '4',
          d_mean: 4,
          d_min: 4,
          d_max: 4,
          d_dist: constDist(4),
          d_raw: '4',
          keywords: [],
        },
      ],
      costs: [{ snapshot: 'test', datasheet_id: 'hybrid_1', line: '1', description: '5 models', models: 5, pts: 150 }],
      wargearCosts: [],
      keywords: ['Infantry'],
      factionKeywords: ['TEST'],
      abilities: [],
      leaderIds: [],
      ledDatasheetIds: [],
      loadouts: [
        { datasheet_id: 'hybrid_1', unit_size: 5, weapon_line: '1', weapon_line_in_wargear: '1', count: 5, source: 'manual' },
        { datasheet_id: 'hybrid_1', unit_size: 5, weapon_line: '2', weapon_line_in_wargear: '1', count: 5, source: 'manual' },
      ],
      variants: [],
      defenseOverride: null,
      inferredFnp: null,
      inferredDr: 0,
    };

    const testArch: TargetArchetype = {
      id: 'teq_t5',
      label: 'T6 / W3 / 2+ 4++ Elite Terminator (5 Modelle)',
      t: 6,
      sv: 2,
      inv: 4,
      w: 3,
      fnp: null,
      damage_reduction: 0,
      models: 5,
      keywords: ['Infantry'],
      pts_per_model: 36,
      weight_manual: 1,
    };

    const evalRes = evaluateArmyList(
      [{ uid: 'u1', datasheetId: 'hybrid_1', unitSize: 5, quantity: 1 }],
      [hybridDs],
      [testArch],
      [],
      'off',
      EMPTY_MODS,
      DEFAULT_CTX,
      rules,
      2000,
      'both'
    );
    const row = evalRes.archetypeOutputs[0];
    const pass =
      row.expectedModelsKilled <= testArch.models + 1e-6 &&
      row.totalPtsKilled <= row.targetTotalPts + 1e-6;
    results.push({
      id: 'T19',
      name: 'Listen-Check Beides-Modus: kein Über-Kill (> 100 % Ziel)',
      expected: `Max ${testArch.models} Mod. & ${row.targetTotalPts} Pkt`,
      actual: `${row.expectedModelsKilled.toFixed(3)} Mod. · ${row.totalPtsKilled.toFixed(1)} Pkt`,
      passed: pass,
    });
  }

  // T20: Knight Ion Shield (5++ ranged-only, no invuln in melee)
  {
    const knightTarget: TargetProfile = {
      t: 11,
      sv: 3,
      inv: 5,
      inv_ranged: 5,
      inv_melee: null,
      inv_conditional: false,
      w: 26,
      models: 1,
      keywords: ['Vehicle', 'Titanic'],
      pts_per_model: 400,
    };
    const rangedAp4: WeaponProfile = {
      name: 'Melta Probe',
      melee: false,
      range_in: 18,
      attacks: constDist(6),
      skill: null, // auto-hit (Torrent)
      s: 12, // wounds T11 on 3+ (4/6)
      ap: 4, // Sv 3+ -> 7+ (no armor save), 5++ ranged applies -> 4/6 unsaved
      damage: constDist(1),
      kws: [{ kw: 'Torrent' }],
      count: 1,
    };
    const meleeAp4: WeaponProfile = {
      ...rangedAp4,
      name: 'Melee AP-4 Probe',
      melee: true,
      range_in: 0,
    };
    const rRanged = crunch([rangedAp4], knightTarget, EMPTY_MODS, DEFAULT_CTX, rules);
    const rMelee = crunch([meleeAp4], knightTarget, EMPTY_MODS, DEFAULT_CTX, rules);
    const expRanged = 6 * (4 / 6) * (4 / 6); // 2.6667 (5++ active)
    const expMelee = 6 * (4 / 6) * 1.0; // 4.0000 (no invuln in melee)
    const pass =
      approx(rRanged.expectedDamage, expRanged, 1e-4) &&
      approx(rMelee.expectedDamage, expMelee, 1e-4);
    results.push({
      id: 'T20',
      name: 'Knight Ionenschild: 5++ nur im Fernkampf, nicht im Nahkampf',
      expected: `Fernk. ${expRanged.toFixed(3)} Dmg (5++) · Nahk. ${expMelee.toFixed(3)} Dmg (kein Inv)`,
      actual: `Fernk. ${rRanged.expectedDamage.toFixed(3)} Dmg · Nahk. ${rMelee.expectedDamage.toFixed(3)} Dmg`,
      passed: pass,
    });
  }

  // T21: Split-phase (Howling Banshees 5++/4++ NK), melee-only (Judiciar 4++ NK) & conditional (Archon 2++*)
  {
    const bansheeTarget: TargetProfile = {
      t: 3,
      sv: 4,
      inv: 5,
      inv_ranged: 5,
      inv_melee: 4,
      inv_conditional: false,
      w: 1,
      models: 10,
      keywords: ['Infantry'],
    };
    const judiciarTarget: TargetProfile = {
      t: 5,
      sv: 3,
      inv: 4,
      inv_ranged: null,
      inv_melee: 4,
      inv_conditional: false,
      w: 4,
      models: 1,
      keywords: ['Infantry', 'Character'],
    };
    const archonTarget: TargetProfile = {
      t: 3,
      sv: 4,
      inv: 2,
      inv_ranged: 2,
      inv_melee: 2,
      inv_conditional: true,
      w: 4,
      models: 1,
      keywords: ['Infantry', 'Character'],
    };
    const rangedProbe: WeaponProfile = {
      name: 'Ranged AP-3',
      melee: false,
      range_in: 24,
      attacks: constDist(1),
      skill: null,
      s: 6,
      ap: 3,
      damage: constDist(1),
      kws: [{ kw: 'Torrent' }],
      count: 1,
    };
    const meleeProbe: WeaponProfile = { ...rangedProbe, name: 'Melee AP-3', melee: true, range_in: 0 };

    const bR = crunch([rangedProbe], bansheeTarget, EMPTY_MODS, DEFAULT_CTX, rules).weaponBreakdowns[0].effectiveSaveChance;
    const bM = crunch([meleeProbe], bansheeTarget, EMPTY_MODS, DEFAULT_CTX, rules).weaponBreakdowns[0].effectiveSaveChance;
    const jR = crunch([rangedProbe], judiciarTarget, EMPTY_MODS, DEFAULT_CTX, rules).weaponBreakdowns[0].effectiveSaveChance;
    const jM = crunch([meleeProbe], judiciarTarget, EMPTY_MODS, DEFAULT_CTX, rules).weaponBreakdowns[0].effectiveSaveChance;
    const aOff = crunch([rangedProbe], archonTarget, EMPTY_MODS, DEFAULT_CTX, rules).weaponBreakdowns[0].effectiveSaveChance;
    const aOn = crunch([rangedProbe], archonTarget, EMPTY_MODS, { ...DEFAULT_CTX, target_inv_active: true }, rules).weaponBreakdowns[0].effectiveSaveChance;

    const pass =
      approx(bR, 2 / 6, 1e-6) &&
      approx(bM, 3 / 6, 1e-6) &&
      approx(jR, 1 / 6, 1e-6) &&
      approx(jM, 3 / 6, 1e-6) &&
      approx(aOff, 0, 1e-6) &&
      approx(aOn, 5 / 6, 1e-6);

    results.push({
      id: 'T21',
      name: 'Phasen-Retter (Banshee 5++/4++NK, Judiciar 4++NK) & Bedingter Invul (Archon 2++*)',
      expected: 'Banshee 33/50% · Judiciar 17/50% · Archon 0/83%',
      actual: `Banshee ${(bR * 100).toFixed(0)}/${(bM * 100).toFixed(0)}% · Judiciar ${(jR * 100).toFixed(0)}/${(jM * 100).toFixed(0)}% · Archon ${(aOff * 100).toFixed(0)}/${(aOn * 100).toFixed(0)}%`,
      passed: pass,
    });
  }

  // T22: Dec 2026 Core Rules — Ignores Cover negates terrain cover, but NOT Stealth; Stealth + Cover still max -1 BS
  {
    const icWeapon: WeaponProfile = {
      ...bolter,
      kws: [{ kw: 'Ignores Cover' }],
    };
    const hTerrain = computeHitProbs(
      icWeapon,
      EMPTY_MODS,
      { ...DEFAULT_CTX, target_in_cover: true },
      rules
    );
    const hStealth = computeHitProbs(
      icWeapon,
      EMPTY_MODS,
      { ...DEFAULT_CTX, target_stealth: true },
      rules
    );
    const hBoth = computeHitProbs(
      bolter,
      EMPTY_MODS,
      { ...DEFAULT_CTX, target_in_cover: true, target_stealth: true },
      rules
    );
    const pass =
      hTerrain.effectiveSkill === 3 &&
      hStealth.effectiveSkill === 4 &&
      hBoth.effectiveSkill === 4;
    results.push({
      id: 'T22',
      name: 'Dez-2026 Core Rule: Ignores Cover vs. Deckung (BS 3+) & Stealth (BS 4+, kein Stack)',
      expected: 'Deckung BS 3+ · Stealth BS 4+ · Beides BS 4+',
      actual: `Deckung BS ${hTerrain.effectiveSkill}+ · Stealth BS ${hStealth.effectiveSkill}+ · Beides BS ${hBoth.effectiveSkill}+`,
      passed: pass,
    });
  }

  return results;
}
