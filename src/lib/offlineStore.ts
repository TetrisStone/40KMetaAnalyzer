import { BootstrapPayload, DatasheetOverride, UnitVariant } from '../types/domain';
import { applyDatasheetOverride, sanitizeDatasheetOverride } from './datasheetOverride';

const LOCAL_VARIANTS_KEY = '40k_pwa_local_variants_v1';
const LOCAL_WEIGHTS_KEY = '40k_pwa_local_archetype_weights_v1';
const LOCAL_DATASHEET_OVERRIDES_KEY = '40k_pwa_local_datasheet_overrides_v1';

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

export function getLocalDatasheetOverrides(): Record<string, DatasheetOverride> {
  try {
    const raw = window.localStorage.getItem(LOCAL_DATASHEET_OVERRIDES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, DatasheetOverride> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const clean = sanitizeDatasheetOverride(v);
      if (clean) out[clean.datasheet_id || k] = clean;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveLocalDatasheetOverride(ov: DatasheetOverride): void {
  const clean = sanitizeDatasheetOverride(ov);
  if (!clean) return;
  const all = getLocalDatasheetOverrides();
  all[clean.datasheet_id] = clean;
  try {
    window.localStorage.setItem(LOCAL_DATASHEET_OVERRIDES_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors
  }
}

export function deleteLocalDatasheetOverride(datasheetId: string): void {
  const all = getLocalDatasheetOverrides();
  delete all[datasheetId];
  try {
    window.localStorage.setItem(LOCAL_DATASHEET_OVERRIDES_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors
  }
}

export function importLocalDatasheetOverrides(rawList: unknown): number {
  const arr = Array.isArray(rawList)
    ? rawList
    : rawList && typeof rawList === 'object'
    ? Object.values(rawList as Record<string, unknown>)
    : [];
  const all = getLocalDatasheetOverrides();
  let count = 0;
  for (const item of arr) {
    const clean = sanitizeDatasheetOverride(item);
    if (clean) {
      all[clean.datasheet_id] = clean;
      count += 1;
    }
  }
  if (count > 0) {
    try {
      window.localStorage.setItem(LOCAL_DATASHEET_OVERRIDES_KEY, JSON.stringify(all));
    } catch {
      // Ignore storage quota errors
    }
  }
  return count;
}

/**
 * Merges locally stored variants, datasheet overrides & manual archetype weights onto a BootstrapPayload
 * (used when running as an offline / GitHub Pages static PWA without a live Express backend).
 */
export function applyLocalOverrides(payload: BootstrapPayload): BootstrapPayload {
  const localVariants = getLocalVariants();
  const localWeights = getLocalManualWeights();
  const localDsOverrides = getLocalDatasheetOverrides();
  const hasLocalDsOverrides = Object.keys(localDsOverrides).length > 0;

  const datasheets =
    localVariants.length === 0 && !hasLocalDsOverrides
      ? payload.datasheets
      : payload.datasheets.map((ds) => {
          let next = ds;
          const dsOv = localDsOverrides[ds.id];
          if (dsOv) {
            next = applyDatasheetOverride(next, dsOv);
          }
          const extras = localVariants.filter((v) => v.datasheet_id === ds.id);
          if (extras.length > 0) {
            const byId = new Map((next.variants ?? []).map((v) => [v.id, v]));
            for (const ex of extras) byId.set(ex.id, ex);
            next = { ...next, variants: Array.from(byId.values()) };
          }
          return next;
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
