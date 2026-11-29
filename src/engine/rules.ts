/**
 * Central configurable 11th Edition rules switches for the deterministic Mathhammer engine.
 * Confirmed against Core Rules & GW App rule clarifications (O5).
 */
export interface RulesConfig {
  /** Hit-/Wound-Wurf: erst alle Modifikatoren summieren, dann Summe auf ±cap begrenzen. */
  HIT_WOUND_MOD_CAP: number;
  /** BS/WS sind Werte: Modifikatoren werden voll addiert, ohne ±1-Begrenzung. */
  SKILL_MOD_CAPPED: boolean;
  /** BS/WS-Wert nie besser als 2+. */
  SKILL_BEST: number;
  /** Datasheet Save-Wert nie besser als 2+. */
  SAVE_CHAR_BEST: number;
  /** Rüstungswurf-Modifikatoren: null = unbegrenzt (7+, 8+ rechnerisch erlaubt). */
  SAVE_ROLL_MOD_CAP: number | null;
  /** Schaden nach Damage Reduction nie unter 1. */
  DAMAGE_MIN: number;
  /** Damage Reduction wirkt auch gegen Mortal Wounds aus Devastating Wounds. */
  DR_APPLIES_TO_DEV_WOUNDS: boolean;
  /** Devastating Wounds: Mortal Wounds = D an max. 1 Modell pro Crit-Wound, Rest verfällt. */
  DEV_WOUNDS_SPILL: boolean;
  /** Lethal Hits sind optional: Engine prüft beide Varianten und wählt die bessere. */
  LETHAL_HITS_OPTIONAL: boolean;
  /** Empirical-Bayes-Shrinkage-Parameter k für Meta Win-Delta. */
  SHRINKAGE_K: number;
  /** Mindestanzahl gemeinsamer Listen für Ko-Okkurrenz (Lift). */
  MIN_COOCCURRENCE_LISTS: number;
  /** Obergrenze für Markov-Wundverteilung. */
  MAX_MARKOV_WOUNDS: number;
}

export const DEFAULT_11TH_RULES: RulesConfig = {
  HIT_WOUND_MOD_CAP: 1,
  SKILL_MOD_CAPPED: false,
  SKILL_BEST: 2,
  SAVE_CHAR_BEST: 2,
  SAVE_ROLL_MOD_CAP: null,
  DAMAGE_MIN: 1,
  DR_APPLIES_TO_DEV_WOUNDS: true,
  DEV_WOUNDS_SPILL: false,
  LETHAL_HITS_OPTIONAL: true,
  SHRINKAGE_K: 30,
  MIN_COOCCURRENCE_LISTS: 10,
  MAX_MARKOV_WOUNDS: 200,
};

export const FORCE_DISPOSITIONS = [
  'Battlefield Dominance',
  'Purge the Foe',
  'Disruption',
  'Reconnaissance',
  'Priority Assets',
] as const;

export type ForceDisposition = (typeof FORCE_DISPOSITIONS)[number];
