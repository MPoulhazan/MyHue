/**
 * Briefing du matin, dit sur une enceinte Cast par la synthèse vocale de Home Assistant.
 * Météo, tenue pour l'aller et le retour, tempête à venir, pointe Flex D du jour.
 *
 * Heure : celle de la prochaine alarme du téléphone (capteur *_next_alarm de HA Companion)
 * + quelques minutes quand il existe, sinon une heure fixe les jours choisis.
 * Rien si personne n'est à la maison.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { dataFile } from './dataDir.js';
import * as haService from './haService.js';
import { ttsEngine, ttsLanguage } from './tts.js';
import * as journal from './journal.js';
import * as builtins from './builtins.js';
// Chargé à la demande : le lecteur démarre la découverte Cast, inutile dans les tests
const music = () => import('./musicPlayer.js');
import * as presence from './presence.js';
import * as flexd from './flexd.js';
import { getWeatherDetails } from './weather.js';
import { getSky, skyBriefingLine } from './astro.js';
import * as mailbox from './mailbox.js';
import * as city from './city.js';

const FILE = dataFile('briefing.json');
const TZ = process.env.TZ || 'America/Toronto';
const TICK_MS = 60_000;
// Au-delà, un briefing manqué (serveur arrêté) n'est plus joué
const LATE_LIMIT_MIN = 30;

const DEFAULTS = {
    enabled: true,
    time: '07:00',
    days: [1, 2, 3, 4, 5], // 0 = dimanche
    useAlarm: true, // suit l'alarme du téléphone si HA Companion la fournit
    alarmDelayMin: 5,
    speaker: 'media_player.salon',
    volume: null, // 0-100, null = ne pas toucher
    lastPlayedDay: null,
};

let config = { ...DEFAULTS };
try {
    if (existsSync(FILE)) config = { ...DEFAULTS, ...JSON.parse(readFileSync(FILE, 'utf8')) };
} catch (err) {
    console.error('❌ briefing.json illisible, réglages par défaut:', err.message);
}
const save = () => {
    try {
        writeFileSync(FILE, JSON.stringify(config, null, 2), 'utf8');
    } catch (err) {
        console.error('❌ Sauvegarde du briefing impossible:', err.message);
    }
};

// --- Heures locales ---

const localParts = (ts = Date.now()) => {
    const f = new Intl.DateTimeFormat('fr-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
    const p = Object.fromEntries(f.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
    const weekday = new Date(`${p.year}-${p.month}-${p.day}T12:00:00Z`).getUTCDay();
    return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), weekday };
};
const toMin = (hhmm) => {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
};
const sayHour = (ts) => {
    const [h, m] = new Date(ts).toLocaleTimeString('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).split(':');
    return `${Number(h)} heures${m !== '00' ? ` ${Number(m)}` : ''}`;
};

// --- Texte (testé dans briefing.test.js) ---

const join = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`);
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const things = (items) => join(items.map(lower));
// « moins 2 » plutôt que « -2 », que la synthèse vocale lit mal
const deg = (n) => (Math.round(n) < 0 ? `moins ${-Math.round(n)}` : String(Math.round(n)));

/**
 * Compose le briefing à partir de /api/weather/details et de l'état Flex D.
 * @param {object} w   getWeatherDetails()
 * @param {object} [flex]  flexd.getStatus()
 * @param {string} today  jour local AAAA-MM-JJ (pour la pointe du jour)
 * @param {string[]} [extras]  phrases ajoutées avant la fin (le ciel du soir, par exemple)
 */
