import React, { useState, useEffect, useRef, useMemo, useSyncExternalStore } from 'react';
import { Trip, OdometerReading, Backup, LocationPoint, BluetoothConfig } from './types';
import { TripHistory } from './components/TripHistory';
import { OdometerScanner } from './components/OdometerScanner';
import { TripEditor } from './components/TripEditor';
import { SettingsModal, SettingsTab } from './components/SettingsModal';
import { MissedTripAlert } from './components/MissedTripAlert';
import { OfflineIndicator } from './components/OfflineIndicator';
import { GpsStartModal } from './components/GpsStartModal';
import { GpsDriveHud } from './components/GpsDriveHud';
import { GpsEndModal } from './components/GpsEndModal';
import { BluetoothSetupModal } from './components/BluetoothSetupModal';
import { TripMapModal } from './components/TripMapModal';
import { TripVerificationModal } from './components/TripVerificationModal';
import { OdometerCalibrationModal } from './components/OdometerCalibrationModal';
import { CalibrationReminderBanner } from './components/CalibrationReminderBanner';
import { ConfirmDialog, Question } from './components/ConfirmDialog';
import { calculateDistance, reverseGeocode, isPlaceholderAddress, requestScreenWakeLock, releaseScreenWakeLock, playTripStartTone, playTripEndTone, triggerHaptic, getCurrentPosition, startBackgroundGpsKeepAlive, stopBackgroundGpsKeepAlive } from './services/gpsService';
import { getStoredBluetoothConfig, saveBluetoothConfig, STORAGE_KEY_PASSENGER_MODE, syncWithNativeAndroidBridge, getVehicleForBluetoothDevice, STORAGE_KEY_BT_CONFIG } from './services/bluetoothService';
import { getVehicleCalibrationStatus, getOverdueVehicles } from './services/odometerCalibrationService';
import { sendCalibrationReminderNotification } from './services/pushNotificationService';
import { getStoredHomeWorkConfig, evaluateTripPurpose, isLocationMatch } from './services/locationConfigService';
import { CarFront, Play, Square, Briefcase, Settings as SettingsIcon, X, CheckCircle2, User, ExternalLink, AlertCircle, AlertTriangle, Zap, ArrowRight, CornerDownRight, HardDrive, Navigation, Camera, Bluetooth, Shield, UserX, Radio, Map, BookOpen, Info, FileCheck, Clock, Gauge } from 'lucide-react';
import { saveSnapshotToFolder, checkDirectoryConnection, listExternalBackups, loadBackupFile, connectDirectory, getConnectedFolderName, disconnectDirectory } from './services/storageService';
import { applyEdit, discardRunningTrip, lastOdometer, lastTrip, lightTrips, logbook, LogbookChange, LogbookData, movePhotosOut, snapshotTrips, startTrip, switchUnit, updateRunningTrip } from './services/logbook';
import { readSettings, restoreSettings, saveSetting, settingsChanged, useStoredSetting } from './services/settings';
import { BackupFile, readBackupFile, restoreFrom, snapshotFile, storeFilePhotos, writeBackupFile } from './services/backupFile';
import { addNativeDrives } from './services/nativeTrips';
import { clearPhotos } from './services/photoStore';
import { fillMissingAddresses, findAddresses, findMissingAddresses, FoundAddresses, isMissingAddress, locationOf, withAddress } from './services/tripLocations';
import { buildCsv } from './services/csvExport';
import { financialYearStart, isInPeriod, localDay } from './services/dates';
import { downloadFile } from './services/download';
import { ROUTE_TOLERANCE, simplifyRoute } from './services/route';
import { convertDistance, DistanceUnit, formatDistance, roundDistance } from './services/units';
import { APP_VERSION } from './version';

// Key for Local Storage - EasyLog
const STORAGE_KEY_VEHICLES = 'easylog_vehicles';
const STORAGE_KEY_TRACKING_MODE = 'easylog_tracking_mode';
const STORAGE_KEY_WAKE_LOCK = 'easylog_wake_lock';
const STORAGE_KEY_HIGH_ACCURACY = 'easylog_high_accuracy';
const STORAGE_KEY_CAR_SETUP = 'easylog_car_setup_completed';

// Demo Data for Testing
const DEMO_TRIPS: Trip[] = [
  {
    id: 'demo-1',
    status: 'completed',
    verificationStatus: 'verified',
    start: {
      value: 45200,
      timestamp: new Date(Date.now() - 172800000).toISOString(), // 2 days ago
      location: { latitude: -33.8688, longitude: 151.2093, address: 'George St, Sydney CBD' }
    },
    end: {
      value: 45245,
      timestamp: new Date(Date.now() - 172800000 + 5400000).toISOString(), // +1.5 hours
      location: { latitude: -33.8915, longitude: 151.2767, address: 'Campbell Parade, Bondi Beach' }
    },
    distance: 45,
    notes: 'Grocery run & errand',
    clientName: 'Personal',
    tripType: 'personal',
    registrationNumber: 'ABC-123',
    trackingMode: 'gps',
    startLocation: { latitude: -33.8688, longitude: 151.2093, address: 'George St, Sydney CBD' },
    endLocation: { latitude: -33.8915, longitude: 151.2767, address: 'Campbell Parade, Bondi Beach' },
    routeCoordinates: [
      [-33.8688, 151.2093],
      [-33.8760, 151.2280],
      [-33.8840, 151.2520],
      [-33.8915, 151.2767]
    ]
  },
  {
    id: 'demo-2',
    status: 'completed',
    verificationStatus: 'pending',
    start: {
      value: 45310,
      timestamp: new Date(Date.now() - 86400000).toISOString(), // 1 day ago
      location: { latitude: -33.8688, longitude: 151.2093, address: 'Sydney Tech Park' }
    },
    end: {
      value: 45432,
      timestamp: new Date(Date.now() - 86400000 + 7200000).toISOString(), // +2 hours
      location: { latitude: -33.8150, longitude: 151.0011, address: 'Parramatta Business Centre' }
    },
    distance: 122,
    notes: 'Site visit for project review',
    clientName: 'Acme Corp',
    tripType: 'work',
    registrationNumber: 'XYZ-999',
    trackingMode: 'gps',
    triggerSource: 'bluetooth',
    startLocation: { latitude: -33.8688, longitude: 151.2093, address: 'Sydney Tech Park' },
    endLocation: { latitude: -33.8150, longitude: 151.0011, address: 'Parramatta Business Centre' },
    routeCoordinates: [
      [-33.8688, 151.2093],
      [-33.8520, 151.1300],
      [-33.8340, 151.0650],
      [-33.8150, 151.0011]
    ]
  }
];

