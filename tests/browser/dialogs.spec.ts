import type { Page } from '@playwright/test';
import { positionsOf, straight } from '../support/drive';
import { bluetooth, dialog, disconnect, expect, longStreet, runningTrip, test, trip, wait } from './app';

const here = { latitude: -33.8, longitude: 151 };
const cars = { easylog_vehicles: ['ABC123', 'NEW777'] };

const openStart = (page: Page) => page.getByRole('button', { name: /Start GPS Trip/ }).click();
const startTracking = (page: Page) => page.getByRole('button', { name: 'Start Live GPS Tracking' }).click();
const endTrip = (page: Page) => page.getByRole('button', { name: /End Trip & Save/ }).click();
const save = (page: Page) => page.getByRole('button', { name: 'Save to Logbook' }).click();
const car = (page: Page) => dialog(page).getByRole('combobox');
const odometer = (page: Page) => dialog(page).locator('input[type="number"]');

/** The server suggests a business trip to Acme, once the test lets it answer. */
function suggestion() {
  let give!: () => void;
  const isGiven = new Promise<void>((resolve) => { give = resolve; });
  const prediction = { predictedTripType: 'work', confidence: 85, predictedClient: 'Acme', predictedCategory: 'Client Visit', predictedReason: 'Client meeting', tags: [], explanation: 'Suggested by the test.' };
  const answer = async (url: URL) => {
    if (url.pathname !== '/api/predict-trip-tag') return longStreet(url);
    await isGiven;
    return { success: true, prediction };
  };
  return { answer, give };
}

/** A trip that began without an address, on a network that gives no answer until the test connects it. */
function slowNetwork() {
  let connect!: () => void;
  const isConnected = new Promise<void>((resolve) => { connect = resolve; });
  const unknown = { ...here, address: 'Resolving start address...' };
  const options = {
    position: { ...here, latitude: -33.81 },
    storage: { easylog_active_trip: runningTrip('a1', { start: { value: 45210, timestamp: '2026-12-24T09:30:00+11:00', location: unknown }, startLocation: unknown }) },
    answer: async (url: URL) => {
      if (url.host !== 'fonts.googleapis.com') await isConnected;
      return longStreet(url);
    }
  };
  return { options, connect };
}

test('a car that is added in the start dialog gets the trip, and everything else stays', async ({ page, open }) => {
  const app = await open({ position: here, answer: longStreet });
  await openStart(page);
  await dialog(page).getByPlaceholder(/Acme/).fill('Smith & Co');
  await dialog(page).getByRole('button', { name: 'Personal' }).click();
  await dialog(page).getByRole('button', { name: 'Add' }).click();
  await dialog(page).getByPlaceholder('e.g. ABC-123').fill('new777');
  await dialog(page).locator('button:has(svg.lucide-check)').click();
  await expect(car(page)).toHaveValue('NEW777');
  await expect(odometer(page)).toHaveValue('0');
  await startTracking(page);
  await expect.poll(() => app.stored('easylog_active_trip')).toMatchObject({ registrationNumber: 'NEW777', clientName: 'Smith & Co', tripType: 'personal', start: { value: 0 } });
});

test('every car has its own odometer, and the next trip is for the car of the last one', async ({ page, open }) => {
  const app = await open({ storage: cars, position: here, answer: longStreet });
  await openStart(page);
  await expect(odometer(page)).toHaveValue('45210');
  await car(page).selectOption('NEW777');
  await expect(odometer(page)).toHaveValue('0');
  await odometer(page).fill('300');
  await startTracking(page);
  await endTrip(page);
  await save(page);
  await page.getByRole('button', { name: 'Start Next Trip' }).click();
  await expect(car(page)).toHaveValue('NEW777');
  await expect(odometer(page)).toHaveValue('300');
  expect((await app.stored('easylog_trips'))[0]).toMatchObject({ registrationNumber: 'NEW777', distance: 0, end: { value: 300 } });
});

test('a gap in the odometer is asked about while the GPS trip is running already', async ({ page, open }) => {
  const app = await open({ position: here, answer: longStreet });
  await openStart(page);
  await odometer(page).fill('45300');
  await startTracking(page);
  await expect(page.getByText('Missed Trip Detected')).toBeVisible();
  expect((await app.stored('easylog_active_trip')).start.value).toBe(45300);
  await page.getByRole('button', { name: 'Log Missed Trip' }).click();
  await page.getByRole('button', { name: 'Save Trip' }).click();
  await expect.poll(async () => (await app.stored('easylog_trips'))[0]).toMatchObject({ start: { value: 45210 }, end: { value: 45300 }, distance: 90 });
  expect((await app.stored('easylog_active_trip')).start.value).toBe(45300);
});

test('a missed trip that the driver logs after the next one lies before that one', async ({ page, open }) => {
  const app = await open({ storage: bluetooth(), position: here, answer: longStreet });
  await openStart(page);
  await odometer(page).fill('45300');
  await startTracking(page);
  await expect(page.getByText('Missed Trip Detected')).toBeVisible();
  const positions = positionsOf(straight(60));
  await page.clock.setFixedTime(positions.at(-1)!.time);
  await app.moveTo(...positions);
  await disconnect(page);
  await wait(page, 36);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Log Missed Trip' }).click();
  await page.getByRole('button', { name: 'Save Trip' }).click();
  await expect.poll(async () => (await app.stored('easylog_trips')).map(({ start, end }: any) => [start.value, end.value])).toEqual([[45210, 45300], [45300, 45303], [45200, 45210]]);
  await openStart(page);
  await expect(odometer(page)).toHaveValue('45303');
});

