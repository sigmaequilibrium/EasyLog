import { calculateDistance, MAX_PLACE_ACCURACY } from './gpsService';

// Counts the kilometres of a drive from the positions that the phone reports, one after another. The service of the
// Android app counts by the same rule (DriveDistance.kt), and so does the app in the repository Easylog-android-. A
// change here belongs there too: tests/support/drives.txt holds drives that have to give the same distance everywhere.
//
// A phone that knows its speed says how far the car goes from one position to the next, bends included. That way
// counts, and the places only check it. When they show that the speed is wrong, the way through the places counts
// instead, also for the stretch since the doubt began. Without a speed, the places are all there is. They count in
// steps that are longer than their noise.
//
// Below 10 km/h, the driver may be walking around a parked car. That way counts as far as the places confirm it.
//
// A position where the car cannot be is left out. When the next two agree with it, the phone has moved the car to
// another place, as it does between high houses. Nobody drove that way, so it does not count either. After a silence of
// the phone it does: in a tunnel or while the app was closed, the car drove on, and the straight line counts.
//
// Nothing is rounded here: a rounding error in every step would add up to a wrong distance.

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
  /** In metres. A trip from an older version does not have it. */
  accuracy?: number;
  time: number;
  km: number;
}

/** A position where the car was. `way` is how far it had gone by then, in metres, as far as the speed tells it. */
interface CarFix extends Fix {
  way: number;
}

/** The way below 10 km/h that does not count yet */
interface SlowWay {
  /** Where it began */
  from: CarFix;
  /** In metres, as the speed tells it */
  way: number;
  /** How far from there the way is counted already, in metres */
  far: number;
  /** How far the car has gone at speed since then, in metres */
  run: number;
}

/** What the counting remembers of the last minutes. It is lost in a reload, and then the counting goes on without it. */
export interface RecentFixes {
  /** The counted place that all this belongs to */
  counted?: CountedPlace | null;
  /** Where the car was in the last seconds, the newest position last */
  trusted: CarFix[];
  /** Positions where the car cannot be, unless the next ones agree with them */
  doubtful: Fix[];
  /** Where the car was at speed since the counted place and the last check. This shows the bends of the road. */
  road: CarFix[];
  /** The way up to the counted place, in metres */
  countedWay: number;
  /** How long the phone takes from one position to the next while the car moves, in seconds. 0 while that is unknown */
  interval: number;
  /** How far the positions jump to and fro, in metres */
  jitter: number;
  /** Where the phone began to say its speed at every position. Null when it always did */
  toldFrom: CarFix | null;
  slow: SlowWay | null;
  /** Where the car stood before it went on slowly, as the places show it, and how far from there the way is counted */
  stand: { from: CarFix; far: number } | null;
  /** Where the places have checked the speed last, and how many positions came since */
  checked: { at: CarFix; fixes: number } | null;
  /** Goes up with every check that finds the speed wrong, and down with every other one */
  doubt: number;
  /** How much farther than the places the speed has gone since the doubt began, in metres */
  lead: number;
  /** How much farther than the speed the places have gone, in metres */
  behind: number;
}

export interface DriveDistance extends RecentFixes {
  /** Up to the newest position. It never falls. */
  km: number;
  counted: CountedPlace | null;
}

export const NO_FIXES: RecentFixes = {
  trusted: [],
  doubtful: [],
  road: [],
  countedWay: 0,
  interval: 0,
  jitter: 2,
  toldFrom: null,
  slow: null,
  stand: null,
  checked: null,
  doubt: 2, // the first check decides whether the speed counts
  lead: 0,
  behind: 0
};

const EXACT = 18; // metres. Rougher positions come from reflections between houses or from the network
const SLOW = 10 / 3.6; // metres per second, faster than a driver on foot
const STANDING = 0.9; // metres per second. Below that, the speed of a phone that lies still is noise
const FASTEST = 160 / 3.6; // metres per second
const SILENCE = 12; // seconds
const RECENT = 12; // seconds
const NEARBY = 100; // metres. A driver who walks around the car stays closer
const WRONG = 3; // from this doubt on, the places count
const SMALL = 3; // metres. The way around a stop is not longer, and it always counts
const COMPENSATION = 0.985; // the logbook may be a little short, but never too long

