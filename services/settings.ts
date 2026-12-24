import { useMemo, useSyncExternalStore } from 'react';
import { isLogbookKey, logbook } from './logbook';

const listeners = new Set<() => void>();

/** Makes every part of the app that shows a setting read it again. */
export const settingsChanged = () => listeners.forEach(listener => listener());

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener('storage', listener); // another tab
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
};

/** Saves a setting. When the browser has no room left, the oldest snapshot makes way. */
export const saveSetting = (key: string, text: string) => {
  for (;;) {
    try {
      localStorage.setItem(key, text);
      return;
    } catch (e) {
      if (logbook.get().backups.length === 0) {
        console.warn(`Could not save ${key}`, e);
        return;
      }
      logbook.change(({ backups }) => ({ backups: backups.slice(0, -1) }));
    }
  }
};

/**
 * A setting that is kept in the browser. It is read before the first render and only written when it is changed,
 * so a default can never replace what the driver saved. A change in another tab or an imported archive shows at once.
 */
export function useStoredSetting<T>(key: string, parse: (text: string | null) => T, format: (value: T) => string = String) {
  const text = useSyncExternalStore(subscribe, () => localStorage.getItem(key));
  const value = useMemo(() => parse(text), [text]);
  const setValue = (update: T | ((current: T) => T)) => {
    const next = update instanceof Function ? update(parse(localStorage.getItem(key))) : update;
    saveSetting(key, format(next));
    settingsChanged();
  };
  return [value, setValue] as const;
}

/** Every setting as it is stored: cars, Bluetooth, home and work, trip reasons, calibration dates and so on. */
export const readSettings = (): Record<string, string> =>
  Object.fromEntries(
    Object.keys(localStorage)
      .filter(key => key.startsWith('easylog_') && !isLogbookKey(key))
      .map(key => [key, localStorage.getItem(key)!])
  );

/** Puts settings back. What they do not mention stays as it is. */
export const restoreSettings = (settings: Record<string, string>) => {
  for (const [key, text] of Object.entries(settings)) {
    if (key.startsWith('easylog_') && !isLogbookKey(key)) saveSetting(key, text);
  }
  settingsChanged();
};
