import { Trip, LocationPoint } from '../types';
import { containsWords, isSameAddress, isStreetAddress } from './addressMatch';
import { evaluateTripPurpose } from './locationConfigService';

export interface TripPrediction {
  predictedTripType: 'work' | 'personal';
  confidence: number; // 0 to 100
  predictedClient: string;
  predictedCategory: string;
  predictedReason: string;
  tags: string[];
  explanation: string;
}

export interface PlaceRule {
  id: string;
  name: string;
  addressSnippet: string;
  tripType: 'work' | 'personal';
  clientName?: string;
  category?: string;
}

const STORAGE_KEY_PLACE_RULES = 'easylog_place_rules';
const LEGACY_STORAGE_KEY_PLACE_RULES = 'snaplog_place_rules';

export function getSavedPlaceRules(): PlaceRule[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PLACE_RULES) || localStorage.getItem(LEGACY_STORAGE_KEY_PLACE_RULES);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.error('Failed to load place rules', e);
  }
  return [
    { id: '1', name: 'Home', addressSnippet: 'home', tripType: 'personal', category: 'Personal' },
    { id: '2', name: 'Office / HQ', addressSnippet: 'office', tripType: 'work', category: 'General Business' },
    { id: '3', name: 'Hardware & Supplies', addressSnippet: 'bunnings', tripType: 'work', category: 'Supplies' }
  ];
}

export function savePlaceRule(rule: PlaceRule): void {
  try {
    const existing = getSavedPlaceRules().filter(r => r.id !== rule.id);
    localStorage.setItem(STORAGE_KEY_PLACE_RULES, JSON.stringify([rule, ...existing]));
  } catch (e) {}
}

// Streets and suburbs contain these words as well, such as Post Office St and Homebush
const isGeneralWord = (snippet: string) => ['home', 'office'].includes(snippet.trim().toLowerCase());

const matchesRule = ({ addressSnippet }: PlaceRule, texts: string[]): boolean =>
  !!addressSnippet && texts.some(text =>
    isGeneralWord(addressSnippet) ? text.trim().toLowerCase() === addressSnippet.trim().toLowerCase() : containsWords(text, addressSnippet)
  );

const PERSONAL_WORDS = ['gym', 'supermarket', 'woolworths', 'coles', 'cinema', 'cafe', 'beach', 'mall', 'park'];

// The name of a place, or nothing for a street address: Park St is no park, and a client can live in Bondi Beach
const placeName = (address: string): string => (isStreetAddress(address) ? '' : address);

// The server puts this many earlier trips into its question to Gemini, so no more than these are sent
const RECENT_TRIPS_SENT = 10;

/** Weekday and time as the driver saw them, e.g. "Monday 09:00 AM". The server may be in another time zone. */
export function describeLocalTime(timestamp: string): string {
  return new Date(timestamp).toLocaleString('en-US', { weekday: 'long', hour: '2-digit', minute: '2-digit' });
}

/** A suggestion only fills in what the driver left empty. It never replaces a client or reason the driver wrote. */
export function fillEmptyFields(prediction: TripPrediction, clientName = '', notes = ''): { clientName: string; notes: string } {
  return {
    clientName: clientName.trim() ? clientName : prediction.predictedClient || '',
    notes: notes.trim() ? notes : prediction.predictedReason || ''
  };
}

/** Why an earlier trip was made. The note that the Android app writes only tells how it has recorded the drive. */
const reasonOf = ({ notes }: Trip): string | undefined =>
  /^Recorded (hands-free|in background) via car Bluetooth/.test(notes ?? '') ? undefined : notes;

/**
 * Predicts trip tags using server Gemini API, with instant local heuristic fallback.
 */
