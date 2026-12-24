import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Gauge,
  Camera,
  CheckCircle2,
  AlertTriangle,
  HelpCircle,
  FileCheck,
  Calendar,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  History,
  Info,
  Keyboard,
  CameraOff,
  Loader2,
  Upload,
  RotateCw,
  Eye
} from 'lucide-react';
import { Trip, VehicleCalibrationStatus } from '../types';
import {
  getVehicleCalibrationStatus,
  createAtoCalibrationTrip
} from '../services/odometerCalibrationService';
import { OdometerScanner, compressImage } from './OdometerScanner';
import { extractOdometerReading } from '../services/geminiService';

interface OdometerCalibrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  vehicles: string[];
  selectedVehicle?: string;
  history: Trip[];
  /** Returns false when the entry could not be saved. Then the dialog stays open. */
  onSaveCalibrationTrip: (trip: Trip) => boolean;
  lastKnownOdoForVehicle: (reg: string) => number | null;
  distanceUnit: 'km' | 'mi';
  showNotification?: (msg: string, type?: 'success' | 'error') => void;
}

export const OdometerCalibrationModal: React.FC<OdometerCalibrationModalProps> = ({
  isOpen,
  onClose,
  vehicles,
  selectedVehicle: initialVehicle,
  history,
  onSaveCalibrationTrip,
  lastKnownOdoForVehicle,
  distanceUnit,
  showNotification
}) => {
  const [vehicle, setVehicle] = useState<string>('');
  const [physicalOdo, setPhysicalOdo] = useState<string>('');
  const [notes, setNotes] = useState<string>('ATO Monthly Calibration & Cluster Sync');
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(undefined);
  const [isAnalyzingPhoto, setIsAnalyzingPhoto] = useState<boolean>(false);
  const [showScanner, setShowScanner] = useState<boolean>(false);
  const [showAtoGuide, setShowAtoGuide] = useState<boolean>(false);
  const [showPhotoZoom, setShowPhotoZoom] = useState<boolean>(false);
  // The reading the driver typed or confirmed. The AI never replaces it.
  const ownReadingRef = useRef('');

  useEffect(() => {
    if (isOpen) {
      const v = initialVehicle || (vehicles.length > 0 ? vehicles[0] : '');
      setVehicle(v);
      const appOdo = v ? lastKnownOdoForVehicle(v) : null;
      setPhysicalOdo(appOdo !== null ? appOdo.toString() : '');
      ownReadingRef.current = '';
      setPhotoUrl(undefined);
      setIsAnalyzingPhoto(false);
      setShowScanner(false);
      setShowAtoGuide(false);
      setShowPhotoZoom(false);
    }
  }, [isOpen, initialVehicle, vehicles]);

  if (!isOpen) return null;

  const currentAppOdo = vehicle ? (lastKnownOdoForVehicle(vehicle) || 0) : 0;
  const parsedPhysicalOdo = parseInt(physicalOdo, 10);
  const isValidNumber = !isNaN(parsedPhysicalOdo) && parsedPhysicalOdo > 0;
  const drift = isValidNumber ? parsedPhysicalOdo - currentAppOdo : 0;
  const calibStatus = vehicle ? getVehicleCalibrationStatus(vehicle, history) : null;

  const handleApplyCalibration = () => {
    if (!vehicle) {
      showNotification?.('Please select a vehicle to calibrate.', 'error');
      return;
    }

    if (!isValidNumber) {
      showNotification?.('Please enter a valid physical odometer reading.', 'error');
      return;
    }

    if (currentAppOdo > 0 && parsedPhysicalOdo < currentAppOdo) {
      const confirmed = window.confirm(
        `Physical reading (${parsedPhysicalOdo} ${distanceUnit}) is lower than current logbook (${currentAppOdo} ${distanceUnit}). Continue with cluster adjustment?`
      );
      if (!confirmed) return;
    }

    const calibrationTrip = createAtoCalibrationTrip(
      vehicle,
      parsedPhysicalOdo,
      currentAppOdo,
      photoUrl,
      notes
    );

    if (!onSaveCalibrationTrip(calibrationTrip)) return;
    showNotification?.(
      currentAppOdo === 0
        ? `Initial odometer baseline set to ${parsedPhysicalOdo.toLocaleString()} ${distanceUnit} for ${vehicle}! Kept separate from travelled distance.`
        : `Odometer calibrated for ${vehicle}! Baseline synchronized at ${parsedPhysicalOdo.toLocaleString()} ${distanceUnit}.`,
      'success'
    );
    onClose();
  };

  const handleScanComplete = (value: number, imageUrl: string) => {
    setPhysicalOdo(value.toString());
    ownReadingRef.current = value.toString();
    setPhotoUrl(imageUrl);
    setShowScanner(false);
    showNotification?.(`Cluster scanned: ${value.toLocaleString()} ${distanceUnit}`, 'success');
  };

  const handleDirectPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsAnalyzingPhoto(true);
    try {
      const compressedDataUrl = await compressImage(file);
      setPhotoUrl(compressedDataUrl);

      showNotification?.('Analyzing dashboard cluster photo with AI...', 'success');

      try {
        const detectedReading = await extractOdometerReading(compressedDataUrl);
        if (detectedReading !== null && detectedReading > 0 && ownReadingRef.current) {
          showNotification?.(
            `The AI read ${detectedReading.toLocaleString()} ${distanceUnit} from the photo. Your own entry stays.`,
            'success'
          );
        } else if (detectedReading !== null && detectedReading > 0) {
          setPhysicalOdo(detectedReading.toString());
          showNotification?.(
            `AI detected cluster reading: ${detectedReading.toLocaleString()} ${distanceUnit}!`,
            'success'
          );
        } else {
          showNotification?.(
            'Photo attached! Please confirm or enter the odometer reading on the keypad.',
            'success'
          );
        }
      } catch (err: any) {
        console.warn('AI cluster extraction error:', err);
        showNotification?.(
          'Photo attached! Enter or verify the cluster reading below.',
          'success'
        );
      }
    } catch (err) {
      console.error('Failed to compress camera image:', err);
      showNotification?.('Failed to process dashboard photo.', 'error');
    } finally {
      setIsAnalyzingPhoto(false);
      e.target.value = '';
    }
  };

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-fade-in">
        <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[92vh]">
          {/* Header */}
          <div className="px-6 py-4.5 border-b border-gray-100 flex justify-between items-center bg-gradient-to-r from-amber-600 via-amber-700 to-indigo-800 text-white shrink-0">
            <div className="flex items-center space-x-2.5">
              <div className="bg-white/20 p-2.5 rounded-2xl backdrop-blur-md">
                <Gauge size={22} className="text-white" />
              </div>
              <div>
                <h2 className="text-base font-bold flex items-center gap-1.5">
                  <span>ATO Odometer Calibration</span>
                  <span className="text-[10px] uppercase font-bold tracking-wider bg-white/20 px-2 py-0.5 rounded-full">
                    Monthly
                  </span>
                </h2>
                <p className="text-xs text-amber-100">
                  Align physical dashboard cluster with digital logbook records
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="text-white/80 hover:text-white p-1 rounded-full hover:bg-white/10 transition"
            >
              <X size={20} />
            </button>
          </div>

          {/* Modal Content */}
          <div className="p-6 space-y-5 overflow-y-auto">
            {/* Vehicle Selection & Status Banner */}
            <div>
              <label className="text-xs font-bold text-gray-700 uppercase tracking-wider block mb-1.5">
                Vehicle To Calibrate
              </label>
              <select
                value={vehicle}
                onChange={(e) => {
                  const newV = e.target.value;
                  setVehicle(newV);
                  const o = lastKnownOdoForVehicle(newV);
                  setPhysicalOdo(o !== null ? o.toString() : '');
                  ownReadingRef.current = '';
                }}
                className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl text-gray-800 font-mono font-medium focus:ring-2 focus:ring-amber-500 outline-none"
              >
                {vehicles.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>

              {calibStatus && (
                <div className="mt-2 flex items-center justify-between text-[11px] px-3 py-1.5 rounded-lg bg-gray-50 border border-gray-200/80">
                  <span className="text-gray-500 flex items-center gap-1">
                    <History size={12} />
                    Last calibrated:
                  </span>
                  <span className={`font-semibold ${calibStatus.isOverdue ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {calibStatus.lastCalibrationDate
                      ? `${calibStatus.daysSinceLastCalibration} days ago (${new Date(calibStatus.lastCalibrationDate).toLocaleDateString()})`
                      : 'Never (Initial calibration needed)'}
                  </span>
                </div>
              )}
            </div>

            {/* Reconciliation Comparison Cards */}
            <div className="grid grid-cols-2 gap-3">
              {/* App Estimated Odometer */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                  Logbook Recorded
                </span>
                <div className="text-xl font-mono font-black text-slate-800">
                  {currentAppOdo.toLocaleString()}
                  <span className="text-xs font-normal text-slate-400 ml-1">{distanceUnit}</span>
                </div>
                <p className="text-[10px] text-slate-400 leading-snug">
                  Based on sum of completed GPS & camera trips.
                </p>
              </div>

              {/* Physical Dashboard Reading */}
              <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-3.5 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 block">
                  Actual Dashboard Cluster
                </span>
                <div className="text-xl font-mono font-black text-amber-950">
                  {isValidNumber ? parsedPhysicalOdo.toLocaleString() : '---'}
                  <span className="text-xs font-normal text-amber-600 ml-1">{distanceUnit}</span>
                </div>
                <p className="text-[10px] text-amber-700 leading-snug">
                  Enter physical reading or snap dashboard below.
                </p>
              </div>
            </div>

            {/* Input & AI Dashboard Scanner */}
            <div className="space-y-2.5">
              <div className="flex justify-between items-center">
                <label className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
                  <Keyboard size={14} className="text-amber-600" />
                  <span>Physical Dashboard Reading ({distanceUnit})</span>
                </label>
                {photoUrl && (
                  <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 size={12} className="text-emerald-600" />
                    Photo Attached
                  </span>
                )}
              </div>

              {/* Direct Hidden File Inputs for System Camera & Gallery */}
              <input
                id="calib-camera-input"
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                onChange={handleDirectPhotoUpload}
              />
              <input
                id="calib-gallery-input"
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={handleDirectPhotoUpload}
              />

              {/* Camera Trigger Buttons Row */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowScanner(true)}
                  className="py-3 px-3 bg-gradient-to-r from-indigo-600 via-indigo-700 to-indigo-800 hover:from-indigo-500 hover:to-indigo-700 text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 shadow-sm active:scale-95"
                  title="Snap photo directly with live camera & pinch zoom"
                >
                  <Camera size={16} className="shrink-0 text-white" />
                  <span>Snap Photo (Camera)</span>
                </button>

                <label
                  htmlFor="calib-gallery-input"
                  className="cursor-pointer py-3 px-3 bg-gray-100 hover:bg-gray-200 text-gray-800 border border-gray-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 text-center active:scale-95"
                  title="Upload an existing photo from your device gallery"
                >
                  <Upload size={16} className="text-gray-600 shrink-0" />
                  <span>Device Gallery</span>
                </label>
              </div>

              {/* AI Processing Status */}
              {isAnalyzingPhoto && (
                <div className="flex items-center justify-center gap-2 py-2 px-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-900 animate-pulse">
                  <Loader2 className="animate-spin text-amber-600" size={15} />
                  <span>AI Scanning Dashboard Cluster Reading...</span>
                </div>
              )}

              {/* Odometer Numeric Input */}
              <div className="relative">
                <input
                  type="number"
                  value={physicalOdo}
                  onChange={(e) => {
                    setPhysicalOdo(e.target.value);
                    ownReadingRef.current = e.target.value;
                  }}
                  placeholder={currentAppOdo.toString()}
                  className="w-full px-4 py-3 text-lg font-mono font-bold bg-white border border-gray-300 rounded-2xl focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none text-gray-900 shadow-2xs"
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-400 uppercase">
                  {distanceUnit}
                </span>
              </div>

              {/* Photo Attached Preview Card */}
              {photoUrl ? (
                <div className="bg-emerald-50/80 border border-emerald-200 rounded-2xl p-3 flex items-center justify-between gap-3 animate-fade-in">
                  <div className="flex items-center space-x-3 overflow-hidden">
                    <div
                      className="relative w-14 h-14 rounded-xl overflow-hidden bg-black shrink-0 cursor-pointer border border-emerald-300 group"
                      onClick={() => setShowPhotoZoom(true)}
                      title="Click to enlarge photo"
                    >
                      <img
                        src={photoUrl}
                        alt="Dashboard Cluster"
                        className="w-full h-full object-cover group-hover:scale-105 transition"
                      />
                      <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                        <Eye size={16} className="text-white" />
                      </div>
                    </div>
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-bold text-emerald-950 flex items-center gap-1">
                        <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                        <span className="truncate">Dashboard Photo Attached</span>
                      </div>
                      <p className="text-[10.5px] text-emerald-800 leading-tight">
                        Complies with ATO Section 28 substantiation guidelines.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowScanner(true)}
                      className="text-[11px] font-bold text-indigo-700 hover:text-indigo-900 hover:underline flex items-center gap-1 self-end"
                    >
                      <RotateCw size={11} />
                      <span>Retake</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPhotoUrl(undefined)}
                      className="text-[11px] font-medium text-gray-400 hover:text-red-600 hover:underline self-end"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between text-[11px] text-gray-500 px-1">
                  <span className="flex items-center gap-1">
                    <CameraOff size={12} className="text-gray-400" />
                    Keypad entry active — snap or upload cluster photo for ATO audit proof.
                  </span>
                </div>
              )}
            </div>

            {/* Calculated Variance / Drift Explanation */}
            {isValidNumber && (
              <div
                className={`p-3.5 rounded-2xl border ${
                  currentAppOdo === 0
                    ? 'bg-purple-50/80 border-purple-200 text-purple-900'
                    : drift === 0
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                    : drift > 0
                    ? 'bg-blue-50/70 border-blue-200 text-blue-900'
                    : 'bg-amber-50/70 border-amber-200 text-amber-900'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-bold mb-1">
                  <span>{currentAppOdo === 0 ? 'Initial Baseline Calibration' : 'Reconciliation Variance'}</span>
                  <span className="font-mono text-sm">
                    {currentAppOdo === 0 ? `${parsedPhysicalOdo.toLocaleString()} ${distanceUnit}` : (drift > 0 ? `+${drift}` : drift) + ` ${distanceUnit}`}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed opacity-90">
                  {currentAppOdo === 0 ? (
                    <>
                      <strong>Starting Odometer Set:</strong> Baseline odometer calibrated to <strong>{parsedPhysicalOdo.toLocaleString()} {distanceUnit}</strong>. This baseline is kept strictly separate from actual travel distance (0 driving KMs) so your logbook business percentage remains 100% accurate.
                    </>
                  ) : drift === 0 ? (
                    <>
                      <strong>Perfect Match:</strong> Your logbook is 100% aligned with the physical dashboard. Baseline confirmed (0 driving distance added).
                    </>
                  ) : drift > 0 ? (
                    <>
                      <strong>+{drift} {distanceUnit} cluster alignment:</strong> Dashboard cluster synchronized with physical reading. Baseline aligned and kept separate from driving travel to protect business percentage.
                    </>
                  ) : (
                    <>
                      <strong>{drift} {distanceUnit} cluster alignment:</strong> Dashboard odometer adjusted to exact physical reading without altering travelled driving distance.
                    </>
                  )}
                </p>
              </div>
            )}

            {/* Reason / Notes */}
            <div>
              <label className="text-xs font-medium text-gray-700 block mb-1">
                Calibration Note / Tax Record Reason
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Monthly calibration / 15,000km service invoice sync"
                className="w-full px-3.5 py-2 text-xs bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none text-gray-800"
              />
            </div>

            {/* ATO Compliance Accordion */}
            <div className="border border-gray-200 rounded-2xl p-3.5 bg-gray-50/60">
              <button
                type="button"
                onClick={() => setShowAtoGuide(!showAtoGuide)}
                className="w-full flex items-center justify-between text-xs font-bold text-gray-700"
              >
                <div className="flex items-center gap-1.5 text-indigo-900">
                  <ShieldCheck size={16} className="text-indigo-600" />
                  <span>Why Monthly Calibration Keeps You ATO Compliant</span>
                </div>
                <span className="text-indigo-600 text-xs">{showAtoGuide ? 'Hide' : 'Read'}</span>
              </button>

              {showAtoGuide && (
                <div className="mt-2.5 pt-2.5 border-t border-gray-200 text-[11px] text-gray-600 space-y-1.5 leading-relaxed">
                  <p>
                    <strong>1. Continuous Odometer Chain:</strong> The ATO requires logbooks to show an unbroken chain of odometer readings matching vehicle service invoices, roadworthy certificates, and actual vehicle disposal.
                  </p>
                  <p>
                    <strong>2. GPS vs Cluster Drift:</strong> GPS measures straight ground path, while dashboard odometers count wheel rotations. Monthly calibration ensures drift never accumulates beyond 1–2%.
                  </p>
                  <p>
                    <strong>3. Photographic Substantiation:</strong> Attaching dashboard snapshots gives you bulletproof documentation during any Australian Taxation Office audit.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Action Footer */}
          <div className="p-4 border-t border-gray-100 bg-gray-50 space-y-2 shrink-0">
            <button
              type="button"
              onClick={handleApplyCalibration}
              className="w-full py-3.5 bg-gradient-to-r from-amber-600 to-indigo-700 hover:from-amber-500 hover:to-indigo-600 text-white font-bold rounded-2xl shadow-md transition flex items-center justify-center space-x-2 text-sm"
            >
              <FileCheck size={18} />
              <span>Confirm Calibration & Sync Baseline</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2 text-xs text-gray-500 font-semibold hover:text-gray-700 text-center"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>

      {/* Camera Dashboard Scanner modal if user clicks 'Live Scanner' */}
      {showScanner && (
        <OdometerScanner
          onCancel={() => setShowScanner(false)}
          onScanComplete={handleScanComplete}
          mode="end"
          title="ATO Dashboard Calibration Scan"
          autoStartCamera={true}
          prefilledValue={parsedPhysicalOdo || currentAppOdo}
          vehicles={vehicles}
          selectedVehicle={vehicle}
          distanceUnit={distanceUnit}
        />
      )}

      {/* Photo Zoom Lightbox */}
      {showPhotoZoom && photoUrl && (
        <div
          className="fixed inset-0 bg-black/90 z-[80] flex flex-col items-center justify-center p-4 backdrop-blur-md animate-fade-in"
          onClick={() => setShowPhotoZoom(false)}
        >
          <div className="relative max-w-xl max-h-[85vh] flex flex-col items-center">
            <button
              onClick={() => setShowPhotoZoom(false)}
              className="absolute -top-10 right-0 text-white/80 hover:text-white p-1 rounded-full hover:bg-white/10 transition"
            >
              <X size={24} />
            </button>
            <img
              src={photoUrl}
              alt="Dashboard Cluster Zoom"
              className="max-w-full max-h-[75vh] object-contain rounded-2xl shadow-2xl border border-white/20"
              onClick={(e) => e.stopPropagation()}
            />
            <p className="text-white/80 text-xs mt-3 font-mono">
              Vehicle {vehicle} • Cluster Reading {parsedPhysicalOdo || '---'} {distanceUnit}
            </p>
          </div>
        </div>
      )}
    </>
  );
};
