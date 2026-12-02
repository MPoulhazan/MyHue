/** Capteurs muets : quand un thermomètre a décroché, et depuis combien de temps. */

// Un thermomètre Aqara envoie au moins une mesure par heure. Muet depuis 2 h, il a décroché
// (pile faible au froid, hors de portée) même si zigbee2mqtt le croit encore là.
export const THERMO_STALE_MS = 2 * 3600_000;

export const isStaleThermo = (type, lastSeen, now = Date.now()) =>
    type === 'temperature_humidity' && Boolean(lastSeen) && now - lastSeen > THERMO_STALE_MS;

/** Vraie durée du silence depuis la dernière mesure : « 7 h », « 3 jours ». */
export const silenceText = (lastUpdated, now = Date.now()) => {
    const last = lastUpdated ? Date.parse(lastUpdated) : NaN;
    if (!Number.isFinite(last)) return null;
    const hours = Math.floor((now - last) / 3_600_000);
    if (hours < 48) return `${hours} h`;
    return `${Math.floor(hours / 24)} jours`;
};
