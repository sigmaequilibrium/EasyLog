import { LocationPoint, Trip, TripStop } from '../types';
import { atEnd, CountedPlace, countFix, DriveDistance, Fix, metresBetween, NO_FIXES, RecentFixes } from './driveDistance';
import { coordinateText, isPlaceholderAddress, MAX_PLACE_ACCURACY } from './gpsService';
import { classifyTrip } from './locationConfigService';
import { isKnownPlace, locationOf, withAddress, withoutPlace } from './tripLocations';
import { DistanceUnit, fromKm, roundDistance, toKm } from './units';

// What a running trip records: where it starts, how far it goes and which way it takes.

/** True for a place that is exact enough to be written into the logbook as the start or end of a trip. */
export const isExactPlace = (place?: LocationPoint | null): place is LocationPoint =>
  !!place?.latitude && !!place.longitude && (place.accuracy ?? 0) <= MAX_PLACE_ACCURACY;

/** What the browser reports, as the app needs it. Devices that do not know their speed say null, NaN or a negative number. */
export const fixFrom = ({ coords, timestamp }: GeolocationPosition): Fix => ({
  latitude: coords.latitude,
  longitude: coords.longitude,
  accuracy: coords.accuracy,
  speed: typeof coords.speed === 'number' && coords.speed >= 0 ? coords.speed : null,
  time: timestamp || Date.now()
});

/** The place of a position. Its address is not known yet, so the coordinates stand in for it. */
export const placeFrom = ({ latitude, longitude, accuracy, time }: Fix): LocationPoint => ({
  latitude,
  longitude,
  accuracy,
  timestamp: new Date(time).toISOString(),
  address: coordinateText(latitude, longitude)
});

/** Where the car is after a new position. A rough one only replaces an exact place when the car cannot be there any more. */
export const nextPlace = (place: LocationPoint | null, fix: Fix): LocationPoint => {
  const isRougher = isExactPlace(place) && fix.accuracy > MAX_PLACE_ACCURACY;
  if (isRougher && metresBetween(place, fix) <= fix.accuracy + (place.accuracy ?? 0)) return place;
  return { ...placeFrom(fix), address: place?.address || 'Tracking GPS route...' };
};

/** Where a running trip was last. Null until the phone has reported a position that counts. */
export const lastPlaceOf = (trip: Trip): LocationPoint | null => {
  const last = trip.recording?.countedTo;
  if (!last) return null;
  const { latitude, longitude, time } = last;
  return { latitude, longitude, timestamp: new Date(time).toISOString(), address: coordinateText(latitude, longitude) };
};

// Without an exact start, the first exact position is the start. An address without coordinates was typed by the driver.
const withStartPlace = (trip: Trip, fix: Fix): Trip => {
  const start = locationOf(trip, 'start');
  const isTyped = !start?.latitude && !isPlaceholderAddress(start?.address);
  const address = isTyped ? start!.address! : 'Resolving start address...';
  if (isExactPlace(start)) return trip;
  return { ...withAddress(trip, 'start', address, placeFrom(fix)), routeCoordinates: [[fix.latitude, fix.longitude]] };
};

const countedPlaceOf = (trip: Trip, km: number): CountedPlace | null => {
  if (trip.recording?.countedTo) return trip.recording.countedTo;
  const route = trip.routeCoordinates ?? [];
  if (km > 0) {
    // This trip began in an older version, which kept only the route
    if (route.length < 2) return null;
    const [latitude, longitude] = route[route.length - 1];
    return { latitude, longitude, time: Date.parse(trip.start.timestamp), km };
  }
  const start = locationOf(trip, 'start');
  if (!isExactPlace(start)) return null;
  const { latitude, longitude, accuracy, timestamp } = start;
  return { latitude, longitude, accuracy, time: Date.parse(timestamp ?? trip.start.timestamp), km };
};

