export interface InvProfileLike {
  inv: number | null;
  inv_ranged?: number | null;
  inv_melee?: number | null;
  inv_conditional?: boolean;
}

export interface ResolvedPhaseInv {
  invRanged: number | null;
  invMelee: number | null;
  invConditional: boolean;
}

/**
 * Resolves phase-specific invulnerable saves while staying backwards-compatible
 * with legacy TargetProfile / DatasheetModel objects that only provide `inv`.
 */
export function resolvePhaseInv(profile: InvProfileLike | null | undefined): ResolvedPhaseInv {
  if (!profile) {
    return { invRanged: null, invMelee: null, invConditional: false };
  }
  const hasExplicitPhases =
    profile.inv_ranged !== undefined || profile.inv_melee !== undefined;
  const invRanged = hasExplicitPhases ? (profile.inv_ranged ?? null) : (profile.inv ?? null);
  const invMelee = hasExplicitPhases ? (profile.inv_melee ?? null) : (profile.inv ?? null);
  return {
    invRanged,
    invMelee,
    invConditional: Boolean(profile.inv_conditional),
  };
}

/**
 * Formats an invulnerable save concisely for statlines & tables.
 * Examples:
 * - "5++" (both phases)
 * - "5++ FK" (ranged attacks only, e.g. Imperial / Chaos Knights Ion Shield)
 * - "4++ NK" (melee attacks only, e.g. Judiciar)
 * - "5++/4++ NK" (different ranged vs melee invuln, e.g. Howling Banshees, Wyches)
 * - "2++*" (truly conditional invuln, e.g. Shadowfield)
 */
export function formatInvShort(profile: InvProfileLike | null | undefined): string | null {
  const { invRanged, invMelee, invConditional } = resolvePhaseInv(profile);
  if (invRanged === null && invMelee === null) return null;
  const star = invConditional ? '*' : '';

  if (invRanged !== null && invMelee === null) {
    return `${invRanged}++ FK${star}`;
  }
  if (invRanged === null && invMelee !== null) {
    return `${invMelee}++ NK${star}`;
  }
  if (invRanged !== null && invMelee !== null && invRanged !== invMelee) {
    return `${invRanged}++/${invMelee}++ NK${star}`;
  }
  return `${invRanged}++${star}`;
}

/**
 * Descriptive German tooltip for invulnerable save badges.
 */
export function formatInvTooltip(profile: InvProfileLike | null | undefined): string | undefined {
  const { invRanged, invMelee, invConditional } = resolvePhaseInv(profile);
  if (invRanged === null && invMelee === null) return undefined;

  if (invRanged !== null && invMelee === null) {
    return `${invRanged}++ Rettungswurf nur gegen Fernkampf-Attacken (kein Retter im Nahkampf)`;
  }
  if (invRanged === null && invMelee !== null) {
    return `${invMelee}++ Rettungswurf nur gegen Nahkampf-Attacken (kein Retter im Fernkampf)`;
  }
  if (invRanged !== null && invMelee !== null && invRanged !== invMelee) {
    return `${invRanged}++ Rettungswurf gegen Fernkampf, verbessert auf ${invMelee}++ gegen Nahkampf`;
  }
  if (invConditional) {
    return `Bedingter ${invRanged}++ Rettungswurf (über Kontext-Schalter „Bedingter Invul aktiv“ zuschaltbar)`;
  }
  return `${invRanged}++ Rettungswurf gegen Fern- und Nahkampf`;
}
