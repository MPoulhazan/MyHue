/**
 * Maquette 3D de l'appartement (« maison de poupée ») : plan des pièces et place des lampes.
 *
 * data/house.json : { layout: { floors: [...] }, lamps: { [lightId]: { floor, x, z, h } } }
 * Le plan reste sur le Pi (dépôt public) : il arrive par PUT /api/house/layout.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { dataFile } from './dataDir.js';

const FILE = dataFile('house.json');

let state = { layout: null, lamps: {} };
try {
    if (existsSync(FILE)) state = { layout: null, lamps: {}, ...JSON.parse(readFileSync(FILE, 'utf8')) };
} catch (err) {
    console.warn('[Maquette] Fichier illisible, on repart de zéro:', err.message);
}

const save = () => {
    try {
        writeFileSync(FILE, JSON.stringify(state, null, 2), 'utf8');
    } catch (err) {
        console.error('[Maquette] Sauvegarde impossible:', err.message);
    }
};

const num = (v, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error('nombre attendu');
    return Math.min(max, Math.max(min, n));
};

export const get = () => state;

/** Plan complet (niveaux, murs, fenêtres, meubles) : validé grossièrement, il vient de nous. */
export const setLayout = (layout) => {
    if (!layout || !Array.isArray(layout.floors) || !layout.floors.length) throw new Error('floors manquant');
    state.layout = layout;
    save();
    return state;
};

/** Place une lampe Hue : niveau, position au sol (m), hauteur (m). */
export const placeLamp = (id, { floor, x, z, h }) => {
    const floors = (state.layout?.floors || []).map((f) => f.id);
    if (!floors.includes(floor)) throw new Error('niveau inconnu');
    state.lamps[String(id)] = { floor, x: num(x, -20, 40), z: num(z, -20, 40), h: num(h, 0, 4) };
    save();
    return state;
};

export const removeLamp = (id) => {
    delete state.lamps[String(id)];
    save();
    return state;
};
