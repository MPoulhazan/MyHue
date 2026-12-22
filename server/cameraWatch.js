/**
 * Surveillance par la caméra du salon (lot 3).
 *
 * - Rafale : porte ou mouvement pendant la garde (guard.js, mode alarme ou vacances), fumée ou
 *   fuite qui commence → si la caméra veille (allumée), une photo tout de suite sur Telegram, une
 *   2e 5 s plus tard, puis un clip de 15 s. Caméra en veille (quelqu'un est là, ou coupée à la
 *   main) : rien, la vie privée passe d'abord.
 * - Les clips sont gardés 7 jours dans /data/camera-clips (visibles dans l'écran Caméra), avec les
 *   photos et clips pris à la main ; « à garder » les sort du ménage.
 * - Mode vacances : une photo du salon à midi, avec la température et l'état de la maison.
 *
 * Automatismes intégrés « camera.alert » et « camera.daily » : coupables dans Réglages › Automatismes.
 */
import { join } from 'path';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'fs';
import { DATA_DIR, dataFile } from './dataDir.js';
import { bus } from './events.js';
import * as camera from './camera.js';
import * as guard from './guard.js';
import * as notifier from './notifier.js';
import * as journal from './journal.js';
import * as presence from './presence.js';
import { getSensors } from './sensors.js';
import { indoorClimate } from './sensorRoles.js';
import { alertReason, expiredClips, dailyPhotoDue, localClock, mediaFileName, motionClipDue, motionLabel, overQuota, intervalsOf, dayBounds, returnSummary, ALERT_GAP_MS, MANUAL_CLIP_SECONDS, MOTION_CLIP_SECONDS, MOTION_REASON } from './cameraLogic.js';

const TZ = process.env.TZ || 'America/Toronto';
const CLIPS_DIR = join(DATA_DIR, 'camera-clips');
const STATE_FILE = dataFile('camera-watch.json');
const CLIP_SECONDS = 15;

// lastMotion : { at, label } du dernier clip sur mouvement · motionDay/motionCount : quota du jour
// awayFrom : début de l'absence en cours · summary : résumé du dernier retour
let state = { lastDaily: null, lastMotion: null, motionDay: null, motionCount: 0, awayFrom: null, summary: null };
try {
    if (existsSync(STATE_FILE)) state = { ...state, ...JSON.parse(readFileSync(STATE_FILE, 'utf8')) };
} catch { /* défauts */ }
const saveState = () => { try { writeFileSync(STATE_FILE, JSON.stringify(state), 'utf8'); } catch { /* pas grave */ } };

