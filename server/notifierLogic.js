/**
 * À qui envoyer un message Telegram. Chaque compte autorisé est relié à une personne
 * (TELEGRAM_PEOPLE="id:Prénom,…", sinon le prénom du compte Telegram lu au démarrage).
 * Un message sans destinataire va à tout le monde ; un message pour une personne sans compte ne part pas.
 */

/** « Camille » ≈ « camille », « Mickaël » ≈ « mickael ». */
export const normName = (s) =>
    String(s || '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .trim()
        .toLowerCase();

/** TELEGRAM_PEOPLE="123:Mike,456:Camille" → Map(123 → 'Mike', 456 → 'Camille'). */
export const parsePeople = (raw) => {
    const out = new Map();
    for (const part of String(raw || '').split(',')) {
        const m = /^\s*(-?\d+)\s*:\s*(.+?)\s*$/.exec(part);
        if (m) out.set(Number(m[1]), m[2]);
    }
    return out;
};

/** Le prénom d'un compte désigne-t-il cette personne ? (« Camille » = « Camille Tremblay ») */
const sameName = (accountName, who) => {
    const a = normName(accountName);
    const w = normName(who);
    if (!a || !w) return false;
    return a === w || a.split(/[\s-]+/)[0] === w.split(/[\s-]+/)[0];
};

/**
 * @param {number[]} ids  comptes autorisés
 * @param {Map<number, string>} names  id → prénom
 * @param {'all'|string|string[]|null|undefined} to  'all' (défaut) ou une ou plusieurs personnes
 * @returns {number[]}
 */
export const recipientsFor = (ids, names, to) => {
    if (to == null || to === 'all') return [...ids];
    const wanted = (Array.isArray(to) ? to : [to]).filter(Boolean);
    return ids.filter((id) => wanted.some((who) => sameName(names.get(id), who)));
};

// --- Niveaux ---
// urgent : avec son, à toute heure (fumée, fuite, intrusion, cuisinière, vraie chute de chauffage)
// todo   : avec son le jour, sans son la nuit (Cooper, poubelles, porte terrasse, Communauto trouvée)
// info   : pas de Telegram, reste dans l'appli (Récemment) et le résumé de la semaine
// sans niveau : comme avant (silent décide)

export const QUIET = { from: 22 * 60 + 30, to: 7 * 60 }; // 22 h 30 → 7 h, comme le compagnon
export const isQuietAt = (minutes) => minutes >= QUIET.from || minutes < QUIET.to;

/** @returns {{ send: boolean, silent: boolean }} */
export const deliveryFor = (level, minutes, silent = false) => {
    if (level === 'info') return { send: false, silent: true };
    if (level === 'urgent') return { send: true, silent: false };
    if (level === 'todo') return { send: true, silent: isQuietAt(minutes) };
    return { send: true, silent: Boolean(silent) };
};

/**
 * Capteur muet : un seul message par silence. Le silence est daté par son début
 * (maintenant − heures muettes) ; le même début à 3 h près = déjà signalé.
 */
export const silenceAlreadyTold = (toldStart, silenceStart, toleranceMs = 3 * 3600_000) =>
    toldStart != null && Math.abs(toldStart - silenceStart) < toleranceMs;
