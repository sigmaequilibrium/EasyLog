import { readFile } from 'node:fs/promises';
import { test as base, expect, type Locator, type Page, type Route } from '@playwright/test';
import type { Fix } from '../../services/driveDistance';
import type { Trip } from '../../types';
import { trip } from '../support/trip';

export { expect };
export { runningTrip, trip } from '../support/trip';

/** The time in every test: Thursday 24 December 2026, 10:00 in Sydney. */
const NOW = '2026-12-24T10:00:00+11:00';

/** Where the phone is. Everything that is left out is as on a good day: exact to 5 m, no speed, and right now. */
type Position = Pick<Fix, 'latitude' | 'longitude'> & Partial<Fix>;

interface OpenOptions {
  trips?: Trip[];
  /** More localStorage values. Strings are stored as they are, undefined not at all, everything else as JSON. */
  storage?: Record<string, unknown>;
  /** What comes after the address, such as "?action=start_trip". */
  search?: string;
  /** Where the phone is when the app opens. Without it, the phone finds no position. */
  position?: Position;
  /** The JSON answer to a request to /api or to an outside service. Undefined lets the request fail. */
  answer?: (url: URL) => unknown;
}

/** Stands in for the GPS of the phone, in the page. It stays where it is until testMoveTo reports the next positions. */
function fakeGps(first?: Position) {
  const newest = (): Position | undefined => JSON.parse(sessionStorage.getItem('test_position') ?? 'null') ?? first;
  const report = ({ latitude, longitude, accuracy = 5, speed = null, time = Date.now() }: Position) =>
    ({ coords: { latitude, longitude, accuracy, speed }, timestamp: time }) as GeolocationPosition;
  const unavailable: GeolocationPositionError = { code: 2, message: 'Position unavailable', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };

  const watchers = new Map<number, PositionCallback>();
  let lastId = 0;
  const geolocation = {
    getCurrentPosition(onSuccess: PositionCallback, onError?: PositionErrorCallback) {
      const position = newest();
      queueMicrotask(() => (position ? onSuccess(report(position)) : onError?.(unavailable)));
    },
    watchPosition(onSuccess: PositionCallback) {
      const [id, position] = [++lastId, newest()];
      watchers.set(id, onSuccess);
      if (position) queueMicrotask(() => watchers.get(id)?.(report(position)));
      return id;
    },
    clearWatch: (id: number) => watchers.delete(id)
  };
  Object.defineProperty(navigator, 'geolocation', { value: geolocation });
  Object.assign(window, {
    testMoveTo(positions: Position[]) {
      sessionStorage.setItem('test_position', JSON.stringify(positions.at(-1)));
      for (const position of positions) watchers.forEach((onSuccess) => onSuccess(report(position)));
    }
  });
}

/** Opens the app on a phone that already has a car and the given trips. Nothing leaves this computer. */
async function openApp(page: Page, baseURL: string, { trips = [trip('t1')], storage = {}, search = '', position, answer }: OpenOptions) {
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
  }, Object.entries(values).filter(([, value]) => value !== undefined).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]));

  await page.addInitScript(fakeGps, position);
  await page.clock.setFixedTime(NOW);
  await page.goto(`/${search}`);
  return {
    /** Every request to /api and to outside services so far. */
    requests,
    /** A value from localStorage, read as JSON. */
    stored: (key: string) => page.evaluate((name) => JSON.parse(localStorage.getItem(name) ?? 'null'), key),
    /** The phone reports these positions, one after another. */
    moveTo: (...positions: Position[]) => page.evaluate((all) => (window as any).testMoveTo(all), positions)
  };
}

/** Answers as the first address service does: every place lies in Long St, and the house number tells how far south it is. */
export const longStreet = (url: URL) => {
  if (url.host !== 'geocode.arcgis.com') return undefined;
  const latitude = Number(url.searchParams.get('location')!.split(',')[1]);
  return { address: { Address: `${Math.round(latitude * -10_000)} Long St`, Neighborhood: 'Sydney', RegionAbbr: 'NSW' } };
};

/** Two cars, each with its own Bluetooth device. */
export const toyota = { vehicleReg: 'ABC123', deviceName: 'Toyota Touch 2', deviceMacAddress: '00:1A:7D:55:22:99', defaultTripType: 'work', autoEndTrip: true };
export const mazda = { vehicleReg: 'NEW777', deviceName: 'Mazda Connect', deviceMacAddress: '28:56:C1:0A:9B:77', defaultTripType: 'personal', autoEndTrip: true };

/** The Bluetooth settings with both cars, for `storage`. */
export const bluetooth = (changes: { disconnectGracePeriodSeconds?: number; autoEndTrip?: boolean } = {}) => ({
  easylog_vehicles: ['ABC123', 'NEW777'],
  easylog_bt_config: { enabled: true, ...toyota, disconnectGracePeriodSeconds: 35, ...changes, vehicleMappings: [{ ...toyota, ...changes }, { ...mazda, ...changes }] }
});

async function signal(page: Page, name: string, detail?: object) {
  // The app starts to listen a moment after the page has loaded
  await expect.poll(() => page.evaluate(() => 'EasyLogNative' in window)).toBe(true);
  await page.evaluate(([type, values]) => window.dispatchEvent(new CustomEvent(type, { detail: values })), [name, detail] as const);
}

/** The phone connects to a Bluetooth device. Without another one, it is the Toyota. */
export const connect = (page: Page, { deviceName: device, deviceMacAddress: macAddress }: { deviceName: string; deviceMacAddress: string } = toyota) =>
  signal(page, 'android_bluetooth_connected', { device, macAddress });

export const disconnect = (page: Page) => signal(page, 'android_bluetooth_disconnected');

/** The clock of the phone goes on, and so do the timers of the app. */
export async function wait(page: Page, seconds: number) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.setFixedTime(now + seconds * 1000);
  await page.clock.fastForward(seconds * 1000);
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

/** A question that has to be answered before the app goes on. */
export const question = (page: Page) => page.getByRole('alertdialog');

/** A number of the logbook summary, such as "Total Km" or "Biz Use". */
export const summary = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('xpath=preceding-sibling::div');

/** Commits the first trip of the review queue as a personal one. */
export async function commitAsPersonal(page: Page, reason: string) {
  await page.getByRole('button', { name: /Review & Commit/ }).click();
  await dialog(page).getByRole('button', { name: 'Personal' }).first().click();
  await dialog(page).getByPlaceholder(/Client consultation/).first().fill(reason);
  await dialog(page).getByRole('button', { name: 'Verify & Commit' }).first().click();
  await expect(page.getByText(/committed to logbook/)).toBeVisible();
  await page.getByLabel('Close verification modal').click();
}

/** The name and the text of the file that a click downloads. */
export async function downloadFrom(page: Page, button: Locator) {
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return { name: download.suggestedFilename(), text: await readFile(await download.path(), 'utf8') };
}

type App = Awaited<ReturnType<typeof openApp>>;

export const test = base.extend<{ open: (options?: OpenOptions) => Promise<App> }>({
  open: async ({ page, baseURL }, use) => {
    await use((options = {}) => openApp(page, baseURL!, options));
  }
});
