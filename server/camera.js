/**
 * Caméra du salon (Xiaomi Mi 360° 1080p, MJSXJ02CM), lue par l'add-on go2rtc du Pi.
 *
 * - Branchée ou pas : un « bonjour » Xiaomi (miIO, UDP 54321) toutes les 5 min, et tout de suite
 *   quand la maison se vide. Débranchée, elle disparaît de l'écran ; rien ne plante, rien n'attend.
 * - Veille automatique : quelqu'un à la maison = caméra en veille (elle ne filme plus du tout,
 *   commande miIO set_power) ; maison vide = réveillée. « Regarder quand même » la réveille 10 min.
 *   « Coupe la caméra » maison vide : coupée jusqu'au prochain retour.
 * - Image contrôlée : allumée et non privée, une image doit sortir à chaque contrôle ; sinon go2rtc
 *   est redémarré, et si ça ne suffit pas un message part sur Telegram (« camera.down »).
 * - Privée : quand quelqu'un est à la maison, MyHue n'ouvre ni image ni vidéo d'elle-même.
 * - Image et vidéo passent par MyHue (même origine, même accès Tailscale que le reste) :
 *   /api/camera/snapshot.jpg (JPEG) et /api/camera/live.mp4 (HEVC en MP4 fragmenté).
 *
 * La clé locale miIO vient du cloud Xiaomi par la session que go2rtc a déjà ouverte
 * (xiaomiCloud.js) ; rangée dans /data/camera.json, jamais affichée. L'IP, le did et la région
 * sont lus dans l'URL du flux de go2rtc.
 *
 * Réglages : CAMERA_STREAM (salon_cam), GO2RTC_URL (http://127.0.0.1:1984), CAMERA_IP (sinon go2rtc).
 * CAMERA_ENABLED=false pour l'oublier.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { Readable } from 'stream';
import * as presence from './presence.js';
import * as wifi from './wifiPresence.js';
import * as journal from './journal.js';
import { bus } from './events.js';
import { dataFile } from './dataDir.js';
import * as miio from './miio.js';
import { deviceToken } from './xiaomiCloud.js';
import { randomUUID } from 'crypto';
import { synthesize } from './tts.js';
import * as notifier from './notifier.js';
import { DEFAULT_SPOTS, PAN_MAX_STEPS, stepped, rebooted, pathTo, spotAt, motionMuted, frontDue, videoStep, videoTrouble, VIDEO_RETRY_MS, onlineAfterCheck, isPrivate, cameraHome, wantedPower, MANUAL_WAKE_MS } from './cameraLogic.js';

const STREAM = (process.env.CAMERA_STREAM || 'salon_cam').trim();
const GO2RTC = (process.env.GO2RTC_URL || 'http://127.0.0.1:1984').replace(/\/$/, '');
const ENABLED = process.env.CAMERA_ENABLED !== 'false';
const CHECK_MS = 5 * 60_000;
const TOKEN_RETRY_MS = 60 * 60_000;
const SNAPSHOT_TIMEOUT_MS = 20_000; // la première connexion P2P prend quelques secondes
const SNAPSHOT_REUSE_MS = 3_000;
const FILE = dataFile('camera.json');

// { autoSleep, awakeWhenSolo, holdOff, motionClips, token, mac } — le token ne sort jamais de ce fichier
let config = { autoSleep: true, awakeWhenSolo: true, holdOff: false, motionClips: true, token: null };
try {
    if (existsSync(FILE)) config = { ...config, ...JSON.parse(readFileSync(FILE, 'utf8')) };
} catch (err) {
    console.warn('[Caméra] Réglages illisibles :', err.message);
}
const save = () => {
    try { writeFileSync(FILE, JSON.stringify(config, null, 2), 'utf8'); } catch (err) { console.warn('[Caméra] Sauvegarde :', err.message); }
};

let device = { ip: (process.env.CAMERA_IP || '').trim() || null, did: null, region: 'cn' };
let health = null; // { online, misses, lastSeen }
let power = null; // 'on' | 'off' | null (inconnu)
let checkedAt = null;
let changedAt = null;
let wakeUntil = null;
let wakeTimer = null;
let tokenTriedAt = 0;
let shot = null; // { at, jpeg }

/** Seul le propriétaire est là (Pixel 7 seul sur le Wi-Fi) et la caméra peut rester allumée. */
const solo = () => config.awakeWhenSolo !== false && presence.anyoneHome() === true && presence.onlyOwnerHome();
/** La présence vue par la caméra : « vide » quand le propriétaire est seul. */
const homeNow = () => cameraHome(presence.anyoneHome(), solo());
let shooting = null;

