export interface LocationPoint {
  latitude: number;
  longitude: number;
  timestamp?: string;
  address?: string;
  accuracy?: number;
}

export interface OdometerReading {
  value: number;
  timestamp: string; // ISO string
  imageUrl?: string; // Base64 or URL
  location?: LocationPoint;
}

export interface Trip {
  id: string;
  start: OdometerReading;
  end?: OdometerReading;
  distance?: number; // Calculated distance
  status: 'active' | 'completed';
  verificationStatus?: 'pending' | 'verified';
  notes?: string;
  clientName?: string;
  tripType?: 'work' | 'personal';
  isTypeChosen?: boolean; // The driver picked the type by hand. The app never changes it then.
  isEndTyped?: boolean; // The driver typed the end reading. The app never changes the readings of a GPS trip then.
  registrationNumber?: string;
  trackingMode?: 'camera' | 'gps';
  startLocation?: LocationPoint;
  endLocation?: LocationPoint;
  routeCoordinates?: [number, number][];
  /**
   * The kilometres before the Android app's own recording began. Its list of drives does not have them. Below 0, the
   * trip began during that recording: then it is what Android had counted before. Always kilometres, never miles.
   */
  kmBeforeCar?: number;
  triggerSource?: 'manual' | 'bluetooth' | 'shortcut';
  isCalibration?: boolean;
  calibrationDrift?: number; // Physical reading - app estimated reading
  calibrationReason?: string;
  recording?: TripRecording;
}

/** The moment at which a trip ends: the driver tapped End Trip, or the car's Bluetooth dropped. */
export interface TripStop {
  time: string; // ISO string
  km: number;
  routePoints: number; // How many places the route had up to there
  location?: LocationPoint; // Missing when the phone did not know exactly where it was
}

/** What the recording of a running trip goes on from after a reload. A finished trip does not have it. */
export interface TripRecording {
  /** The place up to which the distance is counted, and the kilometres up to there */
  countedTo?: { latitude: number; longitude: number; accuracy?: number; time: number; km: number };
  /** What the Android app's own recording has counted, and the kilometres of the trip before it. It begins at 0 whenever the car connects. */
  android?: { km: number; kmBefore: number };
  /** Set while the car's Bluetooth is gone. The trip ends there, unless the car comes back during the grace period. */
  carGone?: TripStop;
  /** When the car came back, or the driver tapped Resume Driving. A drive that Android ended before is a part of this trip. */
  goesOnSince?: string;
}

export interface VehicleCalibrationStatus {
  vehicleReg: string;
  lastCalibrationDate: string | null;
  lastCalibrationOdometer: number | null;
  daysSinceLastCalibration: number;
  isOverdue: boolean;
  intervalDays: number;
}

export interface VehicleBluetoothMapping {
  vehicleReg: string;
  deviceName: string; // Friendly name (e.g. "Toyota Touch 2")
  deviceMacAddress?: string; // Hardware MAC address or unchanging hardware ID (e.g. "00:1A:7D:DA:71:13")
  deviceId?: string; // Web Bluetooth persistent identifier or UUID
  defaultTripType?: 'work' | 'personal';
  autoEndTrip?: boolean;
}

export interface BluetoothConfig {
  enabled: boolean;
  deviceName: string;
  deviceMacAddress?: string; // Primary device MAC address
  vehicleReg: string;
  defaultTripType: 'work' | 'personal';
  autoEndTrip: boolean;
  disconnectGracePeriodSeconds?: number; // Grace period (default 35s) to ignore brief disconnects during engine crank
  vehicleMappings?: VehicleBluetoothMapping[];
}

export interface TrackingSettings {
  mode: 'camera' | 'gps';
  keepScreenAwake: boolean;
  highAccuracy: boolean;
  autoStopAlert: boolean;
}

export interface SavedLocation {
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number; // Geofence radius in meters, default 250m
}

export interface HomeWorkConfig {
  home: SavedLocation;
  work: SavedLocation;
  autoDetectHomeAsPersonal: boolean;
  autoDetectWorkAsBusiness: boolean;
  itinerantWorkerMode?: boolean; // When true, itinerant/mobile workers can claim travel to/from home without auto-forcing to personal
}

export interface TripReason {
  id: string;
  label: string;
  isEnabled: boolean; // Ticked to include in easy-select quick chips
  isCustom?: boolean;
  category?: string;
}

export type WorkProfileType = 
  | 'disability_support' 
  | 'aged_care' 
  | 'allied_health' 
  | 'trades' 
  | 'delivery' 
  | 'sales_consulting' 
  | 'general';

export interface WorkProfileConfig {
  profileType: WorkProfileType;
  reasons: TripReason[];
  itinerantWorkerMode?: boolean;
}

export interface GpsCalibrationConfig {
  filterJitter: boolean;
  minMovementThresholdMeters: number; // minimum distance displacement to filter stationary GPS jitter
  distanceMultiplier: number; // calibration factor (e.g., 1.00, adjustable 0.85 - 1.15 to match physical cluster)
}

export interface Backup {
  id: string;
  timestamp: string;
  tripCount?: number; // Unknown for a file in the backup folder until it is read
  sizeBytes: number;
  unit?: 'km' | 'mi'; // Older snapshots do not have it
  data: Trip[];
}