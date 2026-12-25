import React, { useState } from 'react';
import {
  X,
  CheckCircle2,
  AlertCircle,
  Briefcase,
  User,
  Calendar,
  MapPin,
  Navigation,
  Trash2,
  Check,
  Sparkles,
  Car,
  Clock,
  CheckCheck,
  ChevronRight,
  Edit3,
  ExternalLink,
  ShieldCheck,
  FileCheck,
  Search,
  RotateCcw,
  Loader2
} from 'lucide-react';
import { Trip } from '../types';
import { isPlaceholderAddress } from '../services/gpsService';
import { findAddresses, withAddress } from '../services/tripLocations';
import { formatDistance, totalDistance } from '../services/units';
import { AddressChooserModal } from './AddressChooserModal';
import { evaluateTripPurpose } from '../services/locationConfigService';

interface TripVerificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  unverifiedTrips: Trip[];
  vehicles: string[];
  distanceUnit?: 'km' | 'mi';
  onUpdateTrips: (ids: string[], update: (trip: Trip) => Trip) => boolean;
  onDeleteTrip: (tripId: string) => void;
  onViewMap?: (trip: Trip) => void;
  onOpenFullEditor?: (trip: Trip) => void;
  showNotification: (msg: string, type?: 'success' | 'error') => void;
}

interface Draft {
  tripType: 'work' | 'personal';
  isTypeChosen?: boolean;
  notes: string;
  clientName: string;
  registrationNumber: string;
}

const withDraft = (trip: Trip, draft: Draft): Trip => ({
  ...trip,
  tripType: draft.tripType,
  isTypeChosen: draft.isTypeChosen,
  notes: draft.notes.trim() || undefined,
  clientName: draft.clientName.trim() || undefined,
  registrationNumber: draft.registrationNumber.trim() || trip.registrationNumber
});

const COMMON_PURPOSE_TAGS = [
  'Client Meeting',
  'Site Visit',
  'Sales Call',
  'Supplies / Parts',
  'Commute',
  'Errand',
  'Customer Delivery'
];

