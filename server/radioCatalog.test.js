import test from 'node:test';
import assert from 'node:assert/strict';
import { STATIONS, DEFAULT_FAVORITES, REGIONS, TYPES, contentTypeOf, filterStations, cleanIcyTitle, parseIcyMeta, radioFranceTitle, fromRadioBrowser, cleanCustom } from './radioCatalog.js';
import { CALM_RADIOS } from './awayLogic.js';

test('catalogue : ids uniques, région et type connus, anciens ids gardés', () => {
    const ids = STATIONS.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const s of STATIONS) {
        assert.ok(REGIONS.some((r) => r.id === s.region), s.id);
        assert.ok(TYPES.some((t) => t.id === s.type), s.id);
        assert.match(s.url, /^https?:\/\//, s.id);
    }
    // Ambiances, radio de Cooper et automatismes existants s'en servent
    for (const id of ['lofi', 'jazz', 'electronic', 'ambient', 'piano', 'rock', 'classical', 'chillout', 'noel', ...CALM_RADIOS, ...DEFAULT_FAVORITES]) assert.ok(ids.includes(id), id);
});

test('type de contenu selon le format', () => {
    assert.equal(contentTypeOf({ fmt: 'hls' }), 'application/x-mpegurl');
    assert.equal(contentTypeOf({ fmt: 'aac' }), 'audio/aac');
    assert.equal(contentTypeOf({}), 'audio/mpeg');
});

test('recherche sans accents, sur le nom et la fréquence', () => {
    assert.deepEqual(filterStations(STATIONS, 'premiere').map((s) => s.id), ['ici-premiere']);
    assert.ok(filterStations(STATIONS, '105,9').some((s) => s.id === 'wqxr'));
    assert.equal(filterStations(STATIONS, '').length, STATIONS.length);
});

test('titres ICY : on garde la musique, on écarte le bruit', () => {
    assert.equal(parseIcyMeta("StreamTitle='Mozart - Concerto n° 20';StreamUrl='';"), 'Mozart - Concerto n° 20');
    assert.equal(cleanIcyTitle('Delfonic - Get it Together', 'Radio Meuh'), 'Delfonic - Get it Together');
    assert.equal(cleanIcyTitle('3388 - 3388', 'Nostalgie'), null);
    assert.equal(cleanIcyTitle('BBC World Service Online', 'BBC World Service'), null);
    assert.equal(cleanIcyTitle('Classic21', 'Classic 21'), null);
    assert.equal(cleanIcyTitle('', 'X'), null);
});

test('Radio France : le morceau du niveau le plus fin, sinon l’émission', () => {
    const data = {
        levels: [{ items: ['a'], position: 0 }, { items: ['b', 'c'], position: 1 }],
        steps: { a: { title: 'Club Jazzafip', end: 2e9 }, b: { title: 'Old', end: 1 }, c: { title: 'So What', authors: 'Miles Davis', end: 2e9 } },
    };
    assert.equal(radioFranceTitle(data, 1e9), 'Miles Davis · So What');
    data.steps.c.end = 10;
    assert.equal(radioFranceTitle(data, 1e9), 'Club Jazzafip');
});

test('Radio Browser : flux réduit, format deviné', () => {
    const s = fromRadioBrowser({ stationuuid: 'u1', name: ' Radio X ', url_resolved: 'https://x.ca/live.m3u8', codec: 'AAC', hls: 0, countrycode: 'CA', state: 'Quebec' });
    assert.deepEqual(s, { id: 'rb:u1', name: 'Radio X', sub: 'Quebec, CA', region: 'monde', type: 'decouverte', url: 'https://x.ca/live.m3u8', fmt: 'hls', custom: true });
    assert.equal(fromRadioBrowser({ stationuuid: 'u2', url_resolved: 'ftp://nope' }), null);
});

test('radio ajoutée : vérifiée avant d’être gardée', () => {
    const ok = { id: 'rb:96062a7b-0601-11e8-ae97-52543be04c81', name: 'Radio X', sub: 'CA', url: 'https://x.ca/s.mp3', fmt: 'aac', region: 'qc', type: 'info' };
    assert.deepEqual(cleanCustom(ok), { id: ok.id, url: ok.url, custom: true, region: 'monde', type: 'decouverte', name: 'Radio X', sub: 'CA', fmt: 'aac' });
    assert.equal(cleanCustom({ ...ok, id: 'ici-premiere' }), null);
    assert.equal(cleanCustom({ ...ok, url: 'javascript:alert(1)' }), null);
    assert.equal(cleanCustom({ ...ok, url: 'http://192.168.0.17:5174/api' }), null);
    assert.equal(cleanCustom({ ...ok, url: 'http://homeassistant.local/x' }), null);
    assert.equal(cleanCustom({ ...ok, fmt: 'exe' }).fmt, 'mp3');
});
