import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { STATE_ANSWERS } from '../support/address-services';
import { PORT, TestServer } from '../support/server';

const TRIP = {
  startAddress: '1 George St, Sydney NSW',
  endAddress: '10 Church St, Parramatta NSW',
  distance: 24,
  startTime: '2026-10-11T22:00:00.000Z' // Monday 09:00 in Sydney
};

const GEMINI = 'generativelanguage.googleapis.com';
const geminiSays = (answer: unknown) => ({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(answer) }] } }] });

describe('with a key in the .env file', () => {
  const server = new TestServer('GEMINI_API_KEY=from-dotenv-file\n');
  before(() => server.start());
  after(() => server.stop());

  test('the key is read', async () => {
    assert.equal((await server.get('/api/health')).hasKey, true);
  });

  test('the question to Gemini has the time as the driver saw it', async () => {
    server.answers({ [GEMINI]: geminiSays({ predictedTripType: 'work', confidence: 0.9, tags: [] }) });
    const answer = await server.post('/api/predict-trip-tag', { ...TRIP, localTime: 'Monday 09:00 AM' });
    assert.equal(answer.status, 200);
    assert.match(server.requests().at(-1)!.body!, /Day & Time: Monday 09:00 AM/);
  });

  test('without the local time the question names GMT, not a wrong weekday', async () => {
    await server.post('/api/predict-trip-tag', TRIP);
    assert.match(server.requests().at(-1)!.body!, /Day & Time: Sun, 11 Oct 2026 22:00:00 GMT/);
  });

  test('an outage of the address services is not remembered', async () => {
    const place = '/api/reverse-geocode?lat=-33.8688&lon=151.2093';
    server.answers({});
    assert.deepEqual(await server.get(place), { address: '-33.8688°, 151.2093°', provider: 'coordinates' });
    server.answers({ 'api.bigdatacloud.net': { latitude: -33.8688, longitude: 151.2093, countryName: 'Australia' } });
    assert.match((await server.get(place)).address, /°/);
    server.answers({ 'geocode.arcgis.com': { address: { Address: '25 Martin Place', Neighborhood: 'Sydney', RegionAbbr: 'NSW' } } });
    assert.equal((await server.get(place)).address, '25 Martin Place, Sydney NSW');
    // A real address is remembered
    server.answers({});
    assert.equal((await server.get(place)).address, '25 Martin Place, Sydney NSW');
  });

  test('a second server on the same port says so and fails', async () => {
    const second = new TestServer();
    try {
      await second.start();
      assert.equal(second.exitCode, 1);
      assert.match(second.output, new RegExp(`Could not listen on port ${PORT}: .*EADDRINUSE`));
    } finally {
      await second.stop();
    }
  });
});

describe('without a .env file', () => {
  const server = new TestServer();
  before(() => server.start());
  after(() => server.stop());

  test('there is no key, and the suggestion is left to the app', async () => {
    assert.equal((await server.get('/api/health')).hasKey, false);
    const answer = await server.post('/api/predict-trip-tag', TRIP);
    assert.equal(answer.status, 503);
    assert.deepEqual(JSON.parse(answer.body), { error: 'Prediction unavailable' });
  });

  test('an address has the short form of its state, whichever service answers', async () => {
    for (const [i, { host, answer, address }] of STATE_ANSWERS.entries()) {
      server.answers({ [host]: answer });
      assert.equal((await server.get(`/api/reverse-geocode?lat=${-33.1 - i}&lon=151`)).address, address, host);
    }
  });

  test('requests without a body get a JSON error', async () => {
    for (const [route, status] of [['/api/predict-trip-tag', 503], ['/api/analyze-odometer', 400]] as const) {
      const answer = await server.post(route);
      assert.equal(answer.status, status);
      assert.match(answer.type, /application\/json/);
      assert.equal(typeof JSON.parse(answer.body).error, 'string');
    }
  });
});
