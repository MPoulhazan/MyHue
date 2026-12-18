// ── Cooper vu par la caméra : règles pures (testées dans cooperWatchLogic.test.js) ──

export const GRID_COLS = 32;
export const GRID_ROWS = 18;
/** Écart de luminosité (0–255, après mise au même niveau) qui fait d'une case une case « changée ». */
const CELL_DIFF = 18;
/** Un mouvement : au moins 1,5 % des cases changent… */
const MIN_CHANGED = 0.015;
/** …mais pas plus de 55 % : au-delà, c'est la lumière (lampe, soleil, vision de nuit), pas un chien. */
const MAX_CHANGED = 0.55;

/**
 * Luminosité moyenne de chaque case d'une grille GRID_COLS × GRID_ROWS.
 * @param data pixels RGBA (jpeg-js), w × h
 */
export function grayGrid(data, w, h, cols = GRID_COLS, rows = GRID_ROWS) {
    const sums = new Float64Array(cols * rows);
    const counts = new Uint32Array(cols * rows);
    // Un pixel sur deux suffit
    for (let y = 0; y < h; y += 2) {
        const r = Math.min(rows - 1, Math.floor((y * rows) / h));
        for (let x = 0; x < w; x += 2) {
            const c = Math.min(cols - 1, Math.floor((x * cols) / w));
            const i = (y * w + x) * 4;
            sums[r * cols + c] += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            counts[r * cols + c]++;
        }
    }
    return Array.from(sums, (s, k) => (counts[k] ? s / counts[k] : 0));
}

const mean = (a) => a.reduce((s, v) => s + v, 0) / (a.length || 1);

/**
 * Part des cases qui ont changé entre deux images, une fois les deux mises au même niveau
 * de luminosité (une lampe qui s'allume éclaircit tout, elle ne bouge pas).
 */
export function changedFraction(prev, next, skip = GRID_COLS) {
    if (!prev || !next || prev.length !== next.length) return 0;
    // La rangée du haut est sautée : l'horodatage de la caméra y change chaque seconde
    const a = prev.slice(skip);
    const b = next.slice(skip);
    const mp = mean(a) || 1;
    const mn = mean(b) || 1;
    let changed = 0;
    for (let k = 0; k < a.length; k++) {
        if (Math.abs((a[k] / mp) * 128 - (b[k] / mn) * 128) > CELL_DIFF) changed++;
    }
    return changed / (a.length || 1);
}

/** 'motion' : quelque chose a bougé · 'light' : la lumière a changé · null : rien. */
export function classifyChange(fraction) {
    if (fraction > MAX_CHANGED) return 'light';
    if (fraction >= MIN_CHANGED) return 'motion';
    return null;
}

const WHERE = ['canapé', 'sol', 'tapis', 'près de la fenêtre', 'autre'];
const DOING = ['dort', 'couché', 'assis', 'marche', 'joue'];

/** Réponse JSON du modèle de vision, nettoyée ; null si illisible. */
export function parseVision(text) {
    try {
        const j = JSON.parse(String(text).replace(/^```(?:json)?|```$/g, '').trim());
        return {
            dog: j.dog === true,
            person: j.person === true,
            where: WHERE.includes(j.where) ? j.where : null,
            doing: DOING.includes(j.doing) ? j.doing : null,
        };
    } catch {
        return null;
    }
}

const ago = (ms) => {
    const min = Math.round(ms / 60_000);
    if (min < 1) return 'à l’instant';
    if (min < 60) return `il y a ${min} min`;
    const h = Math.floor(min / 60);
    const m = min % 60;
    return `il y a ${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
};
const PLACE = { canapé: 'sur le canapé', sol: 'par terre', tapis: 'sur le tapis', 'près de la fenêtre': 'près de la fenêtre', autre: 'au salon' };

/** « Vu il y a 12 min sur le canapé, il dort. » */
export function seenLine(seen, now = Date.now()) {
    if (!seen?.at) return null;
    const where = PLACE[seen.where] || 'au salon';
    const doing = seen.doing === 'dort' ? ', il dort' : seen.doing === 'joue' ? ', il joue' : seen.doing === 'marche' ? ', il se promène' : '';
    return `Vu ${ago(now - seen.at)} ${where}${doing}.`;
}

/**
 * Résumé de l'absence, au retour : « Pendant votre absence (3 h), Cooper est passé 4 fois
 * devant la caméra, surtout sur le canapé. » null si l'absence a été courte.
 */
export function absenceSummary(sightings, from, to) {
    if (from == null || to - from < 45 * 60_000) return null;
    const hours = (to - from) / 3_600_000;
    const span = hours < 1.5 ? `${Math.round((to - from) / 60_000)} min` : `${Math.round(hours)} h`;
    if (!sightings.length) return `Pendant votre absence (${span}), Cooper n’est pas passé devant la caméra.`;
    const count = {};
    for (const s of sightings) if (s.where) count[s.where] = (count[s.where] || 0) + 1;
    const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0];
    const sleeps = sightings.filter((s) => s.doing === 'dort' || s.doing === 'couché').length;
    const times = sightings.length === 1 ? 'une fois' : `${sightings.length} fois`;
    const mostly = top ? `, surtout ${PLACE[top] || 'au salon'}` : '';
    const rest = sleeps > sightings.length / 2 ? ' Il a surtout fait la sieste.' : '';
    return `Pendant votre absence (${span}), Cooper est passé ${times} devant la caméra${mostly}.${rest}`;
}
