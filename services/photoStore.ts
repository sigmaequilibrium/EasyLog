import { OdometerReading, Trip } from '../types';

// Odometer photos take about 230,000 characters each, and localStorage holds only about five million in all.
// Ten trips with photos filled it. So the photos are kept in IndexedDB, and a trip holds a short reference: "photo:<id>".

const DB_NAME = 'EasyLogPhotos';
const STORE_NAME = 'photos';
const REFERENCE = 'photo:';

export const isPhotoReference = (url?: string): boolean => !!url?.startsWith(REFERENCE);
export const isInlinePhoto = (url?: string): boolean => !!url?.startsWith('data:');

const openDB = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

// Resolves when the browser has really finished the transaction, not when it has accepted the request.
const run = async <T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await openDB();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode);
      const request = action(transaction.objectStore(STORE_NAME));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
};

/** Stores a photo and returns its reference. Throws when the browser cannot store it. */
export const storePhoto = async (image: string): Promise<string> => {
  const reference = REFERENCE + crypto.randomUUID();
  await run('readwrite', store => store.put(image, reference));
  if ((await readPhoto(reference)) !== image) throw new Error('The photo was not stored');
  return reference;
};

/** The photo behind a reference, or undefined when this device does not have it. */
export const readPhoto = (reference: string): Promise<string | undefined> =>
  run<string | undefined>('readonly', store => store.get(reference));

export const clearPhotos = async (): Promise<void> => {
  await run('readwrite', store => store.clear());
};

/** The photos of a trip's two readings, as they are stored in the trip. */
export const photosOf = (trip: Trip | null): string[] =>
  [trip?.start.imageUrl, trip?.end?.imageUrl].filter((url): url is string => !!url);

/** The same trip with its photos replaced, for example by references. */
export const replacePhotos = (trip: Trip, replace: (url: string) => string | undefined): Trip => {
  const replaceIn = (reading: OdometerReading): OdometerReading => {
    const url = reading.imageUrl && replace(reading.imageUrl);
    return url === reading.imageUrl ? reading : { ...reading, imageUrl: url || undefined };
  };
  const start = replaceIn(trip.start);
  const end = trip.end && replaceIn(trip.end);
  return start === trip.start && end === trip.end ? trip : { ...trip, start, end };
};

/** The same trip with the photos of another version of it, where it has none itself. */
export const withPhotosOf = (trip: Trip, other: Trip): Trip => {
  const complete = <T extends OdometerReading | undefined>(reading: T, known?: OdometerReading): T =>
    reading && !reading.imageUrl && known?.imageUrl ? { ...reading, imageUrl: known.imageUrl } : reading;
  const start = complete(trip.start, other.start);
  const end = complete(trip.end, other.end);
  return start === trip.start && end === trip.end ? trip : { ...trip, start, end };
};
