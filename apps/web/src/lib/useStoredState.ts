import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

function read(key: string): unknown {
  try {
    const text = window.localStorage.getItem(key);
    return text === null ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * State remembered in `localStorage` under `key` between visits.
 *
 * `restore` turns what was stored (`undefined` when nothing, or anything a
 * previous version wrote) into a valid state; `store` picks what to write.
 * Storage errors (quota, private mode) only make the state forget.
 */
export function useStoredState<T>(
  key: string,
  restore: (stored: unknown) => T,
  store: (value: T) => unknown = (value) => value,
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => restore(read(key)));
  const text = JSON.stringify(store(value));
  useEffect(() => {
    try {
      window.localStorage.setItem(key, text);
    } catch {
      // Not remembered: the state still works for this visit.
    }
  }, [key, text]);
  return [value, setValue];
}
