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
