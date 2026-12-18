/**
 * Caméra du salon (Xiaomi Mi 360° 1080p, MJSXJ02CM), lue par l'add-on go2rtc du Pi.
 *
 * - Branchée ou pas : un « bonjour » Xiaomi (miIO, UDP 54321) toutes les 5 min, et tout de suite
 *   quand la maison se vide. Débranchée, elle disparaît de l'écran ; rien ne plante, rien n'attend.
 * - Veille automatique : quelqu'un à la maison = caméra en veille (elle ne filme plus du tout,
 *   commande miIO set_power) ; maison vide = réveillée. « Regarder quand même » la réveille 10 min.
 *   « Coupe la caméra » maison vide : coupée jusqu'au prochain retour.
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
import * as journal from './journal.js';
import { bus } from './events.js';
import { dataFile } from './dataDir.js';
import * as miio from './miio.js';
import { deviceToken } from './xiaomiCloud.js';
import { onlineAfterCheck, isPrivate, wantedPower, MANUAL_WAKE_MS } from './cameraLogic.js';

const STREAM = (process.env.CAMERA_STREAM || 'salon_cam').trim();
const GO2RTC = (process.env.GO2RTC_URL || 'http://127.0.0.1:1984').replace(/\/$/, '');
const ENABLED = process.env.CAMERA_ENABLED !== 'false';
const CHECK_MS = 5 * 60_000;
const TOKEN_RETRY_MS = 60 * 60_000;
const SNAPSHOT_TIMEOUT_MS = 20_000; // la première connexion P2P prend quelques secondes
const SNAPSHOT_REUSE_MS = 3_000;
const FILE = dataFile('camera.json');

// { autoSleep, holdOff, token } — le token ne sort jamais de ce fichier
let config = { autoSleep: true, holdOff: false, token: null };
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
    if (!on) shot = null;
    bus.emit('camera', { online: Boolean(health?.online), power });
    if (on) verifyVideo(token).catch(() => {});
}

const frameSize = async () => {
    const r = await fetch(`${GO2RTC}/api/frame.jpeg?src=${encodeURIComponent(STREAM)}`, { signal: AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS) }).catch(() => null);
    return r?.ok ? (await r.arrayBuffer()).byteLength : 0;
};
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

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
    const want = wantedPower({ autoSleep: config.autoSleep, anyoneHome: presence.anyoneHome(), holdOff: config.holdOff, wakeUntil });
    if (want === null || (power === 'on') === want) return;
    const why = config.holdOff ? 'coupée à la main' : wakeUntil && wakeUntil > Date.now() ? 'à la demande' : want ? 'maison vide' : 'quelqu’un est là';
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
    }
}

/** Contrôle tout de suite (deux essais : un paquet UDP perdu n'est pas une caméra débranchée). */
export async function check() {
    if (!ENABLED) return;
    const { ip } = await readDevice();
    if (!ip) return record(false);
    record(Boolean((await miio.hello(ip)) || (await miio.hello(ip))));
    if (!health.online) return;
    const token = await ensureToken();
    if (token) {
        try {
            const [p] = await miio.call(ip, token, 'get_prop', ['power']);
            power = p === 'off' ? 'off' : 'on';
        } catch { /* on garde le dernier état connu */ }
    }
    await reconcile();
}

export const getView = () => ({
    enabled: ENABLED,
    online: Boolean(health?.online),
    private: isPrivate(presence.anyoneHome()),
    asleep: power === null ? null : power === 'off',
    canSleep: Boolean(config.token),
    autoSleep: config.autoSleep,
    holdOff: config.holdOff,
    wakeUntil: wakeUntil && wakeUntil > Date.now() ? wakeUntil : null,
    checkedAt,
    since: changedAt,
    lastShotAt: shot?.at ?? null,
});

/**
 * Allumer ou mettre en veille à la main.
 * - Allumer quand quelqu'un est là : pour 10 min, puis retour en veille (si veille automatique).
 * - Couper maison vide (ou sans veille automatique) : coupée jusqu'au prochain retour.
 */
export async function setManual(on) {
    if (!health?.online) throw new Error('La caméra est débranchée');
    clearTimeout(wakeTimer);
    const home = isPrivate(presence.anyoneHome());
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

export async function setAutoSleep(enabled) {
    config.autoSleep = Boolean(enabled);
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
        if (power === 'on') return isPrivate(presence.anyoneHome()) ? 'La caméra du salon est allumée.' : 'La caméra du salon veille sur l’appartement.';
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
