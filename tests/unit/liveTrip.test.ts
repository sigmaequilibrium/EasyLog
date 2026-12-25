import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_FIXES, type Fix } from '../../services/driveDistance';
import { finishTrip, fixFrom, goOn, isFalseStart, lastPlaceOf, nextPlace, placeFrom, recordAndroidDistance, recordFix, startByHand, stopNow, takeOverCarTrip, withCarGone } from '../../services/liveTrip';
import { createLogbook, switchUnit } from '../../services/logbook';
import type { DistanceUnit } from '../../services/units';
import type { LocationPoint, Trip } from '../../types';
import { drive, positionsOf, WAYS } from '../support/drive';
import { memoryStorage } from '../support/local-storage';
import { runningTrip } from '../support/trip';

const way = WAYS['six traffic lights'];
const fixes = positionsOf(way);
const KM = way.at(-1)!.driven / 1000;
const KM_PER_MILE = 1.609344;

/** A trip that starts at a place, or somewhere that the phone does not know yet. */
const startingAt = (place?: LocationPoint, changes: Partial<Trip> = {}): Trip => {
  const location = place ?? { latitude: 0, longitude: 0, address: 'Acquiring GPS location...' };
  return runningTrip('a1', {
    distance: 0,
    start: { value: 45210, timestamp: new Date(fixes[0].time).toISOString(), location },
    startLocation: location,
    ...changes
  });
};

/** Records positions as the app does. Each number in `reloads` is a position before which the page starts again. */
const record = (trip: Trip, positions: Fix[], { unit = 'km', reloads = [] as number[] }: { unit?: DistanceUnit; reloads?: number[] } = {}): Trip => {
  let recent = NO_FIXES;
  positions.forEach((fix, i) => {
    if (reloads.includes(i)) [trip, recent] = [JSON.parse(JSON.stringify(trip)), NO_FIXES];
    ({ trip, recent } = recordFix(trip, fix, recent, unit));
  });
  return trip;
};

const assertDistance = (trip: Trip, expected: number) =>
  assert.ok(Math.abs(trip.distance! / expected - 1) <= 0.02, `${trip.distance} for ${expected}`);

const east = (fix: Fix, metres: number): Fix => ({ ...fix, longitude: fix.longitude + metres / 92_400 });

describe('recording a trip', () => {
  test('the distance is right in kilometres and in miles', () => {
    assertDistance(record(startingAt(placeFrom(fixes[0])), fixes), KM);
    assertDistance(record(startingAt(placeFrom(fixes[0])), fixes, { unit: 'mi' }), KM / KM_PER_MILE);
  });

  test('every second counts from the start on', () => {
    const [first, ...others] = positionsOf(drive([{ kmh: 60, metres: 300 }])).slice(10);
    const moving = record(startingAt(placeFrom(first)), others.slice(0, 5));
    assertDistance(moving, (5 * 60) / 3600);
  });

  test('reloading the page again and again loses nothing', () => {
    const trip = record(startingAt(placeFrom(fixes[0])), fixes, { reloads: [1, 2, 3, 50, 51, 120, 200, 400] });
    assertDistance(trip, KM);
  });

  test('two open windows count every position once', () => {
    const blocks = WAYS['city blocks'];
    for (const hasSpeed of [true, false]) {
      const positions = positionsOf(blocks, { hasSpeed });
      let trip = startingAt(placeFrom(positions[0]));
      let [here, there] = [NO_FIXES, NO_FIXES];
      positions.forEach((fix, i) => {
        // This window sleeps for a while. The other one is opened before that, and closed soon after
        if (i < 100 || i > 245) ({ trip, recent: here } = recordFix(trip, fix, here, 'km'));
        if (i > 60 && i < 260) ({ trip, recent: there } = recordFix(trip, fix, there, 'km'));
      });
      assertDistance(trip, blocks.at(-1)!.driven / 1000);
    }
  });

  test('switching the unit on the way changes nothing', () => {
    for (const convert of [true, false]) {
      const before = record(startingAt(placeFrom(fixes[0])), fixes.slice(0, 200));
      const now = createLogbook(memoryStorage({ easylog_active_trip: before })).get();
      assertDistance(record(switchUnit(now, 'mi', convert).activeTrip!, fixes.slice(200), { unit: 'mi' }), KM / KM_PER_MILE);
    }
  });

  test('the route leads from the start to the end', () => {
    const { routeCoordinates: route } = record(startingAt(), fixes);
    assert.deepEqual(route![0], [fixes[0].latitude, fixes[0].longitude]);
    const [latitude, longitude] = route!.at(-1)!;
    const end = fixes.at(-1)!;
    assert.ok(Math.abs(latitude - end.latitude) < 0.0002 && Math.abs(longitude - end.longitude) < 0.0002);
  });

  test('a position that changes nothing gives back the same trip', () => {
    const standing = record(startingAt(placeFrom(fixes[0])), [fixes[0]]);
    assert.equal(recordFix(standing, { ...fixes[0], time: fixes[0].time + 5000 }, NO_FIXES, 'km').trip, standing);
  });

  test('a trip that an older version has begun goes on at the end of its route', () => {
    const [before, after] = [fixes.slice(0, 101), fixes.slice(101)];
    const old = { ...startingAt(placeFrom(fixes[0])), distance: (way[100].driven / 1000) * 0.985, routeCoordinates: before.map(({ latitude, longitude }) => [latitude, longitude] as [number, number]) };
    assertDistance(record(old, after), KM);
  });
});

