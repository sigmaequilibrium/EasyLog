import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEdit, createLogbook, lastOdometer, snapshotTrips, switchUnit } from '../../services/logbook';
import type { Trip } from '../../types';
import { memoryStorage } from '../support/local-storage';
import { runningTrip, trip } from '../support/trip';

const ids = (trips: Trip[]) => trips.map(({ id }) => id);
const add = (...trips: Trip[]) => (now: { trips: Trip[] }) => ({ trips: [...trips, ...now.trips] });
const editTrip = (id: string, changes: Partial<Trip>) => (now: { trips: Trip[] }) => ({
  trips: now.trips.map((item) => (item.id === id ? { ...item, ...changes } : item))
});
const read = (storage: Storage, key: string) => JSON.parse(storage.getItem(key) ?? 'null');
const snapshot = (id: string, data: Trip[], unit?: 'km' | 'mi') => ({ id, timestamp: '2026-12-21T09:00:00+11:00', tripCount: data.length, sizeBytes: 1, unit, data });

describe('changing trips', () => {
  test('a slow lookup keeps what the driver entered in the meantime', () => {
    const storage = memoryStorage({ easylog_trips: [trip('t2'), trip('t1')] });
    const logbook = createLogbook(storage);
    logbook.get(); // the lookup starts with the trips as they are now
    logbook.change(editTrip('t1', { tripType: 'personal', notes: 'Dentist' }));
    logbook.change(add(trip('t3')));
    logbook.change(editTrip('t2', { notes: 'found by the lookup' }));

    const stored: Trip[] = read(storage, 'easylog_trips');
    assert.deepEqual(ids(stored), ['t3', 't2', 't1']);
    assert.equal(stored[1].notes, 'found by the lookup');
    assert.equal(stored[2].notes, 'Dentist');
    assert.equal(stored[2].tripType, 'personal');
  });

  test('a form that was open for a while only changes what was edited in it', () => {
    const before = trip('t1', { notes: 'old' });
    const newest = { ...before, clientName: 'saved elsewhere', distance: 12 };
    assert.deepEqual(applyEdit(newest, before, { ...before, notes: 'new' }), { ...newest, notes: 'new' });
  });

  test('a form can clear a field', () => {
    const before = trip('t1', { clientName: 'Smith' });
    assert.equal(applyEdit(before, before, { ...before, clientName: undefined }).clientName, undefined);
  });

  test('the last odometer of a car comes from its latest trip, as a whole number', () => {
    const later = trip('t2', { end: { value: 45222.4, timestamp: '2026-12-21T09:20:00+11:00' } });
    const otherCar = trip('t3', { registrationNumber: 'XYZ789', end: { value: 9000, timestamp: '2026-12-22T09:20:00+11:00' } });
    assert.equal(lastOdometer([trip('t1'), later, otherCar], 'ABC123'), 45222);
    assert.equal(lastOdometer([trip('t1')], 'NEW123'), null);
  });
});

describe('two tabs with the same logbook', () => {
  const openTwo = (values: Record<string, unknown>) => {
    const storage = memoryStorage(values);
    const [first, second] = [createLogbook(storage), createLogbook(storage)];
    first.get();
    second.get();
    return { storage, first, second };
  };

  test('an edit in one tab keeps the trip that the other tab has saved', () => {
    const { storage, first, second } = openTwo({ easylog_trips: [trip('t1')] });
    second.change(add(trip('t2')));
    first.change(editTrip('t1', { notes: 'edited' }));
    assert.deepEqual(ids(read(storage, 'easylog_trips')), ['t2', 't1']);
    assert.equal(read(storage, 'easylog_trips')[1].notes, 'edited');
  });

  test('a trip that has ended in one tab does not come back in the other', () => {
    const { storage, first, second } = openTwo({ easylog_trips: [trip('t1')], easylog_active_trip: runningTrip('a1') });
    second.change(({ trips }) => ({ trips: [trip('a1'), ...trips], activeTrip: null }));
    // The first tab gets one more GPS fix
    first.change(({ activeTrip }) => (activeTrip?.id === 'a1' ? { activeTrip: { ...activeTrip, distance: 5 } } : {}));
    assert.equal(read(storage, 'easylog_active_trip'), null);
    assert.equal(first.get().activeTrip, null);
    assert.deepEqual(ids(first.get().trips), ['a1', 't1']);
  });

  test('a snapshot from one tab stays when the other tab adds one', () => {
    const { first, second } = openTwo({ easylog_trips: [trip('t1')] });
    second.change(add(trip('t2')), 'after');
    first.change(add(trip('t3')), 'after');
    assert.deepEqual(first.get().backups.map(({ tripCount }) => tripCount), [3, 2]);
  });

  test('a tab hears of a change in the other one', () => {
    const { first, second } = openTwo({ easylog_trips: [trip('t1')] });
    let calls = 0;
    first.subscribe(() => calls++);
    second.change(add(trip('t2')));
    first.sync();
    first.sync();
    assert.equal(calls, 1);
    assert.deepEqual(ids(first.get().trips), ['t2', 't1']);
  });
});

