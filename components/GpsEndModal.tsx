import React, { useState, useEffect, MutableRefObject } from 'react';
import { AlertCircle, Check, X, MapPin, Gauge, Clock, Briefcase, User, Car, ArrowRight, Edit3, Sparkles, Zap, Navigation, RotateCcw, Search, Loader2 } from 'lucide-react';
import { Trip, TripStop } from '../types';
import { formatDuration, isPlaceholderAddress } from '../services/gpsService';
import { predictTripTag, TripPrediction } from '../services/predictiveTaggingService';
import { getEnabledTripReasons } from '../services/tripReasonsService';
import { evaluateTripPurpose } from '../services/locationConfigService';
import { endAt } from '../services/liveTrip';
import { fillMissingAddresses, findAddresses, findMissingAddresses, isMissingAddress, locationOf, TripEnd, withAddress, withAddresses } from '../services/tripLocations';
import { isBeforeStart, parseOdometer } from '../services/odometerReading';
import { formatDistance, roundDistance } from '../services/units';
import { AddressChooserModal } from './AddressChooserModal';

interface GpsEndModalProps {
  trip: Trip;
  stop: TripStop; // Where and when the trip ends. It is recorded further, in case the driver goes on.
  distanceUnit: 'km' | 'mi';
  allTrips?: Trip[];
  onSave: (completedTrip: Trip) => void;
  onCancel: () => void;
  reviewedTripRef: MutableRefObject<Trip | null>; // Gets the trip as it is shown here, in case the car starts the next one
  showNotification?: (msg: string, type?: 'success' | 'error') => void;
}

