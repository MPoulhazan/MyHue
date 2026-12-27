/**
 * Mode alarme / vacances, activé et coupé à la main (accueil, Telegram, voix).
 * Pas de géolocalisation : personne n'a besoin d'une appli sur son téléphone.
 *
 * Actif : une porte qui s'ouvre ou un mouvement → Telegram tout de suite, avec
 * « C'est nous » (coupe le mode) et « Tout allumer ». La lampe de l'entrée clignote en rouge.
 * Vacances en plus : simulation de présence le soir (salon dès la nuit tombée, cuisine au souper,
 * salle à manger un moment, tout éteint vers 23 h), à des heures qui changent chaque soir.
 * La maison vide (away.js) lance la simulation seule après 12 h de porte fermée, et arme
 * le mode vacances après 24 h ; ce mode-là se coupe tout seul quand un téléphone revient sur le Wi-Fi.
 *
 * « Vacances jusqu'au… » : début programmé (startAt, attend que la maison soit vide) et fin programmée
 * (until, Telegram avec « Prolonger »). Le mode vacances mis à la main se coupe aussi au retour d'un
 * téléphone, une fois la maison vue vide. Activé avec quelqu'un à la maison : 10 min pour sortir.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { dataFile } from './dataDir.js';
import { bus } from './events.js';
import * as sensorPause from './sensorPause.js';
import * as zigbeeService from './zigbeeService.js';
import * as sensorRegistry from './sensorRegistry.js';
import * as journal from './journal.js';
import * as notifier from './notifier.js';
import * as entranceLight from './entranceLight.js';
import * as presence from './presence.js';
import { hueClient, hueBaseUrl } from './hue.js';
import { planSimDay, roomsOnAt, fallbackSunset } from './awayLogic.js';

const FILE = dataFile('guard.json');
const TZ = process.env.TZ || 'America/Toronto';
const SENSOR_COOLDOWN_MS = 3 * 60_000; // une alerte par capteur toutes les 3 min au plus
const TICK_MS = 30_000;
const EXIT_DELAY_MS = 10 * 60_000; // activé avant de sortir : la porte qu'on ouvre en partant n'alerte pas
const EXTEND_MS = 2 * 3600_000;
const MAX_AHEAD_MS = 90 * 24 * 3600_000;
export const MODES = ['alarm', 'vacation'];
const LABEL = { alarm: 'Mode alarme', vacation: 'Mode vacances' };

const DEFAULTS = {
    mode: null, // null | 'alarm' | 'vacation'
    since: null,
    by: null,
    events: [], // [{ at, sensor, what }] pendant le mode en cours
    simulate: true, // vacances : simulation de présence le soir
    sim: { onFrom: '18:30', onTo: '19:30', offFrom: '22:45', offTo: '23:30' }, // ancien réglage, plus utilisé
    simDay: null, // { date, plan: { onAt, offAt, rooms }, applied: ['salon', …] }
    autoSim: false, // simulation lancée par la maison vide (12 h), sans alarme
    auto: false, // mode armé par la maison vide (24 h) : se coupe au retour d'un téléphone
    until: null, // fin programmée du mode en cours
    exitUntil: null, // pas d'alerte avant cette heure (le temps de sortir)
    sawEmpty: false, // maison vue vide depuis l'activation : le prochain téléphone est un retour
    planned: null, // { mode, at, until, by, waiting } : activation programmée
    holdAuto: false, // fin programmée passée : pas de réarmement automatique avant un retour
};

let config = { ...DEFAULTS };
try {
    if (existsSync(FILE)) config = { ...DEFAULTS, ...JSON.parse(readFileSync(FILE, 'utf8')) };
} catch (err) {
    console.error('❌ guard.json illisible, réglages par défaut:', err.message);
}
const save = () => {
    try {
        writeFileSync(FILE, JSON.stringify(config, null, 2), 'utf8');
    } catch (err) {
        console.error('❌ Sauvegarde du mode alarme impossible:', err.message);
    }
};

// --- Décisions (testées dans guard.test.js) ---

const norm = (t) =>
    String(t || '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase();

/**
 * Comprend « active le mode vacances », « coupe l'alarme », « on est rentrés »,
 * « le mode alarme est activé ? ». Renvoie { action: 'on', mode } | { action: 'off' } | { action: 'status' } | null.
 */
