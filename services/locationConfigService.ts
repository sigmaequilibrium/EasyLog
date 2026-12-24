import { HomeWorkConfig, SavedLocation, LocationPoint, Trip } from '../types';
import { isSameAddress } from './addressMatch';

export const STORAGE_KEY_HOME_WORK = 'easylog_home_work_config';
export const LEGACY_STORAGE_KEY_HOME_WORK = 'snaplog_home_work_config';

export const DEFAULT_HOME_WORK_CONFIG: HomeWorkConfig = {
  home: {
    name: 'Home',
    address: '',
    latitude: null,
    longitude: null,
    radiusMeters: 250
  },
  work: {
    name: 'Office / Work',
    address: '',
    latitude: null,
    longitude: null,
    radiusMeters: 250
  },
  autoDetectHomeAsPersonal: true,
  autoDetectWorkAsBusiness: true,
  itinerantWorkerMode: false
};

export function getStoredHomeWorkConfig(): HomeWorkConfig {
  if (typeof window === 'undefined') return DEFAULT_HOME_WORK_CONFIG;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_HOME_WORK) || localStorage.getItem(LEGACY_STORAGE_KEY_HOME_WORK);
    if (raw) {
      const parsed = JSON.parse(raw);
      let itinerantMode = parsed.itinerantWorkerMode;
      if (typeof itinerantMode !== 'boolean') {
        try {
          const wpRaw = localStorage.getItem('easylog_work_profile_config');
          if (wpRaw) {
            const wp = JSON.parse(wpRaw);
            if (typeof wp.itinerantWorkerMode === 'boolean') {
              itinerantMode = wp.itinerantWorkerMode;
            }
          }
        } catch {}
      }

      return {
        ...DEFAULT_HOME_WORK_CONFIG,
        ...parsed,
        itinerantWorkerMode: itinerantMode !== undefined ? itinerantMode : DEFAULT_HOME_WORK_CONFIG.itinerantWorkerMode,
        home: {
          ...DEFAULT_HOME_WORK_CONFIG.home,
          ...(parsed.home || {})
        },
        work: {
          ...DEFAULT_HOME_WORK_CONFIG.work,
          ...(parsed.work || {})
        }
      };
    } else {
      // Check if work profile has set itinerant mode
      try {
        const wpRaw = localStorage.getItem('easylog_work_profile_config');
        if (wpRaw) {
          const wp = JSON.parse(wpRaw);
          if (typeof wp.itinerantWorkerMode === 'boolean') {
            return {
              ...DEFAULT_HOME_WORK_CONFIG,
              itinerantWorkerMode: wp.itinerantWorkerMode
            };
          }
        }
      } catch {}
    }
  } catch (e) {
    console.warn('Failed to parse home/work config from localStorage', e);
  }
  return DEFAULT_HOME_WORK_CONFIG;
}

export function saveHomeWorkConfig(config: HomeWorkConfig): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_HOME_WORK, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent('easylog_homework_updated', { detail: config }));

    // Keep work profile itinerant flag in sync
    try {
      const wpRaw = localStorage.getItem('easylog_work_profile_config');
      if (wpRaw) {
        const wp = JSON.parse(wpRaw);
        if (wp.itinerantWorkerMode !== config.itinerantWorkerMode) {
          wp.itinerantWorkerMode = config.itinerantWorkerMode;
          localStorage.setItem('easylog_work_profile_config', JSON.stringify(wp));
          window.dispatchEvent(new CustomEvent('easylog_work_profile_updated', { detail: wp }));
        }
      }
    } catch {}
  } catch (e) {
    console.error('Failed to save home/work config', e);
  }
}

/**
 * Calculates straight-line distance in meters between two coordinate points
 */
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  if (lat1 === 0 && lon1 === 0) return Infinity;
  if (lat2 === 0 && lon2 === 0) return Infinity;

  const R = 6371000; // Earth radius in meters
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

