import type { Page } from '@playwright/test';
import { dialog, expect, question, runningTrip, summary, test, trip } from './app';

const trips = [
  trip('t2', { start: { value: 45300, timestamp: '2026-12-21T09:00:00+11:00' }, end: { value: 45312, timestamp: '2026-12-21T09:20:00+11:00' }, distance: 12.3 }),
  trip('t1', { end: { value: 45300, timestamp: '2026-12-20T10:20:00+11:00' }, distance: 100 })
];

const chooseUnit = async (page: Page, unit: RegExp) => {
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: unit }).click();
};
const answer = async (page: Page, choice: RegExp | string) => {
  await question(page).getByRole('button', { name: choice }).click();
  await page.getByRole('button', { name: 'Done' }).click();
};
const numbers = (stored: typeof trips) => stored.map(({ start, end, distance }) => [start.value, end!.value, distance]);

test('switching to miles can convert the saved trips, and back again', async ({ page, open }) => {
  const app = await open({ trips });
  await chooseUnit(page, /Imperial/);
  await expect(question(page)).toContainText('Your logbook has 2 trips');
  await answer(page, /^Convert the numbers/);
  await expect(summary(page, 'Total Mi')).toHaveText('69.7');
  expect(numbers(await app.stored('easylog_trips'))).toEqual([[28148.115, 28155.571, 7.643], [28085.978, 28148.115, 62.137]]);
  const [snapshot] = await app.stored('easylog_backups');
  expect([snapshot.unit, numbers(snapshot.data)]).toEqual(['km', numbers(trips)]);

  await chooseUnit(page, /Metric/);
  await answer(page, /^Convert the numbers/);
  await expect(summary(page, 'Total Km')).toHaveText('112.3');
  const back = numbers(await app.stored('easylog_trips'));
  numbers(trips).flat().forEach((number, i) => expect(Math.abs(back.flat()[i]! - number!)).toBeLessThan(0.1));
});

test('a running trip is converted as well', async ({ page, open }) => {
  await open({ storage: { easylog_active_trip: runningTrip('a1') } });
  await chooseUnit(page, /Imperial/);
  await answer(page, /^Convert the numbers/);
  await expect(page.getByText('Start Odo: 28,092.2 mi')).toBeVisible();
  await page.getByRole('button', { name: /End Trip & Save/ }).click();
  await page.getByRole('button', { name: 'Adjust' }).click();
  await page.locator('input[type="number"]').fill('28100');
  await expect(page.getByText('7.8 mi')).toBeVisible();
});

for (const [name, changes] of [['GPS', { distance: 0.3 }], ['camera', { trackingMode: undefined, distance: undefined }]] as const) {
  test(`a short ${name} trip can be saved after its start was converted to miles`, async ({ page, open }) => {
    const app = await open({ storage: { easylog_active_trip: runningTrip('a1', { ...changes, start: { ...runningTrip('a1').start, value: 45202 } }) } });
    await chooseUnit(page, /Imperial/);
    await answer(page, /^Convert the numbers/);
    await page.getByRole('button', { name: /^End Trip/ }).first().click();
    if (name === 'GPS') {
      await expect(page.getByText('28,087.2', { exact: true })).toHaveCount(2);
      await page.getByRole('button', { name: 'Save to Logbook' }).click();
    } else {
      // The dashboard has no decimals
      await page.getByRole('button', { name: /Enter Odometer Reading Manually/ }).click();
      await page.locator('input[type="number"]').first().fill('28087');
      await page.getByRole('button', { name: /Confirm Reading/ }).click();
    }
    const saved = async () => (await app.stored('easylog_trips')).find(({ id }: { id: string }) => id === 'a1');
    await expect.poll(saved).toMatchObject({ start: { value: 28087.221 }, end: { value: 28087.221 }, distance: name === 'GPS' ? 0.2 : 0 });
  });
}

test('the note of a calibration has the unit of the logbook', async ({ page, open }) => {
  const app = await open({ storage: { easylog_unit: 'mi', easylog_vehicles: ['ABC123', 'NEW777'] } });
  for (const [car, reading] of [['ABC123', '45220'], ['NEW777', '5000']]) {
    await page.getByTitle(/calibrat/i).first().click();
    await dialog(page).getByRole('combobox').selectOption(car);
    await dialog(page).locator('input[type="number"]').fill(reading);
    await page.getByRole('button', { name: /Confirm Calibration/ }).click();
    await page.reload(); // closes the message in front of the button
  }
  const [first, second] = await app.stored('easylog_trips');
  expect(first.notes).toContain('Starting at 5,000 mi (');
  expect(second.notes).toContain('aligned +10 mi vs');
});

test('switching to miles can keep the numbers', async ({ page, open }) => {
  const app = await open({ trips });
  await chooseUnit(page, /Imperial/);
  await answer(page, /^Keep the numbers/);
  await expect(summary(page, 'Total Mi')).toHaveText('112.3');
  expect(await app.stored('easylog_trips')).toEqual(trips);
});

test('switching to miles can be called off', async ({ page, open }) => {
  const app = await open({ trips });
  await chooseUnit(page, /Imperial/);
  await answer(page, 'Cancel');
  await expect(summary(page, 'Total Km')).toHaveText('112.3');
  expect(await app.stored('easylog_trips')).toEqual(trips);
});