describe('where a trip starts', () => {
  const rough = placeFrom({ ...east(fixes[0], 1400), accuracy: 1500 });

  test('without an exact place, the first exact position is the start', () => {
    for (const place of [undefined, rough]) {
      const trip = record(startingAt(place), [{ ...east(fixes[0], 1400), accuracy: 1500 }, ...fixes]);
      assert.deepEqual([trip.startLocation!.latitude, trip.startLocation!.longitude, trip.startLocation!.accuracy], [fixes[0].latitude, fixes[0].longitude, 5]);
      assert.deepEqual(trip.start.location, trip.startLocation);
      assert.deepEqual(trip.routeCoordinates![0], [fixes[0].latitude, fixes[0].longitude]);
      assertDistance(trip, KM);
    }
  });

  test('an address that the driver typed stays, and gets the coordinates', () => {
    const { startLocation } = record(startingAt({ latitude: 0, longitude: 0, address: 'Depot, gate 3' }), fixes.slice(0, 1));
    assert.deepEqual([startLocation!.address, startLocation!.latitude], ['Depot, gate 3', fixes[0].latitude]);
  });

  test('a better position within the circle of the first one is no way driven', () => {
    const first = { ...east(fixes[0], 60), accuracy: 80 };
    const standing = [first, ...Array.from({ length: 30 }, (_, i) => ({ ...fixes[0], time: fixes[0].time + i * 1000 }))];
    assert.equal(record(startingAt(), standing).distance, 0);
    assert.equal(record(startingAt(placeFrom(first)), standing.slice(1)).distance, 0);
  });
});

test('a rough position only replaces an exact place when the car cannot be there any more', () => {
  const exact = { ...placeFrom(fixes[0]), address: '14 King St, Rockdale NSW' };
  const near = nextPlace(exact, { ...east(fixes[0], 900), accuracy: 1500 });
  assert.equal(near, exact);
  const far = nextPlace(exact, { ...east(fixes[0], 4000), accuracy: 1500 });
  assert.equal(far.accuracy, 1500);
  assert.equal(nextPlace(exact, east(fixes[0], 30)).address, exact.address);
});

test('a phone that does not know its speed says so in many ways', () => {
  const reported = (speed: number | null) => fixFrom({ coords: { latitude: 1, longitude: 2, accuracy: 5, speed }, timestamp: 7 } as GeolocationPosition);
  for (const speed of [null, NaN, -1]) assert.equal(reported(speed).speed, null);
  assert.deepEqual(reported(0), { latitude: 1, longitude: 2, accuracy: 5, speed: 0, time: 7 });
});