const hasCoordinates = <T extends { latitude: number | null; longitude: number | null }>(place: T): place is T & { latitude: number; longitude: number } =>
  !!place.latitude && !!place.longitude;

const HOME_WORDS = ['home', 'my home', 'residence'];
const WORK_WORDS = ['work', 'office', 'the office', 'workplace', 'hq'];

/**
 * Checks whether a given location point (coordinates or address text) matches a saved location.
 * With coordinates on both sides the distance decides. Otherwise the addresses have to name the same house.
 */
export function isLocationMatch(
  point?: LocationPoint | null,
  target?: SavedLocation | null
): boolean {
  if (!point || !target) return false;

  // Only a driver writes just "Home" or "Office" as an address. Many streets and suburbs contain these words.
  const address = point.address?.trim().toLowerCase() ?? '';
  const name = target.name?.trim().toLowerCase() || 'home';
  if (address === name) return true;
  if (name.includes('home') && HOME_WORDS.includes(address)) return true;
  if ((name.includes('work') || name.includes('office')) && WORK_WORDS.includes(address)) return true;

  if (hasCoordinates(point) && hasCoordinates(target)) {
    const threshold = target.radiusMeters || 300; // Generous 300m GPS geofence threshold
    return calculateDistanceMeters(point.latitude, point.longitude, target.latitude, target.longitude) <= threshold;
  }
  return !!address && !!target.address && isSameAddress(address, target.address);
}

export interface TripPurposeEvaluation {
  isHomeTrip: boolean;
  isWorkTrip: boolean;
  isCommute: boolean;
  recommendedType: 'work' | 'personal' | null;
  reason: string | null;
  ruleExplanation: string | null;
}

/**
 * Automatically evaluates whether a trip should be classified as Personal or Work
 * based on Home and Work configuration and ATO Division 28 rules.
 */
export function evaluateTripPurpose(
  startLoc?: LocationPoint | null,
  endLoc?: LocationPoint | null,
  config: HomeWorkConfig = getStoredHomeWorkConfig()
): TripPurposeEvaluation {
  const { home, work, autoDetectHomeAsPersonal, autoDetectWorkAsBusiness, itinerantWorkerMode } = config;

  const startIsHome = isLocationMatch(startLoc, home);
  const endIsHome = isLocationMatch(endLoc, home);
  const startIsWork = isLocationMatch(startLoc, work);
  const endIsWork = isLocationMatch(endLoc, work);

  const isHomeTrip = startIsHome || endIsHome;
  const isWorkTrip = startIsWork || endIsWork;
  const isCommute = (startIsHome && endIsWork) || (startIsWork && endIsHome);

  // 1. Prioritize Auto-detect Home as Personal:
  // When autoDetectHomeAsPersonal is enabled, any journey departing from or arriving at Home is classified as Personal (ATO Division 28)
  // Itinerant workers are the exception: for them a trip between home and a client is work travel
  if (isHomeTrip && autoDetectHomeAsPersonal && !itinerantWorkerMode) {
    let reason = 'Personal: Trip to/from Home';
    let explanation = 'ATO Division 28: Daily commuting or travel to and from your home is classified as non-deductible private travel.';

    if (isCommute) {
      reason = 'Personal: Home ↔ Work Base Commute';
      explanation = 'ATO Division 28: Commuting between your home and work base is classified as non-deductible private travel.';
    } else if (startIsHome && endIsHome) {
      reason = 'Personal: Round-trip from Home';
      explanation = 'Trip commenced and finished at home.';
    } else if (startIsHome) {
      reason = 'Personal: Originating from Home';
      explanation = 'Travel departing from home is classified as personal private travel under ATO record-keeping guidelines.';
    } else if (endIsHome) {
      reason = 'Personal: Returning to Home';
      explanation = 'Travel terminating at home is classified as private commute.';
    }

    return {
      isHomeTrip: true,
      isWorkTrip: isWorkTrip,
      isCommute,
      recommendedType: 'personal',
      reason,
      ruleExplanation: explanation
    };
  }

  // 2. Itinerant Worker Mode: mobile workers without a fixed base (e.g. Disability Support Workers, traveling trades)
  if (isHomeTrip && itinerantWorkerMode) {
    if (isCommute) {
      return {
        isHomeTrip: true,
        isWorkTrip: true,
        isCommute: true,
        recommendedType: 'personal',
        reason: 'Personal: Home ↔ Office Base Commute',
        ruleExplanation: 'ATO TR 95/34: Travel between home and a fixed administrative base or office is non-deductible commuting.'
      };
    } else if (startIsHome !== endIsHome) {
      return {
        isHomeTrip: true,
        isWorkTrip: true,
        isCommute: false,
        recommendedType: 'work',
        reason: startIsHome ? 'Work: Itinerant Travel from Home to Client' : 'Work: Itinerant Travel from Client to Home',
        ruleExplanation: 'ATO TR 95/34 (Itinerant Worker Mode): Travel between home and client worksites without a fixed base is deductible work travel.'
      };
    }
    // A round trip from home says nothing about its purpose, so the type stays as it is
  }

  // Rule 2: Travel to or from configured Work/Office (not involving Home) is Work
  if (isWorkTrip && !isHomeTrip && autoDetectWorkAsBusiness) {
    const workName = work.name || 'Office';
    return {
      isHomeTrip: false,
      isWorkTrip: true,
      isCommute: false,
      recommendedType: 'work',
      reason: `Work: Travel to/from ${workName}`,
      ruleExplanation: `Travel between business locations or client sites and ${workName} is deductible business travel.`
    };
  }

  return {
    isHomeTrip,
    isWorkTrip,
    isCommute,
    recommendedType: null,
    reason: null,
    ruleExplanation: null
  };
}

