import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  MapPin,
  Search,
  RotateCcw,
  Home,
  Briefcase,
  Clock,
  Navigation,
  Check,
  Sparkles,
  AlertCircle,
  Loader2,
  Compass,
  ArrowRight
} from 'lucide-react';
import { LocationPoint, Trip } from '../types';
import { reverseGeocode, isPlaceholderAddress, getExactPosition } from '../services/gpsService';
import { searchAddressGeocode, GeocodeSearchResult, getStoredHomeWorkConfig } from '../services/locationConfigService';

export interface AddressChooserModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  targetType: 'start' | 'end';
  currentAddress?: string;
  coordinates?: { latitude: number; longitude: number } | null;
  // Optional start/end context for seamless tab switching inside modal
  startAddress?: string;
  endAddress?: string;
  startCoordinates?: { latitude: number; longitude: number } | null;
  endCoordinates?: { latitude: number; longitude: number } | null;
  allTrips?: Trip[];
  /** Returns false when the address could not be saved. Then the dialog stays open. */
  onSelectAddress: (
    address: string,
    newCoords?: { latitude: number; longitude: number },
    target?: 'start' | 'end'
  ) => boolean | void;
  showNotification?: (msg: string, type?: 'success' | 'error') => void;
}

export const AddressChooserModal: React.FC<AddressChooserModalProps> = ({
  isOpen,
  onClose,
  title,
  targetType,
  currentAddress = '',
  coordinates,
  startAddress,
  endAddress,
  startCoordinates,
  endCoordinates,
  allTrips = [],
  onSelectAddress,
  showNotification
}) => {
  // Active target can be toggled between start and end within the modal
  const [activeTarget, setActiveTarget] = useState<'start' | 'end'>(targetType);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodeSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isReLookingUp, setIsReLookingUp] = useState(false);
  const [isGettingCurrentLoc, setIsGettingCurrentLoc] = useState(false);
  const [resolvedAddress, setResolvedAddress] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState<string | null>(null); // null until the driver types

  // Manual coordinate input lookup
  const [showCoordInput, setShowCoordInput] = useState(false);
  const [coordLatInput, setCoordLatInput] = useState('');
  const [coordLonInput, setCoordLonInput] = useState('');
  const [isLookingUpCustomCoords, setIsLookingUpCustomCoords] = useState(false);

  const searchTimeoutRef = useRef<any>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const homeWorkConfig = getStoredHomeWorkConfig();
  const hasHome = !!(homeWorkConfig.home?.address && homeWorkConfig.home.address.trim());
  const hasWork = !!(homeWorkConfig.work?.address && homeWorkConfig.work.address.trim());

  // Determine active coordinates and active address based on current activeTarget
  const activeCoordinates = React.useMemo(() => {
    if (activeTarget === 'start') {
      return startCoordinates !== undefined ? startCoordinates : (targetType === 'start' ? coordinates : null);
    } else {
      return endCoordinates !== undefined ? endCoordinates : (targetType === 'end' ? coordinates : null);
    }
  }, [activeTarget, startCoordinates, endCoordinates, targetType, coordinates]);

  const activeInitialAddress = React.useMemo(() => {
    if (activeTarget === 'start') {
      return startAddress !== undefined ? startAddress : (targetType === 'start' ? currentAddress : '');
    } else {
      return endAddress !== undefined ? endAddress : (targetType === 'end' ? currentAddress : '');
    }
  }, [activeTarget, startAddress, endAddress, targetType, currentAddress]);

  // Extract recent unique client/trip addresses
  const recentAddresses = React.useMemo(() => {
    const list: { address: string; client?: string }[] = [];
    const seen = new Set<string>();

    for (const t of allTrips) {
      const addrs = [
        t.endLocation?.address || t.end?.location?.address,
        t.startLocation?.address || t.start?.location?.address
      ];

      for (const a of addrs) {
        if (a && a.trim() && !isPlaceholderAddress(a) && !a.includes('°')) {
          const clean = a.trim();
          if (!seen.has(clean.toLowerCase())) {
            seen.add(clean.toLowerCase());
            list.push({ address: clean, client: t.clientName });
            if (list.length >= 8) break;
          }
        }
      }
      if (list.length >= 8) break;
    }
    return list;
  }, [allTrips]);

  // Reset state on open or target change
  useEffect(() => {
    if (isOpen) {
      setActiveTarget(targetType);
    }
  }, [isOpen, targetType]);

  useEffect(() => {
    if (isOpen) {
      setSearchQuery('');
      setSearchResults([]);
      setIsSearching(false);
      setIsReLookingUp(false);
      setResolvedAddress(null);
      setShowCoordInput(false);
      setCoordLatInput(activeCoordinates?.latitude ? activeCoordinates.latitude.toString() : '');
      setCoordLonInput(activeCoordinates?.longitude ? activeCoordinates.longitude.toString() : '');
      setManualInput(null);
      setTimeout(() => inputRef.current?.focus(), 150);
    }
  }, [isOpen, activeTarget]);

  // Debounced search
  useEffect(() => {
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }

    const clean = searchQuery.trim();
    if (!clean || clean.length < 3) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    searchTimeoutRef.current = setTimeout(async () => {
      try {
        const results = await searchAddressGeocode(clean);
        setSearchResults(results);
      } catch (e) {
        console.warn('Address search failed:', e);
      } finally {
        setIsSearching(false);
      }
    }, 350);

    return () => {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
      }
    };
  }, [searchQuery]);

  // Handle re-looking up coordinates
  const handleReLookupCoordinates = async () => {
    if (!activeCoordinates || (!activeCoordinates.latitude && !activeCoordinates.longitude)) {
      showNotification?.('No GPS coordinates attached to this location to re-lookup.', 'error');
      return;
    }

    setIsReLookingUp(true);
    try {
      const addr = await reverseGeocode(activeCoordinates.latitude, activeCoordinates.longitude, true);
      if (addr && !isPlaceholderAddress(addr) && !addr.includes('°')) {
        setResolvedAddress(addr);
        setManualInput(addr);
        showNotification?.(`Found address: ${addr}`, 'success');
      } else {
        showNotification?.('Unable to resolve street address from coordinates (rural area or geocoding offline).', 'error');
      }
    } catch (e) {
      showNotification?.('Re-lookup failed. Check internet connection.', 'error');
    } finally {
      setIsReLookingUp(false);
    }
  };

  // Handle looking up custom coordinates entered manually
  const handleLookupCustomCoords = async () => {
    const lat = parseFloat(coordLatInput.trim());
    const lon = parseFloat(coordLonInput.trim());
    if (isNaN(lat) || isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      showNotification?.('Please enter valid GPS coordinates (e.g. -33.8688, 151.2093).', 'error');
      return;
    }

    setIsLookingUpCustomCoords(true);
    try {
      const addr = await reverseGeocode(lat, lon, true);
      if (addr && !isPlaceholderAddress(addr) && !addr.includes('°')) {
        setResolvedAddress(addr);
        setManualInput(addr);
        showNotification?.(`Resolved coordinates to: ${addr}`, 'success');
      } else {
        setManualInput(`${lat.toFixed(5)}, ${lon.toFixed(5)}`);
        showNotification?.('Could not resolve street name. Coordinates formatted as address.', 'error');
      }
    } catch (e) {
      showNotification?.('Coordinate lookup failed. Check connection.', 'error');
    } finally {
      setIsLookingUpCustomCoords(false);
    }
  };

  // Handle acquiring current GPS location
  const handleUseCurrentLocation = async () => {
    setIsGettingCurrentLoc(true);
    try {
      const pos = await getExactPosition();
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      const addr = await reverseGeocode(lat, lon, true);
      const chosenAddr = addr && !isPlaceholderAddress(addr) ? addr : `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
      if (onSelectAddress(chosenAddr, { latitude: lat, longitude: lon }, activeTarget) === false) return;
      showNotification?.(`Set to current location: ${chosenAddr}`, 'success');
      onClose();
    } catch (e: any) {
      showNotification?.(e.message || 'Could not acquire GPS position.', 'error');
    } finally {
      setIsGettingCurrentLoc(false);
    }
  };

  const handleSelect = (addr: string, coords?: { latitude: number; longitude: number }) => {
    if (!addr.trim()) return;
    if (onSelectAddress(addr.trim(), coords, activeTarget) === false) return;
    showNotification?.(`Address updated: ${addr.trim()}`, 'success');
    onClose();
  };

  if (!isOpen) return null;

  const hasCoords = !!(
    activeCoordinates &&
    (activeCoordinates.latitude !== 0 || activeCoordinates.longitude !== 0) &&
    !isNaN(activeCoordinates.latitude) &&
    !isNaN(activeCoordinates.longitude)
  );

  const isAddressMissingOrPlaceholder = !activeInitialAddress || isPlaceholderAddress(activeInitialAddress);
  // The address can still arrive while this is open. It never replaces what the driver typed.
  const manualAddress = manualInput ?? (isAddressMissingOrPlaceholder ? '' : activeInitialAddress);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
      <div 
        className="bg-white rounded-3xl w-full max-w-lg shadow-2xl border border-gray-100 flex flex-col max-h-[90vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-gray-100 bg-gradient-to-r from-gray-50 via-white to-indigo-50/40">
          <div className="flex items-center justify-between pb-2.5">
            <div className="flex items-center space-x-2.5">
              <div className={`p-2 rounded-xl text-white shadow-xs ${activeTarget === 'start' ? 'bg-emerald-600' : 'bg-rose-600'}`}>
                <MapPin size={18} />
              </div>
              <div>
                <h3 className="font-bold text-gray-900 text-sm sm:text-base">
                  {title || (activeTarget === 'start' ? 'Choose Start Address' : 'Choose Destination Address')}
                </h3>
                <p className="text-[11px] text-gray-500">
                  Search address, select saved place, or re-lookup saved GPS coordinates.
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-full transition"
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </div>

          {/* Start vs Destination Target Toggle Bar */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-gray-100/90 rounded-xl mt-1">
            <button
              type="button"
              onClick={() => setActiveTarget('start')}
              className={`py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center space-x-1.5 ${
                activeTarget === 'start'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-emerald-300 mr-1" />
              <span>Start Address</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTarget('end')}
              className={`py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center space-x-1.5 ${
                activeTarget === 'end'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-rose-300 mr-1" />
              <span>Destination Address</span>
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1 text-xs">

          {/* 1. Coordinate Re-Lookup Card (if coordinates exist for this target) */}
          {hasCoords ? (
            <div className="bg-indigo-50/80 border-2 border-indigo-200 rounded-2xl p-3.5 space-y-2.5 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-indigo-950 flex items-center text-xs">
                  <Sparkles size={14} className="mr-1.5 text-indigo-600 animate-pulse" />
                  GPS Coordinates Saved
                </span>
                <span className="font-mono text-[11px] text-indigo-700 bg-white px-2 py-0.5 rounded-full border border-indigo-100 font-semibold shadow-2xs">
                  {activeCoordinates!.latitude.toFixed(5)}, {activeCoordinates!.longitude.toFixed(5)}
                </span>
              </div>

              <p className="text-[11px] text-indigo-900/90 leading-relaxed">
                {isAddressMissingOrPlaceholder
                  ? '⚠️ No street address has been resolved for this location yet. Tap below to re-query geocoding services and convert these coordinates into a street address.'
                  : 'Exact GPS satellite coordinates are logged. You can re-query geocoding to update or verify the street address.'}
              </p>

              {resolvedAddress ? (
                <div className="bg-white p-3 rounded-xl border border-emerald-300 space-y-2 animate-fade-in shadow-xs">
                  <div className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider flex items-center">
                    <Check size={12} className="mr-1" />
                    Resolved Street Address
                  </div>
                  <div className="text-xs font-semibold text-gray-900 bg-emerald-50/50 p-2 rounded-lg border border-emerald-100">
                    {resolvedAddress}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelect(resolvedAddress, activeCoordinates!)}
                    className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs transition shadow-xs flex items-center justify-center space-x-1.5"
                  >
                    <Check size={14} />
                    <span>Apply This Resolved Address</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleReLookupCoordinates}
                  disabled={isReLookingUp}
                  className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-bold rounded-xl transition shadow-xs flex items-center justify-center space-x-2 ring-2 ring-indigo-300/60"
                >
                  {isReLookingUp ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Re-looking up street address from GPS...</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw size={14} />
                      <span>Re-look-up Address from Coordinates</span>
                    </>
                  )}
                </button>
              )}
            </div>
          ) : (
            /* Option to enter manual coordinates to look up if no GPS coords attached */
            <div className="bg-gray-50 border border-gray-200 rounded-2xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-gray-700 flex items-center text-[11px]">
                  <Compass size={13} className="mr-1.5 text-gray-500" />
                  No GPS coordinates attached to this trip record
                </span>
                <button
                  type="button"
                  onClick={() => setShowCoordInput(!showCoordInput)}
                  className="text-[10px] text-indigo-600 font-bold hover:underline"
                >
                  {showCoordInput ? 'Hide' : 'Enter GPS Coordinates'}
                </button>
              </div>

              {showCoordInput && (
                <div className="pt-1 space-y-2 animate-fade-in border-t border-gray-200">
                  <p className="text-[10.5px] text-gray-500">
                    Paste or type latitude and longitude coordinates to look up the street address:
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Latitude (e.g. -33.8688)"
                      value={coordLatInput}
                      onChange={(e) => setCoordLatInput(e.target.value)}
                      className="px-2.5 py-1.5 text-xs bg-white border border-gray-300 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                    <input
                      type="text"
                      placeholder="Longitude (e.g. 151.2093)"
                      value={coordLonInput}
                      onChange={(e) => setCoordLonInput(e.target.value)}
                      className="px-2.5 py-1.5 text-xs bg-white border border-gray-300 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleLookupCustomCoords}
                    disabled={isLookingUpCustomCoords || !coordLatInput.trim() || !coordLonInput.trim()}
                    className="w-full py-1.5 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 font-bold rounded-lg text-xs border border-indigo-200 transition flex items-center justify-center space-x-1.5"
                  >
                    {isLookingUpCustomCoords ? (
                      <Loader2 size={12} className="animate-spin text-indigo-600" />
                    ) : (
                      <RotateCcw size={12} className="text-indigo-600" />
                    )}
                    <span>Look Up Address from Entered Coordinates</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 2. Search & Autocomplete */}
          <div className="space-y-1.5">
            <label className="font-bold text-gray-700 uppercase tracking-wider text-[11px] block">
              Search Street Address or Venue
            </label>
            <div className="relative">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                ref={inputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Type address, hospital, suburb (e.g. 42 George St)..."
                className="w-full pl-10 pr-9 py-2.5 border border-gray-300 rounded-xl bg-gray-50/50 text-gray-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none text-xs transition"
              />
              {isSearching ? (
                <Loader2 size={14} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-indigo-600 animate-spin" />
              ) : searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600"
                >
                  <X size={13} />
                </button>
              ) : null}
            </div>

            {/* Search Results Dropdown List */}
            {searchResults.length > 0 && (
              <div className="border border-indigo-200 rounded-xl overflow-hidden divide-y divide-gray-100 bg-white shadow-md max-h-48 overflow-y-auto">
                {searchResults.map((res, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelect(res.displayName || res.fullAddress, { latitude: res.lat, longitude: res.lon })}
                    className="w-full p-2.5 text-left hover:bg-indigo-50/70 transition flex items-start space-x-2.5"
                  >
                    <MapPin size={14} className="text-indigo-600 shrink-0 mt-0.5" />
                    <div className="truncate">
                      <div className="font-bold text-gray-900 truncate">{res.displayName}</div>
                      <div className="text-[10px] text-gray-500 truncate">{res.fullAddress}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 3. Quick Pick Presets */}
          <div className="space-y-2 pt-1">
            <span className="font-bold text-gray-700 uppercase tracking-wider text-[11px] block">
              Quick Select Presets
            </span>
            <div className="grid grid-cols-2 gap-2">
              {/* Home */}
              {hasHome && (
                <button
                  type="button"
                  onClick={() => handleSelect(
                    homeWorkConfig.home.address,
                    homeWorkConfig.home.latitude && homeWorkConfig.home.longitude
                      ? { latitude: homeWorkConfig.home.latitude, longitude: homeWorkConfig.home.longitude }
                      : undefined
                  )}
                  className="p-2.5 bg-emerald-50/70 hover:bg-emerald-100/70 border border-emerald-200 rounded-xl text-left transition flex items-center space-x-2"
                >
                  <Home size={15} className="text-emerald-600 shrink-0" />
                  <div className="truncate">
                    <span className="font-bold text-emerald-950 block">Home</span>
                    <span className="text-[10px] text-gray-600 truncate block">{homeWorkConfig.home.address}</span>
                  </div>
                </button>
              )}

              {/* Work */}
              {hasWork && (
                <button
                  type="button"
                  onClick={() => handleSelect(
                    homeWorkConfig.work.address,
                    homeWorkConfig.work.latitude && homeWorkConfig.work.longitude
                      ? { latitude: homeWorkConfig.work.latitude, longitude: homeWorkConfig.work.longitude }
                      : undefined
                  )}
                  className="p-2.5 bg-blue-50/70 hover:bg-blue-100/70 border border-blue-200 rounded-xl text-left transition flex items-center space-x-2"
                >
                  <Briefcase size={15} className="text-blue-600 shrink-0" />
                  <div className="truncate">
                    <span className="font-bold text-blue-950 block">Work / Office</span>
                    <span className="text-[10px] text-gray-600 truncate block">{homeWorkConfig.work.address}</span>
                  </div>
                </button>
              )}

              {/* Current Device Location */}
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                disabled={isGettingCurrentLoc}
                className={`p-2.5 bg-purple-50/70 hover:bg-purple-100/70 border border-purple-200 rounded-xl text-left transition flex items-center space-x-2 ${!hasHome || !hasWork ? 'col-span-2' : ''}`}
              >
                {isGettingCurrentLoc ? (
                  <Loader2 size={15} className="text-purple-600 shrink-0 animate-spin" />
                ) : (
                  <Navigation size={15} className="text-purple-600 shrink-0" />
                )}
                <div className="truncate">
                  <span className="font-bold text-purple-950 block">Use Current GPS Location</span>
                  <span className="text-[10px] text-gray-600 truncate block">Acquire real-time device fix</span>
                </div>
              </button>
            </div>
          </div>

          {/* 4. Recent Client / Trip Destinations */}
          {recentAddresses.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <span className="font-bold text-gray-700 uppercase tracking-wider text-[11px] flex items-center">
                <Clock size={12} className="mr-1 text-gray-400" />
                Recent Locations from Past Trips
              </span>
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pr-0.5">
                {recentAddresses.map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelect(item.address)}
                    className="px-2.5 py-1.5 bg-gray-100 hover:bg-indigo-50 text-gray-800 hover:text-indigo-900 border border-gray-200 rounded-lg text-left transition max-w-full truncate"
                    title={item.address}
                  >
                    <span className="font-medium truncate block">
                      {item.client ? `${item.client}: ` : ''}{item.address}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 5. Custom Manual Entry */}
          <div className="space-y-1.5 pt-2 border-t border-gray-100">
            <label className="font-bold text-gray-700 uppercase tracking-wider text-[11px] block">
              Or Enter Address Manually
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={manualAddress}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="Custom street address or landmark..."
                className="flex-1 px-3 py-2 border border-gray-300 rounded-xl bg-white text-gray-900 focus:ring-2 focus:ring-indigo-500 outline-none text-xs"
              />
              <button
                type="button"
                onClick={() => handleSelect(manualAddress, activeCoordinates || undefined)}
                disabled={!manualAddress.trim()}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white font-bold rounded-xl text-xs transition shrink-0"
              >
                Set Address
              </button>
            </div>
          </div>

        </div>

        {/* Footer */}
        <div className="p-3 sm:p-4 border-t border-gray-100 bg-gray-50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 border border-gray-300 rounded-xl text-gray-700 hover:bg-gray-100 font-semibold text-xs transition"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
