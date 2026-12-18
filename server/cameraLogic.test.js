import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onlineAfterCheck, isPrivate, cameraRelevance, OFFLINE_AFTER_MS } from './cameraLogic.js';

test('onlineAfterCheck : une réponse = en ligne', () => {
    assert.deepEqual(onlineAfterCheck(null, true, 1000), { online: true, misses: 0, lastSeen: 1000 });
});

test('onlineAfterCheck : un seul raté ne la fait pas disparaître, deux oui', () => {
    const on = onlineAfterCheck(null, true, 0);
    const one = onlineAfterCheck(on, false, 60_000);
    assert.equal(one.online, true);
    const two = onlineAfterCheck(one, false, 120_000);
    assert.equal(two.online, false);
});

test('onlineAfterCheck : trop longtemps sans nouvelles = débranchée', () => {
    const on = onlineAfterCheck(null, true, 0);
    assert.equal(onlineAfterCheck(on, false, OFFLINE_AFTER_MS + 1).online, false);
});

test('onlineAfterCheck : jamais vue, un raté = hors ligne', () => {
    assert.equal(onlineAfterCheck(null, false, 0).online, false);
});

test('isPrivate : seulement si on sait que quelqu’un est là', () => {
    assert.equal(isPrivate(true), true);
    assert.equal(isPrivate(false), false);
    assert.equal(isPrivate(null), false);
});

test('cameraRelevance : débranchée = cachée, maison vide = carte, quelqu’un = pastille', () => {
    assert.equal(cameraRelevance(null).relevance, 'hidden');
    assert.equal(cameraRelevance({ enabled: true, online: false }).relevance, 'hidden');
    assert.equal(cameraRelevance({ enabled: true, online: true, private: false }).relevance, 'now');
    assert.equal(cameraRelevance({ enabled: true, online: true, private: true }).relevance, 'calm');
});