/** L'IP, le did et la région de la caméra, d'après l'URL du flux dans go2rtc. */
async function readDevice() {
    if (device.ip && device.did) return device;
    try {
        const yaml = await (await fetch(`${GO2RTC}/api/config`, { signal: AbortSignal.timeout(5_000) })).text();
        const url = new RegExp(`^\\s+${STREAM}:\\s*\\n\\s+-\\s*(xiaomi://\\S+)`, 'm').exec(yaml)?.[1];
        if (url) {
            const u = new URL(url);
            device = { ip: device.ip || u.hostname, did: u.searchParams.get('did'), region: u.password || 'cn' };
        }
    } catch { /* go2rtc pas encore prêt : on réessaiera */ }
    return device;
}

/**
 * La box a donné une autre adresse à la caméra : on la retrouve par son adresse MAC (vue par la
 * présence Wi-Fi), on vérifie qu'elle répond, puis on corrige l'URL du flux dans go2rtc.
 */
async function relocate() {
    const old = device.ip;
    const known = config.mac ? wifi.findDevice(config.mac) : wifi.findDevice((d) => /chuangmi|camera_ipc/i.test(d.name || ''));
    if (!known?.ip || known.ip === old) return false;
    if (!(await miio.hello(known.ip)) && !(await miio.hello(known.ip))) return false;
    try {
        const yaml = await (await fetch(`${GO2RTC}/api/config`, { signal: AbortSignal.timeout(5_000) })).text();
        const url = new RegExp(`^\\s+${STREAM}:\\s*\\n\\s+-\\s*(xiaomi://\\S+)`, 'm').exec(yaml)?.[1];
        if (url && old && url.includes(`@${old}?`)) {
            const src = url.replace(`@${old}?`, `@${known.ip}?`);
            const r = await fetch(`${GO2RTC}/api/streams?name=${encodeURIComponent(STREAM)}&src=${encodeURIComponent(src)}`, { method: 'PUT', signal: AbortSignal.timeout(10_000) });
            if (!r.ok) throw new Error(`go2rtc ${r.status}`);
        }
    } catch (err) {
        console.warn('[Caméra] Nouvelle adresse, go2rtc pas mis à jour :', err.message);
    }
    device.ip = known.ip;
    if (!config.mac) { config.mac = known.mac; save(); }
    console.log(`[Caméra] Retrouvée à ${known.ip} (avant ${old})`);
    journal.log({ kind: 'system', title: `Caméra du salon : nouvelle adresse ${known.ip}`, data: { camera: true, ip: known.ip, before: old } });
    return true;
}

/** La clé locale : celle rangée, sinon demandée au cloud (au plus une fois par heure). */
async function ensureToken() {
    if (config.token) return config.token;
    if (Date.now() - tokenTriedAt < TOKEN_RETRY_MS) return null;
    tokenTriedAt = Date.now();
    const { did, region } = await readDevice();
    if (!did) return null;
    try {
        config.token = await deviceToken({ go2rtcUrl: GO2RTC, did, region });
        save();
        console.log('[Caméra] Clé locale obtenue : veille automatique possible');
    } catch (err) {
        console.warn('[Caméra] Clé locale indisponible :', err.message);
    }
    return config.token;
}

async function setPower(on, why) {
    const token = await ensureToken();
    if (!token || !device.ip) throw new Error('La caméra ne peut pas être mise en veille (clé locale manquante)');
    await miio.call(device.ip, token, 'set_power', [on ? 'on' : 'off']);
    if (power !== (on ? 'on' : 'off')) {
        journal.log({ kind: 'system', title: on ? `Caméra du salon : réveillée (${why})` : `Caméra du salon : en veille (${why})`, data: { camera: on ? 'on' : 'off' } });
    }
    power = on ? 'on' : 'off';
    if (!on) {
        shot = null;
        setAt({ ...at(), pan: null }); // au réveil, rien ne garantit qu'elle regarde encore au même endroit
    }
    bus.emit('camera', { online: Boolean(health?.online), power });
    if (on) verifyVideo(token).then((ok) => { if (!ok) return checkVideo(); }).catch(() => {});
}

