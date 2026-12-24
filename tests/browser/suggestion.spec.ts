import { dialog, expect, test, trip } from './app';

const answer = (url: URL) =>
  url.pathname === '/api/predict-trip-tag'
    ? {
        success: true,
        prediction: {
          predictedTripType: 'personal',
          confidence: 85,
          predictedClient: 'Client',
          predictedCategory: 'Client Visit',
          predictedReason: 'Client meeting',
          tags: [],
          explanation: 'Suggested by the test.'
        }
      }
    : undefined;

const written = trip('t1', { clientName: 'Smith Family', notes: 'Quote for 14 King St roof repair' });

for (const [label, before, clientName, notes] of [
  ['keeps the client and notes that the driver wrote', written, 'Smith Family', 'Quote for 14 King St roof repair'],
  ['fills an empty client and empty notes', trip('t1'), 'Client', 'Client meeting']
] as const) {
  test(`a suggestion applied on the map ${label}`, async ({ page, open }) => {
    const app = await open({ trips: [before], answer });
    await page.getByTitle('View Route Map & AI Tags').click();
    await page.getByRole('button', { name: /Apply/ }).click();
    await expect.poll(async () => (await app.stored('easylog_trips'))[0]).toMatchObject({ tripType: 'personal', clientName, notes });
    // The message is in front of the map
    await page.getByText(/^Applied AI Tagging/).click({ trial: true });
  });

  test(`a suggestion applied in the editor ${label}`, async ({ page, open }) => {
    const app = await open({ trips: [before], answer });
    await page.getByTitle('Edit Trip').click();
    await page.getByRole('button', { name: 'Predict Tags' }).click();
    await dialog(page).getByRole('button', { name: /Apply/ }).click();
    await page.getByRole('button', { name: 'Save Trip' }).click();
    await expect.poll(async () => (await app.stored('easylog_trips'))[0]).toMatchObject({ tripType: 'personal', clientName, notes });
  });
}
