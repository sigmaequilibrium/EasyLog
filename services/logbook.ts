import { Backup, Trip } from '../types';
import { isInlinePhoto, photosOf, replacePhotos, storePhoto, withPhotosOf } from './photoStore';
import { Route, simplifyRoute } from './route';
import { convertDistance, convertTrip, DistanceUnit } from './units';

// The one place that reads and writes the trips, the running trip, the snapshots and the unit they are in.
//
// Every change is a function of the newest data. So a timer, a slow address lookup, a form that has been
// open for a while or a second tab can never write an old copy of the whole list back.

export interface LogbookData {
  trips: Trip[];
  activeTrip: Trip | null;
  backups: Backup[];
  unit: DistanceUnit;
  /** True until something of the driver's own is saved. Only then may the app show its sample trips. */
  isNew: boolean;
  /** True when the browser had no room for the last change of the trips, or has none for the running trip. */
  isFull: boolean;
}

export type LogbookChange = Partial<Pick<LogbookData, 'trips' | 'activeTrip' | 'backups' | 'unit'>>;

const TRIPS = 'easylog_trips';
const ACTIVE_TRIP = 'easylog_active_trip';
const BACKUPS = 'easylog_backups';
const UNIT = 'easylog_unit';
const KEYS = [TRIPS, ACTIVE_TRIP, BACKUPS, UNIT];

/** True for the keys that hold the logbook itself. Every other easylog_ key is a setting. */
export const isLogbookKey = (key: string): boolean => KEYS.includes(key);

// The app was called SnapLog before. Its trips are merged into the logbook, and the rest gets the new name.
const LEGACY_TRIPS = 'snaplog_trips';
const LEGACY_NAMES = ['active_trip', 'backups', 'vehicles', 'unit', 'tracking_mode', 'wake_lock', 'high_accuracy', 'bt_config', 'passenger_mode', 'home_work_config', 'place_rules'];

const MAX_BACKUPS = 6;
const COARSE_ROUTE_TOLERANCE = 25; // metres

