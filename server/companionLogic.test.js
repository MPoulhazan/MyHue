// node --test server/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropLevel, coldLevel, episodeOver, episodeStep } from './companionLogic.js';

const day = { heatingOn: true, doorOpen: false, quiet: false };

test('dropLevel : 1,5 ° perdu en 1 h alors que ça chauffe = alerte', () => {
    assert.equal(dropLevel({ ...day, drop: 1.5, temp: 19 }), 'alert');
});

test('dropLevel : 1 ° d’écart ou petite baisse = rien', () => {
    assert.equal(dropLevel({ ...day, drop: 1, temp: 20 }), null);
    assert.equal(dropLevel({ ...day, drop: 0.4, temp: 20 }), null);
});

test('dropLevel : porte ouverte ou chauffage arrêté = journal', () => {
    assert.equal(dropLevel({ ...day, doorOpen: true, drop: 3, temp: 18 }), 'journal');
    assert.equal(dropLevel({ ...day, heatingOn: false, drop: 3, temp: 18 }), 'journal');
});

test('dropLevel : la nuit, rien au-dessus de 16 °', () => {
    assert.equal(dropLevel({ ...day, quiet: true, drop: 2, temp: 18 }), 'journal');
    assert.equal(dropLevel({ ...day, quiet: true, drop: 2, temp: 15.8 }), 'alert');
});

test('dropLevel : le 🔕 appris rend le seuil plus haut', () => {
    assert.equal(dropLevel({ ...day, drop: 1.6, temp: 19, factor: 1.4 }), null);
});

test('coldLevel : sous 17 ° le jour, sous 16 ° la nuit', () => {
    assert.equal(coldLevel({ temp: 17.2, quiet: false }), null);
    assert.equal(coldLevel({ temp: 16.8, quiet: false }), 'alert');
    assert.equal(coldLevel({ temp: 16.8, quiet: true }), 'journal');
    assert.equal(coldLevel({ temp: 15.9, quiet: true }), 'alert');
});

test('episodeStep : un seul message par épisode', () => {
    const a = episodeStep(undefined, { level: 'alert', temp: 18.5 });
    assert.equal(a.action, 'send');
    const b = episodeStep(a.episode, { level: 'alert', temp: 18.2 });
    assert.equal(b.action, 'skip');
    assert.equal(b.episode.low, 18.2);
});

test('episodeStep : commencé en journal la nuit, prévient s’il devient grave', () => {
    const a = episodeStep(undefined, { level: 'journal', temp: 16.8 });
    assert.equal(a.action, 'journal');
    const b = episodeStep(a.episode, { level: 'alert', temp: 15.9 });
    assert.equal(b.action, 'send');
    assert.equal(episodeStep(b.episode, { level: 'alert', temp: 15.7 }).action, 'skip');
});

test('episodeOver : il faut se réchauffer pour réarmer', () => {
    assert.equal(episodeOver({ kind: 'drop', low: 18.2, temp: 18.9 }), false);
    assert.equal(episodeOver({ kind: 'drop', low: 18.2, temp: 19.2 }), true);
    assert.equal(episodeOver({ kind: 'cold', low: 15.5, temp: 16.6 }), false); // encore sous 17
    assert.equal(episodeOver({ kind: 'cold', low: 15.5, temp: 17.1 }), true);
});
