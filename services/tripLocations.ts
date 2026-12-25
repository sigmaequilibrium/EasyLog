import { LocationPoint, Trip } from '../types';
import { coordinateText, isPlaceholderAddress, reverseGeocode } from './gpsService';

export type TripEnd = 'start' | 'end';

/** Where a trip starts or ends. Older trips have the coordinates only at the odometer reading. */
export const locationOf = (trip: Trip, end: TripEnd): LocationPoint | undefined => {
  const own = end === 'start' ? trip.startLocation : trip.endLocation;
  const atReading = end === 'start' ? trip.start.location : trip.end?.location;
  if (own?.latitude || !atReading?.latitude) return own ?? atReading;
  return { ...atReading, address: own?.address || atReading.address };
};

/** The app looks for a better address than an unnamed road, but it is one. The other placeholders say nothing about the place. */
const isAddress = (address = ''): boolean => !isPlaceholderAddress(address) || /unnamed road/i.test(address);

/** True when a place has coordinates or an address, and not only a text that stands in for them. */
export const isKnownPlace = (place?: LocationPoint): place is LocationPoint => !!place?.latitude || isAddress(place?.address);

/** Where a place is: its address, or its coordinates as long as nobody knows the address. Empty when nothing is known. */
export const placeText = (place?: LocationPoint): string => {
  if (isAddress(place?.address)) return place!.address!;
  return place?.latitude ? coordinateText(place.latitude, place.longitude) : '';
};

/** The same trip with another address, and with other coordinates if there are any. */
export const withAddress = (trip: Trip, end: TripEnd, address: string, coordinates?: Partial<LocationPoint> | null): Trip => {
  const location: LocationPoint = { latitude: 0, longitude: 0, ...locationOf(trip, end), ...coordinates, address };
  if (end === 'start') return { ...trip, startLocation: location, start: { ...trip.start, location } };
  return { ...trip, endLocation: location, ...(trip.end && { end: { ...trip.end, location } }) };
};

/** The same trip without the place where it starts or ends. */
export const withoutPlace = (trip: Trip, end: TripEnd): Trip => {
  if (end === 'start') return { ...trip, startLocation: undefined, start: { ...trip.start, location: undefined } };
  return { ...trip, endLocation: undefined, ...(trip.end && { end: { ...trip.end, location: undefined } }) };
};

/** True when a trip has coordinates, but no address was found for them yet. */
export const isMissingAddress = (trip: Trip, end: TripEnd): boolean => {
  const location = locationOf(trip, end);
  return !!location?.latitude && !!location.longitude && isPlaceholderAddress(location.address);
};

export type FoundAddresses = Partial<Record<TripEnd, string>>;

/** Looks up addresses from the coordinates of a trip. Returns only what was found, or null when nothing was. */
export const findAddresses = async (trip: Trip, ends: TripEnd[], forceFresh = false): Promise<FoundAddresses | null> => {
  const found: FoundAddresses = {};
  await Promise.all(ends.map(async end => {
    const location = locationOf(trip, end);
    if (!location?.latitude || !location.longitude) return;
    const address = await reverseGeocode(location.latitude, location.longitude, forceFresh);
    if (address && !isPlaceholderAddress(address)) found[end] = address;
  }));
  return found.start || found.end ? found : null;
};

export const withAddresses = (trip: Trip, { start, end }: FoundAddresses): Trip => {
  const withStart = start ? withAddress(trip, 'start', start) : trip;
  return end ? withAddress(withStart, 'end', end) : withStart;
};

/** Fills in the addresses that are still missing. What the driver has entered in the meantime stays. */
export const fillMissingAddresses = (trip: Trip, { start, end }: FoundAddresses): Trip =>
  withAddresses(trip, {
    start: isMissingAddress(trip, 'start') ? start : undefined,
    end: isMissingAddress(trip, 'end') ? end : undefined
  });

/** Looks up the addresses that a trip is missing. */
export const findMissingAddresses = (trip: Trip, forceFresh = false): Promise<FoundAddresses | null> =>
  findAddresses(trip, (['start', 'end'] as const).filter(end => isMissingAddress(trip, end)), forceFresh);
