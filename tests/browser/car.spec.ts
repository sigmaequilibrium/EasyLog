import type { Page } from '@playwright/test';
import { positionsOf, straight } from '../support/drive';
import { bluetooth, connect, dialog, disconnect, expect, longStreet, mazda, runningTrip, test, trip, wait } from './app';

const headphones = { deviceName: 'WH-1000XM5', deviceMacAddress: '00:11:22:33:44:77' };
const here = { latitude: -33.8, longitude: 151 };
const endButton = (page: Page) => page.getByRole('button', { name: /End Trip & Save/ });
const client = (page: Page) => dialog(page).getByPlaceholder('e.g. Acme Corp');

for (const seconds of [35, 0]) {
  test(`a trip ends where and when the car stopped, with a grace period of ${seconds} seconds`, async ({ page, open }) => {
    const app = await open({ storage: bluetooth({ disconnectGracePeriodSeconds: seconds }), position: here, answer: longStreet });
    const positions = positionsOf(straight(60));
    await connect(page);
    await expect(endButton(page)).toBeVisible();
    await page.clock.setFixedTime(positions.at(-1)!.time);
    await app.moveTo(...positions);
    await expect(page.getByText('3.0', { exact: true })).toBeVisible();

    await disconnect(page);
    if (seconds > 0) {
      // The driver walks away from the car
      await wait(page, 30);
      await app.moveTo({ ...positions.at(-1)!, latitude: positions.at(-1)!.latitude + 0.0005, time: positions.at(-1)!.time + 30_000 });
    }
    await wait(page, 36);
    const place = Math.round(positions.at(-1)!.latitude * -10_000);
    await expect.poll(async () => (await app.stored('easylog_trips'))[0].endLocation?.address).toBe(`${place} Long St, Sydney NSW`);
    const [{ distance, end, startLocation }] = await app.stored('easylog_trips');
    expect([distance, end.value, Date.parse(end.timestamp)]).toEqual([3, 45213, positions.at(-1)!.time]);
    expect(startLocation.address).toBe('338000 Long St, Sydney NSW');
    expect(await app.stored('easylog_active_trip')).toBeNull();
  });
}

test('a car whose Bluetooth is only on for a moment starts no trip, also while the phone still looks for its position', async ({ page, open }) => {
  await page.addInitScript(() => Object.assign(window, { AndroidBridge: { reverseGeocode: () => '1 Long St, Sydney NSW' } }));
  const app = await open({ storage: bluetooth(), position: here });
  await page.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (onSuccess) => {
      const position = { coords: { latitude: -33.8, longitude: 151, accuracy: 5 }, timestamp: Date.now() } as GeolocationPosition;
      Object.assign(window, { testFindPosition: () => onSuccess(position) });
    };
  });
  await connect(page);
  await disconnect(page);
  await page.evaluate(() => (window as any).testFindPosition?.());
  await wait(page, 36);
  await expect(page.getByRole('button', { name: /Start GPS Trip/ })).toBeVisible();
  expect(await app.stored('easylog_active_trip')).toBeNull();
  expect(await app.stored('easylog_trips')).toEqual([trip('t1')]);
});

test('starting the engine cuts the Bluetooth for a moment, and the trip goes on', async ({ page, open }) => {
  const app = await open({ storage: bluetooth(), position: here, answer: longStreet });
  await connect(page);
  const { id } = await app.stored('easylog_active_trip');
  await wait(page, 5);
  await disconnect(page);
  await wait(page, 10);
  await connect(page);
  await wait(page, 60);
  expect((await app.stored('easylog_active_trip')).id).toBe(id);
  expect(await app.stored('easylog_trips')).toEqual([trip('t1')]);
});

test('every car starts its own trip, and a device that belongs to no car starts none', async ({ page, open }) => {
  const app = await open({ storage: bluetooth() });
  await expect(page.getByText('Tracks only in your car (ABC123, NEW777)')).toBeVisible();
  await connect(page, headphones);
  await expect(page.getByText('"WH-1000XM5" belongs to no car, so no trip was started.')).toBeVisible();
  expect(await app.stored('easylog_active_trip')).toBeNull();
  await connect(page, mazda);
  expect(await app.stored('easylog_active_trip')).toMatchObject({ registrationNumber: 'NEW777', tripType: 'personal' });
});

test('a message stays for four seconds, also right after another one', async ({ page, open }) => {
  await open();
  const message = (device: string) => page.getByText(`"${device}" belongs to no car, so no trip was started.`);
  await connect(page, headphones);
  await expect(message('WH-1000XM5')).toBeVisible();
  await page.clock.fastForward(3000);
  await connect(page, { deviceName: 'JBL Flip 5', deviceMacAddress: '' });
  await expect(message('JBL Flip 5')).toBeVisible();
  await page.clock.fastForward(2000);
  await expect(message('JBL Flip 5')).toBeVisible();
  await page.clock.fastForward(3000);
  await expect(message('JBL Flip 5')).toHaveCount(0);
});

