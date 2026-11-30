import { BootstrapPayload, UnitVariant } from '../types/domain';

const LOCAL_VARIANTS_KEY = '40k_pwa_local_variants_v1';
const LOCAL_WEIGHTS_KEY = '40k_pwa_local_archetype_weights_v1';

export function getLocalVariants(): UnitVariant[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_VARIANTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as UnitVariant[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalVariant(variant: UnitVariant): void {
  const existing = getLocalVariants().filter((v) => v.id !== variant.id);
  existing.push(variant);
  try {
    window.localStorage.setItem(LOCAL_VARIANTS_KEY, JSON.stringify(existing));
  } catch {
    // Ignore storage quota errors
  }
}

export function deleteLocalVariant(variantId: string): void {
  const next = getLocalVariants().filter((v) => v.id !== variantId);
  try {
    window.localStorage.setItem(LOCAL_VARIANTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function getLocalManualWeights(): Record<string, number> | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_WEIGHTS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : null;
  } catch {
    return null;
  }
}

export function saveLocalManualWeights(weights: Record<string, number>): void {
  try {
    window.localStorage.setItem(LOCAL_WEIGHTS_KEY, JSON.stringify(weights));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Merges locally stored variants & manual archetype weights onto a BootstrapPayload
 * (used when running as an offline / GitHub Pages static PWA without a live Express backend).
 */
export function applyLocalOverrides(payload: BootstrapPayload): BootstrapPayload {
  const localVariants = getLocalVariants();
  const localWeights = getLocalManualWeights();

  const datasheets =
    localVariants.length === 0
      ? payload.datasheets
      : payload.datasheets.map((ds) => {
          const extras = localVariants.filter((v) => v.datasheet_id === ds.id);
          if (extras.length === 0) return ds;
          const byId = new Map((ds.variants ?? []).map((v) => [v.id, v]));
          for (const ex of extras) byId.set(ex.id, ex);
          return { ...ds, variants: Array.from(byId.values()) };
        });

  const archetypes = !localWeights
    ? payload.archetypes
    : payload.archetypes.map((a) =>
        typeof localWeights[a.id] === 'number' ? { ...a, weight_manual: localWeights[a.id] } : a
      );

  return {
    ...payload,
    datasheets,
    archetypes,
  };
}
