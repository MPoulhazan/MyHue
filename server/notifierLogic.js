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
