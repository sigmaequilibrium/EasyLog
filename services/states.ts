const SHORT_STATES: Record<string, string> = {
  'new south wales': 'NSW',
  victoria: 'VIC',
  queensland: 'QLD',
  'western australia': 'WA',
  'south australia': 'SA',
  tasmania: 'TAS',
  'australian capital territory': 'ACT',
  'northern territory': 'NT'
};

/** The short form of an Australian state or territory, as addresses use it. Any other name stays as it is. */
export const shortState = (name?: string | null): string => {
  const state = name?.trim() ?? '';
  return SHORT_STATES[state.toLowerCase()] ?? state;
};
