import React, { useMemo, useState } from 'react';
import { Trip } from '../types';
import { 
  Calendar, 
  Download, 
  FileText, 
  Briefcase, 
  Plus, 
  Pencil, 
  User, 
  XCircle, 
  Filter, 
  Car, 
  Calculator, 
  History, 
  Navigation, 
  MapPin, 
  Bluetooth, 
  Clock, 
  FileCheck, 
  Gauge,
  RotateCcw,
  Search,
  Sparkles,
  Loader2,
  Check,
  AlertCircle
} from 'lucide-react';
import { reverseGeocode, isPlaceholderAddress } from '../services/gpsService';
import { AddressChooserModal } from './AddressChooserModal';

interface TripHistoryProps {
  trips: Trip[];
  activeTrip?: Trip | null;
  onExport: () => void;
  onEdit: (trip: Trip) => void;
  onAddManual: () => void;
  filterType: 'all' | 'work' | 'personal' | 'unverified' | 'gps';
  onFilterTypeChange: (type: 'all' | 'work' | 'personal' | 'unverified' | 'gps') => void;
  startDate: string;
  onStartDateChange: (date: string) => void;
  endDate: string;
  onEndDateChange: (date: string) => void;
  vehicles: string[];
  filterRego: string;
  onFilterRegoChange: (reg: string) => void;
  distanceUnit?: 'km' | 'mi';
  onViewMap?: (trip: Trip) => void;
  onViewAllMap?: () => void;
  onOpenVerificationQueue?: () => void;
  onUpdateTrip?: (updatedTrip: Trip) => void;
  showNotification?: (msg: string, type?: 'success' | 'error') => void;
}

