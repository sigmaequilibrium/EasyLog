import React, { useState, useEffect, useRef, useMemo, useSyncExternalStore } from 'react';
import { Trip, OdometerReading, Backup, LocationPoint, BluetoothConfig, TripStop } from './types';
import { TripHistory } from './components/TripHistory';
import { OdometerScanner } from './components/OdometerScanner';
import { TripEditor } from './components/TripEditor';
import { SettingsModal, SettingsTab } from './components/SettingsModal';
import { MissedTripAlert } from './components/MissedTripAlert';
import { OfflineIndicator } from './components/OfflineIndicator';
import { GpsStartModal, GpsTripStart } from './components/GpsStartModal';
import { GpsDriveHud } from './components/GpsDriveHud';
import { GpsEndModal } from './components/GpsEndModal';
import { BluetoothSetupModal } from './components/BluetoothSetupModal';
import { TripMapModal } from './components/TripMapModal';
import { TripVerificationModal } from './components/TripVerificationModal';
import { OdometerCalibrationModal } from './components/OdometerCalibrationModal';
import { CalibrationReminderBanner } from './components/CalibrationReminderBanner';
import { ConfirmDialog, Question } from './components/ConfirmDialog';
import { keepScreenOn, MAX_PLACE_ACCURACY, reverseGeocode, playTripStartTone, playTripEndTone, triggerHaptic, startBackgroundGpsKeepAlive, stopBackgroundGpsKeepAlive } from './services/gpsService';
import { getStoredBluetoothConfig, saveBluetoothConfig, STORAGE_KEY_PASSENGER_MODE, syncWithNativeAndroidBridge, getTripTypeForVehicle, getVehicleForBluetoothDevice, STORAGE_KEY_BT_CONFIG, renameBluetoothVehicle } from './services/bluetoothService';
import { getVehicleCalibrationStatus, getOverdueVehicles, renameCalibratedVehicle } from './services/odometerCalibrationService';
import { closeTripStartedNotification, openFromNotification, sendCalibrationReminderNotification, sendTripEndedNotification, sendTripStartedNotification, sendTripVerificationNotification } from './services/pushNotificationService';
import { classifyTrip, evaluateTripPurpose, getStoredHomeWorkConfig } from './services/locationConfigService';
import { CarFront, Play, Square, Briefcase, Settings as SettingsIcon, X, CheckCircle2, User, ExternalLink, AlertCircle, AlertTriangle, Zap, ArrowRight, CornerDownRight, HardDrive, Navigation, Camera, Bluetooth, Shield, UserX, Radio, Map, BookOpen, Info, FileCheck, Clock, Gauge } from 'lucide-react';
import { saveSnapshotToFolder, checkDirectoryConnection, listExternalBackups, loadBackupFile, connectDirectory, getConnectedFolderName, disconnectDirectory } from './services/storageService';
import { applyEdit, discardRunningTrip, lastOdometer, lastTrip, lightTrips, logbook, LogbookChange, LogbookData, movePhotosOut, snapshotTrips, startTrip, switchUnit, updateRunningTrip } from './services/logbook';
import { readSettings, restoreSettings, saveSetting, settingsChanged, useStoredSetting } from './services/settings';
import { BackupFile, readBackupFile, restoreFrom, snapshotFile, storeFilePhotos, writeBackupFile } from './services/backupFile';
import { addNativeDrives, isNextTripNow } from './services/nativeTrips';
import { NO_FIXES, RecentFixes } from './services/driveDistance';
import { finishTrip, fixFrom, goOn, isExactPlace, isFalseStart, lastPlaceOf, nextPlace, recordAndroidDistance, recordFix, startByHand, stopNow, takeOverCarTrip, withCarGone, withoutRecording } from './services/liveTrip';
import { clearPhotos } from './services/photoStore';
import { fillMissingAddresses, findAddresses, findMissingAddresses, isMissingAddress } from './services/tripLocations';
import { buildCsv } from './services/csvExport';
import { financialYearStart, isInPeriod, localDay } from './services/dates';
import { downloadFile } from './services/download';
import { ROUTE_TOLERANCE, simplifyRoute } from './services/route';
import { DistanceUnit, formatDistance, fromKm, roundDistance } from './services/units';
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

/**
 * What the Android app's own recording has counted. It runs only while the car is connected, and afterwards the number
 * of the last drive stays. So the number counts only during a recording, or right at the end of one.
 */
const androidDistanceKm = (hasJustEnded = false): number | null => {
  const bridge = (window as any).AndroidBridge;
  try {
    if (!hasJustEnded && !bridge?.isTripActive?.()) return null;
    const km = bridge?.getTrackedDistanceKm?.();
    return typeof km === 'number' && km >= 0 ? km : null;
  } catch (e) {
    return null;
  }
};

