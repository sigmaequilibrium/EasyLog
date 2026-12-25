import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCsv } from '../../services/csvExport';
import { financialYearStart, isInPeriod, localDay } from '../../services/dates';
import { isCalibrationRecord } from '../../services/odometerCalibrationService';
import type { LocationPoint, Trip } from '../../types';
import { trip } from '../support/trip';

// The driver is in Sydney
const timeZone = process.env.TZ;
before(() => { process.env.TZ = 'Australia/Sydney'; });
after(() => { process.env.TZ = timeZone ?? 'UTC'; });

const csv = (trips: Trip[]) => buildCsv({ periodTrips: trips, rows: trips, unit: 'km', startDate: '2026-07-01', endDate: '2026-12-24', vehicle: '', locale: 'en-AU' });
// An empty line separates the summary from the table
const summary = (text: string) => text.split('\n\n')[0].split('\n');
const table = (text: string) => text.split('\n\n')[1];
const row = (item: Trip) => table(csv([item])).replace(/^.*\n/, '');

/** An entry of the calibration screen: nothing was driven, and start and end are the same moment. */
const calibration = (changes: Partial<Trip> = {}) => {
  const reading = { value: 45210, timestamp: '2026-12-20T09:00:00+11:00' };
  return trip('c1', { start: reading, end: reading, distance: 0, isCalibration: true, clientName: 'ATO Odometer Calibration', ...changes });
};

describe('the CSV file', () => {
  test('totals have one decimal and match the rows', () => {
    const text = csv([12.3, 14.8, 10].map((distance, i) => trip(`t${i}`, { distance })));
    assert.deepEqual(summary(text).slice(4, 6), ['"Total Travelled Km: 37.1"', '"Business Travel Km: 37.1"']);
    assert.deepEqual(table(text).split('\n').map((line) => line.split(',')[6]), ['Distance (km)', '12.3', '14.8', '10']);
  });

  test('a spreadsheet does not run text as a formula', () => {
    for (const text of ['=SUM(A1:A9)', '+61 400 000 000', '- parts pick up', '@home', ' =1+1', '\t=1+1']) {
      assert.ok(row(trip('t1', { notes: text })).endsWith(`,"'${text}"`), text);
      assert.ok(row(trip('t1', { clientName: text })).includes(`,"'${text}",`), text);
    }
    assert.ok(row(trip('t1', { notes: 'Quote - 14 King St' })).endsWith(',"Quote - 14 King St"'));
  });

  test('a place has its address, or else its coordinates, and an unknown one stays empty', () => {
    const cells = (startLocation?: LocationPoint, changes: Partial<Trip> = {}) => row(trip('t1', { startLocation, endLocation: undefined, ...changes })).match(/,"GPS",,(.*),"completed",/)![1];
    const at = { latitude: 33.8, longitude: 151 };
    assert.equal(cells({ ...at, address: '5 Smith St, Ryde NSW' }), '"5 Smith St, Ryde NSW",');
    assert.equal(cells({ ...at, address: '' }), '"33.8000°, 151.0000°",');
    assert.equal(cells({ latitude: 0, longitude: 0, address: 'Acquiring GPS location...' }), ',');
    assert.equal(cells({ latitude: 0, longitude: 0, address: 'Unnamed Road, Dural NSW' }), '"Unnamed Road, Dural NSW",');
    // Older trips have the coordinates only at the reading
    assert.equal(cells(undefined, { end: { ...trip('t1').end!, location: { ...at, address: '7 Hill St, Ryde NSW' } } }), ',"7 Hill St, Ryde NSW"');
  });

  test('quotes and line breaks stay in their cell', () => {
    assert.ok(row(trip('t1', { notes: 'He said "no"\nCall back' })).endsWith(',"He said ""no""\nCall back"'));
  });

  test('a drive for a client called "A1 Calibration" counts', () => {
    const drive = trip('t1', { clientName: 'A1 Calibration Pty Ltd', distance: 42, notes: 'Site visit' });
    const lines = summary(csv([drive, calibration()]));
    assert.deepEqual(lines.slice(3, 5), ['"Total Actual Driving Trips: 1"', '"Total Travelled Km: 42.0"']);
    assert.equal(lines[7], '"Odometer Baseline & Calibration Syncs: 1 (Kept separate from travelled distance)"');
    assert.match(row(drive), /,42,"ABC123",work,"GPS","A1 Calibration Pty Ltd",.*"Site visit"$/);
    assert.match(row(calibration()), /,0,"ABC123",calibration_baseline,"ATO Calibration",/);
  });
});

test('only an entry of the calibration screen is a calibration', () => {
  assert.equal(isCalibrationRecord(calibration()), true);
  // Entries from before the mark existed: recognised by their text, but only when nothing was driven
  assert.equal(isCalibrationRecord(calibration({ isCalibration: undefined })), true);
  assert.equal(isCalibrationRecord(trip('t1', { notes: 'Calibration of the scales' })), false);
  assert.equal(isCalibrationRecord(trip('t1', { notes: 'Calibration of the scales', distance: 0 })), false);
});

describe('days', () => {
  test('are those of the driver, not of London', () => {
    assert.equal(localDay(new Date('2026-12-22T00:20:00+11:00')), '2026-12-22');
    assert.equal(localDay(new Date('2026-12-22T23:59:59+11:00')), '2026-12-22');
  });

  test('a period includes its first and its last day', () => {
    assert.equal(isInPeriod('2026-07-01T00:00:00+10:00', '2026-07-01', '2026-12-22'), true);
    assert.equal(isInPeriod('2026-06-30T23:59:59+10:00', '2026-07-01', '2026-12-22'), false);
    assert.equal(isInPeriod('2026-12-22T23:59:00+11:00', '2026-07-01', '2026-12-22'), true);
    assert.equal(isInPeriod('2026-12-23T00:00:00+11:00', '2026-07-01', '2026-12-22'), false);
  });

  test('an empty date means no limit', () => {
    assert.equal(isInPeriod('2019-01-01T09:00:00+11:00', '', '2026-12-22'), true);
    assert.equal(isInPeriod('2031-01-01T09:00:00+11:00', '2026-07-01', ''), true);
  });

  test('the financial year starts on 1 July', () => {
    assert.equal(financialYearStart('2026-12-24'), '2026-07-01');
    assert.equal(financialYearStart('2026-06-30'), '2025-07-01');
    assert.equal(financialYearStart('2026-07-01'), '2026-07-01');
  });
});
