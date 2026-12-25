import { Trip } from '../types';
import { isCalibrationRecord } from './odometerCalibrationService';
import { locationOf, placeText } from './tripLocations';
import { DistanceUnit, roundDistance, totalDistance } from './units';

export interface CsvOptions {
  /** The driver's own trips in the chosen period and car. The summary counts all of them. */
  periodTrips: Trip[];
  /** The trips among them that get a row. */
  rows: Trip[];
  unit: DistanceUnit;
  startDate: string;
  endDate: string;
  vehicle: string;
  locale?: string;
}

/** Text for one cell. A spreadsheet runs text that starts with = + - or @ as a formula, and an apostrophe stops that. */
const textCell = (text?: string): string => {
  if (!text) return '';
  const safe = /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function buildCsv({ periodTrips, rows, unit, startDate, endDate, vehicle, locale }: CsvOptions): string {
  // Separate actual driving travel from calibration alignment checkpoints
  const drives = periodTrips.filter(trip => !isCalibrationRecord(trip));
  const calibrationCount = periodTrips.length - drives.length;
  const totalDist = totalDistance(drives);
  const workDist = totalDistance(drives.filter(trip => (trip.tripType || 'work') === 'work'));
  const businessPercent = totalDist > 0 ? ((workDist / totalDist) * 100).toFixed(2) : '0.00';
  const unitName = unit === 'km' ? 'Km' : 'Mi';

  const formatSummaryDate = (d: string) => {
    if (!d) return 'All';
    const [y, m, dNum] = d.split('-').map(Number);
    return new Date(y, m - 1, dNum).toLocaleDateString(locale);
  };

  const summary = [
    `"LOGBOOK SUMMARY"`,
    `"Period: ${formatSummaryDate(startDate)} to ${formatSummaryDate(endDate)}"`,
    `"Vehicle: ${vehicle || 'All'}"`,
    `"Total Actual Driving Trips: ${drives.length}"`,
    `"Total Travelled ${unitName}: ${totalDist.toFixed(1)}"`,
    `"Business Travel ${unitName}: ${workDist.toFixed(1)}"`,
    `"Business Use: ${businessPercent}%"`,
    ...(calibrationCount > 0 ? [`"Odometer Baseline & Calibration Syncs: ${calibrationCount} (Kept separate from travelled distance)"`] : []),
    ''
  ];

  const headers = ['Start Date', 'Start Time', `Start Odometer (${unit})`, 'End Date', 'End Time', `End Odometer (${unit})`, `Distance (${unit})`, 'Registration', 'Type', 'Tracking Mode', 'Client Name', 'Start Location', 'End Location', 'Status', 'Reason/Notes'];
  const timeOpts: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };

  return [
    ...summary,
    headers.join(','),
    ...rows.map(trip => {
      const start = new Date(trip.start.timestamp);
      const end = trip.end ? new Date(trip.end.timestamp) : null;
      const isCalibration = isCalibrationRecord(trip);
      const modeLabel = isCalibration ? 'ATO Calibration' : (trip.trackingMode === 'gps' ? 'GPS' : 'Camera');

      return [
        `"${start.toLocaleDateString(locale)}"`,
        `"${start.toLocaleTimeString(locale, timeOpts)}"`,
        roundDistance(trip.start.value),
        end ? `"${end.toLocaleDateString(locale)}"` : '',
        end ? `"${end.toLocaleTimeString(locale, timeOpts)}"` : '',
        trip.end?.value ? roundDistance(trip.end.value) : '',
        isCalibration ? 0 : roundDistance(trip.distance || 0),
        textCell(trip.registrationNumber),
        isCalibration ? 'calibration_baseline' : (trip.tripType || 'work'),
        `"${modeLabel}"`,
        textCell(trip.clientName),
        textCell(placeText(locationOf(trip, 'start'))),
        textCell(placeText(locationOf(trip, 'end'))),
        `"${trip.status}"`,
        isCalibration ? textCell(`[CALIBRATION SYNC] ${trip.notes ?? ''}`) : textCell(trip.notes) || '""'
      ].join(',');
    })
  ].join('\n');
}
