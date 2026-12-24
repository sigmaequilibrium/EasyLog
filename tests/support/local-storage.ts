/** A localStorage in memory. With a limit in characters, it refuses what goes beyond it, like a full browser. */
export function memoryStorage(values: Record<string, unknown> = {}, limit = Infinity): Storage {
  const items = new Map(Object.entries(values).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      const others = [...items].filter(([name]) => name !== key).reduce((sum, [name, text]) => sum + name.length + text.length, 0);
      if (others + key.length + String(value).length > limit) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      items.set(key, String(value));
    },
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
    key: (index: number) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    }
  };
}

/** Gives code that runs outside a browser a localStorage. Call it before the code under test reads anything. */
export function useMemoryStorage(values: Record<string, unknown> = {}) {
  (globalThis as any).localStorage = memoryStorage(values);
}
