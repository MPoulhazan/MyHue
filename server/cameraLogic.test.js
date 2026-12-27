import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SPOTS, stepped, pathTo, spotAt, facesBack, rebooted, motionMuted, frontDue, TURN_MUTE_MS, FRONT_AFTER_MS, videoStep, videoTrouble, VIDEO_RESTART_GAP_MS, onlineAfterCheck, isPrivate, cameraRelevance, wantedPower, cameraCommand, OFFLINE_AFTER_MS, expiredClips, dailyPhotoDue, alertReason, CLIP_KEEP_MS } from './cameraLogic.js';

test('onlineAfterCheck : une réponse = en ligne', () => {
    assert.deepEqual(onlineAfterCheck(null, true, 1000), { online: true, misses: 0, lastSeen: 1000 });
});

test('onlineAfterCheck : un seul raté ne la fait pas disparaître, deux oui', () => {
    const on = onlineAfterCheck(null, true, 0);
    const one = onlineAfterCheck(on, false, 60_000);
    assert.equal(one.online, true);
    const two = onlineAfterCheck(one, false, 120_000);
    assert.equal(two.online, false);
});

test('onlineAfterCheck : trop longtemps sans nouvelles = débranchée', () => {
    const on = onlineAfterCheck(null, true, 0);
    assert.equal(onlineAfterCheck(on, false, OFFLINE_AFTER_MS + 1).online, false);
});

test('onlineAfterCheck : jamais vue, un raté = hors ligne', () => {
    assert.equal(onlineAfterCheck(null, false, 0).online, false);
});

test('isPrivate : seulement si on sait que quelqu’un est là', () => {
    assert.equal(isPrivate(true), true);
    assert.equal(isPrivate(false), false);
    assert.equal(isPrivate(null), false);
});

test('wantedPower : veille quand quelqu’un est là, allumée maison vide', () => {
    assert.equal(wantedPower({ anyoneHome: true }), false);
    assert.equal(wantedPower({ anyoneHome: false }), true);
    assert.equal(wantedPower({ anyoneHome: null }), null);
});

test('wantedPower : réveillée à la main le temps prévu, puis veille', () => {
    assert.equal(wantedPower({ anyoneHome: true, wakeUntil: 2000 }, 1000), true);
    assert.equal(wantedPower({ anyoneHome: true, wakeUntil: 2000 }, 3000), false);
});

test('wantedPower : coupée à la main reste coupée, même maison vide', () => {
    assert.equal(wantedPower({ anyoneHome: false, holdOff: true }), false);
    assert.equal(wantedPower({ anyoneHome: false, holdOff: true, wakeUntil: 9e15 }), false);
});

test('wantedPower : veille automatique désactivée = on ne touche à rien', () => {
    assert.equal(wantedPower({ autoSleep: false, anyoneHome: true }), null);
});

test('cameraRelevance : débranchée = cachée, maison vide = carte', () => {
    assert.equal(cameraRelevance(null).relevance, 'hidden');
    assert.equal(cameraRelevance({ enabled: true, online: false }).relevance, 'hidden');
    assert.equal(cameraRelevance({ enabled: true, online: true, private: false, asleep: false }).relevance, 'now');
});

test('cameraRelevance : quelqu’un là, en veille = pastille ; allumée = carte (on doit le voir)', () => {
    assert.equal(cameraRelevance({ enabled: true, online: true, private: true, asleep: true, canSleep: true }).relevance, 'calm');
    assert.equal(cameraRelevance({ enabled: true, online: true, private: true, asleep: false, canSleep: true }).relevance, 'now');
    assert.equal(cameraRelevance({ enabled: true, online: true, private: true, asleep: null, canSleep: false }).relevance, 'calm');
});

