import { beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { getStoredBluetoothConfig, getTripTypeForVehicle, getVehicleForBluetoothDevice, renameBluetoothVehicle, STORAGE_KEY_BT_CONFIG, syncWithNativeAndroidBridge } from '../../services/bluetoothService';
import { renameCalibratedVehicle } from '../../services/odometerCalibrationService';
import { useMemoryStorage } from '../support/local-storage';

const mapping = (vehicleReg: string, deviceName: string, defaultTripType: 'work' | 'personal' = 'work') => ({ vehicleReg, deviceName, deviceMacAddress: '', defaultTripType, autoEndTrip: true });
const bluetooth = { enabled: true, ...mapping('ABC123', 'Toyota Touch 2'), vehicleMappings: [mapping('ABC123', 'Toyota Touch 2'), mapping('NEW777', 'Mazda Connect', 'personal')] };
const calibration = (lastCalibrationDate: string) => ({ lastCalibrationDate, lastCalibrationOdo: 45000 });
const dateOf = (reg: string) => JSON.parse(localStorage.getItem(`easylog_calibration_${reg}`) ?? 'null')?.lastCalibrationDate;

beforeEach(() => useMemoryStorage({
  [STORAGE_KEY_BT_CONFIG]: bluetooth,
  easylog_calibration_ABC123: calibration('2026-12-01'),
  easylog_calibration_NEW777: calibration('2026-11-01')
}));

describe('a car gets another plate', () => {
  test('its Bluetooth device and its calibration date go with it', () => {
    renameBluetoothVehicle('ABC123', 'XYZ789');
    renameCalibratedVehicle('ABC123', 'XYZ789');
    const { vehicleReg, deviceName, vehicleMappings } = getStoredBluetoothConfig();
    assert.deepEqual([vehicleReg, deviceName], ['XYZ789', 'Toyota Touch 2']);
    assert.deepEqual(vehicleMappings!.map((entry) => [entry.vehicleReg, entry.deviceName]), [['XYZ789', 'Toyota Touch 2'], ['NEW777', 'Mazda Connect']]);
    assert.deepEqual([dateOf('XYZ789'), dateOf('ABC123')], ['2026-12-01', undefined]);
  });

  test('of two calibration dates the later one counts', () => {
    renameCalibratedVehicle('NEW777', 'ABC123');
    assert.deepEqual([dateOf('ABC123'), dateOf('NEW777')], ['2026-12-01', undefined]);
    renameCalibratedVehicle('ABC123', 'NEW777');
    assert.equal(dateOf('NEW777'), '2026-12-01');
  });

  test('a car without a device leaves the Bluetooth settings alone', () => {
    useMemoryStorage();
    renameBluetoothVehicle('OTHER1', 'XYZ789');
    renameCalibratedVehicle('OTHER1', 'XYZ789');
    assert.equal(localStorage.length, 0);
  });
});

test('every car has its own type for its trips', () => {
  const config = getStoredBluetoothConfig();
  assert.deepEqual(['new777', 'ABC123', 'OTHER1'].map((car) => getTripTypeForVehicle(car, config)), ['personal', 'work', 'work']);
});

describe('the car of a Bluetooth device', () => {
  const carOf = (name?: string, address?: string) => getVehicleForBluetoothDevice(name, getStoredBluetoothConfig(), address)?.vehicleReg;

  test('is found by the address, by the name and by a part of the name', () => {
    useMemoryStorage({ [STORAGE_KEY_BT_CONFIG]: { ...bluetooth, vehicleMappings: [mapping('ABC123', 'Toyota Touch 2'), { ...mapping('NEW777', 'Mazda Connect'), deviceMacAddress: '00:1A:7D:55:22:99' }] } });
    assert.deepEqual([carOf('Any name', '00:1a:7d:55:22:99'), carOf('mazda connect'), carOf('Mazda Connect (hands-free)'), carOf('Toyota')], ['NEW777', 'NEW777', 'NEW777', 'ABC123']);
  });

  test('is none for headphones, for a name that is too short to tell, and while no car has a device', () => {
    assert.deepEqual([carOf('WH-1000XM5', '00:11:22:33:44:77'), carOf('T'), carOf()], [undefined, undefined, undefined]);
    useMemoryStorage();
    assert.equal(carOf('WH-1000XM5'), undefined);
  });

  test('is still found in the settings of an older version, which only knew one car', () => {
    for (const vehicleMappings of [undefined, []]) {
      useMemoryStorage({ [STORAGE_KEY_BT_CONFIG]: { ...bluetooth, vehicleMappings } });
      assert.equal(carOf('Toyota Touch 2'), 'ABC123');
    }
  });
});

describe('the Android app', () => {
  /** What the web app tells an Android app that has these functions. */
  const told = (functions: string[], passengerMode = false) => {
    const calls: unknown[][] = [];
    const bridge = Object.fromEntries(functions.map((name) => [name, (...values: unknown[]) => calls.push([name, ...values])]));
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { AndroidBridge: bridge } });
    try {
      syncWithNativeAndroidBridge(getStoredBluetoothConfig(), passengerMode);
    } finally {
      Reflect.deleteProperty(globalThis, 'window');
    }
    return calls;
  };

  test('learns every car with its device, after the settings that an older one knows', () => {
    const cars = [{ name: 'Toyota Touch 2', macAddress: '', vehicleReg: 'ABC123' }, { name: 'Mazda Connect', macAddress: '', vehicleReg: 'NEW777' }];
    assert.deepEqual(told(['syncPreferences', 'syncCars']), [['syncPreferences', 'Toyota Touch 2', 'ABC123', false], ['syncCars', JSON.stringify(cars)]]);
    assert.deepEqual(told(['syncPreferences'], true), [['syncPreferences', 'Toyota Touch 2', 'ABC123', true]]);
  });

  test('records nothing while no car has a device: an older one would record with every device', () => {
    useMemoryStorage({ [STORAGE_KEY_BT_CONFIG]: { ...bluetooth, deviceName: '', vehicleMappings: [mapping('ABC123', '')] } });
    assert.deepEqual(told(['syncPreferences', 'syncCars']), [['syncPreferences', '', '', true], ['syncCars', '[]']]);
  });
});
