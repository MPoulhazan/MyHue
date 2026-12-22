/**
 * Règles pures du compagnon pour le chauffage : quand une perte de chaleur mérite un message.
 *
 * Avec la thermopompe seule (pas de plinthes), rester 1 ° sous la consigne par grand froid est normal :
 * seules les vraies chutes préviennent, une fois par épisode, et la nuit seulement sous 16 °.
 */

export const DROP_MIN_C = 1.5; // baisse minimale en DROP_WINDOW_MIN alors que ça chauffe
export const DROP_WINDOW_MIN = 60;
export const COLD_C = 17; // sous ce seuil : message, chauffage ou pas
export const NIGHT_COLD_C = 16; // la nuit, rien au-dessus
export const REARM_RISE_C = 1; // l'épisode se termine quand la pièce a repris 1 ° depuis son plus bas

/**
 * Niveau d'une chute rapide de température d'une pièce.
 * @returns {'alert'|'journal'|null}
 */
export const dropLevel = ({ drop, temp, heatingOn, doorOpen, quiet, factor = 1 }) => {
    if (drop == null || temp == null || drop < DROP_MIN_C * factor) return null;
    if (doorOpen || !heatingOn) return 'journal'; // cause connue ou chauffage arrêté : simple trace
    if (quiet && temp >= NIGHT_COLD_C) return 'journal';
    return 'alert';
};

/** Niveau d'une pièce froide. @returns {'alert'|'journal'|null} */
export const coldLevel = ({ temp, quiet }) => {
    if (temp == null || temp >= COLD_C) return null;
    if (quiet && temp >= NIGHT_COLD_C) return 'journal';
    return 'alert';
};

/**
 * Un épisode (chute ou froid) est-il terminé ? Il faut que la pièce se soit réchauffée :
 * 1 ° au-dessus de son plus bas, et au-dessus du seuil de froid pour un épisode « froid ».
 */
export const episodeOver = ({ kind, low, temp }) => {
    if (temp == null || low == null) return false;
    if (temp < low + REARM_RISE_C) return false;
    return kind !== 'cold' || temp >= COLD_C;
};

/**
 * Suivi d'un épisode. Renvoie la décision et le nouvel état.
 * @param {{ low: number, sent: boolean } | undefined} episode
 * @param {{ level: 'alert'|'journal', temp: number }} finding
 * @returns {{ action: 'send'|'journal'|'skip', episode: { low: number, sent: boolean } }}
 */
export const episodeStep = (episode, { level, temp }) => {
    if (!episode) {
        return { action: level === 'alert' ? 'send' : 'journal', episode: { low: temp, sent: level === 'alert' } };
    }
    const next = { low: Math.min(episode.low, temp), sent: episode.sent };
    // Commencé en simple trace (la nuit, porte ouverte) puis devenu grave : on prévient, une fois
    if (!episode.sent && level === 'alert') return { action: 'send', episode: { ...next, sent: true } };
    return { action: 'skip', episode: next };
};
