import type { Page } from '@playwright/test';
import { dialog, downloadFrom, expect, question, runningTrip, test, trip } from './app';

const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const settings = {
  easylog_home_work_config: { home: { name: 'Home', address: '14 King St, Rockdale NSW', latitude: -33.95, longitude: 151.14, radiusMeters: 250 } },
  easylog_bt_config: { enabled: true, deviceName: 'Toyota Touch 2', deviceMacAddress: '00:1A:7D:55:22:99', vehicleReg: 'ABC123', defaultTripType: 'work', autoEndTrip: true },
  easylog_calibration_ABC123: { vehicleReg: 'ABC123', lastCalibrationDate: '2026-12-01T00:00:00.000Z', lastCalibrationOdo: 45100 }
};
const snapshot = (id: string, ...trips: ReturnType<typeof trip>[]) => ({ id, timestamp: '2026-12-21T09:00:00.000Z', tripCount: trips.length, sizeBytes: 900, data: trips });
const ids = (trips: { id: string }[]) => trips.map(({ id }) => id);

const openBackups = async (page: Page) => {
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: /\d\. Backup/ }).click();
};

const importFile = (page: Page, content: unknown) =>
  page.locator('input[type="file"][accept=".json"]').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(typeof content === 'string' ? content : JSON.stringify(content))
  });

test('a file without trips does not empty the logbook', async ({ page, open }) => {
  const app = await open();
  for (const content of [[], { history: [] }]) {
    await openBackups(page);
    await importFile(page, content);
    await expect(page.getByText('There are no trips in it. Your logbook stays as it is.')).toBeVisible();
    await page.reload();
    expect(ids(await app.stored('easylog_trips'))).toEqual(['t1']);
  }
});

test('a file from another app is refused', async ({ page, open }) => {
  const app = await open();
  await openBackups(page);
  for (const content of [[{ name: 'Milk' }, { name: 'Bread' }], { history: [1, 2, 3] }, { type: 'FeatureCollection', features: [] }, 'date,km']) {
    const alert = page.waitForEvent('dialog');
    await importFile(page, content);
    expect((await alert).message()).toBe('Invalid backup file format.');
    await (await alert).dismiss();
  }
  await page.reload();
  await expect(page.getByText('Trip History')).toBeVisible();
  expect(ids(await app.stored('easylog_trips'))).toEqual(['t1']);
});

test('a backup file replaces the trips only after a question, and they are kept as a snapshot', async ({ page, open }) => {
  const app = await open({ trips: [trip('t2'), trip('t1')] });
  await openBackups(page);
  await importFile(page, [trip('old')]);
  await expect(question(page)).toContainText('Your logbook has 2 trips now. The backup has 1 trip.');
  await question(page).getByRole('button', { name: 'Cancel' }).click();
  expect(ids(await app.stored('easylog_trips'))).toEqual(['t2', 't1']);

  await importFile(page, [trip('old')]);
  await question(page).getByRole('button', { name: 'Restore 1 trip' }).click();
  await expect(page.getByText('Trips restored successfully')).toBeVisible();
  expect(ids(await app.stored('easylog_trips'))).toEqual(['old']);
  const [kept] = await app.stored('easylog_backups');
  expect(ids(kept.data)).toEqual(['t2', 't1']);
});

test('an export brings trips, photos, the running trip and the settings to another phone', async ({ page, open }) => {
  const app = await open({
    trips: [trip('t2'), trip('t1', { start: { ...trip('t1').start, imageUrl: photo } })],
    storage: { ...settings, easylog_unit: 'mi', easylog_active_trip: runningTrip('a1'), easylog_backups: [snapshot('s1', trip('t1'))] }
  });
  // Photos do not stay in the trips, see storage.spec.ts
  await expect.poll(async () => (await app.stored('easylog_trips'))[1].start.imageUrl).toMatch(/^photo:/);
  await openBackups(page);
  const file = await downloadFrom(page, page.getByRole('button', { name: 'Export Latest Backup' }));
  expect(file.name).toBe('easylog-backup-2026-12-24.json');
  // The whole logbook, not the last snapshot
  expect(ids(JSON.parse(file.text).history)).toEqual(['t2', 't1']);

  // An empty browser. The app must not be open meanwhile, because it saves things by itself.
  await page.goto('/icon.svg');
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise((resolve) => { indexedDB.deleteDatabase('EasyLogPhotos').onsuccess = resolve; });
  });
  await page.goto('/');
  await expect(page.getByText('Sample Summary')).toBeVisible();
  await openBackups(page);
  await importFile(page, file.text);
  await question(page).getByRole('button', { name: 'Restore 2 trips' }).click();
  await expect(page.getByText('Full archive restored successfully')).toBeVisible();
  expect(ids(await app.stored('easylog_trips'))).toEqual(['t2', 't1']);
  expect((await app.stored('easylog_active_trip')).id).toBe('a1');
  expect(await page.evaluate(() => localStorage.getItem('easylog_unit'))).toBe('mi');
  for (const [key, value] of Object.entries({ ...settings, easylog_vehicles: ['ABC123'] })) expect(await app.stored(key), key).toEqual(value);

  await page.getByTitle('Edit Trip').last().click();
  await expect(dialog(page).locator('img').first()).toHaveAttribute('src', photo);
});

