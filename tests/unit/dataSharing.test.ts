import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DATA_SHARING } from '../../services/dataSharing';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const files = [
  'App.tsx', 'index.tsx', 'index.html', 'server.ts', 'vite.config.ts',
  ...['components', 'services'].flatMap((folder) => readdirSync(ROOT + folder).map((name) => `${folder}/${name}`))
].filter((name) => name !== 'services/dataSharing.ts');

// Addresses that nothing is sent to: documentation, an XML name, the server itself and the app's own address
const NOT_CONTACTED = ['vitejs.dev', 'schemas.android.com', '0.0.0.0', 'easylog.app'];

test('every outside service in the source code is in the list the user sees', () => {
  const listed = DATA_SHARING.flatMap((entry) => entry.hosts);
  const missing = files.flatMap((name) => {
    // Regular expressions write \/ and \. for / and .
    const text = readFileSync(ROOT + name, 'utf8').replaceAll('\\/', '/').replaceAll('\\.', '.');
    return [...text.matchAll(/https?:\/\/(?:\{s\}\.)?([a-z0-9.-]+)/gi)]
      .map((match) => match[1])
      .filter((host) => !listed.includes(host) && !NOT_CONTACTED.includes(host))
      .map((host) => `${name}: ${host}`);
  });
  assert.deepEqual(missing, []);
});

test('the list says who gets client names and how many trips', () => {
  const suggestions = DATA_SHARING.find((entry) => entry.title === 'Work or Personal suggestions')!.text;
  assert.match(suggestions, /last 10 trips: addresses, type, client names and notes/);
  assert.match(suggestions, /Gemini/);
});