type Place = Pick<Fix, 'latitude' | 'longitude'>;

export const metresBetween = (from: Place, to: Place): number =>
  calculateDistance(from.latitude, from.longitude, to.latitude, to.longitude) * 1000;

const isSamePlace = (one: Place, other: Place): boolean => one.latitude === other.latitude && one.longitude === other.longitude;

const secondsBetween = (from: { time: number }, to: { time: number }): number => Math.max(0, (to.time - from.time) / 1000);

const kmOf = (metres: number): number => (metres / 1000) * COMPENSATION;

const errorOf = (from: Fix, to: Fix): number => Math.max(from.accuracy, to.accuracy);

const isRough = ({ accuracy }: Fix): boolean => accuracy > EXACT;

/** The shortest way that counts, in metres. Noise cannot fake it. It has more time to try while the car is slow. */
const stepFor = (from: Fix, to: Fix, isFast: boolean): number =>
  isFast ? Math.max(30, 2.5 * errorOf(from, to)) : Math.max(50, 4 * errorOf(from, to));

const placeOf = ({ latitude, longitude, accuracy, time }: Fix, km: number): CountedPlace => ({ latitude, longitude, accuracy, time, km });

const countedFix = ({ counted, countedWay }: DriveDistance): CarFix => ({ accuracy: 0, ...counted!, speed: null, way: countedWay });

/** The last position of the car. After a reload, that is the counted place. */
const lastOf = (drive: DriveDistance): CarFix => drive.trusted.at(-1) ?? countedFix(drive);

/** The newest position that is at least three seconds older. A closer one says more about the noise than about the way. */
const earlierThan = (drive: DriveDistance, fix: Fix): Fix =>
  [countedFix(drive), ...drive.trusted].filter(({ time }) => secondsBetween({ time }, fix) >= 3).at(-1) ?? drive.trusted[0] ?? fix;

const isRecent = ({ interval }: DriveDistance, earlier: Fix, fix: Fix): boolean =>
  secondsBetween(earlier, fix) <= Math.max(RECENT, 1.5 * interval);

/** True when the phone told its speed at each of these positions. */
const isTold = (fixes: Fix[]): boolean => fixes.every(({ speed }) => speed !== null);

const isMoving = (fixes: Fix[]): boolean => fixes.every(({ speed }) => speed === null || speed >= STANDING);

const isRightSpeed = ({ doubt }: DriveDistance): boolean => doubt < WRONG;

/** True when the speed tells how far the car has gone since the counted place. */
const isBySpeed = (drive: DriveDistance): boolean => isRightSpeed(drive) && drive.counted!.time >= (drive.toldFrom?.time ?? 0);

/** True when the car has finished a step a moment ago. Without a speed, only that shows that it drives. */
const isDriving = (drive: DriveDistance): boolean =>
  drive.counted!.km > 0 && secondsBetween(drive.counted!, lastOf(drive)) <= Math.max(30, 3 * drive.interval);

/** True when the phone said nothing for a while between two of these positions, much longer than it usually does. */
const isAfterSilence = ({ interval }: DriveDistance, fixes: Fix[]): boolean =>
  fixes.slice(1).some((fix, i) => secondsBetween(fixes[i], fix) > (interval ? Math.max(5, 1.5 * interval) : SILENCE));

/** False when even the fastest car takes longer. Phones claim to be more exact than they are. */
const isPossible = (from: Fix, to: Fix): boolean =>
  metresBetween(from, to) <= FASTEST * Math.max(1, secondsBetween(from, to)) + Math.max(15, 3 * errorOf(from, to));

