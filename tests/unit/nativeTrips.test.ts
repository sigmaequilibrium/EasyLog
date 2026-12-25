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

/** The same drive as the driver has logged it with two readings of the odometer. */
const byOdometer = (changes: Partial<Trip> = {}): Trip =>
  trip('camera', {
    trackingMode: undefined,
    start: { value: 45210, timestamp: at('09:31:30') },
    end: { value: 45228, timestamp: at('09:58:00') },
    distance: 18,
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
  const byHand = saved({ triggerSource: undefined, start });
  assert.equal(addNativeDrives({ trips: [byHand, logged], activeTrip: null, unit: 'km' }, [drive()], fallback).added.length, 0);
  // When it ended before the car connected, it was another drive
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
  const camera = byOdometer({ start: { value: 45228, timestamp: at('08:30:00') }, end: { value: 45238, timestamp: at('09:29:00') }, distance: 10 });
  const earlier = saved({ id: 'earlier', start: { value: 45210, timestamp: at('07:00:00') }, end: { value: 45228, timestamp: at('07:30:00') } });
  const { trips } = addNativeDrives({ trips: [camera, earlier, logged], activeTrip: null, unit: 'km' }, [drive()], fallback);
  assert.deepEqual(trips.slice(1), [camera, earlier, logged]);
});

describe('a drive that the driver logged with the odometer', () => {
  const addedNextTo = (changes: Partial<Trip>, distanceKm = 18.4) => {
    const { trips, added } = addNativeDrives({ trips: [byOdometer(changes), logged], activeTrip: null, unit: 'km' }, [drive({ distanceKm })], fallback);
    assert.deepEqual(trips.slice(-2), [byOdometer(changes), logged]);
    return added.map(({ distance, start, end }) => [distance, start.value, end!.value]);
  };

  test('is not added again', () => assert.deepEqual(addedNextTo({}), []));

  test('has the kilometres of the odometer, although the GPS counts others', () => {
    assert.deepEqual([17.2, 19.3].map(km => addedNextTo({}, km)), [[], []]);
    // The driver entered the first reading late. It shows that nothing is missing before it.
    assert.deepEqual(addedNextTo({ start: { value: 45210, timestamp: at('09:35:00') }, end: { value: 45228, timestamp: at('10:00:00') } }, 20), []);
  });

  test('is added when the reading is from another car', () => assert.deepEqual(addedNextTo({ registrationNumber: 'XYZ789' }), [[18.4, 45210, 45228]]));

  test('is a part of a trip over several drives', () => {
    const day = { start: { value: 45210, timestamp: at('09:29:00') }, end: { value: 45290, timestamp: at('16:00:00') }, distance: 80 };
    assert.deepEqual(addedNextTo(day), []);
  });

  test('is only added where the reading shows a gap', () => {
    const late = { start: { value: 45218, timestamp: at('09:42:00') }, end: { value: 45224, timestamp: at('09:52:00') }, distance: 6 };
    assert.deepEqual(addedNextTo(late, 20), [[8, 45210, 45218], [6, 45224, 45230]]);
  });
});