export const composeBriefing = (w, flex, today, dayOf = (ts) => localParts(ts).day, extras = []) => {
    const parts = [];
    const c = w.current;
    parts.push(`Bonjour ! Il fait ${deg(c.temp)} degrés dehors, ressenti ${deg(c.feels)}.`);

    const out = w.outfits.find((o) => o.day === 'today' && o.moment === 'out');
    const back = w.outfits.find((o) => o.day === 'today' && o.moment === 'back');
    if (out && !out.past) {
        parts.push(`Pour sortir à ${out.hour} heures : ${things(out.items)}.`);
    }
    if (back && !back.past) {
        const rain = back.rainProb >= 50 ? `, pluie probable à ${back.rainProb} pour cent` : '';
        const changed = !out || out.past || out.items.join() !== back.items.join();
        parts.push(`Au retour, vers ${back.hour} heures, ressenti ${deg(back.feels)} degrés${rain}${changed ? ` : ${things(back.items)}` : ''}.`);
        if (back.tip && back.gust >= 50) parts.push(back.tip);
    }

    const s = w.storm;
    if (s && (s.level === 'likely' || s.level === 'storm')) {
        const when = s.window ? `${dayOf(s.window.from) === today ? "aujourd'hui" : 'demain'} de ${sayHour(s.window.from)} à ${sayHour(s.window.to)}` : 'dans les 48 heures';
        parts.push(`Attention, tempête probable ${when}, avec des rafales jusqu'à ${s.maxGust} kilomètres heure.`);
    } else if (s && s.level === 'watch') {
        parts.push(`Le temps se dégrade, rafales jusqu'à ${s.maxGust} kilomètres heure.`);
    }

    const peaks = (flex?.enabled ? flex.upcoming : []).filter((e) => !e.skipped && dayOf(e.start) === today);
    for (const e of peaks) {
        parts.push(`Pointe Flex D aujourd'hui de ${sayHour(e.start)} à ${sayHour(e.end)} : évite la sécheuse, le lave-vaisselle et le four.`);
    }

    parts.push(...extras.filter(Boolean));
    parts.push('Bonne journée !');
    return parts.join(' ');
};

// --- Home Assistant : enceintes, alarme, synthèse vocale ---


/** Enceintes connues de HA. */
export const getSpeakers = async () => {
    const players = await haService.getStates('media_player');
    return players.map((p) => ({ id: p.entity_id, name: p.attributes.friendly_name || p.entity_id, available: p.state !== 'unavailable' }));
};

/** Prochaine alarme du téléphone (HA Companion : sensor.*_next_alarm), en ms epoch. */
const nextAlarm = async () => {
    try {
        const sensors = await haService.getStates('sensor');
        const alarm = sensors.find((s) => s.entity_id.endsWith('_next_alarm') && !['unknown', 'unavailable', ''].includes(s.state));
        const ts = alarm ? Date.parse(alarm.state) : NaN;
        return Number.isFinite(ts) ? ts : null;
    } catch {
        return null;
    }
};

// Durée d'une phrase dite, à la louche (la synthèse met un moment à démarrer)
const speechMs = (message) => Math.max(4000, 2500 + message.length * 75);

/**
 * Annonce sur plusieurs enceintes (alarme) : volume monté le temps du message, puis remis.
 * Si la musique de MyHue jouait sur l'enceinte, elle repart après la phrase, là où elle en était.
 * @param {string[]} speakers entités media_player
 * @param opts.volume 0-1, ou null pour garder celui de l'enceinte
 */
