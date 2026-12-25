/** The whole number of a typed or scanned odometer reading: "45210.5" is 45210. NaN when there is no number. */
export function parseOdometer(text: string): number {
  return Math.floor(parseFloat(text));
}

/**
 * True when a typed end reading lies before the start, which an odometer never does. The dashboard shows whole numbers, while
 * a start that was converted to another unit has decimals: 28087 comes after 28087.2 when the car has hardly moved.
 */
export const isBeforeStart = (reading: number, start: number): boolean => reading < Math.floor(start);
