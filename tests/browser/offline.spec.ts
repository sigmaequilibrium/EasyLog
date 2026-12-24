import { expect, test } from './app';

const header = (element: Element) => {
  const style = getComputedStyle(element);
  return { background: style.backgroundColor, position: style.position };
};
const styled = { background: 'rgb(255, 255, 255)', position: 'sticky' };

test('the app needs no outside service for its styling', async ({ page, open }) => {
  await open();
  expect(await page.locator('header').evaluate(header)).toEqual(styled);
});

test.describe('without a connection', () => {
  test.use({ serviceWorkers: 'allow' });

  test('the app opens with its styling after a single visit', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      // Nothing may come from the ordinary browser cache, which can be empty by the next visit
      const cached = await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).length));
      if (!cached.some((count) => count > 0)) throw new Error('nothing was stored for offline use');
    });
    const devtools = await context.newCDPSession(page);
    await devtools.send('Network.clearBrowserCache');
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'EasyLog' }).first()).toBeVisible();
    expect(await page.locator('header').evaluate(header)).toEqual(styled);
  });
});
