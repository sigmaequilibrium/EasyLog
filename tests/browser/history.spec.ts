import { readFile } from 'node:fs/promises';
import { cutOff, expect, test, trip } from './app';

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
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  const file = await readFile(await download.path());
  expect(file.subarray(0, 3).toString('hex')).toBe('efbbbf');
  expect(file.toString('utf8')).toContain('Café Zoë');
});
