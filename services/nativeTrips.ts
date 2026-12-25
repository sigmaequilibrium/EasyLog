import { HomeWorkConfig, LocationPoint, Trip } from '../types';
import { isPlaceholderAddress } from './gpsService';
import { goOn, isRecordedFromStart, withoutRecording } from './liveTrip';
import { classifyTrip } from './locationConfigService';
import { lastOdometer, LogbookData } from './logbook';
import { isKnownPlace, locationOf } from './tripLocations';
import { DistanceUnit, fromKm, roundDistance, toKm } from './units';

/** A drive that the Android service recorded by itself. EasyLogTrackingService.kt writes these fields. */
export interface NativeDrive {
  vehicleReg?: string;
  distanceKm?: number;
  startTime?: string;
  endTime?: string;
  startLat?: number;
  startLon?: number;
  startAddress?: string;
  endLat?: number;
  endLon?: number;
  endAddress?: string;
  tripType?: 'work' | 'personal'; // Always 'work'. Android does not know what a drive was for.
  notes?: string;
}

const MINUTE = 60_000;
/** EasyLogTrackingService.kt waits this long for the car to come back. Only then a drive ends. */
const ANDROID_WAITS = 35_000;

interface Span {
  from: number;
  to: number;
}

interface Drive extends Span {
  carOff: number;
  km: number;
  vehicle: string;
  notes: string;
  start?: LocationPoint;
  end?: LocationPoint;
}

/** A trip that the app recorded during a drive, and the kilometres of the drive that it holds */
interface DriveRecord extends Span {
  trip: Trip;
  km: number;
}

/** A part of a drive that the app has no record of, between two of its records or at an end of the drive */
interface Gap extends Span {
  previous?: Trip;
  next?: Trip;
  km?: number; // Nothing tells it as long as it is not set
}

const timeOf = (text?: string): number => Date.parse(text ?? '') || Date.now();
const startOf = (trip: Trip): number => Date.parse(trip.start.timestamp);
const endOf = (trip: Trip): number => Date.parse(trip.end!.timestamp);
const known = (place?: LocationPoint): LocationPoint | undefined => (isKnownPlace(place) ? place : undefined);

/** True when a trip has its kilometres from the car's odometer. They differ a little from those of the GPS. */
const isByOdometer = (trip: Trip): boolean => trip.trackingMode !== 'gps' || !!trip.isEndTyped;

/** The odometer reading of a car at a time, as far as the logbook knows it. */
const readingAt = (trips: Trip[], vehicle: string, time: number): number | null =>
  lastOdometer(trips.filter(trip => trip.end && endOf(trip) <= time), vehicle);

const driveFrom = (drive: NativeDrive, vehicle: string): Drive => {
  const from = timeOf(drive.startTime);
  const to = timeOf(drive.endTime);
  return {
    from,
    to,
    carOff: Math.max(from, to - ANDROID_WAITS),
    km: drive.distanceKm || 0,
    vehicle: drive.vehicleReg || vehicle,
    notes: drive.notes || 'Recorded in background via car Bluetooth',
    start: known({ latitude: drive.startLat || 0, longitude: drive.startLon || 0, address: drive.startAddress || 'Start location' }),
    end: known({ latitude: drive.endLat || 0, longitude: drive.endLon || 0, address: drive.endAddress || 'End location' })
  };
};

// Older versions left the app's own record of a drive running after the drive was logged. The app and Android notice
// the car at slightly different moments.
const isLogged = (running: Trip, trips: Trip[]): boolean =>
  running.triggerSource === 'bluetooth' &&
  trips.some(trip =>
    trip.triggerSource === 'bluetooth' && trip.registrationNumber === running.registrationNumber && trip.end &&
    startOf(running) >= startOf(trip) - MINUTE && startOf(running) < endOf(trip)
  );

/** True for the trip that the driver starts by hand while Android still waits for the car of the drive before. */
const isNextTrip = (trip: Trip, drive: Pick<Drive, 'carOff'>): boolean => trip.triggerSource !== 'bluetooth' && startOf(trip) > drive.carOff;

/** The same at the moment when Android tells that the car is gone. It was switched off some time before. */
export const isNextTripNow = (running: Trip): boolean => isNextTrip(running, { carOff: Date.now() - ANDROID_WAITS });

// The phone can only be on one drive at a time. So a GPS trip during a drive is a record of it, whatever its car. A trip
// that was logged with the odometer has to be one of the same car.
const canBeRecord = (trip: Trip, drive: Drive): boolean =>
  startOf(trip) < drive.to &&
  !isNextTrip(trip, drive) &&
  (trip.trackingMode === 'gps' || (trip.registrationNumber || drive.vehicle) === drive.vehicle);

