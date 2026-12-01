import { CombatContext, Modifiers } from './crunch';
import { AbilityEffect } from '../types/domain';

export interface UnitBuffs {
  // Offense
  hitMod?: number;
  woundMod?: number;
  bsMod?: number;
  apMod?: number;
  dmgMod?: number;
  extraAttacks?: number;
  extraStrength?: number;
  rerollHits?: 'ones' | 'fails';
  rerollWounds?: 'ones' | 'fails';
  critHitOn?: 5 | 4;
  addLethal?: boolean;
  addSustained?: 1 | 2;
  addDev?: boolean;
  addLance?: boolean;
  ignoresCover?: boolean;
  halfRange?: boolean;
  charged?: boolean;
  heavyEligible?: boolean;
  // Defense (Durability / Haltbarkeit)
  defSaveMod?: number;
  defApMod?: number; // negative = Armor of Contempt (-1 AP incoming)
  defHitMod?: number; // negative = -1 to be Hit (Stealth / Smoke)
  defWoundMod?: number; // negative = -1 to be Wounded
  defDamageReduction?: number; // positive = -1 Damage
  defInvOverride?: 4 | 5;
  defFnpOverride?: 4 | 5 | 6;
}

function fmtSigned(v: number): string {
  return v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : '0';
}

/**
 * Strips falsy/zero fields and returns undefined if no buffs remain.
 */
