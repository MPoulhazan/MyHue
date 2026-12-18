/**
 * Caméra du salon (Xiaomi Mi 360° 1080p, MJSXJ02CM), lue par l'add-on go2rtc du Pi.
 *
 * - Branchée ou pas : un « bonjour » Xiaomi (miIO, UDP 54321) toutes les 5 min, et tout de suite
 *   quand la maison se vide. Débranchée, elle disparaît de l'écran ; rien ne plante, rien n'attend.
 * - Privée : quand quelqu'un est à la maison, MyHue n'ouvre ni image ni vidéo d'elle-même.
 *   On peut regarder quand même, à la main : l'écran le montre (pastille « En direct »).
 * - Image et vidéo passent par MyHue (même origine, même accès Tailscale que le reste) :
 *   /api/camera/snapshot.jpg (JPEG) et /api/camera/live.mp4 (HEVC en MP4 fragmenté).
 *
 * Réglages : CAMERA_IP (192.168.0.11), CAMERA_STREAM (salon_cam), GO2RTC_URL (http://127.0.0.1:1984).
 * CAMERA_ENABLED=false pour l'oublier.
 */
import dgram from 'dgram';
import { Readable } from 'stream';
import * as presence from './presence.js';
import * as journal from './journal.js';
import { bus } from './events.js';
import { onlineAfterCheck, isPrivate } from './cameraLogic.js';

const IP = (process.env.CAMERA_IP || '192.168.0.11').trim();
const STREAM = (process.env.CAMERA_STREAM || 'salon_cam').trim();
const GO2RTC = (process.env.GO2RTC_URL || 'http://127.0.0.1:1984').replace(/\/$/, '');
const ENABLED = process.env.CAMERA_ENABLED !== 'false';
const CHECK_MS = 5 * 60_000;
const SNAPSHOT_TIMEOUT_MS = 20_000; // la première connexion P2P prend quelques secondes
const SNAPSHOT_REUSE_MS = 3_000;

let health = null; // { online, misses, lastSeen }
let checkedAt = null;
let changedAt = null;
let shot = null; // { at, jpeg }
let shooting = null;

/** Le « bonjour » miIO : la caméra répond par 32 octets si elle est branchée. */
function miioHello(timeoutMs = 2_000) {
    return new Promise((resolve) => {
        const sock = dgram.createSocket('udp4');
        const done = (ok) => { clearTimeout(timer); try { sock.close(); } catch { /* déjà fermée */ } resolve(ok); };
        const timer = setTimeout(() => done(false), timeoutMs);
        sock.on('message', (msg) => done(msg.length >= 32 && msg[0] === 0x21 && msg[1] === 0x31));
        sock.on('error', () => done(false));
        sock.send(Buffer.from('21310020' + 'ff'.repeat(28), 'hex'), 54321, IP, (err) => err && done(false));
    });
}

function record(ok) {
    const now = Date.now();
    const before = health?.online ?? null;
    health = onlineAfterCheck(health, ok, now);
    checkedAt = now;
    if (before !== health.online) {
        changedAt = now;
        // Au démarrage on ne fait que constater ; ensuite chaque branchement va au journal
        if (before !== null) journal.log({ kind: 'system', title: health.online ? 'Caméra du salon : branchée' : 'Caméra du salon : débranchée', data: { camera: health.online } });
        bus.emit('camera', { online: health.online });
    }
}

/** Contrôle tout de suite (deux essais : un paquet UDP perdu n'est pas une caméra débranchée). */
export async function check() {
    if (!ENABLED) return;
    record((await miioHello()) || (await miioHello()));
}

export const getView = () => ({
    enabled: ENABLED,
    online: Boolean(health?.online),
    private: isPrivate(presence.anyoneHome()),
    checkedAt,
    since: changedAt,
    lastShotAt: shot?.at ?? null,
});

const unavailable = (msg) => Object.assign(new Error(msg), { status: 503 });

/** Une photo maintenant (JPEG), partagée si plusieurs écrans la demandent en même temps. */
export async function snapshot() {
    if (!ENABLED) throw unavailable('caméra désactivée');
    if (shot && Date.now() - shot.at < SNAPSHOT_REUSE_MS) return shot;
    if (!shooting) {
        shooting = (async () => {
            try {
                const r = await fetch(`${GO2RTC}/api/frame.jpeg?src=${encodeURIComponent(STREAM)}`, { signal: AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS) });
                if (!r.ok) throw new Error(`go2rtc ${r.status}`);
                const jpeg = Buffer.from(await r.arrayBuffer());
                if (jpeg.length < 1000) throw new Error('image vide');
                record(true);
                return (shot = { at: Date.now(), jpeg });
            } catch (err) {
                // Pas d'image : branchée ou pas ? On vérifie tout de suite au lieu d'attendre 5 min
                await check().catch(() => {});
                throw unavailable(health?.online ? 'La caméra ne répond pas pour l’instant' : 'La caméra est débranchée');
            } finally {
                shooting = null;
            }
        })();
    }
    return shooting;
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
    // Maison vide : on veut savoir tout de suite si elle peut veiller
    bus.on('presence', (e) => { if (e?.anyoneHome === false) check().catch(() => {}); });
}
