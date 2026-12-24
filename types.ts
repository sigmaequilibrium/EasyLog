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
  registrationNumber?: string;
  trackingMode?: 'camera' | 'gps';
  startLocation?: LocationPoint;
  endLocation?: LocationPoint;
  routeCoordinates?: [number, number][];
  carConnectedAt?: string; // When the car's Bluetooth connected during a trip that was started by hand
  triggerSource?: 'manual' | 'bluetooth' | 'shortcut';
  isCalibration?: boolean;
  calibrationDrift?: number; // Physical reading - app estimated reading
  calibrationReason?: string;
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
  disconnectGracePeriodSeconds?: number; // Grace period (default 25s) to ignore brief disconnects during engine crank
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