import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockAt, cloudStory, refTime, nightVerdict } from './skyNightLogic.js';

const H = 3600_000;
const OFF = -5 * 3600;
const START = Date.parse('2026-12-21T22:00:00Z'); // lundi 17 h à Montréal
const hour = (i, cloud, extra = {}) => ({ ts: START + i * H, sky: i < 1 ? 'day' : i < 2 ? 'twilight' : i > 13 ? 'twilight' : 'night', cloud, moonUp: false, score: 0, ...extra });
const night = (clouds, extra) => clouds.map((c, i) => hour(i, c, extra?.(i)));

test('clockAt : heure locale, minuit', () => {
    assert.equal(clockAt(START + 4 * H, OFF), '21 h');
    assert.equal(clockAt(START + 7 * H, OFF), 'minuit');
    assert.equal(clockAt(START + 3.5 * H, OFF), '20 h 30');
});

test('cloudStory : couvert, dégagé, partent puis reviennent', () => {
    assert.equal(cloudStory(night(Array(15).fill(90)), OFF), 'Couvert toute la nuit.');
    assert.equal(cloudStory(night(Array(15).fill(10)), OFF), 'Ciel dégagé toute la nuit.');
    const mixed = [90, 90, 90, 80, 20, 10, 10, 10, 30, 70, 90, 90, 90, 90, 90];
    assert.equal(cloudStory(night(mixed), OFF), 'Les nuages partent vers 21 h et reviennent vers 2 h.');
    const arrive = [10, 10, 10, 10, 10, 70, 80, 90, 90, 90, 90, 90, 90, 90, 90];
    assert.equal(cloudStory(night(arrive), OFF), 'Les nuages arrivent vers 22 h.');
});

test('refTime : fenêtre, sinon maintenant la nuit, sinon le soir', () => {
    const hours = night(Array(15).fill(10));
    assert.equal(refTime({ window: { from: START + 4 * H }, hours, now: START }), START + 4 * H);
    assert.equal(refTime({ window: null, hours, now: START + 5 * H + 60_000 }), START + 5 * H + 60_000);
    assert.equal(refTime({ window: null, hours, now: START - 3 * H }), START + 2 * H);
});

const base = {
    offsetSec: OFF,
    moon: { fraction: 0.91 },
    planets: [{ id: 'jupiter', name: 'Jupiter', mag: -2.7, from: START + 2 * H, alt: 52, dir: 'au sud-est' }],
    aurora: { level: 'calm' },
    iss: [],
};

test('nightVerdict : bon ciel avec Jupiter, lune pleine', () => {
    const hours = night([90, 90, 90, 80, 20, 10, 10, 10, 30, 70, 90, 90, 90, 90, 90], (i) => ({ moonUp: i >= 2 && i < 10 }));
    const v = nightVerdict({ ...base, night: { hours, window: { from: START + 4 * H, to: START + 8 * H }, quality: { level: 'good' } } }, START);
    assert.equal(v.badge, 'BON CIEL · 21 H À 1 H');
    assert.equal(v.tone, 'good');
    assert.equal(v.title, 'Ce soir, sors vers 21 h : Jupiter au sud-est, haute et très brillante.');
    assert.match(v.detail, /^Les nuages partent vers 21 h et reviennent vers 2 h\. La lune presque pleine/);
});

test('nightVerdict : couvert, difficile, aurores, station spatiale', () => {
    const cov = nightVerdict({ ...base, night: { hours: night(Array(15).fill(95)), window: null, quality: { level: 'bad' } } }, START);
    assert.equal(cov.badge, 'COUVERT');
    assert.equal(cov.title, 'Couvert cette nuit : rien à observer.');
    assert.equal(cov.detail, 'Derrière les nuages : la lune à 91 % et Jupiter.');

    const hard = nightVerdict({ ...base, night: { hours: night(Array(15).fill(40), () => ({ moonUp: true })), window: null, quality: { level: 'bad' } } }, START);
    assert.equal(hard.badge, 'CIEL DIFFICILE');
    assert.equal(hard.title, 'Ciel difficile cette nuit, mais Jupiter se voit au sud-est dès 19 h.');

    const aur = nightVerdict({ ...base, aurora: { level: 'alert', window: { from: START + 5 * H, to: START + 9 * H } }, night: { hours: night(Array(15).fill(10)), window: { from: START + 2 * H, to: START + 12 * H }, quality: { level: 'good' } } }, START);
    assert.equal(aur.tone, 'aurora');
    assert.equal(aur.badge, 'AURORES · 22 H À 2 H');

    const iss = { start: START + 3 * H + 12 * 60_000, end: START + 3 * H + 18 * 60_000, maxEl: 62, from: 'sud-ouest', to: 'nord-est', brightness: 'très brillante' };
    const withIss = nightVerdict({ ...base, moon: { fraction: 0.05 }, planets: [], iss: [iss], night: { hours: night(Array(15).fill(10)), window: { from: START + 2 * H, to: START + 12 * H }, quality: { level: 'good' } } }, START);
    assert.equal(withIss.title, 'Ce soir, bon ciel de 19 h à 5 h.');
    assert.match(withIss.detail, /Pas de lune gênante.*La station spatiale passe à 20 h 12, du sud-ouest vers le nord-est, très brillante\./);
});
