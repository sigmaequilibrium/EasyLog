import { calculateDistance } from './gpsService';

// Counts the kilometres of a drive from the positions that the phone reports, one after another.
//
// Only the way between two places counts, and those are at least one step apart. So the noise in the positions adds
// next to nothing, neither on the road nor at a red light. Nothing is rounded here: a rounding error in every step
// would add up to a wrong distance.

/** A position that the phone reported. */
export interface Fix {
  latitude: number;
  longitude: number;
  /** In metres */
  accuracy: number;
  /** In metres per second, or null when the phone does not say */
  speed: number | null;
  /** When the phone was there, in milliseconds */
  time: number;
}

/** The place up to which a drive is counted, and the kilometres up to there. Counting goes on from it after a reload. */
export interface CountedPlace {
  latitude: number;
  longitude: number;
  time: number;
  km: number;
}

/** The positions of the last seconds. They are lost in a reload, and then the counting goes on without them. */
export interface RecentFixes {
  trusted: Fix[];
  /** Positions too far away to be true, unless the next ones agree with them */
  doubtful: Fix[];
}

export interface DriveDistance extends RecentFixes {
  /** Up to the newest position. It never falls. */
  km: number;
  counted: CountedPlace | null;
}

export const NO_FIXES: RecentFixes = { trusted: [], doubtful: [] };

/** Rougher positions, in metres, do not count. They come from reflections between houses, and jump. */
export const MAX_FIX_ACCURACY = 18;

const MIN_STEP = 18; // metres
const MIN_STEP_AFTER_GAP = 50; // metres
const STOPPED_BELOW = 3.2; // km/h
const IMPOSSIBLE_ABOVE = 160; // km/h
const RECENT = 10_000; // milliseconds
const COMPENSATION = 0.985; // for the curves of the road and the jitter of the positions

type Place = Pick<Fix, 'latitude' | 'longitude'>;

export const metresBetween = (from: Place, to: Place): number =>
  calculateDistance(from.latitude, from.longitude, to.latitude, to.longitude) * 1000;

const speedBetween = (from: Place & { time: number }, to: Fix): number =>
  (metresBetween(from, to) / Math.max(1, (to.time - from.time) / 1000)) * 3.6;

const kmBetween = (from: Place, to: Place): number => (metresBetween(from, to) / 1000) * COMPENSATION;

const placeOf = ({ latitude, longitude, time }: Fix, km: number): CountedPlace => ({ latitude, longitude, time, km });

/** Takes in the next position. Returns the same object when the position says nothing about the distance. */
export function countFix(drive: DriveDistance, fix: Fix): DriveDistance {
  if (!(fix.accuracy > 0 && fix.accuracy <= MAX_FIX_ACCURACY)) return drive;
  const { km, counted } = drive;
  if (!counted) return { km, counted: placeOf(fix, km), trusted: [fix], doubtful: [] };

  const before = drive.trusted.at(-1);
  if (speedBetween(before ?? counted, fix) > IMPOSSIBLE_ABOVE) {
    const last = drive.doubtful.at(-1);
    const doubtful = last && speedBetween(last, fix) <= IMPOSSIBLE_ABOVE ? [...drive.doubtful, fix] : [fix];
    if (doubtful.length < 3) return { ...drive, doubtful };
    // Three in a row agree, so the place before them was wrong. The way from there was never driven.
    return { km, counted: placeOf(fix, km), trusted: doubtful, doubtful: [] };
  }

  const recent = drive.trusted.filter(({ time }) => fix.time - time <= RECENT);
  const trusted = [...recent, fix];
  const distance = metresBetween(counted, fix);
  const isAfterGap = recent.length === 0;

  let hasMoved: boolean;
  let reached: Fix | undefined;
  if (fix.speed !== null) {
    // Fast enough now or at the position before: the car can have stopped in between
    hasMoved = Math.max(fix.speed, before?.speed ?? 0) * 3.6 >= STOPPED_BELOW;
    if (hasMoved && distance >= Math.max(MIN_STEP, 1.5 * fix.accuracy)) reached = fix;
  } else {
    // The phone does not say whether the car moves. So a single position is no proof: the one after it has to agree.
    const step = Math.max(MIN_STEP, 3 * fix.accuracy);
    hasMoved = speedBetween(recent[0] ?? before ?? counted, fix) >= STOPPED_BELOW && (distance < step || (!!before && metresBetween(counted, before) >= step));
    if (hasMoved && distance >= step) reached = before;
  }
  // The car can stand still again when the positions come back, for example after a tunnel or a reload
  if (isAfterGap && distance >= Math.max(MIN_STEP_AFTER_GAP, 3 * fix.accuracy)) reached = fix;

  const next = reached ? placeOf(reached, counted.km + kmBetween(counted, reached)) : counted;
  return { km: reached || hasMoved ? Math.max(km, next.km + kmBetween(next, fix)) : km, counted: next, trusted, doubtful: [] };
}
