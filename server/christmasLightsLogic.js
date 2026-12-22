// ── Ambiance Noël des lampes : ce qui se décide sans toucher à la maison ────
//
// Fonctions pures, testées dans christmasLightsLogic.test.js. christmasLights.js allume
// les lampes, fait vivre la guirlande et les scintillements, puis remet tout comme avant.
//
// Palette d'une vieille guirlande : rouge profond, vert sapin, or chaud. Jamais fête foraine.

/** En décembre seulement (calendrier, Noël, après Noël) : le bouton disparaît le 1er janvier. */
export const christmasLightsAvailable = (season) => ['advent', 'christmas', 'after'].includes(season?.phase);

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Couleurs (xy Hue) et intensités. */
export const XY = {
    red: [0.675, 0.315],
    green: [0.24, 0.62],
    gold: [0.53, 0.42],
};
export const BRI = { red: 190, green: 150, gold: 170, sparkle: 254, shelf: 100 };
export const WARM_CT = 500; // 2000 K : la cuisine en blanc très chaud
const CANDY_WHITE_CT = 370; // le blanc du sucre d'orge, un peu moins jaune

/** Pièces jamais touchées : lampes de passage et chambre d'amis. */
export const SKIP_ROOMS = /\b(entree|buanderie|chambre d.?amis)\b/;

/**
 * Le rôle de chaque lampe.
 * - fire : la table basse (vrai effet Hue « Feu de cheminée », 100 %)
 * - garland : le ruban du canapé, rouge → or → vert qui défilent
 * - swap : les Hue Play, un rouge et un vert qui échangent leurs couleurs
 * - gold : bibliothèque, armoire et toute autre lampe couleur (lumières de sapin)
 * - green : l'étagère, vert sapin tamisé
 * - off : le plafonnier
 * - warm : lampes sans couleur (blanc très chaud), dont la cuisine
 * - candy : le bar, rouge et blanc en alternance (lampe-signal : les alertes passent avant)
 * @param lights [{ id, name, color, ct, room }]
 * @param fireId id de la table basse si l'effet feu existe
 */
export function christmasPlan(lights = [], fireId = null) {
    const plan = { fire: null, garland: [], swap: [], gold: [], green: [], off: [], warm: [], candy: [] };
    for (const l of lights) {
        const name = norm(l.name);
        if (SKIP_ROOMS.test(norm(l.room)) || SKIP_ROOMS.test(name)) continue;
        if (fireId && l.id === fireId) plan.fire = l.id;
        else if (/plafon|plafond|suspension|lustre/.test(name)) plan.off.push(l.id);
        else if (!l.color) { if (l.ct) plan.warm.push(l.id); }
        else if (/\bbar\b/.test(name)) plan.candy.push(l.id);
        else if (/cuisine/.test(name)) plan.warm.push(l.id);
        else if (/strip|ruban|canape/.test(name)) plan.garland.push(l.id);
        else if (/\bplay\b/.test(name)) plan.swap.push(l.id);
        else if (/etagere/.test(name)) plan.green.push(l.id);
        else plan.gold.push(l.id);
    }
    return plan;
}

const xyState = (color, bri, transitiontime) => ({ xy: XY[color], bri, transitiontime });

/** Couleur d'une Play selon sa place (une sur deux rouge) et la phase de l'échange. */
export const swapColor = (index, phase) => ((index + phase) % 2 === 0 ? 'red' : 'green');

/** Les couleurs de la guirlande, dans l'ordre du défilé. */
export const GARLAND = ['red', 'gold', 'green', 'gold'];

/** Couleur de repos de chaque lampe animée, à l'instant donné (pour reprendre après un scintillement). */
export function restColor(plan, id, phase = 0) {
    if (plan.gold.includes(id)) return 'gold';
    if (plan.green.includes(id)) return 'green';
    const i = plan.swap.indexOf(id);
    if (i >= 0) return swapColor(i, phase);
    return null;
}

