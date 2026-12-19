/**
 * Face Nuit de l'écran Dehors : logique pure (pas d'E/S), testée dans skyNightLogic.test.js.
 *
 * - nightVerdict : l'étiquette (« BON CIEL · 21 H À 1 H »), la phrase et le détail de la nuit
 * - cloudStory : quand les nuages partent ou reviennent
 * - refTime : l'instant où placer les astres sur la boussole
 */

const HOUR = 3600_000;

/** « 21 h » ou « 21 h 30 » (fuseau de la prévision). */
export const clockAt = (ts, offsetSec) => {
    const d = new Date(ts + offsetSec * 1000);
    const m = d.getUTCMinutes();
    const h = d.getUTCHours();
    if (h === 0 && !m) return 'minuit';
    return `${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
};
const badgeClock = (ts, offsetSec) => {
    const h = new Date(ts + offsetSec * 1000).getUTCHours();
    return h === 0 ? 'MINUIT' : `${h} H`;
};

const dark = (h) => h.sky !== 'day';
const cloudy = (h) => h.cloud != null && h.cloud >= 60;

/**
 * Les nuages pendant les heures sombres : toute la nuit, partent, reviennent, ou rien.
 * @returns {string|null}
 */
export const cloudStory = (hours, offsetSec) => {
    const night = hours.filter(dark).filter((h) => h.cloud != null);
    if (!night.length) return null;
    const isCloudy = night.map(cloudy);
    if (isCloudy.every(Boolean)) return 'Couvert toute la nuit.';
    if (!isCloudy.some(Boolean)) return night.every((h) => h.cloud <= 25) ? 'Ciel dégagé toute la nuit.' : 'Quelques nuages, sans gêner.';
    const parts = [];
    const clearAt = isCloudy[0] ? night.find((h, i) => !isCloudy[i]) : null;
    if (clearAt) parts.push(`Les nuages partent vers ${clockAt(clearAt.ts, offsetSec)}`);
    const firstClear = isCloudy.indexOf(false);
    const backIdx = isCloudy.findIndex((c, i) => c && i > firstClear);
    if (backIdx > 0) parts.push(`${parts.length ? 'et reviennent' : 'Les nuages arrivent'} vers ${clockAt(night[backIdx].ts, offsetSec)}`);
    return parts.length ? `${parts.join(' ')}.` : null;
};

/** Instant pour la boussole : début de la meilleure fenêtre, sinon maintenant s'il fait nuit, sinon 21 h. */
export const refTime = ({ window, hours, now }) => {
    if (window) return Math.max(window.from, now);
    const cur = hours.find((h) => now >= h.ts && now < h.ts + HOUR);
    if (cur && cur.sky !== 'day') return now;
    const evening = hours.find((h) => h.sky === 'night' && h.ts >= now) || hours.find((h) => h.sky !== 'day' && h.ts >= now);
    return evening ? evening.ts : now;
};

const height = (alt) => (alt >= 45 ? 'haute' : alt >= 20 ? 'assez haute' : 'basse');

/**
 * Verdict de la nuit.
 * @param sky { night: { hours, window, quality }, moon, planets, aurora, iss, offsetSec }
 * @returns {{ badge: string, tone: 'good'|'fair'|'bad'|'aurora', title: string, detail: string }}
 */
export const nightVerdict = (sky, now = Date.now()) => {
    const off = sky.offsetSec ?? 0;
    const { hours = [], window, quality } = sky.night || {};
    const planets = sky.planets || [];
    const moon = sky.moon || {};
    const nightHours = hours.filter(dark);
    const story = cloudStory(hours, off);
    const iss = (sky.iss || []).find((p) => p.end > now && p.start - now < 18 * HOUR && p.maxEl >= 30) || null;
    const moonUpInWindow = window ? hours.some((h) => h.ts >= window.from && h.ts < window.to && h.moonUp) : nightHours.some((h) => h.moonUp);

    const details = [];
    if (story) details.push(story);
    if (moon.fraction >= 0.7 && moonUpInWindow) details.push('La lune presque pleine éclaire fort : les étoiles faibles seront noyées, les planètes se verront bien.');
    else if (moon.fraction >= 0.35 && moonUpInWindow) details.push('La lune éclaire un peu : les étoiles les plus faibles seront difficiles.');
    else details.push('Pas de lune gênante : bonne nuit pour les étoiles.');
    if (iss) details.push(`La station spatiale passe à ${clockAt(iss.start, off)}, du ${iss.from} vers le ${iss.to}${iss.brightness ? `, ${iss.brightness}` : ''}.`);
    const detail = details.join(' ');

    // Aurores : ça passe avant tout
    if (sky.aurora?.level === 'alert' && sky.aurora.window) {
        const w = sky.aurora.window;
        return {
            badge: `AURORES · ${badgeClock(w.from, off)} À ${badgeClock(w.to, off)}`,
            tone: 'aurora',
            title: `Aurores possibles ce soir de ${clockAt(w.from, off)} à ${clockAt(w.to, off)} : regarde au nord, loin des lumières.`,
            detail,
        };
    }

    const best = planets[0] || null;
    if (!window) {
        const allCloudy = nightHours.length > 0 && nightHours.filter((h) => h.cloud != null).every(cloudy);
        if (allCloudy) {
            const behind = [moon.fraction != null ? `la lune à ${Math.round(moon.fraction * 100)} %` : null, ...planets.slice(0, 3).map((p) => p.name)].filter(Boolean);
            const hidden = behind.length ? `Derrière les nuages : ${behind.length > 1 ? `${behind.slice(0, -1).join(', ')} et ${behind[behind.length - 1]}` : behind[0]}.` : '';
            return { badge: 'COUVERT', tone: 'bad', title: 'Couvert cette nuit : rien à observer.', detail: [hidden, iss ? details[details.length - 1].replace('passe à', 'passera à') + ' Elle restera cachée si ça ne se dégage pas.' : ''].filter(Boolean).join(' ') };
        }
        const title = best
            ? `Ciel difficile cette nuit, mais ${best.name} se voit ${best.dir}${best.from != null ? ` dès ${clockAt(best.from, off)}` : ''}.`
            : 'Ciel difficile cette nuit : nuages ou lune trop présents pour les étoiles.';
        return { badge: 'CIEL DIFFICILE', tone: 'bad', title, detail };
    }

    const span = `${badgeClock(window.from, off)} À ${badgeClock(window.to, off)}`;
    const level = quality?.level === 'good' ? 'good' : 'fair';
    const badge = `${level === 'good' ? 'BON CIEL' : 'CIEL MOYEN'} · ${span}`;
    const go = clockAt(window.from, off);
    const visible = best && (best.from == null || best.from < window.to) ? best : null;
    const title = visible
        ? `Ce soir, sors vers ${go} : ${visible.name} ${visible.dir}, ${height(visible.alt)} et ${visible.mag <= -1.5 ? 'très brillante' : 'brillante'}.`
        : `Ce soir, ${level === 'good' ? 'bon ciel' : 'ciel correct'} de ${go} à ${clockAt(window.to, off)}.`;
    return { badge, tone: level, title, detail };
};
