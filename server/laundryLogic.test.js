import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onDoor, reminderDue, reminderText, DEFAULTS } from './laundryLogic.js';

const H = 3600_000;

test('fermer la porte lance une lessive, l’ouvrir la termine', () => {
    assert.equal(onDoor({}, false, 1000).closedAt, 1000);
    assert.equal(onDoor({ closedAt: 1000 }, true, 2000).closedAt, null);
});

test('premier rappel après 2 h, seulement si quelqu’un est là', () => {
    const s = { closedAt: 0, reminders: 0 };
    assert.equal(reminderDue(s, 1.9 * H), false);
    assert.equal(reminderDue(s, 2 * H), true);
    assert.equal(reminderDue(s, 5 * H, DEFAULTS, false), false);
});

test('un second rappel 3 h plus tard, puis plus rien', () => {
    assert.equal(reminderDue({ closedAt: 0, reminders: 1, remindedAt: 2 * H }, 4 * H), false);
    assert.equal(reminderDue({ closedAt: 0, reminders: 1, remindedAt: 2 * H }, 5 * H), true);
    assert.equal(reminderDue({ closedAt: 0, reminders: 2, remindedAt: 5 * H }, 20 * H), false);
});

test('porte ouverte ou rien de lancé : pas de rappel', () => {
    assert.equal(reminderDue({ closedAt: null }, 10 * H), false);
    assert.equal(reminderDue(null, 10 * H), false);
});

test('textes', () => {
    assert.match(reminderText({ closedAt: 0, reminders: 0 }, 2 * H + 15 * 60_000), /2 h15/);
    assert.match(reminderText({ closedAt: 0, reminders: 1 }, 5 * H), /Toujours/);
});