/** False for a position that jumps away. The car would have had to go faster or turn more sharply than it can. */
function canBeAt(drive: DriveDistance, fix: Fix): boolean {
  const last = lastOf(drive);
  const far = metresBetween(last, fix);
  const doubtful = drive.doubtful.at(-1);
  if (doubtful && metresBetween(doubtful, fix) < far) return false; // it speaks for the doubtful one
  if (isAfterSilence(drive, [last, ...drive.doubtful, fix])) return far < stepFor(last, fix, true); // the car can be anywhere

  const seconds = Math.max(1, secondsBetween(last, fix));
  const isKnown = isTold([last, fix]);
  const told = isRightSpeed(drive) ? Math.max(...[last, ...drive.doubtful, fix].map(({ speed }) => speed ?? 0)) : 0;
  const earlier = earlierThan(drive, last);
  const before = Math.max(3, secondsBetween(earlier, last));
  const speed = isKnown && drive.doubt < WRONG - 1 ? told : Math.max(told, metresBetween(earlier, last) / before);
  const faster = isKnown ? Math.min(3, 1.5 * seconds) : 1.5 * seconds;
  const margin = Math.max(15, 5 * drive.jitter, errorOf(last, fix));
  if (far > (Math.min(FASTEST, speed) + faster) * seconds + margin) return false;
  if (isKnown && isRightSpeed(drive)) return true;

  // Where the car gets to when it goes on as before. With 3 m/s², it can be off by this much
  const goOn = (from: number, to: number) => to + ((to - from) * seconds) / before;
  const ahead = { latitude: goOn(earlier.latitude, last.latitude), longitude: goOn(earlier.longitude, last.longitude) };
  return metresBetween(ahead, fix) <= 1.5 * seconds ** 2 + margin;
}

const PER_DEGREE = metresBetween({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 });

/** The way from one place to another in metres, to the east and to the north. */
const eastAndNorth = (from: Place, to: Place): [number, number] => [
  (to.longitude - from.longitude) * PER_DEGREE * Math.cos((from.latitude * Math.PI) / 180),
  (to.latitude - from.latitude) * PER_DEGREE
];

/** How far a place is off the line between two others, in metres. */
function offLine(place: Place, from: Place, to: Place): number {
  const [east, north] = eastAndNorth(from, place);
  const [toEast, toNorth] = eastAndNorth(from, to);
  const square = toEast ** 2 + toNorth ** 2;
  const along = square ? Math.min(1, Math.max(0, (east * toEast + north * toNorth) / square)) : 0;
  return Math.hypot(east - along * toEast, north - along * toNorth);
}

/** How far a position is off an even drive from the one before to the one after it, in metres to the east and to the north. */
function offDrive(before: Fix, fix: Fix, after: Fix): [number, number] {
  const share = secondsBetween(before, fix) / Math.max(1, secondsBetween(before, after));
  const [east, north] = eastAndNorth(before, fix);
  const [toEast, toNorth] = eastAndNorth(before, after);
  return [east - share * toEast, north - share * toNorth];
}

/** The jitter to expect when the positions begin to come from the network, or from GPS again. */
const firstJitter = ({ accuracy }: Fix): number => Math.max(2, accuracy / 3);

/** The jitter with one more position. Noise goes to and fro, and a bend goes on to the same side. */
function jitterWith({ trusted, jitter }: DriveDistance, fix: Fix): number {
  const [first, second, third] = trusted.slice(-3);
  if (!third || secondsBetween(first, fix) > 18) return jitter; // too far apart to tell noise from bends
  const [east, north] = offDrive(first, second, third);
  const [nextEast, nextNorth] = offDrive(second, third, fix);
  // A single jump is no jitter, so one position cannot raise it much
  const noise = Math.min(-0.05 * (east * nextEast + north * nextNorth), Math.max(4, jitter ** 2));
  return Math.sqrt(Math.max(0, 0.9 * jitter ** 2 + noise));
}

/** The way through these places in metres. A place is a bend when it is farther off the line than noise explains. */
function wayWithBends(places: Fix[], error: number, jitter: number): number {
  const [from, to] = [places[0], places[places.length - 1]];
  let farthest = 0;
  let bend = 0;
  for (let i = 1; i < places.length - 1; i++) {
    const off = offLine(places[i], from, to);
    if (off > Math.max(farthest, 5, 3.8 * jitter, 0.75 * Math.max(error, places[i].accuracy))) [farthest, bend] = [off, i];
  }
  if (!bend) return metresBetween(from, to);
  return wayWithBends(places.slice(0, bend + 1), error, jitter) + wayWithBends(places.slice(bend), error, jitter);
}

