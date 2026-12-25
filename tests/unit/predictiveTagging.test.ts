import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { describeLocalTime, fillEmptyFields, predictTripTag, type TripPrediction } from '../../services/predictiveTaggingService';
import type { Trip } from '../../types';
import { useMemoryStorage } from '../support/local-storage';

// The driver is in Sydney
const timeZone = process.env.TZ;
before(() => { process.env.TZ = 'Australia/Sydney'; });
after(() => { process.env.TZ = timeZone ?? 'UTC'; });

const trip = (n: number): Trip => ({
  id: `t${n}`,
  start: { value: 1000 + n, timestamp: '2026-10-05T00:00:00.000Z' },
  end: { value: 1010 + n, timestamp: '2026-10-05T00:20:00.000Z' },
  distance: 10,
  status: 'completed',
  tripType: 'work',
  clientName: `Client ${n}`,
  notes: `Visit ${n}`,
  startLocation: { latitude: -33.86, longitude: 151.2, address: `${n} Start St` },
  endLocation: { latitude: -33.81, longitude: 151, address: `${n} End St` }
});

describe('asking the server for a suggestion', () => {
  let sent: any;
  let answer: Response;
  const realFetch = globalThis.fetch;
  before(() => {
    globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return answer;
    }) as typeof fetch;
  });
  after(() => { globalThis.fetch = realFetch; });
  beforeEach(() => {
    useMemoryStorage();
    answer = Response.json({ error: 'Prediction unavailable' }, { status: 503 });
  });

  test('no more than the 10 last trips leave the device', async () => {
    await predictTripTag({ endAddress: '5 New St' }, Array.from({ length: 40 }, (_, i) => trip(i)));
    assert.deepEqual(sent.recentTrips.map((t: any) => t.clientName), Array.from({ length: 10 }, (_, i) => `Client ${i}`));
  });

  test('the reasons of the earlier trips go along, but not the note of the Android app', async () => {
    const recorded = { ...trip(1), notes: 'Recorded hands-free via car Bluetooth (Mazda Connect)' };
    await predictTripTag({ endAddress: '5 New St' }, [trip(0), recorded]);
    assert.deepEqual(sent.recentTrips.map((t: any) => t.notes), ['Visit 0', undefined]);
  });

  test('the server learns the weekday and time as the driver saw them', async () => {
    await predictTripTag({ endAddress: '5 New St', startTime: '2026-10-11T22:00:00.000Z' });
    assert.match(sent.localTime, /^Monday\b.*09:00 AM$/);
    assert.match(describeLocalTime('2026-10-10T01:00:00.000Z'), /^Saturday\b.*12:00 PM$/);
  });

  test('when the server has no suggestion, the app decides by the local time and the weekday', async () => {
    const type = async (startTime: string) => (await predictTripTag({ endAddress: '5 New St', startTime })).predictedTripType;
    assert.equal(await type('2026-10-11T22:00:00.000Z'), 'work'); // Monday 09:00
    assert.equal(await type('2026-10-10T01:00:00.000Z'), 'personal'); // Saturday 12:00
    assert.equal(await type('2026-10-12T11:00:00.000Z'), 'personal'); // Monday 22:00
  });
});

describe('the app finds a suggestion by itself', () => {
  const realFetch = globalThis.fetch;
  before(() => { globalThis.fetch = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch; });
  after(() => { globalThis.fetch = realFetch; });
  beforeEach(() => useMemoryStorage());

  const MONDAY_MORNING = '2026-10-11T22:00:00.000Z';
  const typeOf = async (question: Parameters<typeof predictTripTag>[0], trips: Trip[] = []) =>
    (await predictTripTag({ startTime: MONDAY_MORNING, ...question }, trips)).predictedTripType;

  test('a street or suburb that is called after a park or beach is a business address like any other', async () => {
    for (const endAddress of ['12 Royal Pde, Parkville VIC 3052', '3 Dawn Fraser Ave, Homebush NSW', '4 Maurice Ave, Mallacoota VIC', '12 Park St, Sydney NSW', '5 Smith St, Bondi Beach NSW', '9 Post Office St, Carlingford NSW']) {
      assert.equal(await typeOf({ endAddress }), 'work', endAddress);
    }
  });

  test('a word only counts as a whole word', async () => {
    for (const endAddress of ['Parkville VIC', 'Mallacoota VIC']) assert.equal(await typeOf({ endAddress }), 'work', endAddress);
    assert.equal(await typeOf({ endAddress: '5 New St', notes: 'Small repairs in the cafeteria' }), 'work');
  });

  test('the name of a private place and a private reason still make a trip personal', async () => {
    for (const endAddress of ['Bondi Beach, NSW', 'Olympic Park, Sydney', 'Coles Penrith', 'Home']) assert.equal(await typeOf({ endAddress }), 'personal', endAddress);
    assert.equal(await typeOf({ endAddress: '5 New St', notes: 'Kids to the cinema' }), 'personal');
  });

  test('an earlier trip counts when it went to the same house', async () => {
    const earlier = (address: string): Trip => ({ ...trip(1), tripType: 'personal', endLocation: { latitude: -33.8, longitude: 151, address } });
    assert.equal(await typeOf({ endAddress: '8 Station St, Penrith NSW' }, [earlier('8 Station Street, Penrith New South Wales')]), 'personal');
    for (const other of ['88 Station St, Penrith NSW', '8 Station St, Mortdale NSW']) {
      assert.equal(await typeOf({ endAddress: '8 Station St, Penrith NSW' }, [earlier(other)]), 'work', other);
    }
  });

  test('the reason of an earlier trip is suggested again, but not the note of the Android app', async () => {
    const reasonAfter = async (notes?: string) => (await predictTripTag({ endAddress: '1 End St', startTime: MONDAY_MORNING }, [{ ...trip(1), notes }])).predictedReason;
    assert.equal(await reasonAfter('Quote for the roof'), 'Quote for the roof');
    for (const note of ['Recorded hands-free via car Bluetooth (Mazda Connect)', 'Recorded in background via car Bluetooth', undefined]) {
      assert.equal(await reasonAfter(note), 'Trip to recurring destination');
    }
  });
});

describe('applying a suggestion', () => {
  const prediction = { predictedTripType: 'work', predictedClient: 'Client', predictedReason: 'Client meeting' } as TripPrediction;

  test('what the driver wrote stays', () => {
    assert.deepEqual(fillEmptyFields(prediction, 'Smith Family', 'Quote for 14 King St roof repair'), {
      clientName: 'Smith Family',
      notes: 'Quote for 14 King St roof repair'
    });
  });

  test('empty fields are filled, each on its own', () => {
    assert.deepEqual(fillEmptyFields(prediction, undefined, ' '), { clientName: 'Client', notes: 'Client meeting' });
    assert.deepEqual(fillEmptyFields(prediction, '', 'Quote'), { clientName: 'Client', notes: 'Quote' });
  });
});
