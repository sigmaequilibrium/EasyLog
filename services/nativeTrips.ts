import { HomeWorkConfig, Trip } from '../types';
import { lastOdometer, LogbookData } from './logbook';
import { isPlaceholderAddress } from './gpsService';
import { withoutRecording } from './liveTrip';
import { classifyTrip } from './locationConfigService';
import { convertDistance, fromKm, roundDistance } from './units';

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

const startOf = (drive: NativeDrive): number => Date.parse(drive.startTime ?? '') || Date.now();

// The phone can only be on one drive at a time. So a GPS trip whose car connected during a drive is a record of that
// drive. The app and Android notice the car at slightly different moments.
const startedDuring = (trip: Trip, from: string, to: string): boolean => {
  const start = Date.parse(trip.carConnectedAt ?? trip.start.timestamp);
  return trip.trackingMode === 'gps' && start >= Date.parse(from) - MINUTE && start < Date.parse(to);
};

// Older versions left the app's own record of a drive running after the drive was logged
const isLogged = (running: Trip, trips: Trip[]): boolean =>
  running.triggerSource === 'bluetooth' &&
  trips.some(({ triggerSource, registrationNumber, start, end }) =>
    triggerSource === 'bluetooth' && registrationNumber === running.registrationNumber && end && startedDuring(running, start.timestamp, end.timestamp)
  );

/**
 * Adds the drives that Android recorded while the app was closed or in the background. The app may have recorded the
 * same drive while it was open: every kilometre has to end up in the logbook exactly once.
 * The type comes from the home and work rules, and without a rule from the settings of the car.
 */
export function addNativeDrives(
  now: Pick<LogbookData, 'trips' | 'activeTrip' | 'unit'>,
  drives: NativeDrive[],
  settings: { vehicle: string; tripTypeOf: (vehicle: string) => 'work' | 'personal'; homeWork: HomeWorkConfig }
): { trips: Trip[]; activeTrip: Trip | null; added: Trip[] } {
  let { trips, activeTrip } = now;
  const added: Trip[] = [];
  if (activeTrip && isLogged(activeTrip, trips)) activeTrip = null;

  // One after another, because each one starts at the odometer reading of the one before
  for (const drive of [...drives].sort((a, b) => startOf(a) - startOf(b))) {
    const distance = roundDistance(convertDistance(drive.distanceKm || 0, 'km', now.unit));
    if (distance < 0.1) continue; // false start or ignition test

    const startTime = drive.startTime || new Date().toISOString();
    const endTime = drive.endTime || new Date().toISOString();
    const isPartOfDrive = (trip: Trip) => startedDuring(trip, startTime, endTime);

    const logged = trips.filter(trip => trip.end && isPartOfDrive(trip));
    const lastLogged = logged.sort((a, b) => Date.parse(b.end!.timestamp) - Date.parse(a.end!.timestamp))[0];
    const missing = roundDistance(distance - logged.reduce((sum, trip) => sum + (trip.distance || 0), 0));
    const running = activeTrip && isPartOfDrive(activeTrip) ? activeTrip : null;
    const isComplete = lastLogged && (missing < 0.1 || (!running && Date.parse(endTime) - Date.parse(lastLogged.end!.timestamp) < 2 * MINUTE));

    // Android has finished this drive, so the app cannot still be recording it
    if (running) activeTrip = null;
    if (isComplete) continue;

    const vehicle = running?.registrationNumber || drive.vehicleReg || settings.vehicle;
    const startLocation = { latitude: drive.startLat || 0, longitude: drive.startLon || 0, address: drive.startAddress || 'Start location' };
    const endLocation = { latitude: drive.endLat || 0, longitude: drive.endLon || 0, address: drive.endAddress || 'End location' };
    const startOdometer = lastOdometer(trips, vehicle) || 0;
    const start = lastLogged
      ? { value: startOdometer, timestamp: lastLogged.end!.timestamp, location: lastLogged.endLocation || startLocation }
      : { value: startOdometer, timestamp: startTime, location: startLocation };

    let trip: Trip = {
      id: crypto.randomUUID(),
      status: 'completed',
      verificationStatus: 'pending',
      distance: missing,
      tripType: settings.tripTypeOf(vehicle),
      registrationNumber: vehicle,
      trackingMode: 'gps',
      triggerSource: 'bluetooth',
      notes: drive.notes || 'Recorded in background via car Bluetooth',
      start,
      end: { value: start.value + Math.round(missing), timestamp: endTime, location: endLocation },
      startLocation: start.location,
      endLocation
    };
    if (running) {
      // What the app knows about its own trip stays: the driver may have set the type, client or notes
      const ownStart = running.startLocation || running.start.location;
      const place = ownStart?.latitude && !isPlaceholderAddress(ownStart.address) ? ownStart : trip.startLocation;
      // Android records from the moment the car connected. The driver may have started the trip before that.
      const total = roundDistance(missing + fromKm(Math.max(0, running.recording?.kmBeforeCar ?? 0), now.unit));
      trip = {
        ...trip,
        ...withoutRecording(running),
        status: 'completed',
        verificationStatus: 'pending',
        distance: total,
        notes: running.notes || trip.notes,
        start: { ...running.start, location: place },
        end: { ...trip.end!, value: running.start.value + Math.round(total) },
        startLocation: place
      };
    }
    trip = classifyTrip(trip, settings.homeWork);
    trips = [trip, ...trips];
    added.push(trip);
  }

  return { trips, activeTrip, added };
}