test('cameraCommand', () => {
    assert.equal(cameraCommand('Coupe la caméra'), 'off');
    assert.equal(cameraCommand('éteins la camera du salon'), 'off');
    assert.equal(cameraCommand('mets la caméra en veille'), 'off');
    assert.equal(cameraCommand('rallume la caméra'), 'on');
    assert.equal(cameraCommand('réveille la caméra'), 'on');
    assert.equal(cameraCommand('la caméra est allumée ?'), 'status');
    assert.equal(cameraCommand('est-ce que la caméra filme'), 'status');
    assert.equal(cameraCommand('coupe la lumière'), null);
    assert.equal(cameraCommand('prends une photo du salon'), 'photo');
    assert.equal(cameraCommand('Jean-Claude, fais une photo avec la caméra'), 'photo');
    assert.equal(cameraCommand('envoie-moi une photo du salon'), 'photo');
    assert.equal(cameraCommand('prends une photo'), null);
});

test('expiredClips : plus d’une semaine', () => {
    const now = 10 * CLIP_KEEP_MS;
    assert.deepEqual(expiredClips([{ at: now - CLIP_KEEP_MS - 1 }, { at: now - 1000 }], now).length, 1);
});

test('dailyPhotoDue : vacances, midi, une fois par jour', () => {
    const noon = Date.parse('2026-12-20T17:15:00Z'); // 12 h 15 à Montréal
    assert.equal(dailyPhotoDue({ mode: 'vacation', lastDate: null }, noon), true);
    assert.equal(dailyPhotoDue({ mode: 'vacation', lastDate: '2026-12-20' }, noon), false);
    assert.equal(dailyPhotoDue({ mode: 'alarm', lastDate: null }, noon), false);
    assert.equal(dailyPhotoDue({ mode: 'vacation', lastDate: null }, Date.parse('2026-12-20T15:00:00Z')), false);
});

test('alertReason : garde, fumée et fuite qui commencent', () => {
    assert.equal(alertReason({ type: 'guard', what: 'open', sensor: 'Porte d’entrée' }), 'Porte d’entrée ouverte');
    assert.equal(alertReason({ type: 'guard', what: 'motion', sensor: 'Escalier' }), 'mouvement, Escalier');
    assert.equal(alertReason({ type: 'sensor', prop: 'smoke', value: true, prev: false, sensor: 'Fumée' }), 'fumée, Fumée');
    assert.equal(alertReason({ type: 'sensor', prop: 'smoke', value: true, prev: true, sensor: 'Fumée' }), null);
    assert.equal(alertReason({ type: 'sensor', prop: 'leak', value: false, prev: true, sensor: 'Fuite' }), null);
    assert.equal(alertReason({ type: 'sensor', prop: 'occupancy', value: true, sensor: 'Salon' }), null);
});

test('cooperMessage : ce qu’on dit à Cooper', async () => {
    const { cooperMessage } = await import('./cameraLogic.js');
    assert.equal(cooperMessage('Dis à Cooper que j’arrive bientôt'), 'J’arrive bientôt');
    assert.equal(cooperMessage("dis à cooper qu'il est un bon chien"), 'Il est un bon chien');
    assert.equal(cooperMessage('Parle à Cooper : coucou mon grand'), 'Coucou mon grand');
    assert.equal(cooperMessage('dis a cooper « sois sage »'), 'Sois sage');
    assert.equal(cooperMessage('Cooper a mangé ?'), null);
    assert.equal(cooperMessage('dis à Cooper'), null);
});

test('expiredClips : ceux marqués à garder restent', async () => {
    const now = 10 * CLIP_KEEP_MS;
    assert.equal(expiredClips([{ at: 0, keep: true }, { at: 0 }], now).length, 1);
});

test('mediaFileName', async () => {
    const { mediaFileName } = await import('./cameraLogic.js');
    assert.equal(mediaFileName(Date.UTC(2026, 11, 20, 19, 5), 'jpg', 'America/Toronto'), 'salon-2026-12-20-14h05.jpg');
});

import { motionClipDue, motionLabel, overQuota, MOTION_GAP_MS, MOTION_GAP_COOPER_MS, MOTION_PER_DAY } from './cameraLogic.js';

