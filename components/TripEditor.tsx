import React, { useState, useEffect, useRef } from 'react';
import { Trip } from '../types';
import { 
  X, 
  Save, 
  Trash2, 
  Hash, 
  Briefcase, 
  FileText, 
  AlertCircle, 
  Lock, 
  User, 
  Car, 
  Image as ImageIcon, 
  Upload, 
  Sparkles, 
  Check, 
  MapPin, 
  Gauge,
  RotateCcw,
  Search,
  Home,
  Loader2
} from 'lucide-react';
import { predictTripTag, fillEmptyFields, TripPrediction } from '../services/predictiveTaggingService';
import { getEnabledTripReasons } from '../services/tripReasonsService';
import { reverseGeocode, isPlaceholderAddress } from '../services/gpsService';
import { getStoredHomeWorkConfig } from '../services/locationConfigService';
import { locationOf, TripEnd, withAddress, withoutPlace } from '../services/tripLocations';
import { parseOdometer } from '../services/odometerReading';
import { isPhotoReference, readPhoto } from '../services/photoStore';
import { roundDistance } from '../services/units';
import { AddressChooserModal } from './AddressChooserModal';

interface TripEditorProps {
  isOpen: boolean;
  onClose: () => void;
  /** Returns false when the trip could not be saved. Then the form stays open. */
  onSave: (trip: Trip) => boolean;
  onDelete: (tripId: string) => void;
  initialTrip: Trip | null;
  vehicles?: string[];
  distanceUnit?: 'km' | 'mi';
  allTrips?: Trip[];
  showNotification?: (msg: string, type?: 'success' | 'error') => void;
}

// Simple image compression utility (duplicated from Scanner to avoid external dependency issues in this context)
const compressImage = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event) => {
        const img = new Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const MAX_WIDTH = 1024;
          const MAX_HEIGHT = 1024;
          let width = img.width;
          let height = img.height;
  
          if (width > height) {
            if (width > MAX_WIDTH) {
              height *= MAX_WIDTH / width;
              width = MAX_WIDTH;
            }
          } else {
            if (height > MAX_HEIGHT) {
              width *= MAX_HEIGHT / height;
              height = MAX_HEIGHT;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.7));
        };
        img.onerror = (err) => reject(err);
      };
      reader.onerror = (err) => reject(err);
    });
};

/** The photo behind what a trip holds. A stored photo is read first, so it shows a moment later. */
const usePhoto = (url?: string): string | undefined => {
  const [stored, setStored] = useState<{ url: string; photo?: string }>();
  useEffect(() => {
    if (!url || !isPhotoReference(url)) return;
    let isCancelled = false;
    readPhoto(url)
      .then(photo => {
        if (!isCancelled) setStored({ url, photo });
      })
      .catch(e => console.warn('Could not read the photo', e));
    return () => {
      isCancelled = true;
    };
  }, [url]);
  if (!isPhotoReference(url)) return url;
  return stored?.url === url ? stored?.photo : undefined;
};

const showOdometer = (value: number): string => String(roundDistance(value));

// A field that still shows the saved value keeps it exactly: the odometer with its decimals, the time with its seconds.
const odometerFrom = (text: string, saved?: number): number =>
  saved !== undefined && text === showOdometer(saved) ? saved : parseOdometer(text);

