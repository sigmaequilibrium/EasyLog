import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_HOME_WORK_CONFIG } from '../../services/locationConfigService';
import { addNativeDrives, type NativeDrive } from '../../services/nativeTrips';
import type { Trip } from '../../types';
import { runningTrip, trip } from '../support/trip';

const at = (time: string) => `2026-12-24T${time}+11:00`;
const fallback = { vehicle: 'ABC123', tripTypeOf: () => 'work' as const, homeWork: DEFAULT_HOME_WORK_CONFIG };

/** What Android reports after an 18.4 km drive from 9:30 to 10:00. */
const drive = (changes: Partial<NativeDrive> = {}): NativeDrive => ({
  vehicleReg: 'ABC123',
  distanceKm: 18.4,
  startTime: at('09:30:00'),
  endTime: at('10:00:00'),
  startLat: -33.8688,
  startLon: 151.2093,
  startAddress: '1 Start St, Sydney',
  endLat: -33.8,
  endLon: 151.1,
  endAddress: '2 End St, Ryde',
  tripType: 'work',
  ...changes
});

/** The same drive as the open app has saved it, some seconds later on both sides. */
const saved = (changes: Partial<Trip> = {}): Trip =>
  trip('own', {
    start: { value: 45210, timestamp: at('09:30:05') },
    end: { value: 45228, timestamp: at('10:00:40') },
    distance: 18.4,
    ...changes
  });

const sum = (trips: Trip[]) => Math.round(trips.reduce((total, { distance }) => total + (distance || 0), 0) * 10) / 10;
const logged = trip('t1'); // ends at 45210

test('a drive while the app was closed becomes one trip', () => {
  const { trips, added } = addNativeDrives({ trips: [logged], activeTrip: null, unit: 'km' }, [drive()], fallback);
  assert.equal(trips.length, 2);
  assert.equal(added.length, 1);
  assert.deepEqual(
    [added[0].distance, added[0].start.value, added[0].end!.value, added[0].verificationStatus, added[0].endLocation!.address],
    [18.4, 45210, 45228, 'pending', '2 End St, Ryde']
  );
});

test('a drive that the app has already saved is not added again', () => {
  const { trips, added } = addNativeDrives({ trips: [saved(), logged], activeTrip: null, unit: 'km' }, [drive()], fallback);
  assert.equal(added.length, 0);
  assert.equal(trips.length, 2);
});

test('a drive that the app still shows as running ends, and keeps what the driver entered', () => {
  const running = runningTrip('own', { start: { value: 45210, timestamp: at('09:30:05') }, distance: 7, tripType: 'personal', notes: 'Dentist' });
  const { trips, activeTrip, added } = addNativeDrives({ trips: [logged], activeTrip: running, unit: 'km' }, [drive()], fallback);
  assert.equal(activeTrip, null);
  assert.equal(trips.length, 2);
  assert.deepEqual([added[0].id, added[0].distance, added[0].tripType, added[0].notes], ['own', 18.4, 'personal', 'Dentist']);
});

test('a trip that the driver started by hand before the car connected is the same drive', () => {
  const start = { value: 45210, timestamp: at('09:21:00') };
  const byHand = saved({ triggerSource: undefined, start, carConnectedAt: at('09:30:04') });
  assert.equal(addNativeDrives({ trips: [byHand, logged], activeTrip: null, unit: 'km' }, [drive()], fallback).added.length, 0);
  // Without the car, it was another drive
  const other = saved({ triggerSource: undefined, start, end: { value: 45215, timestamp: at('09:29:00') }, distance: 5 });
  assert.equal(addNativeDrives({ trips: [other, logged], activeTrip: null, unit: 'km' }, [drive()], fallback).added[0].distance, 18.4);
});

test('a drive that an older version left running ends, because it is in the logbook', () => {
  const fromAndroid = trip('n1', { triggerSource: 'bluetooth', start: { value: 45210, timestamp: at('09:30:00') }, end: { value: 45228, timestamp: at('10:00:00') } });
  const runningAfter = (time: string, changes: Partial<Trip> = {}) => {
    const running = runningTrip('a1', { triggerSource: 'bluetooth', start: { value: 45210, timestamp: at(time) }, ...changes });
    const { trips, activeTrip } = addNativeDrives({ trips: [fromAndroid, logged], activeTrip: running, unit: 'km' }, [], fallback);
    assert.deepEqual(trips, [fromAndroid, logged]);
    return activeTrip?.id;
  };
  assert.equal(runningAfter('09:30:03'), undefined);
  assert.equal(runningAfter('09:45:00'), undefined);
  // The next drive, a trip that was started by hand and another car go on
  assert.equal(runningAfter('10:00:40'), 'a1');
  assert.equal(runningAfter('09:30:03', { triggerSource: undefined }), 'a1');
  assert.equal(runningAfter('09:30:03', { registrationNumber: 'XYZ789' }), 'a1');
});

