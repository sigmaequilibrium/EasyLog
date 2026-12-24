import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { reverseGeocode } from '../../services/gpsService';
import { STATE_ANSWERS } from '../support/address-services';

// The address services, by host name. Those without an answer cannot be reached.
let answers: Record<string, unknown> = {};
let asked: string[] = [];
let now = Date.parse('2026-12-24T09:00:00+11:00');

const [realFetch, realNow] = [globalThis.fetch, Date.now];
before(() => {
  globalThis.fetch = (async (input: unknown) => {
    const { host } = new URL(String(input), 'http://own-server');
    asked.push(host);
    if (!(host in answers)) throw new TypeError('Failed to fetch');
    return Response.json(answers[host]);
  }) as typeof fetch;
  Date.now = () => now;
});
after(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
});
beforeEach(() => {
  answers = {};
  asked = [];
});

const arcgis = { 'geocode.arcgis.com': { address: { Address: '25 Martin Place', Neighborhood: 'Sydney', RegionAbbr: 'NSW' } } };

describe('the state in an address', () => {
  STATE_ANSWERS.forEach(({ host, answer, address }, i) => {
    test(`${host}: ${address}`, async () => {
      answers = { [host]: answer };
      assert.equal(await reverseGeocode(-33.1 - i, 151), address);
    });
  });
});

describe('without a signal', () => {
  test('a place is asked for once at a time, and then not for half a minute', async () => {
    const ask = () => reverseGeocode(-34, 151);
    assert.deepEqual(await Promise.all([ask(), ask(), ask()]), Array(3).fill('-34.0000°, 151.0000°'));
    const once = asked.length;
    assert.equal(new Set(asked).size, once, 'every service is asked once');

    now += 29_000;
    await ask();
    assert.equal(asked.length, once);
    now += 2000;
    answers = arcgis;
    assert.equal(await ask(), '25 Martin Place, Sydney NSW');
  });

  test('a tap on Re-lookup asks at once', async () => {
    await reverseGeocode(-35, 151);
    answers = arcgis;
    assert.equal(await reverseGeocode(-35, 151), '-35.0000°, 151.0000°');
    assert.equal(await reverseGeocode(-35, 151, true), '25 Martin Place, Sydney NSW');
  });
});

test('an address that is known is not asked for again', async () => {
  answers = arcgis;
  await reverseGeocode(-36, 151);
  assert.equal(await reverseGeocode(-36.00001, 151), '25 Martin Place, Sydney NSW');
  assert.equal(asked.length, 1);
});
