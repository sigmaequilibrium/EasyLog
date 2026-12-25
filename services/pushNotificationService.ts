import { Trip } from '../types';
import { isPlaceholderAddress } from './gpsService';
import { formatDistance } from './units';

const STORAGE_KEY_PUSH_ENABLED = 'easylog_push_enabled';
const STORAGE_KEY_PUSH_PREFERENCES = 'easylog_push_preferences';

export interface NotificationPreferences {
  enabled: boolean;
  notifyTripStarted: boolean;
  notifyTripEnded: boolean;
  notifyAwaitingVerification: boolean;
  notifyCalibrationDue: boolean;
}

export interface NotificationStatus {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  enabled: boolean;
  preferences: NotificationPreferences;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  enabled: true,
  notifyTripStarted: true,
  notifyTripEnded: true,
  notifyAwaitingVerification: true,
  notifyCalibrationDue: true,
};

/**
 * Checks if Web Notifications API is supported in current environment
 */
export const isNotificationSupported = (): boolean => {
  return typeof window !== 'undefined' && 'Notification' in window;
};

/**
 * Gets stored notification preferences
 */
export const getNotificationPreferences = (): NotificationPreferences => {
  if (typeof window === 'undefined') {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }

  try {
    const stored = localStorage.getItem(STORAGE_KEY_PUSH_PREFERENCES);
    const legacyEnabled = localStorage.getItem(STORAGE_KEY_PUSH_ENABLED);

    let prefs = stored ? JSON.parse(stored) : { ...DEFAULT_NOTIFICATION_PREFERENCES };

    if (legacyEnabled !== null && !stored) {
      prefs.enabled = legacyEnabled !== 'false';
    }

    return {
      enabled: prefs.enabled ?? true,
      notifyTripStarted: prefs.notifyTripStarted ?? true,
      notifyTripEnded: prefs.notifyTripEnded ?? true,
      notifyAwaitingVerification: prefs.notifyAwaitingVerification ?? true,
      notifyCalibrationDue: prefs.notifyCalibrationDue ?? true,
    };
  } catch (e) {
    console.warn('Failed to parse stored notification preferences', e);
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
};

/**
 * Saves updated notification preferences to localStorage
 */
export const saveNotificationPreferences = (
  updates: Partial<NotificationPreferences>
): NotificationPreferences => {
  const current = getNotificationPreferences();
  const next: NotificationPreferences = {
    ...current,
    ...updates,
  };

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY_PUSH_PREFERENCES, JSON.stringify(next));
      localStorage.setItem(STORAGE_KEY_PUSH_ENABLED, next.enabled ? 'true' : 'false');
    } catch (e) {
      console.warn('Failed to persist notification preferences', e);
    }
  }

  return next;
};

/**
 * Gets current notification status
 */
export const getNotificationStatus = (): NotificationStatus => {
  const prefs = getNotificationPreferences();

  if (!isNotificationSupported()) {
    return {
      supported: false,
      permission: 'unsupported',
      enabled: false,
      preferences: prefs,
    };
  }

  const permission = Notification.permission;
  const enabled = permission === 'granted' && prefs.enabled;

  return {
    supported: true,
    permission,
    enabled,
    preferences: prefs,
  };
};

/**
 * Requests push notification permission from the user
 */
export const requestNotificationPermission = async (): Promise<boolean> => {
  if (!isNotificationSupported()) {
    return false;
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      saveNotificationPreferences({ enabled: true });
      return true;
    } else {
      saveNotificationPreferences({ enabled: false });
      return false;
    }
  } catch (error) {
    console.error('Error requesting notification permission:', error);
    return false;
  }
};

/**
 * Enables or disables notification preference
 */
export const setPushNotificationsEnabled = (enabled: boolean): void => {
  saveNotificationPreferences({ enabled });
};

/**
 * Dispatches a custom event to open the verification queue when a notification is clicked
 */
const triggerOpenVerificationQueue = (tripId?: string) => {
  if (typeof window !== 'undefined') {
    window.focus();
    window.dispatchEvent(
      new CustomEvent('open-verification-queue', {
        detail: { tripId }
      })
    );
  }
};

/** What a notification is about. `url` opens the app there when it is closed. */
interface NotificationTarget {
  url: string;
  action: 'open_verification' | 'open_calibration' | 'active_trip' | 'review_trip';
  tripId?: string;
  vehicleReg?: string;
}

type AlertOptions = NotificationOptions & { renotify?: boolean; data: NotificationTarget };

/**
 * Opens what the driver has tapped. The service worker sends the data of the notification to an open app,
 * see public/notification-click.js.
 */
