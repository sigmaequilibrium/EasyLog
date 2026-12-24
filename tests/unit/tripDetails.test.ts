import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { photosOf, replacePhotos, withPhotosOf } from '../../services/photoStore';
import { simplifyRoute, type Route } from '../../services/route';
import { fillMissingAddresses, isMissingAddress, withAddress } from '../../services/tripLocations';
import { totalDistance } from '../../services/units';
import { trip } from '../support/trip';

describe('addresses that are looked up later', () => {
  const noAddress = trip('t1', {
    startLocation: { latitude: -33.95, longitude: 151.14, address: 'Resolving start address...' },
    endLocation: undefined,
    end: { ...trip('t1').end!, location: { latitude: -33.8, longitude: 151, address: '-33.8000°, 151.0000°' } }
  });

  test('fill in what is missing, at the odometer readings as well', () => {
    assert.equal(isMissingAddress(noAddress, 'start') && isMissingAddress(noAddress, 'end'), true);
    const filled = fillMissingAddresses(noAddress, { start: '14 King St, Rockdale', end: '2 End St, Ryde' });
    assert.deepEqual(filled.startLocation, { latitude: -33.95, longitude: 151.14, address: '14 King St, Rockdale' });
    assert.deepEqual(filled.endLocation, { latitude: -33.8, longitude: 151, address: '2 End St, Ryde' });
    assert.equal(filled.start.location?.address, '14 King St, Rockdale');
    assert.equal(filled.end!.location?.address, '2 End St, Ryde');
  });

  test('never replace an address that the driver has chosen in the meantime', () => {
    const chosen = withAddress(noAddress, 'start', 'Our workshop');
    const filled = fillMissingAddresses(chosen, { start: '14 King St, Rockdale', end: '2 End St, Ryde' });
    assert.equal(filled.startLocation!.address, 'Our workshop');
    assert.equal(filled.endLocation!.address, '2 End St, Ryde');
  });
});

describe('photos', () => {
  const withPhotos = trip('t1', { start: { ...trip('t1').start, imageUrl: 'data:a' }, end: { ...trip('t1').end!, imageUrl: 'data:b' } });

  test('can be replaced by references without touching the rest', () => {
    const moved = replacePhotos(withPhotos, (url) => `photo:${url.slice(-1)}`);
    assert.deepEqual(photosOf(moved), ['photo:a', 'photo:b']);
    assert.deepEqual(replacePhotos(moved, (url) => `data:${url.slice(-1)}`), withPhotos);
  });

  test('come back from another version of the trip only where there is none', () => {
    const newEnd = trip('t1', { end: { ...trip('t1').end!, imageUrl: 'data:new' } });
    assert.deepEqual(photosOf(withPhotosOf(newEnd, withPhotos)), ['data:a', 'data:new']);
  });
});

describe('a recorded route', () => {
  // North for 2 km with a point every 10 metres, then east for 2 km
  const route: Route = Array.from({ length: 401 }, (_, i) => [-33.8 + Math.min(i, 200) * 0.00009, 151 + Math.max(0, i - 200) * 0.000108]);

  test('keeps its corners and loses the points in between', () => {
    const thin = simplifyRoute(route, 10);
    assert.deepEqual(thin.length, 3);
    assert.deepEqual(thin[1], [-33.782, 151]);
  });

  test('never moves further from the drive than the tolerance', () => {
    const curve: Route = Array.from({ length: 300 }, (_, i) => [-33.8 + Math.sin(i / 30) * 0.01, 151 + i * 0.0001]);
    const thin = simplifyRoute(curve, 10);
    assert.ok(thin.length > 10 && thin.length < 100, String(thin.length));
    const metres = ([latA, lonA]: [number, number], [latB, lonB]: [number, number]) => Math.hypot((latA - latB) * 111_195, (lonA - lonB) * 92_400);
    for (const point of curve) {
      // The nearest of many points on the thinned line
      const nearest = Math.min(...thin.slice(1).flatMap((to, i) => Array.from({ length: 101 }, (_, k): number => metres(point, [thin[i][0] + ((to[0] - thin[i][0]) * k) / 100, thin[i][1] + ((to[1] - thin[i][1]) * k) / 100]))));
      assert.ok(nearest < 13, String(nearest));
    }
  });
});

test('a total is the sum of the distances that the trips show', () => {
  // 0.1 + 0.2 is 0.30000000000000004 in JavaScript
  assert.equal(totalDistance([0.1, 0.2, 12.345678901].map((distance, i) => trip(`t${i}`, { distance }))), 12.6);
});