export const TripEditor: React.FC<TripEditorProps> = ({
  isOpen,
  onClose,
  onSave,
  onDelete,
  initialTrip,
  vehicles = [],
  distanceUnit = 'km',
  allTrips = [],
  showNotification
}) => {
  const [clientName, setClientName] = useState('');
  const [startOdo, setStartOdo] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [startImage, setStartImage] = useState<string | undefined>(undefined);
  
  const [endOdo, setEndOdo] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [endImage, setEndImage] = useState<string | undefined>(undefined);

  const [notes, setNotes] = useState('');
  const [tripType, setTripType] = useState<'work' | 'personal'>('work');
  const [isTypeChosen, setIsTypeChosen] = useState(false);
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [startAddress, setStartAddress] = useState('');
  const [endAddress, setEndAddress] = useState('');
  const [startCoords, setStartCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [endCoords, setEndCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [addressChooserTarget, setAddressChooserTarget] = useState<'start' | 'end' | null>(null);
  const [isReLookingUpStart, setIsReLookingUpStart] = useState(false);
  const [isReLookingUpEnd, setIsReLookingUpEnd] = useState(false);
  const [isCommitted, setIsCommitted] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Predictive Tagging State
  const [prediction, setPrediction] = useState<TripPrediction | null>(null);
  const [isPredicting, setIsPredicting] = useState<boolean>(false);
  const [appliedPrediction, setAppliedPrediction] = useState<boolean>(false);
  const [quickReasons, setQuickReasons] = useState(() => getEnabledTripReasons());

  const startPhoto = usePhoto(startImage);
  const endPhoto = usePhoto(endImage);

  // File Input Refs
  const startFileRef = useRef<HTMLInputElement>(null);
  const endFileRef = useRef<HTMLInputElement>(null);

  // Delete protection state
  const [isDeleteMode, setIsDeleteMode] = useState(false);
  const [deletePin, setDeletePin] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const homeWorkConfig = getStoredHomeWorkConfig();

  useEffect(() => {
    if (isOpen) {
      setQuickReasons(getEnabledTripReasons());
      setIsTypeChosen(!!initialTrip?.isTypeChosen);
      if (initialTrip) {
        setClientName(initialTrip.clientName || '');
        setStartOdo(showOdometer(initialTrip.start.value));
        setStartDate(formatDateForInput(initialTrip.start.timestamp));
        setStartImage(initialTrip.start.imageUrl);
        
        setEndOdo(initialTrip.end ? showOdometer(initialTrip.end.value) : '');
        setEndDate(initialTrip.end ? formatDateForInput(initialTrip.end.timestamp) : formatDateForInput(new Date().toISOString()));
        setEndImage(initialTrip.end?.imageUrl);

        setNotes(initialTrip.notes || '');
        setTripType(initialTrip.tripType || 'work');
        setRegistrationNumber(initialTrip.registrationNumber || '');
        setStartAddress(initialTrip.startLocation?.address || initialTrip.start?.location?.address || '');
        setEndAddress(initialTrip.endLocation?.address || initialTrip.end?.location?.address || '');

        const sLat = initialTrip.startLocation?.latitude || initialTrip.start?.location?.latitude;
        const sLon = initialTrip.startLocation?.longitude || initialTrip.start?.location?.longitude;
        setStartCoords(sLat && sLon ? { latitude: sLat, longitude: sLon } : null);

        const eLat = initialTrip.endLocation?.latitude || initialTrip.end?.location?.latitude;
        const eLon = initialTrip.endLocation?.longitude || initialTrip.end?.location?.longitude;
        setEndCoords(eLat && eLon ? { latitude: eLat, longitude: eLon } : null);

        setIsCommitted(initialTrip.verificationStatus !== 'pending');
      } else {
        // New trip defaults
        setClientName('');
        setStartOdo('');
        setStartDate(formatDateForInput(new Date().toISOString()));
        setStartImage(undefined);
        
        setEndOdo('');
        setEndDate(formatDateForInput(new Date().toISOString()));
        setEndImage(undefined);

        setNotes('');
        setTripType('work');
        setRegistrationNumber(vehicles.length === 1 ? vehicles[0] : '');
        setStartAddress('');
        setEndAddress('');
        setStartCoords(null);
        setEndCoords(null);
        setIsCommitted(true);
      }
      setError(null);
      setIsDeleteMode(false);
      setDeletePin('');
      setDeleteError(null);
      setPrediction(null);
      setAppliedPrediction(false);
      setAddressChooserTarget(null);
      setIsReLookingUpStart(false);
      setIsReLookingUpEnd(false);
    }
  }, [isOpen, initialTrip]);

  const chooseType = (type: 'work' | 'personal') => {
    setTripType(type);
    setIsTypeChosen(true);
  };

  const handleReLookupStartCoords = async () => {
    if (!startCoords || (!startCoords.latitude && !startCoords.longitude)) return;
    setIsReLookingUpStart(true);
    try {
      const addr = await reverseGeocode(startCoords.latitude, startCoords.longitude, true);
      if (addr && !isPlaceholderAddress(addr) && !addr.includes('°')) {
        setStartAddress(addr);
      }
    } finally {
      setIsReLookingUpStart(false);
    }
  };

  const handleReLookupEndCoords = async () => {
    if (!endCoords || (!endCoords.latitude && !endCoords.longitude)) return;
    setIsReLookingUpEnd(true);
    try {
      const addr = await reverseGeocode(endCoords.latitude, endCoords.longitude, true);
      if (addr && !isPlaceholderAddress(addr) && !addr.includes('°')) {
        setEndAddress(addr);
      }
    } finally {
      setIsReLookingUpEnd(false);
    }
  };

  /** The recorded distance is more exact than the readings. It only changes when the readings are further apart or closer than before. */
  const distanceFrom = (startVal: number, endVal: number): number => {
    const difference = roundDistance(endVal - startVal);
    const saved = initialTrip?.end && roundDistance(initialTrip.end.value - initialTrip.start.value);
    return difference === saved ? initialTrip?.distance ?? difference : difference;
  };

  const timeFrom = (text: string, saved?: string): string => {
    if (saved && (!text || text === formatDateForInput(saved))) return saved;
    return (text ? new Date(text) : new Date()).toISOString();
  };

  /** True when the driver has emptied the address of a place. Then the place goes, because its coordinates would bring the address back. */
  const isEmptied = (end: TripEnd, address: string): boolean => !address.trim() && !!initialTrip && !!locationOf(initialTrip, end)?.address;

  /** Takes over the address and the coordinates that the form shows, if they are not the saved ones. */
  const withEditedPlace = (trip: Trip, end: TripEnd, address: string, coords: { latitude: number; longitude: number } | null): Trip => {
    if (isEmptied(end, address)) return withoutPlace(trip, end);
    const saved = initialTrip && locationOf(initialTrip, end);
    const isSame = address === (saved?.address || '') && (!coords || (coords.latitude === saved?.latitude && coords.longitude === saved.longitude));
    return isSame || !address.trim() ? trip : withAddress(trip, end, address.trim(), coords);
  };

  const handlePredictTags = async () => {
    setIsPredicting(true);
    setAppliedPrediction(false);
    try {
      const dist = distanceFrom(odometerFrom(startOdo, initialTrip?.start.value), odometerFrom(endOdo, initialTrip?.end?.value));

      const pred = await predictTripTag(
        {
          startAddress,
          endAddress,
          startLocation: { latitude: 0, longitude: 0, ...startCoords, address: startAddress },
          endLocation: { latitude: 0, longitude: 0, ...endCoords, address: endAddress },
          distance: dist > 0 ? dist : (initialTrip?.distance || 0),
          startTime: startDate ? new Date(startDate).toISOString() : new Date().toISOString(),
          vehicle: registrationNumber,
          notes: notes
        },
        allTrips
      );
      setPrediction(pred);
    } catch (e) {
      console.error("Prediction error in TripEditor", e);
    } finally {
      setIsPredicting(false);
    }
  };

  const handleApplyPrediction = () => {
    if (!prediction) return;
    if (prediction.predictedTripType) chooseType(prediction.predictedTripType);
    const filled = fillEmptyFields(prediction, clientName, notes);
    setClientName(filled.clientName);
    setNotes(filled.notes);
    setAppliedPrediction(true);
  };

  const formatDateForInput = (isoString: string) => {
    try {
      // Create date object and adjust for timezone offset to show local time in input
      const date = new Date(isoString);
      const offset = date.getTimezoneOffset() * 60000;
      const localISOTime = (new Date(date.getTime() - offset)).toISOString().slice(0, 16);
      return localISOTime;
    } catch (e) {
      return '';
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>, isStart: boolean) => {
      const file = e.target.files?.[0];
      if (file) {
          try {
              const compressed = await compressImage(file);
              if (isStart) setStartImage(compressed);
              else setEndImage(compressed);
          } catch (err) {
              alert("Failed to process image");
          }
      }
      // Reset input
      e.target.value = '';
  };

  const handleSave = () => {
    setError(null);
    const startVal = odometerFrom(startOdo, initialTrip?.start.value);
    const endVal = endOdo ? odometerFrom(endOdo, initialTrip?.end?.value) : undefined;
    
    if (isNaN(startVal)) {
      setError("Start odometer value is required.");
      return;
    }

    if (endVal === undefined ? initialTrip?.status === 'completed' : isNaN(endVal)) {
      setError("End odometer value is required.");
      return;
    }

    if (endVal !== undefined && endVal < startVal) {
      setError("End odometer cannot be less than start odometer.");
      return;
    }

    const startTime = timeFrom(startDate, initialTrip?.start.timestamp);
    let endTime = timeFrom(endDate, initialTrip?.end?.timestamp);
    if (endVal !== undefined && Date.parse(endTime) < Date.parse(startTime)) {
      if (startDate !== endDate) {
        setError("End time cannot be before start time.");
        return;
      }
      endTime = startTime; // Both are in the same minute. The form has no seconds.
    }

    // Everything that the form does not show stays as it is
    let trip: Trip = {
      ...initialTrip,
      id: initialTrip?.id || crypto.randomUUID(),
      status: endVal !== undefined ? 'completed' : 'active',
      verificationStatus: endVal !== undefined ? (isCommitted ? 'verified' : 'pending') : undefined,
      start: {
        ...initialTrip?.start,
        value: startVal,
        timestamp: startTime,
        imageUrl: startImage
      },
      end: endVal !== undefined ? {
        ...initialTrip?.end,
        value: endVal,
        timestamp: endTime,
        imageUrl: endImage
      } : undefined,
      distance: initialTrip?.isCalibration ? 0 : (endVal !== undefined ? distanceFrom(startVal, endVal) : undefined),
      clientName: clientName,
      notes: notes,
      tripType: tripType,
      isTypeChosen: isTypeChosen || undefined,
      isEndTyped: (initialTrip?.end && endVal !== initialTrip.end.value) || initialTrip?.isEndTyped || undefined,
      registrationNumber: registrationNumber
    };
    trip = withEditedPlace(trip, 'start', startAddress, startCoords);
    trip = withEditedPlace(trip, 'end', endAddress, endCoords);

    if (onSave(trip)) onClose();
  };

  const handleDeleteClick = () => {
    setIsDeleteMode(true);
    setDeletePin('');
    setDeleteError(null);
  };

  const handleConfirmDelete = () => {
    if (deletePin === '0000') {
      if (initialTrip) {
        onDelete(initialTrip.id);
        onClose();
      }
    } else {
      setDeleteError("Incorrect PIN");
    }
  };

  const handleCancelDelete = () => {
    setIsDeleteMode(false);
    setDeletePin('');
    setDeleteError(null);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
          <h2 className="text-xl font-bold text-gray-800">
            {initialTrip ? 'Edit Trip' : 'Add Manual Trip'}
          </h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X size={24} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {error && (
            <div className="bg-red-50 text-red-600 px-4 py-3 rounded-lg text-sm flex items-center">
              <AlertCircle size={16} className="mr-2" />
              {error}
            </div>
          )}

          {/* Odometer Calibration Baseline Protection Notice */}
          {initialTrip?.isCalibration && (
            <div className="bg-purple-50 border border-purple-200 rounded-xl p-3.5 flex items-start space-x-2.5 text-xs text-purple-900 shadow-2xs">
              <Gauge size={18} className="text-purple-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold block text-sm text-purple-950">ATO Odometer Baseline Calibration</span>
                <p className="text-purple-800 text-[11px] mt-0.5 leading-relaxed">
                  This record is an odometer baseline alignment checkpoint and is <strong>kept strictly separate from driving travel distance</strong> (0 {distanceUnit} counted towards travel) so your business percentage is 100% accurate.
                </p>
              </div>
            </div>
          )}

          {/* AI Predictive Tagging Assistant */}
          <div className="bg-gradient-to-r from-indigo-50 via-purple-50 to-blue-50 border border-indigo-100 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-1.5 text-xs font-bold text-indigo-900">
                <Sparkles size={14} className="text-indigo-600 animate-spin" style={{ animationDuration: '6s' }} />
                <span>AI Predictive Tagging</span>
              </div>
              <button
                type="button"
                onClick={handlePredictTags}
                disabled={isPredicting || isDeleteMode}
                className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 text-white text-xs font-semibold rounded-lg shadow-xs flex items-center space-x-1 transition"
              >
                <Sparkles size={12} />
                <span>{isPredicting ? 'Analyzing...' : 'Predict Tags'}</span>
              </button>
            </div>

            {prediction && (
              <div className="mt-2 pt-2 border-t border-indigo-200/60 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-gray-700">
                    Suggested: <span className={prediction.predictedTripType === 'work' ? 'text-indigo-700 font-bold' : 'text-emerald-700 font-bold'}>{prediction.predictedTripType.toUpperCase()}</span>
                    {prediction.predictedClient ? ` • ${prediction.predictedClient}` : ''}
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full font-bold bg-indigo-100 text-indigo-700">
                    {prediction.confidence}% confidence
                  </span>
                </div>
                <p className="text-gray-500 text-[11px] italic">
                  "{prediction.explanation || prediction.predictedReason}"
                </p>
                <div className="pt-1 flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={handleApplyPrediction}
                    disabled={appliedPrediction}
                    className="w-full py-1.5 bg-white border border-indigo-300 hover:border-indigo-400 text-indigo-700 font-semibold rounded-lg shadow-xs flex items-center justify-center space-x-1.5 transition text-xs"
                  >
                    {appliedPrediction ? (
                      <>
                        <Check size={13} className="text-emerald-600" />
                        <span>Applied!</span>
                      </>
                    ) : (
                      <>
                        <Sparkles size={13} className="text-indigo-600" />
                        <span>Apply Suggestion</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Trip Type */}
          <div className="space-y-1">
             <label className="text-sm font-semibold text-gray-700">Trip Type</label>
             <div className="grid grid-cols-2 gap-3 p-1 bg-gray-100 rounded-lg">
                <button
                  onClick={() => chooseType('work')}
                  disabled={isDeleteMode}
                  className={`flex items-center justify-center py-2 text-sm font-medium rounded-md transition ${
                    tripType === 'work' 
                      ? 'bg-white text-indigo-600 shadow-sm' 
                      : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <Briefcase size={16} className="mr-2" />
                  Work
                </button>
                <button
                  onClick={() => chooseType('personal')}
                  disabled={isDeleteMode}
                  className={`flex items-center justify-center py-2 text-sm font-medium rounded-md transition ${
                    tripType === 'personal' 
                      ? 'bg-white text-green-600 shadow-sm' 
                      : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <User size={16} className="mr-2" />
                  Personal
                </button>
              </div>
          </div>
          
          {/* Vehicle Selection */}
          <div className="space-y-1">
             <label className="text-sm font-semibold text-gray-700 flex items-center">
               <Car size={14} className="mr-1.5 text-gray-400" />
               Vehicle
             </label>
             <select
               value={registrationNumber}
               onChange={(e) => setRegistrationNumber(e.target.value)}
               className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none appearance-none"
               disabled={isDeleteMode}
             >
               <option value="">Select Vehicle...</option>
               {vehicles.map(v => (
                 <option key={v} value={v}>{v}</option>
               ))}
               {vehicles.length === 0 && <option value="" disabled>Add vehicles in Settings</option>}
             </select>
          </div>

          {/* Client Name */}
          <div className="space-y-1">
            <label className="text-sm font-semibold text-gray-700 flex items-center">
              <Briefcase size={14} className="mr-1.5 text-gray-400" />
              Client Name
            </label>
            <input
              type="text"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="e.g. Acme Corp"
              className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
              disabled={isDeleteMode}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Start Odometer */}
            <div className="space-y-1">
              <label className="text-sm font-semibold text-gray-700 flex items-center">
                <Hash size={14} className="mr-1.5 text-gray-400" />
                Start Odo ({distanceUnit})
              </label>
              <div className="flex gap-2">
                 <input
                    type="number"
                    value={startOdo}
                    onChange={(e) => setStartOdo(e.target.value)}
                    className="flex-1 min-w-0 px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                    disabled={isDeleteMode}
                 />
                 <button 
                    onClick={() => startFileRef.current?.click()}
                    disabled={isDeleteMode}
                    className="p-2 border border-gray-200 rounded-lg hover:bg-gray-50 flex items-center justify-center shrink-0 w-12"
                    title="Add Photo"
                 >
                    {startPhoto ? (
                        <img src={startPhoto} alt="Start" className="w-8 h-8 object-cover rounded" />
                    ) : (
                        <ImageIcon size={20} className="text-gray-400" />
                    )}
                 </button>
                 <input type="file" ref={startFileRef} className="hidden" accept="image/*" onChange={(e) => handleFileSelect(e, true)} />
              </div>
            </div>
             {/* Start Date */}
             <div className="space-y-1">
              <label className="text-sm font-semibold text-gray-700">Start Time</label>
              <input
                type="datetime-local"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none text-sm"
                disabled={isDeleteMode}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* End Odometer */}
            <div className="space-y-1">
              <label className="text-sm font-semibold text-gray-700 flex items-center">
                <Hash size={14} className="mr-1.5 text-gray-400" />
                End Odo ({distanceUnit})
              </label>
              <div className="flex gap-2">
                 <input
                    type="number"
                    value={endOdo}
                    onChange={(e) => setEndOdo(e.target.value)}
                    className="flex-1 min-w-0 px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                    disabled={isDeleteMode}
                 />
                 <button 
                    onClick={() => endFileRef.current?.click()}
                    disabled={isDeleteMode}
                    className="p-2 border border-gray-200 rounded-lg hover:bg-gray-50 flex items-center justify-center shrink-0 w-12"
                    title="Add Photo"
                 >
                    {endPhoto ? (
                        <img src={endPhoto} alt="End" className="w-8 h-8 object-cover rounded" />
                    ) : (
                        <ImageIcon size={20} className="text-gray-400" />
                    )}
                 </button>
                 <input type="file" ref={endFileRef} className="hidden" accept="image/*" onChange={(e) => handleFileSelect(e, false)} />
              </div>
            </div>
            {/* End Date */}
            <div className="space-y-1">
              <label className="text-sm font-semibold text-gray-700">End Time</label>
              <input
                type="datetime-local"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none text-sm"
                disabled={isDeleteMode}
              />
            </div>
          </div>

          {/* Route Addresses: Start & Destination with Choose and Re-lookup */}
          <div className="bg-gray-50/80 border border-gray-200/90 rounded-2xl p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center">
                <MapPin size={14} className="mr-1.5 text-indigo-600" />
                Route Addresses & GPS Coordinates
              </span>
              <span className="text-[10px] text-gray-400">
                Choose or re-look-up addresses
              </span>
            </div>

            {/* Start Address */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-gray-700 flex items-center">
                  <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 mr-1.5 shrink-0" />
                  Start Address
                </label>
                {startCoords && (
                  <span className="font-mono text-[10px] text-gray-500 bg-white px-1.5 py-0.5 rounded border border-gray-200">
                    GPS: {startCoords.latitude.toFixed(4)}, {startCoords.longitude.toFixed(4)}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                <input
                  type="text"
                  value={startAddress}
                  onChange={(e) => setStartAddress(e.target.value)}
                  placeholder="e.g. 12 Smith St, Parramatta or Home"
                  className="flex-1 basis-full sm:basis-0 min-w-0 px-3 py-2 border border-gray-300 rounded-xl bg-white text-gray-900 focus:ring-2 focus:ring-emerald-500 outline-none text-xs"
                  disabled={isDeleteMode}
                />
                <button
                  type="button"
                  onClick={() => setAddressChooserTarget('start')}
                  className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded-xl text-xs border border-indigo-200 transition flex items-center space-x-1 shrink-0"
                  title="Search or choose start address"
                >
                  <Search size={13} />
                  <span>Choose</span>
                </button>
                {startCoords && (
                  <button
                    type="button"
                    onClick={handleReLookupStartCoords}
                    disabled={isReLookingUpStart}
                    className="px-3 py-2 bg-white hover:bg-gray-100 text-gray-700 font-bold rounded-xl text-xs border border-gray-300 transition flex items-center space-x-1 shrink-0"
                    title="Re-query reverse geocoding from saved GPS coordinates"
                  >
                    {isReLookingUpStart ? (
                      <Loader2 size={13} className="animate-spin text-indigo-600" />
                    ) : (
                      <RotateCcw size={13} className="text-indigo-600" />
                    )}
                    <span className="hidden sm:inline">Re-lookup</span>
                  </button>
                )}
              </div>

              {isEmptied('start', startAddress) && startCoords && (
                <p className="text-[11px] text-amber-700">Saving also removes the GPS coordinates of this place.</p>
              )}

              {/* Quick Presets */}
              <div className="flex items-center space-x-1.5 pt-0.5">
                <span className="text-[10px] text-gray-400">Quick:</span>
                {homeWorkConfig.home?.address && (
                  <button
                    type="button"
                    onClick={() => {
                      setStartAddress(homeWorkConfig.home.address);
                      if (homeWorkConfig.home.latitude && homeWorkConfig.home.longitude) {
                        setStartCoords({ latitude: homeWorkConfig.home.latitude, longitude: homeWorkConfig.home.longitude });
                      }
                    }}
                    className="px-2 py-0.5 bg-white hover:bg-emerald-50 text-[10px] font-semibold text-emerald-800 border border-emerald-200 rounded-md transition"
                  >
                    🏠 Home
                  </button>
                )}
                {homeWorkConfig.work?.address && (
                  <button
                    type="button"
                    onClick={() => {
                      setStartAddress(homeWorkConfig.work.address);
                      if (homeWorkConfig.work.latitude && homeWorkConfig.work.longitude) {
                        setStartCoords({ latitude: homeWorkConfig.work.latitude, longitude: homeWorkConfig.work.longitude });
                      }
                    }}
                    className="px-2 py-0.5 bg-white hover:bg-blue-50 text-[10px] font-semibold text-blue-800 border border-blue-200 rounded-md transition"
                  >
                    🏢 Work
                  </button>
                )}
              </div>
            </div>

            {/* Destination / End Address */}
            <div className="space-y-1.5 pt-1 border-t border-gray-200/60">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-gray-700 flex items-center">
                  <div className="w-2.5 h-2.5 rounded-full bg-rose-500 mr-1.5 shrink-0" />
                  Destination / End Address
                </label>
                {endCoords && (
                  <span className="font-mono text-[10px] text-gray-500 bg-white px-1.5 py-0.5 rounded border border-gray-200">
                    GPS: {endCoords.latitude.toFixed(4)}, {endCoords.longitude.toFixed(4)}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                <input
                  type="text"
                  value={endAddress}
                  onChange={(e) => setEndAddress(e.target.value)}
                  placeholder="e.g. 88 George St, Sydney or Client Site"
                  className="flex-1 basis-full sm:basis-0 min-w-0 px-3 py-2 border border-gray-300 rounded-xl bg-white text-gray-900 focus:ring-2 focus:ring-rose-500 outline-none text-xs"
                  disabled={isDeleteMode}
                />
                <button
                  type="button"
                  onClick={() => setAddressChooserTarget('end')}
                  className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded-xl text-xs border border-indigo-200 transition flex items-center space-x-1 shrink-0"
                  title="Search or choose destination address"
                >
                  <Search size={13} />
                  <span>Choose</span>
                </button>
                {endCoords && (
                  <button
                    type="button"
                    onClick={handleReLookupEndCoords}
                    disabled={isReLookingUpEnd}
                    className="px-3 py-2 bg-white hover:bg-gray-100 text-gray-700 font-bold rounded-xl text-xs border border-gray-300 transition flex items-center space-x-1 shrink-0"
                    title="Re-query reverse geocoding from saved GPS coordinates"
                  >
                    {isReLookingUpEnd ? (
                      <Loader2 size={13} className="animate-spin text-indigo-600" />
                    ) : (
                      <RotateCcw size={13} className="text-indigo-600" />
                    )}
                    <span className="hidden sm:inline">Re-lookup</span>
                  </button>
                )}
              </div>

              {isEmptied('end', endAddress) && endCoords && (
                <p className="text-[11px] text-amber-700">Saving also removes the GPS coordinates of this place.</p>
              )}

              {/* Quick Presets */}
              <div className="flex items-center space-x-1.5 pt-0.5">
                <span className="text-[10px] text-gray-400">Quick:</span>
                {homeWorkConfig.home?.address && (
                  <button
                    type="button"
                    onClick={() => {
                      setEndAddress(homeWorkConfig.home.address);
                      if (homeWorkConfig.home.latitude && homeWorkConfig.home.longitude) {
                        setEndCoords({ latitude: homeWorkConfig.home.latitude, longitude: homeWorkConfig.home.longitude });
                      }
                    }}
                    className="px-2 py-0.5 bg-white hover:bg-emerald-50 text-[10px] font-semibold text-emerald-800 border border-emerald-200 rounded-md transition"
                  >
                    🏠 Home
                  </button>
                )}
                {homeWorkConfig.work?.address && (
                  <button
                    type="button"
                    onClick={() => {
                      setEndAddress(homeWorkConfig.work.address);
                      if (homeWorkConfig.work.latitude && homeWorkConfig.work.longitude) {
                        setEndCoords({ latitude: homeWorkConfig.work.latitude, longitude: homeWorkConfig.work.longitude });
                      }
                    }}
                    className="px-2 py-0.5 bg-white hover:bg-blue-50 text-[10px] font-semibold text-blue-800 border border-blue-200 rounded-md transition"
                  >
                    🏢 Work
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Notes / Reason */}
          <div className="space-y-1.5">
            <label className="text-sm font-semibold text-gray-700 flex items-center justify-between">
              <span className="flex items-center">
                <FileText size={14} className="mr-1.5 text-gray-400" />
                Reason for Journey <span className="text-xs font-normal text-gray-500 ml-1">(Required for ATO)</span>
              </span>
              {quickReasons.length > 0 && (
                <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">
                  Quick Select Below
                </span>
              )}
            </label>

            {/* Easy-Select Quick Reasons Chips */}
            {quickReasons.length > 0 && (
              <div className="bg-gray-50 border border-gray-200/80 rounded-xl p-2.5 space-y-1.5">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">
                  Tap to set recommended reason:
                </span>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-0.5">
                  {quickReasons.map(r => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setNotes(r.label)}
                      disabled={isDeleteMode}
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

            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="e.g. Client Community Access, Medical Appointment Transport"
              className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none resize-none text-xs"
              disabled={isDeleteMode}
            />
          </div>

          {/* Verification Status Checkbox */}
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 flex items-start space-x-3">
            <input
              type="checkbox"
              id="isCommitted"
              checked={isCommitted}
              onChange={(e) => setIsCommitted(e.target.checked)}
              className="mt-0.5 h-4 w-4 text-emerald-600 rounded border-gray-300 focus:ring-emerald-500 cursor-pointer"
            />
            <label htmlFor="isCommitted" className="text-xs text-gray-700 cursor-pointer select-none">
              <span className="font-semibold block text-gray-900">
                {isCommitted ? '✓ Verified & Committed to Official Logbook' : '⏳ Keep in Verification Queue'}
              </span>
              <span className="text-gray-500 text-[11px] block mt-0.5">
                {isCommitted 
                  ? 'This trip is verified and committed to your final record.' 
                  : 'Trip will remain in the verification queue so you can review details before committing.'}
              </span>
            </label>
          </div>
        </div>

        {/* Footer Area */}
        <div className={`px-6 py-4 border-t border-gray-100 transition-colors duration-300 ${isDeleteMode ? 'bg-red-50' : 'bg-gray-50'}`}>
          {isDeleteMode ? (
             <div className="flex flex-col space-y-3">
               <div className="flex items-center justify-between">
                  <div className="flex items-center text-red-700 font-semibold text-sm">
                    <Lock size={16} className="mr-2" />
                    Security Check
                  </div>
                  {deleteError && (
                    <span className="text-xs text-red-600 font-bold bg-red-100 px-2 py-0.5 rounded animate-pulse">
                      {deleteError}
                    </span>
                  )}
               </div>
               <div className="flex flex-col sm:flex-row gap-3">
                 <div className="relative grow w-full sm:w-auto">
                   <input 
                      type="password" 
                      value={deletePin}
                      onChange={(e) => setDeletePin(e.target.value)}
                      placeholder="PIN: 0000"
                      className="w-full px-3 py-2 text-sm border border-red-200 rounded-lg focus:ring-2 focus:ring-red-500 outline-none"
                      autoFocus
                    />
                 </div>
                 <div className="flex gap-3 justify-end">
                    <button 
                        onClick={handleConfirmDelete}
                        className="flex-1 sm:flex-none px-4 py-2 bg-red-600 text-white text-sm font-semibold rounded-lg hover:bg-red-700 shadow-sm whitespace-nowrap"
                    >
                        Confirm Delete
                    </button>
                    <button 
                        onClick={handleCancelDelete}
                        className="flex-1 sm:flex-none px-4 py-2 bg-white text-gray-700 text-sm font-medium border border-gray-200 rounded-lg hover:bg-gray-50"
                    >
                        Cancel
                    </button>
                 </div>
               </div>
             </div>
          ) : (
            <div className="flex flex-wrap justify-between items-center gap-y-2">
              {initialTrip ? (
                <button 
                  onClick={handleDeleteClick}
                  className="text-red-500 hover:text-red-700 flex items-center px-3 py-2 rounded hover:bg-red-50 transition"
                  title="Delete Trip"
                >
                  <Trash2 size={18} className="mr-2" />
                  Delete
                </button>
              ) : (
                <div></div> // Spacer
              )}
            
              <div className="flex flex-1 basis-48 justify-end space-x-3">
                <button 
                  onClick={onClose}
                  className="px-4 py-2 text-gray-600 hover:bg-gray-200 rounded-lg transition"
                >
                  Cancel
                </button>
                <button 
                  onClick={handleSave}
                  className="px-6 py-2 bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700 shadow-md transition flex items-center"
                >
                  <Save size={18} className="mr-2" />
                  Save Trip
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Address Chooser Modal */}
      {addressChooserTarget && (
        <AddressChooserModal
          isOpen={!!addressChooserTarget}
          onClose={() => setAddressChooserTarget(null)}
          title={addressChooserTarget === 'start' ? 'Choose Start Address' : 'Choose Destination Address'}
          targetType={addressChooserTarget}
          currentAddress={addressChooserTarget === 'start' ? startAddress : endAddress}
          coordinates={addressChooserTarget === 'start' ? startCoords : endCoords}
          startAddress={startAddress}
          endAddress={endAddress}
          startCoordinates={startCoords}
          endCoordinates={endCoords}
          allTrips={allTrips}
          onSelectAddress={(addr, newCoords, target) => {
            const actualTarget = target || addressChooserTarget;
            if (actualTarget === 'start') {
              setStartAddress(addr);
              if (newCoords) setStartCoords(newCoords);
            } else {
              setEndAddress(addr);
              if (newCoords) setEndCoords(newCoords);
            }
          }}
          showNotification={showNotification}
        />
      )}
    </div>
  );
};
