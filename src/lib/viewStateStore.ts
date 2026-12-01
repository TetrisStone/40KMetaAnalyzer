import { Dispatch, SetStateAction, useEffect, useState } from 'react';

const STORAGE_PREFIX = 'wh40k_ui_state_v1:';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Loads persisted UI state from localStorage safely.
 * If fallback is a plain object, shallow-merges saved keys over fallback so newly added defaults remain intact.
 */
export function loadPersistedState<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (raw === null) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (parsed === undefined) return fallback;
    if (isPlainObject(fallback) && isPlainObject(parsed)) {
      return { ...fallback, ...parsed } as T;
    }
    if (Array.isArray(fallback) && !Array.isArray(parsed)) {
      return fallback;
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function savePersistedState<T>(key: string, value: T): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

/**
 * Drop-in replacement for React.useState that automatically restores and persists
 * filter & view settings across tab switches and page reloads.
 */
export function usePersistedState<T>(
  key: string,
  initialValue: T | (() => T),
  validate?: (loaded: T, fallback: T) => T
): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState<T>(() => {
    const fallback = typeof initialValue === 'function' ? (initialValue as () => T)() : initialValue;
    const loaded = loadPersistedState<T>(key, fallback);
    return validate ? validate(loaded, fallback) : loaded;
  });

  useEffect(() => {
    savePersistedState(key, state);
  }, [key, state]);

  return [state, setState];
}
