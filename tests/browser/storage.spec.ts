import { build } from 'esbuild';
import { commitAsPersonal, dialog, expect, runningTrip, test, trip } from './app';

const ids = (trips: { id: string }[]) => trips.map(({ id }) => id);

test('a slow address lookup keeps what the driver does in the meantime', async ({ page, open }) => {
  let answerLookups!: () => void;
  const isAnswered = new Promise<void>((resolve) => { answerLookups = resolve; });
  const app = await open({
    trips: [trip('p1', { verificationStatus: 'pending' }), trip('t1', { endLocation: { latitude: -33.7, longitude: 151.1, address: '-33.7000°, 151.1000°' } })],
    answer: async (url) => {
      if (url.host !== 'geocode.arcgis.com') return undefined;
      await isAnswered;
      return { address: { Address: '5 Pacific Hwy', Neighborhood: 'Hornsby', RegionAbbr: 'NSW' } };
    }
  });
  // The lookups start by now. Then the clock stands still, so that they do not run into their time limit.
  await page.clock.pauseAt('2026-12-24T10:00:02+11:00');
  await expect.poll(() => app.requests.some(({ url }) => url.host === 'geocode.arcgis.com')).toBe(true);

  await page.getByRole('button', { name: 'Add Trip' }).click();
  await dialog(page).locator('input[type="number"]').nth(0).fill('45210');
  await dialog(page).locator('input[type="number"]').nth(1).fill('45235');
  await page.getByRole('button', { name: 'Save Trip' }).click();
  await commitAsPersonal(page, 'Dentist');

  answerLookups();
  await expect.poll(async () => (await app.stored('easylog_trips')).at(-1).endLocation.address).toContain('5 Pacific Hwy');
  const [added, verified, repaired] = await app.stored('easylog_trips');
  expect(added.distance).toBe(25);
  expect([verified.id, verified.tripType, verified.notes, verified.verificationStatus]).toEqual(['p1', 'personal', 'Dentist', 'verified']);
  expect(repaired.id).toBe('t1');
});

test('a photo is kept outside of the trips, and the editor shows it', async ({ page, open }) => {
  await page.addInitScript(() => {
    navigator.storage.persist = async () => {
      sessionStorage.setItem('test_persist', 'asked');
      return true;
    };
  });
  const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const app = await open({ trips: [trip('t1', { end: { ...trip('t1').end!, imageUrl: photo } })], storage: { easylog_active_trip: runningTrip('a1', { start: { ...runningTrip('a1').start, imageUrl: photo } }) } });
  // localStorage holds about five million characters, and a photo of the camera takes 230,000
  await expect.poll(async () => (await app.stored('easylog_trips'))[0].end.imageUrl).toMatch(/^photo:/);
  await expect.poll(async () => (await app.stored('easylog_active_trip')).start.imageUrl).toMatch(/^photo:/);
  // Otherwise the browser may throw the photos away when the device runs short of space
  expect(await page.evaluate(() => sessionStorage.getItem('test_persist'))).toBe('asked');
  await page.reload();
  await page.getByTitle('Edit Trip').click();
  await expect(dialog(page).locator('img')).toHaveAttribute('src', photo);
});

test('a full browser says that a change is not saved, and loses nothing', async ({ page, open }) => {
  const app = await open({ storage: { easylog_active_trip: runningTrip('a1') } });
  // Leaves no room at all
  await page.evaluate(() => {
    for (let size = 4_000_000; size >= 1; size = Math.floor(size / 2)) {
      for (;;) {
        try {
          localStorage.setItem(`filler_${localStorage.length}`, 'x'.repeat(size));
        } catch {
          break;
        }
      }
    }
  });
  await page.getByRole('button', { name: 'Add Trip' }).click();
  await dialog(page).locator('input[type="number"]').nth(0).fill('45210');
  await dialog(page).locator('input[type="number"]').nth(1).fill('45235');
  await page.getByRole('button', { name: 'Save Trip' }).click();

  await expect(page.getByText('This browser has no room left. The change is not saved.')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Export your logbook first.');
  // The form is still open with its entries, and nothing that was stored is gone
  await expect(dialog(page).locator('input[type="number"]').nth(1)).toHaveValue('45235');
  expect(ids(await app.stored('easylog_trips'))).toEqual(['t1']);
  expect((await app.stored('easylog_active_trip')).id).toBe('a1');

  await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('filler_')).forEach((key) => localStorage.removeItem(key)));
  await page.getByRole('button', { name: 'Save Trip' }).click();
  await expect.poll(async () => (await app.stored('easylog_trips')).length).toBe(2);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('"bun run dev" keeps the snapshots and the settings', async ({ page, open }) => {
  // The page as the development server gives it out. React then runs every effect twice.
  const { outputFiles } = await build({
    entryPoints: ['index.tsx'],
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    loader: { '.css': 'empty', '.kt': 'text', '.xml': 'text' },
    define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env.VITE_BUILD_DATE': '"2026-12-24"' },
    plugins: [{
      name: 'without service worker',
      setup({ onResolve, onLoad }) {
        onResolve({ filter: /^virtual:pwa-register$/ }, () => ({ path: 'pwa-register', namespace: 'stub' }));
        onLoad({ filter: /./, namespace: 'stub' }, () => ({ contents: 'export const registerSW = () => {};' }));
      }
    }]
  });
  await page.route(/\/assets\/index-[\w-]+\.js$/, (route) => route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text }));
  await page.addInitScript(() => {
    (window as any).AndroidBridge = { syncPreferences: () => { (window as any).effectRuns = ((window as any).effectRuns ?? 0) + 1; } };
  });

  const snapshot = (id: string) => ({ id, timestamp: '2026-12-21T09:00:00.000Z', tripCount: 1, sizeBytes: 900, data: [trip('t1')] });
  const storage = {
    easylog_unit: 'mi',
    easylog_tracking_mode: 'camera',
    easylog_wake_lock: 'false',
    easylog_high_accuracy: 'false',
    easylog_passenger_mode: 'true',
    easylog_vehicles: ['ABC123', 'XYZ789'],
    easylog_active_trip: runningTrip('a1', { trackingMode: 'camera' }),
    easylog_backups: [snapshot('s3'), snapshot('s2'), snapshot('s1')]
  };
  await open({ storage });
  await expect(page.getByText('Trip in Progress')).toBeVisible();
  expect(await page.evaluate(() => (window as any).effectRuns)).toBeGreaterThan(1);
  const stored = await page.evaluate(() => ({ ...localStorage }));
  for (const [key, value] of Object.entries({ ...storage, easylog_trips: [trip('t1')] })) {
    expect(stored[key], key).toBe(typeof value === 'string' ? value : JSON.stringify(value));
  }
});