const frameSize = async () => {
    const r = await fetch(`${GO2RTC}/api/frame.jpeg?src=${encodeURIComponent(STREAM)}`, { signal: AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS) }).catch(() => null);
    return r?.ok ? (await r.arrayBuffer()).byteLength : 0;
};
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Image contrôlée : « allumée » ne veut pas dire « elle filme » ─────────────
let video = null; // état de videoStep
let videoTimer = null;
let videoChecking = false;

/** La dernière erreur écrite par go2rtc (jamais journalisée : elle peut contenir des adresses). */
async function lastStreamError() {
    try {
        const log = await (await fetch(`${GO2RTC}/api/log`, { signal: AbortSignal.timeout(5_000) })).text();
        const line = log.trim().split('\n').reverse().find((l) => l.includes('"level":"error"'));
        return line ? JSON.parse(line).error : null;
    } catch {
        return null;
    }
}

/** Une image sort-elle ? Sinon répare (redémarre go2rtc), puis prévient. L'image n'est pas gardée. */
export async function checkVideo() {
    if (!ENABLED || videoChecking || verifying || !health?.online || power !== 'on' || isPrivate(homeNow())) return;
    videoChecking = true;
    clearTimeout(videoTimer);
    try {
        const ok = (await frameSize()) > 1000;
        // Endormie ou débranchée pendant l'essai : une image vide est alors normale
        if (!ok && (power !== 'on' || !health?.online || verifying)) return;
        const { state, action } = videoStep(video, ok, Date.now());
        video = state;
        if (action === 'restart') {
            console.warn('[Caméra] Allumée sans image : go2rtc redémarré');
            await fetch(`${GO2RTC}/api/restart`, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch((err) => console.warn('[Caméra] Redémarrage de go2rtc :', err.message));
        } else if (action === 'alert') {
            const hint = videoTrouble(await lastStreamError());
            journal.log({ kind: 'system', title: 'Caméra du salon : allumée, mais plus d’image', data: { level: 'alert' } });
            await notifier.notify({ text: `📷 La caméra du salon est allumée mais ne donne plus d’image. ${hint}`, level: 'todo', builtin: 'camera.down', detail: 'Plus d’image' });
        } else if (action === 'repaired') {
            journal.log({ kind: 'system', title: 'Caméra du salon : plus d’image, réparée toute seule', data: {} });
        } else if (action === 'recovered') {
            journal.log({ kind: 'system', title: 'Caméra du salon : l’image est revenue', data: {} });
            await notifier.notify({ text: '✅ Caméra du salon : l’image est revenue.', silent: true, builtin: 'camera.down', detail: 'Image revenue' });
        }
        if (!ok) videoTimer = setTimeout(() => checkVideo().catch(() => {}), VIDEO_RETRY_MS);
    } finally {
        videoChecking = false;
    }
}

let verifying = null;
/**
 * Après une longue veille, « allume-toi » ne relance pas toujours la vidéo (allumée mais
 * image vide, vu le 2026-12-18) ; éteindre puis rallumer la relance. On vérifie donc qu'une
 * image sort, sinon on refait le cycle une fois. Résout true si la vidéo est là.
 */
function verifyVideo(token) {
    if (verifying) return verifying;
    verifying = (async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
            await sleepMs(8_000);
            if (power !== 'on') return false;
            if ((await frameSize()) > 1000) return true;
            if (attempt === 0) {
                console.warn('[Caméra] Allumée sans image : éteinte puis rallumée');
                await miio.call(device.ip, token, 'set_power', ['off']).catch(() => {});
                await sleepMs(3_000);
                await miio.call(device.ip, token, 'set_power', ['on']).catch(() => {});
            }
        }
        console.warn('[Caméra] Toujours pas d’image après le réveil');
        return false;
    })().finally(() => { verifying = null; });
    return verifying;
}

