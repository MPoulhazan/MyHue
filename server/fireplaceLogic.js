// ── Cheminée de la table basse : ce qui se décide sans toucher au pont ──────
//
// Le ruban LED sous la table basse (ex-« Plante ») a l'effet natif Hue « Feu de cheminée ».
// Fonctions pures, testées dans fireplaceLogic.test.js. fireplace.js parle au pont.

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Noms reconnus pour la lampe de la table basse, du plus précis au plus ancien. */
const FIREPLACE_NAMES = [/\btable basse\b/, /\bcheminee\b/, /\bplante\b/];

/**
 * La lampe qui fait la cheminée.
 * @param lights [{ id, name }]
 * @param wanted nom imposé (FIREPLACE_LIGHT), prioritaire
 */
export function pickFireplaceLight(lights = [], wanted = '') {
    if (wanted) {
        const hit = lights.find((l) => norm(l.name) === norm(wanted));
        if (hit) return hit;
    }
    for (const re of FIREPLACE_NAMES) {
        const hit = lights.find((l) => re.test(norm(l.name)));
        if (hit) return hit;
    }
    return null;
}

/** Luminosité du feu (%) : assez pour danser, pas assez pour éblouir sous la table. */
export const FIRE_BRIGHTNESS = 70;

/** Sans l'effet natif (vieux firmware) : un orange bien chaud, fixe. */
export const FALLBACK_STATE = { on: true, xy: [0.6, 0.38], bri: 180, transitiontime: 10 };

/** Corps v2 : allumer en feu de cheminée. */
export const fireOnBody = (brightness = FIRE_BRIGHTNESS) => ({
    on: { on: true },
    dimming: { brightness },
    effects: { effect: 'fire' },
});

/** Corps v2 : couper l'effet et éteindre (sinon le prochain allumage repartirait en feu). */
export const fireOffBody = () => ({ effects: { effect: 'no_effect' }, on: { on: false } });

/** La lampe v2 sait-elle faire le feu ? */
export const supportsFire = (v2Light) => (v2Light?.effects?.effect_values || v2Light?.effects?.status_values || []).includes('fire');

/**
 * « Allume la cheminée », « mets le feu de cheminée », « mode cheminée », « éteins la cheminée ».
 * La veillée (« lance la veillée ») a sa propre commande, traitée avant.
 * @returns 'on' | 'off' | null
 */
export function fireplaceCommand(text) {
    const t = norm(text).replace(/[^a-z0-9]+/g, ' ');
    if (!/\b(cheminee|feu de bois|un feu|le feu)\b/.test(t)) return null;
    if (/\bveillee\b/.test(t)) return null;
    // Une question (« la cheminée est allumée ? ») n'est pas un ordre
    if (/\b(est|c est) (allumee?|eteinte?)\b/.test(t)) return null;
    if (/\b(etein\w*|eteindre|coupe\w*|arret\w*|stop\w*)\b/.test(t)) return 'off';
    if (/\b(allume\w*|mets?|mettre|lance\w*|active\w*|demarre\w*|fais|faire|mode|ouvre)\b/.test(t)) return 'on';
    return null;
}
