// node --test server/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePeople, recipientsFor, normName } from './notifierLogic.js';

const ids = [111, 222];
const names = new Map([[111, 'Mickaël'], [222, 'Camille T.']]);

test('parsePeople : id:Prénom séparés par des virgules', () => {
    const m = parsePeople(' 111:Mike , 222 : Camille,abc,333:');
    assert.deepEqual([...m], [[111, 'Mike'], [222, 'Camille']]);
});

test('recipientsFor : sans destinataire = tout le monde', () => {
    assert.deepEqual(recipientsFor(ids, names, undefined), ids);
    assert.deepEqual(recipientsFor(ids, names, 'all'), ids);
});

test('recipientsFor : une personne = son compte seulement', () => {
    assert.deepEqual(recipientsFor(ids, names, 'Camille'), [222]);
    assert.deepEqual(recipientsFor(ids, names, 'mickael'), [111]);
});

test('recipientsFor : plusieurs personnes', () => {
    assert.deepEqual(recipientsFor(ids, names, ['Camille', 'Mickael']), ids);
});

test('recipientsFor : personne sans compte Telegram = personne', () => {
    assert.deepEqual(recipientsFor(ids, names, 'Léa'), []);
    assert.deepEqual(recipientsFor(ids, new Map(), 'Camille'), []);
    assert.deepEqual(recipientsFor(ids, names, []), []);
});

test('normName : accents et casse', () => {
    assert.equal(normName(' Mickaël '), 'mickael');
});

import { deliveryFor, isQuietAt, silenceAlreadyTold } from './notifierLogic.js';

const NOON = 12 * 60;
const NIGHT = 2 * 60;

test('deliveryFor : urgent sonne toujours', () => {
    assert.deepEqual(deliveryFor('urgent', NIGHT, true), { send: true, silent: false });
});

test('deliveryFor : à faire sonne le jour, se tait la nuit', () => {
    assert.deepEqual(deliveryFor('todo', NOON, true), { send: true, silent: false });
    assert.deepEqual(deliveryFor('todo', NIGHT), { send: true, silent: true });
    assert.equal(isQuietAt(22 * 60 + 29), false);
    assert.equal(isQuietAt(22 * 60 + 30), true);
    assert.equal(isQuietAt(7 * 60), false);
});

test('deliveryFor : info ne part pas sur Telegram', () => {
    assert.equal(deliveryFor('info', NOON).send, false);
});

test('deliveryFor : sans niveau, comme avant', () => {
    assert.deepEqual(deliveryFor(undefined, NIGHT, false), { send: true, silent: false });
    assert.deepEqual(deliveryFor(undefined, NOON, true), { send: true, silent: true });
});

test('silenceAlreadyTold : un message par silence', () => {
    const start = Date.UTC(2026, 11, 10, 8);
    assert.equal(silenceAlreadyTold(null, start), false);
    assert.equal(silenceAlreadyTold(start, start + 3600_000), true); // même silence relu 1 h plus tard
    assert.equal(silenceAlreadyTold(start, start + 5 * 24 * 3600_000), false); // nouveau silence
});
