import { readFileSync } from 'node:fs';
import type { Fix } from '../../services/driveDistance';

// Simulated drives: the way that a car really takes, and what a phone in it reports.

/** One second of a drive: how far the car is to the east and north of its start, and how far it has driven, in metres. */
export interface Second {
  east: number;
  north: number;
  metresPerSecond: number;
  driven: number;
}

interface Leg {
  kmh: number;
  metres?: number;
  seconds?: number;
  /** Radius of the curve in metres. A negative one turns left. Without it, the road is straight. */
  radius?: number;
}

const STEPS_PER_SECOND = 10;

/** Drives one leg after another. The car needs its time to speed up and to slow down. */
export function drive(legs: Leg[]): Second[] {
  let [east, north, heading, speed, driven, steps] = [0, 0, 0.3, 0, 0, 0];
  const way: Second[] = [{ east, north, metresPerSecond: 0, driven }];
  const move = ({ kmh, radius }: Leg) => {
    const wanted = kmh / 3.6;
    speed = speed < wanted ? Math.min(wanted, speed + 2 / STEPS_PER_SECOND) : Math.max(wanted, speed - 2.5 / STEPS_PER_SECOND);
    const metres = speed / STEPS_PER_SECOND;
    if (radius) heading += metres / radius;
    east += Math.sin(heading) * metres;
    north += Math.cos(heading) * metres;
    driven += metres;
    if (++steps % STEPS_PER_SECOND === 0) way.push({ east, north, metresPerSecond: speed, driven });
  };
  for (const leg of legs) {
    const [until, end] = [driven + (leg.metres ?? 0), steps + (leg.seconds ?? 0) * STEPS_PER_SECOND];
    while (driven < until || steps < end || (leg.kmh === 0 && speed > 0)) move(leg);
  }
  return way;
}

export const parked = (seconds: number): Second[] => Array.from({ length: seconds }, () => ({ east: 0, north: 0, metresPerSecond: 0, driven: 0 }));

/** The driver walks around the parked car, loads it and waits. */
export const walkAround = (seconds: number): Second[] =>
  Array.from({ length: seconds }, (_, second) => {
    const [angle, metres] = [second / 15, 12 + 8 * Math.sin(second / 40)];
    return { east: metres * Math.sin(angle), north: metres * Math.cos(angle), metresPerSecond: 1, driven: 0 };
  });

const repeat = (count: number, legs: (i: number) => Leg[]): Leg[] => Array.from({ length: count }, (_, i) => legs(i)).flat();
const stop = (seconds: number): Leg => ({ kmh: 0, seconds });
const quarterTurn = (radius: number): Leg => ({ kmh: 25, metres: (Math.PI / 2) * Math.abs(radius), radius });

/** 3 km on a straight road */
export const straight = (kmh: number): Second[] => drive([{ kmh, metres: 3000 }, stop(5)]);

export const WAYS: Record<string, Second[]> = {
  ...Object.fromEntries([20, 30, 40, 50, 60, 80, 90, 100, 110, 130].map(kmh => [`${kmh} km/h`, straight(kmh)])),
  'six traffic lights': drive(repeat(6, () => [{ kmh: 60, metres: 780 }, stop(25)])),
  'stop and go': drive(repeat(30, i => [{ kmh: 15 + ((i * 7) % 20), metres: 40 + ((i * 13) % 50) }, stop(8)])),
  'city blocks': drive(repeat(8, i => [{ kmh: 50, metres: 260 }, quarterTurn(i % 3 ? 14 : -14), { kmh: 50, metres: 200 }, stop(20)])),
  'a winding road': drive(repeat(30, i => [{ kmh: 60, metres: 120, radius: i % 2 ? 140 : -140 }]).concat(stop(5))),
  'a school run of 900 m': drive([{ kmh: 45, metres: 400 }, stop(20), quarterTurn(14), { kmh: 45, metres: 480 }, stop(5)])
};

export interface Phone {
  /** How far the reported positions are off, in metres. Each one is off in another direction. */
  noise?: number;
  accuracy?: number;
  /** False for a phone or browser that reports no speed */
  hasSpeed?: boolean;
  seed?: number;
}

/** Numbers between 0 and 1 that look random but are the same in every run. */
const randomFrom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
};

const START = { latitude: -33.8, longitude: 151, time: Date.parse('2026-12-24T10:00:00+11:00') };
const METRES_PER_DEGREE = (Math.PI * 6_371_000) / 180;

const placeAt = (north: number, east: number) => ({
  latitude: START.latitude + north / METRES_PER_DEGREE,
  longitude: START.longitude + east / (METRES_PER_DEGREE * Math.cos((START.latitude * Math.PI) / 180))
});

/** What a phone reports during a drive: a position every second. */
export function positionsOf(way: Second[], { noise = 0, accuracy = 5, hasSpeed = true, seed = 1 }: Phone = {}): Fix[] {
  const random = randomFrom(seed);
  const error = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()); // normal distribution
  return way.map(({ east, north, metresPerSecond }, second) => ({
    ...placeAt(north + noise * error(), east + noise * error()),
    accuracy,
    speed: hasSpeed ? Math.max(0, metresPerSecond + (noise ? 0.15 * error() : 0)) : null,
    time: START.time + second * 1000
  }));
}

export interface SharedDrive {
  name: string;
  /** In metres */
  really: number;
  counted: number;
  reports: (Fix | 'restart')[];
}

/** The drives in drives.txt. The Android service has to count them the same, too. */
export function sharedDrives(): SharedDrive[] {
  const drives: SharedDrive[] = [];
  for (const line of readFileSync(new URL('./drives.txt', import.meta.url), 'utf8').split('\n')) {
    const [, name, really, counted] = /^drive (.+) \| really (\d+) \| counted ([\d.]+)$/.exec(line) ?? [];
    if (name) drives.push({ name, really: Number(really), counted: Number(counted), reports: [] });
    else if (line === 'restart') drives.at(-1)!.reports.push(line);
    else if (line && !line.startsWith('#')) {
      const [second, east, north, accuracy, speed] = line.split(' ').map(Number); // the speed is NaN for a -
      drives.at(-1)!.reports.push({ ...placeAt(north, east), accuracy, speed: speed >= 0 ? speed : null, time: START.time + second * 1000 });
    }
  }
  return drives;
}
