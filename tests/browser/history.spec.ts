import { cutOff, dialog, downloadFrom, expect, summary, test, trip } from './app';

const pending = trip('p1', {
  verificationStatus: 'pending',
  triggerSource: 'bluetooth',
  start: { value: 45210, timestamp: '2026-12-23T09:00:00+11:00' },
  end: { value: 46335, timestamp: '2026-12-23T21:00:00+11:00' },
  distance: 1125.4,
  clientName: 'Smith & Co'
});

for (const width of [320, 360, 390]) {
  test(`trip cards fit a screen of ${width} px`, async ({ page, open }) => {
    await page.setViewportSize({ width, height: 844 });
    await open({ trips: [pending, trip('t1')] });

    for (const title of ['View Route Map & AI Tags', 'Edit Trip']) {
      for (const button of await page.getByTitle(title).all()) {
        expect(await cutOff(button), title).toBe(0);
        // Verified trips too: a touch screen has no mouse that could bring the buttons up
        await expect(button.locator('..')).toHaveCSS('opacity', '1');
      }
    }
    expect(await cutOff(page.getByText('1,125.4 km', { exact: true }))).toBe(0);
    expect(await cutOff(page.getByRole('button', { name: /Review & Commit/ }))).toBe(0);
    // Nothing makes the page itself wider than the screen
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

  test('the buttons of a verified trip appear under the mouse', async ({ page, open }) => {
    await open();
    const edit = page.getByTitle('Edit Trip');
    await expect(edit.locator('..')).toHaveCSS('opacity', '0');
    await edit.hover();
    await expect(edit.locator('..')).toHaveCSS('opacity', '1');
  });

  test('all filters can be seen', async ({ page, open }) => {
    await open();
    for (const filter of [page.locator('input[type="date"]').first(), page.locator('input[type="date"]').last(), page.getByRole('combobox').filter({ hasText: 'All Vehicles' })]) {
      expect(await cutOff(filter)).toBe(0);
    }
  });
});

test('the CSV file tells Excel that it is UTF-8', async ({ page, open }) => {
  await open({ trips: [trip('t1', { clientName: 'Café Zoë' })] });
  const { text } = await downloadFrom(page, page.getByRole('button', { name: 'Export CSV' }));
  expect(text.charCodeAt(0)).toBe(0xfeff);
  expect(text).toContain('Café Zoë');
});

test('after midnight the new day counts without a reload', async ({ page, open }) => {
  await open();
  await page.clock.setFixedTime('2026-12-25T00:20:00+11:00');
  await page.clock.fastForward('01:00');
  await page.getByRole('button', { name: 'Add Trip' }).click();
  const readings = dialog(page).locator('input[type="number"]');
  await readings.nth(0).fill('45210');
  await readings.nth(1).fill('45215');
  await page.getByRole('button', { name: 'Save Trip' }).click();

  await expect(summary(page, 'Total Km')).toHaveText('15');
  const file = await downloadFrom(page, page.getByRole('button', { name: 'Export CSV' }));
  expect(file.name).toBe('easylog_logbook_2026-12-25.csv');
  expect(file.text).toContain('"Total Travelled Km: 15.0"');
});

test('a date that the driver has picked stays after midnight', async ({ page, open }) => {
  await open();
  const [from, to] = await page.locator('input[type="date"]').all();
  await expect(from).toHaveValue('2026-07-01');
  await expect(to).toHaveValue('2026-12-24');
  await from.fill('2026-12-01');
  await page.clock.setFixedTime('2026-12-25T00:20:00+11:00');
  await page.clock.fastForward('01:00');
  await expect(to).toHaveValue('2026-12-25');
  await expect(from).toHaveValue('2026-12-01');
});

test('looking up all missing addresses saves every one of them', async ({ page, open }) => {
  const places = [1, 2, 3].map((n) => ({ latitude: -33.7 - n / 100, longitude: 151.1, address: `${-33.7 - n / 100}°, 151.1000°` }));
  const app = await open({
    trips: places.map((endLocation, i) => trip(`t${i + 1}`, { endLocation })),
    answer: (url) => {
      const latitude = url.host === 'geocode.arcgis.com' && Number(url.searchParams.get('location')!.split(',')[1]);
      return latitude ? { address: { Address: `${Math.round((-33.7 - latitude) * 100)} Pacific Hwy`, Neighborhood: 'Hornsby', RegionAbbr: 'NSW' } } : undefined;
    }
  });
  await page.getByRole('button', { name: 'Re-lookup Coordinates (3)' }).click();
  await expect(page.getByText('Resolved addresses for 3 trips')).toBeVisible();
  const addresses = (await app.stored('easylog_trips')).map((item: any) => item.endLocation.address);
  expect(addresses).toEqual([1, 2, 3].map((n) => expect.stringContaining(`${n} Pacific Hwy`)));
});

test('at the start, the app looks up missing addresses one trip after another, and gives up without a signal', async ({ page, open }) => {
  const trips = [1, 2, 3, 4, 5].map((n) => trip(`t${n}`, { endLocation: { latitude: -33.7 - n / 100, longitude: 151.1, address: `${-33.7 - n / 100}°, 151.1000°` } }));
  let [hasSignal, running, most] = [false, 0, 0];
  const app = await open({
    trips,
    answer: async (url) => {
      if (!hasSignal || url.host !== 'geocode.arcgis.com') return undefined;
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 50));
      running--;
      return { address: { Address: '5 Pacific Hwy', Neighborhood: 'Hornsby', RegionAbbr: 'NSW' } };
    }
  });
  const asked = (host: string) => app.requests.filter(({ url }) => url.host === host).length;
  await expect.poll(() => asked('api.bigdatacloud.net')).toBe(3); // the last service that is asked
  await page.waitForTimeout(300);
  expect(asked('geocode.arcgis.com')).toBe(3);

  hasSignal = true;
  await page.reload();
  await expect.poll(async () => (await app.stored('easylog_trips')).map((item: any) => item.endLocation.address)).toEqual(Array(5).fill('5 Pacific Hwy, Hornsby NSW'));
  expect(most).toBe(1);
});