test('motionClipDue : seulement maison vide, caméra allumée, réglage actif', () => {
    const ok = { enabled: true, anyoneHome: false, online: true, asleep: false };
    assert.equal(motionClipDue(ok), true);
    assert.equal(motionClipDue({ ...ok, anyoneHome: true }), false);
    assert.equal(motionClipDue({ ...ok, anyoneHome: null }), false);
    assert.equal(motionClipDue({ ...ok, asleep: true }), false);
    assert.equal(motionClipDue({ ...ok, online: false }), false);
    assert.equal(motionClipDue({ ...ok, enabled: false }), false);
    assert.equal(motionClipDue({ ...ok, busy: true }), false);
    assert.equal(motionClipDue({ ...ok, today: MOTION_PER_DAY }), false);
});

test('motionClipDue : 1 min de calme après un clip, 5 min si c’était Cooper', () => {
    const ok = { enabled: true, anyoneHome: false, online: true, asleep: false };
    const now = 10_000_000;
    assert.equal(motionClipDue({ ...ok, last: { at: now - MOTION_GAP_MS + 1, label: 'motion' } }, now), false);
    assert.equal(motionClipDue({ ...ok, last: { at: now - MOTION_GAP_MS, label: 'person' } }, now), true);
    assert.equal(motionClipDue({ ...ok, last: { at: now - 2 * MOTION_GAP_MS, label: 'cooper' } }, now), false);
    assert.equal(motionClipDue({ ...ok, last: { at: now - MOTION_GAP_COOPER_MS, label: 'cooper' } }, now), true);
});

test('motionLabel : une personne passe avant Cooper', () => {
    assert.equal(motionLabel({ dog: true, person: true }), 'person');
    assert.equal(motionLabel({ dog: true, person: false }), 'cooper');
    assert.equal(motionLabel({ dog: false, person: false }), 'motion');
    assert.equal(motionLabel(null), 'motion');
});

test('overQuota : les plus vieux clips sur mouvement partent, jamais les gardés ni les autres', () => {
    const items = [
        { id: 'a', at: 1, source: 'motion', bytes: 5 },
        { id: 'b', at: 2, source: 'motion', bytes: 5, keep: true },
        { id: 'c', at: 3, source: 'alert', bytes: 50 },
        { id: 'd', at: 4, source: 'motion', bytes: 5 },
        { id: 'e', at: 5, source: 'motion', bytes: 5 },
    ];
    assert.deepEqual(overQuota(items, 10).map((c) => c.id), ['a']);
    assert.deepEqual(overQuota(items, 4).map((c) => c.id), ['a', 'd', 'e']);
    assert.deepEqual(overQuota(items, 100), []);
});

import { intervalsOf, dayBounds, returnSummary } from './cameraLogic.js';

test('intervalsOf : état de départ, coupures et fin de journée', () => {
    const ev = [{ ts: 5, on: true }, { ts: 20, on: false }, { ts: 30, on: true }, { ts: 40, on: false }, { ts: 60, on: true }];
    assert.deepEqual(intervalsOf(ev, 10, 50), [[10, 20], [30, 40]]);
    assert.deepEqual(intervalsOf(ev, 45, 100), [[60, 100]]);
    assert.deepEqual(intervalsOf([], 0, 10), []);
    assert.deepEqual(intervalsOf([{ ts: 1, on: true }], 5, 10), [[5, 10]]);
});

test('dayBounds : minuit à minuit à Montréal, 23 h au passage à l’heure d’été', () => {
    const d = dayBounds('2026-12-20');
    assert.equal(d.from, Date.parse('2026-12-20T05:00:00Z'));
    assert.equal(d.to - d.from, 24 * 3_600_000);
    const spring = dayBounds('2026-03-08');
    assert.equal(spring.from, Date.parse('2026-03-08T05:00:00Z'));
    assert.equal(spring.to - spring.from, 23 * 3_600_000);
});

