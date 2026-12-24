import type { Page } from '@playwright/test';
import { expect, test, trip } from './app';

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
