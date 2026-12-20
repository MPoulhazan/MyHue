import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clock, wetKind, amountText, headline, soonFrom, hoursFrom, markersFrom, daysFrom, buildTimeline, departBrief } from './weatherTimelineLogic.js';

const H = 3600_000;
const OFF = -5 * 3600; // Montréal en hiver
const MIDNIGHT = Date.parse('2026-12-21T05:00:00Z'); // lundi 21 décembre, 0 h à Montréal
const at = (h, m = 0) => MIDNIGHT + h * H + m * 60_000;
const dry = (h, temp = -3) => ({ ts: at(h), temp, precip: 0, snow: 0, rainProb: 10, code: 3 });
const snowy = (h, cm = 1) => ({ ts: at(h), temp: -4, precip: cm, snow: cm, rainProb: 90, code: 73 });
const day = (offset, extra = {}) => ({
    ts: MIDNIGHT + offset * 24 * H, sunrise: MIDNIGHT + offset * 24 * H + 7.5 * H, sunset: MIDNIGHT + offset * 24 * H + 16.3 * H,
    code: 3, min: -9.4, max: -1.6, rainProb: 20, precip: 0, snow: 0, gust: 30, ...extra,
});

test('clock : heure locale avec ou sans minutes', () => {
    assert.equal(clock(at(15), OFF), '15 h');
    assert.equal(clock(at(7, 42), OFF), '7 h 42');
});

test('wetKind : sec, pluie, neige, verglas', () => {
    assert.equal(wetKind(dry(8)), null);
    assert.equal(wetKind(snowy(8)), 'snow');
    assert.equal(wetKind({ temp: 4, precip: 1.2, snow: 0, code: 61 }), 'rain');
    assert.equal(wetKind({ temp: -1, precip: 0.8, snow: 0, code: 61 }), 'ice');
    assert.equal(wetKind({ temp: 2, precip: 0, snow: 0, code: 66 , rainProb: 80 }), 'ice');
    // probabilité forte mais code « nuageux » : sec
    assert.equal(wetKind({ temp: 2, precip: 0, snow: 0, code: 3, rainProb: 80 }), null);
});

test('amountText : fourchette en cm, mm, petites quantités', () => {
    assert.equal(amountText('snow', [{ snow: 1.2 }, { snow: 1.6 }]), '2 à 4 cm');
    assert.equal(amountText('snow', [{ snow: 0.2 }]), 'quelques flocons');
    assert.equal(amountText('snow', [{ snow: 0.7 }]), 'moins de 1 cm');
    assert.equal(amountText('rain', [{ precip: 2.4 }, { precip: 1.1 }]), '4 mm');
    assert.equal(amountText('rain', [{ precip: 0.4 }]), 'faible');
});

test('headline : sec toute la journée, puis neige plus tard, neige en cours', () => {
    const now = at(7, 42);
    const allDry = Array.from({ length: 24 }, (_, i) => dry(7 + i, i === 6 ? -1.4 : -5));
    assert.deepEqual(headline(allDry, now, OFF), { text: 'Sec toute la journée, max −1°', tone: 'dry' });

    const later = [...Array.from({ length: 8 }, (_, i) => dry(7 + i)), snowy(15, 1.2), snowy(16, 1.6), snowy(17, 0.4), ...Array.from({ length: 10 }, (_, i) => dry(18 + i))];
    assert.deepEqual(headline(later, now, OFF), { text: 'Sec jusqu’à 15 h, puis neige jusqu’à 18 h : 2 à 4 cm', tone: 'snow' });

    const nowSnow = [snowy(7, 0.5), snowy(8, 0.5), ...Array.from({ length: 20 }, (_, i) => dry(9 + i))];
    assert.equal(headline(nowSnow, now, OFF).text, 'Neige : moins de 2 cm jusqu’à 9 h, max −3°');

    const farSnow = [...Array.from({ length: 14 }, (_, i) => dry(7 + i)), snowy(21)];
    assert.equal(headline(farSnow, now, OFF).text, 'Sec pour 12 h, neige vers 21 h, max −3°');

    // Neige du modèle mais 5 % de probabilité : pas annoncée comme certaine
    const unlikely = [...Array.from({ length: 6 }, (_, i) => dry(7 + i)), { ...snowy(13, 0.4), rainProb: 5 }, ...Array.from({ length: 10 }, (_, i) => dry(14 + i))];
    assert.equal(headline(unlikely, now, OFF).text, 'Sec toute la journée, faible risque de neige vers 13 h, max −3°');
    assert.equal(clock(at(24), OFF), 'minuit');

    const evening = Array.from({ length: 24 }, (_, i) => dry(20 + i, -8 - (i % 3)));
    assert.equal(headline(evening, at(20, 15), OFF).text, 'Sec jusqu’à demain, jusqu’à −10° cette nuit');
    assert.equal(headline([], now, OFF).text, 'Prévision indisponible');
});

