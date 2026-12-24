import test from 'node:test';
import assert from 'node:assert/strict';
import { shuffleOrder, originalOrder } from './queueLogic.js';

const T = (...ids) => ids.map((videoId) => ({ videoId }));
const names = (tracks, order) => order.map((i) => tracks[i].videoId).join('');

test('shuffleOrder : le titre en cours reste, l’entendu passe derrière, le reste est à suivre', () => {
    const tracks = T('a', 'b', 'c', 'd', 'e');
    const order = shuffleOrder(tracks, 2, new Set(['b', 'c']), () => 0);
    assert.equal(names(tracks, order.slice(0, 2)), 'bc');
    assert.deepEqual([...order].sort(), [0, 1, 2, 3, 4]);
    assert.deepEqual(order.slice(2).sort(), [0, 3, 4]); // « a », jamais entendu, revient dans la suite
    assert.notEqual(names(tracks, order.slice(2)), 'ade');
});

test('shuffleOrder : dernier titre de la file, il y a de nouveau une suite', () => {
    const order = shuffleOrder(T('a', 'b', 'c'), 2, new Set(['c']));
    assert.equal(order[0], 2);
    assert.equal(order.length, 3);
});

test('originalOrder : retour à l’ordre de la playlist, doublons et ajouts compris', () => {
    const mixed = T('c', 'a', 'x', 'b', 'a');
    assert.equal(names(mixed, originalOrder(mixed, T('a', 'b', 'a', 'c'))), 'abacx');
    assert.deepEqual([...originalOrder(mixed, T('a', 'b', 'a', 'c'))].sort(), [0, 1, 2, 3, 4]);
});
