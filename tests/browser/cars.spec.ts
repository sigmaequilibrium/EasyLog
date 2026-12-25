import type { Page } from '@playwright/test';
import { dialog, expect, question, test, trip } from './app';

const toyota = { vehicleReg: 'ABC123', deviceName: 'Toyota Touch 2', deviceMacAddress: '00:1A:7D:55:22:99', defaultTripType: 'work', autoEndTrip: true };
const storage = {
  easylog_vehicles: ['ABC123', 'OLD001', 'SPARE1'],
  easylog_bt_config: { enabled: true, ...toyota, vehicleMappings: [toyota] },
  easylog_calibration_ABC123: { vehicleReg: 'ABC123', lastCalibrationDate: '2026-12-20T00:00:00.000Z', lastCalibrationOdo: 45210 }
};
const old = trip('old', { registrationNumber: 'OLD001', start: { value: 500, timestamp: '2026-12-01T09:00:00+11:00' }, end: { value: 510, timestamp: '2026-12-01T09:20:00+11:00' } });

const openCars = async (page: Page) => {
  await page.getByTitle('Settings', { exact: true }).click();
  await dialog(page).getByRole('button', { name: /1\. Cars/ }).click();
};
const carAt = (page: Page, title: string, index: number) => dialog(page).getByTitle(title).nth(index);

async function rename(page: Page, index: number, to: string) {
  await carAt(page, 'Edit Registration', index).click();
  const field = dialog(page).locator('div:has(> button[title="Save"]) > input');
  await field.fill(to);
  await field.press('Enter');
}

test('a car with trips cannot be removed, and the app says so', async ({ page, open }) => {
  const app = await open({ trips: [trip('t1'), old], storage });
  await openCars(page);
  await carAt(page, 'Remove Vehicle', 1).click();
  await expect(page.getByText('OLD001 has 1 trip in your logbook, so it cannot be removed.')).toBeVisible();
  expect(await app.stored('easylog_vehicles')).toEqual(['ABC123', 'OLD001', 'SPARE1']);
  await carAt(page, 'Remove Vehicle', 2).click();
  await expect.poll(() => app.stored('easylog_vehicles')).toEqual(['ABC123', 'OLD001']);
});

test('a car with a new plate keeps its trips, its Bluetooth device and its calibration date', async ({ page, open }) => {
  const app = await open({ trips: [trip('t1'), old], storage });
  await openCars(page);
  await rename(page, 0, 'xyz789 '); // the keyboard of a phone adds the space
  await expect.poll(() => app.stored('easylog_vehicles')).toEqual(['OLD001', 'SPARE1', 'XYZ789']);
  expect((await app.stored('easylog_trips')).map((t: any) => t.registrationNumber)).toEqual(['XYZ789', 'OLD001']);
  expect((await app.stored('easylog_calibration_XYZ789')).lastCalibrationOdo).toBe(45210);
  expect(await app.stored('easylog_calibration_ABC123')).toBeNull();

  await dialog(page).getByRole('button', { name: 'Done' }).click();
  await page.evaluate(({ deviceName: device, deviceMacAddress: macAddress }) => window.dispatchEvent(new CustomEvent('android_bluetooth_connected', { detail: { device, macAddress } })), toyota);
  await expect.poll(() => app.stored('easylog_active_trip')).toMatchObject({ registrationNumber: 'XYZ789', start: { value: 45210 } });
  expect(await app.stored('easylog_vehicles')).toEqual(['OLD001', 'SPARE1', 'XYZ789']);
});

test('putting two cars with trips together asks first, and keeps a snapshot', async ({ page, open }) => {
  const app = await open({ trips: [trip('t1'), old], storage });
  const plates = async () => (await app.stored('easylog_trips')).map((t: any) => t.registrationNumber);
  await openCars(page);
  await rename(page, 1, 'ABC123');
  await expect(question(page)).toContainText('Put OLD001 and ABC123 together?');
  await question(page).getByRole('button', { name: 'Cancel' }).click();
  expect(await plates()).toEqual(['ABC123', 'OLD001']);

  await rename(page, 1, 'ABC123');
  await question(page).getByRole('button', { name: 'Put them together' }).click();
  await expect.poll(plates).toEqual(['ABC123', 'ABC123']);
  expect(await app.stored('easylog_vehicles')).toEqual(['ABC123', 'SPARE1']);
  expect((await app.stored('easylog_backups'))[0].data.map((t: any) => t.registrationNumber)).toEqual(['ABC123', 'OLD001']);
});

test('a second car in the Bluetooth settings gets its own device', async ({ page, open }) => {
  const app = await open({ storage: { ...storage, easylog_vehicles: ['ABC123'] } });
  await page.getByRole('button', { name: /Configure Car Bluetooth/ }).click();
  await dialog(page).getByPlaceholder(/Enter Rego/).fill('new777');
  await dialog(page).getByPlaceholder(/Enter Rego/).press('Enter');
  await expect(page.getByText(/Vehicle "NEW777" added/)).toBeVisible();
  await dialog(page).getByPlaceholder(/Mazda Connect/).fill('Mazda Connect');
  await dialog(page).getByRole('button', { name: 'Allocate Custom Device to NEW777' }).click();
  await dialog(page).getByRole('button', { name: /Save & Apply All/ }).click();
  const devices = async () => (await app.stored('easylog_bt_config')).vehicleMappings.map((entry: any) => [entry.vehicleReg, entry.deviceName]);
  await expect.poll(devices).toEqual([['ABC123', 'Toyota Touch 2'], ['NEW777', 'Mazda Connect']]);
});

test('a new plate in the start form counts without a tap on its check mark, with the odometer of that car', async ({ page, open }) => {
  const app = await open({ trips: [trip('t1'), old], storage: { easylog_vehicles: ['ABC123'] } });
  await page.getByRole('button', { name: /Start GPS Trip/ }).click();
  const [plate, odometer] = [dialog(page).getByPlaceholder('e.g. ABC-123'), dialog(page).locator('input[type="number"]')];
  await expect(odometer).toHaveValue('45210');
  await dialog(page).getByRole('button', { name: 'Add', exact: true }).click();
  await plate.fill('old001');
  await expect(odometer).toHaveValue('510');
  await plate.fill('new 456');
  await expect(odometer).toHaveValue('0');
  await odometer.fill('1000');
  await page.getByRole('button', { name: 'Start Live GPS Tracking' }).click();
  await expect.poll(() => app.stored('easylog_active_trip')).toMatchObject({ registrationNumber: 'NEW 456', start: { value: 1000 } });
  expect(await app.stored('easylog_vehicles')).toEqual(['ABC123', 'NEW 456', 'OLD001']);
});

for (const [name, openForm] of [
  ['editor', (page: Page) => page.getByRole('button', { name: 'Add Trip' }).click()],
  ['calibration window', (page: Page) => page.getByTitle(/calibrat/i).first().click()]
] as const) {
  test(`a car that Bluetooth adds meanwhile does not empty the ${name}`, async ({ page, open }) => {
    const app = await open({ storage });
    await openForm(page);
    const reading = dialog(page).locator('input[type="number"]').first();
    await reading.fill('45300');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('android_bluetooth_connected', { detail: { vehicle: 'NEW777' } })));
    await expect.poll(() => app.stored('easylog_vehicles')).toContain('NEW777');
    await expect(page.getByText(/Auto-tracking started for NEW777/)).toBeVisible();
    await expect(reading).toHaveValue('45300');
  });
}