export const announce = async (speakers, message, { volume = 0.7, holdMs = 20_000, builtin = null, detail = '' } = {}) => {
    if (builtin && !builtins.allows(builtin, 'voice')) return false;
    const engine = await ttsEngine();
    const players = (await haService.getStates('media_player')).filter((p) => speakers.includes(p.entity_id));
    const names = players.flatMap((p) => [p.attributes.friendly_name, p.entity_id.replace('media_player.', '')]).filter(Boolean);
    const ours = (await music()).liveOn(names); // musique lancée par MyHue : on saura la relancer
    const busy = Boolean(ours) || players.some((p) => p.state === 'playing');
    if (busy && builtin && builtins.quietWithMusic(builtin)) {
        journal.log({ kind: 'system', title: `« ${builtins.nameOf(builtin)} » pas dit : de la musique jouait`, data: { builtin } });
        return false;
    }
    if (volume != null) for (const p of players) {
        await haService.callService('media_player', 'volume_set', { entity_id: p.entity_id, volume_level: volume }).catch(() => {});
    }
    await haService.callService('tts', 'speak', {
        entity_id: engine,
        media_player_entity_id: speakers,
        message,
        language: ttsLanguage(engine),
        cache: false,
    });
    if (builtin) builtins.ran(builtin, 'voice', detail || message, busy ? { music: ours ? 'resumed' : 'cut' } : {});
    const restoreVolume = () => {
        if (volume == null) return;
        for (const p of players) {
            if (p.attributes.volume_level == null) continue;
            haService.callService('media_player', 'volume_set', { entity_id: p.entity_id, volume_level: p.attributes.volume_level }).catch(() => {});
        }
    };
    if (!ours) {
        setTimeout(restoreVolume, Math.max(holdMs, speechMs(message)));
        return true;
    }
    resumeAfter(ours, message, speakers, restoreVolume).catch((err) => console.warn('⚠️  Annonce, reprise de la musique:', err.message));
    return true;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Attend la fin de la phrase, remet le volume, puis relance la musique au même titre (ou la même radio). */
const resumeAfter = async (ours, message, speakers, restoreVolume) => {
    await sleep(speechMs(message));
    // Un long texte (le briefing) peut déborder davantage de l'estimation
    const extra = 20 + Math.round(message.length / 20);
    for (let i = 0; i < extra; i++) {
        const states = await haService.getStates('media_player').catch(() => []);
        if (!states.some((p) => speakers.includes(p.entity_id) && p.state === 'playing')) break;
        await sleep(1000);
    }
    restoreVolume();
    await sleep(800);
    // Quelqu'un a lancé autre chose pendant la phrase : on n'y touche pas
    if ((await music()).startedSince(ours)) return;
    await (await music()).play({ deviceId: ours.deviceId, kind: 'resume', position: ours.position });
    journal.log({ kind: 'system', title: `Musique relancée sur ${ours.name} après une annonce`, data: { deviceId: ours.deviceId } });
};

// Phrases ajoutées par d'autres modules (« Ma journée » : l'agenda du matin)
const extraLines = [];
export const addExtra = (fn) => extraLines.push(fn);

/** @param personal false = sans les phrases des autres modules (le briefing personnel les dit déjà) */
export const preview = async ({ personal = true } = {}) => {
    const sky = await getSky().catch(() => null);
    const skyLine = sky ? skyBriefingLine(sky) : null;
    const extras = personal ? await Promise.all(extraLines.map((fn) => Promise.resolve().then(fn).catch(() => null))) : [];
    return composeBriefing(await getWeatherDetails(), flexd.getStatus(), localParts().day, undefined, [...extras, city.briefingLine(), skyLine, mailbox.briefingLine(mailbox.getView())]);
};

/**
 * Dit le briefing tout de suite ; la musique de MyHue s'interrompt puis reprend.
 * @returns null si le réglage « se tait quand la musique joue » l'a retenu
 */
export const play = async (source = 'interface') => {
    const text = await preview();
    const planned = source === 'planifié';
    const said = await announce([config.speaker], text, {
        volume: config.volume != null ? config.volume / 100 : null,
        ...(planned ? { builtin: 'briefing.morning', detail: 'dit sur l’enceinte' } : {}),
    });
    if (!said) return null;
    journal.log({ kind: 'system', title: `Briefing du matin dit sur ${config.speaker.replace('media_player.', '')}`, data: { source } });
    return { text, speaker: config.speaker };
};

// --- Planification ---

/** Heure du briefing aujourd'hui, en minutes locales, ou null si pas aujourd'hui. */
const plannedMinutes = async (now) => {
    const local = localParts(now);
    if (config.useAlarm) {
        const alarm = await nextAlarm();
        // L'alarme de ce matin : le capteur pointe déjà vers la prochaine, donc on retient la dernière vue
        if (alarm && localParts(alarm).day === local.day) lastAlarmSeen = { day: local.day, minutes: localParts(alarm).minutes };
        if (lastAlarmSeen?.day === local.day) return lastAlarmSeen.minutes + config.alarmDelayMin;
        if (alarm) return null; // une alarme existe, mais pas aujourd'hui : pas de briefing
    }
    return config.days.includes(local.weekday) ? toMin(config.time) : null;
};
let lastAlarmSeen = null;

/** Une musique que MyHue n'a pas lancée (Spotify, « Hey Google ») joue sur l'enceinte : il ne saurait pas la relancer. */
const foreignMusic = async () => {
    const player = (await haService.getStates('media_player')).find((p) => p.entity_id === config.speaker);
    if (player?.state !== 'playing') return false;
    return !(await music()).liveOn([player.attributes.friendly_name, config.speaker.replace('media_player.', '')].filter(Boolean));
};

const tick = async () => {
    if (!config.enabled || !haService.isConfigured()) return;
    const now = Date.now();
    const local = localParts(now);
    if (config.lastPlayedDay === local.day) return;
    const at = await plannedMinutes(now);
    if (at == null || local.minutes < at || local.minutes > at + LATE_LIMIT_MIN) return;
    if (presence.anyoneHome() === false) return;
    if (!builtins.allows('briefing.morning', 'voice')) return;
    // On attend la fin de cette musique (nouvel essai chaque minute) ; passé la demi-heure, pas de briefing
    if (await foreignMusic().catch(() => false)) {
        if (local.minutes < at + LATE_LIMIT_MIN) return;
        config.lastPlayedDay = local.day;
        save();
        journal.log({ kind: 'system', title: 'Briefing du matin pas dit : de la musique jouait', data: {} });
        return;
    }
    config.lastPlayedDay = local.day;
    save();
    try {
        await play('planifié');
    } catch (err) {
        console.error('❌ Briefing du matin:', err.message);
        journal.log({ kind: 'system', title: `Briefing du matin impossible : ${err.message}`, data: {} });
    }
};

let ticking = false;
const safeTick = async () => {
    if (ticking) return;
    ticking = true;
    try {
        await tick();
    } finally {
        ticking = false;
    }
};

// --- API ---

export const getStatus = () => ({
    enabled: config.enabled,
    time: config.time,
    days: config.days,
    useAlarm: config.useAlarm,
    alarmDelayMin: config.alarmDelayMin,
    speaker: config.speaker,
    volume: config.volume,
    lastPlayedDay: config.lastPlayedDay,
});

export const update = (patch = {}) => {
    if (patch.enabled !== undefined) config.enabled = Boolean(patch.enabled);
    if (patch.time !== undefined) {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(patch.time)) throw new Error('Heure invalide (HH:MM)');
        config.time = patch.time;
    }
    if (patch.days !== undefined) {
        if (!Array.isArray(patch.days) || patch.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error('Jours invalides');
        config.days = [...new Set(patch.days)].sort();
    }
    if (patch.useAlarm !== undefined) config.useAlarm = Boolean(patch.useAlarm);
    if (patch.speaker !== undefined) {
        if (!/^media_player\.[a-z0-9_]+$/.test(patch.speaker)) throw new Error('Enceinte invalide');
        config.speaker = patch.speaker;
    }
    if (patch.volume !== undefined) {
        const v = patch.volume === null ? null : Number(patch.volume);
        if (v !== null && (!Number.isFinite(v) || v < 0 || v > 100)) throw new Error('Volume invalide');
        config.volume = v;
    }
    save();
    return getStatus();
};

export const start = () => {
    setInterval(safeTick, TICK_MS);
    console.log(`☀️  Briefing du matin ${config.enabled ? `actif (${config.time}, ${config.speaker})` : 'désactivé'}`);
};
