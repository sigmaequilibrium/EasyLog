import { shortState } from './states';

/**
 * Calculates distance between two GPS coordinates using the Haversine formula.
 * @param lat1 Latitude 1
 * @param lon1 Longitude 1
 * @param lat2 Latitude 2
 * @param lon2 Longitude 2
 * @param unit 'km' or 'mi'
 * @returns distance in specified unit
 */
export function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  unit: 'km' | 'mi' = 'km'
): number {
  if (lat1 === lat2 && lon1 === lon2) return 0;

  const R = unit === 'mi' ? 3958.8 : 6371.0; // Earth's radius in miles or km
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

/**
 * Gets current location with multi-stage fallback:
 * 1. High accuracy GPS (satellites) with 6s timeout
 * 2. Medium/low accuracy (cellular/Wi-Fi positioning) with 8s timeout
 * 3. IP-based coarse fallback so the app NEVER hangs on "Acquiring GPS..."
 */
export async function getCurrentPosition(highAccuracy = true): Promise<GeolocationPosition> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Geolocation is not supported by your browser or environment.');
  }

  // Helper for single navigator.geolocation attempt
  const attemptGeo = (enableHighAccuracy: boolean, timeoutMs: number): Promise<GeolocationPosition> => {
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve(pos),
        (err) => reject(err),
        {
          enableHighAccuracy,
          timeout: timeoutMs,
          maximumAge: 15000,
        }
      );
    });
  };

  // Stage 1: Try high accuracy if requested
  if (highAccuracy) {
    try {
      const pos = await attemptGeo(true, 7000);
      return pos;
    } catch (err: any) {
      console.warn('High-accuracy GPS fix timed out or failed, falling back to network positioning...', err);
    }
  }

  // Stage 2: Try network/cell tower coarse geolocation
  try {
    const pos = await attemptGeo(false, 9000);
    return pos;
  } catch (err: any) {
    console.warn('Standard geolocation failed, attempting IP-based coarse coordinates...', err);
  }

  // Stage 3: IP Geolocation fallback (works indoors, on desktops, or in emulators)
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);
    const res = await fetch('https://ipapi.co/json/', { signal: controller.signal });
    clearTimeout(timeoutId);
    if (res.ok) {
      const data = await res.json();
      if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
        const syntheticPos: GeolocationPosition = {
          coords: {
            latitude: data.latitude,
            longitude: data.longitude,
            accuracy: 2500, // Coarse IP accuracy
            altitude: null,
            altitudeAccuracy: null,
            heading: null,
            speed: null,
            toJSON: () => ({})
          } as GeolocationCoordinates,
          timestamp: Date.now(),
          toJSON: () => ({})
        } as GeolocationPosition;
        return syntheticPos;
      }
    }
  } catch (ipErr) {
    console.warn('IP geolocation fallback failed:', ipErr);
  }

  throw new Error('GPS coordinates unavailable. Check browser site permissions or enable phone location.');
}

/** A position rougher than this, in metres, does not tell the street. One found through the internet address is good to 2500 m. */
export const MAX_PLACE_ACCURACY = 100;

/** The current position, to be saved as an address. Throws when the phone only knows the area. */
export async function getExactPosition(): Promise<GeolocationPosition> {
  const position = await getCurrentPosition();
  const { accuracy } = position.coords;
  if (accuracy > MAX_PLACE_ACCURACY) {
    throw new Error(`Your position is only known to within ${Math.round(accuracy)} m. Try again outside, or search for the address.`);
  }
  return position;
}

/**
 * Cached reverse geocoding to prevent excessive network requests.
 */
const geocodeCache = new Map<string, string>();

export function isPlaceholderAddress(address?: string): boolean {
  if (!address || !address.trim()) return true;
  const lower = address.trim().toLowerCase();
  return (
    lower.includes('locating') ||
    lower.includes('getting gps') ||
    lower.includes('acquiring') ||
    lower.includes('resolving') ||
    lower.includes('pending') ||
    lower.includes('unknown') ||
    lower.includes('unnamed road') ||
    lower.includes('°') ||
    lower === 'current location' ||
    lower === 'start location' ||
    lower === 'end location' ||
    lower === 'destination' ||
    lower === 'gps location' ||
    lower === 'start coordinates logged' ||
    lower === 'destination coordinates logged' ||
    lower === 'current destination' ||
    /^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(lower)
  );
}

