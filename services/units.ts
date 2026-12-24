import { OdometerReading, Trip } from '../types';

export type DistanceUnit = 'km' | 'mi';

const KM_PER_MILE = 1.609344;

/** Keeps three decimals, so that a value is off by no more than 0.001 after it was converted there and back. */
export function convertDistance(value: number, from: DistanceUnit, to: DistanceUnit): number {
  if (from === to) return value;
  const converted = from === 'km' ? value / KM_PER_MILE : value * KM_PER_MILE;
  return Math.round(converted * 1000) / 1000;
}

/** Kilometres in the unit of the logbook. Not rounded, because the steps of a drive are added up. */
export const fromKm = (km: number, unit: DistanceUnit): number => (unit === 'mi' ? km / KM_PER_MILE : km);

export const toKm = (value: number, unit: DistanceUnit): number => (unit === 'mi' ? value * KM_PER_MILE : value);

/** Converts every distance and odometer reading of a trip. */
export function convertTrip(trip: Trip, from: DistanceUnit, to: DistanceUnit): Trip {
  if (from === to) return trip;
  const convertReading = (reading: OdometerReading) => ({ ...reading, value: convertDistance(reading.value, from, to) });
  const converted: Trip = { ...trip, start: convertReading(trip.start) };
  if (trip.end) converted.end = convertReading(trip.end);
  if (trip.distance !== undefined) converted.distance = convertDistance(trip.distance, from, to);
  if (trip.calibrationDrift !== undefined) converted.calibrationDrift = convertDistance(trip.calibrationDrift, from, to);
  return converted;
}

/** One decimal is as exact as the app shows and exports a distance or an odometer reading. */
export const roundDistance = (value: number): number => Math.round(value * 10) / 10;

export const formatDistance = (value: number): string => roundDistance(value).toLocaleString();

/** The sum of what the single trips show, so that a total can be checked by adding them up. */
export const totalDistance = (trips: Trip[]): number =>
  roundDistance(trips.reduce((sum, trip) => sum + roundDistance(trip.distance || 0), 0));
