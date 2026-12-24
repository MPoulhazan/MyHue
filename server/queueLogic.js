/**
 * Lecture aléatoire de la file : calculs purs (testés dans queueLogic.test.js).
 * Un « ordre » est la liste des positions actuelles, dans l'ordre voulu.
 */

/**
 * Mélange la file autour du titre en cours, qui continue sans coupure.
 * Les titres déjà entendus restent derrière lui ; tous les autres sont à suivre, mélangés
 * (y compris ceux d'avant, si la lecture a commencé au milieu de la playlist).
 * @param {Array<{ videoId: string }>} tracks file actuelle
 * @param {number} index titre en cours
 * @param {Set<string>} heard titres entendus depuis le début de la lecture
 */
export function shuffleOrder(tracks, index, heard = new Set(), rand = Math.random) {
    const others = tracks.map((_, i) => i).filter((i) => i !== index);
    const past = others.filter((i) => heard.has(tracks[i].videoId));
    const next = others.filter((i) => !heard.has(tracks[i].videoId));
    for (let i = next.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [next[i], next[j]] = [next[j], next[i]];
    }
    return [...past, index, ...next];
}

/** Remet la file dans son ordre d'origine ; un titre ajouté depuis et inconnu reste à la fin. */
export function originalOrder(tracks, original) {
    const left = new Map();
    tracks.forEach((t, i) => left.set(t.videoId, [...(left.get(t.videoId) || []), i]));
    const order = original.map((t) => left.get(t.videoId)?.shift()).filter((i) => i !== undefined);
    return [...order, ...[...left.values()].flat().sort((a, b) => a - b)];
}