/** What a finished trip has recorded of a drive, or null when it was not on this drive. */
const recordOf = (trip: Trip, drive: Drive, unit: DistanceUnit): DriveRecord | null => {
  if (!trip.end || !canBeRecord(trip, drive)) return null;
  const from = startOf(trip);
  const to = endOf(trip);
  const shared = Math.min(to, drive.to) - Math.max(from, drive.from);
  // Trips that follow each other can overlap by some seconds
  const isPart = shared >= MINUTE || (shared > 0 && shared * 2 >= Math.min(to - from, drive.to - drive.from));
  if (!isPart) return null;
  const km = toKm(trip.distance || 0, unit);
  if (trip.kmBeforeCar !== undefined) return { trip, from, to, km: km - Math.max(0, trip.kmBeforeCar) };
  // Without Android's count, the kilometres of a trip belong to the drive on which it spent most of its time
  return { trip, from, to, km: shared * 2 >= to - from ? km : 0 };
};

/**
 * The times of a drive that the app has no record of, with the kilometres that are missing there. The odometer and
 * Android's count tell how far the car had come when a record began. What is left belongs to the longest other gap.
 */
const findGaps = (drive: Drive, records: DriveRecord[], trips: Trip[], unit: DistanceUnit): Gap[] => {
  if (records.length === 0) return [{ from: drive.from, to: drive.to, km: drive.km }];
  let missing = Math.max(0, records.reduce((km, record) => km - record.km, drive.km));
  let covered = drive.from;
  let counted = 0; // the kilometres up to there
  let previous: Trip | undefined;
  const gaps: Gap[] = [];

  const kmUpTo = ({ trip }: DriveRecord): number | undefined => {
    if (!isByOdometer(trip)) return trip.kmBeforeCar === undefined ? undefined : Math.max(0, -trip.kmBeforeCar) - counted;
    const reading = readingAt(trips, trip.registrationNumber || drive.vehicle, covered);
    return reading === null ? undefined : toKm(trip.start.value - reading, unit);
  };

  for (const record of [...records].sort((a, b) => a.from - b.from)) {
    if (record.from > covered) {
      const upTo = kmUpTo(record);
      const km = upTo === undefined ? undefined : Math.min(Math.max(0, upTo), missing);
      if (km !== undefined || record.from - covered >= MINUTE) gaps.push({ from: covered, to: record.from, previous, next: record.trip, km });
      missing -= km ?? 0;
      counted += km ?? 0;
    }
    counted += record.km;
    if (record.to > covered) [covered, previous] = [record.to, record.trip];
  }
  if (drive.carOff - covered >= MINUTE) gaps.push({ from: covered, to: drive.to, previous });

  const [longest] = gaps.filter(({ km }) => km === undefined).sort((a, b) => b.to - b.from - (a.to - a.from));
  if (longest) longest.km = missing;
  // The app and Android round. The odometer shows whole kilometres, and is some percent away from the GPS.
  const tolerance = records.some(({ trip }) => isByOdometer(trip)) ? 1 + drive.km * 0.03 : 0.1;
  return gaps.filter(({ km }) => roundDistance(km ?? 0) > tolerance);
};

/** The running trip as it ends with a drive. What the app knows about it stays: the driver may have set the type, client or notes. */
const endWith = (drive: Drive, running: Trip, kmBefore: number, km: number, unit: DistanceUnit): Trip => {
  const distance = roundDistance(fromKm(Math.max(0, kmBefore) + Math.max(0, km), unit));
  const own = locationOf(running, 'start');
  const isOwnFound = !!own?.latitude && !isPlaceholderAddress(own.address);
  // Android's start is the start of the trip only when both have begun together
  const start = !isOwnFound && kmBefore === 0 && drive.start ? drive.start : known(own);
  return {
    ...withoutRecording(running),
    status: 'completed',
    verificationStatus: 'pending',
    distance,
    registrationNumber: running.registrationNumber || drive.vehicle,
    notes: running.notes || drive.notes,
    kmBeforeCar: kmBefore,
    start: { ...running.start, location: start },
    startLocation: start,
    end: { value: running.start.value + Math.round(distance), timestamp: new Date(drive.to).toISOString(), location: drive.end },
    endLocation: drive.end
  };
};

/** The running trip as it goes on after a drive. Android's next recording begins at 0: what the trip has by then was before it. */
const goOnAfter = (drive: Drive, running: Trip): Trip => {
  const isMarked = Date.parse(running.recording?.goesOnSince ?? '') > drive.to;
  const trip = isMarked ? running : goOn(running);
  const kmBeforeCar = trip.recording?.android?.kmBefore;
  return trip.kmBeforeCar === kmBeforeCar ? trip : { ...trip, kmBeforeCar };
};

/**
 * A drive, or the part of it that fills a gap, as a trip of its own. It starts at the reading at which the trip before
 * ended. When the driver has typed a higher one at the end of the gap, it leads up to that one.
 */
