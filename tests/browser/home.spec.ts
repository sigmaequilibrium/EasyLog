import type { Page } from '@playwright/test';
import { dialog, expect, longStreet, test } from './app';

const home = { name: 'Home', address: '14 King St, Rockdale NSW', latitude: -33.95, longitude: 151.14, radiusMeters: 250 };
const work = { name: 'Office / Work', address: '', latitude: null, longitude: null, radiusMeters: 250 };
const settings = { home, work, autoDetectHomeAsPersonal: true, autoDetectWorkAsBusiness: true, itinerantWorkerMode: false };
const [atHome, atClient] = [home, { latitude: -33.9, longitude: 151.14 }].map(({ latitude, longitude }) => ({ latitude, longitude }));

/** Drives from one place to another without touching the purpose of the trip. */
async function drive(page: Page, app: { moveTo: (...positions: (typeof atHome)[]) => Promise<unknown> }, to: typeof atHome) {
  await page.getByRole('button', { name: /Start GPS Trip/ }).click();
  await expect(dialog(page).getByText(/Long St, Sydney NSW/)).toBeVisible();
  await page.getByRole('button', { name: 'Start Live GPS Tracking' }).click();
  await app.moveTo(to);
  await page.getByRole('button', { name: /End Trip & Save/ }).click();
  await page.getByRole('button', { name: 'Save to Logbook' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
}

for (const [label, isItinerant, type, notes] of [
  ['trips from and to home are personal', false, 'personal', ['Personal: Originating from Home', 'Personal: Returning to Home']],
  ['in Itinerant Worker Mode, trips between home and a client are work', true, 'work', ['Work: Itinerant Travel from Home to Client', 'Work: Itinerant Travel from Client to Home']]
] as const) {
  test(label, async ({ page, open }) => {
    const app = await open({ position: atHome, answer: longStreet, storage: { easylog_home_work_config: settings } });
    if (isItinerant) {
      await page.getByTitle('Settings', { exact: true }).click();
      await page.getByRole('button', { name: /2\. Work/ }).click();
      await page.locator('label:has(input[type=checkbox])').first().click();
      await expect(page.getByText('Active: Auto-Personal Ignored')).toBeVisible();
      await page.getByRole('button', { name: 'Done' }).click();
    }
    await drive(page, app, atClient);
    await drive(page, app, atHome);
    const [back, there] = await app.stored('easylog_trips');
    expect([there.tripType, back.tripType]).toEqual([type, type]);
    expect([there.notes, back.notes]).toEqual(notes);
  });
}

test('only the switch and another work type change the Itinerant Worker Mode', async ({ page, open }) => {
  const app = await open({ storage: { easylog_home_work_config: settings } });
  const mode = async () => (await app.stored('easylog_home_work_config')).itinerantWorkerMode;
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: /2\. Work/ }).click();
  await page.getByTitle('Reset to role default recommended reasons').click();
  await expect(page.getByText(/^Reset reasons to standard/)).toBeVisible();
  expect(await mode()).toBe(false);

  await page.getByRole('button', { name: /Trades & Mobile Maintenance/ }).click();
  await expect(page.getByText('Switched to Trades & Mobile Maintenance. Itinerant Worker Mode is on now. Trips between home and clients count as work.')).toBeVisible();
  expect(await mode()).toBe(true);
});

test('the Itinerant Worker Mode of the home settings stays on when the driver changes the trip reasons', async ({ page, open }) => {
  const app = await open({ storage: { easylog_home_work_config: { ...settings, itinerantWorkerMode: true } } });
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: /2\. Work/ }).click();
  await expect(page.getByText('Active: Auto-Personal Ignored')).toBeVisible();
  await page.getByRole('button', { name: 'Untick All' }).click();
  await expect(page.getByText('All trip reasons unticked')).toBeVisible();
  expect((await app.stored('easylog_home_work_config')).itinerantWorkerMode).toBe(true);
});

test('the business trip that the driver picked at home stays one', async ({ page, open }) => {
  const app = await open({ position: atHome, answer: longStreet, storage: { easylog_home_work_config: settings } });
  await page.getByRole('button', { name: /Start GPS Trip/ }).click();
  await page.getByRole('button', { name: 'Business / Work' }).click();
  await page.getByRole('button', { name: 'Start Live GPS Tracking' }).click();
  await app.moveTo(atClient);
  await page.getByRole('button', { name: /End Trip & Save/ }).click();
  await page.getByRole('button', { name: 'Save to Logbook' }).click();
  await expect.poll(async () => (await app.stored('easylog_trips'))[0].tripType).toBe('work');
});

for (const [moment, type, notes] of [['start', 'Work', ''], ['end', 'Work', ''], ['start', 'Personal', 'Personal: Originating from Home']]) {
  test(`${type}, tapped in the scanner at the ${moment} of a trip, stays when the trip gets the address of home`, async ({ page, open }) => {
    const app = await open({ storage: { easylog_tracking_mode: 'camera', easylog_home_work_config: settings } });
    const scan = async (now: string, reading: string) => {
      await page.getByRole('button', { name: /Enter Odometer Reading Manually/ }).click();
      await dialog(page).locator('input[type="number"]').first().fill(reading);
      if (now === moment) await dialog(page).getByRole('button', { name: type, exact: true }).click();
      await page.getByRole('button', { name: /Confirm Reading/ }).click();
    };
    await page.getByRole('button', { name: /^Start (New )?Trip/ }).first().click();
    await scan('start', '45210');
    await page.getByRole('button', { name: /^End Trip/ }).first().click();
    await scan('end', '45240');
    await page.getByRole('button', { name: 'Done' }).click();

    await page.getByRole('button', { name: /Review & Commit/ }).click();
    await dialog(page).getByRole('button', { name: 'Choose' }).first().click();
    await dialog(page).getByRole('button', { name: /Home/ }).first().click();
    await expect.poll(async () => (await app.stored('easylog_trips'))[0]).toMatchObject({ startLocation: { address: home.address }, tripType: type.toLowerCase(), notes });
  });
}

test('a position that only the internet address gives becomes neither Home nor the address of a trip', async ({ page, open }) => {
  const answer = (url: URL) => (url.host === 'ipapi.co' ? { latitude: -33.8675, longitude: 151.207, city: 'Sydney' } : longStreet(url));
  const app = await open({ answer });
  const refusal = page.getByText('Your position is only known to within 2500 m. Try again outside, or search for the address.');
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: /3\. Home/ }).click();
  await page.getByRole('button', { name: 'Use My Current GPS Location' }).first().click();
  await expect(refusal).toBeVisible();
  expect(await app.stored('easylog_home_work_config')).toBeNull();
  await page.reload();

  await page.getByTitle('Edit Trip').click();
  await page.getByRole('button', { name: 'Choose' }).first().click();
  await page.getByRole('button', { name: 'Use Current GPS Location' }).click();
  await expect(refusal).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).last().click();
  await expect(page.getByPlaceholder(/12 Smith St, Parramatta/)).toHaveValue('1 George St, Sydney NSW 2000');
});