test('a drive for a client called "A1 Calibration" counts', async ({ page, open }) => {
  await open({ trips: [trip('t2', { clientName: 'A1 Calibration Pty Ltd', distance: 42 }), trip('t1', { tripType: 'personal' })] });
  await expect(summary(page, 'Total Km')).toHaveText('52');
  await expect(summary(page, 'Work Km')).toHaveText('42');
  await expect(page.getByText('ATO Calibration Sync')).toHaveCount(0);
});

test('sample trips are marked, and go away with the first trip of the driver', async ({ page, open }) => {
  const app = await open({ storage: { easylog_trips: undefined, easylog_vehicles: undefined, easylog_car_setup_completed: undefined } });
  await expect(page.getByText('Sample', { exact: true })).toHaveCount(2);
  await expect(page.getByText('Sample Summary')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
  await page.getByTitle('Edit Trip').first().click();
  await expect(page.getByText('This is a sample.')).toBeVisible();
  expect(await app.stored('easylog_trips')).toBeNull();

  await page.getByRole('button', { name: 'Add Trip' }).click();
  const readings = dialog(page).locator('input[type="number"]');
  await readings.nth(0).fill('45210');
  await readings.nth(1).fill('45215');
  await page.getByRole('button', { name: 'Save Trip' }).click();
  await expect(page.getByText('Sample', { exact: true })).toHaveCount(0);
  await expect(summary(page, 'Total Km')).toHaveText('5');
  expect(await app.stored('easylog_trips')).toHaveLength(1);
});

test('sample trips also go away with the first car', async ({ page, open }) => {
  const app = await open({ storage: { easylog_trips: undefined, easylog_vehicles: undefined, easylog_car_setup_completed: undefined } });
  await expect(page.getByText('Sample', { exact: true })).toHaveCount(2);
  await page.getByTitle('Settings', { exact: true }).click();
  await dialog(page).getByRole('button', { name: /1\. Cars/ }).click();
  await dialog(page).locator('input[type="text"]').first().fill('NEW777');
  await dialog(page).getByRole('button', { name: 'Add', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Sample', { exact: true })).toHaveCount(0);
  await expect(summary(page, 'Total Km')).toHaveText('0');
  expect(await app.stored('easylog_vehicles')).toEqual(['NEW777']);
});