describe('snapshots', () => {
  test('six are kept, and the same trips are not kept twice', () => {
    const logbook = createLogbook(memoryStorage({ easylog_trips: [trip('t0')] }));
    for (let i = 1; i <= 8; i++) logbook.change(add(trip(`t${i}`)), 'after');
    logbook.change(({ trips }) => ({ trips: [...trips] }), 'after');
    assert.deepEqual(logbook.get().backups.map(({ tripCount }) => tripCount), [9, 8, 7, 6, 5, 4]);
  });

  test('"before" keeps the trips that are about to be replaced', () => {
    const logbook = createLogbook(memoryStorage({ easylog_trips: [trip('t2'), trip('t1')] }));
    logbook.change(() => ({ trips: [trip('from-file')] }), 'before');
    assert.deepEqual(ids(logbook.get().trips), ['from-file']);
    assert.deepEqual(ids(logbook.get().backups[0].data), ['t2', 't1']);
  });

  test('they hold no photos', () => {
    const photo = 'data:image/jpeg;base64,AAAA';
    const logbook = createLogbook(memoryStorage({ easylog_trips: [] }));
    logbook.change(add(trip('t1', { start: { ...trip('t1').start, imageUrl: photo } })), 'after');
    assert.equal(logbook.get().trips[0].start.imageUrl, photo);
    assert.equal(logbook.get().backups[0].data[0].start.imageUrl, undefined);
  });

  test('one from before a switch of the unit is converted when it is read', () => {
    const miles = snapshot('s1', [trip('t1', { distance: 10 })], 'mi');
    assert.equal(snapshotTrips(miles, 'km')[0].distance, 16.093);
    assert.equal(snapshotTrips(miles, 'mi')[0].distance, 10);
  });
});