export const GpsEndModal: React.FC<GpsEndModalProps> = ({
  trip,
  stop,
  distanceUnit,
  allTrips = [],
  onSave,
  onCancel,
  reviewedTripRef,
  showNotification
}) => {
  // What the driver enters here. As long as a field is null, it shows what the app knows or suggests.
  const [typedEndOdo, setTypedEndOdo] = useState<string | null>(null);
  const [typedClientName, setTypedClientName] = useState<string | null>(null);
  const [typedNotes, setTypedNotes] = useState<string | null>(null);
  const [tappedType, setTappedType] = useState<'work' | 'personal' | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The trip with the end that it gets, and with every address that is found or chosen
  const [ended, setEnded] = useState<Trip>(() => endAt(trip, stop, distanceUnit));
  const startLocation = locationOf(ended, 'start');
  const endLocation = locationOf(ended, 'end');
  const startAddress = startLocation?.address ?? '';
  const endAddress = endLocation?.address ?? '';

  const [isLookingUp, setIsLookingUp] = useState<boolean>(true);
  const [isEditingOdo, setIsEditingOdo] = useState<boolean>(false);
  const [isEditingAddresses, setIsEditingAddresses] = useState<boolean>(false);
  const [addressChooserTarget, setAddressChooserTarget] = useState<'start' | 'end' | null>(null);
  const [isReLookingUpStart, setIsReLookingUpStart] = useState(false);
  const [isReLookingUpEnd, setIsReLookingUpEnd] = useState(false);
  const [prediction, setPrediction] = useState<TripPrediction | null>(null);
  const [quickReasons] = useState(() => getEnabledTripReasons());

  const trackedDistance = ended.distance || 0;
  // What the driver types replaces the calculated reading, unless it is impossible
  const typedReading = parseOdometer(typedEndOdo ?? '');
  const isImpossible = isBeforeStart(typedReading, trip.start.value);
  const isEndTyped = !Number.isNaN(typedReading) && !isImpossible;
  const endReading = isEndTyped ? Math.max(typedReading, trip.start.value) : ended.end!.value;
  const distance = isEndTyped ? roundDistance(endReading - trip.start.value) : trackedDistance;

  // The driver's choice counts first, then the home and work rules. A suggestion is a guess: it never makes a personal trip a business one.
  const purpose = evaluateTripPurpose(startLocation, endLocation);
  const tripType =
    tappedType ??
    (trip.isTypeChosen ? trip.tripType : null) ??
    purpose.recommendedType ??
    (trip.tripType === 'personal' ? null : prediction?.predictedTripType) ??
    trip.tripType ??
    'work';
  // Empty fields are filled in from the rule or suggestion, as long as it is about a trip of this type
  const suggestion = prediction?.predictedTripType === tripType ? prediction : null;
  const reason = purpose.recommendedType === tripType ? purpose.reason : suggestion?.predictedReason;
  const clientName = typedClientName ?? (trip.clientName || suggestion?.predictedClient || '');
  const notes = typedNotes ?? (trip.notes || reason || '');

  const handleReLookup = async (end: TripEnd, setIsBusy: (isBusy: boolean) => void) => {
    setIsBusy(true);
    const found = await findAddresses(ended, [end], true);
    if (found) setEnded(newest => withAddresses(newest, found));
    setIsBusy(false);
  };

  // The dialog opens at once. The addresses and the suggestion follow, and they never change what the driver has entered.
  useEffect(() => {
    let isClosed = false;
    const lookUp = async () => {
      const found = await findMissingAddresses(ended);
      if (isClosed) return;
      if (found) setEnded(newest => fillMissingAddresses(newest, found));
      setIsLookingUp(false);

      const known = found ? fillMissingAddresses(ended, found) : ended;
      const suggested = await predictTripTag(
        {
          startAddress: locationOf(known, 'start')?.address,
          endAddress: known.endLocation?.address,
          startLocation: locationOf(known, 'start'),
          endLocation: known.endLocation,
          distance: trackedDistance,
          startTime: trip.start.timestamp,
          vehicle: trip.registrationNumber,
          notes: trip.notes
        },
        allTrips
      );
      if (!isClosed) setPrediction(suggested);
    };
    void lookUp();
    return () => {
      isClosed = true;
    };
  }, []);

  /** The trip as it is shown here, with the calculated reading in place of an impossible one. */
  const reviewedTrip: Trip = {
    ...ended,
    distance,
    tripType,
    isTypeChosen: tappedType !== null || trip.isTypeChosen || undefined,
    clientName: clientName.trim(),
    notes: notes.trim(),
    isEndTyped: isEndTyped || undefined,
    end: { value: endReading, timestamp: stop.time, location: endLocation }
  };

  useEffect(() => {
    reviewedTripRef.current = reviewedTrip;
    return () => {
      reviewedTripRef.current = null;
    };
  });

  const handleConfirmSave = () => {
    if (isImpossible) setError('End odometer cannot be less than start odometer.');
    else onSave(reviewedTrip);
  };

  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-fade-in">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-emerald-600 to-teal-700 text-white flex justify-between items-center shrink-0">
          <div className="flex items-center space-x-2">
            <div className="bg-white/20 p-2 rounded-xl">
              <Check size={20} className="text-white" />
            </div>
            <div>
              <h2 className="text-lg font-bold">Trip Completed</h2>
              <p className="text-xs text-emerald-100">Review GPS tracking summary</p>
            </div>
          </div>
          <button 
            onClick={onCancel} 
            className="text-white/80 hover:text-white p-1 rounded-full hover:bg-white/10"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5 overflow-y-auto">
          {/* Highlight Distance & Duration Banner */}
          <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-4 text-center">
            <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider block mb-1">
              GPS Distance Tracked
            </span>
            <div className="text-4xl font-extrabold text-emerald-700 font-mono tracking-tight">
              {distance}{' '}
              <span className="text-lg font-bold text-emerald-600 uppercase font-sans">
                {distanceUnit}
              </span>
            </div>
            <div className="flex justify-center items-center gap-4 mt-2 text-xs text-emerald-800">
              <span className="flex items-center">
                <Clock size={13} className="mr-1 opacity-70" />
                {formatDuration(Math.max(0, Math.floor((Date.parse(stop.time) - Date.parse(trip.start.timestamp)) / 1000)))}
              </span>
              <span className="text-emerald-300">•</span>
              <span className="font-medium">
                {trip.registrationNumber || 'Vehicle'}
              </span>
            </div>
          </div>

          {/* Odometer Calculation Card */}
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-3.5 space-y-2.5">
            <div className="flex justify-between items-center">
              <span className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center">
                <Gauge size={14} className="mr-1.5 text-indigo-600" />
                Odometer Calculation
              </span>
              <button
                type="button"
                onClick={() => setIsEditingOdo(!isEditingOdo)}
                className="text-[11px] text-indigo-600 font-medium hover:underline flex items-center"
              >
                <Edit3 size={11} className="mr-1" />
                {isEditingOdo ? 'Done' : 'Adjust'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-center pt-1">
              <div className="bg-white p-2.5 rounded-lg border border-gray-100">
                <div className="text-[10px] text-gray-400 uppercase font-semibold">Start</div>
                <div className="text-base font-mono font-bold text-gray-800">
                  {formatDistance(trip.start.value)}
                </div>
              </div>
              <div className="bg-white p-2.5 rounded-lg border border-indigo-200 shadow-xs">
                <div className="text-[10px] text-indigo-600 uppercase font-bold">Finish (Auto)</div>
                {isEditingOdo ? (
                  <input
                    type="number"
                    value={typedEndOdo ?? roundDistance(endReading)}
                    onChange={(e) => {
                      setTypedEndOdo(e.target.value);
                      setError(null);
                    }}
                    className="w-full text-center font-mono font-bold text-base border-b border-indigo-500 outline-none text-indigo-700 bg-transparent"
                    autoFocus
                  />
                ) : (
                  <div className="text-base font-mono font-bold text-indigo-700">
                    {formatDistance(isImpossible ? typedReading : endReading)}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Route Locations */}
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-3.5 space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center">
                <MapPin size={14} className="mr-1.5 text-emerald-600" />
                Route Addresses & GPS Coordinates
              </span>
              <button
                type="button"
                onClick={() => setIsEditingAddresses(!isEditingAddresses)}
                className="text-[11px] text-indigo-600 font-medium hover:underline flex items-center"
              >
                <Edit3 size={11} className="mr-1" />
                {isEditingAddresses ? 'Done' : 'Type Text'}
              </button>
            </div>

            {isLookingUp && (
              <p className="flex items-center text-[11px] text-gray-500">
                <Loader2 size={12} className="animate-spin mr-1.5 text-indigo-600" />
                Looking up the street addresses. You can save already.
              </p>
            )}

            {/* Warning Banner if Start or End has no address or only GPS coordinates */}
            {!isLookingUp && ((!startAddress || isPlaceholderAddress(startAddress)) || (!endAddress || isPlaceholderAddress(endAddress))) && (
              <div className="bg-amber-50/90 border border-amber-200/90 rounded-xl p-2.5 text-[11px] space-y-1.5 text-amber-900 animate-fade-in">
                <div className="flex items-center space-x-1.5 font-bold text-amber-950">
                  <Sparkles size={13} className="text-amber-600 shrink-0" />
                  <span>Missing Street Address</span>
                </div>
                <p className="text-[10.5px] text-amber-800 leading-snug">
                  {isMissingAddress(ended, 'start') || isMissingAddress(ended, 'end')
                    ? "GPS coordinates were saved, but street address hasn't been identified. Tap below to choose a street address or re-query coordinates."
                    : 'The phone gave no position. Tap below to choose a street address.'}
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {(!startAddress || isPlaceholderAddress(startAddress)) && (
                    <button
                      type="button"
                      onClick={() => setAddressChooserTarget('start')}
                      className="px-2.5 py-1 bg-white hover:bg-emerald-50 text-emerald-800 font-bold border border-emerald-300 rounded-lg text-[10.5px] transition flex items-center space-x-1 shadow-2xs"
                    >
                      <Search size={11} className="text-emerald-600" />
                      <span>Choose Start Address</span>
                    </button>
                  )}
                  {(!endAddress || isPlaceholderAddress(endAddress)) && (
                    <button
                      type="button"
                      onClick={() => setAddressChooserTarget('end')}
                      className="px-2.5 py-1 bg-white hover:bg-rose-50 text-rose-800 font-bold border border-rose-300 rounded-lg text-[10.5px] transition flex items-center space-x-1 shadow-2xs"
                    >
                      <Search size={11} className="text-rose-600" />
                      <span>Choose End Address</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-2.5 text-xs">
              {/* Start Address */}
              <div className="flex items-start space-x-2">
                <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 mt-1 shrink-0" />
                <div className="flex-1 overflow-hidden space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-gray-400 font-semibold uppercase">Started at</span>
                    <div className="flex items-center space-x-1">
                      <button
                        type="button"
                        onClick={() => setAddressChooserTarget('start')}
                        className="px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-[10px] text-indigo-700 font-bold rounded border border-indigo-200 flex items-center transition"
                      >
                        <Search size={10} className="mr-0.5 text-indigo-600" />
                        Choose
                      </button>
                      {startLocation?.latitude ? (
                        <button
                          type="button"
                          onClick={() => handleReLookup('start', setIsReLookingUpStart)}
                          disabled={isReLookingUpStart}
                          className="px-2 py-0.5 bg-gray-100 hover:bg-gray-200 text-[10px] text-gray-700 font-bold rounded border border-gray-300 flex items-center transition"
                          title="Re-query reverse geocoding from saved GPS coordinates"
                        >
                          {isReLookingUpStart ? (
                            <Loader2 size={10} className="animate-spin mr-0.5 text-indigo-600" />
                          ) : (
                            <RotateCcw size={10} className="mr-0.5 text-indigo-600" />
                          )}
                          Re-lookup
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {isEditingAddresses ? (
                    <input
                      type="text"
                      value={startAddress}
                      onChange={(e) => setEnded(newest => withAddress(newest, 'start', e.target.value))}
                      placeholder="Start address..."
                      className="w-full px-2 py-1 text-xs border border-gray-300 rounded bg-white text-gray-900 focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                    />
                  ) : (
                    <div 
                      onClick={() => setAddressChooserTarget('start')}
                      className="cursor-pointer hover:bg-gray-100/80 p-1 rounded transition text-gray-800 font-medium truncate flex items-center justify-between group"
                    >
                      <span className={!startAddress || isPlaceholderAddress(startAddress) ? 'text-amber-800 italic' : 'text-gray-900'}>
                        {startAddress || (startLocation?.latitude ? `${startLocation.latitude.toFixed(4)}, ${startLocation.longitude.toFixed(4)}` : 'Start Location (Tap to choose)')}
                      </span>
                      <span className="text-[10px] text-indigo-600 opacity-0 group-hover:opacity-100 font-bold">Edit</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="w-0.5 h-3 bg-gray-300 ml-1" />

              {/* Destination Address */}
              <div className="flex items-start space-x-2">
                <div className="w-2.5 h-2.5 rounded-full bg-red-500 mt-1 shrink-0" />
                <div className="flex-1 overflow-hidden space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-gray-400 font-semibold uppercase">Finished at</span>
                    <div className="flex items-center space-x-1">
                      <button
                        type="button"
                        onClick={() => setAddressChooserTarget('end')}
                        className="px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-[10px] text-indigo-700 font-bold rounded border border-indigo-200 flex items-center transition"
                      >
                        <Search size={10} className="mr-0.5 text-indigo-600" />
                        Choose
                      </button>
                      {endLocation?.latitude ? (
                        <button
                          type="button"
                          onClick={() => handleReLookup('end', setIsReLookingUpEnd)}
                          disabled={isReLookingUpEnd}
                          className="px-2 py-0.5 bg-gray-100 hover:bg-gray-200 text-[10px] text-gray-700 font-bold rounded border border-gray-300 flex items-center transition"
                          title="Re-query reverse geocoding from saved GPS coordinates"
                        >
                          {isReLookingUpEnd ? (
                            <Loader2 size={10} className="animate-spin mr-0.5 text-indigo-600" />
                          ) : (
                            <RotateCcw size={10} className="mr-0.5 text-indigo-600" />
                          )}
                          Re-lookup
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {isEditingAddresses ? (
                    <input
                      type="text"
                      value={endAddress}
                      onChange={(e) => setEnded(newest => withAddress(newest, 'end', e.target.value))}
                      placeholder="Destination address..."
                      className="w-full px-2 py-1 text-xs border border-gray-300 rounded bg-white text-gray-900 focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                    />
                  ) : (
                    <div 
                      onClick={() => setAddressChooserTarget('end')}
                      className="cursor-pointer hover:bg-gray-100/80 p-1 rounded transition text-gray-800 font-medium truncate flex items-center justify-between group"
                    >
                      <span className={!endAddress || isPlaceholderAddress(endAddress) ? 'text-amber-800 italic' : 'text-gray-900'}>
                        {endAddress || (endLocation?.latitude ? `${endLocation.latitude.toFixed(4)}, ${endLocation.longitude.toFixed(4)}` : 'Destination (Tap to choose)')}
                      </span>
                      <span className="text-[10px] text-indigo-600 opacity-0 group-hover:opacity-100 font-bold">Edit</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* AI Predictive Tagging Banner */}
          {prediction && (
            <div className="bg-gradient-to-r from-purple-50 via-indigo-50/70 to-blue-50 border border-indigo-200/80 rounded-xl p-3 space-y-1.5 text-xs animate-fade-in shadow-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-indigo-950 flex items-center text-[11px]">
                  <Sparkles size={12} className="mr-1.5 text-indigo-600" />
                  AI Suggested Classification
                </span>
                <span className="text-[10px] font-bold text-indigo-700 bg-white px-2 py-0.5 rounded-full border border-indigo-100">
                  {prediction.confidence}% Match
                </span>
              </div>
              <div className="text-[11px] text-gray-700 leading-snug">
                <span>Predicted: </span>
                <strong className={`uppercase ${prediction.predictedTripType === 'personal' ? 'text-emerald-700' : 'text-indigo-700'}`}>
                  {prediction.predictedTripType}
                </strong>
                {prediction.predictedClient && <span> • Client: <strong>{prediction.predictedClient}</strong></span>}
                {prediction.predictedCategory && <span> • {prediction.predictedCategory}</span>}
              </div>
              <p className="text-[10px] text-gray-500 italic">
                {prediction.explanation}
              </p>
            </div>
          )}

          {/* Purpose & Notes */}
          <div className="space-y-3 pt-2">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-gray-700 uppercase tracking-wider block">
                  Trip Purpose
                </label>
                {purpose.isHomeTrip && purpose.recommendedType === 'personal' && (
                  <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full">
                    🏠 Home Commute: Personal
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 bg-gray-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setTappedType('work')}
                  className={`py-1.5 text-xs font-bold rounded-lg transition ${
                    tripType === 'work' ? 'bg-white text-indigo-700 shadow-sm' : 'text-gray-500'
                  }`}
                >
                  <Briefcase size={12} className="inline mr-1" /> Business
                </button>
                <button
                  type="button"
                  onClick={() => setTappedType('personal')}
                  className={`py-1.5 text-xs font-bold rounded-lg transition ${
                    tripType === 'personal' ? 'bg-white text-green-700 shadow-sm' : 'text-gray-500'
                  }`}
                >
                  <User size={12} className="inline mr-1" /> Personal
                </button>
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-gray-600 mb-1 block">
                Client / Destination Name
              </label>
              <input
                type="text"
                value={clientName}
                onChange={(e) => setTypedClientName(e.target.value)}
                placeholder="e.g. Acme Corp"
                className="w-full px-3 py-2 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-emerald-500 outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-gray-700 block">
                  Trip Notes / Reason
                </label>
                {quickReasons.length > 0 && (
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-100">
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
                        onClick={() => setTypedNotes(r.label)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition text-left border ${
                          notes === r.label
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs font-bold'
                            : 'bg-white hover:bg-emerald-50 text-gray-700 hover:text-emerald-900 border-gray-200'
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
                onChange={(e) => setTypedNotes(e.target.value)}
                placeholder="e.g. Client Community Access, Medical Appointment Transport"
                className="w-full px-3 py-2 text-xs bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-emerald-500 outline-none"
              />
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="p-4 border-t border-gray-100 bg-gray-50 space-y-2 shrink-0">
          {error && (
            <div className="bg-red-50 text-red-600 px-4 py-3 rounded-lg text-sm flex items-center">
              <AlertCircle size={16} className="mr-2 shrink-0" />
              {error}
            </div>
          )}
          <button
            type="button"
            onClick={handleConfirmSave}
            className="w-full py-3.5 bg-emerald-600 text-white font-bold rounded-xl shadow-lg shadow-emerald-200 hover:bg-emerald-700 transition flex items-center justify-center space-x-2"
          >
            <Check size={18} />
            <span>Save to Logbook</span>
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="w-full py-2 text-xs text-gray-500 font-semibold hover:text-gray-700 text-center"
          >
            Resume Driving
          </button>
        </div>
      </div>

      {/* Address Chooser Modal */}
      {addressChooserTarget && (
        <AddressChooserModal
          isOpen={!!addressChooserTarget}
          onClose={() => setAddressChooserTarget(null)}
          targetType={addressChooserTarget}
          title={addressChooserTarget === 'start' ? 'Choose Start Address' : 'Choose Destination Address'}
          currentAddress={addressChooserTarget === 'start' ? startAddress : endAddress}
          coordinates={addressChooserTarget === 'start' ? startLocation : endLocation}
          startAddress={startAddress}
          endAddress={endAddress}
          startCoordinates={startLocation}
          endCoordinates={endLocation}
          allTrips={allTrips}
          onSelectAddress={(chosenAddr, newCoords, target) =>
            setEnded(newest => withAddress(newest, target || addressChooserTarget, chosenAddr, newCoords))
          }
          showNotification={showNotification}
        />
      )}
    </div>
  );
};
