import { OdometerReading, Trip } from '../types';
import { LogbookChange, LogbookData, ownTrips } from './logbook';
import { isInlinePhoto, isPhotoReference, photosOf, readPhoto, replacePhotos, storePhoto, withPhotosOf } from './photoStore';
import { convertTrip, DistanceUnit } from './units';

/** What a backup file holds. Files come from the export, the archive, a snapshot or the backup folder. */
export interface BackupFile {
  trips: Trip[];
  activeTrip: Trip | null;
  /** The unit of the numbers. Files from older versions may not say. */
  unit?: DistanceUnit;
  /** Only an archive or an export of the whole log has settings. */
  settings?: Record<string, string>;
  /** How many entries could not be read as trips. */
  unreadable: number;
}

const readReading = (reading: any): OdometerReading | null => {
  if (!reading || typeof reading.timestamp !== 'string' || isNaN(Date.parse(reading.timestamp))) return null;
  // Older versions saved an odometer that was left empty as null
  const value = reading.value === null ? 0 : Number(reading.value);
  return Number.isFinite(value) ? { ...reading, value } : null;
};

const readTrip = (entry: any): Trip | null => {
  const start = readReading(entry?.start);
  const end = entry?.end ? readReading(entry.end) : undefined;
  if (!entry?.id || !start || end === null) return null;
  const trip: Trip = { ...entry, id: String(entry.id), start, status: entry.status === 'active' && !end ? 'active' : 'completed' };
  if (end) trip.end = end;
  if (!Number.isFinite(trip.distance)) delete trip.distance;
  if (!Array.isArray(trip.routeCoordinates)) delete trip.routeCoordinates;
  for (const field of ['notes', 'clientName', 'registrationNumber'] as const) {
    if (trip[field] === undefined || trip[field] === null) delete trip[field];
    else trip[field] = String(trip[field]);
  }
  return trip;
};

const readUnit = (value: unknown): DistanceUnit | undefined => (value === 'km' || value === 'mi' ? value : undefined);

/** Reads a backup file. Returns null for anything that is not one, such as a file from another app. */
export function readBackupFile(text: string): BackupFile | null {
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const entries = Array.isArray(json) ? json : json?.history ?? (json?.activeTrip ? [] : null);
  if (!Array.isArray(entries)) return null;

  const trips = entries.map(readTrip);
  const readable = trips.filter((trip): trip is Trip => !!trip);
  if (entries.length > 0 && readable.length === 0) return null;

  const running = readTrip(json.activeTrip);
  const file: BackupFile = {
    trips: ownTrips(readable),
    activeTrip: running && !running.end ? { ...running, status: 'active' } : null,
    unit: readUnit(json.settings?.distanceUnit) ?? readUnit(json.distanceUnit),
    unreadable: entries.length - readable.length
  };
  if (file.activeTrip && file.trips.some(trip => trip.id === file.activeTrip!.id)) file.activeTrip = null;
  if (json.settings && typeof json.settings === 'object') {
    const { vehicles, distanceUnit, ...stored } = json.settings;
    file.settings = Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    // Archives from older versions only have the cars and the unit
    if (Array.isArray(vehicles) && !file.settings.easylog_vehicles) {
      file.settings.easylog_vehicles = JSON.stringify(vehicles.filter(vehicle => typeof vehicle === 'string'));
    }
  }
  return file;
}

/** The text of a small file with trips only, for a snapshot and for the backup folder. */
export const snapshotFile = (trips: Trip[], unit: DistanceUnit): string =>
  JSON.stringify({ timestamp: new Date().toISOString(), distanceUnit: unit, history: trips }, null, 2);

/** Writes the whole logbook to a file. The photos come along, so that it is complete on another phone as well. */
export async function writeBackupFile(
  { trips, activeTrip, unit }: Pick<LogbookData, 'trips' | 'activeTrip' | 'unit'>,
  settings: Record<string, string>
): Promise<Blob> {
  // One part for each trip, because all photos together can be too much for a single string
  const parts: BlobPart[] = [`{\n"timestamp": ${JSON.stringify(new Date().toISOString())},\n"history": [`];
  for (let i = 0; i < trips.length; i++) {
    parts.push(new Blob([i > 0 ? ',\n' : '\n', JSON.stringify(await embedPhotos(trips[i]))]));
  }
  parts.push('\n]');
  if (activeTrip) parts.push(',\n"activeTrip": ', JSON.stringify(await embedPhotos(activeTrip)));
  const vehicles = JSON.parse(settings.easylog_vehicles || '[]');
  parts.push(',\n"settings": ', JSON.stringify({ vehicles, distanceUnit: unit, ...settings }, null, 2), '\n}\n');
  return new Blob(parts, { type: 'application/json' });
}

const replacePhotosAsync = async (trip: Trip, replace: (url: string) => Promise<string | undefined>): Promise<Trip> => {
  const replaced = new Map<string, string | undefined>();
  for (const url of photosOf(trip)) {
    if (!replaced.has(url)) replaced.set(url, await replace(url));
  }
  return replacePhotos(trip, url => replaced.get(url));
};

// A photo that cannot be read now stays in the file as a reference. This device may find it again later.
const embedPhotos = (trip: Trip): Promise<Trip> =>
  replacePhotosAsync(trip, async url => (isPhotoReference(url) ? await readPhoto(url).catch(() => undefined) : undefined) ?? url);

/** Moves the photos of a file into the photo store, and drops references to photos that this device does not have. */
export const storeFilePhotos = (trip: Trip): Promise<Trip> =>
  replacePhotosAsync(trip, async url => {
    if (isInlinePhoto(url)) return storePhoto(url).catch(() => url);
    if (isPhotoReference(url)) return (await readPhoto(url).catch(() => undefined)) ? url : undefined;
    return url;
  });

/**
 * The logbook after a file or snapshot has replaced its trips. Photos, routes and a running trip that only the
 * current logbook has are kept. An export with settings brings its unit along. Other files are converted.
 */
export function restoreFrom(now: LogbookData, file: BackupFile): LogbookChange {
  const unit = (file.settings && file.unit) || now.unit;
  const convertOwn = (trip: Trip) => convertTrip(trip, now.unit, unit);
  const convertFromFile = (trip: Trip) => convertTrip(trip, file.unit ?? unit, unit);
  const currentById = new Map(now.trips.map(trip => [trip.id, trip]));
  const restored = file.trips.map(convertFromFile).map(trip => {
    const current = currentById.get(trip.id);
    if (!current) return trip;
    const hasBetterRoute = (current.routeCoordinates?.length ?? 0) > (trip.routeCoordinates?.length ?? 0);
    return withPhotosOf(hasBetterRoute ? { ...trip, routeCoordinates: current.routeCoordinates } : trip, current);
  });
  const running = now.activeTrip ? convertOwn(now.activeTrip) : file.activeTrip && convertFromFile(file.activeTrip);
  return {
    unit,
    // A file that holds nothing but a running trip does not empty the logbook
    trips: restored.length > 0 ? restored : now.trips.map(convertOwn),
    activeTrip: running,
    backups: now.backups.map(backup => ({ ...backup, unit: backup.unit ?? now.unit }))
  };
}