describe('Android counts the distance', () => {
  const byCar = startingAt(placeFrom(fixes[0]), { triggerSource: 'bluetooth' });
  const follow = (trip: Trip, ...kms: number[]) => kms.reduce((newest, km) => recordAndroidDistance(newest, km, 'km'), trip);

  test('a trip that the car started has the distance of the drive', () => {
    assert.equal(follow(byCar, 0, 0.4, 12.7).distance, 12.7);
  });

  test('a drive that goes on after a stop is added, because Android begins at 0 again', () => {
    assert.equal(follow(byCar, 0, 12.7, 0, 3.1, 3.1).distance!.toFixed(3), '15.800');
  });

  test('the distance never falls, and nothing is written while the car stands', () => {
    const ahead = { ...byCar, distance: 5 };
    assert.equal(follow(ahead, 4.8).distance, 5);
    const standing = follow(byCar, 12.7);
    assert.equal(follow(standing, 12.7), standing);
    const inMiles = recordAndroidDistance({ ...byCar }, 12.7, 'mi');
    assert.equal(recordAndroidDistance(inMiles, 12.7, 'mi'), inMiles);
  });

  test('the kilometres before the car connected are kept', () => {
    const before = { ...startByHand(startingAt(placeFrom(fixes[0])), null, 'km'), distance: 2 };
    const trip = follow(before, 0, 5);
    assert.deepEqual([trip.distance, trip.kmBeforeCar], [7, 2]);
    // The page was closed while the car connected, before it had any position
    assert.equal(follow(startByHand(startingAt(), null, 'km'), 8).distance, 8);
  });

  test('a trip that is started by hand during a drive goes on from its own distance', () => {
    const trip = startByHand(startingAt(placeFrom(fixes[0])), 8, 'km');
    assert.deepEqual([trip.distance, follow(trip, 8.5).distance, follow(trip, 8.5).kmBeforeCar], [0, 0.5, -8]);
    // Older versions did not note where Android's count was
    assert.equal(follow(startingAt(placeFrom(fixes[0])), 8, 8.5).distance, 0.5);
  });

  test('a trip that is started by hand just after driving off is the whole drive', () => {
    const trip = startByHand(startingAt(placeFrom(fixes[0])), 0.4, 'mi');
    assert.deepEqual([trip.distance!.toFixed(3), trip.kmBeforeCar], ['0.249', 0]);
    assert.equal(recordAndroidDistance(trip, 16.09344, 'mi').distance!.toFixed(3), '10.000');
  });

  test('a trip that goes on after Android has ended its recording keeps every kilometre', () => {
    const first = follow(byCar, 0, 12.7);
    // The car was gone for a while. The app itself has counted 0.6 km since then.
    const back = goOn({ ...withCarGone(first, stopNow(first, null, 'km')), distance: 13.3 });
    assert.equal(back.recording!.carGone, undefined);
    assert.equal(follow(back, 0.1, 3).distance!.toFixed(1), '16.3');
    assert.equal(follow(back, 14).distance!.toFixed(1), '27.3');
  });

  test('the positions only draw the route meanwhile', () => {
    let trip = follow(byCar, 0.2);
    let recent = NO_FIXES;
    for (const fix of fixes) ({ trip, recent } = recordFix(trip, fix, recent, 'km', true));
    assert.equal(trip.distance, 0.2);
    assert.ok(trip.routeCoordinates!.length > 20);
  });
});