/** Takes over the distance that Android has counted. When a trip ends, its recording can have stopped a moment before. */
const takeOverAndroidDistance = (tripId: string, isEnding = false) => {
  updateRunningTrip(tripId, trip => {
    const km = androidDistanceKm(isEnding && !!trip.recording?.android?.km);
    return km === null ? trip : recordAndroidDistance(trip, km, logbook.get().unit);
  });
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
  // The trip that the driver is ending in the review dialog, and where it stopped. The dialog belongs to this trip only.
  const [endingTrip, setEndingTrip] = useState<{ id: string; stop: TripStop } | null>(null);
  const showGpsEnd = !!activeTrip && endingTrip?.id === activeTrip.id;
  const reviewedTripRef = useRef<Trip | null>(null); // the trip as the dialog shows it, with what the driver has entered
  const [currentGpsSpeed, setCurrentGpsSpeed] = useState<number>(0);
  const [gpsDurationSeconds, setGpsDurationSeconds] = useState<number>(0);
  const [currentGpsLocation, setCurrentGpsLocation] = useState<LocationPoint | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [isStationary, setIsStationary] = useState<boolean>(false);
  const recentFixes = useRef<RecentFixes>(NO_FIXES); // what the counting of the distance remembers of the drive
  const [isWakeLockActive, setIsWakeLockActive] = useState<boolean>(false);

  // Bluetooth & Passenger Protection State
  const [isBluetoothModalOpen, setIsBluetoothModalOpen] = useState<boolean>(false);
  const [bluetoothConfig] = useStoredSetting<BluetoothConfig>(STORAGE_KEY_BT_CONFIG, getStoredBluetoothConfig);
  const [passengerMode, setPassengerMode] = useStoredSetting(STORAGE_KEY_PASSENGER_MODE, text => text === 'true');
  const hasProcessedUrlAction = useRef(false);
  const carsWithDevice = (bluetoothConfig.vehicleMappings ?? []).filter(({ deviceName }) => deviceName).map(({ vehicleReg }) => vehicleReg);

  // Bluetooth Engine Crank & Disconnect Grace Period
  const graceSeconds = bluetoothConfig.disconnectGracePeriodSeconds ?? 35;
  const pendingDisconnectTimerRef = useRef<NodeJS.Timeout | null>(null);

  const stopDisconnectTimer = () => {
    if (pendingDisconnectTimerRef.current) clearTimeout(pendingDisconnectTimerRef.current);
    pendingDisconnectTimerRef.current = null;
  };

  const startDisconnectTimer = (delay = graceSeconds * 1000) => {
    stopDisconnectTimer();
    pendingDisconnectTimerRef.current = setTimeout(() => {
      pendingDisconnectTimerRef.current = null;
      latest.current.finalizeBluetoothTrip();
    }, delay);
  };

  useEffect(() => stopDisconnectTimer, []);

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
      trips: [withoutRecording(trip), ...trips.filter(({ id }) => id !== trip.id)],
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
    isTypeChosen?: boolean;
  } | null>(null);
  const [missedTripData, setMissedTripData] = useState<{
    gap: number;
    lastOdo: number;
    currentOdo: number;
    vehicle: string;
    lastTime: string;
    currentTime: string;
  } | null>(null);

  // Chain Trip / Success Modal State
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [lastFinishedTrip, setLastFinishedTrip] = useState<Trip | null>(null);
  const [prefilledStartValue, setPrefilledStartValue] = useState<number | null>(null);
  // The car of the trip before, when the next one follows it directly
  const [nextVehicle, setNextVehicle] = useState<string | undefined>(undefined);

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
      const incomplete = logbook.get().trips.filter(trip => isMissingAddress(trip, 'start') || isMissingAddress(trip, 'end'));
      // One trip after another, to go easy on the free address services. After three without an answer there is no signal.
      let unanswered = 0;
      for (const trip of incomplete) {
        const found = await findMissingAddresses(trip);
        if (isCancelled) return;
        if (found) logbook.change(({ trips }) => ({ trips: trips.map(newest => (newest.id === trip.id ? fillMissingAddresses(newest, found) : newest)) }));
        unanswered = found ? 0 : unanswered + 1;
        if (unanswered === 3) return;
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

  const gpsTripId = activeTrip?.trackingMode === 'gps' ? activeTrip.id : null;
  const isGpsTripRunning = gpsTripId !== null;

  useEffect(() => {
    if (isGpsTripRunning && keepScreenAwake) return keepScreenOn(setIsWakeLockActive);
  }, [isGpsTripRunning, keepScreenAwake]);

  // The alert about the start says that the app is tracking, so it goes when the trip has ended
  const isTracking = isGpsTripRunning && !showGpsEnd;
  useEffect(() => {
    if (!isTracking) void closeTripStartedNotification();
  }, [isTracking]);

  // Real-time GPS Tracking Watcher Effect. The trip itself holds how far it is counted, so this can start again at any time.
  useEffect(() => {
    const trip = logbook.get().activeTrip;
    if (!gpsTripId || trip?.id !== gpsTripId) return;
    let isStopped = false;

    // Background Audio Keep-Alive for Mobile/Android In-Pocket Tracking
    startBackgroundGpsKeepAlive();

    let place = lastPlaceOf(trip);
    const showPlace = (next: LocationPoint | null) => {
      place = next;
      setCurrentGpsLocation(next);
    };
    showPlace(place);
    setCurrentGpsSpeed(0);
    setGpsAccuracy(null);
    setIsStationary(false);

    // Elapsed Duration Timer
    const startTime = new Date(trip.start.timestamp).getTime();
    const showDuration = () => setGpsDurationSeconds(Math.max(0, Math.floor((Date.now() - startTime) / 1000)));
    showDuration();
    const timerInterval = setInterval(showDuration, 1000);

    // Native Android Foreground Service Distance Poller (keeps tracking when device is locked/in-pocket)
    takeOverAndroidDistance(gpsTripId);
    const nativePollInterval = setInterval(() => takeOverAndroidDistance(gpsTripId), 2000);

    // Look up the start address as soon as there are coordinates for it
    const findStartAddress = async () => {
      const running = logbook.get().activeTrip;
      if (running?.id !== gpsTripId || !isMissingAddress(running, 'start')) return;
      const found = await findAddresses(running, ['start']);
      if (found) updateRunningTrip(gpsTripId, trip => classifyTrip(fillMissingAddresses(trip, found)));
    };
    void findStartAddress();

    // Geolocation Watcher
    recentFixes.current = NO_FIXES;
    let watchId: number | null = null;
    if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const fix = fixFrom(pos);
          const { unit } = logbook.get();
          setGpsAccuracy(fix.accuracy);
          setCurrentGpsSpeed(fromKm((fix.speed ?? 0) * 3.6, unit));
          showPlace(nextPlace(place, fix));

          updateRunningTrip(gpsTripId, trip => {
            // While the Android foreground service records the drive, it tracks distance authoritatively
            const recorded = recordFix(trip, fix, recentFixes.current, unit, androidDistanceKm() !== null);
            recentFixes.current = recorded.recent;
            return recorded.trip.startLocation === trip.startLocation ? recorded.trip : classifyTrip(recorded.trip);
          });
          if (fix.accuracy <= MAX_PLACE_ACCURACY) {
            const lastMove = logbook.get().activeTrip?.recording?.countedTo?.time ?? startTime;
            setIsStationary(fix.time - lastMove > 180000);
          }
          void findStartAddress();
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
      if (!isExactPlace(place)) return;
      reverseGeocode(place.latitude, place.longitude).then((address) => {
        if (!isStopped && place) showPlace({ ...place, address });
      });
    }, 35000);

    return () => {
      isStopped = true;
      clearInterval(timerInterval);
      clearInterval(geocodeInterval);
      clearInterval(nativePollInterval);
      if (watchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
      stopBackgroundGpsKeepAlive();
    };
  }, [gpsTripId, highAccuracy]);

  const getLastKnownOdoForVehicle = (reg: string): number | null => lastOdometer(trips, reg);

  const handleStartTripClick = () => {
    setNextVehicle(undefined);
    if (trackingMode === 'gps') {
      setShowGpsStart(true);
    } else {
      setScannerMode('start');
      setPrefilledStartValue(null);
      setShowScanner(true);
    }
  };

  /** The gap when the odometer went on since the last trip of a car, or null when there is none. */
  const findMissedTrip = (vehicle: string, odometer: number) => {
    const lastEnd = lastTrip(trips, vehicle)?.end;
    const lastOdo = lastOdometer(trips, vehicle);
    if (!lastEnd || !lastOdo || odometer <= lastOdo) return null;
    const currentTime = logbook.get().activeTrip?.start.timestamp ?? new Date().toISOString(); // a GPS trip is running already
    return { gap: odometer - lastOdo, lastOdo, currentOdo: odometer, vehicle, lastTime: lastEnd.timestamp, currentTime };
  };

  const handleStartGpsTrip = (data: GpsTripStart) => {
    if (data.vehicle) {
      updateVehiclesList(data.vehicle);
    }

    const entries = {
      tripType: data.tripType,
      isTypeChosen: data.isTypeChosen || undefined,
      clientName: data.clientName,
      notes: data.notes,
      registrationNumber: data.vehicle
    };
    const newTrip = startByHand({
      id: crypto.randomUUID(),
      start: {
        value: data.startOdo,
        timestamp: new Date().toISOString(),
        location: data.startLocation
      },
      distance: 0,
      status: 'active',
      ...entries,
      trackingMode: 'gps',
      startLocation: data.startLocation,
      routeCoordinates: isExactPlace(data.startLocation) ? [[data.startLocation.latitude, data.startLocation.longitude]] : []
    }, androidDistanceKm(), distanceUnit);

    if (startTrip(classifyTrip(newTrip))) {
      sendTripStartedNotification(data.vehicle);
    } else {
      const running = logbook.get().activeTrip;
      if (running?.triggerSource !== 'bluetooth') {
        showNotification("A trip is running already.", "error");
        return;
      }
      // The car connected while the form was open, so its trip is running already
      stopDisconnectTimer();
      updateRunningTrip(running.id, trip => classifyTrip(takeOverCarTrip(trip, newTrip)));
    }
    setShowGpsStart(false);
    showNotification("GPS tracking active! Drive safely.", "success");

    // The trip is recorded from the first metre. The question about the gap can wait until then.
    const missedTrip = findMissedTrip(data.vehicle, data.startOdo);
    if (missedTrip) {
      setMissedTripData(missedTrip);
      setShowMissedTripAlert(true);
    }
  };

  /** Opens the review dialog. Everything that takes time, such as finding the addresses, happens while it is open. */
  const handleGpsEndTrigger = () => {
    // From now on the driver ends the trip, and not the timer that waits for the car to come back
    stopDisconnectTimer();
    const { activeTrip: running, unit } = logbook.get();
    if (!running) return;
    takeOverAndroidDistance(running.id, true);
    const trip = logbook.get().activeTrip ?? running;
    playTripEndTone();
    triggerHaptic('stop');
    setEndingTrip({ id: trip.id, stop: trip.recording?.carGone ?? stopNow(trip, currentGpsLocation, unit, recentFixes.current) });
  };

  const handleResumeDriving = () => {
    setEndingTrip(null);
    if (!activeTrip?.recording?.carGone) return;
    if (bluetoothConfig.autoEndTrip) startDisconnectTimer(); // the trip still ends by itself, unless the car comes back
    else updateRunningTrip(activeTrip.id, goOn);
  };

  /** Returns false when the trip could not be saved. Then it goes on running. */
  const handleSaveGpsTrip = (completedTrip: Trip): boolean => {
    const route = completedTrip.routeCoordinates;
    const tripToSave: Trip = {
      ...completedTrip,
      routeCoordinates: route && simplifyRoute(route, ROUTE_TOLERANCE),
      verificationStatus: completedTrip.verificationStatus || 'pending'
    };
    if (!addTrip(tripToSave)) return false;

    stopDisconnectTimer();
    setEndingTrip(null);
    setLastFinishedTrip(tripToSave);
    setShowSuccessModal(true);
    showNotification(`Trip saved (${tripToSave.distance} ${distanceUnit}) — added to verification queue`, "success");
    void announceTrip(tripToSave);
    return true;
  };

  /** Fills in the addresses that a saved trip is missing. With them, it can turn out to be one from or to home. */
  const findAddressesLater = async (trip: Trip) => {
    const found = await findMissingAddresses(trip);
    if (!found) return;
    updateTrips([trip.id], newest => {
      const filled = fillMissingAddresses(newest, found);
      return newest.verificationStatus === 'pending' ? classifyTrip(filled) : filled;
    }, true);
  };

  /** An alert names the destination if its address is found soon. */
  const waitForAddress = <T,>(lookup: Promise<T>): Promise<T | void> =>
    Promise.race([lookup, new Promise<void>(resolve => setTimeout(resolve, 5000))]);

  /** Sends the alerts about a trip that is in the logbook now. */
  const announceTrip = async (trip: Trip) => {
    await waitForAddress(findAddressesLater(trip));
    const { trips, unit } = logbook.get();
    const saved = trips.find(({ id }) => id === trip.id);
    if (!saved) return;
    if (saved.trackingMode === 'gps') await sendTripEndedNotification(saved, unit);
    const pending = trips.filter(({ verificationStatus }) => verificationStatus === 'pending');
    if (pending.includes(saved)) await sendTripVerificationNotification(saved, unit, pending.length);
  };

  /** Sends the alert about a trip that has ended, but that the driver still has to save. */
  const announceReview = async (trip: Trip) => {
    const found = await waitForAddress(findMissingAddresses(trip));
    await sendTripEndedNotification(found ? fillMissingAddresses(trip, found) : trip, distanceUnit, false);
  };

  const handlePassengerModeToggle = (val: boolean) => {
    setPassengerMode(val);
    if (val) {
      showNotification(
        activeTrip
          ? "Passenger Mode Active: No new trip starts by itself. The running trip goes on."
          : "Passenger Mode Active: Auto-tracking paused while riding as a passenger.",
        "success"
      );
    } else {
      showNotification("Passenger Mode Disabled: Normal vehicle tracking active.", "success");
    }
  };

  const remindOfCalibration = (vehicle: string | undefined, isShown: boolean) => {
    const targetVehicle = vehicle || bluetoothConfig.vehicleReg || vehicles[0];
    if (!targetVehicle) return;
    // Check if vehicle has reached monthly calibration threshold
    const calibStatus = getVehicleCalibrationStatus(targetVehicle, trips);
    if (!calibStatus.isOverdue) return;
    setTimeout(() => {
      sendCalibrationReminderNotification(targetVehicle, calibStatus.daysSinceLastCalibration);
      if (!isShown) return;
      showNotification(
        `⚠️ ${targetVehicle} is due for monthly odometer calibration (${calibStatus.daysSinceLastCalibration} days since last sync)`,
        'error'
      );
    }, 1200);
  };

  /** Ends a trip whose car is gone, without asking. An open review dialog closes. Returns false when it could not be saved. */
  const endCarTrip = (trip: Trip, stop: TripStop): boolean => {
    const reviewedTrip = reviewedTripRef.current;
    // Discard 0 km accidental ignition cycles (< 60 seconds total duration, 0 km driven)
    if (isFalseStart(trip, stop, distanceUnit) && !reviewedTrip?.distance) {
      console.log("Ignition cycle false start (0.0 km, <60s) discarded cleanly without error.");
      return discardRunningTrip(trip.id);
    }

    const completedTrip = reviewedTrip ?? finishTrip(trip, stop, distanceUnit);
    if (!handleSaveGpsTrip(completedTrip)) return false;
    playTripEndTone();
    triggerHaptic('stop');

    const { distance, startLocation, endLocation, registrationNumber } = completedTrip;
    const isHomeRule = !trip.isTypeChosen && evaluateTripPurpose(startLocation, endLocation).recommendedType === 'personal';
    showNotification(
      isHomeRule
        ? `🚗 Car Disconnected — Saved as Personal (Home Commute, ${distance} ${distanceUnit})`
        : `🚗 Car Disconnected — Trip saved (${distance} ${distanceUnit})`,
      'success'
    );
    remindOfCalibration(registrationNumber, true);
    return true;
  };

  /** The car did not come back during the grace period. */
  const executeFinalizeBluetoothTrip = () => {
    const running = logbook.get().activeTrip;
    if (!running) return;
    if (running.trackingMode !== 'gps') {
      handleEndTripClick();
      return;
    }
    const stop = running.recording?.carGone;
    if (!stop) return; // it did, and another tab has noticed
    if (bluetoothConfig.autoEndTrip) {
      endCarTrip(running, stop);
      return;
    }
    handleGpsEndTrigger();
    showNotification("🚗 Car Disconnected — Review and save your trip", "success");
    void announceReview(finishTrip(running, stop, distanceUnit));
    remindOfCalibration(running.registrationNumber, false);
  };

  const handleStartBluetoothTrip = (customVehicle?: string, triggeredByDevice?: string, macAddress?: string) => {
    // Resolve vehicle registration using multi-vehicle Bluetooth allocation mapping
    // Unchanging MAC address is prioritized first, then friendly device name
    const device = triggeredByDevice || macAddress;
    const match = getVehicleForBluetoothDevice(triggeredByDevice, bluetoothConfig, macAddress);
    // The plate in an automation link can be older than the one that the car has now
    const car = (match?.vehicleReg || customVehicle)?.toUpperCase();
    if (device && !car) {
      showNotification(`"${device}" belongs to no car, so no trip was started.`, "error");
      return;
    }

    const running = logbook.get().activeTrip;
    const carGone = running?.recording?.carGone;
    const isOtherCar = !!car && running?.triggerSource === 'bluetooth' && running.registrationNumber !== car;
    const isInGracePeriod = !!pendingDisconnectTimerRef.current;
    stopDisconnectTimer();

    if (running && carGone && (isOtherCar || Date.now() - Date.parse(carGone.time) > graceSeconds * 1000)) {
      // 1. The drive before is over, and the next one begins. The driver has changed to another car, the page was closed
      // or asleep when the grace period ended, or the driver has not finished reviewing the trip.
      if (!endCarTrip(running, carGone)) return;
    } else if (running) {
      // 2. If already tracking, ignore redundant/reconnection connect signals quietly without showing error
      if (carGone) updateRunningTrip(running.id, goOn);
      if (running.trackingMode === 'gps') takeOverAndroidDistance(running.id); // its recording has just begun at 0
      if (isInGracePeriod) {
        // The car engine has successfully started and Bluetooth has re-established.
        console.log("🚗 Bluetooth re-established during engine start/crank grace period. Drive continuing seamlessly without error.");
        showNotification("🚗 Bluetooth re-established — engine running, drive continuing seamlessly.", "success");
      }
      return;
    }

    if (passengerMode) {
      showNotification("Passenger Mode is active. Auto-tracking skipped to prevent logging passenger travel.", "error");
      return;
    }

    // A signal without a device or a car, such as a simple automation, is for the primary car
    const targetVehicle = car || (bluetoothConfig.vehicleReg || vehicles[0] || 'MY-CAR').toUpperCase();
    updateVehiclesList(targetVehicle);

    // The trip starts at once, so that the car can also end it at once. The first exact position is its start.
    const timestamp = new Date().toISOString();
    const startLocation: LocationPoint = { latitude: 0, longitude: 0, timestamp, address: 'Acquiring GPS location...' };
    const isStarted = startTrip({
      id: crypto.randomUUID(),
      start: {
        value: lastOdometer(logbook.get().trips, targetVehicle) || 0,
        timestamp,
        location: startLocation
      },
      distance: 0,
      status: 'active',
      tripType: getTripTypeForVehicle(targetVehicle, bluetoothConfig),
      registrationNumber: targetVehicle,
      trackingMode: 'gps',
      triggerSource: 'bluetooth',
      startLocation
    });
    if (!isStarted) return;
    setShowSuccessModal(false); // it asks whether to start the next trip
    playTripStartTone();
    triggerHaptic('start');

    sendTripStartedNotification(targetVehicle);
    const deviceName = match?.matchedMapping.deviceName || triggeredByDevice;
    const devLabel = deviceName ? ` (${deviceName})` : '';
    showNotification(`🚗 Connected to Car${devLabel}! Auto-tracking started for ${targetVehicle}`, "success");
  };

  const handleEndBluetoothTrip = () => {
    const { activeTrip: running, unit } = logbook.get();
    // If no active trip, quietly return without showing any error alert
    if (!running) return;
    // In the Android app, this comes after the wait for the car. The driver can have started the next trip by then.
    if ((window as any).AndroidBridge?.isTripActive && isNextTripNow(running)) return;

    if (running.trackingMode === 'gps' && !running.recording?.carGone) {
      takeOverAndroidDistance(running.id, true);
      updateRunningTrip(running.id, trip => withCarGone(trip, stopNow(trip, currentGpsLocation, unit, recentFixes.current)));
    }
    // The driver is reviewing the trip. It ends with a tap on Save, and not while the driver is typing.
    if (showGpsEnd || pendingDisconnectTimerRef.current) return;

    // If auto-disconnect happened and grace period is active, hold the trip before ending
    // to absorb engine cranking / starter motor power drop when starting the car
    console.log(`🛑 Bluetooth link dropped. Holding active drive for ${graceSeconds}s engine-crank grace period...`);
    startDisconnectTimer();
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

  const tripsOfVehicle = (reg: string): number =>
    [...trips, activeTrip].filter(trip => trip?.registrationNumber?.toUpperCase() === reg).length;

  const handleDeleteVehicle = (reg: string) => {
    const count = tripsOfVehicle(reg);
    if (count > 0) {
      showNotification(`${reg} has ${countTrips(count)} in your logbook, so it cannot be removed.`, 'error');
      return;
    }
    setVehicles(prev => prev.filter(v => v !== reg));
  };

  const handleEditVehicle = (oldReg: string, newReg: string) => {
    const from = oldReg.toUpperCase();
    const to = newReg.trim().toUpperCase();
    if (!to || to === from) return;
    if (tripsOfVehicle(from) === 0 || tripsOfVehicle(to) === 0) {
      renameVehicle(from, to, 'after');
      return;
    }
    setQuestion({
      title: `Put ${from} and ${to} together?`,
      lines: [
        `${to} has trips already. Afterwards both cars share one log, and the app cannot tell their trips apart.`,
        'A snapshot of your trips is kept first.'
      ],
      choices: [{ label: 'Put them together', onChoose: () => renameVehicle(from, to, 'before'), isDanger: true }]
    });
  };

  /** Everything that belongs to a car goes with it to the new plate: trips, Bluetooth device and calibration date. */
  const renameVehicle = (from: string, to: string, snapshot: 'after' | 'before') => {
    const isCar = (trip: Trip) => trip.registrationNumber?.toUpperCase() === from;
    const rename = (trip: Trip): Trip => (isCar(trip) ? { ...trip, registrationNumber: to } : trip);
    const isSaved = saveChange(({ trips, activeTrip }) => ({
      trips: trips.some(isCar) ? trips.map(rename) : trips,
      activeTrip: activeTrip && rename(activeTrip)
    }), snapshot);
    if (!isSaved) return;

    renameBluetoothVehicle(from, to);
    renameCalibratedVehicle(from, to);
    settingsChanged();
    setVehicles(prev => Array.from(new Set(prev.map(v => (v === from ? to : v)))).sort());
    if (filterRego === from) setFilterRego(to);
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

  const handleScanComplete = (value: number, imageUrl: string, notes?: string, clientName?: string, tripType?: 'work' | 'personal', registrationNumber?: string, isTypeChosen?: boolean) => {
    
    if (registrationNumber) {
      updateVehiclesList(registrationNumber);
    }

    if (scannerMode === 'start') {
      // --- MISSED TRIP DETECTION LOGIC ---
      const missedTrip = registrationNumber && findMissedTrip(registrationNumber, value);
      if (missedTrip) {
        setPendingStartTrip({ value, imageUrl, notes, clientName, tripType, registrationNumber, isTypeChosen });
        setMissedTripData(missedTrip);
        setShowScanner(false);
        setShowMissedTripAlert(true);
        return;
      }

      createNewActiveTrip({ value, imageUrl, notes, clientName, tripType, registrationNumber, isTypeChosen });
    } else {
      // END TRIP LOGIC
      if (!activeTrip) return;

      const finalStartVal = activeTrip.start.value;
      const reading: OdometerReading = {
        value: Math.max(value, finalStartVal), // the start can have decimals, the dashboard has none
        timestamp: new Date().toISOString(),
        imageUrl
      };

      const distance = roundDistance(reading.value - finalStartVal);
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
        distance,
        status: 'completed',
        verificationStatus: 'pending',
        notes: finalNotes,
        clientName: finalClientName,
        tripType: finalTripType,
        isTypeChosen: isTypeChosen || activeTrip.isTypeChosen,
        registrationNumber: finalReg
      };

      if (!addTrip(completedTrip)) return;
      stopDisconnectTimer(); // it does not have to wait for the car any more
      setShowScanner(false);
      
      // Trigger Success Modal / Chain Trip
      setLastFinishedTrip(completedTrip);
      setShowSuccessModal(true);
      void announceTrip(completedTrip);
    }
  };

  const createNewActiveTrip = (data: { value: number, imageUrl: string, notes?: string, clientName?: string, tripType?: 'work' | 'personal', registrationNumber?: string, isTypeChosen?: boolean }) => {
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
        isTypeChosen: data.isTypeChosen || undefined,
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
          setNextVehicle(lastFinishedTrip.registrationNumber);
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
      if (!missedTripData) return;
      const { vehicle, lastOdo, lastTime, currentOdo, currentTime } = missedTripData;
      // While the question was open, Android's list can have brought a drive that began in the gap. Only the way up to there was missed.
      const [logged] = trips
        .filter(({ registrationNumber, start, end }) =>
          registrationNumber === vehicle && start.value >= lastOdo && start.value < currentOdo && Math.round(end?.value ?? 0) > lastOdo)
        .sort((a, b) => a.start.value - b.start.value);
      if (logged && logged.start.value - lastOdo <= 1) { // the odometer shows whole numbers
        showNotification('This trip is in your logbook by now.');
        handleIgnoreMissedTrip();
        return;
      }
      setShowMissedTripAlert(false);

      const missedEnd = logged?.start.value ?? currentOdo;
      const gapTrip: Trip = {
          id: crypto.randomUUID(),
          status: 'completed',
          start: {
              value: lastOdo,
              timestamp: lastTime,
          },
          end: {
              value: missedEnd,
              timestamp: logged?.start.timestamp ?? currentTime,
              imageUrl: pendingStartTrip?.imageUrl
          },
          distance: missedEnd - lastOdo,
          tripType: 'work',
          registrationNumber: vehicle,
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
    const { id, distance, recording } = activeTrip;
    const lines = [distance ? `The ${formatDistance(distance)} ${distanceUnit} recorded so far are not saved.` : 'The trip that is running now is not saved.'];
    if (recording?.android || androidDistanceKm() !== null) {
      lines.push('But the Android app records this drive by itself. After parking, it comes back as a trip to verify. You can discard it there.');
    }
    setQuestion({
      title: 'Discard this trip?',
      lines,
      choices: [{ label: 'Discard trip', onChoose: () => confirmAbortTrip(id), isDanger: true }],
      cancelLabel: 'Keep trip'
    });
  };

  const confirmAbortTrip = (id: string) => {
    stopDisconnectTimer();
    discardRunningTrip(id);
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

  /** Saves a file in the downloads. A browser shows that by itself, but the Android app does not. */
  const saveDownload = async (blob: Blob, name: string) => {
    try {
      await downloadFile(blob, name);
      if ((window as any).AndroidBridge) showNotification(`Saved in your downloads: ${name}`);
    } catch (e) {
      showNotification((e as Error).message, 'error');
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
    void saveDownload(new Blob(['\uFEFF', csvContent], { type: 'text/csv;charset=utf-8;' }), `easylog_logbook_${localDay(new Date())}.csv`);
  };

  /** Downloads the whole logbook: trips, photos, the running trip and the settings. */
  const downloadLogbook = async (kind: 'backup' | 'archive') => {
    const { trips, activeTrip, unit } = logbook.get();
    const name = `easylog-${kind}-${localDay(new Date())}.json`;
    await downloadFile(await writeBackupFile({ trips, activeTrip, unit }, readSettings()), name);
    return { name, trips, activeTrip };
  };

  const handleExportLogbook = async () => {
    try {
      const { name, trips } = await downloadLogbook('backup');
      showNotification(`Exported ${countTrips(trips.length)} to ${name}`);
    } catch (e) {
      showNotification(`Failed to export the logbook. ${(e as Error).message}`, "error");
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
      alert(`Failed to generate archive. Data was NOT reset. ${(e as Error).message}`);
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
    await saveDownload(new Blob([text], { type: 'application/json' }), `easylog-snapshot-${localDay(new Date(backup.timestamp))}.json`);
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
    // Android lists a drive before the app has ended its own trip of it. The app's trip goes first. A trip with the
    // odometer ends with a reading, which can be long after the car was switched off.
    if (pendingDisconnectTimerRef.current || showGpsEnd || (activeTrip && !isGpsTripRunning)) return;
    try {
      const raw = bridge.getCompletedNativeTrips();
      const drives = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!Array.isArray(drives)) return;

      let added: Trip[] = [];
      const isSaved = saveChange(now => {
        const result = addNativeDrives(now, drives, {
          vehicle: bluetoothConfig.vehicleReg || vehicles[0] || 'MY-CAR',
          tripTypeOf: vehicle => getTripTypeForVehicle(vehicle, bluetoothConfig),
          homeWork: getStoredHomeWorkConfig()
        });
        added = result.added;
        return { trips: result.trips, activeTrip: result.activeTrip };
      });
      // Without room in the browser, the drives stay on Android's list
      if (!isSaved || drives.length === 0) return;
      bridge.clearCompletedNativeTrips?.();
      added.forEach(trip => {
        showNotification(`🚗 Synced background trip: ${trip.distance} ${distanceUnit} logged for ${trip.registrationNumber}!`, 'success');
        void findAddressesLater(trip); // Android lists a drive before it has found the address of its end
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
          latest.current.startBluetoothTrip(vehicleParam || undefined, params.get('device') || undefined, params.get('mac') || undefined);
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
      } else if (action === 'calibrate') {
        hasProcessedUrlAction.current = true;
        window.history.replaceState({}, document.title, window.location.pathname);
        setTimeout(() => {
          latest.current.openCalibration(vehicleParam || undefined);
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

    // The service worker passes on the notification that the driver has tapped
    const handleServiceWorkerMessage = ({ data }: MessageEvent) => {
      if (data?.type === 'alert-tapped') openFromNotification(data.data);
    };
    navigator.serviceWorker?.addEventListener('message', handleServiceWorkerMessage);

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
      navigator.serviceWorker?.removeEventListener('message', handleServiceWorkerMessage);
      window.removeEventListener('android_bluetooth_connected', handleNativeConnect);
      window.removeEventListener('android_bluetooth_disconnected', handleNativeDisconnect);
    };
  }, []);

  useEffect(() => {
    latest.current.syncNativeTrips();
  }, [trips, activeTrip, showGpsEnd]);

  // The page was closed or reloaded while it waited for the car to come back
  useEffect(() => {
    const carGone = logbook.get().activeTrip?.recording?.carGone;
    if (carGone) startDisconnectTimer(Date.parse(carGone.time) + graceSeconds * 1000 - Date.now());
  }, []);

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
                       {carsWithDevice.length > 0
                         ? `Tracks only in your car (${carsWithDevice.join(', ')}) • Passenger rides ignored`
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
        isNextTripWaiting={!!pendingStartTrip}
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
          preferredVehicle={nextVehicle}
          distanceUnit={distanceUnit}
        />
      )}

      {/* GPS End Modal */}
      {activeTrip && endingTrip?.id === activeTrip.id && (
        <GpsEndModal
          key={activeTrip.id}
          trip={activeTrip}
          stop={endingTrip.stop}
          distanceUnit={distanceUnit}
          allTrips={trips}
          onSave={handleSaveGpsTrip}
          onCancel={handleResumeDriving}
          reviewedTripRef={reviewedTripRef}
          showNotification={showNotification}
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
          selectedVehicle={scannerMode === 'start' ? nextVehicle : undefined}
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
        showNotification={showNotification}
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
          onSimulateDisconnect={() => latest.current.endBluetoothTrip()} // a beacon calls it long after it was paired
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