/** A way without what noise adds to it, in metres. Positions of the same moment are off by the same, later ones are not. */
const withoutNoise = (way: number, from: Fix, to: Fix): number =>
  Math.sqrt(Math.max(0, way ** 2 - errorOf(from, to) ** 2 * Math.min(1, secondsBetween(from, to) / 40)));

/** The way from one position to another as the places show it, in metres. */
const wayByPlaces = ({ road, jitter }: DriveDistance, from: Fix, to: Fix): number => {
  const between = road.filter(({ time }) => time > from.time && time < to.time);
  return withoutNoise(wayWithBends([from, ...between, to], errorOf(from, to), jitter), from, to);
};

/** The way through these positions as the speed tells it, in metres. */
const wayBySpeed = ({ interval, trusted }: DriveDistance, fixes: Fix[]): number =>
  fixes.slice(1).reduce((way, fix, i) => {
    const [before, now] = [fixes[i].speed!, fix.speed!];
    const seconds = secondsBetween(fixes[i], fix);
    const isRolling = i === 0 && (trusted.at(-2)?.speed ?? 0) >= STANDING; // the last metre before a stop
    if (Math.max(before, now) < STANDING && !isRolling) return way;
    const told = ((before + now) / 2) * seconds;
    if (seconds <= (interval ? 1.5 * interval : SILENCE)) return way + told;
    // The position is late, so the car can have stopped in between. Then it went only as far as it took to brake and to start again
    const stopping = (before ** 2 + now ** 2) / 3;
    if (fixes.length > 2) return way + Math.min(told, stopping);
    const line = metresBetween(fixes[0], fix);
    return way + Math.min(told, Math.max(0.8 * line, Math.min(stopping, 1.5 * line + 2 * errorOf(fixes[0], fix))));
  }, 0);

/** The slow way as far as the places confirm it, in metres. A driver who loads the car walks a lot and gets nowhere. */
const confirmed = ({ from, way, far }: SlowWay, to: Fix): number => {
  const line = Math.max(0, metresBetween(from, to) - far);
  return way <= 1.25 * line + SMALL ? way : Math.max(0, line - 2 * errorOf(from, to));
};

/** Moves the counted place on. */
function countTo(drive: DriveDistance, to: CarFix): DriveDistance {
  const way = isBySpeed(drive) ? to.way - drive.countedWay : wayByPlaces(drive, countedFix(drive), to);
  return { ...drive, counted: placeOf(to, drive.counted!.km + kmOf(way)), countedWay: to.way };
}