describe('ending a trip', () => {
  const trip = record(startingAt(), fixes);
  const stop = stopNow(trip, lastPlaceOf(trip), 'km');

  test('it ends where and when the car stopped, not where the driver walked to', () => { // 5.0 km driven, 4.9 counted
    const walk = Array.from({ length: 30 }, (_, i) => ({ ...east(fixes.at(-1)!, i * 1.4), speed: 1.4, time: fixes.at(-1)!.time + i * 1000 }));
    const walked = record(withCarGone(trip, stop), walk);
    assert.ok(walked.distance! > trip.distance!);

    const ended = finishTrip(walked, stop, 'km');
    assert.deepEqual([ended.status, ended.verificationStatus, ended.distance, ended.end!.value], ['completed', 'pending', 4.9, 45215]);
    assert.equal(ended.end!.timestamp, stop.time);
    assert.deepEqual(ended.endLocation, stop.location);
    assert.deepEqual(ended.routeCoordinates, trip.routeCoordinates);
    assert.equal(ended.recording, undefined);
  });

  test('a phone that slept until the car was parked counts the way there', () => {
    let [driving, recent] = [startingAt(placeFrom(fixes[0])), NO_FIXES];
    for (const fix of [...fixes.slice(0, 60), fixes.at(-1)!]) ({ trip: driving, recent } = recordFix(driving, fix, recent, 'km'));
    assertDistance(driving, way[59].driven / 1000); // one position alone can be wrong
    assert.ok(Math.abs(stopNow(driving, null, 'km', recent).km / KM - 1) <= 0.02);
    // While Android counts, it says how far the drive went
    const byAndroid = recordAndroidDistance(driving, 1, 'km');
    assert.equal(stopNow(byAndroid, null, 'km', recent).km, byAndroid.distance);
  });

  test('the address of an earlier place is not taken over', () => {
    const { location } = stopNow(trip, { ...placeFrom(fixes.at(-1)!), address: '1 Earlier St, Sydney NSW' }, 'km');
    assert.match(location!.address!, /^-33\.\d+°, 15\d\.\d+°$/);
    // A rough position does not say where the trip ended
    assert.equal(stopNow(trip, { ...placeFrom(fixes[0]), accuracy: 1500 }, 'km').location, undefined);
  });

  test('only a moment without a metre driven, started by the car, is a false start', () => {
    const started = Date.now() - 20_000;
    const byCar = startingAt(undefined, { triggerSource: 'bluetooth', start: { value: 45210, timestamp: new Date(started).toISOString() } });
    const isFalse = (trip: Trip) => isFalseStart(trip, stopNow(trip, null, 'km'), 'km');
    assert.equal(isFalse(byCar), true);
    assert.equal(isFalse({ ...byCar, distance: 0.1 }), false);
    assert.equal(isFalse({ ...byCar, triggerSource: undefined }), false);
    assert.equal(isFalse({ ...byCar, start: { ...byCar.start, timestamp: new Date(started - 60_000).toISOString() } }), false);
  });
});

test('when the car starts the trip while the driver fills in the form, both are one trip', () => {
  const running = record(startingAt(undefined, { id: 'car', triggerSource: 'bluetooth' }), fixes.slice(0, 60));
  const own = startingAt(undefined, { id: 'form', clientName: 'Smith & Co', tripType: 'personal', isTypeChosen: true, start: { value: 45300, timestamp: new Date(fixes[59].time).toISOString() } });
  const trip = takeOverCarTrip(withCarGone(running, stopNow(running, null, 'km')), own);
  assert.deepEqual([trip.id, trip.clientName, trip.tripType, trip.isTypeChosen, trip.start.value], ['car', 'Smith & Co', 'personal', true, 45300]);
  assert.deepEqual([trip.start.timestamp, trip.distance, trip.startLocation], [running.start.timestamp, running.distance, running.startLocation]);
  // The car was gone again before the driver tapped Start. The trip goes on all the same.
  assert.deepEqual([trip.triggerSource, trip.recording!.carGone, typeof trip.recording!.goesOnSince], [undefined, undefined, 'string']);
  assertDistance(record(trip, fixes.slice(60)), KM);

  const typed = takeOverCarTrip(running, { ...own, startLocation: { latitude: 0, longitude: 0, address: 'Depot, gate 3' } });
  assert.deepEqual([typed.startLocation!.address, typed.startLocation!.latitude], ['Depot, gate 3', fixes[0].latitude]);
});