/**
 * Gives a trip the type that the home and work rules recommend. A type that the driver has picked stays.
 * While a trip is running, its destination can still change the rule and the reason. Only Personal is certain then.
 */
export function classifyTrip(trip: Trip, config: HomeWorkConfig = getStoredHomeWorkConfig()): Trip {
  if (trip.isTypeChosen) return trip;
  const { recommendedType, reason } = evaluateTripPurpose(
    trip.startLocation || trip.start.location,
    trip.endLocation || trip.end?.location,
    config
  );
  if (!recommendedType || (!trip.end && recommendedType === 'work')) return trip;
  const notes = trip.notes || !trip.end ? trip.notes : reason ?? trip.notes;
  return trip.tripType === recommendedType && trip.notes === notes ? trip : { ...trip, tripType: recommendedType, notes };
}

export interface GeocodeSearchResult {
  displayName: string;
  fullAddress: string;
  lat: number;
  lon: number;
}

/**
 * Searches and forward geocodes an address string to get coordinates
 */
export async function searchAddressGeocode(query: string): Promise<GeocodeSearchResult[]> {
  const cleanQ = query.trim();
  if (!cleanQ || cleanQ.length < 3) return [];

  // Strategy 1: Server-side proxy
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`/api/geocode?q=${encodeURIComponent(cleanQ)}`, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.results) && data.results.length > 0) {
        return data.results;
      }
    }
  } catch (err) {
    // Continue to client direct fallback
  }

  // Strategy 2: Direct Nominatim fallback
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(cleanQ)}&limit=5&addressdetails=1`,
      {
        signal: controller.signal,
        headers: {
          'Accept': 'application/json'
        }
      }
    );
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        return data.map((item: any) => ({
          displayName: item.display_name.split(',').slice(0, 3).join(',').trim(),
          fullAddress: item.display_name,
          lat: parseFloat(item.lat),
          lon: parseFloat(item.lon)
        }));
      }
    }
  } catch (e) {
    console.warn('Direct geocoding fallback failed', e);
  }

  return [];
}