/** Stands in for the address of a place as long as nobody knows it. */
export const coordinateText = (lat: number, lon: number): string => `${lat.toFixed(4)}°, ${lon.toFixed(4)}°`;

// The free address services block apps that ask too often. So there is one question at a time for a place, and a
// pause after nobody has answered it.
const runningLookups = new Map<string, Promise<string>>();
const unansweredAt = new Map<string, number>();
const PAUSE_AFTER_FAILURE = 30_000;

/** The address of a place, or its coordinates when nobody knows it. With `forceFresh`, earlier answers and the pause do not count. */
export async function reverseGeocode(lat: number, lon: number, forceFresh: boolean = false): Promise<string> {
  if ((!lat && !lon) || (lat === 0 && lon === 0)) return '';
  const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  if (forceFresh) {
    geocodeCache.delete(cacheKey);
  } else if (geocodeCache.has(cacheKey)) {
    return geocodeCache.get(cacheKey)!;
  } else if (Date.now() - (unansweredAt.get(cacheKey) ?? -Infinity) < PAUSE_AFTER_FAILURE) {
    return coordinateText(lat, lon);
  }

  let lookup = runningLookups.get(cacheKey);
  if (!lookup) {
    lookup = askAddressServices(lat, lon).then(address => {
      if (address) geocodeCache.set(cacheKey, address);
      else unansweredAt.set(cacheKey, Date.now());
      return address || coordinateText(lat, lon);
    }).finally(() => runningLookups.delete(cacheKey));
    runningLookups.set(cacheKey, lookup);
  }
  return lookup;
}

