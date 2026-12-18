// ── Caméra du salon : règles pures (testées dans cameraLogic.test.js) ───────

/** Une caméra muette depuis plus longtemps que ça est considérée débranchée. */
export const OFFLINE_AFTER_MS = 12 * 60_000;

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

/**
 * Privée : quelqu'un est à la maison. MyHue n'ouvre alors ni image ni vidéo d'elle-même ;
 * seulement si on le demande, et on le voit à l'écran.
 */
export const isPrivate = (anyoneHome) => anyoneHome === true;

/**
 * Pertinence du widget « Caméra » dans « Maintenant ».
 * Débranchée : rien du tout. Maison vide : une carte. Quelqu'un là : une pastille discrète.
 */
export function cameraRelevance(view) {
    const state = (relevance, summary) => ({ id: 'camera', relevance, summary, until: null });
    if (!view?.enabled) return state('hidden', 'pas de caméra');
    if (!view.online) return state('hidden', 'débranchée');
    if (view.private) return state('calm', 'en pause, vous êtes là');
    return state('now', 'veille sur l’appart');
}