export const TripVerificationModal: React.FC<TripVerificationModalProps> = ({
  isOpen,
  onClose,
  unverifiedTrips,
  vehicles,
  distanceUnit = 'km',
  onUpdateTrips,
  onDeleteTrip,
  onViewMap,
  onOpenFullEditor,
  showNotification
}) => {
  // What the driver has changed on each trip, by tripId. Everything else comes from the trip itself.
  const [editedTrips, setEditedTrips] = useState<Record<string, Partial<Draft>>>({});

  const [deletingTripId, setDeletingTripId] = useState<string | null>(null);
  const [relookingUpTarget, setRelookingUpTarget] = useState<string | null>(null);
  const [addressChooserState, setAddressChooserState] = useState<{
    isOpen: boolean;
    trip: Trip;
    targetType: 'start' | 'end';
  } | null>(null);

  /** The queue's proposal for a trip: what is saved, or personal for a trip from or to home whose type nobody has chosen. */
  const suggestDraft = (trip: Trip): Draft => {
    const hwEval = evaluateTripPurpose(
      trip.startLocation || trip.start?.location,
      trip.endLocation || trip.end?.location
    );
    let defaultType: 'work' | 'personal' = trip.tripType || 'work';
    let defaultNotes = trip.notes || '';
    if (hwEval.recommendedType === 'personal' && (!trip.isTypeChosen || trip.tripType === 'personal')) {
      defaultType = 'personal';
      if (!defaultNotes || defaultNotes === 'General Business') {
        defaultNotes = hwEval.reason || 'Personal: Trip to/from Home';
      }
    } else if (hwEval.recommendedType && !trip.tripType) {
      defaultType = hwEval.recommendedType;
      if (!defaultNotes && hwEval.reason) {
        defaultNotes = hwEval.reason;
      }
    }

    return {
      tripType: defaultType,
      isTypeChosen: trip.isTypeChosen,
      notes: defaultNotes,
      clientName: trip.clientName || '',
      registrationNumber: trip.registrationNumber || vehicles[0] || ''
    };
  };

  const getTripDraft = (trip: Trip): Draft => ({ ...suggestDraft(trip), ...editedTrips[trip.id] });

  /** Saves another address. It can turn the trip into one from or to home, so the type and reason are proposed again. */
  const saveAddress = (trip: Trip, end: 'start' | 'end', address: string, coordinates?: { latitude: number; longitude: number } | null) =>
    onUpdateTrips([trip.id], newest => {
      const moved = withAddress(newest, end, address, coordinates);
      const { tripType, notes } = suggestDraft(moved);
      return { ...moved, tripType, notes };
    });

  const handleReLookupCoord = async (trip: Trip, target: 'start' | 'end') => {
    const key = `${trip.id}-${target}`;
    setRelookingUpTarget(key);
    const address = (await findAddresses(trip, [target], true))?.[target];
    setRelookingUpTarget(null);
    if (!address) {
      showNotification('Could not resolve street address from coordinates.', 'error');
    } else if (saveAddress(trip, target, address)) {
      showNotification(`Resolved ${target === 'start' ? 'start' : 'destination'} address: ${address}`, 'success');
    }
  };

  if (!isOpen) return null;

  const updateDraft = (tripId: string, field: keyof Draft, value: string) => {
    const change = field === 'tripType' ? { tripType: value as Draft['tripType'], isTypeChosen: true } : { [field]: value };
    setEditedTrips(prev => ({ ...prev, [tripId]: { ...prev[tripId], ...change } }));
  };

  /** Saves the cards as they are shown. */
  const saveDrafts = (trips: Trip[], changes: Partial<Trip> = {}): boolean => {
    const drafts = Object.fromEntries(trips.map(trip => [trip.id, getTripDraft(trip)]));
    const isSaved = onUpdateTrips(Object.keys(drafts), trip => ({ ...withDraft(trip, drafts[trip.id]), ...changes }));
    // The trips hold the entries now. If they stayed here, they would hide what the driver changes elsewhere later.
    if (isSaved) setEditedTrips(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => !drafts[id])));
    return isSaved;
  };

  const commitTrips = (trips: Trip[]) => saveDrafts(trips, { verificationStatus: 'verified' });

  const handleViewMap = (trip: Trip) => {
    // The map can change the type, client and notes too, so it has to start from what the card shows
    if (saveDrafts([trip])) onViewMap?.(trip);
  };

  const handleOpenFullEditor = (trip: Trip) => {
    const edited = withDraft(trip, getTripDraft(trip));
    if (saveDrafts([trip])) onOpenFullEditor?.(edited);
  };

  const handleCommitSingle = (trip: Trip) => {
    if (commitTrips([trip])) {
      showNotification(`Trip (${formatDistance(trip.distance || 0)} ${distanceUnit}) committed to logbook!`, 'success');
    }
  };

  const handleCommitAllAction = () => {
    if (unverifiedTrips.length === 0 || !commitTrips(unverifiedTrips)) return;
    showNotification(`All ${unverifiedTrips.length} trips verified and committed to official logbook!`, 'success');
    onClose();
  };

  const handleDelete = (tripId: string) => {
    onDeleteTrip(tripId);
    setDeletingTripId(null);
    showNotification('Unverified trip discarded', 'success');
  };

  const totalUnverifiedDist = totalDistance(unverifiedTrips);
  const workCount = unverifiedTrips.filter(t => getTripDraft(t).tripType === 'work').length;
  const personalCount = unverifiedTrips.length - workCount;
  const locale = typeof navigator !== 'undefined' ? navigator.language : undefined;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-3 animate-fade-in">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-xl overflow-hidden max-h-[92vh] flex flex-col border border-gray-100">
        
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white flex justify-between items-center shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 bg-white/20 backdrop-blur-md rounded-xl text-white shadow-xs">
              <FileCheck size={22} />
            </div>
            <div>
              <h2 className="text-base font-bold leading-tight flex items-center gap-1.5">
                <span>Trip Verification Queue</span>
                <span className="bg-white/20 text-white text-[11px] px-2 py-0.5 rounded-full font-bold">
                  {unverifiedTrips.length} Pending
                </span>
              </h2>
              <p className="text-[11px] text-amber-100 flex items-center">
                <ShieldCheck size={12} className="mr-1 text-white" />
                Review trip types and reasons before committing to logbook
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-full transition"
            aria-label="Close verification modal"
          >
            <X size={20} />
          </button>
        </div>

        {/* Live Summary Bar */}
        <div className="bg-amber-50 border-b border-amber-200/80 px-4 py-2.5 flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-3 text-xs">
            <span className="font-semibold text-amber-950">
              Total Pending: <strong className="font-mono text-amber-900">{totalUnverifiedDist.toLocaleString()} {distanceUnit}</strong>
            </span>
            <span className="text-gray-300">•</span>
            <span className="text-amber-800 text-[11px]">
              {workCount} Work, {personalCount} Personal
            </span>
          </div>

          {unverifiedTrips.length > 0 && (
            <button
              type="button"
              onClick={handleCommitAllAction}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs transition flex items-center space-x-1.5 active:scale-95"
            >
              <CheckCheck size={14} />
              <span>Commit All ({unverifiedTrips.length})</span>
            </button>
          )}
        </div>

        {/* Scrollable Trips List */}
        <div className="p-4 space-y-4 overflow-y-auto text-xs text-gray-700">
          
          {/* Notification Explainer */}
          <div className="bg-blue-50/80 border border-blue-200/80 rounded-2xl p-3 text-[11px] text-blue-900 flex items-start space-x-2.5">
            <Sparkles size={16} className="text-blue-600 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <strong className="font-semibold">Live calculations enabled:</strong> These pending trips are <strong>already included in your summary totals</strong> and business percentage calculations so your totals stay live while you drive. Review details at your convenience and commit them when ready.
            </div>
          </div>

          {/* Empty State */}
          {unverifiedTrips.length === 0 ? (
            <div className="text-center py-12 px-4 space-y-3 bg-gray-50 rounded-2xl border border-dashed border-gray-200">
              <div className="h-12 w-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-xs">
                <Check size={24} />
              </div>
              <h3 className="font-bold text-gray-900 text-sm">All Trips Verified & Committed!</h3>
              <p className="text-xs text-gray-500 max-w-sm mx-auto">
                There are no pending trips waiting for review. All recorded trips have been committed to your official logbook.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-2 px-4 py-2 bg-gray-900 hover:bg-gray-800 text-white font-semibold text-xs rounded-xl shadow-xs transition"
              >
                Close Queue
              </button>
            </div>
          ) : (
            unverifiedTrips.map((trip, idx) => {
              const draft = getTripDraft(trip);
              const tripDate = new Date(trip.start.timestamp);
              const endDate = trip.end ? new Date(trip.end.timestamp) : null;
              const isDeleting = deletingTripId === trip.id;

              return (
                <div
                  key={trip.id}
                  className="bg-white border-2 border-amber-200/90 rounded-2xl p-4 shadow-sm space-y-3 hover:border-amber-300 transition relative overflow-hidden"
                >
                  {/* Top Badge Strip */}
                  <div className="flex items-center justify-between border-b border-gray-100 pb-2.5">
                    <div className="flex items-center space-x-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider bg-amber-100 text-amber-900 px-2 py-0.5 rounded-full flex items-center">
                        <Clock size={10} className="mr-1 text-amber-700" />
                        Requires Verification #{idx + 1}
                      </span>
                      {trip.triggerSource === 'bluetooth' && (
                        <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">
                          🚗 Bluetooth Auto-End
                        </span>
                      )}
                    </div>

                    <div className="flex items-center space-x-2">
                      <span className="text-xs font-mono font-bold text-gray-900 bg-gray-100 px-2 py-0.5 rounded border border-gray-200">
                        {trip.registrationNumber || vehicles[0] || 'CAR'}
                      </span>
                      <span className="text-sm font-bold text-indigo-700 font-mono">
                        {formatDistance(trip.distance || 0)} {distanceUnit}
                      </span>
                    </div>
                  </div>

                  {/* Route & Times */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-gray-600 bg-gray-50/70 p-2.5 rounded-xl border border-gray-100">
                    {/* Departed Box */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-bold text-gray-400">Departed</span>
                        <div className="flex items-center space-x-1">
                          <button
                            type="button"
                            onClick={() => setAddressChooserState({ isOpen: true, trip, targetType: 'start' })}
                            className="text-[10px] text-indigo-600 font-bold hover:underline flex items-center"
                          >
                            <Search size={9} className="mr-0.5 text-indigo-600" />
                            Choose
                          </button>
                          {(trip.startLocation?.latitude || trip.start?.location?.latitude) ? (
                            <button
                              type="button"
                              onClick={() => handleReLookupCoord(trip, 'start')}
                              disabled={relookingUpTarget === `${trip.id}-start`}
                              className="text-[10px] text-indigo-600 font-bold hover:underline flex items-center ml-1"
                              title="Re-lookup start address from GPS coordinates"
                            >
                              {relookingUpTarget === `${trip.id}-start` ? (
                                <Loader2 size={9} className="animate-spin mr-0.5 text-indigo-600" />
                              ) : (
                                <RotateCcw size={9} className="mr-0.5 text-indigo-600" />
                              )}
                              Re-lookup
                            </button>
                          ) : null}
                        </div>
                      </div>
                      <div className="font-semibold text-gray-800">
                        {tripDate.toLocaleDateString(locale, { month: 'short', day: 'numeric' })} at {tripDate.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                      </div>
                      <div 
                        onClick={() => setAddressChooserState({ isOpen: true, trip, targetType: 'start' })}
                        className="text-[10px] truncate flex items-center mt-0.5 cursor-pointer hover:bg-gray-100 p-0.5 rounded transition"
                        title="Tap to choose start address"
                      >
                        <MapPin size={10} className="mr-1 text-indigo-500 shrink-0" />
                        <span className={`truncate ${!trip.startLocation?.address || isPlaceholderAddress(trip.startLocation.address) ? 'text-amber-800 italic font-semibold' : 'text-gray-700'}`}>
                          {trip.startLocation?.address || (trip.startLocation?.latitude ? `GPS: ${trip.startLocation.latitude.toFixed(4)}, ${trip.startLocation.longitude.toFixed(4)}` : `Odometer: ${trip.start.value}`)}
                        </span>
                      </div>
                    </div>

                    {/* Arrived Box */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-bold text-gray-400">Arrived</span>
                        <div className="flex items-center space-x-1">
                          <button
                            type="button"
                            onClick={() => setAddressChooserState({ isOpen: true, trip, targetType: 'end' })}
                            className="text-[10px] text-indigo-600 font-bold hover:underline flex items-center"
                          >
                            <Search size={9} className="mr-0.5 text-indigo-600" />
                            Choose
                          </button>
                          {(trip.endLocation?.latitude || trip.end?.location?.latitude) ? (
                            <button
                              type="button"
                              onClick={() => handleReLookupCoord(trip, 'end')}
                              disabled={relookingUpTarget === `${trip.id}-end`}
                              className="text-[10px] text-indigo-600 font-bold hover:underline flex items-center ml-1"
                              title="Re-lookup destination address from GPS coordinates"
                            >
                              {relookingUpTarget === `${trip.id}-end` ? (
                                <Loader2 size={9} className="animate-spin mr-0.5 text-indigo-600" />
                              ) : (
                                <RotateCcw size={9} className="mr-0.5 text-indigo-600" />
                              )}
                              Re-lookup
                            </button>
                          ) : null}
                        </div>
                      </div>
                      <div className="font-semibold text-gray-800">
                        {endDate ? `${endDate.toLocaleDateString(locale, { month: 'short', day: 'numeric' })} at ${endDate.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}` : 'Trip End'}
                      </div>
                      <div 
                        onClick={() => setAddressChooserState({ isOpen: true, trip, targetType: 'end' })}
                        className="text-[10px] truncate flex items-center mt-0.5 cursor-pointer hover:bg-gray-100 p-0.5 rounded transition"
                        title="Tap to choose destination address"
                      >
                        <MapPin size={10} className="mr-1 text-rose-500 shrink-0" />
                        <span className={`truncate ${!trip.endLocation?.address || isPlaceholderAddress(trip.endLocation.address) ? 'text-amber-800 italic font-semibold' : 'text-gray-700'}`}>
                          {trip.endLocation?.address || (trip.endLocation?.latitude ? `GPS: ${trip.endLocation.latitude.toFixed(4)}, ${trip.endLocation.longitude.toFixed(4)}` : (trip.end ? `Odometer: ${trip.end.value}` : 'Destination'))}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Classification: Work vs Personal Switcher */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold text-gray-700 flex items-center justify-between">
                      <span>Trip Classification</span>
                      <span className="text-[10px] font-normal text-gray-500">Tap to toggle</span>
                    </label>
                    <div className="grid grid-cols-2 gap-2 bg-gray-100 p-1 rounded-xl">
                      <button
                        type="button"
                        onClick={() => updateDraft(trip.id, 'tripType', 'work')}
                        className={`py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center space-x-1.5 ${
                          draft.tripType === 'work'
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        <Briefcase size={13} />
                        <span>Business / Work</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => updateDraft(trip.id, 'tripType', 'personal')}
                        className={`py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center space-x-1.5 ${
                          draft.tripType === 'personal'
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        <User size={13} />
                        <span>Personal</span>
                      </button>
                    </div>
                  </div>

                  {/* Trip Purpose / Notes with Quick Suggestion Chips */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold text-gray-700 block">
                      Purpose / Reason of Trip
                    </label>
                    
                    {/* Quick suggestion chips */}
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {COMMON_PURPOSE_TAGS.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => updateDraft(trip.id, 'notes', tag)}
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border transition ${
                            draft.notes === tag
                              ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                              : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                          }`}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>

                    <input
                      type="text"
                      placeholder="e.g. Client consultation at office, site inspection"
                      value={draft.notes}
                      onChange={(e) => updateDraft(trip.id, 'notes', e.target.value)}
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-medium focus:bg-white focus:ring-2 focus:ring-amber-500 focus:outline-none"
                    />
                  </div>

                  {/* Client / Business & Vehicle Row */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] font-medium text-gray-600 block mb-1">
                        Client / Destination (Optional)
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Acme Corp, Sydney Branch"
                        value={draft.clientName}
                        onChange={(e) => updateDraft(trip.id, 'clientName', e.target.value)}
                        className="w-full px-3 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-amber-500 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-medium text-gray-600 block mb-1">
                        Vehicle Registration
                      </label>
                      <select
                        value={draft.registrationNumber}
                        onChange={(e) => updateDraft(trip.id, 'registrationNumber', e.target.value)}
                        className="w-full px-3 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold uppercase focus:bg-white focus:ring-2 focus:ring-amber-500 focus:outline-none"
                      >
                        {vehicles.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Delete Confirmation Box (if active) */}
                  {isDeleting && (
                    <div className="bg-red-50 border border-red-200 rounded-xl p-3 space-y-2 animate-fade-in">
                      <div className="text-xs text-red-900 font-semibold flex items-center">
                        <AlertCircle size={14} className="mr-1.5 text-red-600 shrink-0" />
                        Are you sure you want to discard this trip?
                      </div>
                      <p className="text-[11px] text-red-700">
                        This cannot be undone. Useful for accidental short movements or test drives.
                      </p>
                      <div className="flex gap-2 justify-end pt-1">
                        <button
                          type="button"
                          onClick={() => setDeletingTripId(null)}
                          className="px-3 py-1 bg-white border border-gray-200 text-gray-700 text-xs font-semibold rounded-lg"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(trip.id)}
                          className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg"
                        >
                          Yes, Discard Trip
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Card Bottom Actions */}
                  <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                    <div className="flex items-center space-x-1.5">
                      {onViewMap && (
                        <button
                          type="button"
                          onClick={() => handleViewMap(trip)}
                          className="px-2.5 py-1 text-gray-600 hover:text-indigo-600 hover:bg-gray-100 rounded-lg text-xs font-medium transition flex items-center space-x-1"
                          title="View route map"
                        >
                          <Navigation size={12} className="text-emerald-600" />
                          <span>Map</span>
                        </button>
                      )}

                      {onOpenFullEditor && (
                        <button
                          type="button"
                          onClick={() => handleOpenFullEditor(trip)}
                          className="px-2.5 py-1 text-gray-600 hover:text-indigo-600 hover:bg-gray-100 rounded-lg text-xs font-medium transition flex items-center space-x-1"
                          title="Edit full odometer readings and timestamps"
                        >
                          <Edit3 size={12} />
                          <span>Full Edit</span>
                        </button>
                      )}

                      {!isDeleting && (
                        <button
                          type="button"
                          onClick={() => setDeletingTripId(trip.id)}
                          className="p-1 text-gray-400 hover:text-red-500 rounded-lg transition"
                          title="Discard false trip"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleCommitSingle(trip)}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs transition flex items-center space-x-1.5 active:scale-95"
                    >
                      <Check size={14} />
                      <span>Verify & Commit</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-gray-50 border-t border-gray-100 flex items-center justify-between shrink-0">
          <div className="text-[11px] text-gray-500">
            {unverifiedTrips.length > 0 ? (
              <span>{unverifiedTrips.length} unverified trip{unverifiedTrips.length === 1 ? '' : 's'} remaining</span>
            ) : (
              <span className="text-emerald-700 font-semibold flex items-center">
                <CheckCircle2 size={13} className="mr-1" /> Logbook up to date
              </span>
            )}
          </div>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-gray-700 hover:bg-gray-200 text-xs font-semibold rounded-xl transition"
            >
              Close
            </button>

            {unverifiedTrips.length > 0 && (
              <button
                type="button"
                onClick={handleCommitAllAction}
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs transition flex items-center space-x-1"
              >
                <CheckCheck size={13} />
                <span>Commit All</span>
              </button>
            )}
          </div>
        </div>

      </div>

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
          allTrips={unverifiedTrips}
          onSelectAddress={(chosenAddr, newCoords, target) =>
            saveAddress(addressChooserState.trip, target || addressChooserState.targetType, chosenAddr, newCoords)
          }
          showNotification={showNotification}
        />
      )}
    </div>
  );
};