/** Asks one service after another. Returns null when none of them knows an address. */
async function askAddressServices(lat: number, lon: number): Promise<string | null> {
  // Strategy 0: Android Native Bridge (Uses phone's native Google Play Services Geocoder)
  if (typeof window !== 'undefined' && (window as any).AndroidBridge?.reverseGeocode) {
    try {
      const nativeAddr = (window as any).AndroidBridge.reverseGeocode(lat, lon);
      if (
        nativeAddr &&
        typeof nativeAddr === 'string' &&
        nativeAddr.trim() &&
        !isPlaceholderAddress(nativeAddr) &&
        !nativeAddr.includes('°')
      ) {
        return nativeAddr.trim();
      }
    } catch (nativeErr) {
      // Continue to online strategies
    }
  }

  // Strategy 1: ArcGIS World Geocoding Service (Free, CORS-friendly, exact rooftop/street address worldwide)
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);
    const arcRes = await fetch(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?location=${lon},${lat}&f=json`,
      { signal: controller.signal }
    );
    clearTimeout(timeoutId);

    if (arcRes.ok) {
      const arcData = await arcRes.json();
      const a = arcData?.address;
      if (a) {
        const street = a.Address || '';
        const neighborhood = a.Neighborhood || a.District || a.City || '';
        const state = a.RegionAbbr || shortState(a.Region);

        let formatted = '';
        if (street && neighborhood) {
          formatted = state ? `${street}, ${neighborhood} ${state}` : `${street}, ${neighborhood}`;
        } else if (a.Match_addr) {
          const parts = a.Match_addr.split(',').map((p: string) => p.trim());
          formatted = parts.length >= 2 ? `${parts[0]}, ${parts[1]}` : a.Match_addr;
        } else if (street) {
          formatted = state ? `${street}, ${state}` : street;
        }

        if (formatted && !formatted.includes('°')) {
          return formatted;
        }
      }
    }
  } catch (arcErr) {
    // Continue to server proxy
  }

  // Strategy 2: Server-side proxy (fastest, unblocked, returns rooftop/street level)
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`/api/reverse-geocode?lat=${lat}&lon=${lon}`, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (res.ok) {
      const data = await res.json();
      if (data.address && !data.address.includes('°')) {
        return data.address;
      }
    }
  } catch (err) {
    // Continue to direct fallbacks
  }

  // Strategy 3: Photon OSM Geocoder (Direct high-speed street address)
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2500);
    const pRes = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}`, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (pRes.ok) {
      const pData = await pRes.json();
      const feature = pData?.features?.[0]?.properties;
      if (feature) {
        const hNumber = feature.housenumber || '';
        const street = feature.street || feature.name || '';
        const streetPart = hNumber && street ? `${hNumber} ${street}` : (street || hNumber);
        const cityOrDistrict = feature.district || feature.locality || feature.city || '';
        const state = shortState(feature.state);

        let formatted = '';
        if (streetPart && cityOrDistrict) {
          formatted = state ? `${streetPart}, ${cityOrDistrict} ${state}` : `${streetPart}, ${cityOrDistrict}`;
        } else if (streetPart) {
          formatted = streetPart;
        }

        if (formatted) {
          return formatted;
        }
      }
    }
  } catch (photonErr) {
    // Continue to direct Nominatim
  }

  // Strategy 3: Direct Nominatim with zoom=18 for detailed street level
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);

    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1`,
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
      const addr = data.address;
      let label = '';
      if (addr) {
        const houseNumber = addr.house_number || '';
        const road = addr.road || addr.street || addr.residential || addr.pedestrian || addr.highway || '';
        const streetPart = houseNumber && road ? `${houseNumber} ${road}` : (road || houseNumber);
        const suburb = addr.suburb || addr.neighbourhood || addr.city_district || addr.town || addr.village || addr.city || '';
        const state = addr.state_code || shortState(addr.state);

        if (streetPart && suburb) {
          label = state ? `${streetPart}, ${suburb} ${state}` : `${streetPart}, ${suburb}`;
        } else if (streetPart) {
          label = state ? `${streetPart}, ${state}` : streetPart;
        } else if (suburb) {
          label = state ? `${suburb}, ${state}` : suburb;
        }
      }

      if (!label && data.display_name) {
        const parts = data.display_name.split(',').map((p: string) => p.trim());
        label = parts.length >= 3 ? `${parts[0]} ${parts[1]}, ${parts[2]}` : parts.slice(0, 2).join(', ');
      }

      if (label) {
        return label;
      }
    }
  } catch (e) {
    // Continue to BigDataCloud
  }

  // Strategy 4: Direct BigDataCloud client reverse geocoding API
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);
    const bdcRes = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`,
      { signal: controller.signal }
    );
    clearTimeout(timeoutId);
    if (bdcRes.ok) {
      const bdc = await bdcRes.json();
      const locality = bdc.locality || bdc.city || '';
      const principalSubdiv = shortState(bdc.principalSubdivision);

      const roadInfo = bdc.localityInfo?.informative?.find(
        (item: any) => item.description?.toLowerCase().includes('road') || item.description?.toLowerCase().includes('street')
      )?.name || '';
      const street = roadInfo || (bdc.localityInfo?.administrative?.find((item: any) => item.order >= 8)?.name || '');

      let formatted = '';
      if (street && locality && street.toLowerCase() !== locality.toLowerCase()) {
        formatted = principalSubdiv ? `${street}, ${locality} ${principalSubdiv}` : `${street}, ${locality}`;
      } else if (locality) {
        formatted = principalSubdiv ? `${locality}, ${principalSubdiv}` : locality;
      }

      if (formatted) {
        return formatted;
      }
    }
  } catch (bdcErr) {
    // End of online strategies
  }

  return null;
}

/**
 * Background Audio Keep-Alive for Android & Mobile In-Pocket GPS Tracking.
 * Prevents mobile OS (Android Doze / Chrome background throttling) from suspending
 * the JavaScript thread and killing navigator.geolocation.watchPosition when the
 * screen turns off in the user's pocket.
 */
let bgKeepAliveContext: AudioContext | null = null;
let bgKeepAliveOscillator: OscillatorNode | null = null;
let bgKeepAliveGain: GainNode | null = null;

