import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { atEnd, countFix, NO_FIXES, type DriveDistance, type Fix } from '../../services/driveDistance';
import { drive, parked, positionsOf, sharedDrives, straight, walkAround, WAYS, type Phone, type Second } from '../support/drive';

const START: DriveDistance = { km: 0, counted: null, ...NO_FIXES };

/** Counts one position after another. The distance must never fall on the way. */
const count = (fixes: Fix[], from = START): DriveDistance =>
  fixes.reduce((before, fix) => {
    const after = countFix(before, fix);
    assert.ok(after.km >= before.km, `${after.km} after ${before.km}`);
    return after;
  }, from);

const metres = (fixes: Fix[]) => count(fixes).km * 1000;

/** A phone may add 2 percent to a drive or lose 2 percent of it, a worse one some more. */
const assertCounted = (counted: number, driven: number, label = '', mostLost = 2) => {
  const percent = (counted / driven - 1) * 100;
  assert.ok(percent <= 2 && percent >= -mostLost, `${label} ${counted.toFixed(0)} m counted for ${driven.toFixed(0)} m: ${percent.toFixed(2)} %`);
};

describe('the drives that the Android service counts, too', () => {
  for (const { name, really, counted, reports } of sharedDrives()) {
    test(name, () => {
      const drive = reports.reduce<DriveDistance>((before, report) => {
        const after = report === 'restart' ? { ...before, ...NO_FIXES } : countFix(before, report);
        assert.ok(after.km >= before.km, `${after.km} after ${before.km}`);
        return after;
      }, START);
      const here = (atEnd(drive).km * 1000) / 0.985;
      assert.ok(Math.abs(here - counted) < 0.06, `${here} m here, ${counted} m there`);
      assert.ok(Math.abs(counted - really) <= 0.03 * really + 5, `${counted} m counted for ${really} m`);
    });
  }
});

const phones: [string, Phone][] = [
  ['exact positions', {}],
  ['exact positions without a speed', { hasSpeed: false }],
  ['positions that are 3 m off', { noise: 3 }],
  ['positions that are 3 m off, without a speed', { noise: 3, hasSpeed: false }]
];

for (const [phoneName, phone] of phones) {
  describe(`a phone with ${phoneName}`, () => {
    for (const [wayName, way] of Object.entries(WAYS)) {
      test(`${wayName}: within 2 percent`, () => assertCounted(metres(positionsOf(way, phone)), way.at(-1)!.driven));
    }
  });
}

test('the stops at red lights cost nothing', () => {
  const [withStops, without] = [true, false].map(isStopping =>
    drive(Array.from({ length: 6 }, () => [{ kmh: 60, metres: 780 }, ...(isStopping ? [{ kmh: 0, seconds: 25 }] : [])]).flat().concat({ kmh: 0, seconds: 5 }))
  );
  const share = (way: Second[]) => metres(positionsOf(way)) / way.at(-1)!.driven;
  assert.ok(Math.abs(share(withStops) - share(without)) < 0.001);
});

describe('a parked car', () => {
  for (const noise of [3, 6]) {
    test(`an hour of positions that are ${noise} m off adds nothing`, () => {
      for (let seed = 1; seed <= 5; seed++) {
        assert.equal(metres(positionsOf(parked(3600), { noise, accuracy: noise * 1.7, seed })), 0);
        // Without a speed, less than the 50 m that would show up as 0.1 km
        assert.ok(metres(positionsOf(parked(3600), { noise, accuracy: noise * 1.7, seed, hasSpeed: false })) < 50);
      }
    });
  }

  test('starting the app again and again adds nothing', () => {
    for (const hasSpeed of [true, false]) {
      let state = START;
      positionsOf(parked(3600), { noise: 3, hasSpeed }).forEach((fix, second) => {
        state = countFix(second % 60 === 0 ? { ...state, ...NO_FIXES } : state, fix);
      });
      assert.ok(state.km < 0.05, `${state.km} km`);
    }
  });
});

describe('positions are missing', () => {
  const [way, driven] = [straight(80), 3000];
  const fixes = positionsOf(way, { noise: 3 });

  test('a tunnel of a minute', () => assertCounted(metres(fixes.filter((_, second) => second < 40 || second > 100)), way.at(-1)!.driven));

  test('a minute of rough positions between tall houses', () => {
    const rough = fixes.map((fix, second) => (second < 40 || second > 100 ? fix : { ...fix, latitude: fix.latitude + 0.0006 * (second % 3), accuracy: 60 }));
    assertCounted(metres(rough), way.at(-1)!.driven);
  });

  test('a tunnel right before the car stops', () => {
    const last = way.findIndex(({ driven: soFar }) => soFar > driven - 600);
    const parkedAt = { ...fixes.at(-1)!, speed: 0 };
    const afterwards = Array.from({ length: 30 }, (_, i) => ({ ...parkedAt, time: parkedAt.time + i * 1000 }));
    assertCounted(metres([...fixes.slice(0, last), ...afterwards]), way.at(-1)!.driven);
  });
});

