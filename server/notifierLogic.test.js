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