describe('a drive that the app has recorded in part', () => {
  const byHand = (from: string, to: string, distance: number, changes: Partial<Trip> = {}): Trip =>
    saved({ id: from, triggerSource: undefined, start: { value: 45210, timestamp: at(from) }, end: { value: 45210 + Math.round(distance), timestamp: at(to) }, distance, ...changes });
  const twenty = drive({ distanceKm: 20, endTime: at('10:00:35') }); // Android waits 35 seconds for the car
  /** What is added to the logbook next to the trips of the app: kilometres, and from when to when. */
  const addedTo = (trips: Trip[], driven = twenty) => {
    const { added } = addNativeDrives({ trips: [...trips, logged], activeTrip: null, unit: 'km' }, [driven], fallback);
    return added.map(({ distance, start, end }) => [distance, ...[start, end!].map(({ timestamp }) => new Date(timestamp).toLocaleTimeString('en-GB', { timeZone: 'Australia/Sydney' }))]);
  };

  test('gets the way before the driver tapped Start', () => {
    for (const kmBeforeCar of [undefined, -8]) {
      assert.deepEqual(addedTo([byHand('09:42:00', '10:00:00', 12, { kmBeforeCar })]), [[8, '09:30:00', '09:42:00']]);
      assert.deepEqual(addedTo([byHand('09:42:00', '09:59:40', 12, { kmBeforeCar })]), [[8, '09:30:00', '09:42:00']]);
    }
    // Android's count tells it even when the time is short
    assert.deepEqual(addedTo([byHand('09:30:50', '10:00:00', 19.2, { kmBeforeCar: -0.8 })]), [[0.8, '09:30:00', '09:30:50']]);
  });

  test('gets what lies between and after the trips of the app', () => {
    const [first, second] = [byHand('09:35:00', '09:40:00', 5), byHand('09:50:00', '10:00:00', 6)];
    assert.deepEqual(addedTo([second, first]), [[9, '09:40:00', '09:50:00']]);
    const counted = [{ ...second, kmBeforeCar: -14 }, { ...first, kmBeforeCar: -2 }];
    assert.deepEqual(addedTo(counted), [[2, '09:30:00', '09:35:00'], [7, '09:40:00', '09:50:00']]);
    assert.deepEqual(addedTo([byHand('09:30:05', '09:40:00', 10)]), [[10, '09:40:00', '10:00:35']]);
  });

  test('gets nothing for a stop with the engine running, or for the last metres', () => {
    assert.deepEqual(addedTo([byHand('09:33:00', '10:00:00', 20, { kmBeforeCar: 0 })]), []);
    assert.deepEqual(addedTo([byHand('09:30:05', '09:55:00', 19.9, { kmBeforeCar: 0 })]), []);
    assert.deepEqual(addedTo([byHand('09:30:05', '09:59:30', 19.7, { kmBeforeCar: 0 })]), []);
  });

  test('does not count what the driver drove before the car connected', () => {
    const early = byHand('09:10:00', '09:35:00', 13, { kmBeforeCar: 12 });
    assert.deepEqual(addedTo([early], drive({ distanceKm: 11 })), [[10, '09:35:00', '10:00:00']]);
    // The car connected a bit later than the driver tapped Start. Older versions did not note it.
    assert.deepEqual(addedTo([byHand('09:28:30', '10:00:00', 20)]), []);
    // The trip before, whose end the app noticed a moment after Android had begun this drive
    assert.deepEqual(addedTo([byHand('09:00:00', '09:30:02', 15, { kmBeforeCar: 0 })])[0][0], 20);
  });

  test('goes on at the reading of the part before', () => {
    const readings = (own: Trip, later: Trip[] = []) => {
      const { trips } = addNativeDrives({ trips: [...later, own, logged], activeTrip: null, unit: 'km' }, [twenty], fallback);
      return trips.filter(({ id }) => id !== 't1').map(({ start, end }) => [start.value, end!.value]);
    };
    const pending = { kmBeforeCar: -8, verificationStatus: 'pending' as const };
    const own = byHand('09:42:00', '10:00:00', 12, pending);
    const next = byHand('11:00:00', '11:20:00', 7, { ...pending, start: { value: 45222, timestamp: at('11:00:00') }, end: { value: 45229, timestamp: at('11:20:00') } });
    assert.deepEqual(readings(own, [next]), [[45210, 45218], [45230, 45237], [45218, 45230]]);
    // A reading of the driver stays: the one that was typed at the start, or the one of a verified trip
    const typed = { ...own, start: { ...own.start, value: 45217 }, end: { ...own.end!, value: 45229 } };
    assert.deepEqual(readings(typed), [[45210, 45217], [45217, 45229]]);
    const afterMissedTrip = { ...own, start: { ...own.start, value: 45318 }, end: { ...own.end!, value: 45330 } };
    assert.deepEqual(readings(afterMissedTrip), [[45310, 45318], [45318, 45330]]);
    assert.deepEqual(readings({ ...own, verificationStatus: 'verified' }), [[45210, 45218], [45210, 45222]]);
    // The driver typed the reading at the end. It holds the way before the start as well.
    assert.deepEqual(readings({ ...own, distance: 20, end: { ...own.end!, value: 45230 }, isEndTyped: true }), [[45210, 45230]]);
  });

  test('is complete with the missed trip that the driver has added', () => {
    const missed = byOdometer({ start: { value: 45210, timestamp: logged.end!.timestamp }, end: { value: 45218, timestamp: at('09:42:00') }, distance: 8 });
    const own = byHand('09:42:00', '10:00:00', 12, { kmBeforeCar: -8, start: { value: 45218, timestamp: at('09:42:00') } });
    assert.deepEqual(addedTo([own, missed]), []);
  });
});

