import type { Page } from '@playwright/test';
import { commitAsPersonal, expect, question, runningTrip, test, trip } from './app';

const bluetooth = { enabled: true, deviceName: 'Toyota Touch 2', vehicleReg: 'ABC123', defaultTripType: 'work', autoEndTrip: true, disconnectGracePeriodSeconds: 35 };
const ids = (trips: { id: string }[]) => trips.map(({ id }) => id);
const endButton = (page: Page) => page.getByRole('button', { name: /End Trip & Save/ });

test('what the driver does in the 35 seconds after parking stays', async ({ page, open }) => {
  const app = await open({
    trips: [trip('p1', { verificationStatus: 'pending', distance: 40 }), trip('t1')],
    storage: { easylog_bt_config: bluetooth, easylog_active_trip: runningTrip('a1', { distance: 12.3, triggerSource: 'bluetooth' }) }
  });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('android_bluetooth_disconnected')));
  await commitAsPersonal(page, 'Dentist');

  await page.clock.fastForward(35_000);
  await expect.poll(() => app.stored('easylog_active_trip')).toBeNull();
  const [ended, verified, last] = await app.stored('easylog_trips');
  expect([ended.id, ended.distance, ended.verificationStatus]).toEqual(['a1', 12.3, 'pending']);
  expect([verified.id, verified.tripType, verified.notes, verified.verificationStatus]).toEqual(['p1', 'personal', 'Dentist', 'verified']);
  expect(last.id).toBe('t1');
});

test('a trip that ends in a second tab ends in the first one too, and stays', async ({ page, context, open }) => {
  const app = await open({ storage: { easylog_bt_config: { ...bluetooth, disconnectGracePeriodSeconds: 0 }, easylog_active_trip: runningTrip('a1') } });
  await expect(endButton(page)).toBeVisible();
  // The automation on the phone opens its link in a new tab
  const second = await context.newPage();
  await second.goto('/?action=end_trip');
  await expect.poll(async () => ids(await app.stored('easylog_trips'))).toEqual(['a1', 't1']);

  await expect(endButton(page)).toHaveCount(0);
  await page.getByTitle('Edit Trip').last().click();
  await page.getByPlaceholder(/Acme/).fill('Smith & Co');
  await page.getByRole('button', { name: 'Save Trip' }).click();
  await expect.poll(async () => (await app.stored('easylog_trips'))[1].clientName).toBe('Smith & Co');
  expect(ids(await app.stored('easylog_trips'))).toEqual(['a1', 't1']);
  expect(await app.stored('easylog_active_trip')).toBeNull();
});

test('a start link starts nothing in Passenger Mode', async ({ page, open }) => {
  const app = await open({ search: '?action=start_trip&vehicle=ABC123', storage: { easylog_passenger_mode: 'true' } });
  await expect(page.getByText('Passenger Mode is active. Auto-tracking skipped')).toBeVisible();
  await expect(endButton(page)).toHaveCount(0);
  expect(await app.stored('easylog_active_trip')).toBeNull();
});

test('an end link saves the trip and keeps the snapshots', async ({ page, open }) => {
  const snapshot = (id: string) => ({ id, timestamp: '2026-12-21T09:00:00.000Z', tripCount: 1, sizeBytes: 900, data: [trip(id)] });
  const app = await open({
    search: '?action=end_trip',
    storage: { easylog_bt_config: bluetooth, easylog_active_trip: runningTrip('a1'), easylog_backups: [snapshot('s2'), snapshot('s1')] }
  });
  await page.clock.fastForward(500);
  await page.clock.fastForward(35_000);
  await expect.poll(async () => ids(await app.stored('easylog_trips'))).toEqual(['a1', 't1']);
  const backups = await app.stored('easylog_backups');
  expect(ids(backups).slice(1)).toEqual(['s2', 's1']);
  expect(ids(backups[0].data)).toEqual(['a1', 't1']);
});

for (const mode of ['gps', 'camera'] as const) {
  test(`discarding a ${mode} trip asks first`, async ({ page, open }) => {
    const app = await open({ storage: { easylog_tracking_mode: mode, easylog_active_trip: runningTrip('a1', { trackingMode: mode }) } });
    await page.getByTitle('Discard Trip').click();
    await question(page).getByRole('button', { name: 'Keep trip' }).click();
    expect((await app.stored('easylog_active_trip')).id).toBe('a1');

    await page.getByTitle('Discard Trip').click();
    await question(page).getByRole('button', { name: 'Discard trip' }).click();
    await expect(page.getByText('Trip discarded successfully')).toBeVisible();
    expect(await app.stored('easylog_active_trip')).toBeNull();
    expect(ids(await app.stored('easylog_trips'))).toEqual(['t1']);
  });
}
