import { test } from 'node:test';
import assert from 'node:assert/strict';
import { christmasLightsAvailable, christmasPlan, startStates, tickStates, animatedIds, christmasLightsCommand, XY } from './christmasLightsLogic.js';
import { christmasSeason } from './seasonLogic.js';

const at = (d) => christmasSeason(Date.parse(`${d}T20:00:00-05:00`), 'America/Toronto');

// Les vraies lampes de la maison (2026-12-21)
const HOUSE = [
    { id: '1', name: 'Bibliothèque', room: 'Salon', color: true, ct: true },
    { id: '5', name: 'Table basse', room: 'Salon', color: true, ct: true },
    { id: '8', name: 'Hue play 1', room: 'Salon', color: true, ct: true },
    { id: '9', name: 'Hue play 2', room: 'Salon', color: true, ct: true },
    { id: '10', name: 'Armoire', room: 'Salon', color: true, ct: true },
    { id: '12', name: 'Plafond', room: 'Salle à manger', color: true, ct: true },
    { id: '13', name: 'Hue lightstrip Canapé', room: 'Salon', color: true, ct: true },
    { id: '14', name: 'Étagère', room: 'Salon', color: true, ct: true },
    { id: '15', name: 'Cuisine', room: 'Cuisine', color: true, ct: true },
    { id: '16', name: 'Bar', room: 'Cuisine', color: true, ct: true },
    { id: '17', name: 'Chambre d’amis', room: 'Chambre d’amis', color: true, ct: true },
    { id: '18', name: 'Entrée', room: 'Entrée', color: false, ct: true },
];

test('ambiance Noël : décembre seulement, disparaît le 1er janvier', () => {
    assert.equal(christmasLightsAvailable(at('2026-11-28')), false);
    assert.equal(christmasLightsAvailable(at('2026-12-01')), true);
    assert.equal(christmasLightsAvailable(at('2026-12-31')), true);
    assert.equal(christmasLightsAvailable(at('2027-01-01')), false);
    assert.equal(christmasLightsAvailable(at('2027-12-01')), true);
});

test('ambiance Noël : le rôle de chaque lampe de la maison', () => {
    const plan = christmasPlan(HOUSE, '5');
    assert.equal(plan.fire, '5');
    assert.deepEqual(plan.garland, ['13']);
    assert.deepEqual(plan.swap, ['8', '9']);
    assert.deepEqual(plan.gold, ['1', '10']);
    assert.deepEqual(plan.green, ['14']);
    assert.deepEqual(plan.off, ['12']);
    assert.deepEqual(plan.warm, ['15']);
    assert.deepEqual(plan.candy, ['16']);
    // Entrée et chambre d'amis jamais touchées
    assert.ok(!animatedIds(plan).includes('17') && !animatedIds(plan).includes('18'));
});

test('ambiance Noël : sans effet feu, la table basse devient une lampe or', () => {
    const plan = christmasPlan(HOUSE, null);
    assert.equal(plan.fire, null);
    assert.ok(plan.gold.includes('5'));
});

test('ambiance Noël : départ = tout allumé sauf le plafonnier, Play en rouge et vert', () => {
    const plan = christmasPlan(HOUSE, '5');
    const states = Object.fromEntries(startStates(plan));
    assert.equal(states['12'].on, false);
    assert.deepEqual(states['8'].xy, XY.red);
    assert.deepEqual(states['9'].xy, XY.green);
    assert.deepEqual(states['1'].xy, XY.gold);
    assert.equal(states['15'].ct, 500);
    assert.equal(states['5'], undefined); // la table basse passe par le vrai feu
});

test('ambiance Noël : les animations n’allument jamais une lampe éteinte', () => {
    const plan = christmasPlan(HOUSE, '5');
    let i = 0;
    const rand = () => ((i++ * 0.37) % 1);
    let sparkles = 0;
    for (let n = 1; n <= 120; n++) {
        const { sends, sparkle } = tickStates(plan, n, rand);
        for (const [, s] of sends) assert.equal('on' in s, false);
        if (sparkle) {
            sparkles++;
            assert.ok([...plan.gold, ...plan.green, ...plan.swap].includes(sparkle.id));
            assert.equal('on' in sparkle.back, false);
        }
    }
    assert.ok(sparkles > 10);
});

test('ambiance Noël : la guirlande défile, les Play échangent leurs couleurs', () => {
    const plan = christmasPlan(HOUSE, '5');
    const garland = (n) => tickStates(plan, n, () => 0.99).sends.find(([id]) => id === '13')?.[1].xy;
    assert.deepEqual(garland(4), XY.gold);
    assert.deepEqual(garland(8), XY.green);
    assert.equal(garland(5), undefined);
    const swap = Object.fromEntries(tickStates(plan, 15, () => 0.99).sends);
    assert.deepEqual(swap['8'].xy, XY.green);
    assert.deepEqual(swap['9'].xy, XY.red);
});

test('ambiance Noël : phrases de la voix', () => {
    assert.equal(christmasLightsCommand('mets l’ambiance de Noël'), 'start');
    assert.equal(christmasLightsCommand('allume les lumières de Noël'), 'start');
    assert.equal(christmasLightsCommand('mode Noël'), 'start');
    assert.equal(christmasLightsCommand('arrête l’ambiance de Noël'), 'stop');
    assert.equal(christmasLightsCommand('enlève les lumières de Noël'), 'stop');
    assert.equal(christmasLightsCommand('mets de la musique de Noël'), null);
    assert.equal(christmasLightsCommand('lance la veillée de Noël'), null);
    assert.equal(christmasLightsCommand('le père Noël est passé ?'), null);
    assert.equal(christmasLightsCommand('allume les lumières du salon'), null);
});
