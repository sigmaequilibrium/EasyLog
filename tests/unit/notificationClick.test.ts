import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const script = readFileSync(new URL('../../public/notification-click.js', import.meta.url), 'utf8');

/** Runs the script as the service worker does, taps a notification with this data, and tells what happens. */
async function tap(data: unknown, windows: string[] = []) {
  const events: unknown[] = [];
  let onTap!: (event: object) => void;
  let isDone: Promise<unknown> | undefined;
  const self = {
    addEventListener: (type: string, listener: typeof onTap) => type === 'notificationclick' && (onTap = listener),
    clients: {
      matchAll: async (options: object) => {
        assert.deepEqual({ ...options }, { type: 'window', includeUncontrolled: true });
        return windows.map((name) => ({
          postMessage: (message: object) => events.push([name, JSON.parse(JSON.stringify(message))]),
          focus: async () => events.push([name, 'focus'])
        }));
      },
      openWindow: async (link: string) => events.push(['open', link])
    }
  };
  vm.runInNewContext(script, { self });
  onTap({ notification: { data, close: () => events.push('closed') }, waitUntil: (work: Promise<unknown>) => (isDone = work) });
  await isDone;
  return events;
}

test('a tap brings the open app to the front and tells it what to show', async () => {
  const data = { url: '/?action=verify_trips', action: 'open_verification', tripId: 't1' };
  assert.deepEqual(await tap(data, ['newest', 'older']), ['closed', ['newest', { type: 'alert-tapped', data }], ['newest', 'focus']]);
});

test('without an open app, a tap opens it with the address in the notification', async () => {
  assert.deepEqual(await tap({ url: '/?action=verify_trips', action: 'open_verification' }), ['closed', ['open', '/?action=verify_trips']]);
  assert.deepEqual(await tap(null), ['closed', ['open', '/']]);
});
