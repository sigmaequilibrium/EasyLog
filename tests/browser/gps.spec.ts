import type { Page } from '@playwright/test';
import { drive, positionsOf } from '../support/drive';
import { dialog, downloadFrom, expect, longStreet, runningTrip, test } from './app';

const way = drive([{ kmh: 60, metres: 1500 }, { kmh: 0, seconds: 25 }, { kmh: 50, metres: 1000 }, { kmh: 0, seconds: 5 }]); // 2.5 km and two times braking
const [start] = positionsOf(way);
const end = positionsOf(way).at(-1)!;
const endButton = (page: Page) => page.getByRole('button', { name: /End Trip & Save/ });

for (const hasSpeed of [true, false]) {
  test(`a drive on a phone ${hasSpeed ? 'with' : 'without'} a speed keeps its distance when the page starts again on the way`, async ({ page, open }) => {
    const positions = positionsOf(way, { hasSpeed });
    const app = await open({ position: start, answer: longStreet });
    await page.getByRole('button', { name: /Start GPS Trip/ }).click();
    await expect(page.getByText('338000 Long St, Sydney NSW')).toBeVisible();
    await page.getByRole('button', { name: 'Start Live GPS Tracking' }).click();

    for (const [from, to] of [[1, 40], [40, 90], [90, 91], [91, positions.length]]) {
      await expect(endButton(page)).toBeVisible();
      await app.moveTo(...positions.slice(from, to));
      await page.reload();
    }
    await endButton(page).click();
    await page.getByRole('button', { name: 'Save to Logbook' }).click();

    const driven = way.at(-1)!.driven / 1000;
    await expect.poll(async () => (await app.stored('easylog_trips')).length).toBe(2);
    const [{ distance, start: { value }, end: finish, routeCoordinates: route, startLocation, endLocation }] = await app.stored('easylog_trips');
    expect(Math.abs(distance - driven * 0.985)).toBeLessThan(0.06); // rounded to 0.1 km
    expect([value, finish.value]).toEqual([45210, 45213]);
    expect(startLocation).toMatchObject({ latitude: start.latitude, longitude: start.longitude });
    expect(Math.abs(endLocation.latitude - end.latitude)).toBeLessThan(0.0003);
    expect(route[0]).toEqual([start.latitude, start.longitude]);
  });
}

for (const [label, position] of [
  ['the phone only knows a cell of the network', { ...start, latitude: start.latitude - 0.013, accuracy: 1500 }],
  ['the internet address is all there is', undefined]
] as const) {
  test(`the trip starts at the first exact position when ${label}`, async ({ page, open }) => {
    const answer = (url: URL) => (url.host === 'ipapi.co' ? { latitude: -33.8675, longitude: 151.207, city: 'Sydney' } : longStreet(url));
    const app = await open({ position, answer });
    await page.getByRole('button', { name: /Start GPS Trip/ }).click();
    await expect(page.getByText('Approximate position only')).toBeVisible();
    await expect(page.getByText(/There is no exact position yet/)).toBeVisible();
    await page.getByRole('button', { name: 'Start Live GPS Tracking' }).click();
    await expect(endButton(page)).toBeVisible();

    await app.moveTo(...positionsOf(way).slice(0, 60));
    await expect.poll(async () => (await app.stored('easylog_active_trip')).startLocation.address).toBe('338000 Long St, Sydney NSW');
    const { startLocation, distance, routeCoordinates } = await app.stored('easylog_active_trip');
    expect(startLocation).toMatchObject({ latitude: start.latitude, longitude: start.longitude, accuracy: 5 });
    expect(routeCoordinates[0]).toEqual([start.latitude, start.longitude]);
    expect(Math.abs(distance / (way[59].driven / 1000) - 1)).toBeLessThan(0.02);
  });
}

test('a trip without any position has no addresses, in the logbook and in the CSV file', async ({ page, open }) => {
  const app = await open({ trips: [] });
  await page.getByRole('button', { name: /Start GPS Trip/ }).click();
  await page.getByRole('button', { name: 'Start Live GPS Tracking' }).click();
  await endButton(page).click();
  await expect(page.getByText('The phone gave no position. Tap below to choose a street address.')).toBeVisible();
  await page.getByRole('button', { name: 'Adjust' }).click();
  await dialog(page).locator('input[type="number"]').fill('12');
  await page.getByRole('button', { name: 'Save to Logbook' }).click();
  await expect.poll(async () => (await app.stored('easylog_trips')).length).toBe(1);
  const [saved] = await app.stored('easylog_trips');
  expect(saved).toMatchObject({ distance: 12, end: { value: 12 }, isEndTyped: true });
  expect([saved.startLocation, saved.start.location, saved.endLocation]).toEqual([undefined, undefined, undefined]);
  await page.getByRole('button', { name: 'Done' }).click();
  const { text } = await downloadFrom(page, page.getByRole('button', { name: 'Export CSV' }));
  expect(text).toContain('"GPS",,,,"completed"');
});

test('without a signal, a minute of driving asks the address services only a few times', async ({ page, open }) => {
  const unknown = { latitude: start.latitude, longitude: start.longitude, address: 'Resolving start address...' };
  const app = await open({ storage: { easylog_active_trip: runningTrip('a1', { distance: 0, startLocation: unknown }) }, position: start });
  await expect(endButton(page)).toBeVisible();
  const services = () => app.requests.filter(({ url }) => /geocod|photon|nominatim|bigdata/.test(url.href)).length;
  await expect.poll(services).toBe(5);
  for (const position of positionsOf(way).slice(1, 60)) await app.moveTo(position);
  expect(services()).toBe(5);
});

test('the screen stays on after a look at another app', async ({ page, open }) => {
  await page.addInitScript(() => {
    // Like a phone: the browser takes the lock back when the page is hidden
    const locks: EventTarget[] = [];
    const release = () => locks.splice(0).forEach((lock) => lock.dispatchEvent(new Event('release')));
    const request = async () => {
      const lock = Object.assign(new EventTarget(), { release: async () => release() });
      locks.push(lock);
      return lock;
    };
    Object.defineProperty(navigator, 'wakeLock', { value: { request } });
    let visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { get: () => visibility });
    Object.assign(window, {
      testLocks: () => locks.length,
      testShow(next: string) {
        visibility = next;
        if (next === 'hidden') release();
        document.dispatchEvent(new Event('visibilitychange'));
      }
    });
  });
  const app = await open({ storage: { easylog_active_trip: runningTrip('a1') }, position: start });
  const locks = () => page.evaluate(() => (window as any).testLocks());
  await expect.poll(locks).toBe(1);
  await page.evaluate(() => (window as any).testShow('hidden'));
  expect(await locks()).toBe(0);
  await page.evaluate(() => (window as any).testShow('visible'));
  await expect.poll(locks).toBe(1);

  await page.getByTitle('Discard Trip').click();
  await page.getByRole('button', { name: 'Discard trip', exact: true }).click();
  await expect.poll(locks).toBe(0);
  expect(await app.stored('easylog_active_trip')).toBeNull();
});
