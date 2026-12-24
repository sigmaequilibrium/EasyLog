import { test as base, type Locator, type Page, type Route } from '@playwright/test';
import type { Trip } from '../../types';

export { expect } from '@playwright/test';

/** The time in every test: Thursday 24 December 2026, 10:00 in Sydney. */
const NOW = '2026-12-24T10:00:00+11:00';

interface OpenOptions {
  trips?: Trip[];
  /** More localStorage values. Strings are stored as they are, everything else as JSON. */
  storage?: Record<string, unknown>;
  /** The JSON answer to a request to /api or to an outside service. Undefined lets the request fail. */
  answer?: (url: URL) => unknown;
}

/** A finished trip of 10 km in car ABC123. A test names only what matters to it. */
export function trip(id: string, changes: Partial<Trip> = {}): Trip {
  return {
    id,
    status: 'completed',
    verificationStatus: 'verified',
    start: { value: 45200, timestamp: '2026-12-20T09:00:00+11:00' },
    end: { value: 45210, timestamp: '2026-12-20T09:20:00+11:00' },
    distance: 10,
    registrationNumber: 'ABC123',
    tripType: 'work',
    trackingMode: 'gps',
    startLocation: { latitude: -33.8688, longitude: 151.2093, address: '1 George St, Sydney NSW 2000' },
    endLocation: { latitude: -33.8143, longitude: 151, address: '10 Church St, Parramatta NSW 2150' },
    ...changes
  };
}

/** Opens the app on a phone that already has a car and the given trips. Nothing leaves this computer. */
async function openApp(page: Page, baseURL: string, { trips = [trip('t1')], storage = {}, answer }: OpenOptions) {
  const requests: { url: URL; body: any }[] = [];
  await page.context().route('**/*', async (route: Route) => {
    const url = new URL(route.request().url());
    if (!url.protocol.startsWith('http') || (url.origin === baseURL && !url.pathname.startsWith('/api/'))) {
      return route.continue();
    }
    requests.push({ url, body: route.request().postDataJSON() });
    const json = await answer?.(url);
    return json === undefined ? route.abort() : route.fulfill({ json });
  });

  const values: Record<string, unknown> = {
    easylog_trips: trips,
    easylog_vehicles: ['ABC123'],
    easylog_car_setup_completed: 'true',
    easylog_tracking_mode: 'gps',
    ...storage
  };
  await page.addInitScript((entries) => {
    // Only on the first visit, so that a reload finds what the app stored
    if (sessionStorage.getItem('test_storage_ready')) return;
    sessionStorage.setItem('test_storage_ready', 'true');
    for (const [key, value] of entries) localStorage.setItem(key, value);
  }, Object.entries(values).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]));

  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  return {
    /** Every request to /api and to outside services so far. */
    requests,
    /** A value from localStorage, read as JSON. */
    stored: (key: string) => page.evaluate((name) => JSON.parse(localStorage.getItem(name) ?? 'null'), key)
  };
}

/** How many pixels of an element are cut off on the left or right, by the screen or by a box around it. */
export function cutOff(element: Locator): Promise<number> {
  return element.evaluate((el) => {
    const box = el.getBoundingClientRect();
    let left = 0;
    let right = document.documentElement.clientWidth;
    for (let around = el.parentElement; around && around !== document.body; around = around.parentElement) {
      if (getComputedStyle(around).overflowX === 'visible') continue;
      const edge = around.getBoundingClientRect();
      left = Math.max(left, edge.left);
      right = Math.min(right, edge.right);
    }
    return Math.round(Math.max(0, left - box.left, box.right - right));
  });
}

/** The front window of the app. */
export const dialog = (page: Page) => page.locator('div.fixed.inset-0').last();

type App = Awaited<ReturnType<typeof openApp>>;

export const test = base.extend<{ open: (options?: OpenOptions) => Promise<App> }>({
  open: async ({ page, baseURL }, use) => {
    await use((options = {}) => openApp(page, baseURL!, options));
  }
});
