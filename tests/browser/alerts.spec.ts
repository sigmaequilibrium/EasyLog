import type { BrowserContext, Page } from '@playwright/test';
import { positionsOf, straight } from '../support/drive';
import { bluetooth, connect, dialog, disconnect, expect, longStreet, question, runningTrip, test, trip, wait } from './app';

// The whole browser instead of its small test version, which shows no notifications
test.use({ serviceWorkers: 'allow', channel: 'chromium', permissions: ['notifications'] });

const synchronized = { easylog_calibration_ABC123: { lastCalibrationDate: '2026-12-23T00:00:00.000Z', lastCalibrationOdometer: 45210 } };

/** The notifications on the screen of the phone, in alphabetical order. */
const alerts = (page: Page) =>
  page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(({ title, body }) => `${title} | ${body}`).sort());

/** The driver taps the notification with this title. The service worker gets the event that the browser sends then. */
const tap = async (context: BrowserContext, title: string) => {
  const [worker] = context.serviceWorkers();
  await worker.evaluate(async (text) => {
    const notification = (await (self as any).registration.getNotifications()).find((shown: Notification) => shown.title.startsWith(text));
    // Only a real tap may bring a window to the front
    const waitUntil = (work: Promise<unknown>) => work.catch(() => {});
    self.dispatchEvent(Object.assign(new Event('notificationclick'), { notification, waitUntil }));
  }, title);
};

const [start, ...positions] = positionsOf(straight(60));
const started = '🚗 Trip Started for ABC123 | GPS Drive Tracking active. Keeping accurate records for your tax logbook.';
const drive = `ABC123, 3 min, to ${Math.round(positions.at(-1)!.latitude * -10_000)} Long St, Sydney NSW`;

/** Drives 3 km, from the start to the end of the car's Bluetooth. */
async function driveCar(page: Page, app: { moveTo: (...way: typeof positions) => Promise<void> }) {
  await connect(page);
  await expect.poll(() => alerts(page)).toEqual([started]);
  await app.moveTo(...positions);
  await expect(page.getByText('3.0', { exact: true })).toBeVisible();
  await page.clock.setFixedTime(positions.at(-1)!.time);
  await disconnect(page);
  await wait(page, 36);
}

test('the driver hears of the start and of the end of a drive, and a tap opens the trips to verify', async ({ page, open, context }) => {
  const app = await open({ storage: { ...bluetooth(), ...synchronized }, position: start, answer: longStreet });
  await driveCar(page, app);
  await expect.poll(() => alerts(page)).toEqual([
    '🚗 Trip Logged: Needs Verification | 3 km (ABC123) completed. Tap to review Work vs Personal and add reason.',
    `🛑 Trip Completed: 3 km | ${drive}. Recorded into your logbook.`
  ]);
  await tap(context, '🚗 Trip Logged');
  await expect(page.getByRole('heading', { name: /Trip Verification Queue/ })).toBeVisible();
  expect(await alerts(page)).toHaveLength(1);
});

test('the driver hears of a drive that still has to be saved', async ({ page, open }) => {
  const app = await open({ storage: { ...bluetooth({ autoEndTrip: false }), ...synchronized }, position: start, answer: longStreet });
  await driveCar(page, app);
  await expect.poll(() => alerts(page)).toEqual([`🛑 Trip Completed: 3 km | ${drive}. Open the app to review and save it.`]);
  expect(await app.stored('easylog_trips')).toHaveLength(1);
});

test('the driver hears of a trip that starts by hand, until it is discarded', async ({ page, open }) => {
  await open({ position: start, answer: longStreet });
  await page.getByRole('button', { name: /Start GPS Trip/ }).click();
  await page.getByRole('button', { name: 'Start Live GPS Tracking' }).click();
  await expect.poll(() => alerts(page)).toEqual([started]);
  await page.getByTitle(/Discard/).first().click();
  await question(page).getByRole('button', { name: 'Discard trip' }).click();
  await expect.poll(() => alerts(page)).toEqual([]);
});

test('a trip with readings from the odometer needs verification, too', async ({ page, open }) => {
  await open({ storage: { easylog_tracking_mode: 'camera', easylog_active_trip: runningTrip('a1', { trackingMode: 'camera' }) } });
  await page.getByRole('button', { name: /End Trip/ }).first().click();
  await page.getByRole('button', { name: /Enter Odometer Reading Manually/ }).click();
  await dialog(page).locator('input[type="number"]').first().fill('45225');
  await page.getByRole('button', { name: /Confirm Reading/ }).click();
  await expect.poll(() => alerts(page)).toEqual(['🚗 Trip Logged: Needs Verification | 15 km (ABC123) completed. Tap to review Work vs Personal and add reason.']);
});

test('a tap on the reminder opens the calibration of that car', async ({ page, open, context }) => {
  const running = runningTrip('a1', { triggerSource: 'bluetooth', registrationNumber: 'NEW777' });
  await open({ storage: { ...bluetooth(), easylog_calibration_NEW777: { lastCalibrationDate: '2026-11-01T00:00:00.000Z', lastCalibrationOdometer: 45210 }, easylog_active_trip: running } });
  await disconnect(page);
  await wait(page, 36);
  await wait(page, 2);
  await expect.poll(async () => (await alerts(page)).join()).toContain('ATO Odometer Calibration Due | NEW777');
  await tap(context, '⚠️ ATO Odometer Calibration Due');
  await expect(page.getByText('Vehicle To Calibrate')).toBeVisible();
  await expect(dialog(page).locator('select').first()).toHaveValue('NEW777');
});

test('the addresses in the notifications open the same screens', async ({ page, open }) => {
  await open({ trips: [trip('p1', { verificationStatus: 'pending' })], storage: bluetooth(), search: '?action=verify_trips' });
  await expect(page.getByRole('heading', { name: /Trip Verification Queue/ })).toBeVisible();
  await page.goto('/?action=calibrate&vehicle=NEW777');
  await expect(page.getByText('Vehicle To Calibrate')).toBeVisible();
  await expect(dialog(page).locator('select').first()).toHaveValue('NEW777');
});
