import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toSpoken, isGeneralQuestion, askPrompt } from './askLogic.js';

test('toSpoken retire citations, liens, markdown et émojis', () => {
    const raw = '**Le Canadien** a gagné 4 à 2 hier【3†L5-L9】. Détails : [RDS](https://rds.ca/x) 🏒\n- Prochain match jeudi.';
    assert.equal(toSpoken(raw), 'Le Canadien a gagné 4 à 2 hier. Détails : RDS Prochain match jeudi.');
});

test('toSpoken coupe une réponse trop longue à la fin d’une phrase', () => {
    const long = `${'Une phrase assez longue pour remplir. '.repeat(30)}`;
    const out = toSpoken(long);
    assert.ok(out.length <= 600);
    assert.ok(out.endsWith('.'));
});

test('toSpoken sur rien renvoie une chaîne vide', () => {
    assert.equal(toSpoken(null), '');
});

test('isGeneralQuestion : mails, agenda, actualité oui ; commandes de la maison non', () => {
    assert.ok(isGeneralQuestion('J’ai des mails importants ?'));
    assert.ok(isGeneralQuestion("Qu'est-ce que j'ai à l'agenda demain"));
    assert.ok(isGeneralQuestion('C’est qui le premier ministre du Québec ?'));
    assert.ok(isGeneralQuestion('Qui a gagné le match hier'));
    assert.ok(!isGeneralQuestion('Allume le salon'));
    assert.ok(!isGeneralQuestion('Mets France Inter'));
    assert.ok(!isGeneralQuestion('Monte le chauffage à 21'));
});

test('askPrompt contient le contexte en JSON', () => {
    const p = askPrompt({ now: 'mardi', place: 'Montréal', weather: { t: -5 }, people: [{ name: 'A', speaking: true }] });
    assert.match(p, /Montréal/);
    assert.match(p, /"speaking":true/);
});
