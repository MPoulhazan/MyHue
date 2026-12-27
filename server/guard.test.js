// node --test server/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGuardCommand, pickMinute, guardSpeech, guardStep, parseWhen, whenText } from './guard.js';
import { flowFor } from './entranceLight.js';

test('parseGuardCommand : activer, couper, demander', () => {
    assert.deepEqual(parseGuardCommand('Active le mode vacances'), { action: 'on', mode: 'vacation' });
    assert.deepEqual(parseGuardCommand('mets l’alarme'), { action: 'on', mode: 'alarm' });
    assert.deepEqual(parseGuardCommand('mode alarme'), { action: 'on', mode: 'alarm' });
    assert.deepEqual(parseGuardCommand('on part en vacances'), { action: 'on', mode: 'vacation' });
    assert.deepEqual(parseGuardCommand('Désactive le mode alarme'), { action: 'off' });
    assert.deepEqual(parseGuardCommand('coupe le mode vacances'), { action: 'off' });
    assert.deepEqual(parseGuardCommand('On est rentrés'), { action: 'off' });
    assert.deepEqual(parseGuardCommand('Le mode alarme est activé ?'), { action: 'status' });
    assert.deepEqual(parseGuardCommand('On part en week-end'), { action: 'on', mode: 'vacation' });
    assert.deepEqual(parseGuardCommand('on s’en va au chalet'), { action: 'on', mode: 'vacation' });
});

test('parseGuardCommand : ne vole pas les autres phrases', () => {
    assert.equal(parseGuardCommand('mets de la musique pour les vacances'), null);
    assert.equal(parseGuardCommand('allume le salon'), null);
    assert.equal(parseGuardCommand('coupe l’alarme fuite d’eau'), null);
});

test('pickMinute : reste dans la plage', () => {
    assert.equal(pickMinute('18:30', '19:30', 0), 18 * 60 + 30);
    assert.equal(pickMinute('18:30', '19:30', 0.999), 19 * 60 + 29);
});

test('guardSpeech', () => {
    assert.match(guardSpeech({ mode: null, events: [] }), /désactivés/);
    assert.equal(guardSpeech({ mode: 'vacation', events: [{}, {}] }), 'Mode vacances activé. 2 alertes depuis.');
});

const H = 3600_000;
const NOW = Date.parse('2026-12-27T20:00:00Z'); // 15 h à Montréal
const END = Date.parse('2026-12-29T22:00:00Z'); // mardi 17 h
const armed = { mode: 'vacation', auto: false, until: END, sawEmpty: true, planned: null };

test('guardStep : fin programmée, même si quelqu’un est là ou si on ne sait pas', () => {
    assert.equal(guardStep(armed, false, END - 1), null);
    for (const home of [true, false, null]) assert.equal(guardStep(armed, home, END), 'expire');
    assert.equal(guardStep({ ...armed, until: null }, false, END + 100 * H), null);
});

test('guardStep : un téléphone qui revient coupe, celui qui part ne coupe pas', () => {
    assert.equal(guardStep(armed, true, NOW), 'return');
    assert.equal(guardStep({ ...armed, sawEmpty: false }, true, NOW), null);
    assert.equal(guardStep({ ...armed, sawEmpty: false }, false, NOW), 'empty');
    assert.equal(guardStep(armed, null, NOW), null);
    // Mode alarme à la main (la nuit, par exemple) : un téléphone ne le coupe pas ; armé par l'absence : si
    assert.equal(guardStep({ ...armed, mode: 'alarm' }, true, NOW), null);
    assert.equal(guardStep({ ...armed, auto: true, sawEmpty: false }, true, NOW), 'return');
});

test('guardStep : activation programmée, attend que la maison soit vide', () => {
    const off = { mode: null, auto: false, until: null, sawEmpty: false, planned: { mode: 'vacation', at: NOW, until: END, waiting: false } };
    assert.equal(guardStep(off, false, NOW - 1), null);
    assert.equal(guardStep(off, false, NOW), 'start');
    assert.equal(guardStep(off, null, NOW), 'start');
    assert.equal(guardStep(off, true, NOW), 'wait');
    assert.equal(guardStep({ ...off, planned: { ...off.planned, waiting: true } }, true, NOW), null);
    assert.equal(guardStep({ ...off, planned: { ...off.planned, waiting: true } }, false, NOW + H), 'start');
    assert.equal(guardStep(off, false, END), 'drop');
    assert.equal(guardStep({ ...off, planned: null }, false, NOW), null);
});

test('parseWhen et whenText', () => {
    assert.equal(parseWhen(END, NOW), END);
    assert.equal(parseWhen('2026-12-29T17:00:00-05:00', NOW), END);
    assert.equal(parseWhen(null, NOW), null);
    assert.equal(parseWhen('', NOW), null);
    assert.throws(() => parseWhen(NOW - 1, NOW), /passée/);
    assert.throws(() => parseWhen('demain', NOW), /illisible/);
    assert.throws(() => parseWhen(NOW + 91 * 24 * H, NOW), /lointaine/);
    assert.equal(whenText(END), 'mardi 29 décembre à 17 h 00');
    assert.match(guardSpeech({ mode: 'vacation', events: [], until: END }), /jusqu’au mardi 29 décembre à 17 h 00/);
});

test('flowFor : couleurs du matin et rouge de l’alarme', () => {
    const rain = flowFor(['rain']);
    assert.equal(rain.length, 1);
    assert.equal(rain[0].ms, 3000);
    assert.deepEqual(rain[0].state.xy, [0.167, 0.04]);
    assert.equal(flowFor(['rain', 'mail']).length, 2);
    assert.equal(flowFor(['inconnu']).length, 0);
    const alarm = flowFor(['alarm']);
    assert.equal(alarm.length, 12);
    assert.equal(alarm.reduce((t, s) => t + s.ms, 0), 4800);
});