test('only the rest of a drive is added when the app saved a first part of it', () => {
  const firstPart = saved({ end: { value: 45217, timestamp: at('09:40:00') }, distance: 7 });
  const { trips, added } = addNativeDrives({ trips: [firstPart, logged], activeTrip: null, unit: 'km' }, [drive()], fallback);
  assert.equal(added.length, 1);
  assert.equal(added[0].distance, 11.4);
  assert.equal(added[0].start.value, 45217);
  assert.equal(sum(trips), 18.4 + 10);
});

test('the other trips stay as they are', () => {
  const camera = trip('camera', { trackingMode: undefined, start: { value: 45210, timestamp: at('09:30:05') }, end: { value: 45228, timestamp: at('10:00:00') }, distance: 18 });
  const earlier = saved({ id: 'earlier', start: { value: 45210, timestamp: at('07:00:00') }, end: { value: 45228, timestamp: at('07:30:00') } });
  const { trips } = addNativeDrives({ trips: [camera, earlier, logged], activeTrip: null, unit: 'km' }, [drive()], fallback);
  assert.deepEqual(trips.slice(1), [camera, earlier, logged]);
});

test('two drives become two trips with one odometer after the other', () => {
  const second = drive({ distanceKm: 5, startTime: at('11:00:00'), endTime: at('11:10:00') });
  const { added } = addNativeDrives({ trips: [logged], activeTrip: null, unit: 'km' }, [drive(), second], fallback);
  assert.deepEqual(added.map(({ start, end }) => [start.value, end!.value]), [[45210, 45228], [45228, 45233]]);
});

test('a logbook in miles gets miles', () => {
  const { added } = addNativeDrives({ trips: [], activeTrip: null, unit: 'mi' }, [drive()], fallback);
  assert.equal(added[0].distance, 11.4);
});

test('an engine start without a drive is left out', () => {
  assert.equal(addNativeDrives({ trips: [], activeTrip: null, unit: 'km' }, [drive({ distanceKm: 0.04 })], fallback).added.length, 0);
});

test('drives are logged in the order in which they were driven', () => {
  const [morning, noon, evening] = ['07:00', '12:00', '17:00'].map((time, i) =>
    drive({ distanceKm: 10 + i, startTime: at(`${time}:00`), endTime: at(`${time.replace(':00', ':30')}:00`) })
  );
  const { trips } = addNativeDrives({ trips: [logged], activeTrip: null, unit: 'km' }, [evening, morning, noon], fallback);
  assert.deepEqual(trips.map(({ start, end }) => [start.value, end!.value]), [[45231, 45243], [45220, 45231], [45210, 45220], [45200, 45210]]);
});

describe('the type of a drive', () => {
  const home = { ...DEFAULT_HOME_WORK_CONFIG.home, latitude: -33.8, longitude: 151.1, address: '2 End St, Ryde NSW' };
  const personalCar = { ...fallback, tripTypeOf: (vehicle: string) => (vehicle === 'XYZ789' ? 'personal' as const : 'work' as const) };
  const atHome = { ...fallback, homeWork: { ...DEFAULT_HOME_WORK_CONFIG, home } };
  const typeOf = (settings: Parameters<typeof addNativeDrives>[2], changes: Partial<NativeDrive> = {}, activeTrip: Trip | null = null) => {
    const { added: [{ tripType, notes }] } = addNativeDrives({ trips: [logged], activeTrip, unit: 'km' }, [drive(changes)], settings);
    return [tripType, notes];
  };

  // Android always says work
  test('comes from the settings of the car', () => {
    assert.equal(typeOf(personalCar, { vehicleReg: 'XYZ789' })[0], 'personal');
    assert.equal(typeOf(personalCar)[0], 'work');
  });

  test('is personal for a drive home', () => assert.equal(typeOf(atHome)[0], 'personal'));

  test('stays as the driver has picked it', () => {
    const running = runningTrip('own', { start: { value: 45210, timestamp: at('09:30:05') }, isTypeChosen: true, notes: 'Site visit' });
    assert.deepEqual(typeOf(atHome, {}, running), ['work', 'Site visit']);
    assert.deepEqual(typeOf(atHome, {}, { ...running, isTypeChosen: undefined }), ['personal', 'Site visit']);
  });
});

test('the kilometres before the car connected are part of the trip that was started by hand', () => {
  const running = runningTrip('own', {
    start: { value: 45210, timestamp: at('09:21:00') },
    carConnectedAt: at('09:30:04'),
    distance: 9,
    // Android has begun its count twice: at the first connection, and again after 8.4 km
    recording: { kmBeforeCar: 2.4, android: { km: 0.6, kmBefore: 8.4 } }
  });
  const { trips, activeTrip } = addNativeDrives({ trips: [logged], activeTrip: running, unit: 'km' }, [drive()], fallback);
  assert.equal(activeTrip, null);
  assert.deepEqual([trips[0].distance, trips[0].start.value, trips[0].end!.value, trips[0].recording], [20.8, 45210, 45231, undefined]);
});