test('a personal trip stays personal, whatever the suggestion says', async ({ page, open }) => {
  const { answer, give } = suggestion();
  const app = await open({ position: here, answer });
  await openStart(page);
  await dialog(page).getByRole('button', { name: 'Personal' }).click();
  await dialog(page).getByPlaceholder(/Transport to Appointment/).fill('Dentist');
  await startTracking(page);
  await endTrip(page);
  give();
  await expect(page.getByText('AI Suggested Classification')).toBeVisible();
  await save(page);
  await expect.poll(async () => (await app.stored('easylog_trips'))[0]).toMatchObject({ tripType: 'personal', clientName: '', notes: 'Dentist' });
});

test('what the driver enters while the suggestion is on its way stays', async ({ page, open }) => {
  const { answer, give } = suggestion();
  const app = await open({ position: here, answer, storage: { easylog_active_trip: runningTrip('a1') } });
  await endTrip(page);
  await dialog(page).getByPlaceholder('e.g. Acme Corp').fill('Smith & Co');
  give();
  await expect(page.getByText('AI Suggested Classification')).toBeVisible();
  // The empty reason is filled in, as long as the trip is one for work
  await expect(dialog(page).getByPlaceholder(/Client Community Access/)).toHaveValue('Client meeting');
  await dialog(page).getByRole('button', { name: 'Personal' }).click();
  await save(page);
  await expect.poll(async () => (await app.stored('easylog_trips'))[0]).toMatchObject({ tripType: 'personal', clientName: 'Smith & Co', notes: '' });
});

test('the review dialog opens at once on a slow network, and only for its own trip', async ({ page, open }) => {
  const { options, connect } = slowNetwork();
  const app = await open(options);
  await expect(page.getByText('±5m')).toBeVisible();
  await endTrip(page);
  await expect(page.getByText('Looking up the street addresses. You can save already.')).toBeVisible();
  await save(page);
  await page.getByRole('button', { name: 'Start Next Trip' }).click();
  await startTracking(page);
  await expect(page.getByRole('button', { name: /End Trip & Save/ })).toBeVisible();

  connect();
  // The saved trip gets its addresses as soon as they are there
  const addresses = async () => { const [{ startLocation, endLocation }] = await app.stored('easylog_trips'); return [startLocation.address, endLocation.address]; };
  await expect.poll(addresses).toEqual(['338000 Long St, Sydney NSW', '338100 Long St, Sydney NSW']);
  await expect(page.getByText('Trip Completed')).toHaveCount(0);
  expect((await app.stored('easylog_active_trip')).start.value).toBe(45214);
});

test('a review dialog that was left open does not come back on the next trip', async ({ page, context, open }) => {
  const bluetooth = { enabled: true, deviceName: 'Toyota Touch 2', vehicleReg: 'ABC123', defaultTripType: 'work', autoEndTrip: true, disconnectGracePeriodSeconds: 0 };
  const app = await open({ position: here, answer: longStreet, storage: { easylog_bt_config: bluetooth, easylog_active_trip: runningTrip('a1') } });
  await endTrip(page);
  await expect(page.getByText('Trip Completed')).toBeVisible();
  // The automation on the phone ends this trip in another tab, and starts the next one there
  const second = await context.newPage();
  await second.goto('/?action=end_trip');
  await expect.poll(() => app.stored('easylog_active_trip')).toBeNull();
  await second.goto('/?action=start_trip');
  await expect(page.getByRole('button', { name: /End Trip & Save/ })).toBeVisible();
  expect((await app.stored('easylog_active_trip')).id).not.toBe('a1');
  await expect(page.getByText('Trip Completed')).toHaveCount(0);
});

test('an address that arrives does not replace the one that the driver is typing', async ({ page, open }) => {
  const { options, connect } = slowNetwork();
  const app = await open(options);
  await expect(page.getByText('±5m')).toBeVisible();
  await endTrip(page);
  const typed = page.getByPlaceholder('Custom street address or landmark...');
  await dialog(page).getByRole('button', { name: 'Choose' }).last().click();
  await typed.fill('Back gate, 5 Long St');
  connect();
  await expect(page.getByText('338100 Long St, Sydney NSW')).toBeVisible();
  await expect(typed).toHaveValue('Back gate, 5 Long St');
  await page.getByRole('button', { name: 'Set Address' }).click();
  await save(page);
  await expect.poll(async () => (await app.stored('easylog_trips'))[0].endLocation.address).toBe('Back gate, 5 Long St');
});

test('an address that arrives while the driver chooses one shows up there', async ({ page, open }) => {
  const { options, connect } = slowNetwork();
  await open(options);
  await expect(page.getByText('±5m')).toBeVisible();
  await endTrip(page);
  const typed = page.getByPlaceholder('Custom street address or landmark...');
  await dialog(page).getByRole('button', { name: 'Choose' }).last().click();
  await expect(typed).toHaveValue('');
  connect();
  await expect(typed).toHaveValue('338100 Long St, Sydney NSW');
});

test('the end odometer cannot be below the start, and a trip of 0 km can be saved', async ({ page, open }) => {
  const app = await open({ position: here, answer: longStreet, storage: { easylog_active_trip: runningTrip('a1') } });
  await endTrip(page);
  await dialog(page).getByRole('button', { name: 'Adjust' }).click();
  await odometer(page).fill('4521');
  await save(page);
  await expect(page.getByText('End odometer cannot be less than start odometer.')).toBeVisible();
  expect(await app.stored('easylog_trips')).toEqual([trip('t1')]);

  // An empty field stands for the calculated reading
  await odometer(page).fill('');
  await expect(dialog(page).getByText('4.2 km')).toBeVisible();
  await odometer(page).fill('45210');
  await save(page);
  await expect.poll(async () => (await app.stored('easylog_trips'))[0]).toMatchObject({ id: 'a1', distance: 0, end: { value: 45210 } });
});