/** Attend la fin d'un réveil en cours (au plus ~30 s) ; true si la vidéo est là. */
export const videoReady = async () => (verifying ? verifying : power === 'on');

/** Un clip MP4 (HEVC) de `seconds` secondes, ou null (caméra en veille ou muette). */
export async function recordClip(seconds = 15) {
    if (!ENABLED || power === 'off' || !health?.online) return null;
    try {
        const r = await fetch(`${GO2RTC}/api/stream.mp4?src=${encodeURIComponent(STREAM)}&duration=${seconds}`, { signal: AbortSignal.timeout((seconds + 40) * 1000) });
        if (!r.ok) return null;
        const mp4 = Buffer.from(await r.arrayBuffer());
        return mp4.length > 5_000 ? mp4 : null;
    } catch {
        return null;
    }
}

/** Met la caméra dans l'état voulu (veille automatique, réveil ou coupure à la main). */
async function reconcile() {
    if (!ENABLED || !health?.online || !config.token || !power) return;
    const want = wantedPower({ autoSleep: config.autoSleep || solo(), anyoneHome: homeNow(), holdOff: config.holdOff, wakeUntil });
    if (want === null || (power === 'on') === want) return;
    const why = config.holdOff ? 'coupée à la main' : wakeUntil && wakeUntil > Date.now() ? 'à la demande' : want ? (solo() ? 'vous êtes seul' : 'maison vide') : 'quelqu’un est là';
    await setPower(want, why).catch((err) => console.warn('[Caméra] Veille :', err.message));
}

function record(ok) {
    const now = Date.now();
    const before = health?.online ?? null;
    health = onlineAfterCheck(health, ok, now);
    checkedAt = now;
    if (before !== health.online) {
        changedAt = now;
        if (!health.online) power = null;
        // Au démarrage on ne fait que constater ; ensuite chaque branchement va au journal
        if (before !== null) journal.log({ kind: 'system', title: health.online ? 'Caméra du salon : branchée' : 'Caméra du salon : débranchée', data: { camera: health.online } });
        bus.emit('camera', { online: health.online });
        // Débranchée maison vide : personne n'a pu le faire exprès (quelqu'un là : c'est voulu, on se tait)
        if (before === true && !health.online && presence.anyoneHome() === false) {
            notifier.notify({ text: '📷 La caméra du salon ne répond plus alors que la maison est vide : courant ou Wi-Fi coupé ?', level: 'todo', builtin: 'camera.down', detail: 'Ne répond plus' }).catch(() => {});
        }
    }
}

/** Contrôle tout de suite (deux essais : un paquet UDP perdu n'est pas une caméra débranchée). */
export async function check() {
    if (!ENABLED) return;
    const { ip } = await readDevice();
    if (!ip) return record(false);
    let ok = Boolean((await miio.hello(ip)) || (await miio.hello(ip)));
    if (!ok) ok = await relocate().catch(() => false);
    else if (!config.mac) { const d = wifi.findDevice((x) => x.ip === ip && /chuangmi|camera_ipc/i.test(x.name || "")); if (d) { config.mac = d.mac; save(); } }
    record(ok);
    if (!health.online) return;
    const token = await ensureToken();
    if (token) {
        try {
            const [p] = await miio.call(ip, token, 'get_prop', ['power']);
            power = p === 'off' ? 'off' : 'on';
        } catch { /* on garde le dernier état connu */ }
    }
    await reconcile();
    checkVideo().catch(() => {});
}

export const getView = () => ({
    enabled: ENABLED,
    online: Boolean(health?.online),
    private: isPrivate(homeNow()),
    videoDown: power === 'on' && !isPrivate(homeNow()) && Boolean(video?.alerted),
    asleep: power === null ? null : power === 'off',
    canSleep: Boolean(config.token),
    autoSleep: config.autoSleep,
    awakeWhenSolo: config.awakeWhenSolo !== false,
    solo: solo(),
    motionClips: config.motionClips !== false,
    holdOff: config.holdOff,
    wakeUntil: wakeUntil && wakeUntil > Date.now() ? wakeUntil : null,
    checkedAt,
    since: changedAt,
    lastShotAt: shot?.at ?? null,
    spot: spotAt(at(), spots()),
    turning,
});