export const openFromNotification = (target: NotificationTarget) => {
  if (target.action === 'open_verification') triggerOpenVerificationQueue(target.tripId);
  else if (target.action === 'open_calibration') triggerOpenCalibrationDialog(target.vehicleReg);
  else window.focus();
};

// On the first visit, the service worker takes a moment. One that does not get ready must not hold up the alert.
const findServiceWorker = (): Promise<ServiceWorkerRegistration | void> =>
  Promise.race([navigator.serviceWorker?.ready, new Promise<void>((resolve) => setTimeout(resolve, 3000))]);

// Without a service worker, the page shows the alerts itself. Then only the page can close them again.
const shownByPage = new Map<string | undefined, Notification>();

/**
 * Sends a generic notification with Service Worker fallback
 */
async function showSystemNotification(
  title: string,
  options: AlertOptions
): Promise<boolean> {
  const status = getNotificationStatus();
  if (!status.supported || !status.enabled || status.permission !== 'granted') {
    return false;
  }

  try {
    try {
      const registration = await findServiceWorker();
      if (registration) {
        await registration.showNotification(title, options);
        return true;
      }
    } catch (swErr) {
      console.warn('Service worker showNotification failed, using fallback:', swErr);
    }

    const notification = new Notification(title, options);
    shownByPage.set(options.tag, notification);
    notification.onclick = (event) => {
      event.preventDefault();
      openFromNotification(options.data);
      notification.close();
    };

    return true;
  } catch (error) {
    console.error('Error displaying notification:', error);
    return false;
  }
}

/**
 * Sends a push notification alerting the user that a new trip has been added to the verification list
 */
export const sendTripVerificationNotification = async (
  trip: Trip,
  distanceUnit: 'km' | 'mi' = 'km',
  pendingCount?: number
): Promise<boolean> => {
  const prefs = getNotificationPreferences();
  if (!prefs.notifyAwaitingVerification) {
    return false;
  }

  const dist = trip.distance ? `${formatDistance(trip.distance)} ${distanceUnit}` : `Trip`;
  const vehicle = trip.registrationNumber ? ` (${trip.registrationNumber})` : '';
  const countNotice = pendingCount && pendingCount > 1 ? ` • ${pendingCount} trips awaiting review` : '';

  const title = `🚗 Trip Logged: Needs Verification`;
  const body = `${dist}${vehicle} completed. Tap to review Work vs Personal and add reason.${countNotice}`;

  const options: AlertOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/apple-touch-icon.png',
    tag: 'easylog-trip-verification',
    renotify: true,
    silent: false,
    data: {
      url: '/?action=verify_trips',
      action: 'open_verification',
      tripId: trip.id
    }
  };

  return showSystemNotification(title, options);
};

const TRIP_STARTED = 'easylog-trip-started';

/** The newest alert about a start. It can still be on its way. */
let startAlert: Promise<boolean> | undefined;

/** Takes the alert about the start away again. It says that a trip is running. */
export const closeTripStartedNotification = async (): Promise<void> => {
  const newest = startAlert;
  await newest;
  if (startAlert !== newest) return; // the next trip has started
  try {
    shownByPage.get(TRIP_STARTED)?.close();
    const registration = await navigator.serviceWorker?.getRegistration();
    const shown = await registration?.getNotifications({ tag: TRIP_STARTED });
    shown?.forEach((notification) => notification.close());
  } catch (e) {
    console.warn('Could not close the alert about the start:', e);
  }
};

/**
 * Sends a notification when a trip begins
 */
export const sendTripStartedNotification = async (
  vehicle?: string,
  trackingMode: 'gps' | 'camera' = 'gps'
): Promise<boolean> => {
  const prefs = getNotificationPreferences();
  if (!prefs.notifyTripStarted) {
    return false;
  }

  const vehicleLabel = vehicle ? ` for ${vehicle}` : '';
  const modeLabel = trackingMode === 'gps' ? 'GPS Drive Tracking active' : 'Odometer Log started';
  const title = `🚗 Trip Started${vehicleLabel}`;
  const body = `${modeLabel}. Keeping accurate records for your tax logbook.`;

  const options: AlertOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/apple-touch-icon.png',
    tag: TRIP_STARTED,
    renotify: true,
    silent: false,
    data: { url: '/', action: 'active_trip' }
  };

  startAlert = showSystemNotification(title, options);
  return startAlert;
};

/**
 * Sends a notification when a trip ends. With `isSaved` false, the driver still has to save it.
 */