/** Compares the speed with the places, every 90 metres or more. `isLine` means that no speed tells the last way. */
function check(drive: DriveDistance, isLine: boolean): DriveDistance {
  const at = lastOf(drive);
  if (!drive.checked || isLine || drive.checked.at.time < (drive.toldFrom?.time ?? 0)) return { ...drive, checked: { at, fixes: 0 } };
  const from = drive.checked.at;
  const fixes = drive.checked.fixes + 1;
  const error = errorOf(from, at);
  const line = metresBetween(from, at);
  const told = at.way - from.way;
  const slowWay = drive.slow?.way ?? 0;
  const isFar = (way: number) => way >= Math.max(90, 6 * error);
  const isStuck = isFar(line) && told + slowWay < 0.8 * line - 1.5 * error; // such as a speed that is always 0
  if (fixes < 6 || !(isFar(told) || isStuck)) return { ...drive, checked: { at: from, fixes } };

  // The car has gone at least the line from place to place. When two checks in a row find more than the speed told, that
  // counts too. Noise is no way, and a speed can come a second late
  const behind = Math.max(-30, drive.behind + line - told - slowWay);
  const missed = isRightSpeed(drive) ? Math.max(0, Math.min(drive.behind, behind) - 2 * error - (at.speed ?? 0)) : 0;
  const now: CarFix = { ...at, way: at.way + missed };
  const trusted = [...drive.trusted.slice(0, -1), now];

  // Places that are far apart cut the bends. On a winding road, they do not show whether the speed tells too much
  const seen = wayByPlaces(drive, from, at);
  const isSparse = drive.interval > 6;
  const [least, most] = isSparse ? [0.7, 1.35] : [0.8, 1.2];
  const isRight = told >= least * seen && told <= most * seen;
  const isOpen = isSparse && line < 0.7 * seen && told > seen && told < 2.5 * seen;
  const doubt = isRight ? Math.max(0, drive.doubt - 1) : isOpen ? drive.doubt : Math.min(WRONG + 2, drive.doubt + 1);
  const lead = drive.lead + told + missed - seen;
  const next: DriveDistance = { ...drive, trusted, checked: { at: now, fixes: 0 }, doubt, lead: doubt ? lead : 0, behind: behind - missed };
  if (isRightSpeed(drive) === isRightSpeed(next)) return next;

  // From here on the other one counts, and it counts for the way since the doubt began too
  const { counted, countedWay } = countTo({ ...drive, trusted }, now);
  const km = counted!.km + kmOf(isRightSpeed(next) ? lead : -lead);
  return { ...next, counted: { ...counted!, km }, countedWay };
}

/** The way since the counted place, in metres. */
function openWay(drive: DriveDistance): number {
  const [from, at, { slow }] = [countedFix(drive), lastOf(drive), drive];
  if (!isBySpeed(drive)) return isDriving(drive) ? withoutNoise(metresBetween(from, at), from, at) : 0;
  if (!slow) return at.way - from.way;
  const slowLine = metresBetween(slow.from, at) - slow.far - 2 * errorOf(slow.from, at);
  return at.way - from.way + Math.min(slow.way, Math.max(SMALL, slowLine));
}

/** What a new position adds to the drive. */
interface Move {
  /** The way up to it, as in `CarFix` */
  way: number;
  slow: SlowWay | null;
  /** Faster than a driver on foot */
  isFast: boolean;
  /** The phone said nothing on the way, so the straight line counts */
  isLine: boolean;
}

/** How the car came from the first of these positions to the last one. */
function moveTo(drive: DriveDistance, fixes: Fix[]): Move {
  const [last, fix, { slow }] = [lastOf(drive), fixes[fixes.length - 1], drive];
  const isFast = drive.trusted.some(earlier => {
    const least = Math.max(10, 5 * drive.jitter, 1.5 * errorOf(earlier, fix), SLOW * secondsBetween(earlier, fix));
    return isRecent(drive, earlier, fix) && metresBetween(earlier, fix) >= least;
  });
  if (!isTold(fixes)) return { way: last.way, slow: null, isFast, isLine: false };

  const told = wayBySpeed(drive, fixes);
  const line = metresBetween(last, fix);
  const isAtSpeed = fixes.slice(1).some((next, i) => {
    const [before, now] = [fixes[i].speed!, next.speed!];
    return (before + now) / 2 >= SLOW || Math.max(before, now) >= 1.25 * SLOW;
  });
  const isLine = isAfterSilence(drive, fixes) && line >= stepFor(last, fix, isAtSpeed);
  if (isAtSpeed || isLine) {
    const noise = isRough(last) || isRough(fix) ? errorOf(last, fix) : 0;
    const way = (isLine ? Math.max(told, line - noise) : told) + (slow ? confirmed(slow, last) : 0);
    const run = (slow?.run ?? 0) + way;
    // A few quick metres are no drive yet. The driver on foot can have run
    const isShort = slow && !isLine && run < 30;
    const kept = isShort ? { from: slow.from, way: 0, far: Math.max(slow.far, metresBetween(slow.from, fix)), run } : null;
    return { way: last.way + way, slow: kept, isFast: isFast || isRightSpeed(drive), isLine };
  }

  // The slow way counts when the places have moved on by a long step
  const { from, way, far } = slow ?? { from: last, way: 0, far: 0 };
  const slowWay = way + told;
  const step = metresBetween(from, fix) - far;
  // A speed of 0 can be wrong, so there the places say whether the car is fast
  const move = { way: last.way, slow: { from, way: slowWay, far, run: 0 }, isFast: isFast && !(isRightSpeed(drive) && isMoving(fixes)), isLine };
  if (step < stepFor(from, fix, false)) return move;
  move.way += slowWay <= 1.25 * step + 2 * errorOf(from, fix) ? slowWay : step;
  // A driver who walks around the car comes back, and a car goes on
  const isNear = far + step < NEARBY;
  return { ...move, slow: { from: isNear ? from : { ...fix, way: move.way }, way: 0, far: isNear ? far + step : 0, run: 0 } };
}

