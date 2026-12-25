import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeTripStartedNotification, sendCalibrationReminderNotification, sendTripEndedNotification, sendTripStartedNotification, sendTripVerificationNotification } from '../../services/pushNotificationService';
import { useMemoryStorage } from '../support/local-storage';
import { trip } from '../support/trip';

interface Alert { title: string; body: string; tag: string; data: { url: string; action: string }; tap: () => void }

const ofBrowser = ['window', 'Notification', 'navigator'] as const;
const original = ofBrowser.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));

/** A browser that allows notifications. Those of the page and those of the service worker are kept apart. */
function useBrowser({ worker, permission = 'granted' }: { worker?: 'ready' | 'never ready'; permission?: string } = {}) {
  const shown: { page: Alert[]; worker: Alert[] } = { page: [], worker: [] };
  const opened: unknown[] = [];
  class Notification {
    static permission = permission;
    onclick!: (event: object) => void;
    private alert: Alert;
    constructor(title: string, options: object) {
      this.alert = { title, ...options, tap: () => this.onclick({ preventDefault() {} }) } as Alert;
      shown.page.push(this.alert);
    }
    close() {
      shown.page = shown.page.filter((alert) => alert !== this.alert);
    }
  }
  const registration = {
    showNotification: async (title: string, options: object) => void shown.worker.push({ title, ...options } as Alert),
    getNotifications: async ({ tag }: { tag: string }) =>
      shown.worker.filter((alert) => alert.tag === tag).map((alert) => ({ close: () => void (shown.worker = shown.worker.filter((other) => other !== alert)) }))
  };
  const isReady = worker === 'ready';
  const serviceWorker = worker && { ready: isReady ? Promise.resolve(registration) : new Promise(() => {}), getRegistration: async () => (isReady ? registration : undefined) };
  const window = { Notification, focus() {}, dispatchEvent: ({ type, detail }: CustomEvent) => opened.push([type, detail]) };
  for (const [name, value] of Object.entries({ window, Notification, navigator: { serviceWorker } })) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  return { shown, opened };
}

const saved = trip('t1', { distance: 12.34, verificationStatus: 'pending' });
const queue = '/?action=verify_trips';

beforeEach(() => useMemoryStorage());

// The other test files run in the same process
afterEach(() => ofBrowser.forEach((name, i) => (original[i] ? Object.defineProperty(globalThis, name, original[i]) : Reflect.deleteProperty(globalThis, name))));

test('the alerts of a trip say what was driven, and lead to the right screen', async () => {
  const { shown } = useBrowser({ worker: 'ready' });
  await sendTripStartedNotification('ABC123');
  await sendTripEndedNotification(saved, 'mi');
  await sendTripEndedNotification({ ...saved, endLocation: { ...saved.endLocation!, address: '-33.8143°, 151.0000°' } }, 'km', false);
  await sendTripVerificationNotification(saved, 'km', 2);
  await sendCalibrationReminderNotification('A 1', 40);
  assert.deepEqual(shown.page, []);
  assert.deepEqual(shown.worker.map(({ title, body, data }) => [title, body, data.url]), [
    ['🚗 Trip Started for ABC123', 'GPS Drive Tracking active. Keeping accurate records for your tax logbook.', '/'],
    ['🛑 Trip Completed: 12.3 mi', 'ABC123, 20 min, to 10 Church St, Parramatta NSW 2150. Recorded into your logbook.', queue],
    ['🛑 Trip Completed: 12.3 km', 'ABC123, 20 min. Open the app to review and save it.', '/'],
    ['🚗 Trip Logged: Needs Verification', '12.3 km (ABC123) completed. Tap to review Work vs Personal and add reason. • 2 trips awaiting review', queue],
    ['⚠️ ATO Odometer Calibration Due', 'A 1: Monthly calibration required to maintain compliant logbook records. Tap to verify dashboard odometer. (40 days since last sync)', '/?action=calibrate&vehicle=A%201']
  ]);
});

test('an alert that is switched off is not sent', async () => {
  const sent = async (preferences: object, permission = 'granted') => {
    useMemoryStorage({ easylog_push_preferences: preferences });
    const { shown } = useBrowser({ worker: 'ready', permission });
    await sendTripStartedNotification('ABC123');
    await sendTripEndedNotification(saved);
    await sendTripVerificationNotification(saved);
    await sendCalibrationReminderNotification('ABC123');
    return shown.worker.map(({ tag }) => tag.replace('easylog-', ''));
  };
  assert.deepEqual(await sent({}), ['trip-started', 'trip-ended', 'trip-verification', 'calibration-abc123']);
  assert.deepEqual(await sent({ notifyTripStarted: false, notifyCalibrationDue: false }), ['trip-ended', 'trip-verification']);
  assert.deepEqual(await sent({ notifyTripEnded: false, notifyAwaitingVerification: false }), ['trip-started', 'calibration-abc123']);
  assert.deepEqual(await sent({ enabled: false }), []);
  assert.deepEqual(await sent({}, 'denied'), []);
});

test('in a browser without service workers the page shows the alert, and a tap opens the right screen', async () => {
  const { shown, opened } = useBrowser();
  await sendTripVerificationNotification(saved);
  await sendCalibrationReminderNotification('ABC123');
  await sendTripStartedNotification('ABC123');
  shown.page.forEach(({ tap }) => tap());
  assert.deepEqual(opened, [['open-verification-queue', { tripId: 't1' }], ['open-calibration-dialog', { vehicleReg: 'ABC123' }]]);
});

test('the alert about the start goes away with the trip, and the others stay', async () => {
  for (const worker of ['ready', undefined] as const) {
    const { shown } = useBrowser({ worker });
    // An alert takes the place of the last one with the same tag
    const onScreen = () => [...new Map([...shown.worker, ...shown.page].map(({ tag, title }) => [tag, title])).values()];
    await sendTripStartedNotification('ABC123');
    await sendTripVerificationNotification(saved);
    await closeTripStartedNotification();
    assert.deepEqual(onScreen(), ['🚗 Trip Logged: Needs Verification']);

    // The trip ends before its alert is on the screen
    void sendTripStartedNotification('NEW777');
    await closeTripStartedNotification();
    assert.deepEqual(onScreen(), ['🚗 Trip Logged: Needs Verification']);

    // The next trip starts before that
    void sendTripStartedNotification('NEW777');
    const closed = closeTripStartedNotification();
    await sendTripStartedNotification('ABC123');
    await closed;
    assert.deepEqual(onScreen(), ['🚗 Trip Logged: Needs Verification', '🚗 Trip Started for ABC123']);
  }
});

test('the page shows the alert when the service worker does not get ready', async (t) => {
  const { shown } = useBrowser({ worker: 'never ready' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent = sendTripStartedNotification('ABC123');
  await new Promise(setImmediate);
  assert.equal(shown.page.length, 0);
  t.mock.timers.tick(3000);
  assert.equal(await sent, true);
  assert.equal(shown.page.length, 1);
});
