import { WeaponKeyword } from '../engine/crunch';
import { parseDiceExpr } from '../engine/dice';
import {
  AbilityEffect,
  DatasheetAbility,
  DatasheetAbilityOverride,
  DatasheetCost,
  DatasheetCostOverride,
  DatasheetFull,
  DatasheetModel,
  DatasheetModelOverride,
  DatasheetOverride,
  DatasheetWargearCost,
  DatasheetWeapon,
  DatasheetWeaponOverride,
} from '../types/domain';

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseOptionalRoll(val: unknown, min = 2, max = 6): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Math.round(Number(val));
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

export function inferFnpFromAbilityList(abilities: DatasheetAbility[]): number | null {
  let best: number | null = null;
  for (const ab of abilities) {
    if (ab.effect?.timing === 'always' && ab.effect.defFnpOverride) {
      best = best === null ? ab.effect.defFnpOverride : Math.min(best, ab.effect.defFnpOverride);
      continue;
    }
    const name = ab.name.toLowerCase();
    if (name.includes('feel no pain') && !ab.effect) {
      const m = `${ab.name} ${ab.parameter}`.match(/([2-6])\+/);
      if (m) {
        const val = Number(m[1]);
        best = best === null ? val : Math.min(best, val);
      }
    }
  }
  return best;
}

export function inferDrFromAbilityList(abilities: DatasheetAbility[]): number {
  let dr = 0;
  for (const ab of abilities) {
    if (ab.effect?.timing === 'always' && ab.effect.defDamageReduction) {
      dr = Math.max(dr, ab.effect.defDamageReduction);
    }
  }
  return dr;
}

/**
 * Generates a concise German mechanical summary for a structured AbilityEffect.
 */
export function buildAbilityEffectSummary(eff: Omit<AbilityEffect, 'summary'>): string {
  const parts: string[] = [];

  // Defensive
  if (eff.defDamageReduction && eff.defDamageReduction > 0) {
    parts.push(`−${eff.defDamageReduction} Schaden`);
  }
  if (eff.defHalveDamage) parts.push('½ Schaden');
  if (eff.defBsMod && eff.defBsMod < 0) {
    parts.push(
      eff.defBsMod === -1 && eff.phase === 'ranged'
        ? 'Stealth (−1 BS Beschuss)'
        : `${eff.defBsMod} BS (gegner.)`
    );
  }
  if (eff.defHitMod) {
    parts.push(`${eff.defHitMod > 0 ? `+${eff.defHitMod}` : `−${Math.abs(eff.defHitMod)}`} Hit (gegner.)`);
  }
  if (eff.defWoundMod) {
    const sign = eff.defWoundMod > 0 ? `+${eff.defWoundMod}` : `−${Math.abs(eff.defWoundMod)}`;
    parts.push(
      eff.targetCond === 's_gt_t' ? `${sign} Verwunden (S>T)` : `${sign} Verwunden (gegner.)`
    );
  }
  if (eff.defApMod) {
    parts.push(`${eff.defApMod > 0 ? `+${eff.defApMod}` : `−${Math.abs(eff.defApMod)}`} AP (gegner.)`);
  }
  if (eff.defSaveMod) {
    parts.push(`${eff.defSaveMod > 0 ? `+${eff.defSaveMod}` : `−${Math.abs(eff.defSaveMod)}`} Save`);
  }
  if (eff.defInvOverride) parts.push(`${eff.defInvOverride}++ Retter`);
  if (eff.defFnpOverride) parts.push(`FNP ${eff.defFnpOverride}+`);
  if (eff.defExtraWounds && eff.defExtraWounds > 0) parts.push(`+${eff.defExtraWounds} W`);

  // Offensive
  if (eff.bsMod) parts.push(`${eff.bsMod > 0 ? `+${eff.bsMod}` : `−${Math.abs(eff.bsMod)}`} BS/WS`);
  if (eff.hitMod) parts.push(`${eff.hitMod > 0 ? `+${eff.hitMod}` : `−${Math.abs(eff.hitMod)}`} Hit`);
  if (eff.woundMod) parts.push(`${eff.woundMod > 0 ? `+${eff.woundMod}` : `−${Math.abs(eff.woundMod)}`} Wound`);
  if (eff.apMod) parts.push(`${eff.apMod > 0 ? `+${eff.apMod}` : `−${Math.abs(eff.apMod)}`} AP`);
  if (eff.dmgMod) parts.push(`${eff.dmgMod > 0 ? `+${eff.dmgMod}` : `−${Math.abs(eff.dmgMod)}`} D`);
  if (eff.extraAttacks) parts.push(`+${eff.extraAttacks} A`);
  if (eff.extraStrength) parts.push(`+${eff.extraStrength} S`);
  if (eff.rerollHits === 'ones') parts.push('Hit-RR 1er');
  else if (eff.rerollHits === 'fails') parts.push('Hit-RR alle');
  if (eff.rerollWounds === 'ones') parts.push('Wound-RR 1er');
  else if (eff.rerollWounds === 'fails') parts.push('Wound-RR alle');
  if (eff.addLethal) parts.push('Lethal Hits');
  if (eff.addSustained && eff.addSustained > 0) parts.push(`Sustained ${eff.addSustained}`);
  if (eff.addDev) parts.push('Dev. Wounds');
  if (eff.addTwinLinked) parts.push('Twin-Linked');
  if (eff.ignoresCover) parts.push('Ignores Cover');
  if (eff.addLance) parts.push('Lance (bei Charge)');

  if (parts.length === 0) return 'Manueller Effekt';

  const phaseTag = eff.phase === 'ranged' ? ' (Fernk.)' : eff.phase === 'melee' ? ' (Nahk.)' : '';
  const condTag =
    eff.targetCond === 'non_monster_vehicle'
      ? ' [Nicht-Fzg/Mon]'
      : eff.targetCond === 'monster_vehicle'
      ? ' [Fzg/Mon]'
      : eff.targetCond === 'infantry'
      ? ' [Infantry]'
      : '';
  return `${parts.join(' · ')}${phaseTag}${condTag}`;
}

