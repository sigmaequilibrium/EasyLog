import { isPlaceholderAddress } from './gpsService';

// Compares addresses that come from different sources, such as "14 King St, Rockdale NSW 2216",
// "14, King Street, Rockdale, Sydney, New South Wales, Australia" and "3/14 king street rockdale".

const STREET_TYPES: Record<string, string> = {
  street: 'st', road: 'rd', avenue: 'ave', av: 'ave', drive: 'dr', boulevard: 'blvd', court: 'ct', lane: 'ln', place: 'pl',
  terrace: 'tce', close: 'cl', crescent: 'cres', cr: 'cres', parade: 'pde', highway: 'hwy', esplanade: 'esp', circuit: 'cct',
  grove: 'gr', square: 'sq', parkway: 'pkwy', freeway: 'fwy', motorway: 'mwy', promenade: 'prom', way: 'way', walk: 'walk', mews: 'mews'
};
const STREET_TYPE_WORDS = new Set([...Object.keys(STREET_TYPES), ...Object.values(STREET_TYPES)]);

const REGIONS = /\b(new south wales|victoria|queensland|western australia|south australia|tasmania|australian capital territory|northern territory|nsw|vic|qld|wa|sa|tas|act|nt|australia)\b/g;
const POSTCODE = /\b\d{4}\b/g;
const HOUSE_NUMBER = /(?:^|[\s/])(\d+[a-z]?(?:\s*-\s*\d+[a-z]?)?)(?:\s+(.*))?$/;

/** The words of a text in lower case. Street types get their short form, so that "Street" and "St" are the same word. */
const wordsOf = (text: string): string[] =>
  text.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(word => STREET_TYPES[word] ?? word);

/** True when the words stand in the text one after another. "8 Station St" is not in "88 Station Street". */
export const containsWords = (text: string, words: string): boolean => {
  const wanted = wordsOf(words).join(' ');
  return wanted !== '' && ` ${wordsOf(text).join(' ')} `.includes(` ${wanted} `);
};

interface AddressParts {
  /** More than one for a range such as 12-14 */
  houseNumbers: string[];
  /** The street, or the name of a place such as "Bondi Beach" */
  name: string;
  isStreet: boolean;
  /** Suburb, city and what else follows, one entry for each part between commas */
  areas: string[];
  postcode?: string;
}

const partsOf = (address: string): AddressParts => {
  const parts = address.toLowerCase().split(',').map(part => part.trim()).filter(Boolean);
  // Some services put a comma after the house number
  while (parts.length > 1 && /^\d+[a-z]?(\s*-\s*\d+[a-z]?)?$/.test(parts[0])) parts.splice(0, 2, `${parts[0]} ${parts[1]}`);

  const isStreetPart = (part: string) => !!part.match(HOUSE_NUMBER)?.[2] || wordsOf(part).some((word, i) => i > 0 && STREET_TYPE_WORDS.has(word));
  const index = Math.max(0, parts.findIndex(isStreetPart));
  const part = parts[index] ?? '';
  const numbered = part.match(HOUSE_NUMBER);
  const words = wordsOf(numbered?.[2] ?? part);
  // The first word cannot be the type of a street: St Georges Terrace
  const typeAt = words.findIndex((word, i) => i > 0 && STREET_TYPE_WORDS.has(word));
  const nameLength = typeAt === -1 ? words.length : typeAt + 1;

  const rest = [words.slice(nameLength).join(' '), ...parts.slice(index + 1)];
  const isStreet = !!numbered?.[2] || typeAt !== -1;
  const withoutRegion = (text: string) => wordsOf(text.replace(REGIONS, ' ').replace(POSTCODE, ' ')).join(' ');
  const name = words.slice(0, nameLength).join(' ');
  return {
    houseNumbers: numbered?.[2] ? numbered[1].split('-').map(number => number.trim()) : [],
    name: isStreet ? name : withoutRegion(name),
    isStreet,
    areas: rest.map(withoutRegion).filter(Boolean),
    postcode: rest.join(' ').match(POSTCODE)?.[0]
  };
};

/** True for "14 King St, Rockdale" and "King St, Rockdale", false for the name of a place such as "Bondi Beach". */
export const isStreetAddress = (address: string): boolean => partsOf(address).isStreet;

/** True when two addresses name the same house. Without a suburb on one side, the house number and the street decide. */
export const isSameAddress = (a: string, b: string): boolean => {
  if (isPlaceholderAddress(a) || isPlaceholderAddress(b)) return false; // coordinates, or an address that is being looked up
  const one = partsOf(a);
  const other = partsOf(b);
  if (!one.name || one.name !== other.name) return false;
  const isSameHouse = one.houseNumbers.length === 0 ? other.houseNumbers.length === 0 : one.houseNumbers.some(number => other.houseNumbers.includes(number));
  if (!isSameHouse) return false;
  if (one.postcode && other.postcode) return one.postcode === other.postcode;
  if (one.areas.length === 0 || other.areas.length === 0) return true;
  return one.areas.some(area => other.areas.some(otherArea => containsWords(area, otherArea) || containsWords(otherArea, area)));
};
