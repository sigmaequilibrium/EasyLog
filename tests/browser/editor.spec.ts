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
