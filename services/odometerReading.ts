/** The whole number of a typed or scanned odometer reading: "45210.5" is 45210. NaN when there is no number. */
export function parseOdometer(text: string): number {
  return Math.floor(parseFloat(text));
}
