// node --test server/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    appendTrack, freshMix, unseenCount, lastPlayed, novelty, rediscoverList,
    pickSeed, discoveryCard, surprisePick, weekStats,
} from './musicVarietyLogic.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-21T18:40:00-05:00');
const vid = (n) => `vid${String(n).padStart(8, '0')}`; // 11 caractères
const item = (n) => ({ videoId: vid(n), title: `Titre ${n}` });

test('appendTrack : le même titre en 10 min ne compte qu’une fois, les vieux partent', () => {
    let t = [{ t: NOW - 100 * DAY, v: vid(9), s: null }];
    t = appendTrack(t, { videoId: vid(1), source: 'playlist:A' }, NOW);
    t = appendTrack(t, { videoId: vid(1), source: 'playlist:A' }, NOW + 5 * 60_000);
    t = appendTrack(t, { videoId: 'bad' }, NOW);
    assert.deepEqual(t.map((x) => x.v), [vid(1)]);
    assert.equal(appendTrack(t, { videoId: vid(1) }, NOW + 11 * 60_000).length, 2);
});

test('freshMix : enlève les doublons et les titres des 2 derniers jours', () => {
    const items = [item(1), item(2), item(2), ...Array.from({ length: 20 }, (_, i) => item(i + 3))];
    const tracks = [{ t: NOW - DAY, v: vid(1) }, { t: NOW - 5 * DAY, v: vid(3) }];
    const { tracks: out, skipped } = freshMix(items, tracks, NOW);
    assert.equal(skipped, 1);
    assert.ok(!out.some((x) => x.videoId === vid(1)), 'entendu hier');
    assert.ok(out.some((x) => x.videoId === vid(3)), 'entendu il y a 5 jours : revient');
    assert.equal(new Set(out.map((x) => x.videoId)).size, out.length);
});

test('freshMix : trop peu de titres neufs, on garde tout', () => {
    const items = [item(1), item(2), item(3)];
    const tracks = [{ t: NOW - DAY, v: vid(1) }];
    assert.equal(freshMix(items, tracks, NOW).tracks.length, 3);
});

test('unseenCount et novelty', () => {
    assert.equal(unseenCount([item(1), item(2)], [{ t: 0, v: vid(1) }]), 1);
    assert.equal(novelty(null, NOW), 1);
    assert.equal(novelty(NOW, NOW), 0);
    assert.ok(novelty(NOW - 21 * DAY, NOW) > 0.9);
});

const pl = (id, t, name = id) => ({ t, kind: 'playlist', id, name });

test('rediscoverList : oubliée depuis 3 semaines, les plus aimées d’abord', () => {
    const entries = [
        pl('celtic', NOW - 70 * DAY), pl('celtic', NOW - 66 * DAY), pl('celtic', NOW - 63 * DAY),
        pl('daily', NOW - 2 * DAY), pl('daily', NOW - DAY),
        pl('once', NOW - 90 * DAY),
        pl('summer', NOW - 130 * DAY), pl('summer', NOW - 125 * DAY),
    ];
    const list = rediscoverList(entries, NOW);
    assert.deepEqual(list.map((x) => x.id), ['celtic', 'summer', 'once']);
    assert.match(list[2].reason, /une seule fois, il y a 90 jours/);
    assert.equal(list[0].ageDays, 63);
    assert.match(list[0].reason, /63 jours/);
    assert.deepEqual(rediscoverList(entries, NOW, { exclude: ['playlist:celtic'] }).map((x) => x.id), ['summer', 'once']);
    assert.equal(lastPlayed(entries)['playlist:daily'], NOW - DAY);
});

test('pickSeed : un J’aime pas utilisé depuis 14 jours, sinon un titre souvent entendu', () => {
    const liked = [item(1), item(2)];
    const seed = pickSeed(liked, [], { [vid(1)]: NOW - DAY }, NOW, () => 0);
    assert.equal(seed.videoId, vid(2));
    assert.equal(seed.from, 'liked');
    const tracks = [1, 2, 3].map((i) => ({ t: NOW - i * DAY, v: vid(7) }));
    assert.deepEqual(pickSeed([], tracks, {}, NOW, () => 0), { videoId: vid(7), title: null, from: 'often' });
    assert.equal(pickSeed([], [], {}, NOW), null);
});

test('discoveryCard : compte les titres jamais joués', () => {
    const card = discoveryCard({ videoId: vid(1), title: 'Pressure Drop', from: 'liked' }, [item(1), item(2), item(3)], [{ t: 0, v: vid(1) }]);
    assert.equal(card.name, 'Radio · Pressure Drop');
    assert.equal(card.unseen, 2);
    assert.match(card.reason, /J’aime : 3 titres, dont 2 jamais joués ici/);
    assert.equal(discoveryCard(null, [item(1)], []), null);
});

test('surprisePick : ce qui vient de jouer n’est jamais tiré', () => {
    const cands = [{ id: 'just', last: NOW }, { id: 'old', last: NOW - 30 * DAY }];
    for (const r of [0, 0.5, 0.99]) assert.equal(surprisePick(cands, NOW, () => r).id, 'old');
    assert.equal(surprisePick([{ id: 'only', last: NOW }], NOW).id, 'only');
});

test('weekStats : la phrase de la semaine et la répétition', () => {
    const entries = [
        ...[1, 2, 3, 4, 5].map((d) => pl('mpo', NOW - d * DAY, 'MPO Après midi')),
        pl('jazz', NOW - 2 * DAY, 'Jazz'),
        pl('old', NOW - 20 * DAY, 'Vieux'),
    ];
    const tracks = [{ t: NOW - 30 * DAY, v: vid(1) }, { t: NOW - DAY, v: vid(1) }, { t: NOW - DAY, v: vid(2) }];
    const w = weekStats(entries, tracks, NOW);
    assert.equal(w.sources, 2);
    assert.equal(w.top.name, 'MPO Après midi');
    assert.equal(w.newTracks, 1);
    assert.equal(w.repetitive, true);
    assert.equal(w.text, 'Cette semaine : 2 sources, dont MPO Après midi 5 fois · 1 titre nouveau');
    assert.equal(weekStats([], [], NOW).text, null);
});
