import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { positionsOf, straight } from '../support/drive';
import { bluetooth, expect, mazda, question, runningTrip, summary, test, toyota, trip } from './app';

const car = { vehicleReg: 'ABC123', deviceName: 'Toyota Touch 2', deviceMacAddress: '00:1A:7D:55:22:99', defaultTripType: 'work' };
const config = (changes: { autoEndTrip: boolean; disconnectGracePeriodSeconds: number }) => ({
  easylog_bt_config: { enabled: true, ...car, ...changes, vehicleMappings: [{ ...car, autoEndTrip: changes.autoEndTrip }] }
});

/** Stands in for the Android app around the page. Its service counts the kilometres and lists every finished drive. */
const inAndroidApp = (page: Page) =>
  page.addInitScript(() => {
    // Before its first drive of the day, the service still has the kilometres of the last one
    const read = () => JSON.parse(localStorage.getItem('test_service') ?? '{"isActive":false,"km":31.5,"drives":[]}');
    const write = (changes: object) => localStorage.setItem('test_service', JSON.stringify({ ...read(), ...changes }));
    Object.assign(window, {
      testService: write,
      AndroidBridge: {
        isTripActive: () => read().isActive,
        getTrackedDistanceKm: () => read().km,
        getCompletedNativeTrips: () => JSON.stringify(read().drives),
        clearCompletedNativeTrips: () => write({ drives: [] }),
        reverseGeocode: () => '2 End St, Ryde New South Wales'
      }
    });
  });

const service = (page: Page, changes: object) => page.evaluate((values) => (window as any).testService(values), changes);

/** A drive of 24 km from 10:00 to 10:30, until the car switches its Bluetooth off. */
async function drive(page: Page) {
  await service(page, { isActive: true, km: 0 });
  await page.evaluate(({ deviceName, deviceMacAddress }) => (window as any).EasyLogNative.onBluetoothConnected(deviceName, null, deviceMacAddress), car);
  await expect(page.getByRole('button', { name: /End Trip & Save/ })).toBeVisible();
  await page.clock.setFixedTime('2026-12-24T10:30:00+11:00');
  await service(page, { km: 24 });
  await page.clock.fastForward(2000);
  await expect(page.getByText('24.0', { exact: true })).toBeVisible();
}

