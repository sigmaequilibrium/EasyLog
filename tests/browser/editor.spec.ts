import { cutOff, dialog, expect, test, trip } from './app';

for (const width of [320, 360, 390, 430]) {
  test(`every field and button of the editor can be used at ${width} px`, async ({ page, open }) => {
    await page.setViewportSize({ width, height: 844 });
    await open({ trips: [trip('t1', { start: { value: 145200, timestamp: '2026-12-20T09:00:00+11:00' }, end: { value: 145210, timestamp: '2026-12-20T09:20:00+11:00' } })] });
    await page.getByTitle('Edit Trip').click();

    // A click fails when something else covers the button. "trial" checks that without clicking.
    const photoButtons = dialog(page).getByTitle('Add Photo');
    await expect(photoButtons).toHaveCount(2);
    for (const button of await photoButtons.all()) await button.click({ trial: true });

    const parts = dialog(page).locator('input:visible, button:visible');
    for (const part of await parts.all()) {
      expect(await cutOff(part), await part.evaluate((el) => el.outerHTML.slice(0, 120))).toBe(0);
    }
  });
}

test('adding a client changes neither the distance nor the readings', async ({ page, open }) => {
  const before = trip('t1', {
    start: { value: 45200.3, timestamp: '2026-12-20T09:00:17+11:00' },
    end: { value: 45212, timestamp: '2026-12-20T09:20:42+11:00' },
    distance: 12.4
  });
  const app = await open({ trips: [before] });
  await page.getByTitle('Edit Trip').click();
  await dialog(page).getByPlaceholder(/Acme/).fill('Smith & Co');
  await page.getByRole('button', { name: 'Save Trip' }).click();
  const [{ clientName, start, end, distance }] = await app.stored('easylog_trips');
  expect({ clientName, start: start.value, end: end.value, distance }).toEqual({ clientName: 'Smith & Co', start: 45200.3, end: 45212, distance: 12.4 });
  // The form has no seconds. The saved times keep theirs.
  expect([start.timestamp, end.timestamp].map(Date.parse)).toEqual([before.start.timestamp, before.end!.timestamp].map(Date.parse));
});

test('another reading changes the distance', async ({ page, open }) => {
  const app = await open({ trips: [trip('t1', { distance: 9.7 })] });
  await page.getByTitle('Edit Trip').click();
  await dialog(page).locator('input[type="number"]').nth(1).fill('45215');
  await page.getByRole('button', { name: 'Save Trip' }).click();
  await expect.poll(async () => (await app.stored('easylog_trips'))[0].distance).toBe(15);
});

test('the end odometer of a finished trip cannot be left empty', async ({ page, open }) => {
  const app = await open();
  await page.getByTitle('Edit Trip').click();
  await dialog(page).locator('input[type="number"]').nth(1).fill('');
  await page.getByRole('button', { name: 'Save Trip' }).click();
  await expect(page.getByText('End odometer value is required.')).toBeVisible();
  expect(await app.stored('easylog_trips')).toEqual([trip('t1')]);
});

test('the places chosen in the editor are saved with their coordinates', async ({ page, open }) => {
  const home = { name: 'Home', address: '14 King St, Rockdale NSW', latitude: -33.95, longitude: 151.14, radiusMeters: 250 };
  const work = { name: 'Office / Work', address: '20 Bridge St, Sydney NSW', latitude: -33.864, longitude: 151.209, radiusMeters: 250 };
  const app = await open({ trips: [], storage: { easylog_home_work_config: { home, work, autoDetectHomeAsPersonal: true, autoDetectWorkAsBusiness: true, itinerantWorkerMode: false } } });
  await page.getByRole('button', { name: 'Add Trip' }).click();
  await dialog(page).locator('input[type="number"]').nth(0).fill('45210');
  await dialog(page).locator('input[type="number"]').nth(1).fill('45225');
  await dialog(page).getByRole('button', { name: /Home/ }).first().click();
  await dialog(page).getByRole('button', { name: /Work$/ }).last().click();
  await page.getByRole('button', { name: 'Save Trip' }).click();
  await expect.poll(async () => (await app.stored('easylog_trips'))[0]).toMatchObject({
    startLocation: { address: home.address, latitude: home.latitude, longitude: home.longitude },
    endLocation: { address: work.address, latitude: work.latitude, longitude: work.longitude }
  });
});

test('an address that the driver empties is gone, together with its coordinates', async ({ page, open }) => {
  const app = await open({ trips: [trip('t1', { startLocation: undefined, start: { ...trip('t1').start, location: trip('t1').startLocation } })] });
  const removes = dialog(page).getByText('Saving also removes the GPS coordinates of this place.');
  await page.getByTitle('Edit Trip').click();
  await expect(removes).toHaveCount(0);
  await dialog(page).getByPlaceholder(/12 Smith St, Parramatta/).fill('');
  await expect(removes).toHaveCount(1);
  await page.getByRole('button', { name: 'Save Trip' }).click();
  const [saved] = await app.stored('easylog_trips');
  expect([saved.startLocation, saved.start.location]).toEqual([undefined, undefined]);
  expect(saved.endLocation).toEqual(trip('t1').endLocation);
  await expect(page.getByText('No Start Address')).toBeVisible();
});

test('a trip cannot end before it starts', async ({ page, open }) => {
  const app = await open();
  await page.getByTitle('Edit Trip').click();
  await dialog(page).locator('input[type="datetime-local"]').nth(1).fill('2026-12-19T09:20');
  await page.getByRole('button', { name: 'Save Trip' }).click();
  await expect(page.getByText('End time cannot be before start time.')).toBeVisible();
  expect(await app.stored('easylog_trips')).toEqual([trip('t1')]);
});