/**
 * Allumer ou mettre en veille à la main.
 * - Allumer quand quelqu'un est là : pour 10 min, puis retour en veille (si veille automatique).
 * - Couper maison vide (ou sans veille automatique) : coupée jusqu'au prochain retour.
 */
export async function setManual(on) {
    if (!health?.online) throw new Error('La caméra est débranchée');
    clearTimeout(wakeTimer);
    const home = isPrivate(homeNow());
    if (on) {
        config.holdOff = false;
        wakeUntil = home && config.autoSleep ? Date.now() + MANUAL_WAKE_MS : null;
        if (wakeUntil) wakeTimer = setTimeout(() => { wakeUntil = null; reconcile(); }, MANUAL_WAKE_MS + 1_000);
    } else {
        wakeUntil = null;
        config.holdOff = !home || !config.autoSleep;
    }
    save();
    await setPower(on, 'à la main');
    return getView();
}

/** Réglages de l'écran Caméra : { autoSleep?, awakeWhenSolo?, motionClips? }. */
export async function setSettings({ autoSleep, awakeWhenSolo, motionClips } = {}) {
    if (typeof autoSleep === 'boolean') config.autoSleep = autoSleep;
    if (typeof awakeWhenSolo === 'boolean') config.awakeWhenSolo = awakeWhenSolo;
    if (typeof motionClips === 'boolean') config.motionClips = motionClips;
    save();
    await reconcile();
    return getView();
}

/** Réponse à la voix (« coupe la caméra », « rallume la caméra », « la caméra est allumée ? »). */
export async function voiceAnswer(cmd) {
    if (!ENABLED) return 'Il n’y a pas de caméra configurée.';
    if (!health?.online) await check().catch(() => {});
    if (!health?.online) return 'La caméra du salon est débranchée.';
    if (cmd === 'status') {
        if (power === 'off') return 'La caméra du salon est en veille : elle ne filme pas.';
        if (power === 'on') return isPrivate(homeNow()) ? 'La caméra du salon est allumée.' : 'La caméra du salon veille sur l’appartement.';
        return 'La caméra du salon est branchée.';
    }
    const v = await setManual(cmd === 'on');
    if (cmd === 'off') return v.holdOff ? 'Caméra coupée jusqu’à votre retour.' : 'Caméra en veille.';
    return v.wakeUntil ? 'Caméra rallumée pour 10 minutes.' : 'Caméra rallumée.';
}

const unavailable = (msg) => Object.assign(new Error(msg), { status: 503 });

/** Une photo maintenant (JPEG), partagée si plusieurs écrans la demandent en même temps. */
export async function snapshot() {
    if (!ENABLED) throw unavailable('caméra désactivée');
    if (power === 'off') throw unavailable('La caméra est en veille');
    if (shot && Date.now() - shot.at < SNAPSHOT_REUSE_MS) return shot;
    if (!shooting) {
        shooting = (async () => {
            try {
                const r = await fetch(`${GO2RTC}/api/frame.jpeg?src=${encodeURIComponent(STREAM)}`, { signal: AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS) });
                if (!r.ok) throw new Error(`go2rtc ${r.status}`);
                const jpeg = Buffer.from(await r.arrayBuffer());
                // En veille ou en plein réveil, go2rtc rend une image vide
                if (jpeg.length < 1000) throw new Error('image vide');
                record(true);
                return (shot = { at: Date.now(), jpeg });
            } catch {
                // Pas d'image : branchée ou pas ? On vérifie tout de suite au lieu d'attendre 5 min
                await check().catch(() => {});
                throw unavailable(!health?.online ? 'La caméra est débranchée' : power === 'off' ? 'La caméra est en veille' : 'La caméra ne répond pas pour l’instant');
            } finally {
                shooting = null;
            }
        })();
    }
    return shooting;
}

