// ── Caméra du salon : règles pures (testées dans cameraLogic.test.js) ───────

/** Une caméra muette depuis plus longtemps que ça est considérée débranchée. */
export const OFFLINE_AFTER_MS = 12 * 60_000;

/** « Regarder quand même » pendant que quelqu'un est là : réveillée ce temps-là, puis veille. */
export const MANUAL_WAKE_MS = 10 * 60_000;

/**
 * En ligne ? La caméra répond au « bonjour » Xiaomi (miIO) : on la croit branchée.
 * Un seul raté ne la fait pas disparaître (Wi-Fi capricieux) : il faut 2 contrôles ratés
 * de suite, ou plus de OFFLINE_AFTER_MS sans nouvelles.
 */
export function onlineAfterCheck(prev, ok, now) {
    if (ok) return { online: true, misses: 0, lastSeen: now };
    const misses = (prev?.misses || 0) + 1;
    const stale = prev?.lastSeen == null || now - prev.lastSeen > OFFLINE_AFTER_MS;
    return { online: Boolean(prev?.online) && misses < 2 && !stale, misses, lastSeen: prev?.lastSeen ?? null };
}

/** Après un raté d'image, on regarde de nouveau ce temps-là plus tard (sans attendre 5 min). */
export const VIDEO_RETRY_MS = 60_000;
/** go2rtc n'est pas redémarré plus d'une fois par heure. */
export const VIDEO_RESTART_GAP_MS = 60 * 60_000;

/**
 * La caméra allumée donne-t-elle vraiment une image ? Répondre au « bonjour » ne suffit pas :
 * le 2026-12-26, la session Xiaomi de go2rtc a expiré et il n'y avait plus d'image, sans alerte.
 * 1er raté : on revérifie. 2e : on redémarre go2rtc (nouvelle session). 3e : on prévient, une fois.
 * @returns {{ state: object, action: null | 'restart' | 'alert' | 'repaired' | 'recovered' }}
 */
export function videoStep(prev, ok, now) {
    const s = { misses: 0, restarted: false, alerted: false, restartAt: null, ...prev };
    if (ok) {
        const action = s.alerted ? 'recovered' : s.restarted ? 'repaired' : null;
        return { state: { misses: 0, restarted: false, alerted: false, restartAt: s.restartAt }, action };
    }
    s.misses++;
    if (s.misses >= 2 && !s.restarted && !s.alerted && (s.restartAt === null || now - s.restartAt >= VIDEO_RESTART_GAP_MS)) {
        return { state: { ...s, restarted: true, restartAt: now }, action: 'restart' };
    }
    if (s.misses >= 3 && !s.alerted) return { state: { ...s, alerted: true }, action: 'alert' };
    return { state: s, action: null };
}

/** Ce que dit la dernière erreur de go2rtc, en clair, avec quoi faire. */
export function videoTrouble(error) {
    const e = String(error || '');
    if (/\b401\b|unauthorized|login|passtoken/i.test(e)) return 'Xiaomi refuse la connexion : il faut se reconnecter au compte Xiaomi sur http://homeassistant:1984/add.html (Tailscale allumé si tu es dehors), rubrique Xiaomi.';
    if (/timeout|deadline|connection reset|no such host|refused/i.test(e)) return 'Le service Xiaomi ou la caméra ne répond pas. Ça peut revenir tout seul.';
    return 'Essaie de débrancher puis rebrancher la caméra.';
}

/**
 * Privée : quelqu'un est à la maison. MyHue n'ouvre alors ni image ni vidéo d'elle-même ;
 * seulement si on le demande, et on le voit à l'écran.
 */
export const isPrivate = (anyoneHome) => anyoneHome === true;

/**
 * La présence telle que la caméra la voit : si seul le propriétaire est là (son Pixel 7 est le
 * seul téléphone sur le Wi-Fi) et que le réglage le permet, elle fait comme si l'appart était vide.
 */
export const cameraHome = (anyoneHome, solo = false) => (anyoneHome === true && solo ? false : anyoneHome);

/**
 * La caméra doit-elle être allumée (true) ou en veille (false) ? null : on ne touche à rien.
 * - coupée à la main (holdOff) : en veille, jusqu'au prochain retour à la maison ;
 * - réveillée à la main (wakeUntil dans le futur) : allumée ;
 * - veille automatique : en veille quand quelqu'un est là, allumée maison vide ;
 * - présence inconnue : on ne décide rien.
 */
export function wantedPower({ autoSleep = true, anyoneHome = null, holdOff = false, wakeUntil = null }, now = Date.now()) {
    if (holdOff) return false;
    if (wakeUntil && wakeUntil > now) return true;
    if (!autoSleep || anyoneHome === null) return null;
    return !anyoneHome;
}