export const parseGuardCommand = (text) => {
    const t = norm(text);
    if (/\b(on est|je suis|nous sommes) (rentre|rentres|rentree|rentrees|de retour)\b/.test(t)) return { action: 'off' };
    // « On part en week-end », « on part au chalet » : le mode vacances tout de suite, sans attendre 12 h
    if (/\b(on part|on s.en va|nous partons|partons)\b.*\b(week-?end|chalet)\b/.test(t)) return { action: 'on', mode: 'vacation' };
    const vacation = /\b(mode|en) vacances?\b/.test(t);
    const alarm = /\b(alarme|surveillance)\b/.test(t);
    if (!vacation && !alarm) return null;
    // L'alarme fuite d'eau a son propre vocabulaire : on ne la confond pas
    if (/\b(fuite|eau|feu|fumee)\b/.test(t)) return null;
    if (/\?\s*$/.test(t.trim()) || /\b(est[- ]ce|est[- ]il|est[- ]elle|c.est quoi|ou en est)\b/.test(t)) return { action: 'status' };
    if (/\b(desactive[rsz]?|arrete[rsz]?|coupe[rsz]?|enleve[rsz]?|eteins?|stop|fin|sors?|quitte[rsz]?)\b/.test(t)) return { action: 'off' };
    if (/\b(active[rsz]?|mets?|lance[rsz]?|allume[rsz]?|passe[rsz]?|pars|part|partons|mode)\b/.test(t)) return { action: 'on', mode: vacation ? 'vacation' : 'alarm' };
    return null;
};

export const toMin = (hhmm) => {
    const [h, m] = String(hhmm).split(':').map(Number);
    return h * 60 + (m || 0);
};

/** Heure au hasard dans une plage, en minutes depuis minuit (rand ∈ [0, 1)). */
export const pickMinute = (from, to, rand = Math.random()) => {
    const a = toMin(from);
    const b = toMin(to);
    return a + Math.floor(rand * Math.max(1, b - a));
};

/** Date reçue de l'écran ou de l'API (ms ou ISO) → ms, ou null. Refuse le passé et l'illisible. */
export const parseWhen = (value, now = Date.now()) => {
    if (value === null || value === '') return null;
    const ts = typeof value === 'number' ? value : Date.parse(value);
    if (!Number.isFinite(ts)) throw new Error('Date illisible');
    if (ts <= now) throw new Error('Cette date est déjà passée');
    if (ts > now + MAX_AHEAD_MS) throw new Error('Date trop lointaine (90 jours au plus)');
    return ts;
};

/**
 * Que faire maintenant ? 'expire' (fin programmée), 'return' (un téléphone est revenu),
 * 'empty' (maison vue vide pour la première fois), 'start' / 'wait' (activation programmée,
 * qui attend que la maison soit vide), 'drop' (activation dont la fin est déjà passée), ou null.
 * anyoneHome : true, false, ou null si on ne sait pas.
 */
export const guardStep = ({ mode, auto, until, sawEmpty, planned }, anyoneHome, now) => {
    if (mode) {
        if (until && now >= until) return 'expire';
        if (anyoneHome === true && (auto || (mode === 'vacation' && sawEmpty))) return 'return';
        if (anyoneHome === false && !sawEmpty) return 'empty';
        return null;
    }
    if (!planned || now < planned.at) return null;
    if (planned.until && now >= planned.until) return 'drop';
    if (anyoneHome === true) return planned.waiting ? null : 'wait';
    return 'start';
};