// Another window can have counted on in the meantime. Both get the same positions, so this one goes on from where the
// other one has counted to, and nothing counts twice.
function countOn(km: number, counted: CountedPlace | null, recent: RecentFixes, fix: Fix): DriveDistance {
  if (!recent.counted || recent.counted.time === counted?.time) return countFix({ ...recent, km, counted }, fix);
  const own = countFix({ ...recent, km, counted: recent.counted }, fix);
  const there = own.trusted.find(({ time }) => time === counted?.time);
  return there ? { ...own, km, counted, countedWay: there.way } : countFix({ ...NO_FIXES, km, counted }, fix);
}

/**
 * Takes in a position from the phone: it can be the start, and it moves the distance and the route on.
 * Returns the same trip when the position changes nothing. While Android counts the distance, only the route grows.
 */
export function recordFix(
  trip: Trip,
  fix: Fix,
  recent: RecentFixes,
  unit: DistanceUnit,
  isCountedByAndroid = false
): { trip: Trip; recent: RecentFixes } {
  if (!(fix.accuracy > 0 && fix.accuracy <= MAX_PLACE_ACCURACY)) return { trip, recent };
  const started = withStartPlace(trip, fix);
  const km = toKm(started.distance || 0, unit);
  const counted = countedPlaceOf(started, km);
  const drive = countOn(km, counted, recent, fix);

  let recorded = started;
  if (!isCountedByAndroid && drive.km > km) recorded = { ...recorded, distance: fromKm(drive.km, unit) };
  if (drive.counted && drive.counted !== started.recording?.countedTo) {
    const countedTo = isCountedByAndroid ? { ...drive.counted, km } : drive.counted;
    recorded = { ...recorded, recording: { ...recorded.recording, countedTo } };
  }
  if (drive.counted && drive.counted !== counted) {
    const { latitude, longitude } = drive.counted;
    recorded = { ...recorded, routeCoordinates: [...(recorded.routeCoordinates ?? []), [latitude, longitude]] };
  }
  return { trip: recorded, recent: drive };
}

/** Android records from the moment the car connects. A driver who taps Start within this distance means the whole drive. */
const NEAR_START_KM = 0.5;

/** A trip that the driver starts by hand. `androidKm` is what Android has counted of the drive by then, or null when it is not recording. */
export function startByHand(trip: Trip, androidKm: number | null, unit: DistanceUnit): Trip {
  if (androidKm === null) return { ...trip, recording: {} };
  const kmBefore = androidKm < NEAR_START_KM ? 0 : -androidKm;
  return {
    ...trip,
    distance: fromKm(kmBefore + androidKm, unit),
    kmBeforeCar: kmBefore,
    recording: { android: { km: androidKm, kmBefore } }
  };
}

/** True when Android's recording holds a running trip from its first metre: the car's Bluetooth has started both. */
export const isRecordedFromStart = (trip: Trip): boolean => trip.triggerSource === 'bluetooth' && !trip.recording?.goesOnSince;

/** Takes over what the Android app's own recording has counted. It goes on while the screen is off. */
export function recordAndroidDistance(trip: Trip, androidKm: number, unit: DistanceUnit): Trip {
  const km = toKm(trip.distance || 0, unit);
  const known = trip.recording?.android;
  let kmBefore = km; // a new recording, which has begun at 0
  if (known && androidKm >= known.km) kmBefore = known.kmBefore;
  else if (!known && isRecordedFromStart(trip)) kmBefore = 0;
  else if (!trip.recording) kmBefore = km - androidKm; // started by hand in an older version, perhaps during a drive
  const total = kmBefore + androidKm;
  const isFarther = total - km > 1e-6; // a millimetre, so that converting miles there and back is no way driven
  if (known?.km === androidKm && !isFarther) return trip;
  return {
    ...trip,
    distance: isFarther ? fromKm(total, unit) : trip.distance,
    kmBeforeCar: trip.kmBeforeCar ?? kmBefore,
    recording: { ...trip.recording, android: { km: androidKm, kmBefore } }
  };
}

/**
 * The car's Bluetooth has started a trip while the driver was filling in the form for one. It is the same trip:
 * what was recorded so far stays, and what the driver has entered counts.
 */