/**
 * Pertinence du widget « Caméra » dans « Maintenant ».
 * Débranchée : rien. Maison vide et allumée : une carte. Allumée pendant que quelqu'un est là :
 * une carte aussi (on doit le voir). En veille : une pastille discrète.
 */
export function cameraRelevance(view) {
    const state = (relevance, summary) => ({ id: 'camera', relevance, summary, until: null });
    if (!view?.enabled) return state('hidden', 'pas de caméra');
    if (!view.online) return state('hidden', 'débranchée');
    const asleep = view.asleep === true;
    if (view.videoDown && !asleep) return state('now', 'allumée, mais sans image');
    if (view.solo && !asleep) return state('now', 'allumée, vous êtes seul');
    if (view.private) {
        if (asleep) return state('calm', 'en veille, vous êtes là');
        if (view.canSleep) return state('now', 'allumée, vous êtes là');
        return state('calm', 'en pause, vous êtes là');
    }
    if (asleep) return state('calm', 'coupée à la main');
    return state('now', 'veille sur l’appart');
}

const fold = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');

/**
 * Commande vocale : 'off' (« coupe la caméra »), 'on' (« rallume la caméra »), 'status'
 * (« la caméra est allumée ? »), 'photo' (« prends une photo du salon »), ou null.
 */
export function cameraCommand(text) {
    const t = fold(text);
    // « Prends une photo du salon », « fais une photo avec la caméra »
    if (/\b(prends?|prendre|fais|faire|envoie|envoyer|montre)\b.*\bphotos?\b/.test(t) && /\b(salon|camera)\b/.test(t)) return 'photo';
    if (!/\bcamera\b/.test(t)) return null;
    if (/\?|\best[- ]ce\b|\best (elle )?(allumee|eteinte|en veille|active)\b|\bon est filme/.test(t)) return 'status';
    if (/\b(coupe|eteins|eteint|desactive|arrete|stop|en veille|endors|ferme)\b/.test(t)) return 'off';
    if (/\b(rallume|allume|reveille|active|relance|remets?)\b/.test(t)) return 'on';
    return null;
}

/**
 * « Dis à Cooper que j'arrive », « parle à Cooper : coucou mon chien » → le message à lui dire
 * par le haut-parleur de la caméra, ou null. Le texte garde sa casse et ses accents.
 */
