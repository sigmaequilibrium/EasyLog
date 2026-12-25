import type { Page } from '@playwright/test';
import { dialog, expect, summary, test, trip } from './app';

const home = { latitude: -33.9, longitude: 151.1, address: '14 King St, Rockdale NSW 2216' };
const storage = {
  easylog_home_work_config: { home: { name: 'Home', ...home, radiusMeters: 250 }, autoDetectHomeAsPersonal: true, autoDetectWorkAsBusiness: true, itinerantWorkerMode: false }
};
const pending = (id: string, changes = {}) => trip(id, { verificationStatus: 'pending', ...changes });

/** The parts of the nth card in the review queue. */
const card = (page: Page, n: number) => ({
  personal: dialog(page).getByRole('button', { name: 'Personal' }).nth(n),
  reason: dialog(page).getByPlaceholder(/Client consultation/).nth(n),
  client: dialog(page).getByPlaceholder(/Acme Corp/).nth(n),
  button: (name: string) => dialog(page).getByRole('button', { name, exact: true }).nth(n)
});
const openQueue = (page: Page) => page.getByRole('button', { name: /Review & Commit/ }).click();

test('Commit All saves every card as it is shown', async ({ page, open }) => {
  const app = await open({ trips: [pending('p1'), pending('p2'), pending('p3', { startLocation: home })], storage });
  await openQueue(page);
  await card(page, 0).personal.click();
  await card(page, 0).reason.fill('Dentist appointment');
  await card(page, 1).client.fill('Bunnings');
  await expect(page.getByText('1 Work, 2 Personal')).toBeVisible();
  await page.getByRole('button', { name: 'Commit All (3)' }).click();

  await expect(summary(page, 'Work Km')).toHaveText('10');
  expect(await app.stored('easylog_trips')).toMatchObject([
    { id: 'p1', tripType: 'personal', notes: 'Dentist appointment', verificationStatus: 'verified' },
    { id: 'p2', tripType: 'work', clientName: 'Bunnings', verificationStatus: 'verified' },
    { id: 'p3', tripType: 'personal', verificationStatus: 'verified' }
  ]);
});

test('typing a client does not turn a trip from home into work', async ({ page, open }) => {
  const app = await open({ trips: [pending('p1', { startLocation: home })], storage });
  await openQueue(page);
  await expect(page.getByText('0 Work, 1 Personal')).toBeVisible();
  await card(page, 0).client.fill('N');
  await expect(page.getByText('0 Work, 1 Personal')).toBeVisible();
  await card(page, 0).button('Verify & Commit').click();
  await expect.poll(() => app.stored('easylog_trips')).toMatchObject([{ tripType: 'personal', clientName: 'N', verificationStatus: 'verified' }]);
});

test('the map and the editor start from what the card shows', async ({ page, open }) => {
  const app = await open({ trips: [pending('p1')], storage });
  await openQueue(page);
  await card(page, 0).reason.fill('Quote for the roof');
  await card(page, 0).button('Map').click();
  const map = page.locator('div.fixed.inset-0').filter({ hasText: 'Trip Route Map' });
  await map.getByRole('button', { name: 'Personal', exact: true }).click();
  await map.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('0 Work, 1 Personal')).toBeVisible();

  await card(page, 0).client.fill('Smith');
  await card(page, 0).button('Full Edit').click();
  await page.getByRole('button', { name: 'Save Trip' }).click();
  await expect.poll(() => app.stored('easylog_trips')).toMatchObject([{ tripType: 'personal', clientName: 'Smith', notes: 'Quote for the roof', distance: 10 }]);
});

test('the map shows the type of a card that the driver has not touched', async ({ page, open }) => {
  await open({ trips: [pending('p1', { startLocation: home })], storage });
  await openQueue(page);
  await expect(page.getByText('0 Work, 1 Personal')).toBeVisible();
  await card(page, 0).button('Map').click();
  await expect(page.getByRole('heading', { name: 'Trip Route Map' }).locator('xpath=following-sibling::span')).toHaveText('personal');
});