/** True when the speed has told no way since the last check. It may be one that is always 0. */
const isMute = ({ checked }: DriveDistance, way: number, slow: SlowWay | null): boolean =>
  !!checked && way + (slow?.way ?? 0) === checked.at.way;

/** Takes the last of these positions into the memory. */
function remember(drive: DriveDistance, fixes: Fix[], { way, slow, isFast }: Move): DriveDistance {
  const last = lastOf(drive);
  const at: CarFix = { ...fixes[fixes.length - 1], way };
  const isKnown = isTold(fixes) && isRightSpeed(drive);
  const wasMute = isKnown && isMute(drive, last.way, drive.slow);
  const staysMute = wasMute && isMute(drive, way, slow);
  // Without a right speed, a place can only be a bend when the car has really moved in the last seconds
  const earlier = earlierThan(drive, at);
  const hasMoved = metresBetween(earlier, at) >= Math.max(5 * drive.jitter, 0.6 * errorOf(earlier, at), SLOW * secondsBetween(earlier, at));
  const isRoad = isFast && ((isKnown && isMoving(fixes)) || ((staysMute || !isKnown) && hasMoved));
  const since = Math.min(drive.counted!.time, drive.checked?.at.time ?? Infinity);
  const road = wasMute && !staysMute ? [] : drive.road.filter(({ time }) => time > since);
  // Right after a reload, the counted place is the only one that shows how the car moves. The places since then are road too
  const isReload = !isKnown && drive.trusted.length > 0 && earlier.time < drive.trusted[0].time;
  const before = isReload ? drive.trusted.filter(({ time }) => time > (road.at(-1)?.time ?? 0)) : [];
  return {
    ...drive,
    trusted: [...drive.trusted.filter((old, i) => isRecent(drive, old, at) || i >= drive.trusted.length - 2), at],
    doubtful: [],
    road: isRoad ? [...road, ...before, at] : road,
    interval: isMoving(fixes) ? secondsBetween(fixes[fixes.length - 2], at) : drive.interval,
    jitter: isRough(at) !== isRough(last) ? firstJitter(at) : fixes.length === 2 ? jitterWith(drive, at) : drive.jitter,
    toldFrom: isTold(fixes) ? drive.toldFrom : at,
    slow
  };
}

