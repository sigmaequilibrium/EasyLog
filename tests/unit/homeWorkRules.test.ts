import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyTrip, DEFAULT_HOME_WORK_CONFIG, evaluateTripPurpose, isLocationMatch } from '../../services/locationConfigService';
import type { HomeWorkConfig, LocationPoint, Trip } from '../../types';
import { runningTrip, trip } from '../support/trip';

const HOME = { latitude: -33.95, longitude: 151.14, address: '14 King St, Rockdale NSW 2216' };
const OFFICE = { latitude: -33.864, longitude: 151.209, address: '20 Bridge St, Sydney NSW 2000' };
const CLIENT = { latitude: -33.751, longitude: 150.694, address: '88 Station St, Penrith NSW 2750' };
const at = (address: string): LocationPoint => ({ latitude: 0, longitude: 0, address });

const config = (changes: Partial<HomeWorkConfig> = {}): HomeWorkConfig => ({
  ...DEFAULT_HOME_WORK_CONFIG,
  home: { ...DEFAULT_HOME_WORK_CONFIG.home, ...HOME },
  work: { ...DEFAULT_HOME_WORK_CONFIG.work, ...OFFICE },
  ...changes
});
const itinerant = (changes: Partial<HomeWorkConfig> = {}) => config({ itinerantWorkerMode: true, ...changes });
const typeOf = (start: LocationPoint, end: LocationPoint | undefined, settings: HomeWorkConfig) => evaluateTripPurpose(start, end, settings).recommendedType;

describe('is a place home or the office', () => {
  const { home, work } = config();
  const { home: noHome, work: noWork } = DEFAULT_HOME_WORK_CONFIG;

  test('with coordinates on both sides, only the distance counts', () => {
    assert.equal(isLocationMatch({ ...HOME, latitude: HOME.latitude + 0.001, address: '9 Other Rd, Rockdale NSW 2216' }, home), true);
    assert.equal(isLocationMatch({ ...CLIENT, address: '14 King St, Parramatta NSW' }, home), false);
    assert.equal(isLocationMatch({ ...CLIENT, address: HOME.address }, home), false);
  });

  test('without coordinates, the address has to name the same house', () => {
    assert.equal(isLocationMatch(at('14 King Street, Rockdale New South Wales'), home), true);
    for (const address of ['16 King St, Rockdale NSW 2216', '14 King St, Parramatta NSW 2150', 'Rockdale NSW 2216']) assert.equal(isLocationMatch(at(address), home), false, address);
  });

  test('a street or suburb that contains "home" or "office" is neither', () => {
    for (const address of ['3 Dawn Fraser Ave, Homebush NSW', '1 Home St, Penrith NSW', 'Homestead Rd, Dural NSW']) {
      assert.equal(isLocationMatch({ ...CLIENT, address }, noHome), false, address);
      assert.equal(isLocationMatch(at(address), home), false, address);
    }
    assert.equal(isLocationMatch({ ...CLIENT, address: '9 Post Office St, Carlingford NSW' }, noWork), false);
    assert.equal(isLocationMatch(at('Workshop Lane, Alexandria NSW'), work), false);
  });

  test('"Home" and "Office" as an address mean the saved places', () => {
    for (const address of ['Home', ' home ', 'My home']) assert.equal(isLocationMatch(at(address), noHome), true, address);
    for (const address of ['Office', 'work', 'Office / Work']) assert.equal(isLocationMatch(at(address), noWork), true, address);
    assert.equal(isLocationMatch(at('Office'), noHome), false);
  });

  test('nothing matches a place that is not set up', () => {
    assert.equal(isLocationMatch(at(''), noHome), false);
    assert.equal(isLocationMatch({ ...CLIENT, address: undefined }, noHome), false);
    assert.equal(isLocationMatch(undefined, home), false);
  });
});

describe('what a trip is for', () => {
  test('a trip from or to home is personal, one to the office is work', () => {
    for (const [start, end, type] of [[HOME, CLIENT, 'personal'], [CLIENT, HOME, 'personal'], [HOME, OFFICE, 'personal'], [CLIENT, OFFICE, 'work'], [CLIENT, CLIENT, null]] as const) {
      assert.equal(typeOf(start, end, config()), type);
    }
  });

  test('for an itinerant worker, a trip between home and a client is work', () => {
    // Also with "auto-detect home as Personal" on, as the screen says
    for (const settings of [itinerant(), itinerant({ autoDetectHomeAsPersonal: false })]) {
      assert.equal(typeOf(HOME, CLIENT, settings), 'work');
      assert.equal(typeOf(CLIENT, HOME, settings), 'work');
      assert.equal(typeOf(HOME, OFFICE, settings), 'personal');
      assert.equal(typeOf(OFFICE, HOME, settings), 'personal');
      assert.equal(typeOf(HOME, HOME, settings), null);
    }
  });
});

describe('giving a trip its type', () => {
  const fromHome = trip('t1', { startLocation: HOME, endLocation: CLIENT, notes: '' });

  test('the rule decides, and explains itself in empty notes', () => {
    const classified = classifyTrip(fromHome, config());
    assert.deepEqual([classified.tripType, classified.notes], ['personal', 'Personal: Originating from Home']);
    assert.equal(classifyTrip({ ...fromHome, notes: 'Quote for the roof' }, config()).notes, 'Quote for the roof');
    assert.equal(classifyTrip({ ...fromHome, tripType: 'personal' }, itinerant()).tripType, 'work');
  });

  test('the type that the driver picked stays', () => {
    const chosen: Trip = { ...fromHome, isTypeChosen: true };
    assert.equal(classifyTrip(chosen, config()), chosen);
    const personal: Trip = { ...chosen, tripType: 'personal' };
    assert.equal(classifyTrip(personal, itinerant()), personal);
  });

  test('a trip that no rule is about stays as it is', () => {
    const other = trip('t1', { startLocation: CLIENT, endLocation: CLIENT });
    assert.equal(classifyTrip(other, config()), other);
  });

  test('while a trip is running, its end can still change the reason', () => {
    const running = runningTrip('a1', { startLocation: HOME });
    assert.deepEqual([classifyTrip(running, config()).tripType, classifyTrip(running, config()).notes], ['personal', undefined]);
    const personal = { ...running, tripType: 'personal' as const };
    assert.equal(classifyTrip(personal, itinerant()), personal);
  });
});