const hm = (ts) => new Date(ts).toLocaleTimeString('fr-CA', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).replace(':', ' h ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ensureDir = () => { if (!existsSync(CLIPS_DIR)) mkdirSync(CLIPS_DIR, { recursive: true }); };

// ── Clips ────────────────────────────────────────────────────────────────────

/**
 * Les clips et photos gardés, du plus récent au plus ancien :
 * [{ id, at, kind: 'clip' | 'photo', source: 'alert' | 'manual' | 'motion', label?, reason, seconds?, keep?, bytes? }]
 */
export function listClips() {
    if (!existsSync(CLIPS_DIR)) return [];
    return readdirSync(CLIPS_DIR)
        .filter((f) => f.endsWith('.json'))
        .map((f) => { try { return JSON.parse(readFileSync(join(CLIPS_DIR, f), 'utf8')); } catch { return null; } })
        .filter(Boolean)
        .map((c) => ({ kind: 'clip', source: 'alert', ...c }))
        .filter((c) => existsSync(join(CLIPS_DIR, `${c.id}.${c.kind === 'photo' ? 'jpg' : 'mp4'}`)))
        .sort((a, b) => b.at - a.at);
}

const readMeta = (id) => {
    try { return JSON.parse(readFileSync(join(CLIPS_DIR, `${id}.json`), 'utf8')); } catch { return null; }
};
const writeMeta = (meta) => writeFileSync(join(CLIPS_DIR, `${meta.id}.json`), JSON.stringify(meta));

/** Nom de fichier pour un téléchargement. */
export const downloadName = (id, ext) => mediaFileName(Number(id), ext, TZ);

/** Marque un clip ou une photo « à garder » (plus effacé au bout de 7 jours), ou l'enlève. */
export function setKeep(id, keep) {
    if (!/^\d{13}$/.test(String(id))) return null;
    const meta = readMeta(id);
    if (!meta) return null;
    writeMeta({ ...meta, keep: Boolean(keep) });
    return listClips().find((c) => c.id === String(id)) || null;
}

/** Envoie un clip ou une photo sur Telegram. */
export async function sendToTelegram(id) {
    const item = listClips().find((c) => c.id === String(id));
    if (!item) throw Object.assign(new Error('introuvable'), { status: 404 });
    const data = readFileSync(join(CLIPS_DIR, `${item.id}.${item.kind === 'photo' ? 'jpg' : 'mp4'}`));
    const ok = await notifier.sendMedia({ kind: item.kind === 'photo' ? 'photo' : 'video', data, caption: `${item.kind === 'photo' ? '📷' : '🎬'} Salon, ${hm(item.at)} — ${item.reason}`, silent: true });
    if (!ok) throw Object.assign(new Error('Telegram n’a pas pu l’envoyer'), { status: 502 });
    return true;
}

const awakeOrThrow = () => {
    const v = camera.getView();
    if (!v.online) throw Object.assign(new Error('La caméra est débranchée'), { status: 409 });
    if (v.asleep !== false) throw Object.assign(new Error('La caméra est en veille : réveille-la d’abord'), { status: 409 });
};

/** Photo prise à la main (écran Caméra, voix) : rangée avec les clips, envoyée sur Telegram si demandé. */
export async function takePhoto({ send = false, reason = 'photo prise à la main' } = {}) {
    awakeOrThrow();
    const shot = await camera.snapshot();
    const id = String(shot.at);
    ensureDir();
    writeFileSync(join(CLIPS_DIR, `${id}.jpg`), shot.jpeg);
    writeMeta({ id, at: shot.at, kind: 'photo', source: 'manual', reason });
    if (send) await notifier.sendMedia({ kind: 'photo', data: shot.jpeg, caption: `📷 Salon, ${hm(shot.at)}`, silent: true }).catch(() => false);
    return listClips().find((c) => c.id === id);
}

let recording = null;
/** Enregistrement à la main en cours : { since, seconds } ou null. */
export const recordingView = () => (recording ? { since: recording.since, seconds: recording.seconds } : null);

/** Clip de 30 s enregistré à la main : la requête attend la fin (≈ 30 à 40 s). Un seul à la fois. */
export async function recordManual(seconds = MANUAL_CLIP_SECONDS) {
    awakeOrThrow();
    if (recording) return recording.promise;
    const since = Date.now();
    const promise = (async () => {
        const first = await camera.snapshot().catch(() => null);
        const mp4 = await camera.recordClip(seconds);
        if (!mp4) throw Object.assign(new Error('Pas de vidéo de la caméra'), { status: 503 });
        ensureDir();
        const id = String(since);
        writeFileSync(join(CLIPS_DIR, `${id}.mp4`), mp4);
        if (first) writeFileSync(join(CLIPS_DIR, `${id}.jpg`), first.jpeg);
        writeMeta({ id, at: since, kind: 'clip', source: 'manual', reason: 'clip enregistré à la main', seconds });
        return listClips().find((c) => c.id === id);
    })();
    recording = { since, seconds, promise };
    try {
        return await promise;
    } finally {
        recording = null;
    }
}

/** Chemin du fichier d'un clip (vidéo ou image), ou null. */
export function clipPath(id, ext = 'mp4') {
    if (!/^\d{13}$/.test(String(id)) || !['mp4', 'jpg'].includes(ext)) return null;
    const p = join(CLIPS_DIR, `${id}.${ext}`);
    return existsSync(p) ? p : null;
}

export function deleteClip(id) {
    if (!/^\d{13}$/.test(String(id))) return false;
    for (const ext of ['mp4', 'jpg', 'json']) {
        const p = join(CLIPS_DIR, `${id}.${ext}`);
        if (existsSync(p)) unlinkSync(p);
    }
    return true;
}

function purge() {
    for (const c of expiredClips(listClips())) deleteClip(c.id);
    for (const c of overQuota(listClips())) deleteClip(c.id);
}

// ── Clips sur mouvement (maison vide) ────────────────────────────────────────

let motionBusy = false;

const motionToday = (now = Date.now()) => (state.motionDay === localClock(now, TZ).date ? state.motionCount : 0);

/** Un mouvement vient d'être vu (cooperWatch.js) : faut-il en faire un clip ? */
export function motionDue(now = Date.now()) {
    const v = camera.getView();
    return motionClipDue({
        enabled: v.motionClips, anyoneHome: presence.anyoneHome(), online: v.online, asleep: v.asleep,
        busy: busy || Boolean(recording) || motionBusy, last: state.lastMotion, today: motionToday(now),
    }, now);
}

/**
 * Clip de 20 s sur mouvement, maison vide. `shot` : la photo prise au mouvement (vignette) ;
 * `vision` : la réponse du modèle de vision sur cette photo (promesse). Une personne : photo
 * tout de suite puis le clip sur Telegram. Cooper ou rien de reconnu : rangé sans bruit.
 */
export async function motionClip(shot, vision) {
    if (motionBusy) return null;
    motionBusy = true;
    const at = shot.at;
    const id = String(at);
    const date = localClock(at, TZ).date;
    state.motionCount = state.motionDay === date ? state.motionCount + 1 : 1;
    state.motionDay = date;
    state.lastMotion = { at, label: 'motion' };
    saveState();
    try {
        const clip = camera.recordClip(MOTION_CLIP_SECONDS);
        const label = motionLabel(await Promise.resolve(vision).catch(() => null));
        state.lastMotion = { at, label };
        saveState();
        if (label === 'person') {
            await notifier.sendMedia({ kind: 'photo', data: shot.jpeg, caption: `🚶 Quelqu’un au salon, ${hm(at)}, alors que la maison est vide.`, level: 'urgent', builtin: 'camera.motion', detail: 'personne vue' });
        }
        const mp4 = await clip;
        if (!mp4) return null;
        ensureDir();
        writeFileSync(join(CLIPS_DIR, `${id}.mp4`), mp4);
        writeFileSync(join(CLIPS_DIR, `${id}.jpg`), shot.jpeg);
        writeMeta({ id, at, kind: 'clip', source: 'motion', label, reason: MOTION_REASON[label], seconds: MOTION_CLIP_SECONDS, bytes: mp4.length + shot.jpeg.length });
        if (label === 'person') {
            await notifier.sendMedia({ kind: 'video', data: mp4, caption: `🎬 ${MOTION_CLIP_SECONDS} s du salon (${hm(at)})`, silent: true, builtin: 'camera.motion' });
            journal.log({ kind: 'automation', title: 'Caméra du salon : quelqu’un vu alors que la maison est vide', data: { camera: 'motion', clip: id } });
        }
        purge();
        return listClips().find((c) => c.id === id) || null;
    } catch (err) {
        console.warn('[Caméra] Clip sur mouvement :', err.message);
        return null;
    } finally {
        motionBusy = false;
    }
}

/** Pour l'écran Caméra : clips sur mouvement aujourd'hui, et le dernier. */
export const motionView = () => ({ today: motionToday(), last: state.lastMotion });

// ── Rafale ───────────────────────────────────────────────────────────────────

let busy = false;
let lastBurst = 0;

/** Photo, 2e photo 5 s après, puis clip de 15 s rangé et envoyé. */
async function burst(reason) {
    const v = camera.getView();
    if (!v.online || v.asleep !== false) return; // en veille ou débranchée : rien
    if (busy || Date.now() - lastBurst < ALERT_GAP_MS) return;
    busy = true;
    lastBurst = Date.now();
    const at = Date.now();
    try {
        if (!(await camera.videoReady())) return;
        const first = await camera.snapshot().catch(() => null);
        if (first) await notifier.sendMedia({ kind: 'photo', data: first.jpeg, caption: `📷 Salon, ${hm(first.at)} — ${reason}`, level: 'urgent', builtin: 'camera.alert', detail: reason });
        await sleep(5_000);
        const second = await camera.snapshot().catch(() => null);
        if (second && second !== first) await notifier.sendMedia({ kind: 'photo', data: second.jpeg, caption: `📷 Salon, 5 s après`, silent: true, builtin: 'camera.alert' });

        const mp4 = await camera.recordClip(CLIP_SECONDS);
        if (mp4) {
            ensureDir();
            writeFileSync(join(CLIPS_DIR, `${at}.mp4`), mp4);
            if (first) writeFileSync(join(CLIPS_DIR, `${at}.jpg`), first.jpeg);
            writeMeta({ id: String(at), at, kind: 'clip', source: 'alert', reason, seconds: CLIP_SECONDS });
            await notifier.sendMedia({ kind: 'video', data: mp4, caption: `🎬 ${CLIP_SECONDS} s du salon (${hm(at)})`, silent: true, builtin: 'camera.alert' });
        }
        journal.log({ kind: 'automation', title: `Caméra du salon : photos${mp4 ? ' et clip' : ''} envoyés (${reason})`, data: { camera: 'alert', clip: mp4 ? String(at) : null } });
    } catch (err) {
        console.warn('[Caméra] Rafale :', err.message);
    } finally {
        busy = false;
    }
}

// ── Photo de midi en vacances ────────────────────────────────────────────────

async function houseLine() {
    try {
        const sensors = await getSensors();
        const t = indoorClimate(sensors).map((s) => s.props.temperature).filter(Number.isFinite);
        const open = sensors.filter((s) => s.type === 'door' && s.props?.isOpen === true).map((s) => s.name);
        const temp = t.length ? `${(t.reduce((a, b) => a + b, 0) / t.length).toFixed(1).replace('.', ',')}° dedans` : null;
        return [temp, open.length ? `ouvert : ${open.join(', ')}` : 'tout est fermé'].filter(Boolean).join(', ');
    } catch {
        return null;
    }
}

async function dailyTick() {
    const now = Date.now();
    if (!dailyPhotoDue({ mode: guard.getView().mode, lastDate: state.lastDaily }, now, TZ)) return;
    const v = camera.getView();
    if (!v.online || v.asleep !== false) return;
    state.lastDaily = localClock(now, TZ).date;
    saveState();
    const shot = await camera.snapshot().catch(() => null);
    if (!shot) return;
    const line = await houseLine();
    await notifier.sendMedia({ kind: 'photo', data: shot.jpeg, caption: `🏠 Midi à la maison${line ? ` : ${line}` : ''}.`, silent: true, builtin: 'camera.daily', detail: line || '' });
}

// ── Journée et résumé du retour ──────────────────────────────────────────────

const SUMMARY_KEEP_MS = 3 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

/**
 * Une journée de la caméra : ses photos et clips, quand elle était réveillée, quand la maison
 * était vide. date : AAAA-MM-JJ (heure locale), aujourd'hui par défaut.
 */
export function dayView(date = localClock(Date.now(), TZ).date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Object.assign(new Error('date invalide'), { status: 400 });
    const { from, to } = dayBounds(date, TZ);
    const end = Math.min(to, Date.now());
    // Les entrées d'avant la journée donnent l'état de départ
    const entries = journal.list({ since: from - 14 * DAY_MS, limit: 20_000 }).reverse();
    const awake = [];
    const away = [];
    for (const e of entries) {
        if (e.kind === 'system' && (e.data?.camera === 'on' || e.data?.camera === 'off' || e.data?.camera === false)) awake.push({ ts: e.ts, on: e.data.camera === 'on' });
        if (e.kind === 'presence' && typeof e.data?.home === 'boolean') away.push({ ts: e.ts, on: !e.data.home });
    }
    const items = listClips().filter((c) => c.at >= from && c.at < to).sort((a, b) => a.at - b.at);
    return {
        date, from, to,
        awake: end > from ? intervalsOf(awake, from, end) : [],
        away: end > from ? intervalsOf(away, from, end) : [],
        items,
    };
}

/** Les 7 derniers jours (aujourd'hui d'abord) et le nombre de photos et clips de chacun. */
export function recentDays(now = Date.now()) {
    const clips = listClips();
    return Array.from({ length: 7 }, (_, i) => {
        const date = localClock(now - i * DAY_MS, TZ).date;
        const { from, to } = dayBounds(date, TZ);
        return { date, count: clips.filter((c) => c.at >= from && c.at < to).length };
    });
}

/** Résumé du dernier retour à la maison, pendant 3 h. */
export const summaryView = (now = Date.now()) => (state.summary && now - state.summary.to < SUMMARY_KEEP_MS ? state.summary : null);

function onPresence(e) {
    if (e?.anyoneHome === false) {
        state.awayFrom = Date.now();
        saveState();
    } else if (e?.anyoneHome === true && state.awayFrom) {
        const summary = returnSummary(listClips(), state.awayFrom, Date.now(), hm);
        state.awayFrom = null;
        state.summary = summary;
        saveState();
        if (summary && (summary.persons || summary.alerts || summary.cooper || summary.motion)) {
            journal.log({ kind: 'system', title: `Caméra du salon : ${summary.text}`, data: { camera: 'summary' } });
        }
    }
}

export function start() {
    if (presence.anyoneHome() === false && !state.awayFrom) { state.awayFrom = presence.emptySince() || Date.now(); saveState(); }
    bus.on('presence', onPresence);
    bus.on('guard-alert', (e) => {
        const reason = alertReason({ type: 'guard', ...e });
        if (reason) burst(reason);
    });
    bus.on('sensor', (e) => {
        if (e?.prop !== 'smoke' && e?.prop !== 'leak') return;
        const reason = alertReason({ type: 'sensor', prop: e.prop, value: e.value, prev: e.prev, sensor: e.sensor?.name || 'capteur' });
        if (reason) burst(reason);
    });
    purge();
    setInterval(purge, 60 * 60_000);
    setInterval(() => dailyTick().catch(() => {}), 60_000);
}

/** Pour essayer depuis l'appli : une rafale sans alerte. */
export const test = () => burst('essai');
