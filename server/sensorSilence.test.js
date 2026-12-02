import test from 'node:test';
import assert from 'node:assert/strict';
import { isStaleThermo, silenceText } from './sensorSilence.js';

const now = Date.parse('2026-12-02T22:00:00Z');

test('a thermometer silent for over 2 h is stale, other sensors never are', () => {
    assert.equal(isStaleThermo('temperature_humidity', now - 3 * 3600_000, now), true);
    assert.equal(isStaleThermo('temperature_humidity', now - 30 * 60_000, now), false);
    assert.equal(isStaleThermo('door', now - 5 * 86400_000, now), false);
    assert.equal(isStaleThermo('temperature_humidity', null, now), false);
});

test('silence is told from the last reading, in hours then days', () => {
    assert.equal(silenceText('2026-12-02T15:00:00Z', now), '7 h');
    assert.equal(silenceText('2026-11-27T07:12:04Z', now), '5 jours');
    assert.equal(silenceText(null, now), null);
});