export async function predictTripTag(
  tripData: {
    startAddress?: string;
    endAddress?: string;
    startLocation?: LocationPoint;
    endLocation?: LocationPoint;
    distance?: number;
    startTime?: string;
    vehicle?: string;
    notes?: string;
  },
  recentTrips: Trip[] = []
): Promise<TripPrediction> {
  const { startAddress = '', endAddress = '', distance = 0, startTime = new Date().toISOString(), vehicle = '', notes = '' } = tripData;

  // 1. Check Configured Home & Work Location Rules (Highest Priority ATO Rule)
  const startLoc: LocationPoint | undefined = tripData.startLocation || (startAddress ? { latitude: 0, longitude: 0, address: startAddress } : undefined);
  const endLoc: LocationPoint | undefined = tripData.endLocation || (endAddress ? { latitude: 0, longitude: 0, address: endAddress } : undefined);

  const hwEval = evaluateTripPurpose(startLoc, endLoc);
  if (hwEval.recommendedType) {
    return {
      predictedTripType: hwEval.recommendedType,
      confidence: hwEval.isHomeTrip ? 99 : 95,
      predictedClient: '',
      predictedCategory: hwEval.recommendedType === 'personal' ? 'Personal / Commute' : 'General Business',
      predictedReason: hwEval.reason || (hwEval.recommendedType === 'personal' ? 'Commute (Home travel)' : 'Work travel'),
      tags: [
        hwEval.recommendedType === 'personal' ? 'Personal' : 'Work',
        hwEval.isCommute ? 'ATO Commute' : (hwEval.isHomeTrip ? 'Home' : 'Office')
      ],
      explanation: hwEval.ruleExplanation || 'Classified based on configured Home/Work location rules.'
    };
  }

  // 2. Check local custom place rules
  const rules = getSavedPlaceRules();
  for (const rule of rules) {
    if (matchesRule(rule, [startAddress, endAddress, notes])) {
      return {
        predictedTripType: rule.tripType,
        confidence: 96,
        predictedClient: rule.clientName || '',
        predictedCategory: rule.category || (rule.tripType === 'work' ? 'Client / Business' : 'Personal'),
        predictedReason: `Auto-matched known place: ${rule.name}`,
        tags: [rule.tripType === 'work' ? 'Work' : 'Personal', rule.name],
        explanation: `Matches your saved rule for "${rule.name}".`
      };
    }
  }

  // 2. Query Gemini AI Predictive Tagging Endpoint
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);

    const res = await fetch('/api/predict-trip-tag', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        startAddress,
        endAddress,
        distance,
        startTime,
        localTime: describeLocalTime(startTime),
        vehicle,
        notes,
        recentTrips: recentTrips.slice(0, RECENT_TRIPS_SENT).map(t => ({
          startAddress: t.startLocation?.address,
          endAddress: t.endLocation?.address,
          tripType: t.tripType,
          clientName: t.clientName,
          notes: reasonOf(t)
        }))
      }),
      signal: controller.signal
    });
    clearTimeout(timeout);

    if (res.ok) {
      const data = await res.json();
      if (data.prediction) {
        return data.prediction;
      }
    }
  } catch (err) {
    // Network offline or timeout - fallback to local heuristic
  }

  // 3. Smart Local Heuristic Fallback
  const hour = new Date(startTime).getHours();
  const day = new Date(startTime).getDay();
  const isWeekend = day === 0 || day === 6;
  const isWorkHours = !isWeekend && hour >= 8 && hour <= 18;

  // Search recent trips for similar destination
  if (endAddress) {
    const endSnippet = endAddress.split(',')[0].trim().toLowerCase();
    const match = recentTrips.find(t => t.endLocation?.address && isSameAddress(t.endLocation.address, endAddress));
    if (match) {
      return {
        predictedTripType: match.tripType || 'work',
        confidence: 90,
        predictedClient: match.clientName || '',
        predictedCategory: match.tripType === 'personal' ? 'Personal' : 'Repeat Client',
        predictedReason: reasonOf(match) || 'Trip to recurring destination',
        tags: [match.tripType === 'personal' ? 'Personal' : 'Work', 'Repeat Visit'],
        explanation: `Destination matches previous trip to ${match.clientName || endSnippet}.`
      };
    }
  }

  const names = [placeName(startAddress), placeName(endAddress), notes];
  const isPersonal = PERSONAL_WORDS.some(word => names.some(name => containsWords(name, word)));
  const tripType = isPersonal ? 'personal' : (isWorkHours ? 'work' : 'personal');

  return {
    predictedTripType: tripType,
    confidence: isWorkHours ? 84 : 76,
    predictedClient: '',
    predictedCategory: tripType === 'work' ? 'Client Visit' : 'Personal',
    predictedReason: tripType === 'work' ? 'Business meeting / site travel' : 'Personal errand',
    tags: [tripType === 'work' ? 'Work' : 'Personal'],
    explanation: isPersonal
      ? 'Detected personal location keywords.'
      : (isWorkHours ? 'Standard business hours weekday travel.' : 'After-hours / weekend travel.')
  };
}
