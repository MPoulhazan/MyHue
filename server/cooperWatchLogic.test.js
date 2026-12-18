import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grayGrid, changedFraction, classifyChange, parseVision, seenLine, absenceSummary } from './cooperWatchLogic.js';

const image = (w, h, f) => {
    const d = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = f(x, y);
        const i = (y * w + x) * 4;
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = 255;
    }
    return d;
};

test('grayGrid : une case par zone', () => {
    const g = grayGrid(image(64, 36, (x) => (x < 32 ? 0 : 200)), 64, 36, 2, 1);
    assert.deepEqual(g.map(Math.round), [0, 200]);
});

test('changedFraction : même image = 0, une lampe qui éclaire tout = 0', () => {
    const a = grayGrid(image(320, 180, (x, y) => 60 + ((x + y) % 50)), 320, 180);
    const brighter = grayGrid(image(320, 180, (x, y) => (60 + ((x + y) % 50)) * 1.8), 320, 180);
    assert.equal(changedFraction(a, a), 0);
    assert.ok(changedFraction(a, brighter) < 0.015);
});

test('changedFraction : un chien qui passe = mouvement', () => {
    const empty = grayGrid(image(320, 180, () => 120), 320, 180);
    const dog = grayGrid(image(320, 180, (x, y) => (x > 100 && x < 160 && y > 100 && y < 150 ? 30 : 120)), 320, 180);
    assert.equal(classifyChange(changedFraction(empty, dog)), 'motion');
});

test('classifyChange : trop de cases = la lumière', () => {
    assert.equal(classifyChange(0.8), 'light');
    assert.equal(classifyChange(0.005), null);
});

test('parseVision : nettoie la réponse', () => {
    assert.deepEqual(parseVision('{"dog": true, "where": "canapé", "doing": "dort", "person": false}'), { dog: true, person: false, where: 'canapé', doing: 'dort' });
    assert.deepEqual(parseVision('```json\n{"dog": true, "where": "lune", "doing": "vole"}\n```'), { dog: true, person: false, where: null, doing: null });
    assert.equal(parseVision('pas du JSON'), null);
});

test('seenLine', () => {
    const now = 10_000_000;
    assert.equal(seenLine({ at: now - 12 * 60_000, where: 'canapé', doing: 'dort' }, now), 'Vu il y a 12 min sur le canapé, il dort.');
    assert.equal(seenLine({ at: now - 125 * 60_000, where: null, doing: 'assis' }, now), 'Vu il y a 2 h 05 au salon.');
    assert.equal(seenLine(null), null);
});

test('absenceSummary', () => {
    const h = 3_600_000;
    assert.equal(absenceSummary([], 0, 20 * 60_000), null);
    assert.equal(absenceSummary([], 0, 3 * h), 'Pendant votre absence (3 h), Cooper n’est pas passé devant la caméra.');
    const s = [{ where: 'canapé', doing: 'dort' }, { where: 'canapé', doing: 'couché' }, { where: 'sol', doing: 'marche' }];
    assert.equal(absenceSummary(s, 0, 4 * h), 'Pendant votre absence (4 h), Cooper est passé 3 fois devant la caméra, surtout sur le canapé. Il a surtout fait la sieste.');
});