export const TripHistory: React.FC<TripHistoryProps> = ({ 
  trips, 
  activeTrip,
  onExport, 
  onEdit, 
  onAddManual,
  filterType,
  onFilterTypeChange,
  startDate,
  onStartDateChange,
  endDate,
  onEndDateChange,
  vehicles,
  filterRego,
  onFilterRegoChange,
  distanceUnit = 'km',
  onViewMap,
  onViewAllMap,
  onOpenVerificationQueue,
  onUpdateTrip,
  showNotification
}) => {
  
  // Address selection & coordinate re-lookup state
  const [relookingUpTripId, setRelookingUpTripId] = useState<string | null>(null);
  const [relookingUpAll, setRelookingUpAll] = useState(false);
  const [relookupProgress, setRelookupProgress] = useState<{ current: number; total: number } | null>(null);
  const [addressChooserState, setAddressChooserState] = useState<{
    isOpen: boolean;
    trip: Trip;
    targetType: 'start' | 'end';
  } | null>(null);

  // Trips that have GPS coordinates but are missing resolved street addresses
  const tripsNeedingAddressLookup = useMemo(() => {
    return trips.filter(t => {
      const sLat = t.startLocation?.latitude || t.start?.location?.latitude;
      const sLon = t.startLocation?.longitude || t.start?.location?.longitude;
      const sAddr = t.startLocation?.address || t.start?.location?.address || '';

      const eLat = t.endLocation?.latitude || t.end?.location?.latitude;
      const eLon = t.endLocation?.longitude || t.end?.location?.longitude;
      const eAddr = t.endLocation?.address || t.end?.location?.address || '';

      const sNeeds = !!(sLat && sLon && (sLat !== 0 || sLon !== 0) && (!sAddr || isPlaceholderAddress(sAddr)));
      const eNeeds = !!(eLat && eLon && (eLat !== 0 || eLon !== 0) && (!eAddr || isPlaceholderAddress(eAddr)));
      return sNeeds || eNeeds;
    });
  }, [trips]);

  const handleBulkReLookup = async () => {
    if (!onUpdateTrip || tripsNeedingAddressLookup.length === 0) return;
    setRelookingUpAll(true);
    let resolvedCount = 0;

    for (let i = 0; i < tripsNeedingAddressLookup.length; i++) {
      const t = tripsNeedingAddressLookup[i];
      setRelookupProgress({ current: i + 1, total: tripsNeedingAddressLookup.length });

      let updated = false;
      let newStartLocation = t.startLocation || t.start?.location;
      let newEndLocation = t.endLocation || t.end?.location;

      const sLat = t.startLocation?.latitude || t.start?.location?.latitude;
      const sLon = t.startLocation?.longitude || t.start?.location?.longitude;
      const sAddr = t.startLocation?.address || t.start?.location?.address || '';
      if (sLat && sLon && (sLat !== 0 || sLon !== 0) && (!sAddr || isPlaceholderAddress(sAddr))) {
        try {
          const resolved = await reverseGeocode(sLat, sLon, true);
          if (resolved && !isPlaceholderAddress(resolved) && !resolved.includes('°')) {
            newStartLocation = { ...(newStartLocation || { latitude: sLat, longitude: sLon }), address: resolved };
            updated = true;
          }
        } catch {}
      }

      const eLat = t.endLocation?.latitude || t.end?.location?.latitude;
      const eLon = t.endLocation?.longitude || t.end?.location?.longitude;
      const eAddr = t.endLocation?.address || t.end?.location?.address || '';
      if (eLat && eLon && (eLat !== 0 || eLon !== 0) && (!eAddr || isPlaceholderAddress(eAddr))) {
        try {
          const resolved = await reverseGeocode(eLat, eLon, true);
          if (resolved && !isPlaceholderAddress(resolved) && !resolved.includes('°')) {
            newEndLocation = { ...(newEndLocation || { latitude: eLat, longitude: eLon }), address: resolved };
            updated = true;
          }
        } catch {}
      }

      if (updated) {
        resolvedCount++;
        onUpdateTrip({
          ...t,
          startLocation: newStartLocation,
          endLocation: newEndLocation,
          start: {
            ...t.start,
            location: newStartLocation
          },
          end: t.end ? {
            ...t.end,
            location: newEndLocation
          } : undefined
        });
      }
    }

    setRelookingUpAll(false);
    setRelookupProgress(null);
    showNotification?.(`Resolved addresses for ${resolvedCount} trips from GPS coordinates!`, 'success');
  };

  const handleSingleTripReLookup = async (trip: Trip, target: 'start' | 'end' | 'both' = 'both') => {
    if (!onUpdateTrip) return;
    setRelookingUpTripId(trip.id);
    try {
      let updated = false;
      let newStartLocation = trip.startLocation || trip.start?.location;
      let newEndLocation = trip.endLocation || trip.end?.location;

      const sLat = trip.startLocation?.latitude || trip.start?.location?.latitude;
      const sLon = trip.startLocation?.longitude || trip.start?.location?.longitude;
      const sAddr = trip.startLocation?.address || trip.start?.location?.address || '';
      if ((target === 'start' || target === 'both') && sLat && sLon && (sLat !== 0 || sLon !== 0)) {
        const resolved = await reverseGeocode(sLat, sLon, true);
        if (resolved && !isPlaceholderAddress(resolved) && !resolved.includes('°')) {
          newStartLocation = { ...(newStartLocation || { latitude: sLat, longitude: sLon }), address: resolved };
          updated = true;
        }
      }

      const eLat = trip.endLocation?.latitude || trip.end?.location?.latitude;
      const eLon = trip.endLocation?.longitude || trip.end?.location?.longitude;
      const eAddr = trip.endLocation?.address || trip.end?.location?.address || '';
      if ((target === 'end' || target === 'both') && eLat && eLon && (eLat !== 0 || eLon !== 0)) {
        const resolved = await reverseGeocode(eLat, eLon, true);
        if (resolved && !isPlaceholderAddress(resolved) && !resolved.includes('°')) {
          newEndLocation = { ...(newEndLocation || { latitude: eLat, longitude: eLon }), address: resolved };
          updated = true;
        }
      }

      if (updated) {
        onUpdateTrip({
          ...trip,
          startLocation: newStartLocation,
          endLocation: newEndLocation,
          start: {
            ...trip.start,
            location: newStartLocation
          },
          end: trip.end ? {
            ...trip.end,
            location: newEndLocation
          } : undefined
        });
        showNotification?.('Re-looked up and updated address from GPS coordinates!', 'success');
      } else {
        showNotification?.('No street address could be resolved for these coordinates.', 'error');
      }
    } catch (e) {
      showNotification?.('Re-lookup failed. Check internet connection.', 'error');
    } finally {
      setRelookingUpTripId(null);
    }
  };

  // Combine configured vehicles with those found in history
  const allVehicles = useMemo(() => {
    const historyVehicles = trips
      .map(t => t.registrationNumber)
      .filter((r): r is string => !!r && r.trim() !== '');
    
    return Array.from(new Set([...vehicles, ...historyVehicles])).sort();
  }, [trips, vehicles]);

  // First Level Filter: Date & Rego (Used for Stats Calculation)
  // We calculate stats BEFORE filtering by 'Type' so we see the correct Business % vs Total
  const dateRangeTrips = useMemo(() => {
    return trips.filter(trip => {
       // Filter by Rego
       if (filterRego && trip.registrationNumber !== filterRego) return false;

       // Filter by Date Range
       if (!startDate && !endDate) return true;
       const tripDate = new Date(trip.start.timestamp);
       if (startDate) {
         const start = new Date(startDate);
         start.setHours(0, 0, 0, 0);
         if (tripDate < start) return false;
       }
       if (endDate) {
         const end = new Date(endDate);
         end.setHours(23, 59, 59, 999);
         if (tripDate > end) return false;
       }
       return true;
    });
  }, [trips, filterRego, startDate, endDate]);

  // Robust helper to identify any odometer calibration or baseline record
  const isCalibrationRecord = (t: Trip) => !!t.isCalibration || 
    t.clientName?.toLowerCase().includes('calibration') || 
    t.clientName?.toLowerCase().includes('odometer baseline') ||
    t.notes?.toLowerCase().includes('initial odometer baseline') ||
    t.notes?.toLowerCase().includes('calibration baseline') ||
    t.notes?.toLowerCase().includes('cluster alignment') ||
    t.notes?.toLowerCase().includes('baseline calibration');

  // Calculate ATO Stats based on Date Range
  const stats = useMemo(() => {
    // Separate actual driving trips from calibration baseline checkpoints
    const actualDrivingTrips = dateRangeTrips.filter(t => !isCalibrationRecord(t));
    const calibrationTrips = dateRangeTrips.filter(t => isCalibrationRecord(t));

    const totalDist = actualDrivingTrips.reduce((acc, t) => acc + (t.distance || 0), 0);
    const workDist = actualDrivingTrips
      .filter(t => (t.tripType || 'work') === 'work')
      .reduce((acc, t) => acc + (t.distance || 0), 0);
    const personalDist = actualDrivingTrips
      .filter(t => (t.tripType || 'work') === 'personal')
      .reduce((acc, t) => acc + (t.distance || 0), 0);
    
    const businessPercent = totalDist > 0 ? (workDist / totalDist) * 100 : 0;
    const totalTrips = actualDrivingTrips.length;
    const calibrationCount = calibrationTrips.length;
    const pendingCount = actualDrivingTrips.filter(t => t.verificationStatus === 'pending').length;
    const pendingDist = actualDrivingTrips
      .filter(t => t.verificationStatus === 'pending')
      .reduce((acc, t) => acc + (t.distance || 0), 0);
    const gpsCount = actualDrivingTrips.filter(t => t.trackingMode === 'gps' || t.triggerSource === 'bluetooth').length;
    const totalGpsInHistory = trips.filter(t => !isCalibrationRecord(t) && (t.trackingMode === 'gps' || t.triggerSource === 'bluetooth')).length;
    const tripsInOtherVehicles = filterRego ? trips.filter(t => !isCalibrationRecord(t) && t.registrationNumber && t.registrationNumber !== filterRego).length : 0;
    
    return {
      totalDist,
      workDist,
      personalDist,
      businessPercent,
      totalTrips,
      calibrationCount,
      pendingCount,
      pendingDist,
      gpsCount,
      totalGpsInHistory,
      tripsInOtherVehicles
    };
  }, [dateRangeTrips, trips, filterRego]);

  // Second Level Filter: Type (for display list)
  const displayTrips = dateRangeTrips.filter(trip => {
    if (filterType === 'unverified') return trip.verificationStatus === 'pending';
    if (filterType === 'gps') return trip.trackingMode === 'gps' || trip.triggerSource === 'bluetooth';
    return filterType === 'all' || (trip.tripType || 'work') === filterType;
  });

  // Sort by newest first
  const sortedTrips = [...displayTrips].sort((a, b) => 
    new Date(b.start.timestamp).getTime() - new Date(a.start.timestamp).getTime()
  );

  const clearDates = () => {
    onStartDateChange('');
    onEndDateChange('');
  };

  const clearAllFilters = () => {
    onFilterTypeChange('all');
    onFilterRegoChange('');
    clearDates();
  };

  const unitLabel = distanceUnit === 'km' ? 'Km' : 'Mi';

  // Detect Device Locale
  const locale = typeof navigator !== 'undefined' ? navigator.language : undefined;
  
  // Helper to format YYYY-MM-DD input strings to Local Display Date
  const formatRangeDate = (d: string) => {
    if(!d) return '';
    const [y, m, dNum] = d.split('-').map(Number);
    return new Date(y, m-1, dNum).toLocaleDateString(locale);
  };

  return (
    <div className="space-y-4">
      {/* Active GPS Drive in Progress Notification Banner */}
      {activeTrip && (
        <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-100/60 border border-emerald-300 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-xs animate-fade-in">
          <div className="flex items-center space-x-3">
            <span className="relative flex h-3.5 w-3.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-emerald-600"></span>
            </span>
            <div>
              <div className="text-xs font-bold text-emerald-950 flex flex-wrap items-center gap-1.5">
                <Navigation size={13} className="text-emerald-700" />
                <span>Active GPS Drive Currently Tracking</span>
                {activeTrip.registrationNumber && (
                  <span className="font-mono text-[10.5px] bg-emerald-200/80 text-emerald-900 px-2 py-0.5 rounded-md font-bold">
                    {activeTrip.registrationNumber}
                  </span>
                )}
                {activeTrip.triggerSource === 'bluetooth' && (
                  <span className="text-[10px] bg-blue-100 text-blue-800 px-1.5 py-0.2 rounded font-semibold flex items-center gap-0.5">
                    <Bluetooth size={10} />
                    Car BT Auto
                  </span>
                )}
              </div>
              <p className="text-[11px] text-emerald-800 mt-0.5">
                Your drive is live in the HUD above! When you reach your destination or disconnect Bluetooth, it automatically finalizes and appears in this history list.
              </p>
            </div>
          </div>
          {onViewMap && (
            <button
              type="button"
              onClick={() => onViewMap(activeTrip)}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 shadow-2xs shrink-0 self-start sm:self-auto"
            >
              <Navigation size={12} />
              <span>View Live Route</span>
            </button>
          )}
        </div>
      )}

      <div className="flex flex-col gap-4">
        {/* Header and Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-semibold text-gray-800">Trip History</h3>
            <span className="text-xs font-bold text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
              {displayTrips.length} {displayTrips.length === 1 ? 'trip' : 'trips'}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {onOpenVerificationQueue && (
              <button
                type="button"
                onClick={onOpenVerificationQueue}
                className={`flex items-center text-sm font-medium transition-colors px-3 py-1.5 rounded-lg border shadow-xs ${
                  stats.pendingCount > 0 
                    ? 'bg-amber-500 hover:bg-amber-600 text-white border-amber-600 font-bold' 
                    : 'bg-white hover:bg-gray-50 text-gray-700 border-gray-200'
                }`}
                title="Review uncommitted trips before final logbook commit"
              >
                <FileCheck size={14} className="mr-1.5" />
                <span>Verification ({stats.pendingCount})</span>
              </button>
            )}
            {onViewAllMap && (
              <button
                type="button"
                onClick={onViewAllMap}
                disabled={trips.length === 0}
                className="flex items-center text-sm text-emerald-700 hover:text-emerald-800 font-medium transition-colors bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 px-3 py-1.5 rounded-lg border border-emerald-200 shadow-xs"
              >
                <Navigation size={14} className="mr-1.5 text-emerald-600" />
                Map View
              </button>
            )}
            {tripsNeedingAddressLookup.length > 0 && onUpdateTrip && (
              <button
                type="button"
                onClick={handleBulkReLookup}
                disabled={relookingUpAll}
                className="flex items-center text-sm text-indigo-700 hover:text-indigo-800 font-medium transition-colors bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 px-3 py-1.5 rounded-lg border border-indigo-200 shadow-xs"
                title="Re-lookup missing addresses from saved GPS coordinates"
              >
                {relookingUpAll ? (
                  <>
                    <Loader2 size={14} className="mr-1.5 text-indigo-600 animate-spin" />
                    <span>Resolving ({relookupProgress?.current}/{relookupProgress?.total})...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw size={14} className="mr-1.5 text-indigo-600" />
                    <span>Re-lookup Coordinates ({tripsNeedingAddressLookup.length})</span>
                  </>
                )}
              </button>
            )}
            <button 
              onClick={onAddManual}
              className="flex items-center text-sm text-gray-700 hover:text-indigo-600 font-medium transition-colors bg-white border border-gray-200 hover:border-indigo-300 px-3 py-1.5 rounded-lg shadow-sm"
            >
              <Plus size={14} className="mr-1.5" />
              Add Trip
            </button>
            <button 
              onClick={onExport}
              disabled={displayTrips.length === 0}
              className="flex items-center text-sm text-indigo-600 hover:text-indigo-800 font-medium transition-colors bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 disabled:cursor-not-allowed px-3 py-1.5 rounded-lg"
            >
              <Download size={14} className="mr-1.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* ATO Logbook Calculator Card */}
        {startDate && endDate && (
           <div className="bg-gradient-to-br from-gray-900 to-gray-800 rounded-xl p-4 text-white shadow-lg border border-gray-700">
              <div className="flex items-center justify-between mb-3 border-b border-gray-700 pb-2">
                 <div className="flex items-center text-sm font-semibold text-gray-300">
                    <Calculator size={16} className="mr-2 text-green-400" />
                    Logbook Summary
                 </div>
                 <div className="flex items-center space-x-2">
                    {stats.pendingCount > 0 && onOpenVerificationQueue && (
                      <button
                        type="button"
                        onClick={onOpenVerificationQueue}
                        className="text-[10px] bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 px-2 py-0.5 rounded-full font-bold transition flex items-center"
                        title="Trips requiring verification"
                      >
                        ● {stats.pendingCount} unverified
                      </button>
                    )}
                    <div className="text-xs bg-gray-700 px-2 py-1 rounded text-gray-300">
                       {formatRangeDate(startDate)} - {formatRangeDate(endDate)}
                    </div>
                 </div>
              </div>
              <div className="grid grid-cols-4 gap-2 text-center divide-x divide-gray-700">
                 <div>
                    <div className="text-xl font-bold">{stats.totalTrips}</div>
                    <div className="text-[10px] text-gray-400 uppercase tracking-wide mt-1">Trips</div>
                 </div>
                 <div>
                    <div className="text-xl font-bold">{stats.totalDist.toLocaleString()}</div>
                    <div className="text-[10px] text-gray-400 uppercase tracking-wide mt-1">Total {unitLabel}</div>
                 </div>
                 <div>
                    <div className="text-xl font-bold text-indigo-400">{stats.workDist.toLocaleString()}</div>
                    <div className="text-[10px] text-gray-400 uppercase tracking-wide mt-1">Work {unitLabel}</div>
                 </div>
                 <div>
                    <div className="text-xl font-bold text-green-400">{stats.businessPercent.toFixed(0)}%</div>
                    <div className="text-[10px] text-gray-400 uppercase tracking-wide mt-1">Biz Use</div>
                 </div>
              </div>

              {/* Live Calculation Note for Unverified Queue */}
              {stats.pendingCount > 0 && (
                <div className="mt-3 pt-2.5 border-t border-gray-700/80 flex items-center justify-between text-[11px] text-amber-300/95">
                  <div className="flex items-center space-x-1.5">
                    <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse shrink-0"></span>
                    <span>Live total includes <strong>{stats.pendingCount} unverified trip{stats.pendingCount === 1 ? '' : 's'}</strong> ({stats.pendingDist.toLocaleString()} {unitLabel})</span>
                  </div>
                  {onOpenVerificationQueue && (
                    <button
                      type="button"
                      onClick={onOpenVerificationQueue}
                      className="font-bold underline text-amber-200 hover:text-white transition shrink-0 ml-2"
                    >
                      Review Queue →
                    </button>
                  )}
                </div>
              )}

              {/* Calibration Baseline Note (Kept separate from travel distance) */}
              {stats.calibrationCount > 0 && (
                <div className="mt-2.5 pt-2 border-t border-gray-700/60 flex items-center justify-between text-[11px] text-purple-300">
                  <div className="flex items-center space-x-1.5">
                    <span className="h-2 w-2 rounded-full bg-purple-400 shrink-0"></span>
                    <span>
                      <strong>{stats.calibrationCount} Odometer Calibration Baseline{stats.calibrationCount === 1 ? '' : 's'}</strong> recorded — kept separate from travel distance to protect business percentage.
                    </span>
                  </div>
                </div>
              )}
           </div>
        )}

        {/* Unified Filter Section */}
        <div className="bg-white border border-gray-200 p-3 rounded-xl shadow-sm flex flex-col gap-3">
            <div className="flex items-center text-xs font-semibold text-gray-400 uppercase tracking-wider mb-1">
                <Filter size={12} className="mr-1.5" />
                Filters
            </div>
            
            <div className="flex flex-col gap-3">
                {/* Type Filter */}
                <div className="flex p-1 bg-gray-100 rounded-lg shrink-0 overflow-x-auto gap-0.5">
                  <button 
                      onClick={() => onFilterTypeChange('all')}
                      className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${
                        filterType === 'all' 
                          ? 'bg-white text-gray-800 shadow-sm' 
                          : 'text-gray-500 hover:text-gray-700'
                      }`}
                  >
                      All
                  </button>
                  {stats.pendingCount > 0 && (
                    <button 
                        onClick={() => onFilterTypeChange('unverified')}
                        className={`px-2.5 py-1.5 text-xs font-bold rounded-md transition-all flex items-center justify-center space-x-1 ${
                          filterType === 'unverified' 
                            ? 'bg-amber-500 text-white shadow-sm' 
                            : 'text-amber-800 bg-amber-100 hover:bg-amber-200'
                        }`}
                        title="View trips requiring verification"
                    >
                        <Clock size={11} />
                        <span>Needs Review ({stats.pendingCount})</span>
                    </button>
                  )}
                  {/* Dedicated Auto & GPS Filter Pill */}
                  <button 
                      onClick={() => onFilterTypeChange('gps')}
                      className={`px-2.5 py-1.5 text-xs font-bold rounded-md transition-all flex items-center justify-center space-x-1 ${
                        filterType === 'gps' 
                          ? 'bg-emerald-600 text-white shadow-sm' 
                          : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                      }`}
                      title="Show auto-saved GPS and car Bluetooth drives"
                  >
                      <Navigation size={11} />
                      <span>Auto & GPS ({stats.gpsCount})</span>
                  </button>
                  <button 
                      onClick={() => onFilterTypeChange('work')}
                      className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all flex items-center justify-center ${
                        filterType === 'work' 
                          ? 'bg-white text-indigo-600 shadow-sm' 
                          : 'text-gray-500 hover:text-gray-700'
                      }`}
                  >
                      <Briefcase size={12} className="mr-1.5" />
                      Work
                  </button>
                  <button 
                      onClick={() => onFilterTypeChange('personal')}
                      className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all flex items-center justify-center ${
                        filterType === 'personal' 
                          ? 'bg-white text-green-600 shadow-sm' 
                          : 'text-gray-500 hover:text-gray-700'
                      }`}
                  >
                      <User size={12} className="mr-1.5" />
                      Personal
                  </button>
                </div>

                {/* Rego Filter */}
                <div className="relative shrink-0">
                   <div className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400">
                      <Car size={14} />
                   </div>
                   <select
                      value={filterRego}
                      onChange={(e) => onFilterRegoChange(e.target.value)}
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-lg text-gray-700 focus:ring-1 focus:ring-indigo-500 outline-none h-full appearance-none font-medium"
                   >
                      <option value="">All Vehicles</option>
                      {allVehicles.map(v => (
                         <option key={v} value={v}>{v}</option>
                      ))}
                   </select>
                </div>

                {/* Date Filter */}
                <div className="flex items-center gap-2 grow overflow-x-auto">
                    <input 
                        type="date" 
                        value={startDate}
                        onChange={(e) => onStartDateChange(e.target.value)}
                        className="px-3 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-lg text-gray-700 focus:ring-1 focus:ring-indigo-500 outline-none w-full sm:w-auto"
                        placeholder="Start Date"
                    />
                    <span className="text-gray-400 font-light">-</span>
                    <input 
                        type="date" 
                        value={endDate}
                        onChange={(e) => onEndDateChange(e.target.value)}
                        className="px-3 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-lg text-gray-700 focus:ring-1 focus:ring-indigo-500 outline-none w-full sm:w-auto"
                        placeholder="End Date"
                    />
                    {(startDate || endDate || filterType !== 'all' || filterRego) && (
                        <button 
                            onClick={clearAllFilters}
                            className="text-gray-400 hover:text-red-500 transition-colors p-1"
                            title="Clear All Filters"
                        >
                            <XCircle size={16} />
                        </button>
                    )}
                </div>
            </div>

            {/* Explanatory Alerts for Active Filters */}
            {filterRego && (
              <div className="bg-blue-50/70 border border-blue-100 rounded-lg px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs text-blue-900">
                <div className="flex items-center space-x-1.5">
                  <Car size={13} className="text-blue-600 shrink-0" />
                  <span>
                    Filtered to vehicle <strong>{filterRego}</strong> ({displayTrips.length} matching).
                    {stats.tripsInOtherVehicles > 0 && (
                      <span className="text-blue-700 ml-1">
                        ({stats.tripsInOtherVehicles} trip{stats.tripsInOtherVehicles === 1 ? '' : 's'} recorded under other vehicle registrations).
                      </span>
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onFilterRegoChange('')}
                  className="font-bold underline text-blue-700 hover:text-blue-900 self-start sm:self-auto"
                >
                  Show All Vehicles
                </button>
              </div>
            )}

            {/* Notification if Auto-Saved GPS Trips exist outside current filter */}
            {stats.totalGpsInHistory > 0 && stats.gpsCount === 0 && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs text-emerald-950">
                <div className="flex items-center space-x-1.5">
                  <Navigation size={13} className="text-emerald-600 shrink-0" />
                  <span>
                    <strong>{stats.totalGpsInHistory} auto-saved GPS trip{stats.totalGpsInHistory === 1 ? '' : 's'}</strong> exist in your logbook, but {stats.totalGpsInHistory === 1 ? 'is' : 'are'} currently hidden by active date or vehicle filters.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onFilterTypeChange('gps');
                    onFilterRegoChange('');
                    clearDates();
                  }}
                  className="font-bold underline text-emerald-700 hover:text-emerald-900 self-start sm:self-auto text-[11px]"
                >
                  Show All Auto-Saved Trips
                </button>
              </div>
            )}

            {/* Notification if Unverified Trips Exist */}
            {stats.pendingCount > 0 && filterType !== 'unverified' && (
              <div className="bg-amber-50/80 border border-amber-200 rounded-lg px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs text-amber-900">
                <div className="flex items-center space-x-1.5">
                  <Clock size={13} className="text-amber-600 shrink-0" />
                  <span>
                    <strong>{stats.pendingCount} auto-saved trip{stats.pendingCount === 1 ? '' : 's'}</strong> in the Verification Queue awaiting ATO review.
                  </span>
                </div>
                <div className="flex items-center space-x-2 self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={() => onFilterTypeChange('unverified')}
                    className="font-bold underline text-amber-800 hover:text-amber-950 text-[11px]"
                  >
                    View in List
                  </button>
                  {onOpenVerificationQueue && (
                    <button
                      type="button"
                      onClick={onOpenVerificationQueue}
                      className="px-2 py-0.5 bg-amber-600 hover:bg-amber-700 text-white rounded text-[10.5px] font-bold shadow-2xs"
                    >
                      Review Queue
                    </button>
                  )}
                </div>
              </div>
            )}
        </div>
      </div>

      {/* Empty State for No Trips at all (when no filter is applied) */}
      {trips.length === 0 && (
        <div className="flex flex-col items-center justify-center py-12 text-gray-400 bg-white rounded-xl border border-dashed border-gray-300">
          <FileText size={48} className="mb-4 opacity-20" />
          <p className="font-semibold text-gray-600">No completed trips in logbook yet.</p>
          <p className="text-xs text-gray-400 mt-1 max-w-sm text-center">
            {activeTrip
              ? 'A GPS trip is currently running above. Tap "End Trip" in the HUD to finalize it.'
              : 'Start a drive with "Start GPS Trip" or connect to your car Bluetooth to automatically log trips.'}
          </p>
          <button onClick={onAddManual} className="mt-4 text-indigo-600 text-sm font-semibold hover:underline">
            Add a trip manually
          </button>
        </div>
      )}

      {/* Empty State for No Matches in Filter */}
      {trips.length > 0 && displayTrips.length === 0 && (
        <div className="flex flex-col items-center justify-center py-10 px-4 text-gray-500 bg-white rounded-xl border border-dashed border-gray-300 text-center space-y-2">
          <Filter size={32} className="opacity-25 mx-auto" />
          <p className="text-sm font-bold text-gray-700">No trips match your current filters.</p>
          <div className="text-xs text-gray-500 max-w-md space-y-1">
            {filterRego && (
              <p>
                • You are currently filtering for vehicle <strong>{filterRego}</strong>. Trips may be logged under another vehicle or without a registration.
              </p>
            )}
            {(startDate || endDate) && (
              <p>• A date range filter is active ({formatRangeDate(startDate)} to {formatRangeDate(endDate)}).</p>
            )}
            {filterType !== 'all' && (
              <p>• Category filter is set to <strong>{filterType}</strong>.</p>
            )}
            {activeTrip && (
              <p className="text-emerald-700 font-medium">
                • A trip is currently active in the HUD above and has not been ended yet.
              </p>
            )}
            {stats.pendingCount > 0 && (
              <p className="text-amber-700 font-medium">
                • You have <strong>{stats.pendingCount}</strong> trip(s) in the Verification Queue.
              </p>
            )}
            {stats.totalGpsInHistory > 0 && (
              <p className="text-emerald-700 font-medium">
                • You have <strong>{stats.totalGpsInHistory}</strong> auto-saved GPS/Bluetooth trip(s) recorded in your logbook.
              </p>
            )}
          </div>
          <div className="pt-2 flex flex-wrap gap-2 justify-center">
            {stats.totalGpsInHistory > 0 && (
              <button
                type="button"
                onClick={() => {
                  onFilterTypeChange('gps');
                  onFilterRegoChange('');
                  clearDates();
                }}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition shadow-xs flex items-center gap-1.5"
              >
                <Navigation size={13} />
                <span>Show All {stats.totalGpsInHistory} Auto-Saved GPS Trips</span>
              </button>
            )}
            <button
              type="button"
              onClick={clearAllFilters}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition shadow-xs"
            >
              Clear All Filters & Show All {trips.length} Trips
            </button>
            {onOpenVerificationQueue && stats.pendingCount > 0 && (
              <button
                type="button"
                onClick={onOpenVerificationQueue}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-xl transition shadow-xs"
              >
                Open Verification Queue ({stats.pendingCount})
              </button>
            )}
          </div>
        </div>
      )}

      {sortedTrips.map((trip) => {
        const isPending = trip.verificationStatus === 'pending';
        return (
        <div key={trip.id} className={`bg-white rounded-xl shadow-sm border overflow-hidden group transition ${
          isPending ? 'border-amber-300 border-l-4 border-l-amber-500 bg-amber-50/15' : 'border-gray-100'
        }`}>
          <div className="p-4">
            {/* Badges on the left, distance and buttons on the right, then client and addresses over the full width */}
            <div className="flex flex-wrap justify-between items-start gap-x-2 gap-y-1 mb-3">
              <div className="contents">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                   {/* Verification Status Badge */}
                   {isPending && (
                     <button
                       type="button"
                       onClick={() => onOpenVerificationQueue?.()}
                       className="flex items-center text-[10px] font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 px-2 py-0.5 rounded-full border border-amber-300 transition shadow-2xs"
                       title="Requires verification before final logbook commit"
                     >
                       <Clock size={10} className="mr-1 text-amber-700" />
                       Awaiting Verification
                     </button>
                   )}

                   {/* ATO Calibration Entry Badge */}
                   {isCalibrationRecord(trip) && (
                     <span
                       className="flex items-center text-[10px] font-bold text-amber-900 bg-amber-100/90 px-2 py-0.5 rounded-full border border-amber-300 shadow-2xs"
                       title="ATO Odometer Calibration & Baseline Sync (Kept separate from travel distance)"
                     >
                       <Gauge size={10} className="mr-1 text-amber-700" />
                       ATO Calibration Sync
                     </span>
                   )}

                   {/* Trip Type Badge */}
                   <span className={`flex items-center text-xs font-semibold px-2 py-1 rounded ${
                      trip.tripType === 'personal' 
                        ? 'bg-green-100 text-green-700' 
                        : 'bg-indigo-100 text-indigo-700'
                   }`}>
                      {trip.tripType === 'personal' ? <User size={12} className="mr-1" /> : <Briefcase size={12} className="mr-1" />}
                      {trip.tripType === 'personal' ? 'Personal' : 'Work'}
                   </span>

                   {/* Tracking Mode Badge */}
                   {trip.trackingMode === 'gps' && (
                     <span className="flex items-center text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                       <Navigation size={10} className="mr-1 text-emerald-600" />
                       GPS
                     </span>
                   )}

                   {/* Car Bluetooth Badge */}
                   {trip.triggerSource === 'bluetooth' && (
                     <span className="flex items-center text-[10px] font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                       <Bluetooth size={10} className="mr-1 text-blue-600" />
                       Car BT
                     </span>
                   )}

                   {/* Registration Badge */}
                   {trip.registrationNumber && (
                     <span className="flex items-center text-xs font-mono text-gray-600 bg-gray-100 px-2 py-1 rounded border border-gray-200">
                        {trip.registrationNumber}
                     </span>
                   )}

                   <div className="flex items-center text-xs text-gray-500 font-medium bg-gray-50 px-2 py-1 rounded w-fit">
                    <Calendar size={12} className="mr-1" />
                    {new Date(trip.start.timestamp).toLocaleDateString(locale)}
                  </div>
                </div>
                
                {trip.clientName && (
                  <div className="order-1 w-full flex items-center text-xs font-semibold text-gray-700 mt-1 ml-1">
                    <Briefcase size={12} className="mr-1.5 text-gray-400" />
                    {trip.clientName}
                  </div>
                )}

                {/* Route Addresses / Re-lookup / Choose Address */}
                {(() => {
                  const sLat = trip.startLocation?.latitude || trip.start?.location?.latitude;
                  const sLon = trip.startLocation?.longitude || trip.start?.location?.longitude;
                  const sAddr = trip.startLocation?.address || trip.start?.location?.address || '';

                  const eLat = trip.endLocation?.latitude || trip.end?.location?.latitude;
                  const eLon = trip.endLocation?.longitude || trip.end?.location?.longitude;
                  const eAddr = trip.endLocation?.address || trip.end?.location?.address || '';

                  const hasSCoords = !!(sLat && sLon && (sLat !== 0 || sLon !== 0));
                  const hasECoords = !!(eLat && eLon && (eLat !== 0 || eLon !== 0));

                  const sIsPlaceholder = !sAddr || isPlaceholderAddress(sAddr);
                  const eIsPlaceholder = !eAddr || isPlaceholderAddress(eAddr);

                  const needsLookup = (hasSCoords && sIsPlaceholder) || (hasECoords && eIsPlaceholder);
                  const isCurrentRelookingUp = relookingUpTripId === trip.id;

                  const startDisplay = sAddr && !sIsPlaceholder ? sAddr : (hasSCoords ? `GPS: ${sLat!.toFixed(4)}, ${sLon!.toFixed(4)}` : 'No Start Address');
                  const endDisplay = eAddr && !eIsPlaceholder ? eAddr : (hasECoords ? `GPS: ${eLat!.toFixed(4)}, ${eLon!.toFixed(4)}` : 'No Destination Address');

                  return (
                    <div className="order-1 w-full space-y-1.5 mt-1.5 ml-0.5 text-xs">
                      {/* Route Line with Clickable Start and End Address Links */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {/* Start Address / Coords */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onUpdateTrip) {
                              setAddressChooserState({ isOpen: true, trip, targetType: 'start' });
                            }
                          }}
                          className={`flex items-center text-left px-2 py-0.5 rounded-md border transition max-w-[220px] truncate ${
                            sIsPlaceholder
                              ? 'bg-amber-50 hover:bg-emerald-50 text-amber-900 border-amber-300 font-semibold'
                              : 'bg-white hover:bg-gray-50 text-gray-800 border-gray-200'
                          }`}
                          title={sIsPlaceholder ? 'Tap to choose or re-lookup start address' : `Start: ${sAddr} (tap to edit)`}
                        >
                          <span className="w-2 h-2 rounded-full bg-emerald-500 mr-1.5 shrink-0" />
                          <span className="truncate text-[11px]">{startDisplay}</span>
                        </button>

                        <span className="text-gray-400 font-bold">→</span>

                        {/* Destination Address / Coords */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onUpdateTrip) {
                              setAddressChooserState({ isOpen: true, trip, targetType: 'end' });
                            }
                          }}
                          className={`flex items-center text-left px-2 py-0.5 rounded-md border transition max-w-[220px] truncate ${
                            eIsPlaceholder
                              ? 'bg-amber-50 hover:bg-rose-50 text-amber-900 border-amber-300 font-semibold'
                              : 'bg-white hover:bg-gray-50 text-gray-800 border-gray-200'
                          }`}
                          title={eIsPlaceholder ? 'Tap to choose or re-lookup destination address' : `Destination: ${eAddr} (tap to edit)`}
                        >
                          <span className="w-2 h-2 rounded-full bg-rose-500 mr-1.5 shrink-0" />
                          <span className="truncate text-[11px]">{endDisplay}</span>
                        </button>

                        {/* View on Map Button */}
                        {onViewMap && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onViewMap(trip);
                            }}
                            className="p-1 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 rounded transition"
                            title="View GPS Route on Map"
                          >
                            <MapPin size={13} />
                          </button>
                        )}
                      </div>

                      {/* Prominent Missing Address / Coordinates Only Banner */}
                      {onUpdateTrip && (sIsPlaceholder || eIsPlaceholder) && (
                        <div className="bg-amber-50/80 border border-amber-200/90 rounded-xl p-2.5 text-xs space-y-1.5 animate-fade-in shadow-2xs">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-amber-950 flex items-center text-[10.5px]">
                              <AlertCircle size={12} className="mr-1.5 text-amber-600 shrink-0" />
                              {sIsPlaceholder && eIsPlaceholder
                                ? 'No street address identified for Start & Destination'
                                : sIsPlaceholder
                                  ? 'Start address missing (GPS coordinates saved)'
                                  : 'Destination address missing (GPS coordinates saved)'}
                            </span>
                            <span className="text-[10px] text-amber-700 font-semibold uppercase tracking-wider">
                              Choose or Re-lookup
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {/* Start Missing Actions */}
                            {sIsPlaceholder && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setAddressChooserState({ isOpen: true, trip, targetType: 'start' });
                                  }}
                                  className="px-2 py-0.5 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-md text-[10.5px] font-bold transition flex items-center space-x-1 shadow-2xs"
                                >
                                  <Search size={10} className="text-emerald-600" />
                                  <span>Choose Start</span>
                                </button>

                                {hasSCoords && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleSingleTripReLookup(trip, 'start');
                                    }}
                                    disabled={isCurrentRelookingUp}
                                    className="px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-md text-[10.5px] font-bold transition flex items-center space-x-1 shadow-2xs"
                                    title={`Re-query street address from saved start coordinates (${sLat?.toFixed(4)}, ${sLon?.toFixed(4)})`}
                                  >
                                    {isCurrentRelookingUp ? (
                                      <Loader2 size={10} className="animate-spin text-indigo-600" />
                                    ) : (
                                      <RotateCcw size={10} className="text-indigo-600" />
                                    )}
                                    <span>Re-lookup Start</span>
                                  </button>
                                )}
                              </div>
                            )}

                            {/* End Missing Actions */}
                            {eIsPlaceholder && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setAddressChooserState({ isOpen: true, trip, targetType: 'end' });
                                  }}
                                  className="px-2 py-0.5 bg-white hover:bg-rose-50 text-rose-800 border border-rose-300 rounded-md text-[10.5px] font-bold transition flex items-center space-x-1 shadow-2xs"
                                >
                                  <Search size={10} className="text-rose-600" />
                                  <span>Choose Destination</span>
                                </button>

                                {hasECoords && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleSingleTripReLookup(trip, 'end');
                                    }}
                                    disabled={isCurrentRelookingUp}
                                    className="px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-md text-[10.5px] font-bold transition flex items-center space-x-1 shadow-2xs"
                                    title={`Re-query street address from saved destination coordinates (${eLat?.toFixed(4)}, ${eLon?.toFixed(4)})`}
                                  >
                                    {isCurrentRelookingUp ? (
                                      <Loader2 size={10} className="animate-spin text-indigo-600" />
                                    ) : (
                                      <RotateCcw size={10} className="text-indigo-600" />
                                    )}
                                    <span>Re-lookup End</span>
                                  </button>
                                )}
                              </div>
                            )}

                            {/* Re-lookup Both if both have coordinates */}
                            {hasSCoords && hasECoords && sIsPlaceholder && eIsPlaceholder && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSingleTripReLookup(trip, 'both');
                                }}
                                disabled={isCurrentRelookingUp}
                                className="px-2.5 py-0.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white rounded-md text-[10.5px] font-bold transition flex items-center space-x-1 shadow-2xs ml-auto"
                              >
                                {isCurrentRelookingUp ? (
                                  <Loader2 size={10} className="animate-spin" />
                                ) : (
                                  <RotateCcw size={10} />
                                )}
                                <span>Re-lookup Both Coordinates</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div className="text-right shrink-0">
                <div className="flex flex-col items-end">
                  {isCalibrationRecord(trip) ? (
                    <div className="flex flex-col items-end">
                      <span className="text-xs font-bold text-purple-700 bg-purple-50 border border-purple-200 px-2.5 py-1 rounded-lg flex items-center gap-1 shadow-2xs">
                        <Gauge size={13} className="text-purple-600" />
                        Baseline Sync
                      </span>
                      <span className="text-[10.5px] text-gray-500 font-medium mt-0.5">
                        {trip.calibrationDrift !== undefined && trip.calibrationDrift !== 0
                          ? `Drift: ${trip.calibrationDrift > 0 ? '+' : ''}${trip.calibrationDrift} ${distanceUnit}`
                          : '0 travel distance (Baseline)'}
                      </span>
                    </div>
                  ) : (
                    <div className="text-xl font-bold text-indigo-600">
                      {trip.distance?.toLocaleString()} <span className="text-sm font-normal text-gray-500">{distanceUnit}</span>
                    </div>
                  )}
                  {/* On verified trips the buttons wait for the mouse, but a touch screen has none, so there they always show */}
                  <div className={`flex gap-1 mt-1 ${isPending ? '' : '[@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'} transition-opacity`}>
                    {isPending && onOpenVerificationQueue && (
                      <button
                        type="button"
                        onClick={onOpenVerificationQueue}
                        className="px-2 py-1 text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 rounded-md transition shadow-2xs flex items-center space-x-1"
                        title="Review and verify this trip"
                      >
                        <Clock size={11} />
                        <span>Verify</span>
                      </button>
                    )}
                    {onViewMap && (
                      <button
                        onClick={() => onViewMap(trip)}
                        className="p-1.5 text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-md transition"
                        title="View Route Map & AI Tags"
                      >
                        <Navigation size={14} />
                      </button>
                    )}
                    <button 
                      onClick={() => onEdit(trip)}
                      className="p-1.5 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-md transition"
                      title="Edit Trip"
                    >
                      <Pencil size={14} />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-sm">
              <div className="space-y-1">
                <div className="text-gray-400 text-xs uppercase tracking-wider font-semibold">Start</div>
                <div className="font-medium text-gray-800">{trip.start.value.toLocaleString()}</div>
                <div className="text-xs text-gray-400">
                  {new Date(trip.start.timestamp).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                </div>
              </div>
              
              <div className="space-y-1 text-right border-l pl-4 border-gray-100">
                <div className="text-gray-400 text-xs uppercase tracking-wider font-semibold">Finish</div>
                <div className="font-medium text-gray-800">{trip.end?.value.toLocaleString() || '-'}</div>
                 <div className="text-xs text-gray-400">
                  {trip.end ? new Date(trip.end.timestamp).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : '-'}
                </div>
              </div>
            </div>
          </div>
          
          {trip.notes && (
            <div className="px-4 py-3 bg-gray-50 border-t border-gray-100 text-sm text-gray-600 flex items-start">
              <FileText size={14} className="mr-2 mt-0.5 text-gray-400 shrink-0" />
              <p>{trip.notes}</p>
            </div>
          )}
        </div>
        );
      })}

      {/* Address Chooser Modal */}
      {addressChooserState && (
        <AddressChooserModal
          isOpen={addressChooserState.isOpen}
          onClose={() => setAddressChooserState(null)}
          title={`Choose ${addressChooserState.targetType === 'start' ? 'Start' : 'Destination'} Address`}
          targetType={addressChooserState.targetType}
          currentAddress={
            addressChooserState.targetType === 'start'
              ? (addressChooserState.trip.startLocation?.address || addressChooserState.trip.start?.location?.address || '')
              : (addressChooserState.trip.endLocation?.address || addressChooserState.trip.end?.location?.address || '')
          }
          coordinates={
            addressChooserState.targetType === 'start'
              ? (addressChooserState.trip.startLocation || addressChooserState.trip.start?.location)
              : (addressChooserState.trip.endLocation || addressChooserState.trip.end?.location)
          }
          startAddress={addressChooserState.trip.startLocation?.address || addressChooserState.trip.start?.location?.address || ''}
          endAddress={addressChooserState.trip.endLocation?.address || addressChooserState.trip.end?.location?.address || ''}
          startCoordinates={addressChooserState.trip.startLocation || addressChooserState.trip.start?.location}
          endCoordinates={addressChooserState.trip.endLocation || addressChooserState.trip.end?.location}
          allTrips={trips}
          onSelectAddress={(chosenAddr, newCoords, target) => {
            if (!onUpdateTrip) return;
            const t = addressChooserState.trip;
            const isStart = (target || addressChooserState.targetType) === 'start';

            const updatedStartLocation = isStart
              ? {
                  ...(t.startLocation || t.start?.location || { latitude: 0, longitude: 0 }),
                  ...(newCoords || {}),
                  address: chosenAddr
                }
              : t.startLocation;

            const updatedEndLocation = !isStart
              ? {
                  ...(t.endLocation || t.end?.location || { latitude: 0, longitude: 0 }),
                  ...(newCoords || {}),
                  address: chosenAddr
                }
              : t.endLocation;

            onUpdateTrip({
              ...t,
              startLocation: updatedStartLocation,
              endLocation: updatedEndLocation,
              start: {
                ...t.start,
                location: updatedStartLocation
              },
              end: t.end ? {
                ...t.end,
                location: updatedEndLocation
              } : undefined
            });
            showNotification?.(`Address updated for trip!`, 'success');
          }}
          showNotification={showNotification}
        />
      )}
    </div>
  );
};