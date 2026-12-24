/** Gives code that runs outside a browser a localStorage. Call it before the code under test reads anything. */
export function useMemoryStorage(values: Record<string, unknown> = {}) {
  const items = new Map(Object.entries(values).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]));
  (globalThis as any).localStorage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, String(value)),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear()
  };
}