/**
 * Formats WeaponKeyword[] into a compact comma-separated string for editing.
 */
export function formatWeaponKeywords(kws: WeaponKeyword[]): string {
  return kws
    .map((k) => {
      const low = k.kw.toLowerCase();
      if (low === 'anti' && k.arg && k.num) {
        return `Anti-${k.arg} ${k.num}+`;
      }
      if (low === 'sustained hits' && k.arg && k.arg.includes('|')) {
        const [val, cond] = k.arg.split('|');
        return `Sustained Hits ${val}: ${cond}`;
      }
      if ((low === 'lethal hits' || low === 'devastating wounds') && k.arg) {
        return `${k.kw}: ${k.arg}`;
      }
      if (k.arg) return `${k.kw} ${k.arg}`;
      if (k.num !== null && k.num !== undefined) return `${k.kw} ${k.num}`;
      return k.kw;
    })
    .join(', ');
}

/**
 * Parses a comma-separated weapon keyword string back into structured WeaponKeyword[].
 */
export function parseWeaponKeywordString(input: string): WeaponKeyword[] {
  const tokens = input
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  const out: WeaponKeyword[] = [];
  for (const tok of tokens) {
    const lower = tok.toLowerCase();

    const antiMatch = tok.match(/^anti-([a-z0-9\s/-]+?)\s+(\d+)\+$/i);
    if (antiMatch) {
      out.push({ kw: 'Anti', arg: antiMatch[1].trim(), num: Number(antiMatch[2]) });
      continue;
    }

    const condSimple = tok.match(/^(lethal hits|devastating wounds)\s*:\s*(.+)$/i);
    if (condSimple) {
      const kwName = condSimple[1].toLowerCase() === 'lethal hits' ? 'Lethal Hits' : 'Devastating Wounds';
      out.push({ kw: kwName, arg: condSimple[2].trim(), num: null });
      continue;
    }

    const condSus = tok.match(/^sustained hits\s+([a-z0-9+]+)\s*:\s*(.+)$/i);
    if (condSus) {
      const rawVal = condSus[1].toUpperCase();
      const cond = condSus[2].trim();
      out.push({
        kw: 'Sustained Hits',
        arg: `${rawVal}|${cond}`,
        num: /^\d+$/.test(rawVal) ? Number(rawVal) : null,
      });
      continue;
    }

    const paramMatch = tok.match(/^(blast|cleave|rapid fire|melta|sustained hits)(?:\s+([a-z0-9+]+))?$/i);
    if (paramMatch) {
      const canonical =
        paramMatch[1].toLowerCase() === 'blast'
          ? 'Blast'
          : paramMatch[1].toLowerCase() === 'cleave'
          ? 'Cleave'
          : paramMatch[1].toLowerCase() === 'rapid fire'
          ? 'Rapid Fire'
          : paramMatch[1].toLowerCase() === 'melta'
          ? 'Melta'
          : 'Sustained Hits';
      const rawArg = (paramMatch[2] ?? '1').toUpperCase();
      out.push({
        kw: canonical,
        arg: rawArg,
        num: /^\d+$/.test(rawArg) ? Number(rawArg) : null,
      });
      continue;
    }

    if (lower === 'pistol' || lower === 'close-quarters') {
      out.push({ kw: 'Close-Quarters', arg: null, num: null });
      continue;
    }

    out.push({ kw: tok, arg: null, num: null });
  }
  return out;
}

