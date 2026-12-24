import { DATA_SHARING } from '../../services/dataSharing';
import { dialog, expect, test, trip } from './app';

test('the settings list what leaves the device', async ({ page, open }) => {
  await open();
  await page.getByRole('button', { name: /^v\d/ }).click();
  for (const { title, text } of DATA_SHARING) {
    await expect(dialog(page).getByRole('listitem').filter({ hasText: title }).first()).toContainText(text);
  }
  await expect(page.locator('body')).not.toContainText('On-Device Privacy Guarantee');
});

test("opening a trip's map sends no more than that list says", async ({ page, open }) => {
  const app = await open({ trips: Array.from({ length: 40 }, (_, i) => trip(`t${i}`, { clientName: `Client ${i}` })) });
  await page.getByTitle('View Route Map & AI Tags').first().click();
  await expect(page.getByRole('button', { name: /Apply/ })).toBeVisible();

  const question = app.requests.find(({ url }) => url.pathname === '/api/predict-trip-tag')!.body;
  expect(question.recentTrips).toHaveLength(10);
  // The driver's own time in Sydney. The computer that runs the test can be anywhere.
  expect(question.localTime).toMatch(/^Sunday\b.*09:00 AM$/);

  const listed = DATA_SHARING.flatMap(({ hosts }) => hosts);
  const contacted = app.requests.map(({ url }) => url.hostname).filter((host) => host !== '127.0.0.1');
  expect(contacted).toContain('router.project-osrm.org');
  expect(contacted.filter((host) => !listed.some((name) => host === name || host.endsWith(`.${name}`)))).toEqual([]);
});
