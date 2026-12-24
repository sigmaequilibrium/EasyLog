import { readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { expect, test } from './app';

const { version, dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));

test('npm start serves the built app', async ({ request }) => {
  const page = await (await request.get('/')).text();
  expect(page).toMatch(/\/assets\/index-[\w-]+\.js/);
  expect(page).toMatch(/\/assets\/index-[\w-]+\.css/);
  expect(page).not.toContain('/@vite/client');
});

test('the source code of the server cannot be downloaded', async ({ request }) => {
  const home = await (await request.get('/')).text();
  for (const path of ['/server.cjs', '/server.cjs.map', '/dist-server/server.cjs', '/server.ts', '/package.json', '/.env']) {
    expect(await (await request.get(path)).text(), path).toBe(home);
  }
});

test('the built server only needs production packages', () => {
  const bundle = readFileSync('dist-server/server.cjs', 'utf8');
  const packages = [...bundle.matchAll(/\b(?:require|import)\("([^"]+)"\)/g)].map((match) => match[1]).filter((name) => !isBuiltin(name));
  expect(packages).toContain('express');
  expect(Object.keys(dependencies)).toEqual(expect.arrayContaining(packages));
});

test('the footer and the settings show the version from package.json', async ({ page, open }) => {
  await open();
  const button = page.locator('footer').getByRole('button', { name: `v${version}` });
  await button.click();
  await expect(page.getByText(`EasyLogAuto v${version}`)).toBeVisible();
  await expect(page.getByText(`Version ${version}`, { exact: true })).toBeVisible();
  await expect(page.getByText(/^Build: \d{4}-\d\d-\d\d$/)).toBeVisible();
});