test('returnSummary : compte personnes, Cooper, mouvements ; rien si absence courte', () => {
    const H = 3_600_000;
    const items = [
        { at: 1 * H, source: 'motion', label: 'cooper' },
        { at: 2 * H, source: 'motion', label: 'cooper' },
        { at: 2.5 * H, source: 'motion', label: 'person' },
        { at: 2.6 * H, source: 'motion', label: 'motion' },
        { at: 2.7 * H, source: 'manual' },
        { at: 9 * H, source: 'motion', label: 'person' },
    ];
    const s = returnSummary(items, 0, 3 * H, () => '14 h 30');
    assert.equal(s.persons, 1);
    assert.equal(s.cooper, 2);
    assert.equal(s.motion, 1);
    assert.equal(s.text, 'Pendant votre absence (3 h), la caméra a filmé : une personne vue (14 h 30), Cooper 2 fois, un autre mouvement.');
    assert.equal(returnSummary(items, 0, 30 * 60_000), null);
    assert.equal(returnSummary([], 0, H).text, 'Pendant votre absence (60 min), rien n’a bougé devant la caméra.');
});

import { cameraHome } from './cameraLogic.js';

test('owner alone at home: the camera sees an empty flat', () => {
    assert.equal(cameraHome(true, true), false);
    assert.equal(cameraHome(true, false), true);
    assert.equal(cameraHome(false, true), false);
    assert.equal(cameraHome(null, true), null);
    assert.equal(wantedPower({ anyoneHome: cameraHome(true, true) }), true, 'stays on when alone');
    assert.equal(cameraRelevance({ enabled: true, online: true, private: false, solo: true, asleep: false }).summary, 'allumée, vous êtes seul');
});

const runVideo = (oks, from = null, t0 = 0) => {
    let state = from;
    return { actions: oks.map((ok, i) => { const r = videoStep(state, ok, t0 + i * 60_000); state = r.state; return r.action; }), state };
};

test('videoStep : un seul raté ne fait rien, et l’image revenue n’est pas une réparation', () => {
    assert.deepEqual(runVideo([true, false, true]).actions, [null, null, null]);
});

test('videoStep : 2e raté = redémarrage, image revenue = réparée sans alerte', () => {
    assert.deepEqual(runVideo([false, false, true]).actions, [null, 'restart', 'repaired']);
});

test('videoStep : le redémarrage ne suffit pas = une seule alerte, puis le retour', () => {
    assert.deepEqual(runVideo([false, false, false, false, false, true, true]).actions, [null, 'restart', 'alert', null, null, 'recovered', null]);
});

test('videoStep : pas deux redémarrages dans l’heure, mais l’alerte part quand même', () => {
    const first = runVideo([false, false, true]);
    assert.deepEqual(runVideo([false, false, false], first.state, 10 * 60_000).actions, [null, null, 'alert']);
    assert.deepEqual(runVideo([false, false], first.state, VIDEO_RESTART_GAP_MS * 2).actions, [null, 'restart']);
});

test('videoTrouble : session refusée, réseau, autre', () => {
    assert.match(videoTrouble('streams: 401 Unauthorized'), /se reconnecter/);
    assert.match(videoTrouble('net/http: TLS handshake timeout'), /revenir tout seul/);
    assert.match(videoTrouble(null), /rebrancher/);
});

test('cameraRelevance : allumée sans image = on le dit', () => {
    assert.match(cameraRelevance({ enabled: true, online: true, private: false, asleep: false, videoDown: true }).summary, /sans image/);
});

const { front, back } = DEFAULT_SPOTS;

