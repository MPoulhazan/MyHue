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

/** Luminosité des autres effets (%) : assez pour danser, pas assez pour éblouir sous la table. */
export const FIRE_BRIGHTNESS = 70;

/**
 * Le feu tel que réglé dans l'appli Hue le 2026-11-30 (lu sur le pont) : bas, orange profond, flammes
 * un peu vives. Couleur et vitesse passent par effects_v2 ; sans effects_v2, l'effet par défaut.
 */
export const FIRE = { brightness: 19.76, xy: { x: 0.58, y: 0.38 }, speed: 0.6349 };

/** Sans l'effet natif (vieux firmware) : un orange bien chaud, fixe. */
export const FALLBACK_STATE = { on: true, xy: [FIRE.xy.x, FIRE.xy.y], bri: 50, transitiontime: 10 };

/** Montée du feu (ms) : la lampe éteinte part du noir, sans repasser par sa dernière intensité. */
export const FIRE_FADE_MS = 1500;

/** Corps v2 : la braise d'abord, allumée en fondu jusqu'au niveau du feu, sans effet encore. */
export const fireWarmupBody = () => ({
    on: { on: true },
    dimming: { brightness: FIRE.brightness },
    dynamics: { duration: FIRE_FADE_MS },
});

/** Le feu prend : une fois l'effet lancé, il monte jusqu'à pleine intensité (souhait du 2026-12-02). */
export const FIRE_FULL = 100;
export const FIRE_RISE_MS = 5000;
export const fireRiseBody = () => ({ dimming: { brightness: FIRE_FULL }, dynamics: { duration: FIRE_RISE_MS } });