describe('a full browser', () => {
  const long = (id: string) => trip(id, { notes: 'x'.repeat(1000) });

  test('the oldest snapshots make way for a new trip', () => {
    const storage = memoryStorage({ easylog_trips: [long('t2'), long('t1')], easylog_backups: [snapshot('s2', [long('t1')]), snapshot('s1', [long('t1')])] }, 7500);
    const logbook = createLogbook(storage);
    assert.equal(logbook.change(add(long('t3'))), true);
    assert.deepEqual(ids(read(storage, 'easylog_trips')), ['t3', 't2', 't1']);
    assert.deepEqual(read(storage, 'easylog_backups').map(({ id }: { id: string }) => id), ['s2']);
    assert.equal(logbook.get().isFull, false);
  });

  test('a drawn route gets coarser before a trip is refused', () => {
    const zigzag = Array.from({ length: 200 }, (_, i): [number, number] => [-33.8 + i * 0.001, 151 + (i % 2) * 0.0002]);
    const storage = memoryStorage({ easylog_trips: [trip('t1', { routeCoordinates: zigzag })] }, 6000);
    const logbook = createLogbook(storage);
    assert.equal(logbook.change(add(long('t2'))), true);
    const stored: Trip[] = read(storage, 'easylog_trips');
    assert.deepEqual(ids(stored), ['t2', 't1']);
    assert.ok(stored[1].routeCoordinates!.length < zigzag.length);
    assert.equal(stored[1].distance, 10);
  });

  test('a change that does not fit is refused, and nothing is lost', () => {
    const values = { easylog_trips: [long('t2'), long('t1')], easylog_backups: [snapshot('s1', [long('t1')])] };
    const storage = memoryStorage(values, 5000);
    const logbook = createLogbook(storage);
    assert.equal(logbook.change(add(long('t3'), long('t4')), 'after'), false);
    assert.equal(logbook.get().isFull, true);
    assert.deepEqual(ids(logbook.get().trips), ['t2', 't1']);
    assert.deepEqual(read(storage, 'easylog_trips'), values.easylog_trips);
    assert.deepEqual(ids(logbook.get().backups[0].data), ['t1']);
    assert.equal(read(storage, 'easylog_backups').length, 1);
  });

  test('a restore is refused when the current trips cannot be kept as a snapshot', () => {
    const storage = memoryStorage({ easylog_trips: [long('t2'), long('t1')] }, 5000);
    const logbook = createLogbook(storage);
    assert.equal(logbook.change(() => ({ trips: [long('from-file'), long('from-file-2')] }), 'before'), false);
    assert.deepEqual(ids(read(storage, 'easylog_trips')), ['t2', 't1']);
  });

  test('the running trip goes on, and is stored as soon as there is room', () => {
    const start = runningTrip('a1');
    const storage = memoryStorage({ easylog_trips: [long('t2'), long('t1')], easylog_active_trip: start }, 4200);
    const logbook = createLogbook(storage);
    const drive = (distance: number, notes: string) => logbook.change(({ activeTrip }) => ({ activeTrip: { ...activeTrip!, distance, notes } }));
    assert.equal(drive(5, 'x'.repeat(2000)), false);
    assert.equal(logbook.get().activeTrip!.distance, 5);
    assert.equal(logbook.get().isFull, true);
    // Ending the trip does not fit either, so it is not lost
    assert.equal(logbook.change(({ trips, activeTrip }) => ({ trips: [{ ...activeTrip!, status: 'completed' }, ...trips], activeTrip: null })), false);
    assert.equal(logbook.get().activeTrip!.distance, 5);
    // One old trip less makes room
    assert.equal(logbook.change(({ trips }) => ({ trips: trips.slice(0, 1) })), true);
    assert.equal(read(storage, 'easylog_active_trip').distance, 5);
    assert.equal(logbook.get().isFull, false);
  });
});

describe('opening the app', () => {
  const openWith = (values: Record<string, unknown>) => {
    const storage = memoryStorage(values);
    return { storage, ...createLogbook(storage).get() };
  };

  test('nothing is written or removed by just opening it', () => {
    const values = { easylog_trips: [trip('t1')], easylog_backups: [snapshot('s1', [trip('t1')])], easylog_active_trip: runningTrip('a1'), easylog_unit: 'mi' };
    const { storage, unit, backups, activeTrip } = openWith(values);
    assert.equal(unit, 'mi');
    assert.equal(backups.length, 1);
    assert.equal(activeTrip?.id, 'a1');
    for (const [key, value] of Object.entries(values)) {
      assert.equal(storage.getItem(key), typeof value === 'string' ? value : JSON.stringify(value), key);
    }
  });

  test('a damaged list comes back from the newest snapshot', () => {
    const { trips } = openWith({ easylog_trips: '[{"id":"t1","sta', easylog_backups: [snapshot('s2', [trip('t2'), trip('t1')]), snapshot('s1', [trip('t1')])] });
    assert.deepEqual(ids(trips), ['t2', 't1']);
  });

  test('sample trips that an older version stored are not the driver\'s own', () => {
    const { trips, isNew } = openWith({ easylog_trips: [trip('demo-1'), trip('demo-2')] });
    assert.deepEqual(trips, []);
    assert.equal(isNew, true);
  });

  test('a driver who has deleted the last trip is not a new driver', () => {
    assert.equal(openWith({ easylog_trips: [] }).isNew, false);
    assert.equal(openWith({}).isNew, true);
  });

  test('a finished trip is not still running', () => {
    const { trips, activeTrip } = openWith({ easylog_trips: [trip('a1'), trip('t1')], easylog_active_trip: runningTrip('a1') });
    assert.deepEqual(ids(trips), ['a1', 't1']);
    assert.equal(activeTrip, null);
  });

  test('a copy of the running trip in the list is not a trip of its own', () => {
    const { trips, activeTrip } = openWith({ easylog_trips: [runningTrip('a1'), trip('t1')], easylog_active_trip: runningTrip('a1') });
    assert.deepEqual(ids(trips), ['t1']);
    assert.equal(activeTrip?.id, 'a1');
  });
});

