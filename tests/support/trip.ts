import type { Trip } from '../../types';

/** A finished trip of 10 km in car ABC123. A test names only what matters to it. */
export function trip(id: string, changes: Partial<Trip> = {}): Trip {
  return {
    id,
    status: 'completed',
    verificationStatus: 'verified',
    start: { value: 45200, timestamp: '2026-12-20T09:00:00+11:00' },
    end: { value: 45210, timestamp: '2026-12-20T09:20:00+11:00' },
    distance: 10,
    registrationNumber: 'ABC123',
    tripType: 'work',
    trackingMode: 'gps',
    startLocation: { latitude: -33.8688, longitude: 151.2093, address: '1 George St, Sydney NSW 2000' },
    endLocation: { latitude: -33.8143, longitude: 151, address: '10 Church St, Parramatta NSW 2150' },
    ...changes
  };
}

/** A GPS trip in car ABC123 that is running. */
export function runningTrip(id: string, changes: Partial<Trip> = {}): Trip {
  const { end, endLocation, verificationStatus, ...started } = trip(id, { status: 'active', distance: 4.2 });
  return { ...started, start: { value: 45210, timestamp: '2026-12-24T09:30:00+11:00' }, ...changes };
}