/**
 * Validates and normalizes an untrusted DatasheetOverride payload (shared by Express API & JSON import).
 */
export function sanitizeDatasheetOverride(raw: unknown): DatasheetOverride | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const datasheet_id = typeof obj.datasheet_id === 'string' ? obj.datasheet_id.trim() : '';
  if (!datasheet_id) return null;

  const out: DatasheetOverride = {
    datasheet_id,
    updated_at:
      typeof obj.updated_at === 'string' && obj.updated_at.trim()
        ? obj.updated_at.trim()
        : new Date().toISOString(),
  };

  if (typeof obj.note === 'string') {
    const trimmed = obj.note.trim().slice(0, 300);
    if (trimmed) out.note = trimmed;
  }

  if (Array.isArray(obj.models) && obj.models.length > 0) {
    const models: DatasheetModelOverride[] = [];
    for (let i = 0; i < obj.models.length; i++) {
      const m = obj.models[i] as Record<string, unknown>;
      if (!m || typeof m !== 'object') continue;
      const inv = parseOptionalRoll(m.inv, 2, 6);
      const invRanged =
        m.inv_ranged === undefined ? inv : parseOptionalRoll(m.inv_ranged, 2, 6);
      const invMelee =
        m.inv_melee === undefined ? inv : parseOptionalRoll(m.inv_melee, 2, 6);
      const effectiveInv = inv ?? invRanged ?? invMelee;
      models.push({
        line: typeof m.line === 'string' && m.line.trim() ? m.line.trim() : String(i + 1),
        model:
          typeof m.model === 'string' && m.model.trim()
            ? m.model.trim().slice(0, 80)
            : `Modell ${i + 1}`,
        m: clampInt(m.m, 0, 60, 6),
        t: clampInt(m.t, 1, 20, 4),
        sv: clampInt(m.sv, 2, 7, 3),
        inv: effectiveInv,
        inv_ranged: invRanged,
        inv_melee: invMelee,
        inv_conditional: Boolean(m.inv_conditional),
        w: clampInt(m.w, 1, 100, 1),
        ld: clampInt(m.ld, 2, 12, 6),
        oc: clampInt(m.oc, 0, 30, 1),
        base_size: typeof m.base_size === 'string' ? m.base_size.trim().slice(0, 40) : '',
      });
    }
    if (models.length > 0) out.models = models;
  }

  if (Array.isArray(obj.costs) && obj.costs.length > 0) {
    const costs: DatasheetCostOverride[] = [];
    const seen = new Set<number>();
    for (const cRaw of obj.costs) {
      const c = cRaw as Record<string, unknown>;
      if (!c || typeof c !== 'object') continue;
      const modelsCount = clampInt(c.models, 1, 50, 1);
      const pts = clampInt(c.pts, 1, 5000, 50);
      if (seen.has(modelsCount)) continue;
      seen.add(modelsCount);
      costs.push({
        models: modelsCount,
        pts,
        description:
          typeof c.description === 'string' && c.description.trim()
            ? c.description.trim().slice(0, 80)
            : `${modelsCount} ${modelsCount === 1 ? 'model' : 'models'}`,
      });
    }
    costs.sort((a, b) => a.models - b.models);
    if (costs.length > 0) out.costs = costs;
  }

  if (Array.isArray(obj.wargearCosts)) {
    const wg: DatasheetWargearCost[] = [];
    for (const wRaw of obj.wargearCosts) {
      const w = wRaw as Record<string, unknown>;
      if (!w || typeof w !== 'object') continue;
      const name = typeof w.name === 'string' ? w.name.trim().slice(0, 80) : '';
      const pts = clampInt(w.pts, 0, 500, 0);
      if (name && pts > 0) wg.push({ name, pts });
    }
    out.wargearCosts = wg;
  }

  if (Array.isArray(obj.weapons)) {
    const weapons: DatasheetWeaponOverride[] = [];
    for (let i = 0; i < obj.weapons.length; i++) {
      const w = obj.weapons[i] as Record<string, unknown>;
      if (!w || typeof w !== 'object') continue;
      const name = typeof w.name === 'string' ? w.name.trim().slice(0, 100) : '';
      if (!name) continue;
      const melee = Boolean(w.melee);
      const aRaw = typeof w.a_raw === 'string' && w.a_raw.trim() ? w.a_raw.trim() : '1';
      const dRaw = typeof w.d_raw === 'string' && w.d_raw.trim() ? w.d_raw.trim() : '1';
      const kws: WeaponKeyword[] = Array.isArray(w.keywords)
        ? w.keywords
            .filter((k): k is Record<string, unknown> => Boolean(k && typeof k === 'object'))
            .map((k) => ({
              kw: String(k.kw ?? '').trim(),
              arg: typeof k.arg === 'string' && k.arg.trim() ? k.arg.trim() : null,
              num:
                k.num === null || k.num === undefined || k.num === ''
                  ? null
                  : Number.isFinite(Number(k.num))
                  ? Number(k.num)
                  : null,
            }))
            .filter((k) => k.kw.length > 0)
        : [];
      weapons.push({
        line: typeof w.line === 'string' && w.line.trim() ? w.line.trim() : `m${i + 1}`,
        line_in_wargear:
          typeof w.line_in_wargear === 'string' && w.line_in_wargear.trim()
            ? w.line_in_wargear.trim()
            : '1',
        name,
        melee,
        range_in: melee ? 0 : clampInt(w.range_in, 0, 200, 24),
        bs_ws: parseOptionalRoll(w.bs_ws, 2, 6),
        s: clampInt(w.s, 1, 30, 4),
        ap: clampInt(w.ap, 0, 6, 0),
        a_raw: aRaw,
        d_raw: dRaw,
        keywords: kws,
      });
    }
    out.weapons = weapons;
  }

  if (Array.isArray(obj.abilities)) {
    const abilities: DatasheetAbilityOverride[] = [];
    for (let i = 0; i < obj.abilities.length; i++) {
      const a = obj.abilities[i] as Record<string, unknown>;
      if (!a || typeof a !== 'object') continue;
      const name = typeof a.name === 'string' ? a.name.trim().slice(0, 100) : '';
      if (!name) continue;
      let effect: AbilityEffect | null = null;
      if (a.effect && typeof a.effect === 'object') {
        const e = a.effect as Record<string, unknown>;
        const timing =
          e.timing === 'always' || e.timing === 'conditional' || e.timing === 'once_per_battle'
            ? e.timing
            : 'conditional';
        const scope = e.scope === 'model' ? 'model' : 'unit';
        const phase = e.phase === 'ranged' || e.phase === 'melee' ? e.phase : 'all';
        const targetCond =
          e.targetCond === 'monster_vehicle' ||
          e.targetCond === 'non_monster_vehicle' ||
          e.targetCond === 'infantry' ||
          e.targetCond === 's_gt_t'
            ? e.targetCond
            : undefined;
        const baseEff: Omit<AbilityEffect, 'summary'> = {
          timing,
          scope,
          phase,
          ...(targetCond ? { targetCond } : {}),
          ...(e.requiresDamagedState ? { requiresDamagedState: true } : {}),
          ...(Number(e.hitMod) ? { hitMod: clampInt(e.hitMod, -2, 2, 0) } : {}),
          ...(Number(e.woundMod) ? { woundMod: clampInt(e.woundMod, -2, 2, 0) } : {}),
          ...(Number(e.bsMod) ? { bsMod: clampInt(e.bsMod, -3, 3, 0) } : {}),
          ...(Number(e.apMod) ? { apMod: clampInt(e.apMod, -3, 3, 0) } : {}),
          ...(Number(e.dmgMod) ? { dmgMod: clampInt(e.dmgMod, -2, 6, 0) } : {}),
          ...(Number(e.extraAttacks) ? { extraAttacks: clampInt(e.extraAttacks, 1, 10, 1) } : {}),
          ...(Number(e.extraStrength) ? { extraStrength: clampInt(e.extraStrength, 1, 10, 1) } : {}),
          ...(e.rerollHits === 'ones' || e.rerollHits === 'fails' ? { rerollHits: e.rerollHits } : {}),
          ...(e.rerollWounds === 'ones' || e.rerollWounds === 'fails'
            ? { rerollWounds: e.rerollWounds }
            : {}),
          ...(e.addLethal ? { addLethal: true } : {}),
          ...(Number(e.addSustained) > 0
            ? { addSustained: clampInt(e.addSustained, 1, 4, 1) }
            : {}),
          ...(e.addDev ? { addDev: true } : {}),
          ...(e.addTwinLinked ? { addTwinLinked: true } : {}),
          ...(e.ignoresCover ? { ignoresCover: true } : {}),
          ...(e.addLance ? { addLance: true } : {}),
          ...(Number(e.defBsMod) ? { defBsMod: clampInt(e.defBsMod, -3, 3, 0) } : {}),
          ...(Number(e.defHitMod) ? { defHitMod: clampInt(e.defHitMod, -2, 2, 0) } : {}),
          ...(Number(e.defWoundMod) ? { defWoundMod: clampInt(e.defWoundMod, -2, 2, 0) } : {}),
          ...(Number(e.defApMod) ? { defApMod: clampInt(e.defApMod, -3, 3, 0) } : {}),
          ...(Number(e.defSaveMod) ? { defSaveMod: clampInt(e.defSaveMod, -2, 2, 0) } : {}),
          ...(Number(e.defDamageReduction) > 0
            ? { defDamageReduction: clampInt(e.defDamageReduction, 1, 4, 1) }
            : {}),
          ...(e.defHalveDamage ? { defHalveDamage: true } : {}),
          ...(parseOptionalRoll(e.defInvOverride, 2, 6)
            ? { defInvOverride: parseOptionalRoll(e.defInvOverride, 2, 6)! }
            : {}),
          ...(parseOptionalRoll(e.defFnpOverride, 2, 6)
            ? { defFnpOverride: parseOptionalRoll(e.defFnpOverride, 2, 6)! }
            : {}),
          ...(Number(e.defExtraWounds) > 0
            ? { defExtraWounds: clampInt(e.defExtraWounds, 1, 6, 1) }
            : {}),
        };
        const summary =
          typeof e.summary === 'string' && e.summary.trim()
            ? e.summary.trim().slice(0, 140)
            : buildAbilityEffectSummary(baseEff);
        effect = { ...baseEff, summary };
      }
      abilities.push({
        line: typeof a.line === 'string' && a.line.trim() ? a.line.trim() : `m${i + 1}`,
        model: typeof a.model === 'string' ? a.model.trim() : '',
        name,
        type: typeof a.type === 'string' && a.type.trim() ? a.type.trim() : 'Datasheet',
        parameter: typeof a.parameter === 'string' ? a.parameter.trim() : '',
        effect,
      });
    }
    out.abilities = abilities;
  }

  if (Array.isArray(obj.keywords)) {
    const kws = Array.from(
      new Set(
        obj.keywords
          .filter((k): k is string => typeof k === 'string')
          .map((k) => k.trim())
          .filter(Boolean)
      )
    );
    out.keywords = kws;
  }

  return out;
}