/** Une petite image (largeur `width`) pour comparer, sans toucher au cache des photos ; null si rien. */
export async function frame(width = 320) {
    if (!ENABLED || power !== 'on' || !health?.online) return null;
    try {
        const r = await fetch(`${GO2RTC}/api/frame.jpeg?src=${encodeURIComponent(STREAM)}&width=${width}`, { signal: AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS) });
        const jpeg = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
        return jpeg && jpeg.length > 500 ? jpeg : null;
    } catch {
        return null;
    }
}

// ── Tourner la caméra (moteur pan/tilt, commande miIO locale) ─────────────────
const MOTOR = { left: 1, right: 2, up: 3, down: 4 };

const HELLO_REUSE_MS = 20_000;
// Mesuré le 2026-12-27 : à un pas toutes les 0,25 s elle répond OK mais en perd 1 sur 6 ; à 0,45 s, aucun
const STEP_GAP_MS = 450;
const AFTER_STOP_MS = 1_000; // en butée, le temps qu'elle finisse de tourner
const spots = () => ({ ...DEFAULT_SPOTS, ...config.spots });
const at = () => config.at || { pan: null, tilt: 0 };
const setAt = (next) => { config.at = next; save(); };
let turning = false;
let turnedAt = 0;
let nextStepAt = 0;
let travel = 0; // un nouveau geste arrête le trajet en cours
let motorQueue = Promise.resolve();
let hi = null; // dernier « bonjour » de la caméra

/** « Bonjour » à jour. Son horodatage est le temps de marche de la caméra : redémarrée, sa position est oubliée. */
async function greet() {
    if (hi && hi.ip === device.ip && Date.now() - hi.at < HELLO_REUSE_MS) return;
    const h = (await miio.hello(device.ip)) || (await miio.hello(device.ip));
    if (!h) throw Object.assign(new Error('la caméra ne répond pas'), { status: 503 });
    hi = { ...h, ip: device.ip };
    const bootAt = h.at - h.stamp * 1000;
    if (rebooted(config.cameraBootAt, bootAt)) config.at = { ...at(), pan: null };
    config.cameraBootAt = bootAt;
}

/** Un pas du moteur → true, ou false si la butée est atteinte. */
async function step(token, dir, gap = STEP_GAP_MS) {
    await greet();
    const wait = Math.min(nextStepAt - Date.now(), AFTER_STOP_MS);
    if (gap && wait > 0) await new Promise((r) => setTimeout(r, wait));
    turnedAt = Date.now();
    nextStepAt = turnedAt + STEP_GAP_MS;
    try {
        await miio.call(device.ip, token, 'set_motor', { operation: MOTOR[dir] }, 4_000, hi);
        config.at = stepped(at(), dir);
        return true;
    } catch (err) {
        if (/overflow/i.test(err.message)) {
            config.at = stepped(at(), dir, true);
            nextStepAt = Date.now() + AFTER_STOP_MS;
            return false;
        }
        // Pas fait ou pas ? On ne sait plus où elle est : la prochaine position passera par la butée
        hi = null;
        config.at = { ...at(), pan: null };
        throw Object.assign(new Error('la caméra ne répond pas'), { status: 503 });
    } finally {
        turnedAt = Date.now();
    }
}

/** Les gestes du moteur passent un par un. */
function withMotor(job) {
    const run = motorQueue.then(async () => {
        const blocked = talkBlocked();
        if (blocked) throw Object.assign(new Error(blocked), { status: 409 });
        const token = await ensureToken();
        if (!token || !device.ip) throw Object.assign(new Error('clé locale manquante'), { status: 503 });
        turning = true;
        try {
            await greet();
            return await job(token);
        } finally {
            turning = false;
            save();
        }
    });
    motorQueue = run.catch(() => {});
    return run;
}

/** Un pas dans une direction : 'left' | 'right' | 'up' | 'down'. */
export async function move(dir) {
    if (!Object.hasOwn(MOTOR, dir)) throw Object.assign(new Error('direction inconnue'), { status: 400 });
    travel++;
    return withMotor(async (token) => ({ ok: true, end: !(await step(token, dir)) }));
}

/**
 * Tourne d'un coup vers 'front' (le salon) ou 'back' (dehors). Position inconnue, ou déjà censée
 * y être (on appuie parce que la vue est décalée) : on va d'abord en butée à droite pour se recaler.
 */