describe('data from the time when the app was called SnapLog', () => {
  test('a trip that was deleted later does not return', () => {
    const storage = memoryStorage({ snaplog_trips: [trip('t2'), trip('t1')], easylog_trips: [trip('t2'), trip('t1')] });
    createLogbook(storage).change(({ trips }) => ({ trips: trips.filter(({ id }) => id !== 't2') }));
    assert.deepEqual(ids(createLogbook(storage).get().trips), ['t1']);
    assert.equal(storage.getItem('snaplog_trips'), null);
  });

  test('its trips are merged into the logbook once', () => {
    const storage = memoryStorage({ snaplog_trips: [trip('old')], easylog_trips: [trip('t1')] });
    assert.deepEqual(ids(createLogbook(storage).get().trips).sort(), ['old', 't1']);
    assert.deepEqual(ids(read(storage, 'easylog_trips')).sort(), ['old', 't1']);
  });

  test('its settings get the new name, but never replace a newer one', () => {
    const storage = memoryStorage({ snaplog_unit: 'mi', snaplog_vehicles: ['OLD123'], easylog_vehicles: ['ABC123'] });
    assert.equal(createLogbook(storage).get().unit, 'mi');
    assert.equal(storage.getItem('easylog_unit'), 'mi');
    assert.deepEqual(read(storage, 'easylog_vehicles'), ['ABC123']);
    assert.equal(storage.getItem('snaplog_vehicles'), null);
  });
});

describe('switching between kilometres and miles', () => {
  const trips = [
    trip('t2', { start: { value: 45300, timestamp: '2026-12-21T09:00:00+11:00' }, end: { value: 45312, timestamp: '2026-12-21T09:20:00+11:00' }, distance: 12.3 }),
    trip('t1', { distance: 0.1 })
  ];
  const open = () => createLogbook(memoryStorage({ easylog_trips: trips, easylog_active_trip: runningTrip('a1', { distance: 4.2 }) }));

  test('converting there and back returns to the numbers of before within 0.1', () => {
    const logbook = open();
    logbook.change((now) => switchUnit(now, 'mi', true), 'before');
    assert.equal(logbook.get().unit, 'mi');
    assert.equal(logbook.get().trips[0].distance, 7.643);
    assert.equal(logbook.get().trips[0].start.value, 28148.115);
    logbook.change((now) => switchUnit(now, 'km', true), 'before');
    logbook.get().trips.forEach((item, i) => {
      assert.ok(Math.abs(item.distance! - trips[i].distance!) < 0.1);
      assert.ok(Math.abs(item.start.value - trips[i].start.value) < 0.1);
      assert.ok(Math.abs(item.end!.value - trips[i].end!.value) < 0.1);
    });
    assert.ok(Math.abs(logbook.get().activeTrip!.distance! - 4.2) < 0.1);
  });

  test('the snapshot from before the conversion still gives the old numbers', () => {
    const logbook = open();
    logbook.change((now) => switchUnit(now, 'mi', true), 'before');
    const [backup] = logbook.get().backups;
    assert.equal(backup.unit, 'km');
    assert.equal(backup.data[0].distance, 12.3);
    assert.equal(snapshotTrips(backup, 'mi')[0].distance, 7.643);
  });

  test('without trips, the snapshots keep the unit of their numbers', () => {
    const backup = { id: 's1', timestamp: '2026-12-20T10:00:00Z', data: [trip('t1', { distance: 100 })] };
    const logbook = createLogbook(memoryStorage({ easylog_trips: [], easylog_backups: [backup] }));
    logbook.change((now) => switchUnit(now, 'mi', true));
    assert.equal(logbook.get().backups[0].unit, 'km');
    assert.equal(snapshotTrips(logbook.get().backups[0], 'mi')[0].distance, 62.137);
  });

  test('a new driver who picks miles still sees the samples', () => {
    const logbook = createLogbook(memoryStorage({}));
    logbook.change((now) => switchUnit(now, 'mi', true));
    assert.deepEqual([logbook.get().unit, logbook.get().isNew], ['mi', true]);
  });

  test('without converting, only the label of the finished trips changes', () => {
    const logbook = open();
    logbook.change((now) => switchUnit(now, 'mi', false));
    assert.equal(logbook.get().unit, 'mi');
    assert.deepEqual(logbook.get().trips, trips);
    // The app itself measured the running trip, in kilometres
    assert.equal(logbook.get().activeTrip!.distance, 2.61);
  });
});
