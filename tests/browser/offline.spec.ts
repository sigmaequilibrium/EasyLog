import { createServer } from 'node:http';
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

test.describe('the check for updates', () => {
  test.use({ serviceWorkers: 'allow' });

  test('says when the server did not answer, and finds a new version', async ({ page, baseURL }) => {
    // The browser asks for a new version by itself, and no route sees that. So the app comes from a server of this test.
    let versionFrom = (worker: string): string | null => worker;
    const server = createServer(async ({ url }, response) => {
      const answer = await fetch(baseURL + url!);
      const body = url === '/sw.js' ? versionFrom(await answer.text()) : new Uint8Array(await answer.arrayBuffer());
      if (body === null) response.destroy();
      else response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? '' }).end(body);
    });
    const port = Number(new URL(baseURL!).port) + 1;
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
    try {
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
      await page.getByText(/^v\d/).click();
      const check = page.getByRole('button', { name: 'Check for Updates Now' });
      const isLatest = page.getByText("You're on the latest version!");
      await check.click();
      await expect(isLatest).toBeVisible();

      versionFrom = () => null;
      await check.click();
      await expect(page.getByText('Could not check for updates. Try again later.')).toBeVisible();
      await expect(isLatest).toHaveCount(0);

      // It is still loading its files. After that, the app starts again by itself.
      versionFrom = (worker) => `${worker}\nself.addEventListener('install', (event) => event.waitUntil(new Promise(() => {})));`;
      await check.click();
      await expect(page.getByText('New update ready!')).toBeVisible();
    } finally {
      server.close();
    }
  });
});
