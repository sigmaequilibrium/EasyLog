import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readBackupFile, restoreFrom, snapshotFile, writeBackupFile } from '../../services/backupFile';
import type { LogbookData } from '../../services/logbook';
import { runningTrip, trip } from '../support/trip';

const file = (content: unknown) => readBackupFile(JSON.stringify(content));
const logbook = (changes: Partial<LogbookData> = {}): LogbookData => ({
  trips: [trip('t2'), trip('t1')],
  activeTrip: null,
  backups: [],
  unit: 'km',
  isNew: false,
  isFull: false,
  ...changes
});

describe('reading a backup file', () => {
  test('a file from another app is not a backup', () => {
    const others = ['', 'date,km\n1,2', 42, null, 'text', {}, { history: 'none' }, { type: 'FeatureCollection', features: [] }, [1, 2, 3], [{ name: 'Milk' }, { name: 'Bread' }], { history: [{ id: 'x', start: 'Home' }] }];
    for (const content of others) assert.equal(file(content), null, JSON.stringify(content));
    assert.equal(readBackupFile('not json'), null);
    assert.equal(readBackupFile(''), null);
  });

  test('a file without trips says so', () => {
    for (const content of [[], { history: [] }]) assert.deepEqual(file(content)?.trips, []);
  });

  test('entries that are not trips are counted and left out', () => {
    const backup = file([trip('t1'), { id: 'x' }, null, trip('t2', { start: { value: 1, timestamp: 'yesterday' } })])!;
    assert.deepEqual(backup.trips.map(({ id }) => id), ['t1']);
    assert.equal(backup.unreadable, 3);
  });

  test('the running trip and the sample trips of an older archive are not finished trips', () => {
    const backup = file({ history: [trip('demo-1'), trip('t1')], activeTrip: runningTrip('a1') })!;
    assert.deepEqual(backup.trips.map(({ id }) => id), ['t1']);
    assert.equal(backup.activeTrip?.id, 'a1');
  });

  test('an older archive with cars and unit only still brings them along', () => {
    const backup = file({ history: [trip('t1')], settings: { vehicles: ['ABC123', 'XYZ789'], distanceUnit: 'mi' } })!;
    assert.equal(backup.unit, 'mi');
    assert.deepEqual(backup.settings, { easylog_vehicles: '["ABC123","XYZ789"]' });
  });
});

describe('writing a backup file', () => {
  test('an export holds every trip, the running trip, the unit and all settings', async () => {
    const settings = { easylog_vehicles: '["ABC123"]', easylog_home_work_config: '{"home":{"address":"14 King St"}}' };
    const running = runningTrip('a1');
    const text = await (await writeBackupFile({ trips: [trip('t2'), trip('t1')], activeTrip: running, unit: 'mi' }, settings)).text();
    assert.deepEqual(readBackupFile(text), { trips: [trip('t2'), trip('t1')], activeTrip: running, unit: 'mi', settings, unreadable: 0 });
  });

  test('a snapshot file names its unit', () => {
    const backup = readBackupFile(snapshotFile([trip('t1')], 'mi'))!;
    assert.deepEqual([backup.unit, backup.settings, backup.trips], ['mi', undefined, [trip('t1')]]);
  });
});

describe('restoring', () => {
  const backup = (...trips: ReturnType<typeof trip>[]) => ({ trips, activeTrip: null, unreadable: 0 });

  test('photos, routes and a running trip that the file does not have are kept', () => {
    const photo = 'photo:1';
    const route: [number, number][] = [[-33.8, 151], [-33.81, 151.01], [-33.82, 151.02]];
    const current = trip('t1', { start: { ...trip('t1').start, imageUrl: photo }, routeCoordinates: route });
    const running = runningTrip('a1');
    const restored = restoreFrom(logbook({ trips: [trip('t2'), current], activeTrip: running }), backup(trip('t1', { notes: 'from the file' })));
    assert.equal(restored.trips!.length, 1);
    assert.equal(restored.trips![0].notes, 'from the file');
    assert.equal(restored.trips![0].start.imageUrl, photo);
    assert.deepEqual(restored.trips![0].routeCoordinates, route);
    assert.equal(restored.activeTrip, running);
  });

  test('a running trip from the file does not replace the one of now', () => {
    const [now, old] = [runningTrip('now'), runningTrip('old')];
    assert.equal(restoreFrom(logbook({ activeTrip: now }), { ...backup(trip('t1')), activeTrip: old }).activeTrip, now);
    assert.equal(restoreFrom(logbook(), { ...backup(trip('t1')), activeTrip: old }).activeTrip, old);
  });

  test('a file with nothing but a running trip does not empty the logbook', () => {
    assert.equal(restoreFrom(logbook(), { ...backup(), activeTrip: runningTrip('a1') }).trips!.length, 2);
  });

  test('distances in another unit are converted, and an export with settings brings its unit along', () => {
    const inMiles = { ...backup(trip('t1', { distance: 10 })), unit: 'mi' as const };
    const converted = restoreFrom(logbook(), inMiles);
    assert.deepEqual([converted.unit, converted.trips![0].distance], ['km', 16.093]);
    const asExported = restoreFrom(logbook(), { ...inMiles, settings: {} });
    assert.deepEqual([asExported.unit, asExported.trips![0].distance], ['mi', 10]);
  });
});