/** Corps v2 : allumer en feu de cheminée (avec couleur et vitesse si la lampe connaît effects_v2). */
export const fireOnBody = (v2Light = null) => ({
    on: { on: true },
    dimming: { brightness: FIRE.brightness },
    ...(v2Light?.effects_v2
        ? { effects_v2: { action: { effect: 'fire', parameters: { color: { xy: FIRE.xy }, speed: FIRE.speed } } } }
        : { effects: { effect: 'fire' } }),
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

// ── Autres effets natifs du ruban ───────────────────────────────────────────

/** Effets Hue v2 → mots compris et nom dit à voix haute. */
export const EFFECTS = [
    { id: 'candle', label: 'bougie', words: /\bbougies?\b/ },
    { id: 'sparkle', label: 'étincelles', words: /\b(etincelles?|scintill\w*|paillettes?)\b/ },
    { id: 'underwater', label: 'sous l’eau', words: /\b(sous l eau|ocean|aquarium)\b/ },
    { id: 'cosmos', label: 'cosmos', words: /\b(cosmos|galaxie|etoiles?|espace)\b/ },
    { id: 'prism', label: 'prisme', words: /\b(prisme|arc en ciel)\b/ },
    { id: 'opal', label: 'opale', words: /\bopale?\b/ },
    { id: 'glisten', label: 'miroitement', words: /\b(miroit\w*|reflets?)\b/ },
    { id: 'sunbeam', label: 'rayon de soleil', words: /\brayons? de soleil\b/ },
    { id: 'enchant', label: 'enchantement', words: /\b(enchant\w*|magique)\b/ },
];

export const effectLabel = (id) => (id === 'fire' ? 'feu de cheminée' : EFFECTS.find((e) => e.id === id)?.label || id);

/**
 * « Table basse en bougie », « mets l'effet sous l'eau », « effet cosmos », « enlève l'effet ».
 * Il faut « table basse », « ruban » ou « effet » : la scène « Bougie » du salon garde sa phrase.
 * @returns { effect: string } | null  (effect 'no_effect' = la lampe reste allumée, sans effet)
 */
export function effectCommand(text) {
    const t = norm(text).replace(/[^a-z0-9]+/g, ' ');
    if (!/\b(table basse|ruban|effets?)\b/.test(t)) return null;
    if (/\b(enleve\w*|retire\w*|sans|arret\w*|stop\w*|coupe\w*)\b/.test(t) && /\beffets?\b/.test(t)) return { effect: 'no_effect' };
    const hit = EFFECTS.find((e) => e.words.test(t));
    return hit ? { effect: hit.id } : null;
}

// ── Retour de la balade de Cooper par temps froid ───────────────────────────

export const RETURN_WINDOW = { from: 16 * 60 + 30, to: 19 * 60 }; // minutes depuis minuit
export const COLD_BELOW = 5; // °C dehors
export const WALK_MIN_MS = 10 * 60_000; // une sortie plus courte n'est pas une balade (poubelles, colis)
export const WALK_MAX_MS = 3 * 3600_000;

/**
 * La porte d'entrée s'ouvre : est-ce le retour de balade qui mérite un feu ?
 * - entre 16 h 30 et 19 h, moins de 5 °C dehors, pas déjà fait aujourd'hui ;
 * - la maison était vide (téléphones partis), ou la porte s'était ouverte 10 min à 3 h plus tôt (la sortie).
 */
export function shouldLightOnReturn({ minutes, outdoorTemp, wasEmpty, prevDoorAt, now, doneToday }) {
    if (doneToday) return false;
    if (minutes < RETURN_WINDOW.from || minutes >= RETURN_WINDOW.to) return false;
    if (typeof outdoorTemp !== 'number' || outdoorTemp >= COLD_BELOW) return false;
    if (wasEmpty) return true;
    const away = prevDoorAt ? now - prevDoorAt : 0;
    return away >= WALK_MIN_MS && away <= WALK_MAX_MS;
}

// ── Mode cinéma (projecteur) ────────────────────────────────────────────────

export const CINEMA_BRI = 51; // 20 %
export const CINEMA_FROM = 17 * 60; // le soir seulement

/**
 * Plan du mode cinéma : les lampes allumées passent à 20 %, l'étagère s'éteint.
 * Pièces de passage (entrée, buanderie) et lampes éteintes : on ne touche pas.
 * @param lights [{ id, name, on, dimmable }]
 */
export function cinemaPlan(lights = []) {
    const plan = { dim: [], off: [] };
    for (const l of lights) {
        if (!l.on) continue;
        const name = norm(l.name);
        if (/\b(entree|buanderie)\b/.test(name)) continue;
        if (/\betagere\b/.test(name)) plan.off.push(l.id);
        else if (l.dimmable) plan.dim.push(l.id);
    }
    return plan;
}

/** C'est le soir : de 17 h à 4 h du matin, ou plus tôt si la nuit est déjà tombée. */
export const isEvening = (minutes, dark = false) => dark === true || minutes >= CINEMA_FROM || minutes < 4 * 60;

/**
 * « Sors du mode cinéma », « arrête le mode cinéma », « fin du cinéma ».
 * Pendant une séance, « remets la lumière normale » veut dire la même chose.
 * @returns 'exit' | null
 */
export function cinemaCommand(text, active = false) {
    const t = norm(text).replace(/[^a-z0-9]+/g, ' ');
    if (/\bcinema\b/.test(t)) {
        if (/\b(est|c est) (actif|active|allume)\b/.test(t)) return null;
        return /\b(sor\w*|quitt\w*|arret\w*|stop\w*|fin|termin\w*|desactiv\w*|coupe\w*|enleve\w*|annule\w*|plus de)\b/.test(t) ? 'exit' : null;
    }
    if (active && /\b(lumieres?|eclairage) (normale?s?|habituel\w*|d avant)\b/.test(t)) return 'exit';
    return null;
}

/** Carte « Cinéma » de l'accueil : seulement pendant une séance, pour remettre la lumière. */
export function cinemaRelevance(status) {
    if (status?.active) return { id: 'cinema', relevance: 'now', summary: 'lumières tamisées', until: null };
    return { id: 'cinema', relevance: 'hidden', summary: status?.dismissed ? 'lumière remise' : 'pas de séance', until: null };
}
