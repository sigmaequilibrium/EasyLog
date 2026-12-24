import { readFile } from 'node:fs/promises';
import { test as base, expect, type Locator, type Page, type Route } from '@playwright/test';
import type { Trip } from '../../types';
import { trip } from '../support/trip';

export { expect };
export { runningTrip, trip } from '../support/trip';

/** The time in every test: Thursday 24 December 2026, 10:00 in Sydney. */
const NOW = '2026-12-24T10:00:00+11:00';

interface OpenOptions {
  trips?: Trip[];
  /** More localStorage values. Strings are stored as they are, undefined not at all, everything else as JSON. */
  storage?: Record<string, unknown>;
  /** What comes after the address, such as "?action=start_trip". */
  search?: string;
  /** The JSON answer to a request to /api or to an outside service. Undefined lets the request fail. */
  answer?: (url: URL) => unknown;
}

/** Opens the app on a phone that already has a car and the given trips. Nothing leaves this computer. */
async function openApp(page: Page, baseURL: string, { trips = [trip('t1')], storage = {}, search = '', answer }: OpenOptions) {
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

  await page.clock.setFixedTime(NOW);
  await page.goto(`/${search}`);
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
