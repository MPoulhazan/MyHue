import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickFireplaceLight, fireplaceCommand, fireOnBody, fireOffBody, supportsFire } from './fireplaceLogic.js';
import { veilleeCommand } from './veilleeLogic.js';

test('fireplaceCommand: allumer', () => {
    for (const t of ['Allume la cheminée', 'allume le feu de cheminée', 'mets la cheminée', 'mode cheminée', 'Jean-Claude, lance la cheminée', 'fais un feu', 'allume le feu']) {
        assert.equal(fireplaceCommand(t), 'on', t);
    }
});

test('fireplaceCommand: éteindre', () => {
    for (const t of ['Éteins la cheminée', 'coupe le feu', 'arrête la cheminée', 'stop cheminée']) {
        assert.equal(fireplaceCommand(t), 'off', t);
    }
});

test('fireplaceCommand: ni question, ni veillée, ni autre chose', () => {
    assert.equal(fireplaceCommand('la cheminée est allumée ?'), null);
    assert.equal(fireplaceCommand('lance la veillée au coin du feu de cheminée'), null);
    assert.equal(veilleeCommand('lance la veillée au coin du feu de cheminée'), 'start');
    assert.equal(fireplaceCommand('allume le salon'), null);
    assert.equal(fireplaceCommand('cheminée'), null);
});

test('pickFireplaceLight: nom imposé, puis table basse, puis ancien nom', () => {
    const lights = [{ id: '1', name: 'Bibliothèque' }, { id: '5', name: 'Plante' }, { id: '7', name: 'Ruban table basse' }];
    assert.equal(pickFireplaceLight(lights).id, '7');
    assert.equal(pickFireplaceLight(lights, 'bibliotheque').id, '1');
    assert.equal(pickFireplaceLight(lights.slice(0, 2)).id, '5');
    assert.equal(pickFireplaceLight([{ id: '1', name: 'Bibliothèque' }]), null);
});

test('corps v2 et support de l’effet', () => {
    assert.deepEqual(fireOnBody(), { on: { on: true }, dimming: { brightness: 70 }, effects: { effect: 'fire' } });
    assert.deepEqual(fireOffBody().effects, { effect: 'no_effect' });
    assert.equal(supportsFire({ effects: { effect_values: ['no_effect', 'candle', 'fire'] } }), true);
    assert.equal(supportsFire({ effects: { effect_values: ['no_effect'] } }), false);
    assert.equal(supportsFire(null), false);
});
