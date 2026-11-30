/**
 * Cuisinière : logique pure (testée dans stoveLogic.test.js).
 *
 * La sonde est sur la hotte : elle ne voit pas la plaque, mais la chaleur qui monte.
 * - Allumée : la hotte dépasse la pièce (plus son écart habituel) de `onDelta`°,
 *   ou grimpe de `riseDelta`° en 10 min.
 * - Éteinte : l'écart redescend sous `offDelta`°.
 * - Refroidit : encore chaude, mais la hotte a perdu au moins `coolShare` de sa chaleur (et
 *   `coolMinDrop`°) depuis son pic, et continue de descendre (nouveau creux il y a moins de
 *   `coolStaleMin` min). Un four a beaucoup d'inertie : l'écart met longtemps à passer sous
 *   `offDelta`. Pendant ce temps, pas d'alerte. Un four ou une plaque oubliés restent stables
 *   ou remontent : l'alerte revient.
 * - L'eau bout : l'humidité de la hotte bondit de `boilJump` points en 10 min.
 * L'écart habituel hotte − pièce s'apprend tout seul quand rien ne chauffe.
 */

export const DEFAULTS = {
    onDelta: 2.5,
    riseDelta: 1.5,
    offDelta: 1.2,
    minOnMin: 5, // pas d'extinction dans les 5 premières minutes (anti-clignotement)
    boilJump: 8,
    boilCooldownMin: 30,
    awayAfterMin: 3,
    awayRepeatMin: 20,
    longCookMin: 90,
    longRepeatMin: 60,
    coolShare: 0.4, // part de la chaleur (pic − référence) déjà perdue
    coolMinDrop: 1.5, // et au moins tant de degrés sous le pic
    coolStaleMin: 30, // plus de nouveau creux depuis 30 min = elle ne refroidit plus
};

const WINDOW_MS = 10 * 60_000;

export const initialState = () => ({ on: false, since: null, offset: 1, peak: null, low: null, lowAt: null, cooling: false, lastBoilAt: 0 });

const OFF = { on: false, since: null, peak: null, low: null, lowAt: null, cooling: false };

/** Plus petite valeur de `prop` sur les 10 dernières minutes (hors mesure courante). */
const minRecent = (samples, prop, now) => {
    const vals = samples.filter((s) => s.ts >= now - WINDOW_MS && s.ts < now && s[prop] != null).map((s) => s[prop]);
    return vals.length ? Math.min(...vals) : null;
};

/**
 * Un pas d'analyse.
 * @param state état précédent (initialState)
 * @param p { stove, humidity, indoor, samples: [{ ts, t, h }], now }
 * @returns {{ state, events: ('start'|'stop'|'boil')[] }}
 */
export const step = (state, { stove, humidity = null, indoor = null, samples = [], now = Date.now() }, cfg = DEFAULTS) => {
    const s = { ...state };
    const events = [];
    if (stove == null) return { state: s, events };

    const minT = minRecent(samples, 't', now);
    const rise = minT != null ? stove - minT : 0;
    // Sans sonde de pièce : la hotte se compare à elle-même (plus basse valeur récente)
    const base = indoor != null ? indoor + s.offset : minT ?? stove;
    const delta = stove - base;

    if (!s.on) {
        // Rien ne chauffe : l'écart hotte − pièce sert de référence (glisse lentement)
        if (indoor != null && Math.abs(stove - indoor - s.offset) < 2) s.offset = s.offset * 0.95 + (stove - indoor) * 0.05;
        if (delta >= cfg.onDelta || rise >= cfg.riseDelta) {
            Object.assign(s, { on: true, since: now, peak: stove, low: stove, lowAt: now, cooling: false });
            events.push('start');
        }
    } else {
        // low : creux depuis le pic ou la dernière remontée ; lowAt : heure du dernier nouveau creux
        // (null au pic et à une remontée : il faut redescendre pour parler de refroidissement)
        if (s.peak == null || stove >= s.peak) Object.assign(s, { peak: stove, low: stove, lowAt: null });
        else if (s.low == null || stove < s.low) Object.assign(s, { low: stove, lowAt: now });
        else if (stove - s.low >= cfg.riseDelta) Object.assign(s, { low: stove, lowAt: null });

        if (delta <= cfg.offDelta && now - s.since >= cfg.minOnMin * 60_000) {
            Object.assign(s, OFF);
            events.push('stop');
        } else {
            const excess = s.peak - base;
            const shed = s.peak - stove;
            const falling = s.lowAt != null && now - s.lowAt <= cfg.coolStaleMin * 60_000;
            const cooling = excess > 0 && shed >= cfg.coolMinDrop && shed >= cfg.coolShare * excess && falling;
            if (cooling !== s.cooling) {
                s.cooling = cooling;
                events.push(cooling ? 'cooling' : 'reheat');
            }
        }
    }

    const minH = minRecent(samples, 'h', now);
    if (humidity != null && minH != null && humidity - minH >= cfg.boilJump && now - s.lastBoilAt >= cfg.boilCooldownMin * 60_000) {
        s.lastBoilAt = now;
        events.push('boil');
    }
    return { state: s, events };
};

/**
 * Alerte « cuisinière oubliée » à envoyer maintenant, ou null.
 * @param p { on, since, away (personne / mode garde), awaySince, lastAwayAlertAt, lastLongAlertAt, mutedUntil, now }
 */
export const alertDue = ({ on, since, cooling = false, away, awaySince, lastAwayAlertAt = 0, lastLongAlertAt = 0, mutedUntil = 0, now = Date.now() }, cfg = DEFAULTS) => {
    if (!on || !since || cooling || now < mutedUntil) return null;
    const awayFor = away && awaySince ? (now - Math.max(awaySince, since)) / 60_000 : 0;
    if (away && awayFor >= cfg.awayAfterMin && now - lastAwayAlertAt >= cfg.awayRepeatMin * 60_000) return 'away';
    const cooking = (now - since) / 60_000;
    if (!away && cooking >= cfg.longCookMin && now - lastLongAlertAt >= cfg.longRepeatMin * 60_000) return 'long';
    return null;
};

const hm = (ts, tz) => new Date(ts).toLocaleTimeString('fr-CA', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(':', ' h ');
const dur = (ms) => {
    const min = Math.round(ms / 60_000);
    return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`;
};
const fmt = (n) => String(Math.round(n * 10) / 10).replace('.', ',');

export const alertText = (kind, { since, stove, now = Date.now(), tz = 'America/Toronto' }) =>
    kind === 'away'
        ? `🔥 Personne à la maison et la cuisinière est encore chaude : ${fmt(stove)}° sur la hotte, allumée depuis ${hm(since, tz)}. Une plaque ou le four oublié ?`
        : `⏲️ La cuisinière chauffe depuis ${dur(now - since)} (${fmt(stove)}° sur la hotte). Tout va bien ?`;

/** Contexte ajouté à l'alarme fumée (n'atténue jamais l'alerte). */
export const smokeContext = ({ on, since, stove, now = Date.now() }) =>
    on && since ? `🍳 La cuisinière chauffe depuis ${dur(now - since)} (${fmt(stove)}° sur la hotte).` : '🍳 La cuisinière ne chauffe pas en ce moment.';

export const statusText = ({ on, since, cooling = false, now = Date.now() }) => (on && cooling ? 'éteinte, la hotte refroidit' : on && since ? `allumée depuis ${dur(now - since)}` : 'éteinte');