describe('the app starts again during a drive', () => {
  for (const hasSpeed of [true, false]) {
    test(`every half minute, on a phone ${hasSpeed ? 'with' : 'without'} a speed`, () => {
      for (const [name, way] of Object.entries(WAYS)) {
        // Only the kilometres and the place up to which they are counted survive
        let state = START;
        positionsOf(way, { hasSpeed }).forEach((fix, second) => {
          state = countFix(second % 30 === 0 ? { ...state, ...NO_FIXES } : state, fix);
        });
        assertCounted(state.km * 1000, way.at(-1)!.driven, name);
      }
    });
  }

  test('after ten minutes on the motorway, the straight way to the new place counts', () => {
    const way = drive([{ kmh: 100, metres: 20_000 }, { kmh: 0, seconds: 5 }]);
    const fixes = positionsOf(way);
    const before = count(fixes.slice(0, 60));
    const after = count(fixes.slice(660), { ...before, ...NO_FIXES });
    assertCounted(after.km * 1000, way.at(-1)!.driven);
  });
});

describe('a wrong position', () => {
  const way = straight(60);
  const fixes = positionsOf(way);
  const far = (fix: Fix): Fix => ({ ...fix, latitude: fix.latitude + 0.02 }); // 2.2 km

  test('one that is 2 km off is left out', () => {
    assertCounted(metres(fixes.map((fix, second) => (second === 100 ? far(fix) : fix))), way.at(-1)!.driven);
  });

  test('the way back from a wrong first position is not counted', () => {
    assertCounted(metres([far(fixes[0]), ...fixes.slice(1)]), way.at(-1)!.driven);
  });

  test('one without an accuracy, or with a rough one, changes nothing', () => {
    const drive = count(fixes.slice(0, 50));
    for (const accuracy of [NaN, 0, 18.1, 2500]) assert.equal(countFix(drive, { ...far(fixes[50]), accuracy }), drive);
  });
});

describe('a phone that is never exact', () => {
  for (const [accuracy, noise] of [[25, 6], [60, 15]]) {
    test(`positions that are ${accuracy} m off at most`, () => {
      for (const hasSpeed of [true, false]) {
        for (const kmh of [50, 100]) {
          const way = straight(kmh);
          assertCounted(metres(positionsOf(way, { accuracy, noise, hasSpeed })), way.at(-1)!.driven, `${kmh} km/h, ${hasSpeed}`, 6);
        }
      }
    });
  }
});

describe('a phone with a wrong speed', () => {
  const wrong: [string, (speed: number) => number][] = [
    ['always 0', () => 0],
    ['in km/h instead of metres per second', speed => speed * 3.6],
    ['half too high', speed => speed * 1.5],
    ['a third too low', speed => speed * 0.67]
  ];
  for (const [name, change] of wrong) {
    test(name, () => {
      for (const [wayName, way] of Object.entries(WAYS)) {
        const fixes = positionsOf(way, { noise: 2 }).map(fix => ({ ...fix, speed: change(fix.speed!) }));
        assertCounted(metres(fixes), way.at(-1)!.driven, wayName, 5);
      }
    });
  }
});

describe('nobody drives', () => {
  test('a driver who walks around the car adds almost nothing', () => {
    for (const hasSpeed of [true, false]) {
      for (let seed = 1; seed <= 5; seed++) {
        const counted = metres(positionsOf(walkAround(900), { noise: 2, hasSpeed, seed }));
        assert.ok(counted < 40, `${counted} m`);
      }
    }
  });

  test('a phone that moves the car to the other side of the houses adds nothing', () => {
    const way = straight(50);
    const moved = positionsOf(way, { noise: 1 }).map((fix, second) => (second < 100 ? fix : { ...fix, longitude: fix.longitude + 0.002 })); // 185 m
    assertCounted(metres(moved), way.at(-1)!.driven);
  });
});

describe('the end of a drive', () => {
  const way = straight(100);
  const fixes = positionsOf(way);
  const [awake, parkedAt] = [count(fixes.slice(0, 40)), fixes.at(-1)!];

  test('one position after the phone has slept counts, because no other one follows', () => {
    const drive = countFix(awake, parkedAt);
    assert.equal(drive.km, awake.km);
    assertCounted(atEnd(drive).km * 1000, way.at(-1)!.driven);
  });

  test('one position that jumps away does not', () => {
    const drive = count(fixes);
    const far = { ...parkedAt, latitude: parkedAt.latitude + 0.02, time: parkedAt.time + 1000 };
    assert.equal(atEnd(countFix(drive, far)).km, drive.km);
  });
});
