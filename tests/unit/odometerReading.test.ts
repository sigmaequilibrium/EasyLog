import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBeforeStart, parseOdometer } from '../../services/odometerReading';

test('a reading with a decimal is not ten times too high', () => {
  assert.equal(parseOdometer('45210.5'), 45210);
  assert.equal(parseOdometer('45210.9'), 45210);
  assert.equal(parseOdometer('45210'), 45210);
});

test('an end reading can be the whole number of a start with decimals, but not less', () => {
  assert.deepEqual([28086, 28087, 28088].map((reading) => isBeforeStart(reading, 28087.221)), [true, false, false]);
  assert.deepEqual([45209, 45210].map((reading) => isBeforeStart(reading, 45210)), [true, false]);
  assert.equal(isBeforeStart(NaN, 45210), false);
});

test('text without a number is no reading', () => {
  assert.ok(Number.isNaN(parseOdometer('')));
  assert.ok(Number.isNaN(parseOdometer('abc')));
});