/**
 * Merges a manual DatasheetOverride non-destructively onto a DatasheetFull.
 * Used identically on the server (SQLite -> bootstrap) and client (localStorage -> offline PWA).
 */
export function applyDatasheetOverride(
  ds: DatasheetFull,
  ov: DatasheetOverride
): DatasheetFull {
  let nextModels: DatasheetModel[] = ds.models;
  if (ov.models && ov.models.length > 0) {
    nextModels = ov.models.map((m) => ({
      snapshot: ds.snapshot,
      datasheet_id: ds.id,
      line: m.line,
      model: m.model,
      m: m.m,
      t: m.t,
      sv: m.sv,
      inv: m.inv,
      inv_ranged: m.inv_ranged,
      inv_melee: m.inv_melee,
      inv_conditional: m.inv_conditional,
      w: m.w,
      ld: m.ld,
      oc: m.oc,
      base_size: m.base_size ?? '',
    }));
  }

  let nextCosts: DatasheetCost[] = ds.costs;
  if (ov.costs && ov.costs.length > 0) {
    nextCosts = [...ov.costs]
      .sort((a, b) => a.models - b.models)
      .map((c, idx) => ({
        snapshot: ds.snapshot,
        datasheet_id: ds.id,
        line: String(idx + 1),
        description: c.description || `${c.models} ${c.models === 1 ? 'model' : 'models'}`,
        models: c.models,
        pts: c.pts,
      }));
  }

  const nextWargearCosts = ov.wargearCosts !== undefined ? ov.wargearCosts : ds.wargearCosts;

  let nextWeapons: DatasheetWeapon[] = ds.weapons;
  if (ov.weapons !== undefined) {
    nextWeapons = ov.weapons.map((w) => {
      const aParsed = parseDiceExpr(w.a_raw || '1');
      const dParsed = parseDiceExpr(w.d_raw || '1');
      return {
        snapshot: ds.snapshot,
        datasheet_id: ds.id,
        line: w.line,
        line_in_wargear: w.line_in_wargear,
        name: w.name,
        melee: w.melee,
        range_in: w.melee ? 0 : w.range_in,
        bs_ws: w.bs_ws,
        s: w.s,
        ap: w.ap,
        a_mean: aParsed.mean,
        a_min: aParsed.min,
        a_max: aParsed.max,
        a_dist: aParsed.dist,
        a_raw: w.a_raw || '1',
        d_mean: dParsed.mean,
        d_min: dParsed.min,
        d_max: dParsed.max,
        d_dist: dParsed.dist,
        d_raw: w.d_raw || '1',
        keywords: w.keywords ?? [],
      };
    });
  }

  let nextAbilities: DatasheetAbility[] = ds.abilities;
  if (ov.abilities !== undefined) {
    nextAbilities = ov.abilities.map((a) => ({
      snapshot: ds.snapshot,
      datasheet_id: ds.id,
      line: a.line,
      model: a.model ?? '',
      name: a.name,
      type: a.type,
      parameter: a.parameter ?? '',
      effect: a.effect,
    }));
  }

  const nextKeywords = ov.keywords !== undefined ? ov.keywords : ds.keywords;

  return {
    ...ds,
    models: nextModels,
    costs: nextCosts,
    wargearCosts: nextWargearCosts,
    weapons: nextWeapons,
    abilities: nextAbilities,
    keywords: nextKeywords,
    inferredFnp: inferFnpFromAbilityList(nextAbilities),
    inferredDr: inferDrFromAbilityList(nextAbilities),
    hasManualOverride: true,
    manualOverride: ov,
  };
}