/** Moves the counted place on when the way since then is long enough. */
function countStep(drive: DriveDistance, skipped: Fix[], isFast: boolean): DriveDistance {
  const at = lastOf(drive);
  const start = countedFix(drive);
  let next = drive;
  const bend = drive.road.at(-1);
  if (bend && !isFast && !isBySpeed(drive) && !isRecent(drive, bend, at) && metresBetween(start, at) < stepFor(start, at, true)) {
    // The car is still here after a while, so the bends since the counted place were noise
    next = { ...next, road: next.road.filter(({ time }) => time <= start.time) };
  }
  if (!drive.counted!.km && at.accuracy < start.accuracy / 2 && metresBetween(start, at) <= start.accuracy) {
    // Nothing is counted yet, and this position tells better where the way begins
    next = { ...next, counted: placeOf(at, 0), checked: { at, fixes: 0 } };
  }
  // When the phone tells its speed again and the car moves, the places count up to where that began
  if (isRightSpeed(next) && !isBySpeed(next) && at.way > next.toldFrom!.way) next = countTo(next, next.toldFrom!);
  const from = countedFix(next);
  if (isBySpeed(next)) return at.way - from.way >= stepFor(from, at, true) ? countTo(next, at) : next;

  // One position is no proof that the car has moved on. Three in a row are, and so is a car that stops after it drove
  const row = [...next.trusted.slice(0, -1), ...skipped, at].filter(({ time }) => time > from.time).slice(-3);
  const isQuick = isFast && wayByPlaces(next, from, at) >= SLOW * secondsBetween(from, at);
  const stand = (!isQuick && next.stand) || { from, far: 0 };
  const hasMovedOn = row.length === 3 && row.every(place => metresBetween(stand.from, place) - stand.far >= stepFor(stand.from, place, isQuick));
  const isClear = metresBetween(start, at) >= 3 * errorOf(start, at) && next.road.filter(({ time }) => time > start.time).length >= 3;
  const hasJustDriven = !!bend && bend !== at && bend.time === drive.trusted.at(-2)?.time;
  const isStop = hasJustDriven && (!isFast || isClear) && !skipped.length && isDriving(next);
  if (!hasMovedOn && !isStop) return next;
  const to = isStop ? at : (row.find(place => !skipped.includes(place)) as CarFix);
  const far = metresBetween(stand.from, to);
  // A driver who walks around the car comes back, and a car goes on
  next = { ...countTo(next, to), stand: !isQuick && !isStop && far < NEARBY ? { from: stand.from, far } : null };
  if (!isRightSpeed(next) || next.toldFrom === at) return next;
  // The way since then stays open. What the speed has told of it before is counted
  return { ...next, slow: { from: to, way: metresBetween(to, at), far: 0, run: 0 }, checked: { at, fixes: 0 } };
}

/** The car is at this position. It was not at the skipped ones, but the phone was awake there and may have told its speed. */
function driveTo(drive: DriveDistance, fix: Fix, skipped: Fix[]): DriveDistance {
  const fixes = [lastOf(drive), ...skipped, fix];
  const move = moveTo(drive, fixes);
  const next = check(countStep(remember(drive, fixes, move), skipped, move.isFast), move.isLine);
  return { ...next, km: Math.max(next.km, next.counted!.km + kmOf(openWay(next))) };
}

const startAt = (fix: Fix, km: number): DriveDistance => {
  const at = { ...fix, way: 0 };
  return { ...NO_FIXES, km, counted: placeOf(fix, km), trusted: [at], checked: { at, fixes: 0 } };
};

/** How far a position is off the way that the car took before and after it. Null when a car can have come there. */
function leapTo(drive: DriveDistance, fix: Fix, after: Fix): Place | null {
  const last = lastOf(drive);
  const noise = Math.max(20, 8 * drive.jitter, (isRough(last) || isRough(fix) ? 2.5 : 1) * errorOf(last, fix));
  if (drive.trusted.some(earlier => metresBetween(earlier, fix) <= noise)) return null; // it was near that place a moment ago
  const seconds = secondsBetween(last, fix);
  const speed = (from: Fix, to: Fix, least: number) => eastAndNorth(from, to).map(way => way / Math.max(least, secondsBetween(from, to)));
  const [before, later] = [speed(earlierThan(drive, last), last, 3), speed(fix, after, 1)];
  const [east, north] = eastAndNorth(last, fix).map((way, i) => way - (seconds * (before[i] + later[i])) / 2);
  // The car can have changed its speed at any moment in between
  const change = (seconds * Math.hypot(before[0] - later[0], before[1] - later[1])) / 2 + 0.75 * seconds ** 2;
  if (Math.hypot(east, north) <= change + noise) return null;
  return { latitude: north / PER_DEGREE, longitude: east / (PER_DEGREE * Math.cos((last.latitude * Math.PI) / 180)) };
}

