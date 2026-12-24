import { test } from 'node:test';
import assert from 'node:assert/strict';
import { containsWords, isSameAddress, isStreetAddress } from '../../services/addressMatch';

const home = '14 King St, Rockdale NSW 2216';

/** Both directions have to give the same answer. */
const compare = (a: string, b: string, expected: boolean) => {
  assert.equal(isSameAddress(a, b), expected, `${a} | ${b}`);
  assert.equal(isSameAddress(b, a), expected, `${b} | ${a}`);
};

test('the same house is found however the address is written', () => {
  for (const other of [
    '14 King Street, Rockdale New South Wales',
    '14, King Street, Rockdale, Sydney, Bayside Council, New South Wales, 2216, Australia',
    '14 king street rockdale',
    'Unit 3, 14 King St, Rockdale',
    '3/14 King St, Rockdale NSW',
    '14 King St'
  ]) compare(home, other, true);
  compare('12-14 Church St, Penrith', '14 Church St, Penrith NSW', true);
  compare('5 St Georges Tce, Perth WA', '5 St Georges Terrace, Perth Western Australia', true);
  compare('5 Victoria St, Kew VIC', '5 Victoria Street, Kew Victoria', true);
  compare("9 O'Connell St, Sydney", '9 OConnell Street, Sydney NSW', true);
  compare('Bondi Beach', 'Bondi Beach, Sydney NSW', true);
});

test('a house in the same street, suburb or postcode is another one', () => {
  for (const other of [
    '14 Bay St, Rockdale NSW 2216',
    '114 King St, Rockdale NSW 2216',
    '14A King St, Rockdale NSW 2216',
    '14 King Rd, Rockdale NSW 2216',
    '14 King St, Parramatta NSW',
    '14 King St, Rockdale NSW 2217',
    'King St, Rockdale NSW 2216',
    'Rockdale NSW 2216'
  ]) compare(home, other, false);
  compare('12-14 Church St, Penrith', '16 Church St, Penrith NSW', false);
  compare('Westfield, Penrith', 'Westfield, Parramatta', false);
});

test('coordinates and an address that is still being looked up are no address', () => {
  for (const text of ['', '-33.8000°, 151.0000°', 'Acquiring GPS location...', 'Resolving start address...']) compare(text, text, false);
});

test('words are found as whole words, whatever the short form of a street type', () => {
  assert.equal(containsWords('88 Station Street, Penrith', '88 station st'), true);
  assert.equal(containsWords('88 Station Street, Penrith', '8 Station St'), false);
  assert.equal(containsWords('3 Dawn Fraser Ave, Homebush NSW', 'home'), false);
  assert.equal(containsWords('Anything', ' '), false);
});

test('a street that is called after a park or a beach is a street', () => {
  for (const street of ['12 Park St, Sydney', 'Beach Rd, Bondi', '5 Smith St, Bondi Beach NSW']) assert.equal(isStreetAddress(street), true, street);
  for (const place of ['Bondi Beach', 'Olympic Park, Sydney', 'Coles Penrith']) assert.equal(isStreetAddress(place), false, place);
});