test('no device starts a trip while no car has one', async ({ page, open }) => {
  const app = await open();
  await connect(page, headphones);
  await expect(page.getByText('"WH-1000XM5" belongs to no car, so no trip was started.')).toBeVisible();
  expect(await app.stored('easylog_active_trip')).toBeNull();
});

test('a link starts a trip for its device, or for the first car when it names none', async ({ page, open }) => {
  const app = await open({ storage: bluetooth(), search: '?action=start_trip&device=WH-1000XM5' });
  await expect(page.getByText('"WH-1000XM5" belongs to no car, so no trip was started.')).toBeVisible();
  expect(await app.stored('easylog_active_trip')).toBeNull();
  for (const [search, vehicle] of [['&device=Mazda%20Connect', 'NEW777'], ['&mac=28:56:C1:0A:9B:77', 'NEW777'], ['&vehicle=new777', 'NEW777'], ['', 'ABC123'], ['&vehicle=OLD111&device=Mazda%20Connect', 'NEW777']]) {
    await page.goto(`/?action=start_trip${search}`);
    await expect.poll(async () => (await app.stored('easylog_active_trip'))?.registrationNumber, search).toBe(vehicle);
    await page.evaluate(() => localStorage.removeItem('easylog_active_trip'));
  }
});

test('the driver changes to another car within the grace period: these are two trips', async ({ page, open }) => {
  const app = await open({ storage: { ...bluetooth(), easylog_active_trip: runningTrip('a1', { triggerSource: 'bluetooth' }) }, position: here, answer: longStreet });
  await disconnect(page);
  await wait(page, 20);
  await connect(page, mazda);
  expect((await app.stored('easylog_trips'))[0]).toMatchObject({ id: 'a1', registrationNumber: 'ABC123', distance: 4.2, end: { value: 45214, timestamp: '2026-12-23T23:00:00.000Z' } });
  expect(await app.stored('easylog_active_trip')).toMatchObject({ registrationNumber: 'NEW777', tripType: 'personal', distance: 0 });
});

test('Passenger Mode during a drive: the trip ends with the car, and the next connection starts none', async ({ page, open }) => {
  const app = await open({ storage: { ...bluetooth(), easylog_active_trip: runningTrip('a1', { triggerSource: 'bluetooth' }) }, position: here, answer: longStreet });
  await page.getByTitle('Settings', { exact: true }).click();
  await dialog(page).getByRole('button', { name: /4\. Auto/ }).click();
  await dialog(page).locator('div:has(> input)', { hasText: 'Passenger Mode Quick-Toggle' }).getByRole('checkbox').check();
  await expect(page.getByText('No new trip starts by itself. The running trip goes on.')).toBeVisible();
  // Bluetooth is gone for a moment
  await disconnect(page);
  await wait(page, 5);
  await connect(page);
  await wait(page, 60);
  expect(await app.stored('easylog_active_trip')).toMatchObject({ id: 'a1', distance: 4.2 });
  await disconnect(page);
  await wait(page, 36);
  expect((await app.stored('easylog_trips'))[0]).toMatchObject({ id: 'a1', distance: 4.2, verificationStatus: 'pending' });
  await connect(page);
  await expect(page.getByText('Passenger Mode is active. Auto-tracking skipped')).toBeVisible();
  expect(await app.stored('easylog_active_trip')).toBeNull();
});

test('headphones do not keep the trip of a car going', async ({ page, open }) => {
  const app = await open({ storage: { ...bluetooth(), easylog_active_trip: runningTrip('a1', { triggerSource: 'bluetooth' }) }, position: here, answer: longStreet });
  await disconnect(page);
  await wait(page, 20);
  await connect(page, headphones);
  await wait(page, 20);
  expect((await app.stored('easylog_trips'))[0]).toMatchObject({ id: 'a1', distance: 4.2 });
  expect(await app.stored('easylog_active_trip')).toBeNull();
});

test('the car starts the trip while the driver fills in the form: it is one trip', async ({ page, open }) => {
  const app = await open({ storage: bluetooth(), position: here, answer: longStreet });
  await page.getByRole('button', { name: /Start GPS Trip/ }).click();
  await dialog(page).getByPlaceholder(/Acme/).fill('Smith & Co');
  await dialog(page).getByRole('button', { name: 'Personal' }).click();
  await connect(page);
  const { id } = await app.stored('easylog_active_trip');
  await wait(page, 20);
  await page.getByRole('button', { name: 'Start Live GPS Tracking' }).click();
  await expect.poll(() => app.stored('easylog_active_trip')).toMatchObject({ id, clientName: 'Smith & Co', tripType: 'personal', registrationNumber: 'ABC123', start: { value: 45210 } });
  await expect(page.getByText('A trip is running already.')).toHaveCount(0);
});

