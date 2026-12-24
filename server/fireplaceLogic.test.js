import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickFireplaceLight, fireplaceCommand, fireOnBody, fireWarmupBody, fireOffBody, supportsFire } from './fireplaceLogic.js';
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
    assert.deepEqual(fireOnBody(), { on: { on: true }, dimming: { brightness: 100 }, effects: { effect: 'fire' } });
    assert.deepEqual(fireOnBody({ effects_v2: {} }).effects_v2, {
        action: { effect: 'fire', parameters: { color: { xy: { x: 0.58, y: 0.38 } }, speed: 0.6349 } },
    });
    assert.deepEqual(fireWarmupBody(), { on: { on: true }, dimming: { brightness: 100 }, dynamics: { duration: 3000 } });
    // Pas de transition dans le corps de l'effet : elle coupe le feu sur la bande
    assert.equal('dynamics' in fireOnBody({ effects_v2: {} }), false);
    assert.deepEqual(fireOffBody().effects, { effect: 'no_effect' });
    assert.equal(supportsFire({ effects: { effect_values: ['no_effect', 'candle', 'fire'] } }), true);
    assert.equal(supportsFire({ effects: { effect_values: ['no_effect'] } }), false);
    assert.equal(supportsFire(null), false);
});

import { effectCommand, shouldLightOnReturn, cinemaPlan, isEvening, cinemaCommand, cinemaRelevance, cinemaSceneMarks, cinemaSceneRecalled, cinemaStillApplied, cinemaRestore, CINEMA_BRI, RETURN_WINDOW } from './fireplaceLogic.js';

test('effectCommand: table basse, ruban ou effet obligatoire', () => {
    assert.deepEqual(effectCommand('Table basse en bougie'), { effect: 'candle' });
    assert.deepEqual(effectCommand("mets l'effet sous l'eau"), { effect: 'underwater' });
    assert.deepEqual(effectCommand('effet cosmos'), { effect: 'cosmos' });
    assert.deepEqual(effectCommand('ruban en étincelles'), { effect: 'sparkle' });
    assert.deepEqual(effectCommand("enlève l'effet"), { effect: 'no_effect' });
    // La scène « Bougie » du salon garde sa phrase
    assert.equal(effectCommand('lance la scène bougie'), null);
    assert.equal(effectCommand('allume la table basse'), null);
});

const at = (h, m = 0) => h * 60 + m;
const NOW = 1_800_000_000_000;
const base = { minutes: at(17, 30), outdoorTemp: 1, wasEmpty: false, prevDoorAt: NOW - 40 * 60_000, now: NOW, doneToday: false };

test('retour de balade : froid, 16 h 30 – 19 h, après une vraie sortie, une fois par jour', () => {
    assert.equal(shouldLightOnReturn(base), true);
    assert.equal(shouldLightOnReturn({ ...base, prevDoorAt: null, wasEmpty: true }), true);
    assert.equal(shouldLightOnReturn({ ...base, outdoorTemp: 8 }), true);
    assert.equal(shouldLightOnReturn({ ...base, outdoorTemp: 10 }), false);
    assert.equal(shouldLightOnReturn({ ...base, outdoorTemp: null }), false);
    assert.equal(shouldLightOnReturn({ ...base, minutes: RETURN_WINDOW.from - 1 }), false);
    assert.equal(shouldLightOnReturn({ ...base, minutes: at(19) }), false);
    assert.equal(shouldLightOnReturn({ ...base, doneToday: true }), false);
    // Déjà fait, mais retour dans une maison vide (« Je pars » a éteint le feu) : on le rallume
    assert.equal(shouldLightOnReturn({ ...base, doneToday: true, wasEmpty: true }), true);
    // On sort (la porte n'avait pas bougé depuis des heures) : pas de feu
    assert.equal(shouldLightOnReturn({ ...base, prevDoorAt: NOW - 5 * 3600_000 }), false);
    // Aller-retour aux poubelles
    assert.equal(shouldLightOnReturn({ ...base, prevDoorAt: NOW - 3 * 60_000 }), false);
});

test('cinemaPlan : allumées à 20 %, étagère éteinte, le reste ne bouge pas', () => {
    const plan = cinemaPlan([
        { id: '1', name: 'Bibliothèque', on: true, dimmable: true },
        { id: '5', name: 'Plante', on: true, dimmable: true },
        { id: '12', name: 'Plafond', on: false, dimmable: true },
        { id: '14', name: 'Étagère', on: true, dimmable: false },
        { id: '18', name: 'Entrée', on: true, dimmable: true },
    ]);
    assert.deepEqual(plan, { dim: ['1', '5'], off: ['14'] });
});

test('isEvening : de 17 h à 4 h, ou dès la nuit tombée', () => {
    assert.equal(isEvening(at(20)), true);
    assert.equal(isEvening(at(2)), true);
    assert.equal(isEvening(at(14)), false);
    assert.equal(isEvening(at(16, 40), true), true);
});

test('cinemaCommand : sortir du mode cinéma, projecteur toujours allumé', () => {
    assert.equal(cinemaCommand('Sors du mode cinéma'), 'exit');
    assert.equal(cinemaCommand('quitte le mode cinéma'), 'exit');
    assert.equal(cinemaCommand('arrête le mode cinema'), 'exit');
    assert.equal(cinemaCommand('Fin du cinéma'), 'exit');
    assert.equal(cinemaCommand('désactive le mode cinéma'), 'exit');
    // Pendant une séance seulement : « lumière normale »
    assert.equal(cinemaCommand('remets la lumière normale', true), 'exit');
    assert.equal(cinemaCommand('remets la lumière normale', false), null);
    assert.equal(cinemaCommand('les lumières d’avant', true), 'exit');
    // Pas un ordre de sortie
    assert.equal(cinemaCommand('le mode cinéma est actif ?'), null);
    assert.equal(cinemaCommand('allume la lumière du salon', true), null);
});

