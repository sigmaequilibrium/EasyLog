import { beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { getStoredBluetoothConfig, getTripTypeForVehicle, renameBluetoothVehicle, STORAGE_KEY_BT_CONFIG } from '../../services/bluetoothService';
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