export function cooperMessage(text) {
    const m = String(text || '').trim().match(/^(?:jean[- ]claude[, ]+)?(?:dis|parle|annonce|r[ée]p[èe]te)\s+(?:[àa]|au)\s+cooper\s*(?:que\s+|qu['’]\s*|:|,|-)?\s*(.+)$/i);
    const msg = m?.[1]?.trim().replace(/^["«“]\s*|\s*["»”]$/g, '');
    return msg ? msg.charAt(0).toUpperCase() + msg.slice(1) : null;
}

// ── Surveillance (cameraWatch.js) ────────────────────────────────────────────

/** Les clips sont gardés une semaine. */
export const CLIP_KEEP_MS = 7 * 24 * 60 * 60_000;
/** Une seule rafale (photos + clip) à la fois, et pas plus d'une par minute. */
export const ALERT_GAP_MS = 60_000;

/** Les clips et photos trop vieux, à effacer (sauf ceux marqués « à garder »). */
export const expiredClips = (clips, now = Date.now()) => clips.filter((c) => !c.keep && now - c.at > CLIP_KEEP_MS);

/** Durée d'un clip enregistré à la main. */
export const MANUAL_CLIP_SECONDS = 30;

/** Nom de fichier lisible pour un téléchargement : salon-2026-12-20-14h55.jpg */
export function mediaFileName(at, ext, tz = 'America/Toronto') {
    const { date, min } = localClock(at, tz);
    return `salon-${date}-${String(Math.floor(min / 60)).padStart(2, '0')}h${String(min % 60).padStart(2, '0')}.${ext}`;
}

/** Date locale AAAA-MM-JJ et minutes depuis minuit. */
export function localClock(now, tz = 'America/Toronto') {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now)).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

/** Photo de midi : mode vacances, entre 12 h et 12 h 59, une fois par jour. */
export function dailyPhotoDue({ mode, lastDate }, now = Date.now(), tz = 'America/Toronto') {
    if (mode !== 'vacation') return false;
    const { date, min } = localClock(now, tz);
    return min >= 12 * 60 && min < 13 * 60 && lastDate !== date;
}

/** Ce qui déclenche une rafale de la caméra, ou null. */
export function alertReason(e) {
    if (e?.type === 'guard') return e.what === 'open' ? `${e.sensor} ouverte` : `mouvement, ${e.sensor}`;
    if (e?.type === 'sensor' && e.value === true && e.prev !== true) {
        if (e.prop === 'smoke') return `fumée, ${e.sensor}`;
        if (e.prop === 'leak') return `fuite d’eau, ${e.sensor}`;
    }
    return null;
}

// ── Clips sur mouvement, maison vide (cooperWatch.js → cameraWatch.js) ──────

/** Durée d'un clip sur mouvement. */
export const MOTION_CLIP_SECONDS = 20;
/** Après un clip : 1 min de calme avant le suivant ; 5 min si ce n'était que Cooper. */
export const MOTION_GAP_MS = 60_000;
export const MOTION_GAP_COOPER_MS = 5 * 60_000;
/** Au plus 60 clips sur mouvement par jour. */
export const MOTION_PER_DAY = 60;
/** Les clips sur mouvement ne prennent pas plus de 2 Go : les plus vieux partent d'abord. */
export const MOTION_MAX_BYTES = 2 * 1024 ** 3;

/**
 * Faut-il enregistrer un clip sur ce mouvement ? Jamais quand quelqu'un est là (ou qu'on ne
 * sait pas), ni caméra en veille, ni réglage coupé, ni pendant un autre enregistrement.
 */
export function motionClipDue({ enabled = true, anyoneHome = null, online = false, asleep = null, busy = false, last = null, today = 0 }, now = Date.now()) {
    if (!enabled || anyoneHome !== false || !online || asleep !== false || busy) return false;
    if (today >= MOTION_PER_DAY) return false;
    if (last) {
        const gap = last.label === 'cooper' ? MOTION_GAP_COOPER_MS : MOTION_GAP_MS;
        if (now - last.at < gap) return false;
    }
    return true;
}

// ── Positions (« En face », « Derrière ») ──
// Le moteur ne connaît que des pas (≈ 9°). Position = nombre de pas à gauche de la butée de droite :
// en butée, la caméra répond « right overflow », ce qui donne un repère sûr.
export const DEFAULT_SPOTS = { front: { pan: 20, tilt: 0 }, back: { pan: 36, tilt: 0 } }; // mesuré le 2026-12-27 : la rue et le ciel, sans le rideau
export const PAN_MAX_STEPS = 60; // plus que la course entière : au-delà, la butée ne répond pas
export const TURN_MUTE_MS = 8_000; // l'image finit de bouger, et celle de go2rtc a un peu de retard
export const FRONT_AFTER_MS = 10 * 60_000; // maison vide : retour vers le salon

/** Position après un pas accepté, ou après une butée ; pan null = inconnue. */
export function stepped({ pan = null, tilt = 0 }, dir, overflow = false) {
    if (dir === 'right') return { pan: overflow ? 0 : pan === null ? null : Math.max(0, pan - 1), tilt };
    if (dir === 'left') return { pan: overflow || pan === null ? null : pan + 1, tilt }; // butée de gauche : des pas s'y perdent
    if (overflow) return { pan, tilt };
    return { pan, tilt: tilt + (dir === 'up' ? 1 : -1) };
}

/** Les pas pour aller d'une position connue à une autre : ['left', 'left', 'up'…]. */
export function pathTo(from, to) {
    const pan = to.pan - from.pan;
    const tilt = (to.tilt || 0) - (from.tilt || 0);
    return [...Array(Math.abs(pan)).fill(pan > 0 ? 'left' : 'right'), ...Array(Math.abs(tilt)).fill(tilt > 0 ? 'up' : 'down')];
}

/** 'front' | 'back' si la caméra est à une position enregistrée, sinon null. */
export const spotAt = (at, spots) => ['front', 'back'].find((k) => at.pan !== null && at.pan === spots[k].pan && at.tilt === spots[k].tilt) || null;

/** Elle regarde plutôt dehors que le salon : ce qui y bouge n'est pas une intrusion. */
export const facesBack = (at, spots) => at.pan !== null && Math.abs(at.pan - spots.back.pan) < Math.abs(at.pan - spots.front.pan);

/** La caméra tourne, vient de tourner ou regarde dehors : ce qui bouge à l'image ne compte pas. */
export const motionMuted = ({ turning, turnedAt, at, spots }, now) => turning || now - (turnedAt || 0) < TURN_MUTE_MS || facesBack(at, spots);

/** Maison vide et caméra ailleurs que vers le salon (ou on ne sait pas où) depuis 10 min : elle y retourne. */
export const frontDue = ({ turning, turnedAt, at, spots, anyoneHome, watching }, now) =>
    anyoneHome === false && watching && !turning && spotAt(at, spots) !== 'front' && now - (turnedAt || 0) >= FRONT_AFTER_MS;

/** La caméra a-t-elle redémarré depuis (débranchée, coupure) ? Elle a pu tourner sans nous. À 2 min près. */
export const rebooted = (before, bootAt) => Number.isFinite(before) && Math.abs(before - bootAt) > 120_000;

/** Ce que la vision a vu : 'person' passe avant 'cooper' ; 'motion' si rien de reconnu. */
export function motionLabel(seen) {
    if (seen?.person) return 'person';
    if (seen?.dog) return 'cooper';
    return 'motion';
}

/** Texte du clip dans la galerie et sur Telegram. */
export const MOTION_REASON = { person: 'quelqu’un au salon, maison vide', cooper: 'Cooper bouge', motion: 'mouvement au salon' };

/**
 * Clips sur mouvement à effacer pour rester sous `maxBytes` : les plus vieux d'abord, jamais
 * ceux marqués « à garder » ni les autres (alertes, à la main).
 * @param items [{ id, at, source, keep, bytes }]
 */
export function overQuota(items, maxBytes = MOTION_MAX_BYTES) {
    const motion = items.filter((c) => c.source === 'motion' && !c.keep).sort((a, b) => a.at - b.at);
    let total = motion.reduce((s, c) => s + (c.bytes || 0), 0);
    const out = [];
    for (const c of motion) {
        if (total <= maxBytes) break;
        out.push(c);
        total -= c.bytes || 0;
    }
    return out;
}

// ── Journée de la caméra et résumé du retour (lot 5) ────────────────────────

/**
 * Intervalles [début, fin] où l'état est « vrai » entre `from` et `to`.
 * @param events [{ ts, on }] du plus ancien au plus récent, y compris avant `from` (état de départ)
 */
export function intervalsOf(events, from, to) {
    let on = false;
    let start = null;
    const out = [];
    for (const e of events) {
        if (e.ts <= from) { on = e.on; continue; }
        if (e.ts >= to) break;
        if (start === null && on) start = from;
        if (e.on && !on) start = e.ts;
        if (!e.on && on) { out.push([start ?? from, e.ts]); start = null; }
        on = e.on;
    }
    if (on) out.push([start ?? from, to]);
    return out.filter(([a, b]) => b > a);
}

/** Minuit local du jour `date` (AAAA-MM-JJ), en ms. */
function localMidnight(date, tz) {
    const target = Date.parse(`${date}T00:00:00Z`);
    let t = target;
    for (let i = 0; i < 3; i++) {
        const c = localClock(t, tz);
        t += target - (Date.parse(`${c.date}T00:00:00Z`) + c.min * 60_000);
    }
    return t;
}

/** Bornes d'un jour local (AAAA-MM-JJ) en ms : de minuit à minuit (23 ou 25 h aux changements d'heure). */
export function dayBounds(date, tz = 'America/Toronto') {
    const next = new Date(Date.parse(`${date}T12:00:00Z`) + 24 * 3_600_000).toISOString().slice(0, 10);
    return { from: localMidnight(date, tz), to: localMidnight(next, tz) };
}

const spanText = (ms) => (ms < 90 * 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3_600_000)} h`);

/**
 * Résumé de la caméra au retour : ce qu'elle a vu pendant l'absence (clips sur mouvement et
 * alertes). null si l'absence a duré moins de 45 min.
 * @returns {{ from, to, text, persons, cooper, motion, alerts } | null}
 */
export function returnSummary(items, from, to, hm = (ts) => String(ts)) {
    if (from == null || to - from < 45 * 60_000) return null;
    const inside = items.filter((c) => c.at >= from && c.at <= to);
    const persons = inside.filter((c) => c.source === 'motion' && c.label === 'person');
    const cooper = inside.filter((c) => c.source === 'motion' && c.label === 'cooper').length;
    const motion = inside.filter((c) => c.source === 'motion' && c.label !== 'person' && c.label !== 'cooper').length;
    const alerts = inside.filter((c) => c.source === 'alert').length;
    const head = `Pendant votre absence (${spanText(to - from)})`;
    const parts = [];
    if (persons.length) parts.push(`${persons.length === 1 ? 'une personne vue' : `${persons.length} passages de quelqu’un`} (${persons.slice(0, 3).map((c) => hm(c.at)).join(', ')})`);
    if (alerts) parts.push(alerts === 1 ? 'une alerte' : `${alerts} alertes`);
    if (cooper) parts.push(`Cooper ${cooper === 1 ? 'une fois' : `${cooper} fois`}`);
    if (motion) parts.push(motion === 1 ? 'un autre mouvement' : `${motion} autres mouvements`);
    const text = parts.length
        ? `${head}, la caméra a filmé : ${parts.join(', ')}.`
        : `${head}, rien n’a bougé devant la caméra.`;
    return { from, to, text, persons: persons.length, cooper, motion, alerts };
}