test('soonFrom : 2 h au quart d’heure', () => {
    const now = at(7, 42);
    const q = (min, precip, snow = 0) => ({ ts: at(7, 30) + min * 60_000, precip, snow, prob: 50, code: snow ? 73 : 61 });
    const dryQ = Array.from({ length: 10 }, (_, i) => q(i * 15, 0));
    const s = soonFrom(dryQ, now, OFF);
    assert.equal(s.text, 'Sec pour les 2 prochaines heures');
    assert.equal(s.quarters.length, 9); // 7 h 30 en cours → 9 h 15
    assert.equal(soonFrom([q(0, 0), q(15, 0), q(30, 0.3), q(45, 0.4)], now, OFF).text, 'Pluie dans 20 min');
    assert.equal(soonFrom([q(0, 0.2, 0.2), q(15, 0.2, 0.2), q(30, 0)], now, OFF).text, 'Neige en ce moment, fin vers 8 h');
    assert.equal(soonFrom([], now, OFF).text, null);
});

test('hoursFrom : l’heure en cours d’abord, jour et nuit', () => {
    const hours = Array.from({ length: 30 }, (_, i) => dry(i));
    const out = hoursFrom(hours, [day(0)], at(7, 42), OFF, 12);
    assert.equal(out.length, 12);
    assert.equal(out[0].hour, 7);
    assert.equal(out[0].isDay, true); // 7 h 30 : levé à 7 h 30
    assert.equal(out[10].hour, 17);
    assert.equal(out[10].isDay, false);
});

test('markersFrom : départ et retour en semaine seulement, lever et coucher', () => {
    const m = markersFrom({ from: at(7), to: at(33), days: [day(0), day(1)], outings: [8, 17], offsetSec: OFF });
    assert.deepEqual(m.map((x) => x.kind), ['sunrise', 'depart', 'sunset', 'retour', 'sunrise', 'depart']);
    assert.equal(m.find((x) => x.kind === 'sunset').label, 'Coucher 16 h 18');
    // Samedi 26 : pas de départ
    const sat = MIDNIGHT + 5 * 24 * H;
    const w = markersFrom({ from: sat, to: sat + 24 * H, days: [], outings: [8, 17], offsetSec: OFF });
    assert.deepEqual(w, []);
});

test('daysFrom : 7 jours à partir d’aujourd’hui, week-end repéré', () => {
    const days = Array.from({ length: 9 }, (_, i) => day(i - 1)); // la veille en tête
    const out = daysFrom(days, at(7, 42), OFF);
    assert.equal(out.length, 7);
    assert.deepEqual(out.map((d) => d.label), ['Aujourd’hui', 'Demain', 'Mer 23', 'Jeu 24', 'Ven 25', 'Sam 26', 'Dim 27']);
    assert.deepEqual(out.map((d) => d.weekend), [false, false, false, false, false, true, true]);
    assert.equal(out[0].min, -9);
    assert.equal(out[0].max, -2);
});

test('buildTimeline : assemble tout, température partagée', () => {
    const forecast = {
        offsetSec: OFF,
        current: { temperature_2m: -3.1, apparent_temperature: -8, weather_code: 3, is_day: 1, wind_speed_10m: 12, wind_gusts_10m: 30 },
        hours: Array.from({ length: 48 }, (_, i) => dry(i)),
        quarters: [],
        days: Array.from({ length: 9 }, (_, i) => day(i - 1)),
    };
    const t = buildTimeline({ forecast, current: { temperature: -2.2, source: 'balcon' }, outings: [8, 17], now: at(7, 42) });
    assert.equal(t.now.temp, -2.2);
    assert.equal(t.now.source, 'balcon');
    assert.equal(t.hours.length, 24);
    assert.equal(t.days.length, 7);
    assert.equal(t.headline.tone, 'dry');
    assert.ok(t.markers.some((m) => m.kind === 'retour'));
});

test('departBrief : sec le matin, neige au retour, tenue réunie', () => {
    const hours = [];
    for (let h = 0; h < 24; h++) hours.push(h >= 16 && h <= 19 ? snowy(h, 0.8) : { ...dry(h, -6), feels: -11, wind: 15 });
    const outfits = [
        { day: 'today', moment: 'out', items: ['Manteau d’hiver', 'Tuque', 'Gants'], tip: null },
        { day: 'today', moment: 'back', items: ['Manteau d’hiver', 'Bottes d’hiver'], tip: 'Neige au retour.' },
        { day: 'tomorrow', moment: 'out', items: ['Parapluie'] },
    ];
    const b = departBrief({ forecast: { offsetSec: OFF, hours }, outfits, outings: [8, 17], now: at(7, 42) });
    assert.equal(b.aller.label, 'Aller · 8 H');
    assert.equal(b.aller.word, 'sec');
    assert.equal(b.aller.detail, 'ressenti -11° · vent 15');
    assert.equal(b.retour.word, 'neige 90 %');
    assert.equal(b.retour.detail, '1 à 4 cm d’ici 20 h');
    assert.equal(b.tag, 'Neige au retour');
    assert.equal(b.tone, 'warn');
    assert.deepEqual(b.items, ['Manteau d’hiver', 'Tuque', 'Gants', 'Bottes d’hiver']);
    assert.equal(b.tip, 'Neige au retour.');
    assert.equal(b.until, at(9));
});

test('departBrief : rien le week-end ni après le retour', () => {
    const hours = Array.from({ length: 24 }, (_, h) => dry(h));
    assert.equal(departBrief({ forecast: { offsetSec: OFF, hours }, now: at(7) - 2 * 24 * H }), null);
    assert.equal(departBrief({ forecast: { offsetSec: OFF, hours }, now: at(18, 30) }), null);
    assert.equal(departBrief({ forecast: { offsetSec: OFF, hours }, now: at(7) }).tag, 'Sec aller-retour');
});
