import type { Page } from '@playwright/test';
import { dialog, expect, runningTrip, test, trip } from './app';

const camera = { easylog_tracking_mode: 'camera' };
const photo = {
  name: 'dashboard.png',
  mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
};

const startTrip = (page: Page) => page.getByRole('button', { name: /^Start (New )?Trip/ }).first().click();
const reading = (page: Page) => dialog(page).locator('input[type="number"]').first();

/** The AI reads every photo as 45270, once the test calls "read". */
function slowReading() {
  let read!: () => void;
  const isRead = new Promise<void>((resolve) => { read = resolve; });
  const answer = async (url: URL) => {
    if (url.pathname !== '/api/analyze-odometer') return undefined;
    await isRead;
    return { success: true, mileage: 45270, confidence: 'high' };
  };
  return { answer, read };
}

test.describe('a camera that takes a while to open', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const devices = navigator.mediaDevices;
      const open = devices.getUserMedia.bind(devices);
      const slow = ((window as any).testCamera = { waiting: [] as (() => void)[], tracks: [] as MediaStreamTrack[] });
      devices.getUserMedia = async (wish) => {
        await new Promise<void>((resolve) => slow.waiting.push(resolve));
        const stream = await open(wish);
        slow.tracks.push(...stream.getTracks());
        return stream;
      };
    });
  });

  const cameraIsAskedFor = (page: Page) => expect.poll(() => page.evaluate(() => (window as any).testCamera.waiting.length)).toBeGreaterThan(0);
  const letCameraOpen = (page: Page) => page.evaluate(() => (window as any).testCamera.waiting.forEach((go: () => void) => go()));
  const cameraStates = (page: Page) => expect.poll(() => page.evaluate(() => (window as any).testCamera.tracks.map((track: MediaStreamTrack) => track.readyState)));

  test('works when the scanner is still open, and goes off with it', async ({ page, open }) => {
    await open({ storage: camera });
    await startTrip(page);
    await cameraIsAskedFor(page);
    await letCameraOpen(page);
    await cameraStates(page).toEqual(['live']);
    await dialog(page).locator('button:has(svg.lucide-x)').first().click();
    await cameraStates(page).toEqual(['ended']);
  });

  test('goes off again when the scanner was closed meanwhile', async ({ page, open }) => {
    await open({ storage: camera });
    await startTrip(page);
    await cameraIsAskedFor(page);
    await dialog(page).locator('button:has(svg.lucide-x)').first().click();
    await letCameraOpen(page);
    await cameraStates(page).toEqual(['ended']);
  });

  test('goes off again when the driver chose to type the reading', async ({ page, open }) => {
    await open({ storage: camera });
    await startTrip(page);
    await cameraIsAskedFor(page);
    await page.getByRole('button', { name: /Enter Odometer Reading Manually/ }).click();
    await letCameraOpen(page);
    await cameraStates(page).toEqual(['ended']);
    await expect(reading(page)).toBeVisible();
  });
});

test('the reading from the photo fills the empty field', async ({ page, open }) => {
  const { answer, read } = slowReading();
  await open({ storage: camera, answer });
  await startTrip(page);
  await page.locator('#scanner-gallery-input').setInputFiles(photo);
  read();
  await expect(reading(page)).toHaveValue('45270');
  await expect(page.getByText('AI auto-detected from dashboard photo')).toBeVisible();
});

test('the reading from the photo does not replace what the driver typed', async ({ page, open }) => {
  const { answer, read } = slowReading();
  await open({ storage: camera, answer });
  await startTrip(page);
  await page.locator('#scanner-gallery-input').setInputFiles(photo);
  await reading(page).fill('45210');
  read();
  await expect(page.getByText('The AI read 45,270 km from the photo. Your own entry stays.')).toBeVisible();
  await expect(reading(page)).toHaveValue('45210');
});

test('the calibration screen keeps the typed reading too', async ({ page, open }) => {
  const { answer, read } = slowReading();
  await open({ answer });
  await page.getByTitle(/calibrat/i).first().click();
  await reading(page).fill('45300');
  await dialog(page).locator('#calib-gallery-input').setInputFiles(photo);
  read();
  await expect(page.getByText('The AI read 45,270 km from the photo. Your own entry stays.')).toBeVisible();
  await expect(reading(page)).toHaveValue('45300');
});

test('a typed reading with a decimal starts the trip at that reading', async ({ page, open }) => {
  const app = await open({ storage: camera, trips: [trip('t1')] });
  await startTrip(page);
  await page.getByRole('button', { name: /Enter Odometer Reading Manually/ }).click();
  await reading(page).fill('45210.5');
  await page.getByRole('button', { name: /Confirm Reading/ }).click();
  await expect.poll(async () => (await app.stored('easylog_active_trip'))?.start.value).toBe(45210);
  await expect(page.getByText(/missed trip/i)).toHaveCount(0);
});

test('a car that is added at the end of a trip gets the trip, and what the driver typed stays', async ({ page, open }) => {
  const app = await open({ storage: { ...camera, easylog_active_trip: runningTrip('a1', { trackingMode: 'camera' }) } });
  await page.getByRole('button', { name: /End Trip/ }).first().click();
  await page.getByRole('button', { name: /Enter Odometer Reading Manually/ }).click();
  await reading(page).fill('45225');
  await dialog(page).getByPlaceholder('Enter client name...').fill('Smith & Co');
  await dialog(page).getByRole('combobox').selectOption('__NEW__');
  await dialog(page).getByPlaceholder('Enter Registration').fill('new777');
  await dialog(page).locator('button:has(svg.lucide-check)').first().click();
  await expect(dialog(page).getByRole('combobox')).toHaveValue('NEW777');
  await page.getByRole('button', { name: /Confirm Reading/ }).click();
  await expect.poll(async () => (await app.stored('easylog_trips'))[0]).toMatchObject({ id: 'a1', registrationNumber: 'NEW777', clientName: 'Smith & Co', distance: 15 });
});