export async function goTo(name) {
    if (!Object.hasOwn(DEFAULT_SPOTS, name)) throw Object.assign(new Error('position inconnue'), { status: 400 });
    const mine = ++travel;
    return withMotor(async (token) => {
        if (mine !== travel) return getView();
        const target = spots()[name];
        if (at().pan === null || spotAt(at(), spots()) === name) {
            let n = 0;
            // Vers la butée, un pas perdu ne compte pas : on ne ralentit pas
            while (mine === travel && await step(token, 'right', 0)) {
                if (++n >= PAN_MAX_STEPS) throw Object.assign(new Error('la caméra ne trouve pas sa butée'), { status: 503 });
            }
        }
        if (mine === travel) {
            for (const dir of pathTo(at(), target)) {
                if (mine !== travel) break;
                if (await step(token, dir)) continue;
                if (dir === 'left' || dir === 'right') throw Object.assign(new Error('la caméra a perdu ses repères, réessaie'), { status: 503 });
                config.at = { ...at(), tilt: target.tilt }; // butée en hauteur : on ne peut pas faire mieux
                break;
            }
        }
        return getView();
    }).then((v) => ({ ...v, turning }));
}

/** « En face, c'est ici » : la vue du moment devient la position. */
export function saveSpot(name) {
    if (!Object.hasOwn(DEFAULT_SPOTS, name)) throw Object.assign(new Error('position inconnue'), { status: 400 });
    if (turning) throw Object.assign(new Error('attends que la caméra ait fini de tourner'), { status: 409 });
    if (at().pan === null) throw Object.assign(new Error('appuie d’abord sur « En face » pour que MyHue retrouve ses repères'), { status: 409 });
    const other = name === 'front' ? 'back' : 'front';
    if (spots()[other].pan === at().pan) throw Object.assign(new Error('c’est déjà l’autre position'), { status: 409 });
    config.spots = { ...spots(), [name]: { ...at() } };
    save();
    return getView();
}

/** Ce qui bouge à l'image ne compte pas : elle tourne, vient de tourner, ou regarde dehors. */
export const motionIgnored = (now = Date.now()) => motionMuted({ turning, turnedAt, at: at(), spots: spots() }, now);

/** Revient en face, avec deux autres essais si la caméra répond mal ; un geste de quelqu'un l'arrête. */
async function faceFront(why) {
    for (let i = 0; i < 3; i++) {
        const mine = travel + 1; // celui que goTo va prendre
        try {
            await goTo('front');
            if (spotAt(at(), spots()) === 'front') journal.log({ kind: 'system', title: `Caméra du salon : revenue en face (${why})`, data: { camera: 'front' } });
            return;
        } catch (err) {
            console.warn('[Caméra] Retour en face :', err.message);
            if (travel !== mine) return;
            await new Promise((r) => setTimeout(r, 3_000));
            if (travel !== mine) return;
        }
    }
}

// ── Parler à Cooper : un son joué par le haut-parleur de la caméra ─────────────
// go2rtc va chercher le son chez MyHue (adresse locale à usage unique) et le convertit
// lui-même en PCMA 8 kHz pour le canal retour de la caméra.

const SELF = `http://127.0.0.1:${Number(process.env.AGENT_PORT || 5174)}`;
const TALK_MAX_BYTES = 8 * 1024 * 1024;
const talkClips = new Map(); // id → { data, type }

/** Le son en attente que go2rtc vienne le chercher. */
export const talkClip = (id) => talkClips.get(id) || null;

/** Pourquoi on ne peut pas parler maintenant, ou null. */
export function talkBlocked() {
    if (!ENABLED) return 'la caméra n’est pas configurée';
    if (!health?.online) return 'la caméra est débranchée';
    if (power !== 'on') return isPrivate(homeNow()) ? 'la caméra dort, quelqu’un est à la maison' : 'la caméra est en veille';
    return null;
}

/**
 * Joue un son (mp3, ogg/opus de Telegram, webm du navigateur…) au salon.
 * @param {Buffer} data
 * @param {string} type  type MIME
 * @param {string} what  pour le journal
 */
