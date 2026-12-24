import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOdometer } from '../../services/odometerReading';

test('a reading with a decimal is not ten times too high', () => {
  assert.equal(parseOdometer('45210.5'), 45210);
  assert.equal(parseOdometer('45210.9'), 45210);
  assert.equal(parseOdometer('45210'), 45210);
});

test('text without a number is no reading', () => {
  assert.ok(Number.isNaN(parseOdometer('')));
  assert.ok(Number.isNaN(parseOdometer('abc')));
});