const parse = (text: string | null): any => {
  try {
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
};

const parseList = (text: string | null): any[] | null => {
  const list = parse(text);
  return Array.isArray(list) ? list : null;
};

/** The driver's own trips in a list: no samples, and one entry for each trip. The finished entry wins over an unfinished one. */
export const ownTrips = (list: Trip[]): Trip[] => {
  const byId = new Map<string, Trip>();
  for (const trip of list) {
    if (!trip?.id || !trip.start || String(trip.id).startsWith('demo-')) continue;
    const known = byId.get(trip.id);
    if (!known || (!known.end && trip.end)) byId.set(trip.id, trip);
  }
  return [...byId.values()];
};

/** The trips of a snapshot, in the unit that the logbook uses now. */
export const snapshotTrips = (backup: Backup, unit: DistanceUnit): Trip[] =>
  ownTrips(backup.data).map(trip => convertTrip(trip, backup.unit ?? unit, unit));

/**
 * Switches between kilometres and miles. `convert` recalculates every number. Without it, only the label changes.
 * The distance of the running trip is always converted: the app itself measured it in the unit used so far.
 */
export const switchUnit = (now: LogbookData, unit: DistanceUnit, convert: boolean): LogbookChange => {
  if (!convert) {
    const running = now.activeTrip;
    return {
      unit,
      activeTrip: running?.distance ? { ...running, distance: convertDistance(running.distance, now.unit, unit) } : running,
      backups: now.backups.map(backup => ({ ...backup, unit }))
    };
  }
  return {
    unit,
    trips: now.trips.length > 0 ? now.trips.map(trip => convertTrip(trip, now.unit, unit)) : now.trips,
    activeTrip: now.activeTrip && convertTrip(now.activeTrip, now.unit, unit),
    backups: now.backups.map(backup => ({ ...backup, unit: backup.unit ?? now.unit }))
  };
};

/** The latest finished trip of a car. */
export const lastTrip = (trips: Trip[], vehicle: string): Trip | null =>
  trips
    .filter(trip => trip.registrationNumber === vehicle && trip.status === 'completed' && trip.end)
    .sort((a, b) => Date.parse(b.end!.timestamp) - Date.parse(a.end!.timestamp))[0] ?? null;

/** The odometer reading at the end of that trip, as a whole number like on the dashboard. */
export const lastOdometer = (trips: Trip[], vehicle: string): number | null => {
  const value = lastTrip(trips, vehicle)?.end?.value;
  return value ? Math.round(value) : null;
};

/**
 * Applies an edit to the newest version of a trip. Only what differs from the version that was edited is taken over,
 * so an address or photo that was saved while the form was open stays.
 */
export const applyEdit = (newest: Trip, before: Trip, after: Trip): Trip => {
  const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const keys = [...Object.keys(before), ...Object.keys(after)] as (keyof Trip)[];
  const changes = keys.filter(key => !isSame(before[key], after[key])).map(key => [key, after[key]]);
  return { ...newest, ...Object.fromEntries(changes) };
};

const coarseRoutes = new WeakMap<Route, Route>();

const withCoarseRoute = (trip: Trip): Trip => {
  const route = trip.routeCoordinates;
  if (!route) return trip;
  if (!coarseRoutes.has(route)) coarseRoutes.set(route, simplifyRoute(route, COARSE_ROUTE_TOLERANCE));
  return { ...trip, routeCoordinates: coarseRoutes.get(route) };
};

const withoutInlinePhotos = (trip: Trip): Trip => replacePhotos(trip, url => (isInlinePhoto(url) ? undefined : url));

/** Trips as a snapshot holds them: without the photos themselves and with coarse routes, so that several snapshots fit. */
export const lightTrips = (trips: Trip[]): Trip[] => trips.map(trip => withCoarseRoute(withoutInlinePhotos(trip)));

const addSnapshot = (backups: Backup[], trips: Trip[], unit: DistanceUnit): Backup[] => {
  const data = lightTrips(trips);
  const text = JSON.stringify(data);
  const newest = backups[0];
  if (newest && (newest.unit ?? unit) === unit && JSON.stringify(newest.data) === text) return backups;
  const snapshot: Backup = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    tripCount: trips.length,
    sizeBytes: new Blob([text]).size,
    unit,
    data
  };
  return [snapshot, ...backups].slice(0, MAX_BACKUPS);
};

