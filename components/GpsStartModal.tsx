import React, { useState, useEffect } from 'react';
import { X, Navigation, Car, Briefcase, User, MapPin, Gauge, AlertCircle, Loader2, Plus, Check, RefreshCw, Compass } from 'lucide-react';
import { LocationPoint } from '../types';
import { getCurrentPosition, reverseGeocode, playTripStartTone, triggerHaptic } from '../services/gpsService';
import { fixFrom, isExactPlace, placeFrom } from '../services/liveTrip';
import { evaluateTripPurpose } from '../services/locationConfigService';
import { getEnabledTripReasons } from '../services/tripReasonsService';

export interface GpsTripStart {
  startOdo: number;
  vehicle: string;
  tripType: 'work' | 'personal';
  isTypeChosen: boolean; // The driver has tapped the type
  clientName: string;
  notes: string;
  startLocation: LocationPoint;
}

interface GpsStartModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStartGpsTrip: (data: GpsTripStart) => void;
  vehicles: string[];
  onAddVehicle: (reg: string) => void;
  lastKnownOdoForVehicle: (reg: string) => number | null;
  preferredVehicle?: string; // The car of the trip before, when this one follows it directly
  distanceUnit: 'km' | 'mi';
}

export const GpsStartModal: React.FC<GpsStartModalProps> = ({
  isOpen,
  onClose,
  onStartGpsTrip,
  vehicles,
  onAddVehicle,
  lastKnownOdoForVehicle,
  preferredVehicle,
  distanceUnit
}) => {
  const [selectedVehicle, setSelectedVehicle] = useState<string>('');
  const [typedOdo, setTypedOdo] = useState<string | null>(null);
  const [tappedType, setTappedType] = useState<'work' | 'personal' | null>(null);
  const [clientName, setClientName] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [quickReasons, setQuickReasons] = useState(() => getEnabledTripReasons());
  
  // GPS State
  const [isLocating, setIsLocating] = useState<boolean>(true);
  const [currentLocation, setCurrentLocation] = useState<LocationPoint | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [manualAddressInput, setManualAddressInput] = useState<string>('');
  const [showManualLocation, setShowManualLocation] = useState<boolean>(false);
  
  // New Vehicle Quick Add
  const [isAddingVehicle, setIsAddingVehicle] = useState(false);
  const [newVehicleInput, setNewVehicleInput] = useState('');

  const acquireLocation = () => {
    setIsLocating(true);
    setGpsError(null);

    getCurrentPosition()
      .then(async (pos) => {
        const place = placeFrom(fixFrom(pos));
        setIsLocating(false);
        if (!isExactPlace(place)) {
          setCurrentLocation((current) => (isExactPlace(current) ? current : place));
          return;
        }
        setCurrentLocation(place);
        const address = await reverseGeocode(place.latitude, place.longitude);
        // A retry can have found another place in the meantime
        setCurrentLocation((current) => (current === place ? { ...place, address } : current));
      })
      .catch((err) => {
        console.warn('GPS location error:', err);
        setGpsError(err?.message || 'Unable to retrieve GPS coordinates.');
        setIsLocating(false);
      });
  };

  // Initial setup when modal opens. A car that is added while it is open must not reset what the driver has entered.
  useEffect(() => {
    if (!isOpen) return;

    setSelectedVehicle(preferredVehicle && vehicles.includes(preferredVehicle) ? preferredVehicle : vehicles[0] ?? '');
    setTypedOdo(null);
    setTappedType(null);
    setClientName('');
    setNotes('');
    setQuickReasons(getEnabledTripReasons());
    setShowManualLocation(false);
    acquireLocation();
  }, [isOpen]);

  // A new plate counts as soon as it is typed, also without a tap on its check mark
  const newVehicle = isAddingVehicle ? newVehicleInput.trim().toUpperCase() : '';
  const vehicle = newVehicle || selectedVehicle;

  // The last trip of the car gives the starting odometer until the driver types one
  const startOdo = typedOdo ?? String(lastKnownOdoForVehicle(vehicle) ?? 0);

  // Without an exact position, the trip starts at the first one that comes after the tap on Start
  const isExact = isExactPlace(currentLocation);
  const typedAddress = manualAddressInput.trim();
  const startLocation: LocationPoint = isExact
    ? { ...currentLocation, address: typedAddress || currentLocation.address }
    : { latitude: 0, longitude: 0, address: typedAddress || 'Acquiring GPS location...' };

  // The home and work rules decide the type until the driver taps one
  const purpose = evaluateTripPurpose(startLocation);
  const tripType = tappedType ?? purpose.recommendedType ?? 'work';

  const handleVehicleChange = (reg: string) => {
    setSelectedVehicle(reg);
    if (lastKnownOdoForVehicle(reg)) setTypedOdo(null); // it was typed for another car
  };

  const handleAddNewVehicle = () => {
    if (newVehicle) {
      onAddVehicle(newVehicle);
      handleVehicleChange(newVehicle);
      setNewVehicleInput('');
      setIsAddingVehicle(false);
    }
  };

  const handleStart = () => {
    const odoValue = parseInt(startOdo, 10);
    if (isNaN(odoValue) || odoValue < 0) {
      alert('Please enter a valid starting odometer reading.');
      return;
    }

    playTripStartTone();
    triggerHaptic('start');

    onStartGpsTrip({
      startOdo: odoValue,
      vehicle,
      tripType,
      isTypeChosen: tappedType !== null,
      clientName: clientName.trim(),
      notes: notes.trim(),
      startLocation: { timestamp: new Date().toISOString(), ...startLocation }
    });
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-fade-in">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gradient-to-r from-indigo-600 to-indigo-700 text-white shrink-0">
          <div className="flex items-center space-x-2">
            <div className="bg-white/20 p-2 rounded-xl backdrop-blur-md">
              <Navigation size={20} className="text-white animate-pulse" />
            </div>
            <div>
              <h2 className="text-lg font-bold">Start GPS Trip</h2>
              <p className="text-xs text-indigo-100">Live distance tracking</p>
            </div>
          </div>
          <button 
            onClick={onClose} 
            className="text-white/80 hover:text-white p-1 rounded-full hover:bg-white/10 transition"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5 overflow-y-auto">
          {/* GPS Status Box */}
          <div className="p-3.5 rounded-xl border border-indigo-100 bg-indigo-50/60 space-y-2">
            <div className="flex items-start justify-between">
              <div className="flex items-start space-x-2.5">
                <div className="mt-0.5 text-indigo-600 shrink-0">
                  {isLocating ? (
                    <Loader2 size={18} className="animate-spin text-indigo-600" />
                  ) : (
                    <MapPin size={18} className={isExact ? "text-emerald-600" : "text-amber-500"} />
                  )}
                </div>
                <div className="flex-1 text-xs">
                  <div className="font-semibold text-gray-800 flex items-center justify-between gap-2">
                    <span>GPS Coordinates</span>
                    {!!currentLocation?.accuracy && (
                      <span className="text-[10px] font-mono font-normal text-indigo-600 bg-white px-1.5 py-0.5 rounded border border-indigo-100">
                        ±{Math.round(currentLocation.accuracy)}m accuracy
                      </span>
                    )}
                  </div>
                  <p className="text-gray-700 mt-0.5 font-medium leading-snug">
                    {isLocating
                      ? 'Acquiring GPS coordinates...'
                      : isExact ? currentLocation.address : currentLocation ? 'Approximate position only' : 'Location pending'}
                  </p>
                  {isExact && (
                    <p className="text-[10px] font-mono text-gray-400 mt-0.5">
                      Lat: {currentLocation.latitude.toFixed(5)}, Lon: {currentLocation.longitude.toFixed(5)}
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={acquireLocation}
                title="Retry GPS Fix"
                className="p-1.5 text-indigo-600 hover:bg-white/80 rounded-lg border border-indigo-200 transition shrink-0 ml-1"
              >
                <RefreshCw size={13} className={isLocating ? "animate-spin" : ""} />
              </button>
            </div>

            {!isLocating && !isExact && (
              <div className="bg-amber-100/70 border border-amber-200/90 rounded-lg p-2 text-[10.5px] text-amber-900 space-y-1">
                <div className="flex items-center space-x-1 font-semibold">
                  <AlertCircle size={12} className="text-amber-700 shrink-0" />
                  <span>GPS Notice: {gpsError ?? 'There is no exact position yet.'}</span>
                </div>
                <p className="text-gray-600 leading-tight">
                  Ensure phone Location is turned on and your browser or app has permission. You can still tap Start below. The first exact position is then saved as the start.
                </p>
                {!showManualLocation && (
                  <button
                    type="button"
                    onClick={() => setShowManualLocation(true)}
                    className="text-indigo-700 font-bold underline text-[10.5px]"
                  >
                    Specify start address manually
                  </button>
                )}
              </div>
            )}

            {showManualLocation && (
              <div className="pt-1">
                <input
                  type="text"
                  placeholder="e.g. 123 Main St, Sydney"
                  value={manualAddressInput}
                  onChange={(e) => setManualAddressInput(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-indigo-200 rounded-lg focus:ring-1 focus:ring-indigo-500 outline-none"
                />
              </div>
            )}
          </div>

          {/* Vehicle Selection */}
          <div>
            <div className="flex justify-between items-center mb-1.5">
              <label className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center">
                <Car size={14} className="mr-1.5 text-indigo-600" />
                Vehicle
              </label>
              {!isAddingVehicle && (
                <button
                  type="button"
                  onClick={() => setIsAddingVehicle(true)}
                  className="text-xs text-indigo-600 font-semibold hover:underline flex items-center"
                >
                  <Plus size={12} className="mr-0.5" /> Add
                </button>
              )}
            </div>

            {isAddingVehicle ? (
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="e.g. ABC-123"
                  value={newVehicleInput}
                  onChange={(e) => setNewVehicleInput(e.target.value)}
                  className="flex-1 px-3 py-2 text-sm border border-indigo-300 rounded-xl uppercase font-mono focus:ring-2 focus:ring-indigo-500 outline-none"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={handleAddNewVehicle}
                  className="px-3 py-2 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700"
                >
                  <Check size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => setIsAddingVehicle(false)}
                  className="px-3 py-2 bg-gray-100 text-gray-600 rounded-xl hover:bg-gray-200"
                >
                  <X size={16} />
                </button>
              </div>
            ) : (
              <select
                value={selectedVehicle}
                onChange={(e) => handleVehicleChange(e.target.value)}
                className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl text-gray-800 font-mono font-medium focus:ring-2 focus:ring-indigo-500 outline-none"
              >
                {vehicles.length === 0 ? (
                  <option value="">No vehicles configured</option>
                ) : (
                  vehicles.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))
                )}
              </select>
            )}
          </div>

          {/* Starting Odometer */}
          <div>
            <label className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center mb-1.5">
              <Gauge size={14} className="mr-1.5 text-indigo-600" />
              Starting Odometer ({distanceUnit})
            </label>
            <input
              type="number"
              value={startOdo}
              onChange={(e) => setTypedOdo(e.target.value)}
              placeholder="0"
              className="w-full px-3 py-2.5 text-base font-mono font-bold bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
            />
            <p className="text-[10px] text-gray-400 mt-1">
              Automatically populated from your last completed trip for this vehicle.
            </p>
          </div>

          {/* Trip Purpose: Work vs Personal */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-gray-700 uppercase tracking-wider block">
                Trip Purpose
              </label>
              {purpose.isHomeTrip && purpose.recommendedType === 'personal' && (
                <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full">
                  🏠 At Home (ATO Commute: Personal)
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 bg-gray-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setTappedType('work')}
                className={`py-2 text-xs font-bold rounded-lg transition-all flex items-center justify-center ${
                  tripType === 'work'
                    ? 'bg-white text-indigo-600 shadow-sm'
                    : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                <Briefcase size={14} className="mr-1.5" />
                Business / Work
              </button>
              <button
                type="button"
                onClick={() => setTappedType('personal')}
                className={`py-2 text-xs font-bold rounded-lg transition-all flex items-center justify-center ${
                  tripType === 'personal'
                    ? 'bg-white text-green-700 shadow-sm'
                    : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                <User size={14} className="mr-1.5" />
                Personal
              </button>
            </div>
          </div>

          {/* Client & Purpose (Optional) */}
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium text-gray-600 mb-1 block">
                Client / Destination Name (optional)
              </label>
              <input
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="e.g. Acme Corp / Airport"
                className="w-full px-3 py-2 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-gray-600 block">
                  Trip Notes / Reason (optional)
                </label>
                {quickReasons.length > 0 && (
                  <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-100">
                    Easy Select
                  </span>
                )}
              </div>

              {/* Easy-Select Quick Reasons Chips */}
              {quickReasons.length > 0 && (
                <div className="bg-gray-50 border border-gray-200/90 rounded-xl p-2.5 space-y-1.5">
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">
                    Tap to set trip reason:
                  </span>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pr-0.5">
                    {quickReasons.map(r => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setNotes(r.label)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition text-left border ${
                          notes === r.label
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs font-bold'
                            : 'bg-white hover:bg-indigo-50 text-gray-700 hover:text-indigo-900 border-gray-200'
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Client Community Access, Transport to Appointment"
                className="w-full px-3 py-2 text-xs bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="p-4 border-t border-gray-100 bg-gray-50 space-y-2 shrink-0">
          <button
            type="button"
            onClick={handleStart}
            className="w-full py-3.5 bg-indigo-600 text-white font-bold rounded-xl shadow-lg shadow-indigo-200 hover:bg-indigo-700 transition flex items-center justify-center space-x-2"
          >
            <Navigation size={18} />
            <span>Start Live GPS Tracking</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 text-xs text-gray-500 font-semibold hover:text-gray-700 text-center"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