/** The service stops and tells the app first, and lists the drive a moment later. */
async function park(page: Page) {
  await service(page, { isActive: false });
  await page.evaluate(() => (window as any).EasyLogNative.onBluetoothDisconnected());
  await service(page, {
    drives: [{
      id: 'n1', vehicleReg: 'ABC123', deviceName: car.deviceName, distanceKm: 24, tripType: 'work',
      startTime: '2026-12-23T23:00:00.000Z', endTime: '2026-12-23T23:30:00.000Z',
      startLat: -33.8688, startLon: 151.2093, startAddress: '1 Start St, Sydney New South Wales',
      endLat: -33.8, endLon: 151.1, endAddress: '2 End St, Ryde New South Wales'
    }]
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

const expectOneDrive = async (page: Page, app: { stored: (key: string) => Promise<any> }) => {
  await expect(summary(page, 'Total Km')).toHaveText('34');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.reload();
  await expect(summary(page, 'Total Km')).toHaveText('34');
  const trips = await app.stored('easylog_trips');
  expect(trips.map(({ distance, start, end }: any) => [distance, start.value, end.value])).toEqual([[24, 45210, 45234], [10, 45200, 45210]]);
  expect(await app.stored('easylog_active_trip')).toBeNull();
  expect((await app.stored('test_service')).drives).toEqual([]);
};

for (const seconds of [35, 0]) {
  test(`a drive in the Android app is logged once with a grace period of ${seconds} seconds`, async ({ page, open }) => {
    await inAndroidApp(page);
    const app = await open({ trips: [trip('t1')], storage: config({ autoEndTrip: true, disconnectGracePeriodSeconds: seconds }) });
    await drive(page);
    await park(page);
    await page.clock.fastForward(36_000);
    await expectOneDrive(page, app);
  });
}

test('a drive in the Android app is logged once when the driver reviews it', async ({ page, open }) => {
  await inAndroidApp(page);
  const app = await open({ trips: [trip('t1')], storage: config({ autoEndTrip: false, disconnectGracePeriodSeconds: 35 }) });
  await drive(page);
  await park(page);
  await page.clock.fastForward(36_000);
  await page.getByRole('button', { name: 'Save to Logbook' }).click();
  await expectOneDrive(page, app);
});

test('a trip that the driver started by hand before the car connects is logged once', async ({ page, open }) => {
  await inAndroidApp(page);
  const app = await open({
    trips: [trip('t1')],
    storage: { ...config({ autoEndTrip: true, disconnectGracePeriodSeconds: 35 }), easylog_active_trip: runningTrip('a1', { distance: 0 }) }
  });
  await drive(page);
  await park(page);
  await page.clock.fastForward(36_000);
  await expectOneDrive(page, app);
});

test('a drive that an older version left running is over when the Android app opens', async ({ page, open }) => {
  const times = { start: { value: 45210, timestamp: '2026-12-23T22:00:00.000Z' }, end: { value: 45234, timestamp: '2026-12-23T22:30:00.000Z' } };
  const left = runningTrip('a1', { triggerSource: 'bluetooth', start: { value: 45210, timestamp: '2026-12-23T22:00:04.000Z' } });
  await inAndroidApp(page);
  const app = await open({ trips: [trip('n1', { triggerSource: 'bluetooth', distance: 24, ...times }), trip('t1')], storage: { easylog_active_trip: left } });
  await expect(page.getByRole('button', { name: /Start GPS Trip/ })).toBeVisible();
  await expect(summary(page, 'Total Km')).toHaveText('34');
  expect(await app.stored('easylog_active_trip')).toBeNull();
});

test('a drive in the Android app is logged once when Android closes the page after parking', async ({ page, open }) => {
  await inAndroidApp(page);
  const app = await open({ trips: [trip('t1')], storage: config({ autoEndTrip: true, disconnectGracePeriodSeconds: 35 }) });
  await drive(page);
  await park(page);
  await page.clock.setFixedTime('2026-12-24T11:30:00+11:00');
  await page.reload();
  await expectOneDrive(page, app);
});

test('a trip without the car counts the positions of the phone, and not the last drive of the service', async ({ page, open }) => {
  await inAndroidApp(page);
  const [start, ...positions] = positionsOf(straight(60));
  const app = await open({ position: start });
  await page.getByRole('button', { name: /Start GPS Trip/ }).click();
  await page.getByRole('button', { name: 'Start Live GPS Tracking' }).click();
  await app.moveTo(...positions);
  await page.clock.fastForward(2000);
  await expect(page.getByText('3.0', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /End Trip & Save/ }).click();
  await page.getByRole('button', { name: 'Save to Logbook' }).click();
  await expect.poll(async () => (await app.stored('easylog_trips'))[0]).toMatchObject({ distance: 3, end: { value: 45213 } });
});

test('drives while the app was closed get the type of their car', async ({ page, open }) => {
  const native = (id: string, vehicleReg: string, hour: string) => ({
    id, vehicleReg, deviceName: car.deviceName, distanceKm: 8, tripType: 'work', startTime: `2026-12-23T${hour}:00:00+11:00`, endTime: `2026-12-23T${hour}:15:00+11:00`,
    startLat: -33.8688, startLon: 151.2093, startAddress: '1 Start St, Sydney New South Wales', endLat: -33.8, endLon: 151.1, endAddress: '2 End St, Ryde New South Wales'
  });
  const [work, personal] = [{ ...car, autoEndTrip: true }, { ...car, vehicleReg: 'FAM555', deviceName: 'Mazda Connect', defaultTripType: 'personal', autoEndTrip: true }];
  await inAndroidApp(page);
  await page.addInitScript((drives) => {
    if (!localStorage.getItem('test_service')) (window as any).testService({ drives });
  }, [native('n2', 'ABC123', '17'), native('n3', 'FAM555', '19'), native('n1', 'ABC123', '08')]);
  const app = await open({ storage: { easylog_bt_config: { enabled: true, ...work, vehicleMappings: [work, personal] } } });
  await expect.poll(async () => (await app.stored('easylog_trips')).length).toBe(4);
  const trips = await app.stored('easylog_trips');
  expect(trips.map((t: any) => [t.registrationNumber, t.tripType, t.start.value])).toEqual([['FAM555', 'personal', 0], ['ABC123', 'work', 45218], ['ABC123', 'work', 45210], ['ABC123', 'work', 45200]]);
});

test('a drive that Android lists without the address of its end gets it from the coordinates', async ({ page, open }) => {
  await inAndroidApp(page);
  const app = await open();
  await page.clock.fastForward(2000); // by now, the app has looked up what was missing when it opened
  await service(page, {
    drives: [{
      id: 'n1', vehicleReg: 'ABC123', distanceKm: 24, startTime: '2026-12-23T22:00:00.000Z', endTime: '2026-12-23T22:30:00.000Z',
      startLat: -33.8688, startLon: 151.2093, startAddress: '1 Start St, Sydney New South Wales', endLat: -33.8, endLon: 151.1, endAddress: 'End Location'
    }]
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(async () => (await app.stored('easylog_trips'))[0].endLocation?.address).toBe('2 End St, Ryde New South Wales');
});

/** Adds functions to the Android app that note what the web app sends: to window.testTold, by the name of the function. */
const noteCalls = (page: Page, answers: Record<string, unknown>) =>
  page.addInitScript((all) => {
    const told: Record<string, unknown[][]> = {};
    for (const [name, answer] of Object.entries(all)) {
      told[name] = [];
      (window as any).AndroidBridge[name] = (...values: unknown[]) => (told[name].push(values), answer);
    }
    Object.assign(window, { testTold: told });
  }, answers);

test('the Android app learns every car with its device, at the start and after every change', async ({ page, open }) => {
  await inAndroidApp(page);
  await noteCalls(page, { syncPreferences: null, syncCars: null });
  await open({ storage: bluetooth() });
  const cars = JSON.stringify([toyota, mazda].map(({ deviceName, deviceMacAddress, vehicleReg }) => ({ name: deviceName, macAddress: deviceMacAddress, vehicleReg })));
  const newest = () => page.evaluate(() => Object.values((window as any).testTold).map((calls: any) => calls.at(-1)));
  await expect.poll(newest).toEqual([['Toyota Touch 2', 'ABC123', false], [cars]]);
  await page.getByTitle(/Toggle Passenger Mode/).click();
  await expect.poll(newest).toEqual([['Toyota Touch 2', 'ABC123', true], [cars]]);
});

test('a tap on a drive that Android has logged opens the trips to verify, also while the page still loads', async ({ page, open }) => {
  // What MainActivity.kt runs as soon as the page has loaded. The web app starts to listen a moment later.
  const kotlin = readFileSync('android_native/MainActivity.kt', 'utf8');
  const message = kotlin.match(/action == "verify_trips"\) \{\s+runInWebApp\("(.+)"\)/)![1];
  const script = kotlin.match(/\(function run\(\) \{.+?\}\)\(\);/s)![0].replace('$script', message);
  await page.addInitScript((code) => window.addEventListener('load', () => (0, eval)(code)), script);
  await open({ trips: [trip('p1', { verificationStatus: 'pending' })] });
  await expect(page.getByRole('heading', { name: /Trip Verification Queue/ })).toBeVisible();
});

const exportBackup = async (page: Page) => {
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: /\d\. Backup/ }).click();
  await page.getByRole('button', { name: 'Export Latest Backup' }).click();
};

test('the Android app gets an export in pieces, because photos make it large', async ({ page, open }) => {
  await inAndroidApp(page);
  await noteCalls(page, { saveFile: true });
  const photo = `data:image/jpeg;base64,${'QUJD'.repeat(900_000)}`;
  const app = await open({ trips: [trip('t1', { notes: 'Café', end: { ...trip('t1').end!, imageUrl: photo } })] });
  // The photo moves out of the trips first, see storage.spec.ts
  await expect.poll(async () => (await app.stored('easylog_trips'))[0].end.imageUrl).toMatch(/^photo:/);
  await exportBackup(page);
  await expect(page.getByText('Exported 1 trip to easylog-backup-2026-12-24.json')).toBeVisible();

  const saved = await page.evaluate(() => {
    const pieces: [string, string, string, boolean][] = (window as any).testTold.saveFile;
    const bytes = pieces.map(([, , base64]) => atob(base64)).join('');
    const [{ notes, end }] = JSON.parse(new TextDecoder().decode(Uint8Array.from(bytes, (byte) => byte.charCodeAt(0)))).history;
    return { files: new Set(pieces.map(([id, name]) => `${name} ${id}`)).size, last: pieces.map((piece) => piece[3]), notes, photoSize: end.imageUrl.length };
  });
  expect(saved).toEqual({ files: 1, last: [false, true], notes: 'Café', photoSize: photo.length });
});

test('the Android app saves the CSV file, and says where', async ({ page, open }) => {
  await inAndroidApp(page);
  await noteCalls(page, { saveFile: true });
  await open();
  await page.getByRole('button', { name: /Export CSV/ }).click();
  await expect(page.getByText('Saved in your downloads: easylog_logbook_2026-12-24.csv')).toBeVisible();
  const [[, name, base64, isLast]] = await page.evaluate(() => (window as any).testTold.saveFile);
  expect([name, isLast]).toEqual(['easylog_logbook_2026-12-24.csv', true]);
  // Excel needs the mark at the start
  expect(Buffer.from(base64, 'base64').toString('utf8')).toMatch(/^\uFEFF/);
});

test('nothing is cleared when the phone could not save the archive', async ({ page, open }) => {
  await inAndroidApp(page);
  await noteCalls(page, { saveFile: false });
  const app = await open({ trips: [trip('t2'), trip('t1')] });
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: /\d\. Backup/ }).click();
  await page.getByRole('button', { name: 'Archive & Reset' }).click();
  const [alert] = await Promise.all([page.waitForEvent('dialog'), page.getByRole('button', { name: 'Confirm Reset' }).click({ noWaitAfter: true })]);
  expect(alert.message()).toBe('Failed to generate archive. Data was NOT reset. The phone could not save the file. Check its free space.');
  await alert.accept();
  await expect(question(page)).toHaveCount(0);
  expect((await app.stored('easylog_trips')).length).toBe(2);
});

test('an Android app that is too old to save files says so', async ({ page, open }) => {
  await inAndroidApp(page);
  await open();
  await exportBackup(page);
  await expect(page.getByText('This version of the Android app cannot save files. Install the newest one.')).toBeVisible();
});