const tripFor = (drive: Drive, gap: Gap, trips: Trip[], tripType: 'work' | 'personal', unit: DistanceUnit): Trip => {
  const { previous, next } = gap;
  const distance = roundDistance(fromKm(gap.km!, unit));
  const lastReading = readingAt(trips, drive.vehicle, gap.from) ?? 0;
  const nextReading = next?.registrationNumber === drive.vehicle ? Math.round(next.start.value) : 0;
  const isNextTyped = nextReading > lastReading;
  const reading = isNextTyped ? Math.max(lastReading, nextReading - Math.round(distance)) : lastReading;
  const start = previous ? known(locationOf(previous, 'end')) : drive.start;
  const end = next ? known(locationOf(next, 'start')) : drive.end;
  return {
    id: crypto.randomUUID(),
    status: 'completed',
    verificationStatus: 'pending',
    distance,
    tripType,
    registrationNumber: drive.vehicle,
    trackingMode: 'gps',
    triggerSource: 'bluetooth',
    notes: drive.notes,
    start: { value: reading, timestamp: new Date(gap.from).toISOString(), location: start },
    end: {
      value: isNextTyped ? nextReading : reading + Math.round(distance),
      timestamp: new Date(gap.to).toISOString(),
      location: end
    },
    startLocation: start,
    endLocation: end
  };
};

/**
 * Moves the odometer readings of the trips that follow an added one, up to the first that does not go on from the
 * reading before. What the driver has read from the odometer or verified stays.
 */
const moveReadings = (trips: Trip[], { registrationNumber, start, end }: Trip): Trip[] => {
  const by = end!.value - start.value;
  const later = trips.filter(trip => trip.registrationNumber === registrationNumber && startOf(trip) >= Date.parse(start.timestamp));
  const moved = new Map<string, Trip>();
  let reading: number | undefined = start.value;
  for (const trip of later.sort((a, b) => startOf(a) - startOf(b))) {
    if (Math.round(trip.start.value) !== reading || isByOdometer(trip) || trip.verificationStatus === 'verified') break;
    reading = trip.end && Math.round(trip.end.value);
    moved.set(trip.id, {
      ...trip,
      start: { ...trip.start, value: trip.start.value + by },
      end: trip.end && { ...trip.end, value: trip.end.value + by }
    });
  }
  return trips.map(trip => moved.get(trip.id) ?? trip);
};

/**
 * Adds the drives that Android recorded while the app was closed or in the background. The app may have recorded the
 * same drive while it was open, as a whole or in part. Every kilometre has to end up in the logbook exactly once.
 * The type comes from the home and work rules, and without a rule from the settings of the car.
 */
export function addNativeDrives(
  now: Pick<LogbookData, 'trips' | 'activeTrip' | 'unit'>,
  drives: NativeDrive[],
  settings: { vehicle: string; tripTypeOf: (vehicle: string) => 'work' | 'personal'; homeWork: HomeWorkConfig }
): { trips: Trip[]; activeTrip: Trip | null; added: Trip[] } {
  const { unit } = now;
  let { trips, activeTrip } = now;
  const added: string[] = [];
  const add = (trip: Trip) => {
    trips = [classifyTrip(trip, settings.homeWork), ...trips];
    added.push(trip.id);
  };
  if (activeTrip && isLogged(activeTrip, trips)) activeTrip = null;

  // One after another, because each one starts at the odometer reading of the one before
  for (const drive of drives.map(native => driveFrom(native, settings.vehicle)).sort((a, b) => a.from - b.from)) {
    if (roundDistance(fromKm(drive.km, unit)) < 0.1) continue; // false start or ignition test
    const records = trips.flatMap(trip => recordOf(trip, drive, unit) ?? []);

    const running = activeTrip;
    if (running && isNextTrip(running, drive)) {
      if (startOf(running) < drive.to) activeTrip = goOnAfter(drive, running);
    } else if (running && canBeRecord(running, drive)) {
      const { carGone, countedTo, goesOnSince } = running.recording ?? {};
      const hasBegunFirst = !isRecordedFromStart(running) && startOf(running) < drive.from;
      const kmBefore = running.kmBeforeCar ?? (hasBegunFirst ? toKm(running.distance || 0, unit) : 0);
      const km = kmBefore < 0 ? drive.km + kmBefore : records.reduce((rest, record) => rest - record.km, drive.km);
      records.push({ trip: running, from: startOf(running), to: drive.to, km });

      if (Date.parse(goesOnSince ?? '') > drive.to || (!carGone && countedTo && countedTo.time > drive.to)) {
        activeTrip = goOnAfter(drive, running);
      } else {
        activeTrip = null;
        const ended = endWith(drive, running, kmBefore, km, unit);
        if (ended.distance) add(ended);
      }
    }

    for (const gap of findGaps(drive, records, trips, unit)) {
      const trip = tripFor(drive, gap, trips, settings.tripTypeOf(drive.vehicle), unit);
      const moved = moveReadings(activeTrip ? [...trips, activeTrip] : trips, trip);
      if (activeTrip) activeTrip = moved.pop()!;
      trips = moved;
      add(trip);
    }
  }

  return { trips, activeTrip, added: added.map(id => trips.find(trip => trip.id === id)!) };
}
