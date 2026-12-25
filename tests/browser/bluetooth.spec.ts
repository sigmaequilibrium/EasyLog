import { readdir, readFile } from 'node:fs/promises';
import { cutOff, dialog, expect, test } from './app';

for (const [name, tab] of [['Tasker', /Tasker/], ['iPhone', /iPhone/], ['Samsung', /Samsung/]] as const) {
  test(`the ${name} guide has a link for the start and one for the end of a drive`, async ({ page, open }) => {
    await open();
    await page.getByRole('button', { name: /Configure Car Bluetooth/ }).click();
    await dialog(page).getByRole('button', { name: tab }).first().click();
    const links = await dialog(page).locator('input[readonly]').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value));
    expect(links.filter((link) => link.includes('action=start_trip'))).toHaveLength(1);
    expect(links.filter((link) => link.includes('action=end_trip'))).toHaveLength(1);
  });
}

for (const width of [320, 360, 390]) {
  test(`the Bluetooth screen can be read at ${width} px`, async ({ page, open }) => {
    const mazda = { name: 'MAZDA CONNECT 2024', macAddress: '28:56:C1:0A:9B:77' };
    const toyota = { name: 'Toyota Touch 2', macAddress: '00:1A:7D:55:22:99', source: 'saved_history' };
    const mapping = { vehicleReg: 'ABC123', deviceName: toyota.name, deviceMacAddress: toyota.macAddress, defaultTripType: 'work', autoEndTrip: true };
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript((device) => {
      (window as any).AndroidBridge = { getPairedDevices: () => JSON.stringify([device]) };
    }, mazda);
    await open({ storage: { easylog_paired_bt_devices: [toyota], easylog_bt_config: { enabled: true, ...mapping, vehicleMappings: [mapping] } } });
    await page.getByRole('button', { name: /Configure Car Bluetooth/ }).click();

    for (const text of [mazda.name, `MAC: ${mazda.macAddress}`, 'Saved in Phone Bluetooth', toyota.name, `MAC: ${toyota.macAddress}`, 'Saved Device', 'Allocated to ABC123']) {
      const label = dialog(page).getByText(text).last();
      await expect(label, text).toBeVisible();
      expect(await cutOff(label), text).toBe(0);
    }

    await dialog(page).getByRole('button', { name: /Native/ }).first().click();
    // Every file of the folder is there. The Android app cannot be built without one of them.
    for (const file of (await readdir('android_native')).filter(name => name !== 'README.md')) {
      const button = dialog(page).getByRole('button', { name: file.replace('EasyLogTracking', 'Tracking') });
      expect(await cutOff(button), file).toBe(0);
      await button.click();
      expect(await dialog(page).locator('pre').textContent(), file).toBe(await readFile(`android_native/${file}`, 'utf8'));
    }
  });
}
