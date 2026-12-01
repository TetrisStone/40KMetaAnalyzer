import { DraftListEntry } from '../analytics/listCheck';
import {
  generateLoadoutVariants,
  getDatasheetBasePts,
  resolveUnitLoadout,
} from '../analytics/mathhammer';
import { cleanUnitBuffs, serializeUnitBuffsKey, UnitBuffs } from '../engine/unitBuffs';
import { DatasheetFull } from '../types/domain';

const STORAGE_PREFIX = '40k_list_check_v1_';

export interface AddToListPayload {
  datasheetId: string;
  unitSize: number;
  variantLabel?: string;
  leaderId?: string | null;
  displayName?: string;
  buffs?: UnitBuffs;
}

export function loadSavedList(factionId: string): DraftListEntry[] {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${factionId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DraftListEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveDraftList(factionId: string, entries: DraftListEntry[]): void {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${factionId}`, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}

export function addUnitToDraftList(
  entries: DraftListEntry[],
  payload: AddToListPayload
): DraftListEntry[] {
  const normVar = payload.variantLabel || '';
  const normLeader = payload.leaderId ?? null;
  const cleanedBuffs = cleanUnitBuffs(payload.buffs);
  const buffKey = serializeUnitBuffsKey(cleanedBuffs);
  const existingIdx = entries.findIndex(
    (e) =>
      e.datasheetId === payload.datasheetId &&
      e.unitSize === payload.unitSize &&
      (e.variantLabel || '') === normVar &&
      (e.leaderId ?? null) === normLeader &&
      serializeUnitBuffsKey(e.buffs) === buffKey
  );

  if (existingIdx >= 0) {
    const next = [...entries];
    next[existingIdx] = {
      ...next[existingIdx],
      quantity: Math.min(6, next[existingIdx].quantity + 1),
    };
    return next;
  }

  return [
    ...entries,
    {
      uid: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      datasheetId: payload.datasheetId,
      unitSize: payload.unitSize,
      quantity: 1,
      variantLabel: normVar || undefined,
      leaderId: normLeader,
      buffs: cleanedBuffs,
    },
  ];
}

export function estimateDraftListPts(
  entries: DraftListEntry[],
  allDatasheets: DatasheetFull[]
): { totalPts: number; activations: number } {
  if (entries.length === 0 || allDatasheets.length === 0) {
    return { totalPts: 0, activations: 0 };
  }
  const dsMap = new Map(allDatasheets.map((d) => [d.id, d]));
  let totalPts = 0;
  let activations = 0;

  for (const entry of entries) {
    const ds = dsMap.get(entry.datasheetId);
    if (!ds) continue;
    const qty = Math.max(1, entry.quantity);
    const baseLoadout = resolveUnitLoadout(ds, 'both', entry.unitSize);
    const variants = generateLoadoutVariants(ds, 'both', baseLoadout.unitSize, true);
    const chosen =
      (entry.variantLabel ? variants.find((v) => v.variantLabel === entry.variantLabel) : undefined) ??
      variants[0];
    const bgPts = chosen?.pts ?? baseLoadout.pts;
    const leaderDs = entry.leaderId ? dsMap.get(entry.leaderId) : undefined;
    const leaderPts = leaderDs ? getDatasheetBasePts(leaderDs) : 0;

    totalPts += (bgPts + leaderPts) * qty;
    activations += qty;
  }

  return { totalPts, activations };
}