export function createLogbook(storage: Storage) {
  let data: LogbookData = { trips: [], activeTrip: null, backups: [], unit: 'km', isNew: true, isFull: false };
  // The stored texts that `data` belongs to. When a stored text differs, another tab has saved something.
  const seen: Record<string, string | null> = {};
  // True after a change of the trips did not fit, until the next one does
  let isTripChangeLost = false;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(listener => listener());

  const put = (key: string, text: string | null) => {
    if (text === null) storage.removeItem(key);
    else storage.setItem(key, text);
    seen[key] = text;
  };

  // The old entry makes room first. It comes back when the new one cannot be written.
  const moveLegacy = (from: string, to: string, text: string | null) => {
    const legacy = storage.getItem(from)!;
    storage.removeItem(from);
    try {
      if (text !== null) storage.setItem(to, text);
    } catch {
      storage.setItem(from, legacy);
    }
  };

  const takeOverLegacyData = () => {
    for (const name of LEGACY_NAMES) {
      const legacy = storage.getItem(`snaplog_${name}`);
      const isKnown = storage.getItem(`easylog_${name}`) !== null;
      if (legacy !== null) moveLegacy(`snaplog_${name}`, `easylog_${name}`, isKnown ? null : legacy);
    }
    const legacyTrips = storage.getItem(LEGACY_TRIPS);
    if (legacyTrips === null) return;
    const merged = ownTrips([...(parseList(storage.getItem(TRIPS)) ?? []), ...(parseList(legacyTrips) ?? [])]);
    moveLegacy(LEGACY_TRIPS, TRIPS, merged.length > 0 ? JSON.stringify(merged) : null);
  };

  /** Takes over what is stored now, which can be newer than what this tab knows. Returns whether anything was. */
  const refresh = (): boolean => {
    const isFirst = seen[TRIPS] === undefined;
    if (isFirst) takeOverLegacyData();
    const changed = KEYS.filter(key => storage.getItem(key) !== seen[key]);
    if (changed.length === 0) return false;
    for (const key of changed) seen[key] = storage.getItem(key);

    const next = { ...data };
    if (changed.includes(UNIT)) next.unit = seen[UNIT] === 'mi' ? 'mi' : 'km';
    if (changed.includes(BACKUPS)) next.backups = (parseList(seen[BACKUPS]) ?? []).filter(backup => Array.isArray(backup?.data));
    if (changed.includes(TRIPS)) {
      const stored = parseList(seen[TRIPS]);
      next.trips = ownTrips(stored ?? []);
      // A lost or damaged list comes back from the newest snapshot
      if (isFirst && next.trips.length === 0 && next.backups.length > 0) next.trips = snapshotTrips(next.backups[0], next.unit);
      // Older versions stored the sample trips. An empty list means that the driver has deleted the last trip.
      next.isNew = next.trips.length === 0 && (seen[TRIPS] === null || !!stored?.length);
    }
    if (changed.includes(ACTIVE_TRIP)) {
      const stored = parse(seen[ACTIVE_TRIP]);
      next.activeTrip = stored?.id && stored.start ? stored : null;
    }

    // The running trip and the logbook never hold the same trip: once it is finished, it is not running any more.
    const sameTrip = next.activeTrip && next.trips.find(trip => trip.id === next.activeTrip!.id);
    if (sameTrip?.end) next.activeTrip = null;
    else if (sameTrip) next.trips = next.trips.filter(trip => trip !== sameTrip);

    data = next;
    return true;
  };

  /**
   * Writes everything that changed, or nothing. When the browser has no room left, the oldest snapshots make way,
   * but `keep` of the newest stay. If that is not enough, the drawn routes get coarser. Every trip stays.
   * Returns what is stored now, or null when it did not fit.
   */
  const save = (next: LogbookData, keep: number): LogbookData | null => {
    const before = { ...seen };
    const putBack = () => {
      put(BACKUPS, null);
      for (const key of [TRIPS, ACTIVE_TRIP, UNIT, BACKUPS]) {
        try {
          put(key, before[key]);
        } catch {
          // Another tab took the room. What is stored under the key stays.
        }
      }
    };
    const putAllButBackups = () => {
      if (next.trips !== data.trips) put(TRIPS, JSON.stringify(next.trips));
      // Compared by its text, because a running trip that did not fit before is only in memory
      const running = next.activeTrip && JSON.stringify(next.activeTrip);
      if (running !== seen[ACTIVE_TRIP]) put(ACTIVE_TRIP, running);
      if (next.unit !== data.unit) put(UNIT, next.unit);
    };
    const attempts = [
      () => {},
      () => put(BACKUPS, null),
      () => {
        next = { ...next, trips: next.trips.map(withCoarseRoute) };
      }
    ];

    let isStored = false;
    for (const makeRoom of attempts) {
      makeRoom();
      try {
        putAllButBackups();
        isStored = true;
        break;
      } catch {
        // No room yet
      }
    }
    if (!isStored) {
      putBack();
      return null;
    }
    if (next.backups === data.backups && seen[BACKUPS] === before[BACKUPS]) return next;
    for (let count = next.backups.length; count >= keep; count--) {
      const backups = count === next.backups.length ? next.backups : next.backups.slice(0, count);
      try {
        put(BACKUPS, JSON.stringify(backups));
        return { ...next, backups };
      } catch {
        // One snapshot fewer
      }
    }
    putBack();
    return null;
  };

  return {
    get: (): LogbookData => {
      if (seen[TRIPS] === undefined) refresh();
      return data;
    },

    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** Call this when another tab may have saved something. */
    sync: () => {
      if (refresh()) notify();
    },

    /**
     * Changes the logbook. `update` gets the newest data and returns the parts that change.
     * With snapshot 'after', a snapshot of the changed trips is added. With 'before', the logbook as it is now is kept
     * as a snapshot first, and without room for that nothing changes.
     * Returns whether the change is stored. A change that is not stored is not made, except to the running trip:
     * its recording goes on in memory.
     */
    change: (update: (now: LogbookData) => LogbookChange, snapshot?: 'after' | 'before'): boolean => {
      const wasChanged = refresh();
      const wanted = update(data);
      const next: LogbookData = { ...data, ...wanted };
      next.isNew = data.isNew && next.trips === data.trips;
      if (snapshot === 'before' && data.trips.length > 0) next.backups = addSnapshot(next.backups, data.trips, data.unit);
      if (snapshot === 'after' && next.trips !== data.trips) next.backups = addSnapshot(next.backups, next.trips, next.unit);
      if (next.trips === data.trips && next.activeTrip === data.activeTrip && next.backups === data.backups && next.unit === data.unit) {
        if (wasChanged) notify();
        return true;
      }

      const changesTrips = next.trips !== data.trips;
      const saved = save(next, snapshot === 'before' ? Math.min(1, next.backups.length) : 0);
      if (changesTrips) isTripChangeLost = !saved;
      if (saved) data = { ...saved, isFull: isTripChangeLost };
      else data = { ...data, activeTrip: changesTrips || next.unit !== data.unit ? data.activeTrip : next.activeTrip, isFull: true };
      notify();
      return !!saved;
    }
  };
}