export function cleanUnitBuffs(raw?: UnitBuffs | null): UnitBuffs | undefined {
  if (!raw) return undefined;
  const out: UnitBuffs = {};
  if (raw.hitMod) out.hitMod = raw.hitMod;
  if (raw.woundMod) out.woundMod = raw.woundMod;
  if (raw.bsMod) out.bsMod = raw.bsMod;
  if (raw.apMod) out.apMod = raw.apMod;
  if (raw.dmgMod) out.dmgMod = raw.dmgMod;
  if (raw.extraAttacks) out.extraAttacks = raw.extraAttacks;
  if (raw.extraStrength) out.extraStrength = raw.extraStrength;
  if (raw.rerollHits) out.rerollHits = raw.rerollHits;
  if (raw.rerollWounds) out.rerollWounds = raw.rerollWounds;
  if (raw.critHitOn) out.critHitOn = raw.critHitOn;
  if (raw.addLethal) out.addLethal = true;
  if (raw.addSustained) out.addSustained = raw.addSustained;
  if (raw.addDev) out.addDev = true;
  if (raw.addLance) out.addLance = true;
  if (raw.ignoresCover) out.ignoresCover = true;
  if (raw.halfRange) out.halfRange = true;
  if (raw.charged) out.charged = true;
  if (raw.heavyEligible) out.heavyEligible = true;
  if (raw.defSaveMod) out.defSaveMod = raw.defSaveMod;
  if (raw.defApMod) out.defApMod = raw.defApMod;
  if (raw.defHitMod) out.defHitMod = raw.defHitMod;
  if (raw.defWoundMod) out.defWoundMod = raw.defWoundMod;
  if (raw.defDamageReduction) out.defDamageReduction = raw.defDamageReduction;
  if (raw.defInvOverride) out.defInvOverride = raw.defInvOverride;
  if (raw.defFnpOverride) out.defFnpOverride = raw.defFnpOverride;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function hasAnyUnitBuff(buffs?: UnitBuffs | null): boolean {
  return Boolean(cleanUnitBuffs(buffs));
}

export function hasDefensiveUnitBuff(buffs?: UnitBuffs | null): boolean {
  if (!buffs) return false;
  return Boolean(
    buffs.defSaveMod ||
      buffs.defApMod ||
      buffs.defHitMod ||
      buffs.defWoundMod ||
      buffs.defDamageReduction ||
      buffs.defInvOverride ||
      buffs.defFnpOverride
  );
}

export function getUnitBuffChips(buffs?: UnitBuffs | null): string[] {
  if (!buffs) return [];
  const chips: string[] = [];
  if (buffs.rerollHits === 'fails') chips.push('Hit-RR');
  else if (buffs.rerollHits === 'ones') chips.push('Hit-RR 1er');
  if (buffs.rerollWounds === 'fails') chips.push('Wound-RR');
  else if (buffs.rerollWounds === 'ones') chips.push('Wound-RR 1er');
  if (buffs.bsMod) chips.push(`${fmtSigned(buffs.bsMod)} BS/WS`);
  if (buffs.hitMod) chips.push(`${fmtSigned(buffs.hitMod)} Hit`);
  if (buffs.woundMod) chips.push(`${fmtSigned(buffs.woundMod)} Wound`);
  if (buffs.apMod) chips.push(`${fmtSigned(buffs.apMod)} AP`);
  if (buffs.dmgMod) chips.push(`${fmtSigned(buffs.dmgMod)} D`);
  if (buffs.extraAttacks) chips.push(`+${buffs.extraAttacks} A`);
  if (buffs.extraStrength) chips.push(`+${buffs.extraStrength} S`);
  if (buffs.critHitOn) chips.push(`Crit ${buffs.critHitOn}+`);
  if (buffs.addLethal) chips.push('Lethal');
  if (buffs.addSustained) chips.push(`Sustained ${buffs.addSustained}`);
  if (buffs.addDev) chips.push('Dev. Wounds');
  if (buffs.addLance) chips.push('Lance');
  if (buffs.ignoresCover) chips.push('Ignores Cover');
  if (buffs.halfRange) chips.push('Half Range');
  if (buffs.charged) chips.push('Charged');
  if (buffs.heavyEligible) chips.push('Heavy');
  if (buffs.defApMod) chips.push(`Def ${fmtSigned(buffs.defApMod)} AP`);
  if (buffs.defSaveMod) chips.push(`Def ${fmtSigned(buffs.defSaveMod)} Sv`);
  if (buffs.defHitMod) chips.push(`Def ${fmtSigned(buffs.defHitMod)} Hit`);
  if (buffs.defWoundMod) chips.push(`Def ${fmtSigned(buffs.defWoundMod)} Wound`);
  if (buffs.defDamageReduction) chips.push(`−${buffs.defDamageReduction} D`);
  if (buffs.defInvOverride) chips.push(`${buffs.defInvOverride}++`);
  if (buffs.defFnpOverride) chips.push(`${buffs.defFnpOverride}+++ FNP`);
  return chips;
}

export function countUnitBuffs(buffs?: UnitBuffs | null): number {
  return getUnitBuffChips(buffs).length;
}

function mergeReroll(
  a: 'none' | 'ones' | 'fails',
  b?: 'ones' | 'fails'
): 'none' | 'ones' | 'fails' {
  if (!b) return a;
  if (a === 'fails' || b === 'fails') return 'fails';
  return 'ones';
}

export function mergeUnitBuffsIntoMods(baseMods: Modifiers, buffs?: UnitBuffs | null): Modifiers {
  if (!buffs) return baseMods;
  const hasModChange =
    buffs.bsMod ||
    buffs.hitMod ||
    buffs.woundMod ||
    buffs.apMod ||
    buffs.dmgMod ||
    buffs.rerollHits ||
    buffs.rerollWounds ||
    buffs.critHitOn ||
    buffs.addLethal ||
    buffs.addSustained ||
    buffs.addDev;
  if (!hasModChange) return baseMods;

  return {
    ...baseMods,
    bs_mods: buffs.bsMod ? [...baseMods.bs_mods, buffs.bsMod] : baseMods.bs_mods,
    hit_mods: buffs.hitMod ? [...baseMods.hit_mods, buffs.hitMod] : baseMods.hit_mods,
    wound_mods: buffs.woundMod ? [...baseMods.wound_mods, buffs.woundMod] : baseMods.wound_mods,
    ap_mod: baseMods.ap_mod + (buffs.apMod ?? 0),
    dmg_mod: baseMods.dmg_mod + (buffs.dmgMod ?? 0),
    reroll_hits: mergeReroll(baseMods.reroll_hits, buffs.rerollHits),
    reroll_wounds: mergeReroll(baseMods.reroll_wounds, buffs.rerollWounds),
    crit_hit_on: buffs.critHitOn ? Math.min(baseMods.crit_hit_on, buffs.critHitOn) : baseMods.crit_hit_on,
    add_lethal: baseMods.add_lethal || Boolean(buffs.addLethal),
    add_sustained: Math.max(baseMods.add_sustained, buffs.addSustained ?? 0),
    add_dev: baseMods.add_dev || Boolean(buffs.addDev),
  };
}

export function mergeUnitBuffsIntoCtx(
  baseCtx: CombatContext,
  buffs?: UnitBuffs | null
): CombatContext {
  if (!buffs || (!buffs.halfRange && !buffs.charged && !buffs.heavyEligible)) {
    return baseCtx;
  }
  return {
    ...baseCtx,
    half_range: baseCtx.half_range || Boolean(buffs.halfRange),
    charged: baseCtx.charged || Boolean(buffs.charged),
    heavy_eligible: baseCtx.heavy_eligible || Boolean(buffs.heavyEligible),
  };
}

/**
 * Converts weapon-characteristic and defensive per-unit buffs into a synthetic AbilityEffect
 * so crunchWithAbilityEffects and computeUnitDurability apply them natively.
 */
export function unitBuffsToAbilityEffects(buffs?: UnitBuffs | null): AbilityEffect[] {
  if (!buffs) return [];
  const hasEffectField =
    buffs.extraAttacks ||
    buffs.extraStrength ||
    buffs.addLance ||
    buffs.ignoresCover ||
    buffs.defSaveMod ||
    buffs.defApMod ||
    buffs.defHitMod ||
    buffs.defWoundMod ||
    buffs.defDamageReduction ||
    buffs.defInvOverride ||
    buffs.defFnpOverride;

  if (!hasEffectField) return [];

  const eff: AbilityEffect = {
    scope: 'unit',
    phase: 'all',
    timing: 'always',
    summary: getUnitBuffChips(buffs).join(', '),
    extraAttacks: buffs.extraAttacks,
    extraStrength: buffs.extraStrength,
    addLance: buffs.addLance,
    ignoresCover: buffs.ignoresCover,
    defSaveMod: buffs.defSaveMod,
    defApMod: buffs.defApMod,
    defHitMod: buffs.defHitMod,
    defWoundMod: buffs.defWoundMod,
    defDamageReduction: buffs.defDamageReduction,
    defInvOverride: buffs.defInvOverride,
    defFnpOverride: buffs.defFnpOverride,
  };
  return [eff];
}

export function serializeUnitBuffsKey(buffs?: UnitBuffs | null): string {
  const cleaned = cleanUnitBuffs(buffs);
  if (!cleaned) return '';
  return Object.keys(cleaned)
    .sort()
    .map((k) => `${k}:${String(cleaned[k as keyof UnitBuffs])}`)
    .join('|');
}