test('restoring a snapshot asks first, and keeps photos and the running trip', async ({ page, open }) => {
  const app = await open({
    trips: [trip('t2'), trip('t1', { start: { ...trip('t1').start, imageUrl: photo } })],
    storage: { easylog_active_trip: runningTrip('a1', { distance: 14.6 }), easylog_backups: [snapshot('s1', trip('t1'))] }
  });
  await openBackups(page);
  await page.getByRole('button', { name: 'Browser Cache' }).click();
  await page.getByTitle('Restore this version').click();
  await expect(question(page)).toContainText('Your logbook has 2 trips now. The backup has 1 trip.');
  expect(ids(await app.stored('easylog_trips'))).toEqual(['t2', 't1']);

  await question(page).getByRole('button', { name: 'Restore 1 trip' }).click();
  await expect(page.getByText('Trips restored successfully')).toBeVisible();
  const [restored, ...others] = await app.stored('easylog_trips');
  expect([restored.id, others.length]).toEqual(['t1', 0]);
  expect(restored.start.imageUrl).toMatch(/^(photo|data):/);
  expect((await app.stored('easylog_active_trip')).distance).toBe(14.6);
  expect((await app.stored('easylog_backups')).map((item: any) => ids(item.data))).toEqual([['t2', 't1'], ['t1']]);
});

test('Archive and Reset clears the trips once the archive is saved, and keeps cars and settings', async ({ page, open }) => {
  const app = await open({
    trips: [trip('t2'), trip('t1')],
    storage: { ...settings, easylog_active_trip: runningTrip('a1'), easylog_backups: [snapshot('s1', trip('t1'))] }
  });
  await openBackups(page);
  await page.getByRole('button', { name: 'Archive & Reset' }).click();
  const file = await downloadFrom(page, page.getByRole('button', { name: 'Confirm Reset' }));
  const archive = JSON.parse(file.text);
  expect(file.name).toBe('easylog-archive-2026-12-24.json');
  expect(ids(archive.history)).toEqual(['t2', 't1']);
  expect(archive.activeTrip.id).toBe('a1');
  expect(JSON.parse(archive.settings.easylog_home_work_config)).toEqual(settings.easylog_home_work_config);

  await expect(question(page)).toContainText('Look for easylog-archive-2026-12-24.json in your downloads.');
  expect(ids(await app.stored('easylog_trips'))).toEqual(['t2', 't1']);
  await question(page).getByRole('button', { name: 'Yes, clear 2 trips' }).click();
  await expect(page.getByText('No completed trips in logbook yet.')).toBeVisible();
  expect([await app.stored('easylog_trips'), await app.stored('easylog_backups'), await app.stored('easylog_active_trip')]).toEqual([[], [], null]);
  for (const [key, value] of Object.entries({ ...settings, easylog_vehicles: ['ABC123'] })) expect(await app.stored(key), key).toEqual(value);
});

test('a connected folder gets a copy at once and after every change, and its files can be restored', async ({ page, open }) => {
  await page.addInitScript(() => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Documents', { create: true });
  });
  const files = () =>
    page.evaluate(async () => {
      const folder = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('Documents')).getDirectoryHandle('easylog');
      const texts: string[] = [];
      for await (const file of (folder as any).values()) texts.push(await (await file.getFile()).text());
      return texts.map((text) => JSON.parse(text)).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    });
  const app = await open({ trips: [trip('t2'), trip('t1')] });
  await openBackups(page);
  await page.getByRole('button', { name: 'Select Backup Folder on Device' }).click();
  await expect(page.getByText('Connected Folder:')).toBeVisible();
  await expect(page.getByTitle('Restore this version')).toHaveCount(1);
  expect((await files()).map(({ history }) => ids(history))).toEqual([['t2', 't1']]);

  // The time is part of the file name
  await page.clock.setFixedTime('2026-12-24T10:05:00+11:00');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByTitle('Edit Trip').first().click();
  await dialog(page).getByPlaceholder(/Acme/).fill('Smith & Co');
  await page.getByRole('button', { name: 'Save Trip' }).click();
  // Tried again while the second file is still being written
  await expect(async () => {
    expect((await files()).map(({ history }) => history[0].clientName)).toEqual([undefined, 'Smith & Co']);
  }).toPass({ timeout: 10_000 });

  // The file of an older version: a list, and nothing that names the unit
  await page.evaluate(async (text) => {
    const folder = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('Documents')).getDirectoryHandle('easylog');
    for await (const name of (folder as any).keys()) await folder.removeEntry(name);
    const file = await (await folder.getFileHandle('backup-2026-12-01T00-00-00-000Z.json', { create: true })).createWritable();
    await file.write(text);
    await file.close();
  }, JSON.stringify([trip('old')]));
  await page.reload();
  await openBackups(page);
  await page.getByTitle('Restore this version').click();
  await expect(question(page)).toContainText('Your logbook has 2 trips now. The backup has 1 trip.');
  await question(page).getByRole('button', { name: 'Restore 1 trip' }).click();
  await expect(page.getByText('Trips restored successfully')).toBeVisible();
  expect(ids(await app.stored('easylog_trips'))).toEqual(['old']);
});