export async function talk(data, type = 'audio/mpeg', what = 'un message') {
    const blocked = talkBlocked();
    if (blocked) throw Object.assign(new Error(blocked), { status: 409 });
    if (!data?.length) throw Object.assign(new Error('son vide'), { status: 400 });
    if (data.length > TALK_MAX_BYTES) throw Object.assign(new Error('son trop long'), { status: 413 });
    const id = randomUUID();
    talkClips.set(id, { data, type });
    setTimeout(() => talkClips.delete(id), 5 * 60_000).unref?.();
    const src = `ffmpeg:${SELF}/api/camera/talk/${id}#input=file#audio=pcma`;
    const r = await fetch(`${GO2RTC}/api/streams?dst=${encodeURIComponent(STREAM)}&src=${encodeURIComponent(src)}`, { method: 'POST', signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw Object.assign(new Error(`go2rtc a refusé le son (${r.status})`), { status: 502 });
    journal.log({ kind: 'system', title: `Caméra du salon : ${what} joué pour Cooper`, data: { camera: 'talk' } });
    return { ok: true };
}

/** Lit une phrase en voix de synthèse au salon. */
export async function say(text) {
    const blocked = talkBlocked();
    if (blocked) throw Object.assign(new Error(blocked), { status: 409 });
    const audio = await synthesize(text);
    return talk(audio, 'audio/mpeg', `« ${String(text).slice(0, 60)} »`);
}

/** La dernière photo prise, sans en reprendre une. */
export const lastSnapshot = () => shot;

/**
 * Vidéo en direct : le MP4 fragmenté de go2rtc, relayé tel quel. Le flux s'arrête dès que
 * l'écran ferme la vidéo (la caméra ne filme pas pour personne).
 */
export async function pipeLive(req, res) {
    if (!ENABLED || !health?.online) {
        await check().catch(() => {});
        if (!health?.online) return res.status(503).json({ error: 'La caméra est débranchée' });
    }
    if (power === 'off') return res.status(503).json({ error: 'La caméra est en veille' });
    const ctrl = new AbortController();
    req.on('close', () => ctrl.abort());
    let upstream;
    try {
        upstream = await fetch(`${GO2RTC}/api/stream.mp4?src=${encodeURIComponent(STREAM)}`, { signal: ctrl.signal });
    } catch {
        return res.status(503).json({ error: 'go2rtc ne répond pas' });
    }
    if (!upstream.ok || !upstream.body) return res.status(503).json({ error: `go2rtc ${upstream.status}` });
    res.status(200).set({ 'Content-Type': upstream.headers.get('content-type') || 'video/mp4', 'Cache-Control': 'no-store' });
    const body = Readable.fromWeb(upstream.body);
    body.on('error', () => res.end());
    body.pipe(res);
}

export function start() {
    if (!ENABLED) return;
    check().catch(() => {});
    setInterval(() => check().catch(() => {}), CHECK_MS);
    // Seul / pas seul change sans événement de présence (quelqu'un rentre pendant que je suis là) :
    // on regarde chaque minute et on rendort ou réveille tout de suite.
    let wasSolo = solo();
    setInterval(() => {
        const now = solo();
        if (now === wasSolo) return;
        wasSolo = now;
        if (!now) { wakeUntil = null; clearTimeout(wakeTimer); }
        reconcile().catch(() => {});
    }, 60_000);
    // Maison vide : la caméra laissée vers la fenêtre revient surveiller le salon, tout de suite en cas d'alerte
    setInterval(() => {
        const watching = Boolean(health?.online) && power === 'on';
        if (frontDue({ turning, turnedAt, at: at(), spots: spots(), anyoneHome: presence.anyoneHome(), watching }, Date.now())) faceFront('maison vide');
    }, 30_000);
    bus.on('guard-alert', () => { if (power === 'on' && spotAt(at(), spots()) !== 'front') faceFront('alerte'); });
    bus.on('presence', (e) => {
        if (e?.anyoneHome === true) {
            // Retour : la coupure à la main et le réveil à la demande s'arrêtent là
            config.holdOff = false;
            wakeUntil = null;
            clearTimeout(wakeTimer);
            save();
            reconcile().catch(() => {});
        } else if (e?.anyoneHome === false) {
            check().catch(() => {});
        }
    });
}