/** The drive with all its places moved. Nobody drove that way. */
function movedBy({ latitude, longitude }: Place, drive: DriveDistance): DriveDistance {
  const move = <T extends Place>(place: T): T => ({ ...place, latitude: place.latitude + latitude, longitude: place.longitude + longitude });
  const { counted, toldFrom, slow, stand, checked } = drive;
  return {
    ...drive,
    counted: move(counted!),
    trusted: drive.trusted.map(move),
    road: drive.road.map(move),
    toldFrom: toldFrom && move(toldFrom),
    slow: slow && { ...slow, from: move(slow.from) },
    stand: stand && { ...stand, from: move(stand.from) },
    checked: checked && { ...checked, at: move(checked.at) }
  };
}

/** Takes in a position where the car cannot be, as far as the last ones show. */
function takeDoubtful(drive: DriveDistance, fix: Fix): DriveDistance {
  const last = lastOf(drive);
  const doubtful = [...drive.doubtful.slice(-9), fix];
  const row = doubtful.slice(-3);
  const gaps = row.slice(1).map((next, i) => secondsBetween(row[i], next));
  const isRow = row.length === 3 && Math.max(...gaps) <= Math.max(SILENCE, 3 * Math.min(...gaps));
  if (!isRow || !isPossible(row[0], row[1]) || !isPossible(row[1], fix)) return { ...drive, doubtful };

  // Three in a row agree, so the car is there
  let from = drive;
  if (!isAfterSilence(drive, [last, ...doubtful])) {
    const leap = leapTo(drive, row[0], fix);
    if (leap) from = movedBy(leap, drive);
  } else if (!isPossible(last, fix)) {
    from = movedBy({ latitude: row[0].latitude - last.latitude, longitude: row[0].longitude - last.longitude }, drive);
  } else if (lastOf(row.slice(1).reduce(countFix, startAt(row[0], 0))).time < fix.time) {
    return driveTo(drive, fix, doubtful.slice(0, -1)); // they do not show how it went on
  }
  return row.slice(1).reduce(countFix, driveTo({ ...from, doubtful: [] }, row[0], doubtful.slice(0, -3)));
}

/** Takes in the next position. Returns the same object when the position says nothing about the distance. */
export function countFix(drive: DriveDistance, reported: Fix): DriveDistance {
  if (!(reported.accuracy > 0 && reported.accuracy <= MAX_PLACE_ACCURACY)) return drive;
  const fix = { ...reported, speed: (reported.speed ?? -1) >= 0 ? reported.speed : null };
  if (!drive.counted) return startAt(fix, drive.km);
  const last = lastOf(drive);
  if (fix.time < last.time - 10_000) {
    // The clock was set back. The counting goes on as after a reload
    return countFix({ ...NO_FIXES, km: drive.km, counted: { ...drive.counted, time: fix.time } }, fix);
  }
  if (fix.time < last.time) return drive; // it came late
  if (isSamePlace(last, fix)) return drive.doubtful.length ? { ...drive, doubtful: [] } : drive;
  const before = drive.doubtful.at(-1);
  if (before && isSamePlace(before, fix) && secondsBetween(before, fix) < 1) return drive; // it came twice

  // A position that says less than the last one waits for a better one. With both faults, it comes from the network and waits longer
  const isWorse = isRough(fix) && !isRough(last);
  const saysLess = fix.speed === null && last.speed !== null;
  const patience = isWorse && fix.speed === null ? 30 : isWorse || saysLess ? 10 : 0;
  if (patience && secondsBetween(last, fix) <= patience) return drive;
  return canBeAt(drive, fix) ? driveTo(drive, fix, drive.doubtful) : takeDoubtful(drive, fix);
}

/** The drive when it is over. After a silence, a place far away counts now, although no other one has confirmed it. */
export function atEnd(drive: DriveDistance): DriveDistance {
  const end = drive.doubtful.at(-1);
  if (!end || !drive.counted) return drive;
  const last = lastOf(drive);
  if (!isAfterSilence(drive, [last, ...drive.doubtful]) || !isPossible(last, end)) return drive;
  return startAt(end, Math.max(drive.km, drive.counted.km + kmOf(openWay(drive) + metresBetween(last, end))));
}