export type Logbook = ReturnType<typeof createLogbook>;

export const logbook = createLogbook(globalThis.localStorage);

/** Starts recording a trip. Returns false when another trip is running already. */
export const startTrip = (trip: Trip): boolean => {
  logbook.change(({ activeTrip }) => ({ activeTrip: activeTrip ?? trip }));
  return logbook.get().activeTrip?.id === trip.id;
};

/** Changes the running trip. Does nothing when it has ended in the meantime, even if another one has started. */
export const updateRunningTrip = (id: string, update: (trip: Trip) => Trip): boolean =>
  logbook.change(({ activeTrip }) => (activeTrip?.id === id ? { activeTrip: update(activeTrip) } : {}));

/** Stops recording a trip without logging it. */
export const discardRunningTrip = (id: string): boolean =>
  logbook.change(({ activeTrip }) => (activeTrip?.id === id ? { activeTrip: null } : {}));

let isMovingPhotos = false;

/**
 * Moves photos out of the trips into the photo store. A trip is always saved with its photo first, and the photo
 * only leaves the trip after the store has given it back unchanged. In a browser without the store, nothing moves.
 */
export async function movePhotosOut(book: Logbook): Promise<void> {
  if (isMovingPhotos) return;
  isMovingPhotos = true;
  const findPhoto = () => {
    const { trips, activeTrip } = book.get();
    return [activeTrip, ...trips].flatMap(photosOf).find(isInlinePhoto);
  };
  try {
    // Ask the browser not to throw the photos away when the device runs short of space
    if (findPhoto()) void navigator.storage?.persist?.();
    for (let photo = findPhoto(); photo; photo = findPhoto()) {
      const reference = await storePhoto(photo);
      const isMoved = book.change(({ trips, activeTrip, backups }) => {
        const move = (trip: Trip) => replacePhotos(trip, url => (url === photo ? reference : url));
        const moved = new Map(trips.map(trip => [trip.id, move(trip)] as const).filter(([, trip]) => photosOf(trip).includes(reference)));
        const complete = (trip: Trip) => (moved.has(trip.id) ? withPhotosOf(trip, withoutInlinePhotos(moved.get(trip.id)!)) : trip);
        return {
          trips: moved.size > 0 ? trips.map(trip => moved.get(trip.id) ?? trip) : trips,
          activeTrip: activeTrip && move(activeTrip),
          // Snapshots leave photos out, but they can hold the reference
          backups: moved.size > 0 ? backups.map(backup => ({ ...backup, data: backup.data.map(complete) })) : backups
        };
      });
      if (!isMoved) return;
    }
  } catch (e) {
    console.warn('The photos stay in the trips, because this browser cannot store them separately.', e);
  } finally {
    isMovingPhotos = false;
  }
}