// The day at the driver's place. The app can stay open for days, so it has to notice midnight.
const useToday = (): string => {
  const [today, setToday] = useState(() => localDay(new Date()));
  useEffect(() => {
    const update = () => setToday(localDay(new Date()));
    const timer = setInterval(update, 60_000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return today;
};

export const isCarRegisteredAndSetup = (): boolean => {
  try {
    if (typeof localStorage === 'undefined') return false;
    if (localStorage.getItem(STORAGE_KEY_CAR_SETUP) === 'true') {
      return true;
    }
    const savedVehicles = localStorage.getItem(STORAGE_KEY_VEHICLES);
    if (savedVehicles) {
      const parsed: string[] = JSON.parse(savedVehicles);
      const realVehicles = parsed.filter(v => v !== 'ABC-123' && v !== 'XYZ-999');
      if (realVehicles.length > 0) return true;
    }
    const btConfigRaw = localStorage.getItem(STORAGE_KEY_BT_CONFIG);
    if (btConfigRaw) {
      const parsed = JSON.parse(btConfigRaw);
      if (parsed.vehicleReg && parsed.vehicleReg !== 'ABC-123' && parsed.vehicleReg !== 'MY-CAR') return true;
      if (parsed.vehicleMappings && parsed.vehicleMappings.length > 0) {
        const realMappings = parsed.vehicleMappings.filter((m: any) => m.vehicleReg && m.vehicleReg !== 'ABC-123');
        if (realMappings.length > 0) return true;
      }
    }
  } catch (e) {}
  return false;
};

const readVehicles = (text: string | null): string[] => {
  try {
    if (text !== null) {
      const saved: string[] = JSON.parse(text);
      return saved.filter(v => v !== 'ABC-123' && v !== 'XYZ-999');
    }
    const btConfigRaw = localStorage.getItem(STORAGE_KEY_BT_CONFIG);
    if (btConfigRaw) {
      const parsed = JSON.parse(btConfigRaw);
      const btReg = parsed.vehicleReg || parsed.vehicleMappings?.[0]?.vehicleReg;
      if (btReg && btReg !== 'ABC-123' && btReg !== 'MY-CAR') {
        return [btReg.toUpperCase()];
      }
    }
  } catch (e) {
    console.error("Failed to parse vehicles", e);
  }
  return [];
};

const countTrips = (count: number) => `${count} trip${count === 1 ? '' : 's'}`;
const unitName = (unit: DistanceUnit) => (unit === 'km' ? 'kilometres' : 'miles');

export default function App() {
  const { trips, activeTrip, backups, unit: distanceUnit, isNew, isFull } = useSyncExternalStore(logbook.subscribe, logbook.get);
  const [vehicles, setVehicles] = useStoredSetting(STORAGE_KEY_VEHICLES, readVehicles, JSON.stringify);

  // Sample trips show what the app does until the driver has a car or a trip. They are never part of the logbook.
  const showSamples = isNew && !activeTrip && !isCarRegisteredAndSetup();
  const history = showSamples ? DEMO_TRIPS : trips;

  const [showScanner, setShowScanner] = useState<boolean>(false);
  const [scannerMode, setScannerMode] = useState<'start' | 'end'>('start');
  
  // Settings State
  const [trackingMode, setTrackingMode] = useStoredSetting<'camera' | 'gps'>(STORAGE_KEY_TRACKING_MODE, text => (text === 'camera' ? 'camera' : 'gps'));
  const [keepScreenAwake, setKeepScreenAwake] = useStoredSetting(STORAGE_KEY_WAKE_LOCK, text => text !== 'false');
  const [highAccuracy, setHighAccuracy] = useStoredSetting(STORAGE_KEY_HIGH_ACCURACY, text => text !== 'false');

  // GPS Active Tracking State
  const [showGpsStart, setShowGpsStart] = useState<boolean>(false);
  const [showGpsEnd, setShowGpsEnd] = useState<boolean>(false);
  const [currentGpsSpeed, setCurrentGpsSpeed] = useState<number>(0);
  const [gpsDurationSeconds, setGpsDurationSeconds] = useState<number>(0);
  const [currentGpsLocation, setCurrentGpsLocation] = useState<LocationPoint | null>(() => logbook.get().activeTrip?.startLocation ?? null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [isStationary, setIsStationary] = useState<boolean>(false);
  const [isWakeLockActive, setIsWakeLockActive] = useState<boolean>(false);

  // Bluetooth & Passenger Protection State
  const [isBluetoothModalOpen, setIsBluetoothModalOpen] = useState<boolean>(false);
  const [bluetoothConfig] = useStoredSetting<BluetoothConfig>(STORAGE_KEY_BT_CONFIG, getStoredBluetoothConfig);
  const [passengerMode, setPassengerMode] = useStoredSetting(STORAGE_KEY_PASSENGER_MODE, text => text === 'true');
  const hasProcessedUrlAction = useRef(false);

  // Bluetooth Engine Crank & Disconnect Grace Period Refs
  const pendingDisconnectTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isDisconnectPendingRef = useRef<boolean>(false);
  // True while the app looks up the addresses of a trip that is being ended
  const isEndingTripRef = useRef<boolean>(false);

  useEffect(() => {
    return () => {
      if (pendingDisconnectTimerRef.current) {
        clearTimeout(pendingDisconnectTimerRef.current);
      }
    };
  }, []);

  // Another tab can change the logbook as well
  useEffect(() => {
    window.addEventListener('storage', logbook.sync);
    window.addEventListener('focus', logbook.sync);
    document.addEventListener('visibilitychange', logbook.sync);
    return () => {
      window.removeEventListener('storage', logbook.sync);
      window.removeEventListener('focus', logbook.sync);
      document.removeEventListener('visibilitychange', logbook.sync);
    };
  }, []);

  // Trips from older versions still hold their photos
  useEffect(() => {
    void movePhotosOut(logbook);
  }, []);

  // Map View Modal State
  const [isMapModalOpen, setIsMapModalOpen] = useState<boolean>(false);
  const [selectedMapTripId, setSelectedMapTripId] = useState<string | null>(null);

  // Filter State
  const today = useToday();
  const [filterType, setFilterType] = useState<'all' | 'work' | 'personal' | 'unverified' | 'gps'>('all');
  const [filterRego, setFilterRego] = useState<string>('');
  // Until the driver picks a date, the period follows the calendar: from 1 July to today. An empty date means no limit.
  const [chosenStartDate, setStartDate] = useState<string | null>(null);
  const [chosenEndDate, setEndDate] = useState<string | null>(null);
  const startDate = chosenStartDate ?? financialYearStart(today);
  const endDate = chosenEndDate ?? today;
  
  // Trip Verification Queue State
  const [isVerificationModalOpen, setIsVerificationModalOpen] = useState<boolean>(false);
  const unverifiedTrips = useMemo(() => {
    return trips.filter(t => t.verificationStatus === 'pending');
  }, [trips]);

  // Overdue Monthly Odometer Calibration Vehicles
  const overdueVehicles = useMemo(() => {
    return getOverdueVehicles(vehicles, trips, 30);
  }, [vehicles, trips]);

  /**
   * Saves a change of the driver together with a snapshot, and copies the trips to the backup folder.
   * Returns false when the browser has no room for it. Then nothing has changed.
   */
  const saveChange = (update: (now: LogbookData) => LogbookChange, snapshot: 'after' | 'before' = 'after'): boolean => {
    const tripsBefore = logbook.get().trips;
    if (!logbook.change(update, snapshot)) {
      showNotification("This browser has no room left. The change is not saved.", "error");
      return false;
    }
    void movePhotosOut(logbook);
    if (logbook.get().trips !== tripsBefore) void copyToBackupFolder();
    return true;
  };

  /** Adds a finished trip to the logbook. If it was the running trip, its recording ends. */
  const addTrip = (trip: Trip): boolean =>
    saveChange(({ trips, activeTrip }) => ({
      trips: [trip, ...trips.filter(({ id }) => id !== trip.id)],
      activeTrip: activeTrip?.id === trip.id ? null : activeTrip
    }));

  /**
   * Changes trips by id, which can include the running one. `update` gets the newest version of each trip.
   * What the app fills in by itself is saved without a snapshot. Returns whether the change is saved.
   */
  const updateTrips = (ids: string[], update: (trip: Trip) => Trip, isAutomatic = false): boolean => {
    if (showSamples) {
      if (!isAutomatic) explainSamples();
      return false;
    }
    const change = ({ trips, activeTrip }: LogbookData): LogbookChange => ({
      trips: trips.some(({ id }) => ids.includes(id)) ? trips.map(trip => (ids.includes(trip.id) ? update(trip) : trip)) : trips,
      activeTrip: activeTrip && ids.includes(activeTrip.id) ? update(activeTrip) : activeTrip
    });
    return isAutomatic ? logbook.change(change) : saveChange(change);
  };

  const explainSamples = () => showNotification("This is a sample. Samples go away with your first car or trip.", "error");

  // Editor State
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingTrip, setEditingTrip] = useState<Trip | null>(null);

  // Settings & Backup State
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('setup');
  const [externalBackups, setExternalBackups] = useState<Backup[]>([]);
  const [hasExternalStorage, setHasExternalStorage] = useState(false);
  const [connectedFolder, setConnectedFolder] = useState<string | null>(null);
  const [backupPermissionNeeded, setBackupPermissionNeeded] = useState(false);

  const openSettings = (tab: SettingsTab = 'setup') => {
    setSettingsTab(tab);
    setIsSettingsOpen(true);
    void refreshBackupFolder();
  };

  // Missed Trip Detection State
  const [showMissedTripAlert, setShowMissedTripAlert] = useState(false);
  const [pendingStartTrip, setPendingStartTrip] = useState<{
    value: number;
    imageUrl: string;
    notes?: string;
    clientName?: string;
    tripType?: 'work' | 'personal';
    registrationNumber?: string;
  } | null>(null);
  const [missedTripData, setMissedTripData] = useState<{
    gap: number;
    lastOdo: number;
    currentOdo: number;
    vehicle: string;
    lastTime: string;
  } | null>(null);

  // Chain Trip / Success Modal State
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [lastFinishedTrip, setLastFinishedTrip] = useState<Trip | null>(null);
  const [prefilledStartValue, setPrefilledStartValue] = useState<number | null>(null);

  // Something the driver has to answer before it happens
  const [question, setQuestion] = useState<Question | null>(null);

  // ATO Calibration State
  const [isCalibrationOpen, setIsCalibrationOpen] = useState(false);
  const [calibrationTargetVehicle, setCalibrationTargetVehicle] = useState<string>('');
  const [isCalibrationBannerDismissed, setIsCalibrationBannerDismissed] = useState(false);

  const openCalibration = (vehicleReg?: string) => {
    setCalibrationTargetVehicle(vehicleReg || vehicles[0] || '');
    setIsCalibrationOpen(true);
  };

  // Notification State
  const [notification, setNotification] = useState<{message: string, type: 'success' | 'error'} | null>(null);
  const notificationTimerRef = useRef<NodeJS.Timeout | undefined>(undefined);

  const showNotification = (message: string, type: 'success' | 'error' = 'success') => {
    setNotification({ message, type });
    // Without this, the timer of an earlier message would hide this one too soon
    clearTimeout(notificationTimerRef.current);
    notificationTimerRef.current = setTimeout(() => setNotification(null), 4000);
  };

  // Sync vehicles from history to ensure list is complete (ignoring sample demo vehicles)
  useEffect(() => {
    const historyRegos = new Set(
      trips
        .map(t => t.registrationNumber)
        .filter((r): r is string => !!r && r.trim() !== '' && r !== 'ABC-123' && r !== 'XYZ-999')
        .map(r => r.toUpperCase())
    );

    const hasMissing = Array.from(historyRegos).some(r => !vehicles.includes(r));

    if (hasMissing) {
      setVehicles(prev => {
        const unique = new Set([
          ...prev.filter(v => v !== 'ABC-123' && v !== 'XYZ-999'),
          ...historyRegos
        ]);
        if (unique.size === prev.length) return prev;
        return Array.from(unique).sort();
      });
    }
  }, [trips, vehicles]);

  // Fill in start and end addresses that are still missing. The lookups take a while, so only the addresses are saved.
  useEffect(() => {
    let isCancelled = false;
    const repairHistoryAddresses = async () => {
      const found: Record<string, FoundAddresses> = {};
      await Promise.all(
        logbook.get().trips.map(async (trip) => {
          const addresses = await findMissingAddresses(trip);
          if (addresses) found[trip.id] = addresses;
        })
      );
      if (!isCancelled && Object.keys(found).length > 0) {
        logbook.change(({ trips }) => ({ trips: trips.map(trip => (found[trip.id] ? fillMissingAddresses(trip, found[trip.id]) : trip)) }));
      }
    };

    const timer = setTimeout(() => {
      repairHistoryAddresses();
    }, 1500);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, []);

  // Real-time GPS Tracking Watcher Effect
  useEffect(() => {
    if (!activeTrip || activeTrip.trackingMode !== 'gps') {
      return;
    }
    const tripId = activeTrip.id;
    // Counted here, and the trip takes the larger value. So a second tab with the same trip does not count twice.
    let trackedDistance = activeTrip.distance || 0;

    // Screen Wake Lock & Background Audio Keep-Alive for Mobile/Android In-Pocket Tracking
    if (keepScreenAwake) {
      requestScreenWakeLock().then(setIsWakeLockActive);
    }
    startBackgroundGpsKeepAlive();

    // Elapsed Duration Timer
    const startTime = new Date(activeTrip.start.timestamp).getTime();
    const timerInterval = setInterval(() => {
      const elapsed = Math.max(0, Math.floor((Date.now() - startTime) / 1000));
      setGpsDurationSeconds(elapsed);
    }, 1000);

    // Native Android Foreground Service Distance Poller (keeps tracking when device is locked/in-pocket)
    const nativePollInterval = setInterval(() => {
      if (typeof (window as any).AndroidBridge?.getTrackedDistanceKm === 'function') {
        try {
          const nativeKm = (window as any).AndroidBridge.getTrackedDistanceKm();
          if (typeof nativeKm === 'number' && nativeKm >= 0) {
            const distance = convertDistance(nativeKm, 'km', distanceUnit);
            updateRunningTrip(tripId, trip => (trip.distance === distance ? trip : { ...trip, distance }));
          }
        } catch (e) {}
      }
    }, 2000);

    // Geolocation Watcher
    let lastLat: number | null = activeTrip.startLocation?.latitude || null;
    let lastLon: number | null = activeTrip.startLocation?.longitude || null;
    let lastMoveTime = Date.now();

    let watchId: number | null = null;
    if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const { latitude, longitude, accuracy, speed } = pos.coords;
          setGpsAccuracy(accuracy);

          // Speed in km/h or mph
          const rawSpeedKmh = (speed !== null && speed >= 0) ? (speed * 3.6) : 0;
          const speedInUnit = distanceUnit === 'mi' ? (rawSpeedKmh * 0.621371) : rawSpeedKmh;
          setCurrentGpsSpeed(speedInUnit);

          // Update current position display immediately so coordinates are never missing
          setCurrentGpsLocation((prev) => ({
            latitude,
            longitude,
            accuracy,
            timestamp: new Date().toISOString(),
            address: prev?.address || 'Tracking GPS route...'
          }));

          // Strict Accuracy Filter: reject inaccurate fixes (> 18m) to prevent multi-path drift and fake jumps
          if (!accuracy || accuracy > 18) return;

          // If active trip's start location was missing coordinates (0,0),
          // backfill it immediately with this accurate fix!
          if (!lastLat || lastLat === 0) {
            lastLat = latitude;
            lastLon = longitude;
            updateRunningTrip(tripId, (trip) => {
              const known = locationOf(trip, 'start');
              const address = known?.address && !isPlaceholderAddress(known.address) ? known.address : 'Resolving start address...';
              return withAddress(trip, 'start', address, { latitude, longitude, accuracy, timestamp: known?.timestamp || new Date().toISOString() });
            });
          }

          // Look up the start address as soon as there are coordinates for it
          const running = logbook.get().activeTrip;
          if (running?.id === tripId && isMissingAddress(running, 'start')) {
            findAddresses(running, ['start']).then(found => {
              if (found) updateRunningTrip(tripId, trip => fillMissingAddresses(trip, found));
            });
          }

          // If running in Native Android app, let the Android foreground service track distance authoritatively
          const isNativeAndroid = typeof (window as any).AndroidBridge?.getTrackedDistanceKm === 'function';

          if (lastLat !== null && lastLon !== null) {
            const delta = calculateDistance(lastLat, lastLon, latitude, longitude, distanceUnit);
            const now = Date.now();
            const timeDeltaSec = (now - lastMoveTime) / 1000;
            const deltaKm = distanceUnit === 'mi' ? delta * 1.60934 : delta;
            const impliedSpeedKmh = timeDeltaSec > 0 ? (deltaKm / timeDeltaSec) * 3600 : 0;
            const effectiveSpeedKmh = (speed !== null && speed >= 0) ? (speed * 3.6) : impliedSpeedKmh;

            // Stationary check: vehicle stopped at lights or parked (speed < 3.2 km/h)
            // GPS fixes drift within 3-10m while stationary; do NOT accumulate this noise!
            const isVehicleStopped = effectiveSpeedKmh < 3.2;

            // Teleportation / GPS jump filter (implied speed > 160 km/h)
            const isImpossibleJump = timeDeltaSec > 0 && impliedSpeedKmh > 160;

            if (isVehicleStopped || isImpossibleJump) {
              if (now - lastMoveTime > 180000) {
                setIsStationary(true);
              }
              // Smooth reference without adding fake distance
              lastLat = latitude;
              lastLon = longitude;
              return;
            }

            // Real movement: require displacement exceeding accuracy noise (at least 15m or 85% of accuracy)
            const minMovementKm = Math.max(0.015, (accuracy * 0.85) / 1000);
            const minMovementInUnit = distanceUnit === 'mi' ? minMovementKm * 0.621371 : minMovementKm;

            if (delta >= minMovementInUnit && effectiveSpeedKmh >= 3.2) {
              lastMoveTime = now;
              setIsStationary(false);

              // Apply subtle road curvature / micro-jitter compensation (0.985)
              trackedDistance = Math.round((trackedDistance + delta * 0.985) * 100) / 100;
              updateRunningTrip(tripId, (trip) => {
                const existingCoords = trip.routeCoordinates || [];
                const lastCoord = existingCoords[existingCoords.length - 1];
                const shouldPush = !lastCoord || calculateDistance(lastCoord[0], lastCoord[1], latitude, longitude, distanceUnit) > 0.01;
                return {
                  ...trip,
                  distance: isNativeAndroid ? trip.distance : Math.max(trip.distance || 0, trackedDistance),
                  routeCoordinates: shouldPush ? [...existingCoords, [latitude, longitude]] : existingCoords
                };
              });

              lastLat = latitude;
              lastLon = longitude;
            }
          } else {
            lastLat = latitude;
            lastLon = longitude;
            lastMoveTime = Date.now();
          }
        },
        (err) => {
          console.warn('GPS location tracking error:', err);
        },
        {
          enableHighAccuracy: highAccuracy,
          timeout: 20000,
          maximumAge: 3000
        }
      );
    }

    // Periodic reverse geocode refresh (every 35s)
    const geocodeInterval = setInterval(() => {
      if (lastLat && lastLon) {
        reverseGeocode(lastLat, lastLon).then((addr) => {
          setCurrentGpsLocation((prev) => prev ? { ...prev, address: addr } : null);
        });
      }
    }, 35000);

    return () => {
      clearInterval(timerInterval);
      clearInterval(geocodeInterval);
      clearInterval(nativePollInterval);
      if (watchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
      stopBackgroundGpsKeepAlive();
      releaseScreenWakeLock();
      setIsWakeLockActive(false);
    };
  }, [activeTrip?.id, activeTrip?.trackingMode, keepScreenAwake, highAccuracy, distanceUnit]);

  const getLastKnownOdoForVehicle = (reg: string): number | null => lastOdometer(trips, reg);

  const handleStartTripClick = () => {
    if (trackingMode === 'gps') {
      setShowGpsStart(true);
    } else {
      setScannerMode('start');
      setPrefilledStartValue(null);
      setShowScanner(true);
    }
  };

  const handleStartGpsTrip = (data: {
    startOdo: number;
    vehicle: string;
    tripType: 'work' | 'personal';
    clientName: string;
    notes: string;
    startLocation: LocationPoint;
  }) => {
    if (data.vehicle) {
      updateVehiclesList(data.vehicle);
    }

    const hwConfig = getStoredHomeWorkConfig();
    const isHome = isLocationMatch(data.startLocation, hwConfig.home);
    const resolvedType = (isHome && hwConfig.autoDetectHomeAsPersonal && !hwConfig.itinerantWorkerMode)
      ? 'personal'
      : data.tripType;
    const initialCoords: [number, number][] = (data.startLocation.latitude && data.startLocation.longitude)
      ? [[data.startLocation.latitude, data.startLocation.longitude]]
      : [];

    const newTrip: Trip = {
      id: crypto.randomUUID(),
      start: {
        value: data.startOdo,
        timestamp: new Date().toISOString(),
        location: data.startLocation
      },
      distance: 0,
      status: 'active',
      tripType: resolvedType,
      clientName: data.clientName,
      notes: data.notes || (resolvedType === 'personal' && isHome ? 'Personal: Trip from Home' : ''),
      registrationNumber: data.vehicle,
      trackingMode: 'gps',
      startLocation: data.startLocation,
      routeCoordinates: initialCoords
    };

    if (!startTrip(newTrip)) {
      showNotification("A trip is running already.", "error");
      return;
    }
    setGpsDurationSeconds(0);
    setCurrentGpsSpeed(0);
    setCurrentGpsLocation(data.startLocation);
    setShowGpsStart(false);

    // If startLocation address is still resolving/placeholder, resolve it in background
    if (isPlaceholderAddress(data.startLocation?.address) && data.startLocation?.latitude && data.startLocation?.longitude && data.startLocation.latitude !== 0) {
      reverseGeocode(data.startLocation.latitude, data.startLocation.longitude).then(addr => {
        if (addr && !isPlaceholderAddress(addr)) {
          const freshConfig = getStoredHomeWorkConfig();
          const resolvedLoc = { ...data.startLocation, address: addr };
          const isFreshHome = isLocationMatch(resolvedLoc, freshConfig.home);
          updateRunningTrip(newTrip.id, prev => {
            const updatedType = (isFreshHome && freshConfig.autoDetectHomeAsPersonal && !freshConfig.itinerantWorkerMode)
              ? 'personal'
              : prev.tripType;
            return {
              ...prev,
              tripType: updatedType,
              notes: prev.notes || (updatedType === 'personal' && isFreshHome ? 'Personal: Trip from Home' : prev.notes),
              startLocation: { ...prev.startLocation!, address: addr },
              start: { ...prev.start, location: prev.start.location ? { ...prev.start.location, address: addr } : undefined }
            };
          });
        }
      });
    }

    showNotification("GPS tracking active! Drive safely.", "success");
  };

  const handleGpsEndTrigger = async () => {
    const running = logbook.get().activeTrip;
    if (!running) return;
    playTripEndTone();
    triggerHaptic('stop');

    isEndingTripRef.current = true;
    try {
      // Ensure start location address is resolved before showing review dialog
      if (isMissingAddress(running, 'start')) {
        const found = await findAddresses(running, ['start']);
        if (found) updateRunningTrip(running.id, trip => fillMissingAddresses(trip, found));
      }

      if (currentGpsLocation && currentGpsLocation.latitude !== 0) {
        const addr = await reverseGeocode(currentGpsLocation.latitude, currentGpsLocation.longitude);
        if (addr && !isPlaceholderAddress(addr)) {
          setCurrentGpsLocation(prev => prev ? { ...prev, address: addr } : null);
        }
      }
    } catch (e) {
    } finally {
      isEndingTripRef.current = false;
    }

    // Evaluate Home / Work purpose and pre-classify trip type
    const hwConfig = getStoredHomeWorkConfig();
    const endPoint = currentGpsLocation && currentGpsLocation.latitude !== 0 ? { ...currentGpsLocation } : undefined;
    const hwEval = evaluateTripPurpose(running.startLocation, endPoint, hwConfig);
    if (hwEval.recommendedType) {
      updateRunningTrip(running.id, prev => ({
        ...prev,
        tripType: hwEval.recommendedType || prev.tripType,
        notes: prev.notes || (hwEval.reason || undefined)
      }));
    }

    setShowGpsEnd(true);
  };

  /** Returns false when the trip could not be saved. Then it goes on running. */
  const handleSaveGpsTrip = (completedTrip: Trip): boolean => {
    if (pendingDisconnectTimerRef.current) {
      clearTimeout(pendingDisconnectTimerRef.current);
      pendingDisconnectTimerRef.current = null;
    }
    isDisconnectPendingRef.current = false;

    // Enforce ATO Rule: If this trip is from or to Home and autoDetectHomeAsPersonal is active, classify as Personal!
    const hwConfig = getStoredHomeWorkConfig();
    const hwEval = evaluateTripPurpose(
      completedTrip.startLocation || completedTrip.start?.location,
      completedTrip.endLocation || completedTrip.end?.location,
      hwConfig
    );
    let finalTripType = completedTrip.tripType || 'work';
    let finalNotes = completedTrip.notes;
    if (hwEval.isHomeTrip && hwConfig.autoDetectHomeAsPersonal && !hwConfig.itinerantWorkerMode) {
      finalTripType = 'personal';
      if (!finalNotes || finalNotes === 'General Business') {
        finalNotes = hwEval.reason || 'Personal: Trip to/from Home';
      }
    }

    const route = completedTrip.routeCoordinates || activeTrip?.routeCoordinates;
    const tripToSave: Trip = {
      ...completedTrip,
      tripType: finalTripType,
      notes: finalNotes,
      routeCoordinates: route && simplifyRoute(route, ROUTE_TOLERANCE),
      verificationStatus: completedTrip.verificationStatus || 'pending'
    };
    if (!addTrip(tripToSave)) return false;

    setShowGpsEnd(false);
    setLastFinishedTrip(tripToSave);
    setShowSuccessModal(true);
    showNotification(`Trip saved (${tripToSave.distance} ${distanceUnit}) — added to verification queue`, "success");
    return true;
  };

  const handlePassengerModeToggle = (val: boolean) => {
    setPassengerMode(val);
    if (val) {
      showNotification("Passenger Mode Active: Auto-tracking paused while riding as a passenger.", "success");
    } else {
      showNotification("Passenger Mode Disabled: Normal vehicle tracking active.", "success");
    }
  };

  const executeFinalizeBluetoothTrip = async () => {
    const currentActive = logbook.get().activeTrip;
    if (!currentActive) return;
    if (currentActive.trackingMode === 'gps') {
      if (bluetoothConfig.autoEndTrip) {
        let bestDist = currentActive.distance || 0;
        if (typeof (window as any).AndroidBridge?.getTrackedDistanceKm === 'function') {
          try {
            const nativeKm = (window as any).AndroidBridge.getTrackedDistanceKm();
            if (typeof nativeKm === 'number' && nativeKm > 0) {
              bestDist = Math.max(bestDist, convertDistance(nativeKm, 'km', distanceUnit));
            }
          } catch (e) {}
        }
        const finalDist = Math.round(bestDist * 10) / 10;
        const currentLoc = currentGpsLocation;

        // Discard 0 km accidental ignition cycles (< 60 seconds total duration, 0 km driven)
        const startTimeMs = new Date(currentActive.start.timestamp).getTime();
        const durationSec = Math.round((Date.now() - startTimeMs) / 1000);
        if (finalDist === 0 && durationSec < 60) {
          console.log("Ignition cycle false start (0.0 km, <60s) discarded cleanly without error.");
          discardRunningTrip(currentActive.id);
          return;
        }

        let endAddr = currentLoc?.address;
        let foundStart: FoundAddresses | null = null;
        isEndingTripRef.current = true;
        try {
          if ((!endAddr || isPlaceholderAddress(endAddr)) && currentLoc && currentLoc.latitude !== 0) {
            endAddr = await reverseGeocode(currentLoc.latitude, currentLoc.longitude);
          }
          // Ensure start location address is resolved before saving
          if (isMissingAddress(currentActive, 'start')) {
            foundStart = await findAddresses(currentActive, ['start']);
          }
        } catch (e) {
          console.warn('Could not look up the addresses on auto trip end', e);
        } finally {
          isEndingTripRef.current = false;
        }

        // The lookups can take a while. The driver may have edited the trip since, or ended it by hand.
        const newest = logbook.get().activeTrip;
        if (newest?.id !== currentActive.id) return;
        const startLocToSave = locationOf(foundStart ? fillMissingAddresses(newest, foundStart) : newest, 'start');
        const endPointToSave = currentLoc ? { ...currentLoc, address: endAddr } : undefined;

        // Auto-detect trip purpose: ATO rule for Home trips = Personal
        const hwConfig = getStoredHomeWorkConfig();
        const hwEval = evaluateTripPurpose(startLocToSave, endPointToSave, hwConfig);
        let finalTripType = newest.tripType || 'work';
        let finalNotes = newest.notes;

        if (hwEval.recommendedType) {
          finalTripType = hwEval.recommendedType;
          if (!finalNotes && hwEval.reason) {
            finalNotes = hwEval.reason;
          }
        }

        const completedTrip: Trip = {
          ...newest,
          status: 'completed',
          distance: finalDist,
          tripType: finalTripType,
          notes: finalNotes,
          start: {
            ...newest.start,
            location: startLocToSave
          },
          startLocation: startLocToSave,
          end: {
            value: newest.start.value + Math.round(finalDist),
            timestamp: new Date().toISOString(),
            location: endPointToSave
          },
          endLocation: endPointToSave
        };

        if (!handleSaveGpsTrip(completedTrip)) return;
        playTripEndTone();
        triggerHaptic('stop');

        const disconnectMsg = (hwEval.isHomeTrip && hwConfig.autoDetectHomeAsPersonal)
          ? `🚗 Car Disconnected — Saved as Personal (Home Commute, ${finalDist} ${distanceUnit})`
          : `🚗 Car Disconnected — Trip saved (${finalDist} ${distanceUnit})`;
        showNotification(disconnectMsg, 'success');

        // Check if vehicle has reached monthly calibration threshold
        const targetVehicle = completedTrip.registrationNumber || bluetoothConfig.vehicleReg || vehicles[0];
        if (targetVehicle) {
          const calibStatus = getVehicleCalibrationStatus(targetVehicle, trips);
          if (calibStatus.isOverdue) {
            setTimeout(() => {
              sendCalibrationReminderNotification(targetVehicle, calibStatus.daysSinceLastCalibration);
              showNotification(
                `⚠️ ${targetVehicle} is due for monthly odometer calibration (${calibStatus.daysSinceLastCalibration} days since last sync)`,
                'error'
              );
            }, 1200);
          }
        }
      } else {
        handleGpsEndTrigger();
        showNotification("🚗 Car Disconnected — Review and save your trip", "success");

        const targetVehicle = currentActive.registrationNumber || bluetoothConfig.vehicleReg || vehicles[0];
        if (targetVehicle) {
          const calibStatus = getVehicleCalibrationStatus(targetVehicle, trips);
          if (calibStatus.isOverdue) {
            setTimeout(() => {
              sendCalibrationReminderNotification(targetVehicle, calibStatus.daysSinceLastCalibration);
            }, 1200);
          }
        }
      }
    } else {
      handleEndTripClick();
    }
  };

  const handleStartBluetoothTrip = async (customVehicle?: string, triggeredByDevice?: string, macAddress?: string) => {
    if (passengerMode) {
      showNotification("Passenger Mode is active. Auto-tracking skipped to prevent logging passenger travel.", "error");
      return;
    }

    // 1. If an engine crank disconnect grace period was counting down, cancel it immediately!
    // The car engine has successfully started and Bluetooth has re-established.
    if (pendingDisconnectTimerRef.current) {
      clearTimeout(pendingDisconnectTimerRef.current);
      pendingDisconnectTimerRef.current = null;
      isDisconnectPendingRef.current = false;
      console.log("🚗 Bluetooth re-established during engine start/crank grace period. Drive continuing seamlessly without error.");
      showNotification("🚗 Bluetooth re-established — engine running, drive continuing seamlessly.", "success");
      return;
    }

    // 2. If already tracking, ignore redundant/reconnection connect signals quietly without showing error
    const running = logbook.get().activeTrip;
    if (running) {
      console.log("Bluetooth connect signal received while drive is already active. Ignoring duplicate without error.");
      // In the Android app, the phone makes its own record of the drive from now on
      if (running.triggerSource !== 'bluetooth' && !running.carConnectedAt) {
        updateRunningTrip(running.id, trip => ({ ...trip, carConnectedAt: new Date().toISOString() }));
      }
      return;
    }

    // Resolve vehicle registration & preferences using multi-vehicle Bluetooth allocation mapping
    // Unchanging MAC address is prioritized first, then friendly device name
    let allocatedVehicle = customVehicle;
    let allocatedTripType = bluetoothConfig.defaultTripType || 'work';
    let matchedDeviceName = triggeredByDevice;

    if (triggeredByDevice || macAddress) {
      const match = getVehicleForBluetoothDevice(triggeredByDevice, bluetoothConfig, macAddress);
      if (match.vehicleReg && !customVehicle) {
        allocatedVehicle = match.vehicleReg;
      }
      if (match.tripType) {
        allocatedTripType = match.tripType;
      }
      if (match.matchedMapping?.deviceName) {
        matchedDeviceName = match.matchedMapping.deviceName;
      }
    }

    const targetVehicle = (allocatedVehicle || bluetoothConfig.vehicleReg || vehicles[0] || 'MY-CAR').toUpperCase();
    updateVehiclesList(targetVehicle);

    const startOdo = getLastKnownOdoForVehicle(targetVehicle) || 0;
    let targetTripType = allocatedTripType;
    const tripId = crypto.randomUUID();

    let startLoc: LocationPoint = {
      latitude: 0,
      longitude: 0,
      timestamp: new Date().toISOString(),
      address: 'Acquiring GPS location...'
    };

    try {
      const pos = await getCurrentPosition(highAccuracy);
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      const acc = pos.coords.accuracy;

      startLoc = {
        latitude: lat,
        longitude: lon,
        accuracy: acc,
        timestamp: new Date().toISOString(),
        address: `${lat.toFixed(4)}°, ${lon.toFixed(4)}°`
      };

      // Fast reverse geocode attempt (up to 1.8s) so trip starts with human-readable address immediately
      try {
        const quickAddr = await Promise.race([
          reverseGeocode(lat, lon),
          new Promise<string>((_, reject) => setTimeout(() => reject(new Error('timeout')), 1800))
        ]);
        if (quickAddr && !isPlaceholderAddress(quickAddr)) {
          startLoc.address = quickAddr;
        }
      } catch (e) {
        // Will be updated via background resolution
      }

      // Check if starting at Home: auto-detect as 'personal' under ATO commute rules (unless itinerant worker mode is enabled)
      const hwConfig = getStoredHomeWorkConfig();
      if (hwConfig.autoDetectHomeAsPersonal && !hwConfig.itinerantWorkerMode && isLocationMatch(startLoc, hwConfig.home)) {
        targetTripType = 'personal';
      }

      // Background resolution ensures activeTrip is updated whenever reverse geocoding finishes
      reverseGeocode(lat, lon).then(addr => {
        if (addr && !isPlaceholderAddress(addr)) {
          const freshConfig = getStoredHomeWorkConfig();
          const freshResolvedLoc: LocationPoint = {
            latitude: lat,
            longitude: lon,
            accuracy: acc,
            timestamp: new Date().toISOString(),
            address: addr
          };
          const freshEval = evaluateTripPurpose(freshResolvedLoc, null, freshConfig);

          setCurrentGpsLocation(prev => prev ? { ...prev, address: addr } : freshResolvedLoc);
          updateRunningTrip(tripId, prev => {
            const updatedType = (freshEval.isHomeTrip && freshConfig.autoDetectHomeAsPersonal && !freshConfig.itinerantWorkerMode)
              ? 'personal'
              : prev.tripType;
            return {
              ...prev,
              tripType: updatedType,
              startLocation: {
                ...(prev.startLocation || startLoc),
                latitude: lat,
                longitude: lon,
                address: addr
              },
              start: {
                ...prev.start,
                location: {
                  ...(prev.start?.location || startLoc),
                  latitude: lat,
                  longitude: lon,
                  address: addr
                }
              }
            };
          });
        }
      }).catch(err => {
        console.warn("Background reverse geocode failed on auto-start:", err);
      });

    } catch (err) {
      console.warn("Could not get initial GPS location for Bluetooth trip", err);
    }

    const newTrip: Trip = {
      id: tripId,
      start: {
        value: startOdo,
        timestamp: new Date().toISOString(),
        location: startLoc
      },
      distance: 0,
      status: 'active',
      tripType: targetTripType,
      registrationNumber: targetVehicle,
      trackingMode: 'gps',
      triggerSource: 'bluetooth',
      startLocation: startLoc
    };

    if (!startTrip(newTrip)) return;
    setGpsDurationSeconds(0);
    setCurrentGpsSpeed(0);
    setCurrentGpsLocation(startLoc);
    playTripStartTone();
    triggerHaptic('start');

    const hwConfigOnStart = getStoredHomeWorkConfig();
    const isHomeStart = hwConfigOnStart.autoDetectHomeAsPersonal && !hwConfigOnStart.itinerantWorkerMode && isLocationMatch(startLoc, hwConfigOnStart.home);
    const devLabel = matchedDeviceName ? ` (${matchedDeviceName})` : '';
    const startMsg = isHomeStart
      ? `🚗 Connected to Car${devLabel}! Auto-tracking started for ${targetVehicle} (Home: Personal Commute)`
      : hwConfigOnStart.itinerantWorkerMode && isLocationMatch(startLoc, hwConfigOnStart.home)
        ? `🚗 Connected to Car${devLabel}! Auto-tracking started for ${targetVehicle} (Itinerant Worker Mode: Home travel claimable)`
        : `🚗 Connected to Car${devLabel}! Auto-tracking started for ${targetVehicle}`;
    showNotification(startMsg, "success");
  };

  const handleEndBluetoothTrip = async (isForced: boolean = false) => {
    // If no active trip, quietly return without showing any error alert
    if (!logbook.get().activeTrip) {
      return;
    }

    const graceSeconds = bluetoothConfig.disconnectGracePeriodSeconds ?? 35;

    // If auto-disconnect happened and grace period is active, hold the trip before ending
    // to absorb engine cranking / starter motor power drop when starting the car
    if (!isForced && graceSeconds > 0) {
      if (pendingDisconnectTimerRef.current) {
        return; // Already holding grace period
      }

      isDisconnectPendingRef.current = true;
      console.log(`🛑 Bluetooth link dropped. Holding active drive for ${graceSeconds}s engine-crank grace period...`);

      pendingDisconnectTimerRef.current = setTimeout(async () => {
        pendingDisconnectTimerRef.current = null;
        isDisconnectPendingRef.current = false;
        await latest.current.finalizeBluetoothTrip();
      }, graceSeconds * 1000);
      return;
    }

    // If forced (manual button) or grace period disabled: clear timer and finalize immediately
    if (pendingDisconnectTimerRef.current) {
      clearTimeout(pendingDisconnectTimerRef.current);
      pendingDisconnectTimerRef.current = null;
    }
    isDisconnectPendingRef.current = false;
    await executeFinalizeBluetoothTrip();
  };

  const handleOpenTripMap = (trip: Trip) => {
    setSelectedMapTripId(trip.id);
    setIsMapModalOpen(true);
  };

  const handleOpenAllTripsMap = () => {
    if (history.length > 0) {
      setSelectedMapTripId(history[0].id);
      setIsMapModalOpen(true);
    } else {
      showNotification("No trips recorded yet to show on map.", "error");
    }
  };
  const handleEndTripClick = () => {
    setScannerMode('end');
    setPrefilledStartValue(null);
    setShowScanner(true);
  };

  const updateVehiclesList = (reg: string) => {
    if (!reg) return;
    const upperReg = reg.toUpperCase();
    if (upperReg === 'ABC-123' || upperReg === 'XYZ-999') return;
    saveSetting(STORAGE_KEY_CAR_SETUP, 'true');
    setVehicles(prev => (prev.includes(upperReg) ? prev : [...prev, upperReg].sort()));
  };

  const handleDeleteVehicle = (reg: string) => {
    setVehicles(prev => prev.filter(v => v !== reg));
  };

  const handleEditVehicle = (oldReg: string, newReg: string) => {
    const upperOld = oldReg.toUpperCase();
    const upperNew = newReg.toUpperCase();
    
    // Cascade update to history and active trip
    const rename = (trip: Trip): Trip => (trip.registrationNumber === upperOld ? { ...trip, registrationNumber: upperNew } : trip);
    const isSaved = saveChange(({ trips, activeTrip }) => ({
      trips: trips.some(trip => trip.registrationNumber === upperOld) ? trips.map(rename) : trips,
      activeTrip: activeTrip && rename(activeTrip)
    }));

    // Update list
    if (isSaved) setVehicles(prev => prev.map(v => v === upperOld ? upperNew : v).sort());
  };

  // Backup Folder Logic
  const copyToBackupFolder = async () => {
    const { trips, unit } = logbook.get();
    if (trips.length === 0) return;
    // Attempt external save in auto mode (silent)
    const result = await saveSnapshotToFolder(snapshotFile(lightTrips(trips), unit), true);
    if (result.success) {
      setBackupPermissionNeeded(false);
    } else if (result.error === 'permission') {
      // If silent save fails due to permission, flag it for the user
      setBackupPermissionNeeded(true);
    }
  };

  const refreshBackupFolder = async () => {
    const isConnected = await checkDirectoryConnection();
    setHasExternalStorage(isConnected);
    setConnectedFolder(await getConnectedFolderName());
    setExternalBackups(await listExternalBackups());
  };

  useEffect(() => {
    void refreshBackupFolder();
  }, []);

  const handleConnectFolder = async (): Promise<boolean> => {
    if (!(await connectDirectory())) return false;
    setBackupPermissionNeeded(false);
    await copyToBackupFolder();
    await refreshBackupFolder();
    return true;
  };

  const handleScanComplete = (value: number, imageUrl: string, notes?: string, clientName?: string, tripType?: 'work' | 'personal', registrationNumber?: string) => {
    
    if (registrationNumber) {
      updateVehiclesList(registrationNumber);
    }

    if (scannerMode === 'start') {
      // --- MISSED TRIP DETECTION LOGIC ---
      if (registrationNumber) { 
        const lastEnd = lastTrip(trips, registrationNumber)?.end;
        const lastOdo = lastOdometer(trips, registrationNumber);
        if (lastEnd && lastOdo && value > lastOdo) {
            setPendingStartTrip({ value, imageUrl, notes, clientName, tripType, registrationNumber });
            setMissedTripData({
              gap: value - lastOdo,
              lastOdo,
              currentOdo: value,
              vehicle: registrationNumber,
              lastTime: lastEnd.timestamp
            });
            setShowScanner(false);
            setShowMissedTripAlert(true);
            return;
        }
      }

      createNewActiveTrip({ value, imageUrl, notes, clientName, tripType, registrationNumber });
    } else {
      // END TRIP LOGIC
      if (!activeTrip) return;

      const reading: OdometerReading = {
        value,
        timestamp: new Date().toISOString(),
        imageUrl
      };

      const finalStartVal = activeTrip.start.value;
      
      const distance = roundDistance(value - finalStartVal);
      const finalNotes = notes ? notes : activeTrip.notes;
      const finalClientName = clientName ? clientName : activeTrip.clientName;
      const finalTripType = tripType ? tripType : (activeTrip.tripType || 'work');
      const finalReg = registrationNumber ? registrationNumber : activeTrip.registrationNumber;

      const completedTrip: Trip = {
        ...activeTrip,
        start: {
            ...activeTrip.start,
            value: finalStartVal,
        },
        end: reading,
        distance: distance < 0 ? 0 : distance,
        status: 'completed',
        verificationStatus: 'pending',
        notes: finalNotes,
        clientName: finalClientName,
        tripType: finalTripType,
        registrationNumber: finalReg
      };

      if (!addTrip(completedTrip)) return;
      setShowScanner(false);
      
      // Trigger Success Modal / Chain Trip
      setLastFinishedTrip(completedTrip);
      setShowSuccessModal(true);
    }
  };

  const createNewActiveTrip = (data: { value: number, imageUrl: string, notes?: string, clientName?: string, tripType?: 'work' | 'personal', registrationNumber?: string }) => {
      const reading: OdometerReading = {
        value: data.value,
        timestamp: new Date().toISOString(),
        imageUrl: data.imageUrl
      };

      const newTrip: Trip = {
        id: crypto.randomUUID(),
        start: reading,
        status: 'active',
        notes: data.notes,
        clientName: data.clientName,
        tripType: data.tripType || 'work',
        registrationNumber: data.registrationNumber
      };
      if (startTrip(newTrip)) {
        void movePhotosOut(logbook);
      } else {
        showNotification("A trip is running already.", "error");
      }
      setShowScanner(false);
  };

  // Chain Trip: Start Next Trip using previous End Value
  const handleChainTrip = () => {
      setShowSuccessModal(false);
      if (lastFinishedTrip && lastFinishedTrip.end) {
          if (trackingMode === 'gps') {
              setShowGpsStart(true);
          } else {
              setScannerMode('start');
              setPrefilledStartValue(lastFinishedTrip.end.value);
              setShowScanner(true);
          }
      }
  };

  const handleIgnoreMissedTrip = () => {
    setShowMissedTripAlert(false);
    if (pendingStartTrip) {
       createNewActiveTrip(pendingStartTrip);
       setPendingStartTrip(null);
    }
  };

  const handleAddMissedTrip = () => {
      setShowMissedTripAlert(false);
      if (!missedTripData || !pendingStartTrip) return;
      
      const gapTrip: Trip = {
          id: crypto.randomUUID(),
          status: 'completed',
          start: {
              value: missedTripData.lastOdo,
              timestamp: missedTripData.lastTime,
          },
          end: {
              value: missedTripData.currentOdo,
              timestamp: new Date().toISOString(),
              imageUrl: pendingStartTrip.imageUrl 
          },
          distance: missedTripData.gap,
          tripType: 'work',
          registrationNumber: missedTripData.vehicle,
          notes: 'Missed trip automatically detected',
          clientName: ''
      };
      
      setEditingTrip(gapTrip);
      setIsEditorOpen(true);
  };

  const handleCancelScan = () => {
    setShowScanner(false);
    setPrefilledStartValue(null);
  };

  const handleAbortTrip = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!activeTrip) return;
    const { id, distance } = activeTrip;
    setQuestion({
      title: 'Discard this trip?',
      lines: [distance ? `The ${formatDistance(distance)} ${distanceUnit} recorded so far are not saved.` : 'The trip that is running now is not saved.'],
      choices: [{ label: 'Discard trip', onChoose: () => confirmAbortTrip(id), isDanger: true }],
      cancelLabel: 'Keep trip'
    });
  };

  const confirmAbortTrip = (id: string) => {
    if (pendingDisconnectTimerRef.current) {
      clearTimeout(pendingDisconnectTimerRef.current);
      pendingDisconnectTimerRef.current = null;
    }
    isDisconnectPendingRef.current = false;

    discardRunningTrip(id);
    setShowGpsEnd(false);
    showNotification("Trip discarded successfully", "success");
  };

  // Editor Handlers
  const handleAddManual = () => {
    setEditingTrip(null);
    setIsEditorOpen(true);
  };

  const handleEditTrip = (trip: Trip) => {
    if (showSamples) {
      explainSamples();
      return;
    }
    setEditingTrip(trip);
    setIsEditorOpen(true);
  };

  const handleDeleteTrip = (tripId: string) => {
    saveChange(({ trips }) => ({ trips: trips.filter(t => t.id !== tripId) }));
    setIsEditorOpen(false);
  };

  /** Returns false when the trip could not be saved. Then the form stays open. */
  const handleSaveTrip = (trip: Trip): boolean => {
    const isSaved = saveChange(({ trips }) => {
      const newest = trips.find(t => t.id === trip.id);
      // It's a brand new trip (manual or missed gap)
      if (!newest) return { trips: [trip, ...trips] };
      return { trips: trips.map(t => (t === newest ? applyEdit(newest, editingTrip ?? newest, trip) : t)) };
    });
    if (isSaved && trip.registrationNumber) {
      updateVehiclesList(trip.registrationNumber);
    }
    return isSaved;
  };

  const handleEditorClose = () => {
      setIsEditorOpen(false);
      // The trip that the missed trip question held back starts now, whether the gap was logged or not
      if (pendingStartTrip) {
         createNewActiveTrip(pendingStartTrip);
         setPendingStartTrip(null);
      }
  };

  const handleExport = () => {
    const periodTrips = trips.filter(trip =>
      (!filterRego || trip.registrationNumber === filterRego) && isInPeriod(trip.start.timestamp, startDate, endDate)
    );

    if (periodTrips.length === 0) {
      alert("No trips match the current date/vehicle filters to export.");
      return;
    }

    const rows = periodTrips.filter(trip => {
      if (filterType === 'unverified') return trip.verificationStatus === 'pending';
      if (filterType === 'gps') return trip.trackingMode === 'gps' || trip.triggerSource === 'bluetooth';
      return filterType === 'all' || (trip.tripType || 'work') === filterType;
    });
    const csvContent = buildCsv({ periodTrips, rows, unit: distanceUnit, startDate, endDate, vehicle: filterRego, locale: navigator.language });

    // The mark at the start tells Excel that the file is UTF-8
    downloadFile(new Blob(['\uFEFF', csvContent], { type: 'text/csv;charset=utf-8;' }), `easylog_logbook_${localDay(new Date())}.csv`);
  };

  /** Downloads the whole logbook: trips, photos, the running trip and the settings. */
  const downloadLogbook = async (kind: 'backup' | 'archive') => {
    const { trips, activeTrip, unit } = logbook.get();
    const name = `easylog-${kind}-${localDay(new Date())}.json`;
    downloadFile(await writeBackupFile({ trips, activeTrip, unit }, readSettings()), name);
    return { name, trips, activeTrip };
  };

  const handleExportLogbook = async () => {
    try {
      const { name, trips } = await downloadLogbook('backup');
      showNotification(`Exported ${countTrips(trips.length)} to ${name}`);
    } catch (e) {
      showNotification("Failed to export the logbook", "error");
    }
  };
  
  const handleArchiveAndReset = async () => {
    try {
      const { name, trips, activeTrip } = await downloadLogbook('archive');
      // A browser does not say whether a download worked. So nothing is cleared until the driver has the file.
      setQuestion({
        title: 'Is the archive saved?',
        lines: [
          `Look for ${name} in your downloads.`,
          `Clearing removes ${countTrips(trips.length)}${activeTrip ? ', the running trip' : ''} and all snapshots from this browser. Your cars and settings stay.`
        ],
        choices: [{ label: `Yes, clear ${countTrips(trips.length)}`, onChoose: () => clearLogbook(trips, activeTrip), isDanger: true }],
        cancelLabel: 'Keep my trips'
      });
    } catch (e) {
      alert("Failed to generate archive. Data was NOT reset.");
    }
  };

  const clearLogbook = (archived: Trip[], archivedRunning: Trip | null) => {
    const archivedIds = new Set(archived.map(trip => trip.id));
    logbook.change(({ trips, activeTrip }) => ({
      // A trip that was logged after the archive was made is not in the file, so it stays
      trips: trips.filter(trip => !archivedIds.has(trip.id)),
      activeTrip: activeTrip?.id === archivedRunning?.id ? null : activeTrip,
      backups: []
    }));
    const { trips, activeTrip } = logbook.get();
    if (trips.length === 0 && !activeTrip) clearPhotos().catch(e => console.warn('Could not remove the photos', e));
    setIsSettingsOpen(false);
    showNotification("System archived and reset successfully.", 'success');
  };

  /** Shows what a file or snapshot would replace. Nothing changes until the driver agrees. */
  const askToRestore = (file: BackupFile) => {
    if (file.trips.length === 0 && !file.activeTrip) {
      showNotification("There are no trips in it. Your logbook stays as it is.", "error");
      return;
    }
    const { trips, activeTrip } = logbook.get();
    const count = file.trips.length;
    const lines = [`Your logbook has ${countTrips(trips.length)} now. The backup has ${countTrips(count)}${file.activeTrip ? ' and a running one' : ''}.`];
    if (trips.length > 0 && count > 0) lines.push('The backup replaces your trips. A snapshot of them is kept first.');
    if (activeTrip) lines.push(file.activeTrip ? 'Your running trip goes on. The running one in the backup is left out.' : 'Your running trip goes on.');
    if (file.settings) lines.push('The settings in the backup replace the ones here. Your cars stay in the list.');
    if (file.unreadable > 0) lines.push(`Entries left out because they cannot be read: ${file.unreadable}.`);
    if (!file.unit) lines.push(`The backup does not name its unit. Its distances are read as ${unitName(distanceUnit)}.`);
    else if (file.unit !== distanceUnit) lines.push(file.settings ? `Your logbook is in ${unitName(file.unit)} afterwards.` : `The distances are converted to ${unitName(distanceUnit)}.`);
    setQuestion({
      title: 'Restore this backup?',
      lines,
      choices: [{ label: count > 0 ? `Restore ${countTrips(count)}` : 'Restore the running trip', onChoose: () => void restore(file) }]
    });
  };

  const restore = async (file: BackupFile) => {
    const restored: Trip[] = [];
    for (const trip of file.trips) restored.push(await storeFilePhotos(trip));
    const running = file.activeTrip && await storeFilePhotos(file.activeTrip);
    if (!saveChange(now => restoreFrom(now, { ...file, trips: restored, activeTrip: running }), 'before')) return;
    if (file.settings) {
      const cars = vehicles;
      restoreSettings(file.settings);
      setVehicles(restoredCars => Array.from(new Set([...restoredCars, ...cars])).sort());
    }
    setIsSettingsOpen(false);
    showNotification(file.settings ? "Full archive restored successfully" : "Trips restored successfully", 'success');
  };

  const handleRestoreSnapshot = async (backup: Backup, isExternal: boolean) => {
    if (!isExternal) {
      askToRestore({ trips: snapshotTrips(backup, distanceUnit), activeTrip: null, unit: distanceUnit, unreadable: 0 });
      return;
    }
    const file = readBackupFile(await loadBackupFile(backup.id) ?? '');
    if (file) askToRestore(file);
    else showNotification("Failed to load external file", 'error');
  };

  const handleDownloadSnapshot = async (backup: Backup, isExternal: boolean) => {
    const text = isExternal ? await loadBackupFile(backup.id) : snapshotFile(backup.data, backup.unit ?? distanceUnit);
    if (!text) {
      showNotification("Failed to load external file", 'error');
      return;
    }
    downloadFile(new Blob([text], { type: 'application/json' }), `easylog-snapshot-${localDay(new Date(backup.timestamp))}.json`);
  };
  
  const handleRestoreFile = async (file: File) => {
      const backup = readBackupFile(await file.text());
      if (backup) askToRestore(backup);
      else alert("Invalid backup file format.");
  };

  const handleDistanceUnitChange = (unit: DistanceUnit) => {
    if (unit === distanceUnit) return;
    if (trips.length === 0 && !activeTrip) {
      // Snapshots can still hold trips, and those keep the unit of their numbers
      logbook.change(now => switchUnit(now, unit, true));
      return;
    }
    const change = (convert: boolean) => {
      if (saveChange(now => switchUnit(now, unit, convert), convert ? 'before' : 'after')) {
        showNotification(`Distances are in ${unitName(unit)} now.`);
      }
    };
    setQuestion({
      title: `Switch to ${unitName(unit)}?`,
      lines: [
        `Your logbook has ${countTrips(trips.length)}${activeTrip ? ' and a running one' : ''} with distances and odometer readings.`,
        `Convert the numbers if they are in ${unitName(distanceUnit)}. Keep them if they are in ${unitName(unit)} already.`
      ],
      choices: [
        { label: `Convert the numbers to ${unitName(unit)}`, onChoose: () => change(true) },
        { label: 'Keep the numbers, change only the label', onChoose: () => change(false) }
      ]
    });
  };

  const handleDisconnectFolder = async () => {
    await disconnectDirectory();
    setHasExternalStorage(false);
    setConnectedFolder(null);
    setExternalBackups([]);
    setBackupPermissionNeeded(false);
    showNotification("Disconnected from backup folder", "success");
  };

  // Sync any trips completed in background while device was locked/in-pocket
  const syncCompletedNativeTrips = () => {
    const bridge = (window as any).AndroidBridge;
    if (typeof bridge?.getCompletedNativeTrips !== 'function') return;
    // Android lists a drive before the app has ended its own trip of it. The app's trip goes first.
    if (isDisconnectPendingRef.current || isEndingTripRef.current || (showGpsEnd && activeTrip)) return;
    try {
      const raw = bridge.getCompletedNativeTrips();
      const drives = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!Array.isArray(drives)) return;

      let added: Trip[] = [];
      const isSaved = saveChange(now => {
        const result = addNativeDrives(now, drives, {
          vehicle: bluetoothConfig.vehicleReg || vehicles[0] || 'MY-CAR',
          tripType: bluetoothConfig.defaultTripType || 'work'
        });
        added = result.added;
        return { trips: result.trips, activeTrip: result.activeTrip };
      });
      // Without room in the browser, the drives stay on Android's list
      if (!isSaved || drives.length === 0) return;
      bridge.clearCompletedNativeTrips?.();
      added.forEach(trip => {
        showNotification(`🚗 Synced background trip: ${trip.distance} ${distanceUnit} logged for ${trip.registrationNumber}!`, 'success');
      });
    } catch (e) {
      console.warn('Error syncing native trips', e);
    }
  };

  // Timers, links, notifications and the Android app act long after the render that set them up.
  // Through this reference they always run the newest version of a handler, with the newest values.
  const handlers = {
    startBluetoothTrip: handleStartBluetoothTrip,
    endBluetoothTrip: handleEndBluetoothTrip,
    finalizeBluetoothTrip: executeFinalizeBluetoothTrip,
    togglePassengerMode: handlePassengerModeToggle,
    syncNativeTrips: syncCompletedNativeTrips,
    openCalibration
  };
  const latest = useRef(handlers);
  latest.current = handlers;

  // URL Deep Link & Native Android Play Store Car Bluetooth Bridge
  useEffect(() => {
    if (typeof window === 'undefined') return;

    // 1. Process URL actions (e.g. from notifications or deep links)
    if (!hasProcessedUrlAction.current) {
      const params = new URLSearchParams(window.location.search);
      const action = params.get('action');
      const vehicleParam = params.get('vehicle');

      if (action === 'start_trip' || action === 'bluetooth_start') {
        hasProcessedUrlAction.current = true;
        window.history.replaceState({}, document.title, window.location.pathname);
        setTimeout(() => {
          latest.current.startBluetoothTrip(vehicleParam || undefined);
        }, 500);
      } else if (action === 'end_trip' || action === 'bluetooth_end') {
        hasProcessedUrlAction.current = true;
        window.history.replaceState({}, document.title, window.location.pathname);
        setTimeout(() => {
          latest.current.endBluetoothTrip();
        }, 500);
      } else if (action === 'verify_trips') {
        hasProcessedUrlAction.current = true;
        window.history.replaceState({}, document.title, window.location.pathname);
        setTimeout(() => {
          setIsVerificationModalOpen(true);
        }, 500);
      }
    }

    // 1b. Listen for custom events from notifications and deep links
    const handleOpenVerification = () => {
      setIsVerificationModalOpen(true);
    };

    const handleOpenCalibrationEvent = (event: any) => {
      latest.current.openCalibration(event?.detail?.vehicleReg);
    };

    window.addEventListener('open-verification-queue', handleOpenVerification);
    window.addEventListener('open-calibration-dialog', handleOpenCalibrationEvent);

    // 2. Native Android Play Store Bridge (Zero-Tasker Direct Bluetooth Broadcast)
    const handleNativeConnect = (event: any) => {
      const vehicle = event?.detail?.vehicle;
      const device = event?.detail?.device;
      const macAddress = event?.detail?.macAddress;
      latest.current.startBluetoothTrip(vehicle, device, macAddress);
    };

    const handleNativeDisconnect = () => {
      latest.current.endBluetoothTrip();
    };

    window.addEventListener('android_bluetooth_connected', handleNativeConnect);
    window.addEventListener('android_bluetooth_disconnected', handleNativeDisconnect);

    // Direct interface for Native Android WebView JavascriptInterface
    (window as any).EasyLogNative = {
      isNative: true,
      onBluetoothConnected: (device?: string, vehicle?: string, macAddress?: string) => {
        latest.current.startBluetoothTrip(vehicle, device, macAddress);
      },
      onBluetoothDisconnected: () => {
        latest.current.endBluetoothTrip();
      },
      setPassengerMode: (enabled: boolean) => {
        latest.current.togglePassengerMode(enabled);
      },
      isTripActive: () => !!logbook.get().activeTrip,
      syncCompletedNativeTrips: () => latest.current.syncNativeTrips()
    };

    const syncNativeTrips = () => latest.current.syncNativeTrips();
    window.addEventListener('focus', syncNativeTrips);

    return () => {
      window.removeEventListener('focus', syncNativeTrips);
      window.removeEventListener('open-verification-queue', handleOpenVerification);
      window.removeEventListener('open-calibration-dialog', handleOpenCalibrationEvent);
      window.removeEventListener('android_bluetooth_connected', handleNativeConnect);
      window.removeEventListener('android_bluetooth_disconnected', handleNativeDisconnect);
    };
  }, []);

  useEffect(() => {
    latest.current.syncNativeTrips();
  }, [trips, activeTrip, showGpsEnd]);

  // Sync current preferences to native Android shared preferences if running in native app
  useEffect(() => {
    syncWithNativeAndroidBridge(bluetoothConfig, passengerMode);
  }, [bluetoothConfig, passengerMode]);

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 pb-20 font-sans">
      
      {/* Notification Toast */}
      {notification && (
        <div className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] px-4 py-3 rounded-xl shadow-lg flex items-center animate-fade-in-up ${
           notification.type === 'success' ? 'bg-gray-900 text-white' : 'bg-red-600 text-white'
        }`}>
           {notification.type === 'success' ? <CheckCircle2 size={18} className="mr-2 text-green-400" /> : <AlertCircle size={18} className="mr-2" />}
           <span className="text-sm font-medium">{notification.message}</span>
        </div>
      )}

      {/* Header */}
      <header className="bg-white shadow-sm sticky top-0 z-20 safe-area-top">
        <div className="max-w-md mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <div className="bg-indigo-600 p-2 rounded-lg text-white shadow-md shadow-indigo-200">
              <CarFront size={20} />
            </div>
            <div>
               <h1 className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-600 to-purple-600">
                EasyLog
              </h1>
              <div className="text-[10px] text-gray-400 font-medium leading-none">Smart Mileage Tracker</div>
            </div>
          </div>
          <div className="flex items-center space-x-1.5">
            <button
              onClick={() => openCalibration()}
              className={`p-2 rounded-full transition relative ${
                overdueVehicles.length > 0
                  ? 'text-amber-700 bg-amber-100 hover:bg-amber-200 animate-pulse'
                  : 'text-gray-500 hover:text-amber-700 hover:bg-amber-50'
              }`}
              title={
                overdueVehicles.length > 0
                  ? `ATO Monthly Calibration Due for ${overdueVehicles[0].vehicleReg}`
                  : 'ATO Odometer Calibration & Cluster Alignment'
              }
            >
              <Gauge size={20} />
              {overdueVehicles.length > 0 && (
                <span className="absolute -top-1 -right-1 bg-amber-600 text-white text-[9px] font-bold h-4 w-4 rounded-full flex items-center justify-center shadow-xs">
                  !
                </span>
              )}
            </button>
            {unverifiedTrips.length > 0 && (
              <button 
                  onClick={() => setIsVerificationModalOpen(true)}
                  className="p-2 text-amber-600 bg-amber-50 hover:bg-amber-100 rounded-full transition relative"
                  title={`${unverifiedTrips.length} trip(s) require verification`}
              >
                  <FileCheck size={20} />
                  <span className="absolute -top-1 -right-1 bg-amber-500 text-white text-[10px] font-bold h-4 w-4 rounded-full flex items-center justify-center shadow-xs animate-pulse">
                    {unverifiedTrips.length}
                  </span>
              </button>
            )}
            <button 
                onClick={() => openSettings('guide')}
                className="p-2 text-gray-500 hover:text-indigo-600 hover:bg-gray-100 rounded-full transition"
                title="User Guide & Help"
            >
                <BookOpen size={20} />
            </button>
            {backupPermissionNeeded && (
                <button 
                   onClick={() => openSettings('data')}
                   className="p-2 text-orange-500 bg-orange-50 hover:bg-orange-100 rounded-full transition animate-pulse"
                   title="Backup Paused - Reconnect"
                >
                   <HardDrive size={20} />
                </button>
            )}
            <button 
                onClick={() => openSettings('setup')}
                className="p-2 text-gray-500 hover:text-indigo-600 hover:bg-gray-100 rounded-full transition"
                title="Settings"
            >
                <SettingsIcon size={20} />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-md mx-auto px-4 py-6 space-y-6">
        
        {/* The last change did not fit into the browser */}
        {isFull && (
          <div role="alert" className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-start space-x-3 text-red-900">
            <AlertTriangle size={20} className="text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-2">
              <div className="font-bold text-sm leading-tight">This browser has no room left</div>
              <p className="text-xs leading-snug">
                The last change is not saved. Export your logbook first. Then archive and reset it to make room.
              </p>
              <button
                type="button"
                onClick={() => openSettings('data')}
                className="px-3 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-xl transition"
              >
                Open the backup settings
              </button>
            </div>
          </div>
        )}

        {/* Persistent Monthly Odometer Calibration Reminder Banner */}
        {!isCalibrationBannerDismissed && overdueVehicles.length > 0 && (
          <CalibrationReminderBanner
            overdueVehicles={overdueVehicles}
            onOpenCalibration={(v) => openCalibration(v)}
            onDismiss={() => setIsCalibrationBannerDismissed(true)}
          />
        )}

        {/* Verification Required Banner Notification */}
        {unverifiedTrips.length > 0 && (
          <div 
            onClick={() => setIsVerificationModalOpen(true)}
            className="bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 rounded-2xl p-4 text-white shadow-md shadow-amber-500/20 border border-amber-400/30 flex flex-wrap items-start justify-between gap-3 cursor-pointer hover:shadow-lg transition-all transform hover:-translate-y-0.5 group animate-fade-in"
          >
            <div className="flex items-start space-x-3 flex-1 basis-36">
              <div className="p-2 bg-white/20 backdrop-blur-md rounded-xl shrink-0 mt-0.5 group-hover:scale-105 transition-transform">
                <FileCheck size={20} className="text-white" />
              </div>
              <div className="space-y-1">
                <div className="font-bold text-sm leading-tight flex items-center gap-1.5">
                  <span>You have {unverifiedTrips.length} trip{unverifiedTrips.length === 1 ? '' : 's'} logged that require verification.</span>
                </div>
                <p className="text-xs text-amber-100 leading-snug">
                  Take a minute to check personal/business classification and trip reasons before committing to your final logbook.
                </p>
                <div className="text-[10px] text-amber-200 font-medium flex items-center pt-0.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-200 mr-1.5 animate-ping"></span>
                  <span>Included in summary total for live calculations</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsVerificationModalOpen(true);
              }}
              className="px-3 py-2 bg-white hover:bg-amber-50 text-amber-900 font-bold text-xs rounded-xl shadow-xs transition shrink-0 flex items-center space-x-1 whitespace-nowrap active:scale-95 self-center"
            >
              <span>Review & Commit ({unverifiedTrips.length})</span>
              <ArrowRight size={13} />
            </button>
          </div>
        )}
        
        {/* Active Trip Card */}
        <section>
          {activeTrip ? (
             activeTrip.trackingMode === 'gps' ? (
               <GpsDriveHud
                 trip={activeTrip}
                 currentSpeed={currentGpsSpeed}
                 trackedDistance={activeTrip.distance || 0}
                 durationSeconds={gpsDurationSeconds}
                 currentLocation={currentGpsLocation}
                 gpsAccuracy={gpsAccuracy}
                 isWakeLockActive={isWakeLockActive}
                 distanceUnit={distanceUnit}
                 isStationary={isStationary}
                 onEndTrip={handleGpsEndTrigger}
                 onAbortTrip={() => handleAbortTrip()}
                 onOpenMap={() => handleOpenTripMap(activeTrip)}
               />
             ) : (
               <div className="relative bg-white rounded-2xl shadow-lg border-l-4 border-indigo-500 overflow-hidden transform transition-all hover:shadow-xl">
                 <button 
                    onClick={handleAbortTrip}
                    className="absolute top-2 right-2 p-2 text-gray-300 hover:text-red-500 transition-colors z-10"
                    title="Discard Trip"
                 >
                    <X size={20} />
                 </button>
                 <div className="p-6">
                   <div className="flex justify-between items-start mb-4">
                     <div>
                       <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 animate-pulse">
                         ● Trip in Progress
                       </span>
                       <h2 className="text-xl font-bold text-gray-900 mt-2">
                         Current Trip
                       </h2>
                       <div className="flex flex-wrap gap-2 mt-2">
                         {activeTrip.tripType && (
                            <div className={`flex items-center text-xs font-semibold px-2 py-1 rounded-md ${
                                activeTrip.tripType === 'personal' ? 'bg-green-50 text-green-700' : 'bg-indigo-50 text-indigo-700'
                            }`}>
                               {activeTrip.tripType === 'personal' ? <User size={12} className="mr-1"/> : <Briefcase size={12} className="mr-1"/>}
                               {activeTrip.tripType === 'personal' ? 'Personal' : 'Work'}
                            </div>
                         )}
                         {activeTrip.registrationNumber && (
                           <div className="text-xs font-mono text-gray-600 bg-gray-100 px-2 py-1 rounded border border-gray-200">
                             {activeTrip.registrationNumber}
                           </div>
                         )}
                       </div>
                       {activeTrip.clientName && (
                          <div className="flex items-center mt-2 text-sm text-gray-600">
                             <Briefcase size={14} className="mr-1.5 text-gray-400" />
                             {activeTrip.clientName}
                          </div>
                       )}
                     </div>
                     <div className="text-right mt-6">
                        <div className="text-xs text-gray-400 uppercase tracking-wide">Started at</div>
                        <div className="text-xl font-mono font-bold text-gray-800">
                          {formatDistance(activeTrip.start.value)} {distanceUnit}
                        </div>
                        {!activeTrip.start.imageUrl && (
                            <div className="text-[10px] text-gray-400 mt-1 font-medium bg-gray-100 px-1 rounded inline-block">
                                Entered Manually
                            </div>
                        )}
                     </div>
                   </div>
                   
                   <div className="mt-6 flex gap-3">
                      <button
                        onClick={handleEndTripClick}
                        className="flex-1 bg-red-50 text-red-600 hover:bg-red-100 py-3 rounded-xl font-semibold flex items-center justify-center transition"
                      >
                        <Square size={18} className="mr-2" />
                        End Trip
                      </button>
                   </div>
                 </div>
               </div>
             )
          ) : (
             <div className="space-y-3">
               {/* Quick Mode Switcher */}
               <div className="flex items-center justify-between px-1">
                 <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">
                   Tracking Mode
                 </span>
                 <div className="flex bg-gray-200/80 p-0.5 rounded-xl text-xs font-semibold">
                   <button
                     type="button"
                     onClick={() => setTrackingMode('gps')}
                     className={`px-3 py-1.5 rounded-lg flex items-center transition-all ${
                       trackingMode === 'gps'
                         ? 'bg-white text-emerald-700 shadow-sm'
                         : 'text-gray-500 hover:text-gray-800'
                     }`}
                   >
                     <Navigation size={12} className="mr-1.5 text-emerald-600" />
                     Automatic GPS
                   </button>
                   <button
                     type="button"
                     onClick={() => setTrackingMode('camera')}
                     className={`px-3 py-1.5 rounded-lg flex items-center transition-all ${
                       trackingMode === 'camera'
                         ? 'bg-white text-indigo-700 shadow-sm'
                         : 'text-gray-500 hover:text-gray-800'
                     }`}
                   >
                     <Camera size={12} className="mr-1.5 text-indigo-600" />
                     Camera Only
                   </button>
                 </div>
               </div>

               {/* Passenger Mode Alert Banner (if active) */}
               {passengerMode && (
                 <div className="bg-amber-500/15 border border-amber-500/40 rounded-2xl p-3.5 flex items-center justify-between text-xs text-amber-900 animate-fade-in shadow-xs">
                   <div className="flex items-center space-x-2.5">
                     <div className="p-1.5 bg-amber-500 text-white rounded-lg shrink-0">
                       <UserX size={16} />
                     </div>
                     <div>
                       <div className="font-bold text-amber-950">Passenger Mode Active</div>
                       <div className="text-[11px] text-amber-800">Auto-tracking paused (travelling as a passenger)</div>
                     </div>
                   </div>
                   <button
                     type="button"
                     onClick={() => handlePassengerModeToggle(false)}
                     className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white font-semibold text-[11px] rounded-lg transition shrink-0"
                   >
                     Turn Off
                   </button>
                 </div>
               )}

               {/* Car Bluetooth & Zero-Passenger Tracking Card */}
               <div className="bg-gradient-to-r from-blue-50/80 to-indigo-50/60 border border-blue-200/70 rounded-2xl p-3 flex items-center justify-between shadow-xs">
                 <button
                   type="button"
                   onClick={() => setIsBluetoothModalOpen(true)}
                   className="flex items-center space-x-2.5 text-left group overflow-hidden pr-2"
                 >
                   <div className="p-2 bg-blue-600 text-white rounded-xl shadow-xs group-hover:scale-105 transition-transform shrink-0">
                     <Bluetooth size={16} />
                   </div>
                   <div className="overflow-hidden">
                     <div className="text-xs font-bold text-gray-900 flex items-center space-x-1.5">
                       <span className="truncate">Car Bluetooth Auto-Start</span>
                       <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 shrink-0">
                         {bluetoothConfig.deviceName ? bluetoothConfig.deviceName : 'Setup'}
                       </span>
                     </div>
                     <p className="text-[10px] text-gray-500 truncate">
                       {bluetoothConfig.deviceName
                         ? `Tracks only in your car (${bluetoothConfig.vehicleReg || 'All'}) • Passenger rides ignored`
                         : 'Only track in your car • Ignores passenger rides'}
                     </p>
                   </div>
                 </button>

                 <div className="flex items-center space-x-1 shrink-0">
                   <button
                     type="button"
                     onClick={() => handlePassengerModeToggle(!passengerMode)}
                     className={`px-2 py-1.5 rounded-lg border text-[10px] font-semibold flex items-center transition ${
                       passengerMode
                         ? 'bg-amber-100 border-amber-300 text-amber-800 shadow-xs'
                         : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                     }`}
                     title="Toggle Passenger Mode (disables tracking while in friends' cars or buses)"
                   >
                     <UserX size={12} className="mr-1" />
                     Passenger
                   </button>
                   <button
                     type="button"
                     onClick={() => setIsBluetoothModalOpen(true)}
                     className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-white rounded-lg transition"
                     title="Configure Car Bluetooth & Routines"
                   >
                     <SettingsIcon size={14} />
                   </button>
                 </div>
               </div>

               {trackingMode === 'gps' ? (
                 <button
                   onClick={handleStartTripClick}
                   className="w-full bg-white rounded-2xl shadow-sm border-2 border-dashed border-emerald-300 p-8 flex flex-col items-center justify-center hover:border-emerald-500 hover:bg-emerald-50/40 transition group"
                 >
                   <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mb-4 group-hover:scale-110 transition-transform shadow-sm">
                     <Navigation size={32} />
                   </div>
                   <span className="text-lg font-bold text-gray-800">Start GPS Trip</span>
                   <span className="text-sm text-gray-500 mt-1">Automatic live distance tracking</span>
                 </button>
               ) : (
                 <button
                   onClick={handleStartTripClick}
                   className="w-full bg-white rounded-2xl shadow-sm border-2 border-dashed border-indigo-200 p-8 flex flex-col items-center justify-center hover:border-indigo-400 hover:bg-indigo-50 transition group"
                 >
                   <div className="w-16 h-16 bg-indigo-100 text-indigo-600 rounded-full flex items-center justify-center mb-4 group-hover:scale-110 transition-transform shadow-sm">
                     <Play size={32} className="ml-1" />
                   </div>
                   <span className="text-lg font-bold text-gray-800">Start New Trip</span>
                   <span className="text-sm text-gray-500 mt-1">Tap to scan odometer</span>
                 </button>
               )}
             </div>
          )}
        </section>

        {/* History List */}
        <TripHistory 
          trips={history} 
          isSample={showSamples}
          activeTrip={activeTrip}
          onExport={handleExport}
          onEdit={handleEditTrip}
          onAddManual={handleAddManual}
          filterType={filterType}
          onFilterTypeChange={setFilterType}
          startDate={startDate}
          onStartDateChange={setStartDate}
          endDate={endDate}
          onEndDateChange={setEndDate}
          vehicles={vehicles}
          filterRego={filterRego}
          onFilterRegoChange={setFilterRego}
          distanceUnit={distanceUnit}
          onViewMap={handleOpenTripMap}
          onViewAllMap={handleOpenAllTripsMap}
          onOpenVerificationQueue={showSamples ? undefined : () => setIsVerificationModalOpen(true)}
          onUpdateTrips={updateTrips}
          showNotification={showNotification}
        />

        {/* Footer info & guide access */}
        <footer className="pt-2 pb-6 text-center text-xs text-gray-400 space-y-2">
          <div className="flex items-center justify-center space-x-3">
            <button
              onClick={() => openSettings('guide')}
              className="hover:text-indigo-600 font-medium transition flex items-center"
            >
              <BookOpen size={12} className="mr-1" />
              User Guide
            </button>
            <span>•</span>
            <button
              onClick={() => openSettings('automation')}
              className="hover:text-indigo-600 font-medium transition flex items-center"
            >
              <Zap size={12} className="mr-1 text-amber-500" />
              GPS & BT Automation
            </button>
            <span>•</span>
            <button
              onClick={() => openSettings('about')}
              className="hover:text-indigo-600 font-medium transition flex items-center"
            >
              <Info size={12} className="mr-1" />
              v{APP_VERSION}
            </button>
          </div>
          <p className="text-[10px] text-gray-400">
            EasyLog • Your logbook is stored on this device
          </p>
        </footer>

      </main>

      {/* Missed Trip Alert Modal */}
      <MissedTripAlert 
        isOpen={showMissedTripAlert}
        onClose={() => {
           setShowMissedTripAlert(false);
           setPendingStartTrip(null);
        }}
        onAddMissed={handleAddMissedTrip}
        onIgnore={handleIgnoreMissedTrip}
        data={missedTripData}
        distanceUnit={distanceUnit}
      />

      {/* Success / Chain Trip Modal */}
      {showSuccessModal && (
        <div className="fixed inset-0 bg-black/60 z-[70] flex items-center justify-center p-4 backdrop-blur-sm animate-fade-in">
           <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden p-6 space-y-5">
              <div className="flex items-center justify-center text-green-600 mb-2">
                 <div className="bg-green-100 p-3 rounded-full">
                    <CheckCircle2 size={32} />
                 </div>
              </div>
              <div className="text-center">
                 <h3 className="text-xl font-bold text-gray-800">Trip Saved!</h3>
                 <p className="text-gray-500 text-sm mt-1">Your trip has been logged successfully.</p>
              </div>
              
              <div className="space-y-3 pt-2">
                 <button 
                   onClick={handleChainTrip}
                   className="w-full py-3 bg-indigo-600 text-white font-bold rounded-xl shadow-lg shadow-indigo-200 hover:bg-indigo-700 transition flex items-center justify-center"
                 >
                   <CornerDownRight size={18} className="mr-2" />
                   Start Next Trip
                 </button>
                 <button 
                   onClick={() => setShowSuccessModal(false)}
                   className="w-full py-3 bg-white border border-gray-200 text-gray-700 font-semibold rounded-xl hover:bg-gray-50 transition"
                 >
                   Done
                 </button>
              </div>
           </div>
        </div>
      )}

      {/* GPS Start Modal */}
      {showGpsStart && (
        <GpsStartModal
          isOpen={showGpsStart}
          onClose={() => setShowGpsStart(false)}
          onStartGpsTrip={handleStartGpsTrip}
          vehicles={vehicles}
          onAddVehicle={updateVehiclesList}
          lastKnownOdoForVehicle={getLastKnownOdoForVehicle}
          distanceUnit={distanceUnit}
        />
      )}

      {/* GPS End Modal */}
      {showGpsEnd && activeTrip && (
        <GpsEndModal
          isOpen={showGpsEnd}
          trip={activeTrip}
          trackedDistance={activeTrip.distance || 0}
          durationSeconds={gpsDurationSeconds}
          endLocation={currentGpsLocation}
          distanceUnit={distanceUnit}
          allTrips={trips}
          onSave={handleSaveGpsTrip}
          onCancel={() => setShowGpsEnd(false)}
        />
      )}

      {/* Scanner Modal */}
      {showScanner && (
        <OdometerScanner 
          mode={scannerMode}
          onScanComplete={handleScanComplete}
          onCancel={handleCancelScan}
          initialData={scannerMode === 'end' ? activeTrip : null}
          vehicles={vehicles}
          onAddVehicle={updateVehiclesList}
          distanceUnit={distanceUnit}
          prefilledValue={prefilledStartValue}
        />
      )}

      {/* Manual Editor Modal */}
      <TripEditor
        isOpen={isEditorOpen}
        onClose={handleEditorClose}
        onSave={handleSaveTrip}
        onDelete={handleDeleteTrip}
        initialTrip={editingTrip}
        vehicles={vehicles}
        distanceUnit={distanceUnit}
        allTrips={trips}
      />
      
      {/* Settings Modal */}
      <SettingsModal 
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        initialTab={settingsTab}
        backups={backups}
        externalBackups={externalBackups}
        hasExternalStorage={hasExternalStorage}
        connectedFolderName={connectedFolder}
        onConnectFolder={handleConnectFolder}
        onRefreshExternal={() => listExternalBackups().then(setExternalBackups)}
        onRestoreSnapshot={handleRestoreSnapshot}
        onDownloadSnapshot={handleDownloadSnapshot}
        onRestoreFile={handleRestoreFile}
        hasTrips={trips.length > 0 || !!activeTrip}
        onExportLogbook={handleExportLogbook}
        onArchiveAndReset={handleArchiveAndReset}
        vehicles={vehicles}
        onAddVehicle={updateVehiclesList}
        onDeleteVehicle={handleDeleteVehicle}
        onEditVehicle={handleEditVehicle}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={handleDistanceUnitChange}
        onDisconnectFolder={handleDisconnectFolder}
        trackingMode={trackingMode}
        onTrackingModeChange={setTrackingMode}
        keepScreenAwake={keepScreenAwake}
        onKeepScreenAwakeChange={setKeepScreenAwake}
        highAccuracy={highAccuracy}
        onHighAccuracyChange={setHighAccuracy}
        bluetoothConfig={bluetoothConfig}
        onOpenBluetoothSetup={() => {
          setIsSettingsOpen(false);
          setIsBluetoothModalOpen(true);
        }}
        passengerMode={passengerMode}
        onPassengerModeToggle={handlePassengerModeToggle}
        isTripActive={!!activeTrip}
        onSimulateConnect={() => handleStartBluetoothTrip()}
        onSimulateDisconnect={() => handleEndBluetoothTrip()}
        onOpenCalibration={(v) => openCalibration(v)}
        showNotification={showNotification}
      />

      {/* Car Bluetooth Automation & Zero Passenger Tracking Modal */}
      {isBluetoothModalOpen && (
        <BluetoothSetupModal
          isOpen={isBluetoothModalOpen}
          onClose={() => setIsBluetoothModalOpen(false)}
          config={bluetoothConfig}
          onSaveConfig={(newConfig) => {
            saveBluetoothConfig(newConfig);
            settingsChanged();
            if (newConfig.vehicleReg || (newConfig.vehicleMappings && newConfig.vehicleMappings.length > 0)) {
              saveSetting(STORAGE_KEY_CAR_SETUP, 'true');
            }
          }}
          vehicles={vehicles}
          onAddVehicle={updateVehiclesList}
          isTripActive={!!activeTrip}
          onSimulateConnect={(v, d, mac) => handleStartBluetoothTrip(v, d, mac)}
          onSimulateDisconnect={() => handleEndBluetoothTrip()}
          showNotification={showNotification}
        />
      )}

      {/* Interactive Trip Map & Route Viewer */}
      {isMapModalOpen && (
        <TripMapModal
          isOpen={isMapModalOpen}
          onClose={() => setIsMapModalOpen(false)}
          trip={[activeTrip, ...history].find(trip => trip?.id === selectedMapTripId) || activeTrip || history[0] || null}
          allTrips={history}
          distanceUnit={distanceUnit}
          onUpdateTrips={updateTrips}
          showNotification={showNotification}
        />
      )}

      {/* Trip Verification Review Queue Modal */}
      {isVerificationModalOpen && (
        <TripVerificationModal
          isOpen={isVerificationModalOpen}
          onClose={() => setIsVerificationModalOpen(false)}
          unverifiedTrips={unverifiedTrips}
          vehicles={vehicles}
          distanceUnit={distanceUnit}
          onUpdateTrips={updateTrips}
          onDeleteTrip={handleDeleteTrip}
          onViewMap={handleOpenTripMap}
          onOpenFullEditor={(trip) => {
            setIsVerificationModalOpen(false);
            handleEditTrip(trip);
          }}
          showNotification={showNotification}
        />
      )}

      {/* ATO Monthly Odometer Calibration Modal */}
      {isCalibrationOpen && (
        <OdometerCalibrationModal
          isOpen={isCalibrationOpen}
          onClose={() => setIsCalibrationOpen(false)}
          vehicles={vehicles}
          selectedVehicle={calibrationTargetVehicle}
          history={trips}
          onSaveCalibrationTrip={(calibTrip) => {
            setIsCalibrationBannerDismissed(false);
            return addTrip(calibTrip);
          }}
          lastKnownOdoForVehicle={getLastKnownOdoForVehicle}
          distanceUnit={distanceUnit}
          showNotification={showNotification}
        />
      )}

      {question && <ConfirmDialog question={question} onClose={() => setQuestion(null)} />}

      <OfflineIndicator />
    </div>
  );
}