test('stepped : compte les pas, la butée de droite remet à zéro, celle de gauche fait perdre le compte', () => {
    assert.deepEqual(stepped(front, 'left'), { pan: front.pan + 1, tilt: 0 });
    assert.deepEqual(stepped(front, 'right'), { pan: front.pan - 1, tilt: 0 });
    assert.deepEqual(stepped({ pan: null, tilt: 1 }, 'right', true), { pan: 0, tilt: 1 });
    assert.equal(stepped({ pan: 0, tilt: 0 }, 'right').pan, 0);
    assert.equal(stepped({ pan: 47, tilt: 0 }, 'left', true).pan, null);
    assert.equal(stepped({ pan: null, tilt: 0 }, 'left').pan, null);
    assert.equal(stepped(front, 'up').tilt, 1);
    assert.equal(stepped(front, 'up', true).tilt, 0);
});

test('pathTo : aller-retour, et la hauteur est remise', () => {
    assert.deepEqual(pathTo(front, back), Array(16).fill('left'));
    assert.deepEqual(pathTo(back, front), Array(16).fill('right'));
    assert.deepEqual(pathTo({ pan: front.pan - 1, tilt: 2 }, front), ['left', 'down', 'down']);
    assert.deepEqual(pathTo(front, front), []);
    let at = { pan: 5, tilt: -1 };
    for (const d of pathTo(at, back)) at = stepped(at, d);
    assert.deepEqual(at, back);
});

test('spotAt et facesBack', () => {
    assert.equal(spotAt(front, DEFAULT_SPOTS), 'front');
    assert.equal(spotAt(back, DEFAULT_SPOTS), 'back');
    assert.equal(spotAt({ pan: 24, tilt: 0 }, DEFAULT_SPOTS), null);
    assert.equal(spotAt({ pan: null, tilt: 0 }, DEFAULT_SPOTS), null);
    assert.equal(facesBack({ pan: 34, tilt: 0 }, DEFAULT_SPOTS), true);
    assert.equal(facesBack({ pan: 25, tilt: 0 }, DEFAULT_SPOTS), false);
    assert.equal(facesBack({ pan: null, tilt: 0 }, DEFAULT_SPOTS), false);
});

test('motionMuted : pendant et juste après un geste, et dehors ; jamais une fois posée sur le salon', () => {
    const base = { turning: false, turnedAt: 0, at: front, spots: DEFAULT_SPOTS };
    const now = 1_000_000;
    assert.equal(motionMuted(base, now), false);
    assert.equal(motionMuted({ ...base, turning: true }, now), true);
    assert.equal(motionMuted({ ...base, turnedAt: now - TURN_MUTE_MS + 1 }, now), true);
    assert.equal(motionMuted({ ...base, turnedAt: now - TURN_MUTE_MS }, now), false);
    assert.equal(motionMuted({ ...base, at: back }, now), true);
    assert.equal(motionMuted({ ...base, at: { pan: null, tilt: 0 } }, now), false);
});

test('rebooted : seulement si l’heure de démarrage a vraiment changé', () => {
    assert.equal(rebooted(undefined, 5_000_000), false);
    assert.equal(rebooted(5_000_000, 5_060_000), false);
    assert.equal(rebooted(5_000_000, 9_000_000), true);
});

test('frontDue : maison vide seulement, 10 min après le dernier geste', () => {
    const now = 10_000_000;
    const base = { turning: false, turnedAt: now - FRONT_AFTER_MS, at: back, spots: DEFAULT_SPOTS, anyoneHome: false, watching: true };
    assert.equal(frontDue(base, now), true);
    assert.equal(frontDue({ ...base, turnedAt: now - FRONT_AFTER_MS + 1 }, now), false);
    assert.equal(frontDue({ ...base, at: front }, now), false);
    assert.equal(frontDue({ ...base, anyoneHome: true }, now), false);
    assert.equal(frontDue({ ...base, anyoneHome: null }, now), false);
    assert.equal(frontDue({ ...base, watching: false }, now), false);
    // Position inconnue (butée, réponse perdue, réveil) : on y retourne aussi, en passant par la butée
    assert.equal(frontDue({ ...base, at: { pan: null, tilt: 0 } }, now), true);
});
