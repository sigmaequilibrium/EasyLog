import type { Locator, Page } from '@playwright/test';
import { dialog, expect, runningTrip, summary, test, trip } from './app';

const penrith = trip('t1', {
  distance: 52,
  startLocation: { latitude: -33.95, longitude: 151.14, address: '14 King St, Rockdale NSW 2216' },
  endLocation: { latitude: -33.751, longitude: 150.694, address: '88 Station St, Penrith NSW 2750' }
});

const openMap = (page: Page) => page.getByTitle('View Route Map & AI Tags').first().click();

/** How many of the two pins lie inside the map. */
const pinsInView = (page: Page) =>
  page.evaluate(() => {
    const map = document.querySelector('.leaflet-container')!.getBoundingClientRect();
    return [...document.querySelectorAll('.leaflet-marker-icon')].filter((pin) => {
      const { x, y, width, height } = pin.getBoundingClientRect();
      const [middleX, middleY] = [x + width / 2, y + height / 2];
      return middleX > map.left && middleX < map.right && middleY > map.top && middleY < map.bottom;
    }).length;
  });

test('the map shows start and destination the first time it opens', async ({ page, open }) => {
  await open({ trips: [penrith] });
  await openMap(page);
  await expect.poll(() => pinsInView(page)).toBe(2);
});

test('the map shows start and destination when its box gets its height late', async ({ page, open }) => {
  await open({ trips: [penrith] });
  await page.evaluate(() => {
    const flat = document.head.appendChild(document.createElement('style'));
    flat.textContent = '.leaflet-container { height: 0 !important; }';
    new MutationObserver((_, observer) => {
      if (!document.querySelector('.leaflet-container')) return;
      observer.disconnect();
      flat.remove();
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
  });
  await openMap(page);
  await expect.poll(() => pinsInView(page)).toBe(2);
});

test('the popups show the text of a trip as it is, and run none of it', async ({ page, open }) => {
  const code = `<img src=x onerror="document.title='ran'">`;
  const { startLocation, endLocation } = penrith;
  await open({ trips: [{ ...penrith, clientName: `Smith ${code}`, startLocation: { ...startLocation!, address: `Home ${code}` }, endLocation: { ...endLocation!, address: `Site ${code}` } }] });
  await openMap(page);
  const says = async (pin: Locator, text: string) => {
    await pin.dispatchEvent('click'); // a button of the map can cover it
    await expect(page.locator('.leaflet-popup-content').last()).toHaveText(text); // the one before fades out
  };
  const [pins, circles] = [page.locator('.leaflet-marker-icon'), page.locator('path.leaflet-interactive')];
  await says(pins.first(), `Trip StartHome ${code}Odo: 45,200 km`);
  await says(pins.last(), `DestinationSite ${code}Odo: 45,210 km`);
  await page.getByRole('button', { name: 'All Trips' }).click();
  await expect(circles).toHaveCount(2);
  await says(circles.first(), `WORK TripHome ${code}52 km`);
  await says(circles.last(), `Smith ${code}Site ${code}`);
  await expect(page).not.toHaveTitle('ran');
});

test('the map opens in front of the verification queue', async ({ page, open }) => {
  await open({ trips: [{ ...penrith, verificationStatus: 'pending' }] });
  await page.getByRole('button', { name: /Review & Commit/ }).click();
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  // A click fails when something else covers the button
  await page.getByRole('button', { name: 'Satellite' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Trip Route Map')).toBeHidden();
  await expect(page.getByText('Trip Verification Queue')).toBeVisible();
});

test('a change on the map of a running trip changes that trip, and logs none', async ({ page, open }) => {
  const app = await open({ storage: { easylog_active_trip: runningTrip('a1', { distance: 12.345678901 }) } });
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(dialog(page).getByText('12.3 km').first()).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Personal', exact: true }).last().click();
  await expect.poll(async () => (await app.stored('easylog_active_trip')).tripType).toBe('personal');
  expect(await app.stored('easylog_trips')).toEqual([trip('t1')]);

  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: /End Trip & Save/ }).click();
  await page.getByRole('button', { name: 'Save to Logbook' }).click();
  await expect(summary(page, 'Trips')).toHaveText('2');
  await expect(summary(page, 'Total Km')).toHaveText('22.3');
  await expect(summary(page, 'Work Km')).toHaveText('10');
});