test('cinemaCommand : lancer le mode cinéma à la voix', () => {
    assert.equal(cinemaCommand('mets le mode cinéma'), 'enter');
    assert.equal(cinemaCommand('lance le cinéma'), 'enter');
    assert.equal(cinemaCommand('Mode cinéma'), 'enter');
    assert.equal(cinemaCommand('on va au cinéma demain'), null);
});

test('scène Cinéma de Google Home : un nouveau rappel déclenche, pas le premier relevé', () => {
    const scene = (id, name, status) => ({ id, metadata: { name }, status });
    const a = cinemaSceneMarks([scene('s1', 'Cinéma', { active: 'inactive', last_recall: '2026-12-15T20:00:00Z' }), scene('s2', 'Lecture', { active: 'static' })]);
    assert.deepEqual(a, { s1: '2026-12-15T20:00:00Z' });
    assert.equal(cinemaSceneRecalled(null, a), false);
    assert.equal(cinemaSceneRecalled(a, a), false);
    const b = cinemaSceneMarks([scene('s1', 'cinema', { active: 'static', last_recall: '2026-12-15T21:00:00Z' })]);
    assert.equal(cinemaSceneRecalled(a, b), true);
    // Pont sans last_recall : inactive → active
    const c = cinemaSceneMarks([scene('s1', 'Cinéma', { active: 'inactive' })]);
    const d = cinemaSceneMarks([scene('s1', 'Cinéma', { active: 'static' })]);
    assert.equal(cinemaSceneRecalled(c, d), true);
});

test('cinemaStillApplied : la séance tombe quand on a tout rallumé ou éteint', () => {
    const active = { dimmed: { 1: 200, 8: 150 }, off: ['14'] };
    const lights = (s) => ({ 1: { state: s[0] }, 8: { state: s[1] }, 14: { state: s[2] } });
    assert.equal(cinemaStillApplied(active, lights([{ on: true, bri: CINEMA_BRI }, { on: true, bri: CINEMA_BRI }, { on: false }])), true);
    assert.equal(cinemaStillApplied(active, lights([{ on: true, bri: 254 }, { on: true, bri: 254 }, { on: true }])), false);
    assert.equal(cinemaStillApplied(active, lights([{ on: false }, { on: false }, { on: true }])), false);
});

test('cinemaRestore : une pièce éteinte à la main reste éteinte', () => {
    // 1 et 14 (étagère) au salon, 12 (plafond) à la salle à manger
    const active = { dimmed: { 1: 200, 12: 150 }, off: ['14'], rooms: { 1: 'Salon', 12: 'Salle à manger', 14: 'Salon' } };
    const dim = { on: true, bri: CINEMA_BRI, reachable: true };
    const off = { on: false, bri: CINEMA_BRI, reachable: true };
    const lights = (salon, plafond) => ({ 1: { state: salon }, 12: { state: plafond }, 14: { state: { on: false, reachable: true } } });
    assert.deepEqual(cinemaRestore(active, lights(dim, dim)), { bri: { 1: 200, 12: 150 }, on: ['14'] });
    assert.deepEqual(cinemaRestore(active, lights(off, off)), { bri: {}, on: [] });
    // Salon coupé, plafond encore tamisé : seul le plafond revient
    assert.deepEqual(cinemaRestore(active, lights(off, dim)), { bri: { 12: 150 }, on: [] });
    // Coupé au mur : injoignable vaut éteint
    assert.deepEqual(cinemaRestore(active, lights({ ...dim, reachable: false }, off)), { bri: {}, on: [] });
    // « Sors du mode cinéma » : on demande de la lumière
    assert.deepEqual(cinemaRestore(active, lights(off, off), { asked: true }).on, ['14']);
    // Seule l'étagère était allumée avant la séance : elle revient
    assert.deepEqual(cinemaRestore({ dimmed: {}, off: ['14'], rooms: {} }, lights(off, off)).on, ['14']);
});

test('cinemaRelevance : une carte seulement pendant la séance', () => {
    assert.equal(cinemaRelevance({ active: true }).relevance, 'now');
    assert.equal(cinemaRelevance({ active: false }).relevance, 'hidden');
    assert.equal(cinemaRelevance(null).relevance, 'hidden');
});

test('fire guard: off is respected, lost effect or dimmed fire is restored', async () => {
    const { fireGuardAction, appBrightness } = await import('./fireplaceLogic.js');
    const lit = (brightness, status = 'fire') => ({ on: { on: true }, dimming: { brightness }, effects: { status } });
    assert.equal(fireGuardAction(null), 'off');
    assert.equal(fireGuardAction({ on: { on: false } }), 'off');
    assert.equal(fireGuardAction(lit(100)), null);
    assert.equal(fireGuardAction(lit(40)), 'restore');
    assert.equal(fireGuardAction(lit(100, 'no_effect')), 'restore');
    assert.equal(fireGuardAction(lit(40), 40), null);
    assert.equal(appBrightness({ bri: 254 }), 100);
    assert.equal(appBrightness({ bri: 127 }), 50);
    assert.equal(appBrightness({ on: false }), null);
    assert.deepEqual(fireOnBody(null, 40).dimming, { brightness: 40 });
});