export const sendTripEndedNotification = async (
  trip: Trip,
  distanceUnit: 'km' | 'mi' = 'km',
  isSaved = true
): Promise<boolean> => {
  const prefs = getNotificationPreferences();
  if (!prefs.notifyTripEnded) {
    return false;
  }

  const minutes = Math.round((Date.parse(trip.end!.timestamp) - Date.parse(trip.start.timestamp)) / 60_000);
  const address = trip.endLocation?.address;
  const facts = [trip.registrationNumber, `${Math.max(1, minutes)} min`, !isPlaceholderAddress(address) && `to ${address}`];
  const title = `🛑 Trip Completed: ${formatDistance(trip.distance || 0)} ${distanceUnit}`;
  const body = `${facts.filter(Boolean).join(', ')}. ${isSaved ? 'Recorded into your logbook.' : 'Open the app to review and save it.'}`;

  const options: AlertOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/apple-touch-icon.png',
    tag: 'easylog-trip-ended',
    renotify: true,
    silent: false,
    data: isSaved ? { url: '/?action=verify_trips', action: 'open_verification', tripId: trip.id } : { url: '/', action: 'review_trip' }
  };

  return showSystemNotification(title, options);
};

/**
 * Dispatches a custom event to open the calibration modal when a notification is clicked
 */
export const triggerOpenCalibrationDialog = (vehicleReg?: string) => {
  if (typeof window !== 'undefined') {
    window.focus();
    window.dispatchEvent(
      new CustomEvent('open-calibration-dialog', {
        detail: { vehicleReg }
      })
    );
  }
};

/**
 * Sends an ATO monthly odometer calibration reminder notification
 */
export const sendCalibrationReminderNotification = async (
  vehicleReg: string,
  daysOverdue?: number
): Promise<boolean> => {
  const prefs = getNotificationPreferences();
  if (!prefs.notifyCalibrationDue) {
    return false;
  }

  const overdueNotice = daysOverdue && daysOverdue > 30 ? ` (${daysOverdue} days since last sync)` : '';
  const title = `⚠️ ATO Odometer Calibration Due`;
  const body = `${vehicleReg.toUpperCase()}: Monthly calibration required to maintain compliant logbook records. Tap to verify dashboard odometer.${overdueNotice}`;

  const options: AlertOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/apple-touch-icon.png',
    tag: `easylog-calibration-${vehicleReg.toLowerCase()}`,
    renotify: true,
    silent: false,
    data: {
      url: `/?action=calibrate&vehicle=${encodeURIComponent(vehicleReg)}`,
      action: 'open_calibration',
      vehicleReg
    }
  };

  return showSystemNotification(title, options);
};

/**
 * Sends a test notification of the specified type
 */
export const sendTestNotification = async (
  type: 'started' | 'ended' | 'verification' | 'calibration',
  distanceUnit: 'km' | 'mi' = 'km'
): Promise<boolean> => {
  if (type === 'started') {
    const title = `🚗 Test: Trip Started`;
    const body = `GPS drive tracking is active for Toyota Hilux. Safe driving!`;
    return showSystemNotification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/apple-touch-icon.png',
      tag: 'easylog-test-started',
      renotify: true,
      data: { url: '/', action: 'active_trip' }
    });
  }

  if (type === 'ended') {
    const title = `🛑 Test: Trip Ended (28.4 ${distanceUnit})`;
    const body = `Drive finished and saved. Destination: 100 George St, Sydney CBD.`;
    return showSystemNotification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/apple-touch-icon.png',
      tag: 'easylog-test-ended',
      renotify: true,
      data: { url: '/?action=verify_trips', action: 'open_verification' }
    });
  }

  if (type === 'calibration') {
    const title = `⚠️ Test: ATO Calibration Reminder`;
    const body = `ABC-123: Monthly odometer calibration is due. Tap to align physical dashboard with logbook.`;
    return showSystemNotification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/apple-touch-icon.png',
      tag: 'easylog-test-calibration',
      renotify: true,
      data: { url: '/?action=calibrate', action: 'open_calibration' } // for the driver's first car, because ABC-123 is a sample
    });
  }

  const title = `🚗 Test: Trip Logged (Needs Verification)`;
  const body = `15.0 ${distanceUnit} (TEST-CAR) completed. Tap to review Work vs Personal and add reason.`;

  return showSystemNotification(title, {
    body,
    icon: '/pwa-192x192.png',
    badge: '/apple-touch-icon.png',
    tag: 'easylog-test-verification',
    renotify: true,
    data: { url: '/?action=verify_trips', action: 'open_verification' }
  });
};

/**
 * Sends a test push notification to verify setup (backward compatibility)
 */
export const sendTestVerificationNotification = async (
  distanceUnit: 'km' | 'mi' = 'km'
): Promise<boolean> => {
  return sendTestNotification('verification', distanceUnit);
};