describe('a trip that is still running after the drive', () => {
  /** The running trip as a recording holds it: in the car since 9:30, with the last position at a time. */
  const goingOn = (lastFix: string, recording: Trip['recording'] = {}, changes: Partial<Trip> = {}): Trip =>
    runningTrip('own', {
      triggerSource: 'bluetooth',
      start: { value: 45210, timestamp: at('09:30:05') },
      distance: 23,
      kmBeforeCar: 0,
      recording: { countedTo: { latitude: -33.8, longitude: 151, time: Date.parse(at(lastFix)), km: 23 }, android: { km: 18.4, kmBefore: 0 }, ...recording },
      ...changes
    });
  const merge = (activeTrip: Trip, drives = [drive()]) => addNativeDrives({ trips: [logged], activeTrip, unit: 'km' }, drives, fallback);

  test('goes on when the car came back or the driver resumed it, and holds the drive', () => {
    const { trips, activeTrip } = merge(goingOn('10:00:20', { android: { km: 2, kmBefore: 19 }, goesOnSince: at('10:00:20') }));
    assert.deepEqual(trips, [logged]);
    assert.deepEqual([activeTrip!.id, activeTrip!.distance, activeTrip!.kmBeforeCar], ['own', 23, 19]);
    // The next drive on Android's list ends it
    const next = drive({ distanceKm: 6, startTime: at('10:00:20'), endTime: at('10:10:00') });
    const ended = merge({ ...activeTrip!, distance: 21 }, [next]);
    assert.equal(ended.activeTrip, null);
    assert.deepEqual([ended.trips[0].distance, ended.trips[0].end!.value], [25, 45235]);
  });

  test('goes on when only Android has stopped recording', () => {
    const { trips, activeTrip } = merge(goingOn('10:04:00'));
    assert.deepEqual(trips, [logged]);
    // Android's next recording begins at 0, after what the trip has by then
    assert.deepEqual([activeTrip!.kmBeforeCar, activeTrip!.recording!.android], [undefined, undefined]);
    assert.equal(merge(activeTrip!).activeTrip, activeTrip);
  });

  test('ends when the car is gone, or when the app has recorded nothing since then', () => {
    const carGone = { time: at('10:00:00'), km: 18.4, routePoints: 0 };
    for (const running of [goingOn('10:00:20', { carGone }), goingOn('09:59:58')]) {
      const { trips, activeTrip } = merge(running);
      assert.equal(activeTrip, null);
      assert.deepEqual([trips.length, trips[0].id, trips[0].distance], [2, 'own', 18.4]);
    }
  });

  test('starts at the reading after the part of the drive before it', () => {
    const since = { goesOnSince: at('10:00:20'), android: undefined };
    const { trips, activeTrip } = merge(goingOn('10:04:00', since, { triggerSource: undefined, start: { value: 45210, timestamp: at('09:40:00') }, kmBeforeCar: -8 }));
    assert.deepEqual(trips.map(({ distance, start, end }) => [distance, start.value, end!.value]), [[8, 45210, 45218], [10, 45200, 45210]]);
    assert.equal(activeTrip!.start.value, 45218);
  });

  test('is the next one when the driver starts it while Android still waits for the car', () => {
    const next = goingOn('10:00:10', {}, { triggerSource: undefined, start: { value: 45228, timestamp: at('09:59:50') }, distance: 0, kmBeforeCar: -18.4 });
    const { trips, activeTrip } = merge(next);
    assert.deepEqual([trips.length, trips[0].distance, activeTrip!.id, activeTrip!.kmBeforeCar], [2, 18.4, 'own', undefined]);
  });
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
    distance: 9,
    // Android has begun its count twice: at the first connection, and again after 8.4 km
    kmBeforeCar: 2.4,
    recording: { android: { km: 0.6, kmBefore: 8.4 } }
  });
  const { trips, activeTrip } = addNativeDrives({ trips: [logged], activeTrip: running, unit: 'km' }, [drive()], fallback);
  assert.equal(activeTrip, null);
  assert.deepEqual([trips[0].distance, trips[0].start.value, trips[0].end!.value, trips[0].recording], [20.8, 45210, 45231, undefined]);
});