/** États de départ : tout s'allume (sauf le plafonnier, éteint), la table basse passe par fireplace.js. */
export function startStates(plan) {
    const out = [];
    const T = 30; // 3 s : un fondu doux
    for (const id of plan.off) out.push([id, { on: false, transitiontime: T }]);
    for (const id of plan.gold) out.push([id, { on: true, ...xyState('gold', BRI.gold, T) }]);
    for (const id of plan.green) out.push([id, { on: true, ...xyState('green', BRI.shelf, T) }]);
    plan.swap.forEach((id, i) => out.push([id, { on: true, ...xyState(swapColor(i, 0), BRI[swapColor(i, 0)], T) }]));
    plan.garland.forEach((id) => out.push([id, { on: true, ...xyState(GARLAND[0], BRI.red, T) }]));
    for (const id of plan.warm) out.push([id, { on: true, ct: WARM_CT, bri: 200, transitiontime: T }]);
    for (const id of plan.candy) out.push([id, { on: true, ...xyState('red', BRI.red, T) }]);
    return out;
}

// Rythmes (en tours de 2 s)
export const TICK_MS = 2000;
const GARLAND_EVERY = 4; // la guirlande change de couleur toutes les 8 s, en fondu de 6 s
const SWAP_EVERY = 15; // les Play échangent toutes les 30 s
const CANDY_EVERY = 10; // le bar alterne toutes les 20 s
const SPARKLE_EVERY = 4; // un scintillement toutes les ~8 s

/**
 * Ce qu'il faut envoyer au tour n. Les commandes n'allument jamais une lampe (pas de on:true) :
 * une lampe éteinte à l'interrupteur reste éteinte.
 * @param rand () => [0, 1)
 * @returns {{ sends: [id, state][], sparkle: { id, back } | null }}
 */
export function tickStates(plan, n, rand = Math.random) {
    const sends = [];
    if (n % GARLAND_EVERY === 0) {
        const color = GARLAND[(n / GARLAND_EVERY) % GARLAND.length];
        for (const id of plan.garland) sends.push([id, xyState(color, BRI[color], 60)]);
    }
    if (n % SWAP_EVERY === 0 && n > 0) {
        const phase = (n / SWAP_EVERY) % 2;
        plan.swap.forEach((id, i) => { const c = swapColor(i, phase); sends.push([id, xyState(c, BRI[c], 40)]); });
    }
    if (n % CANDY_EVERY === 0 && n > 0) {
        const red = (n / CANDY_EVERY) % 2 === 0;
        for (const id of plan.candy) sends.push([id, red ? xyState('red', BRI.red, 30) : { ct: CANDY_WHITE_CT, bri: 220, transitiontime: 30 }]);
    }
    let sparkle = null;
    const sparkles = [...plan.gold, ...plan.green, ...plan.swap];
    // Pas au même tour qu'un échange des Play, pour ne pas mélanger deux mouvements
    if (sparkles.length && n % SPARKLE_EVERY === 2 && rand() < 0.85) {
        const id = sparkles[Math.floor(rand() * sparkles.length)];
        sends.push([id, xyState('gold', BRI.sparkle, 3)]);
        const phase = Math.floor(n / SWAP_EVERY) % 2;
        const c = restColor(plan, id, phase);
        const bri = plan.green.includes(id) ? BRI.shelf : BRI[c];
        sparkle = { id, back: xyState(c, bri, 12) };
    }
    return { sends, sparkle };
}

/** Toutes les lampes que l'ambiance anime (hors table basse et plafonnier). */
export const animatedIds = (plan) => [...plan.garland, ...plan.swap, ...plan.gold, ...plan.green, ...plan.warm, ...plan.candy];

/**
 * « Mets l'ambiance de Noël », « lumières de Noël », « thème de Noël », « arrête l'ambiance de Noël ».
 * La musique de Noël et la veillée ont leurs propres phrases.
 * @returns 'start' | 'stop' | null
 */
export function christmasLightsCommand(text) {
    const t = norm(text);
    if (!/\bnoel\b/.test(t) || /\b(musique|chanson|playlist|radio|veillee)\b/.test(t)) return null;
    if (!/\b(ambiance|lumieres?|lampes?|theme|deco\w*|guirlandes?|mode)\b/.test(t)) return null;
    if (/\b(arret\w*|stop\w*|fin|termin\w*|coupe\w*|eteins?|enleve\w*|retire\w*)\b/.test(t)) return 'stop';
    return 'start';
}
