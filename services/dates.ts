/** The calendar day at the driver's place, as YYYY-MM-DD. toISOString() gives the day in London instead. */
export const localDay = (date: Date): string =>
  [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');

/** The first day of the Australian financial year that a day (YYYY-MM-DD) lies in: 1 July. */
export const financialYearStart = (day: string): string => {
  const [year, month] = day.split('-').map(Number);
  return `${month < 7 ? year - 1 : year}-07-01`;
};

/** True when a moment lies in a period of days (YYYY-MM-DD). An empty text means no limit. */
export const isInPeriod = (timestamp: string, startDay: string, endDay: string): boolean => {
  const day = localDay(new Date(timestamp));
  return (!startDay || day >= startDay) && (!endDay || day <= endDay);
};