export function takeOverCarTrip(running: Trip, own: Trip): Trip {
  const recorded = locationOf(running, 'start');
  const entered = locationOf(own, 'start');
  let place = entered;
  if (isExactPlace(recorded)) {
    const isTyped = !entered?.latitude && !isPlaceholderAddress(entered?.address);
    place = isTyped ? { ...recorded, address: entered!.address } : recorded;
  }
  const { recording } = running.recording?.carGone ? goOn(running) : running;
  return {
    ...own,
    id: running.id,
    registrationNumber: own.registrationNumber || running.registrationNumber,
    distance: running.distance,
    start: { ...own.start, value: own.start.value || running.start.value, timestamp: running.start.timestamp, location: place },
    startLocation: place,
    routeCoordinates: running.routeCoordinates?.length ? running.routeCoordinates : own.routeCoordinates,
    kmBeforeCar: running.kmBeforeCar,
    recording: { ...recording }
  };
}

/** The end of a running trip, if it ends now where the phone is. `recent` is what the counting remembers of the drive. */
export const stopNow = (trip: Trip, place: LocationPoint | null, unit: DistanceUnit, recent = NO_FIXES): TripStop => {
  const km = toKm(trip.distance || 0, unit);
  const { android, countedTo } = trip.recording ?? {};
  const isCountedHere = !android && !!countedTo && recent.counted?.time === countedTo.time;
  return {
    time: new Date().toISOString(),
    km: isCountedHere ? atEnd({ ...recent, km, counted: countedTo }).km : km,
    routePoints: trip.routeCoordinates?.length ?? 0,
    // The address belongs to an earlier place. The one of this place is looked up later.
    location: isExactPlace(place) ? { ...place, address: coordinateText(place.latitude, place.longitude) } : undefined
  };
};

/** Marks the car's Bluetooth as gone. */
export const withCarGone = (trip: Trip, carGone: TripStop): Trip => ({ ...trip, recording: { ...trip.recording, carGone } });

/**
 * The trip goes on: the car is back, or the driver has tapped Resume Driving. Android has ended its recording of the
 * drive by then, and the next one begins at 0.
 */
export const goOn = (trip: Trip): Trip => ({
  ...trip,
  recording: { ...trip.recording, carGone: undefined, android: undefined, goesOnSince: new Date().toISOString() }
});

/** True when the car's Bluetooth was only on for a moment and the car did not move, such as for the radio. */
export const isFalseStart = (trip: Trip, stop: TripStop, unit: DistanceUnit): boolean =>
  trip.triggerSource === 'bluetooth' &&
  roundDistance(fromKm(stop.km, unit)) === 0 &&
  Date.parse(stop.time) - Date.parse(trip.start.timestamp) < 60_000;

/** The trip as it ends at a stop. What was recorded after it, such as the walk from the car, does not belong to it. */
export const endAt = (trip: Trip, stop: TripStop, unit: DistanceUnit): Trip => {
  const distance = roundDistance(fromKm(stop.km, unit));
  // Without a position, a trip still has the text that said that the phone was looking for one
  const recorded = isKnownPlace(locationOf(trip, 'start')) ? trip : withoutPlace(trip, 'start');
  return {
    ...withoutRecording(recorded),
    status: 'completed',
    distance,
    routeCoordinates: trip.routeCoordinates?.slice(0, stop.routePoints),
    end: { value: trip.start.value + Math.round(distance), timestamp: stop.time, location: stop.location },
    endLocation: stop.location
  };
};

/** The finished trip when it ends by itself. The home and work rules decide its type, unless the driver has. */
export const finishTrip = (trip: Trip, stop: TripStop, unit: DistanceUnit): Trip =>
  classifyTrip({ ...endAt(trip, stop, unit), verificationStatus: 'pending', tripType: trip.tripType || 'work' });

/** The trip as the logbook keeps it, without what only the recording needed. */
export const withoutRecording = ({ recording, ...trip }: Trip): Trip => trip;