export function startBackgroundGpsKeepAlive(): void {
  if (typeof window === 'undefined') return;

  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;

    if (!bgKeepAliveContext || bgKeepAliveContext.state === 'closed') {
      bgKeepAliveContext = new AudioCtx();
    }

    if (bgKeepAliveContext.state === 'suspended') {
      bgKeepAliveContext.resume().catch(() => {});
    }

    if (!bgKeepAliveOscillator) {
      bgKeepAliveOscillator = bgKeepAliveContext.createOscillator();
      bgKeepAliveGain = bgKeepAliveContext.createGain();

      // Inaudible 20Hz tone at near-zero volume keeps audio channel alive on Android without sound
      bgKeepAliveOscillator.type = 'sine';
      bgKeepAliveOscillator.frequency.setValueAtTime(20, bgKeepAliveContext.currentTime);
      bgKeepAliveGain.gain.setValueAtTime(0.0001, bgKeepAliveContext.currentTime);

      bgKeepAliveOscillator.connect(bgKeepAliveGain);
      bgKeepAliveGain.connect(bgKeepAliveContext.destination);

      bgKeepAliveOscillator.start();
    }
  } catch (err) {
    console.debug('Background GPS keep-alive initialization:', err);
  }
}

export function stopBackgroundGpsKeepAlive(): void {
  try {
    if (bgKeepAliveOscillator) {
      bgKeepAliveOscillator.stop();
      bgKeepAliveOscillator.disconnect();
      bgKeepAliveOscillator = null;
    }
    if (bgKeepAliveGain) {
      bgKeepAliveGain.disconnect();
      bgKeepAliveGain = null;
    }
    if (bgKeepAliveContext && bgKeepAliveContext.state !== 'closed') {
      bgKeepAliveContext.close().catch(() => {});
      bgKeepAliveContext = null;
    }
  } catch (err) {
    console.debug('Background GPS keep-alive stop:', err);
  }
}

/**
 * Screen Wake Lock Manager
 * Keeps the screen on until the returned function is called. The browser gives the lock back whenever the app is
 * hidden, so it is asked for again each time the app returns. `onChange` tells whether the screen stays on now.
 */
export function keepScreenOn(onChange: (isOn: boolean) => void): () => void {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return () => {};
  let lock: WakeLockSentinel | null = null;
  let isAsking = false;
  let isStopped = false;

  const request = async () => {
    if (lock || isAsking || isStopped || document.visibilityState !== 'visible') return;
    isAsking = true;
    try {
      const granted = await navigator.wakeLock.request('screen');
      if (isStopped) {
        await granted.release();
        return;
      }
      lock = granted;
      granted.addEventListener('release', () => {
        lock = null;
        if (!isStopped) onChange(false);
      });
      onChange(true);
    } catch (err) {
      console.warn('Wake Lock request failed:', err);
    } finally {
      isAsking = false;
    }
  };

  document.addEventListener('visibilitychange', request);
  void request();

  return () => {
    isStopped = true;
    document.removeEventListener('visibilitychange', request);
    lock?.release().catch(err => console.warn('Wake Lock release error:', err));
    onChange(false);
  };
}

/**
 * Audio Chime via Web Audio API (Zero external assets needed)
 */
function getAudioContext(): AudioContext | null {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioContextClass) {
      return new AudioContextClass();
    }
  } catch (e) {
    // AudioContext not supported
  }
  return null;
}

export function playTripStartTone(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      ctx.resume();
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    // Arpeggio up: 440Hz (A4) -> 554Hz (C#5) -> 659Hz (E5)
    osc.frequency.setValueAtTime(440, now);
    osc.frequency.exponentialRampToValueAtTime(554.37, now + 0.1);
    osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.2);

    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.35);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.36);
  } catch (e) {
    console.debug('Audio tone error', e);
  }
}

export function playTripEndTone(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      ctx.resume();
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    // Two-tone chime down: 659Hz (E5) -> 523Hz (C5)
    osc.frequency.setValueAtTime(659.25, now);
    osc.frequency.setValueAtTime(523.25, now + 0.15);

    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.45);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.46);
  } catch (e) {
    console.debug('Audio tone error', e);
  }
}

export function triggerHaptic(type: 'start' | 'stop' | 'success' = 'start'): void {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      if (type === 'start') {
        navigator.vibrate([80, 40, 100]);
      } else if (type === 'stop') {
        navigator.vibrate([120, 60, 120]);
      } else {
        navigator.vibrate(80);
      }
    } catch (e) {
      // Ignore vibration error
    }
  }
}

/**
 * Format elapsed time (seconds) to mm:ss or hh:mm:ss
 */
export function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);

  const pad = (n: number) => n.toString().padStart(2, '0');

  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}