test('the review dialog stays open when the grace period ends, and the next drive is another trip', async ({ page, open }) => {
  const app = await open({ storage: { ...bluetooth(), easylog_active_trip: runningTrip('a1', { triggerSource: 'bluetooth' }) }, position: here, answer: longStreet });
  await disconnect(page);
  await endButton(page).click();
  await client(page).fill('Smith & Co');
  await wait(page, 60);
  await expect(client(page)).toHaveValue('Smith & Co');
  expect(await app.stored('easylog_trips')).toEqual([trip('t1')]);

  // The driver forgets the dialog, with a reading that is only half typed, and drives on
  await dialog(page).getByRole('button', { name: 'Adjust' }).click();
  await dialog(page).locator('input[type="number"]').fill('452');
  await wait(page, 3600);
  await connect(page);
  await expect(page.getByText('Trip Completed')).toHaveCount(0);
  const [saved] = await app.stored('easylog_trips');
  expect(saved).toMatchObject({ id: 'a1', clientName: 'Smith & Co', distance: 4.2, verificationStatus: 'pending', end: { value: 45214 } });
  expect(Date.parse(saved.end.timestamp)).toBe(Date.parse('2026-12-24T10:00:00+11:00'));
  expect((await app.stored('easylog_active_trip')).start).toMatchObject({ value: 45214 });
});

test('the review dialog stays open when the driver switches the car off after the tap on End Trip', async ({ page, open }) => {
  const app = await open({ storage: { ...bluetooth(), easylog_active_trip: runningTrip('a1', { triggerSource: 'bluetooth' }) }, position: here, answer: longStreet });
  await endButton(page).click();
  await client(page).fill('Smith & Co');
  await disconnect(page);
  await wait(page, 60);
  await expect(client(page)).toHaveValue('Smith & Co');
  expect(await app.stored('easylog_trips')).toEqual([trip('t1')]);
});

const stopped = {
  time: '2026-12-24T09:50:00+11:00',
  km: 4.2,
  routePoints: 0,
  location: { ...here, address: '-33.8000°, 151.0000°', accuracy: 5 }
};

test('a trip that waited for the car when the phone closed the page is over', async ({ page, open }) => {
  const app = await open({
    storage: { ...bluetooth(), easylog_active_trip: runningTrip('a1', { triggerSource: 'bluetooth', recording: { carGone: stopped } }) },
    position: { ...here, latitude: -33.9 },
    answer: longStreet
  });
  await page.clock.fastForward(100);
  await expect.poll(async () => (await app.stored('easylog_trips'))[0]).toMatchObject({
    id: 'a1',
    distance: 4.2,
    end: { value: 45214, timestamp: stopped.time },
    endLocation: { ...here, address: '338000 Long St, Sydney NSW' }
  });
  expect(await app.stored('easylog_active_trip')).toBeNull();
});

test('a Bluetooth beacon that goes out of range ends the trip where the car is', async ({ page, open }) => {
  await page.addInitScript(() => {
    const beacon = Object.assign(new EventTarget(), { name: 'Veepeak OBD', id: 'b1', gatt: { connected: true, connect: async () => ({}), disconnect() {} } });
    Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => beacon, getAvailability: async () => true } });
    Object.assign(window, { testLoseBeacon: () => beacon.dispatchEvent(new Event('gattserverdisconnected')) });
  });
  const app = await open({ storage: bluetooth({ disconnectGracePeriodSeconds: 0 }), position: here, answer: longStreet });
  await page.getByRole('button', { name: /Configure Car Bluetooth/ }).click();
  await dialog(page).getByRole('button', { name: /BLE/ }).first().click();
  await dialog(page).getByRole('button', { name: /Pair BLE Dongle/ }).click();
  await expect(dialog(page).getByText(/Connected to/).first()).toBeVisible();
  await dialog(page).getByRole('button', { name: /Save & Apply All/ }).click();

  // The trip starts after the beacon was paired. From then on, the beacon is the device of the car.
  await connect(page, { deviceName: 'Veepeak OBD', deviceMacAddress: '' });
  await expect(endButton(page)).toBeVisible();
  const positions = positionsOf(straight(60));
  await app.moveTo(...positions);
  await expect(page.getByText('3.0', { exact: true })).toBeVisible();
  await page.evaluate(() => (window as any).testLoseBeacon());
  await page.clock.fastForward(100);
  await expect.poll(async () => (await app.stored('easylog_trips'))[0].endLocation?.latitude).toBeCloseTo(positions.at(-1)!.latitude, 3);
  expect((await app.stored('easylog_trips'))[0].distance).toBe(3);
});