/** « mardi 29 décembre à 17 h 00 » */
export const whenText = (ts) => {
    const d = new Date(ts).toLocaleDateString('fr-CA', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
    return `${d} à ${hm(localParts(ts).min)}`;
};

const localParts = (ts) => {
    const d = new Date(ts);
    const date = d.toLocaleDateString('en-CA', { timeZone: TZ });
    const [h, m] = d.toLocaleTimeString('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number);
    return { date, min: h * 60 + m };
};
const hm = (min) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;

/** Phrase de statut pour la voix et Telegram. */
export const guardSpeech = (view) => {
    if (!view.mode && view.planned) return `${LABEL[view.planned.mode]} programmé pour ${whenText(view.planned.at)}.`;
    if (!view.mode) return 'Le mode alarme et le mode vacances sont désactivés.';
    const n = view.events.length;
    const alerts = n ? ` ${n} alerte${n > 1 ? 's' : ''} depuis.` : ' Rien à signaler depuis.';
    return `${LABEL[view.mode]} activé${view.until ? ` jusqu’au ${whenText(view.until)}` : ''}.${alerts}`;
};

// --- Mode ---

export const getView = () => ({
    mode: config.mode,
    since: config.since,
    by: config.by,
    events: config.events.slice(-8).reverse(),
    simulate: config.simulate,
    sim: config.sim,
    auto: config.auto,
    autoSim: config.autoSim,
    until: config.until,
    exitUntil: config.exitUntil && config.exitUntil > Date.now() ? config.exitUntil : null,
    planned: config.planned && { mode: config.planned.mode, at: config.planned.at, until: config.planned.until },
    pausedSensors: sensorPause.list(), // capteurs qui ne déclencheront pas d'alerte
    simToday: simActive() && config.simDay?.plan
        ? { onAt: config.simDay.plan.onAt, offAt: config.simDay.plan.offAt, lit: config.simDay.applied.length > 0, rooms: config.simDay.plan.rooms }
        : null,
});

function simActive() {
    return (config.mode === 'vacation' && config.simulate) || config.autoSim;
}

export const setMode = async (mode, by = 'écran', { auto = false, silent = true, until, notify = true } = {}) => {
    if (mode !== null && !MODES.includes(mode)) throw new Error('Mode inconnu (alarm, vacation ou null)');
    const before = config.mode;
    // Activé avant l'heure prévue (Telegram, voix) : la fin programmée reste valable
    const inherited = config.planned?.mode === mode && config.planned.until > Date.now() ? config.planned.until : undefined;
    const end = until === undefined ? inherited : parseWhen(until);
    config.planned = null; // un choix à la main (ou l'activation elle-même) remplace ce qui était programmé
    if (before === mode) {
        if (mode && end !== undefined) config.until = end;
        save();
        return getView();
    }
    const anyoneHome = presence.anyoneHome();
    config.until = mode ? (end ?? null) : null;
    config.exitUntil = mode && !auto && anyoneHome !== false ? Date.now() + EXIT_DELAY_MS : null;
    config.sawEmpty = Boolean(mode) && anyoneHome === false;
    if (mode) config.holdAuto = false;
    config.mode = mode;
    config.since = mode ? Date.now() : null;
    config.by = mode ? by : null;
    config.auto = Boolean(mode && auto);
    config.events = mode ? (before ? config.events : []) : [];
    // Le plan du soir reste le même : pas de lampes qui sautent quand la simulation change de main.
    // Simulation finie : on oublie ce qu'elle avait allumé, sans rien éteindre devant nous.
    if (config.simDay && !simActive()) config.simDay.applied = [];
    save();
    const paused = mode ? sensorPause.list() : [];
    const warn = paused.length ? ` ⚠️ En pause, non surveillé : ${paused.map((p) => p.name).join(', ')}.` : '';
    const end2 = config.until ? ` Il se coupe ${whenText(config.until)}${mode === 'vacation' ? ', ou dès qu’un téléphone revient' : ''}.` : '';
    const text = mode ? `🛡️ ${LABEL[mode]} activé (${by}).${end2}${warn}` : `🏠 ${LABEL[before]} désactivé (${by}).`;
    journal.log({ kind: 'system', title: text, data: { mode, by } });
    if (notify) notifier.notify({ text, silent, source: 'Mode garde' }).catch(() => {});
    if (mode === 'vacation') tick();
    return getView();
};

/** Maison vide depuis 12 h : simulation sans alarme (away.js). Coupée au retour, sans rien éteindre. */
export const setAutoSim = (on) => {
    if (config.autoSim === Boolean(on)) return;
    config.autoSim = Boolean(on);
    if (config.simDay && !simActive()) config.simDay.applied = [];
    save();
    if (on) tick();
};

/** Programme l'activation : tenue par le serveur, donc aussi quand plus personne n'est là pour le faire. */
export const plan = (mode, { at, until = null, by = 'écran' }) => {
    if (!MODES.includes(mode)) throw new Error('Mode inconnu (alarm ou vacation)');
    if (config.mode) throw new Error('Un mode est déjà actif');
    const start = parseWhen(at);
    if (!start) throw new Error('Heure de début manquante');
    const end = parseWhen(until);
    if (end && end <= start) throw new Error('La fin doit être après le début');
    config.planned = { mode, at: start, until: end, by, waiting: false };
    save();
    const text = `🗓️ ${LABEL[mode]} programmé : ${whenText(start)}${end ? `, jusqu’au ${whenText(end)}` : ''}.`;
    journal.log({ kind: 'system', title: text, data: { mode, by } });
    notifier.notify({ text, silent: true, source: 'Mode garde' }).catch(() => {});
    return getView();
};

/** Fin programmée passée et personne n'est encore rentré : l'absence de 24 h ne réarme pas. */
export const autoArmHeld = () => config.holdAuto;

const extend = async () => {
    // Quelqu'un est rentré entre-temps : prolonger ferait sonner l'alarme sur lui
    if (presence.anyoneHome() === true) return 'Quelqu’un est à la maison : l’alarme reste coupée.';
    const until = Date.now() + EXTEND_MS;
    await setMode('vacation', 'prolongé', { until, notify: false });
    return `OK, mode vacances jusqu’au ${whenText(until)}.`;
};

const expire = async () => {
    const mode = config.mode;
    await setMode(null, 'fin programmée', { notify: false });
    config.holdAuto = presence.anyoneHome() !== true;
    save();
    await notifier.notify({
        text: `🏠 ${LABEL[mode]} coupé : c’est l’heure de fin prévue. Si le retour est retardé, prolonge.`,
        source: 'Mode garde',
        buttons: mode === 'vacation' ? [{ label: '⏱️ Prolonger de 2 h', run: extend }] : [],
    });
};

/** Début et fin programmés, retour d'un téléphone. */
const watch = async () => {
    const anyoneHome = presence.anyoneHome();
    if (config.holdAuto && anyoneHome === true) {
        config.holdAuto = false;
        save();
    }
    const step = guardStep(config, anyoneHome, Date.now());
    if (step === 'expire') await expire();
    else if (step === 'return') await setMode(null, 'retour, téléphone sur le Wi-Fi', { silent: false });
    else if (step === 'empty') {
        config.sawEmpty = true;
        save();
    } else if (step === 'start') {
        const { mode, until } = config.planned;
        await setMode(mode, 'programmé', { until, silent: false });
    } else if (step === 'wait') {
        config.planned.waiting = true;
        save();
        await notifier.notify({ text: `🗓️ ${LABEL[config.planned.mode]} : quelqu’un est encore à la maison, il s’activera dès qu’elle sera vide.`, source: 'Mode garde' });
    } else if (step === 'drop') {
        config.planned = null;
        save();
    }
};
const runWatch = () => watch().catch((err) => console.warn('⚠️  Mode garde programmé:', err.message));

export const update = (patch = {}) => {
    if (patch.until !== undefined && config.mode) config.until = parseWhen(patch.until);
    if (patch.planned === null) config.planned = null;
    if (patch.simulate !== undefined) config.simulate = Boolean(patch.simulate);
    const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (patch.sim) {
        for (const k of ['onFrom', 'onTo', 'offFrom', 'offTo']) {
            if (patch.sim[k] === undefined) continue;
            if (!HHMM.test(patch.sim[k])) throw new Error(`${k} : format HH:MM`);
            config.sim[k] = patch.sim[k];
        }
        config.simDay = null;
    }
    save();
    return getView();
};

// --- Alertes ---

const lastAlert = new Map(); // did → ts

const allLightsOn = async () => {
    const { executeActions } = await import('./actions.js');
    await executeActions([{ type: 'toggle_all', on: true }], 'mode alarme');
    return 'Toutes les lumières sont allumées.';
};

const alert = async (entry, what) => {
    if (!config.mode) return;
    const now = Date.now();
    if (config.exitUntil && now < config.exitUntil) return; // on est en train de sortir
    if (now - (lastAlert.get(entry.ieee) || 0) < SENSOR_COOLDOWN_MS) return;
    lastAlert.set(entry.ieee, now);
    config.events.push({ at: now, sensor: entry.name, what });
    config.events = config.events.slice(-50);
    save();
    const { min } = localParts(now);
    const text = `🚨 ${LABEL[config.mode]} : ${what === 'open' ? `${entry.name} vient de s’ouvrir` : `mouvement, ${entry.name}`} (${hm(min)}).`;
    journal.log({ kind: 'automation', title: text, data: { did: entry.ieee, level: 'alert' } });
    // La caméra du salon envoie ses photos et son clip (cameraWatch.js)
    bus.emit('guard-alert', { mode: config.mode, sensor: entry.name, what, text });
    await notifier.notify({
        text,
        builtin: 'guard',
        level: 'urgent',
        detail: text.replace(/^\S+\s/, ''),
        buttons: [
            { label: '🏠 C’est nous', run: async () => (await setMode(null, 'Telegram'), 'OK, mode coupé. Bon retour !') },
            { label: '💡 Tout allumer', run: allLightsOn },
        ],
    });
};

// --- Simulation de présence (vacances) ---

// Une Room Hue par pièce simulée ; blanc chaud, intensité moyenne (≈ 15-25 W en tout)
const ROOMS = {
    salon: { pattern: /salon/i, label: 'salon', state: { bri: 120, ct: 420 } },
    cuisine: { pattern: /cuisine/i, label: 'cuisine', state: { bri: 160, ct: 400 } },
    salle: { pattern: /salle/i, label: 'salle à manger', state: { bri: 110, ct: 430 } },
};

const setRoom = async (room, on) => {
    if (!hueBaseUrl) return;
    const { data: groups } = await hueClient.get('/groups');
    const id = Object.entries(groups).find(([, g]) => g.type === 'Room' && ROOMS[room].pattern.test(g.name))?.[0];
    if (!id) return;
    await hueClient.put(`/groups/${id}/action`, on ? { on: true, ...ROOMS[room].state, transitiontime: 50 } : { on: false, transitiontime: 50 });
};

// Coucher du soleil du jour (Open-Meteo), en minutes locales ; à défaut, une moyenne du mois
const sunsetOf = async (date) => {
    try {
        const { getForecast } = await import('./weather.js');
        const { days } = await getForecast();
        const d = days.find((x) => localParts(x.sunset).date === date);
        if (d) return localParts(d.sunset).min;
    } catch { /* météo injoignable */ }
    return fallbackSunset(Number(date.slice(5, 7)) - 1);
};

let ticking = false;
async function tick() {
    if (ticking || !simActive()) return;
    ticking = true;
    try {
        const { date, min } = localParts(Date.now());
        if (config.simDay?.date !== date || !config.simDay.plan) {
            config.simDay = { date, plan: planSimDay(await sunsetOf(date)), applied: [] };
            save();
        }
        const d = config.simDay;
        const want = roomsOnAt(d.plan, min);
        for (const room of want.filter((r) => !d.applied.includes(r))) {
            await setRoom(room, true);
            d.applied.push(room);
            save();
            journal.log({ kind: 'system', title: `Simulation de présence : ${ROOMS[room].label} allumé`, data: {} });
        }
        for (const room of d.applied.filter((r) => !want.includes(r))) {
            await setRoom(room, false);
            d.applied = d.applied.filter((r) => r !== room);
            save();
            journal.log({ kind: 'system', title: `Simulation de présence : ${ROOMS[room].label} éteint`, data: {} });
        }
    } catch (err) {
        console.warn('⚠️  Simulation de présence:', err.message);
    } finally {
        ticking = false;
    }
}

// --- Démarrage ---

export const start = () => {
    entranceLight.setAlarmCheck(() => Boolean(config.mode));
    bus.on('sensor', ({ sensor, prop, value }) => {
        if (prop !== 'isOpen' || value !== true || sensor.type !== 'door') return;
        const entry = sensorRegistry.find(sensor.did);
        if (entry) alert(entry, 'open');
    });
    zigbeeService.emitter.on('update', (name) => {
        const device = zigbeeService.getDevice(name);
        if (device?.state?.occupancy !== true || Date.now() - (device.lastSeen || 0) > 5000) return;
        const entry = sensorRegistry.find(device.ieeeAddr);
        if (entry?.type === 'motion' && !sensorPause.isPaused(entry.ieee)) alert(entry, 'motion');
    });
    setInterval(tick, TICK_MS).unref?.();
    setInterval(runWatch, TICK_MS).unref?.();
    bus.on('presence', runWatch);
    console.log(`🛡️  Mode alarme/vacances : ${config.mode ? LABEL[config.mode] : 'désactivé'}`);
};
