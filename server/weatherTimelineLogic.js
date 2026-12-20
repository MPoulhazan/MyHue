/**
 * Frise météo de l'écran Dehors et du ruban de l'accueil : logique pure (pas d'E/S),
 * testée dans weatherTimelineLogic.test.js.
 *
 * - headline : la phrase-réponse (« Sec jusqu'à 15 h, puis neige : 2 à 4 cm d'ici 20 h »)
 * - soonFrom : les 2 prochaines heures au quart d'heure (« Pluie dans 30 min »)
 * - hoursFrom : les prochaines heures, avec jour/nuit
 * - markersFrom : départ, retour (jours de semaine), lever et coucher du soleil
 * - daysFrom : les 7 jours, week-end repéré
 */

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const QUARTER = 15 * 60_000;

const SNOW_CODES = [71, 73, 75, 77, 85, 86];
const ICE_CODES = [56, 57, 66, 67];
const DAY_SHORT = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];

const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

/** Heure locale « 15 h » ou « 15 h 30 » (fuseau de la prévision). */
export const clock = (ts, offsetSec) => {
    const d = new Date(ts + offsetSec * 1000);
    const m = d.getUTCMinutes();
    const h = d.getUTCHours();
    if (h === 0 && !m) return 'minuit';
    return `${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
};
const localDayStart = (ts, offsetSec) => Math.floor((ts + offsetSec * 1000) / DAY) * DAY - offsetSec * 1000;
const weekday = (ts, offsetSec) => new Date(ts + offsetSec * 1000).getUTCDay();

/** Type de précipitation d'une heure (ou d'un quart d'heure, seuil 0,1 mm) : null si sec. */
export const wetKind = (x, minPrecip = 0.2) => {
    const snow = x.snow ?? 0;
    const precip = x.precip ?? 0;
    const code = x.code ?? 0;
    const wet = precip >= minPrecip || snow >= minPrecip / 2 || ((x.rainProb ?? x.prob ?? 0) >= 70 && code >= 51);
    if (!wet) return null;
    if (ICE_CODES.includes(code) || (precip >= minPrecip && x.temp != null && x.temp <= 0.5 && snow < 0.1 && !SNOW_CODES.includes(code))) return 'ice';
    if (snow >= 0.1 || SNOW_CODES.includes(code)) return 'snow';
    return 'rain';
};

const KIND_WORD = { rain: 'pluie', snow: 'neige', ice: 'verglas' };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Quantité d'une averse : « 2 à 4 cm », « 3 mm », « quelques flocons ». */
export const amountText = (kind, run) => {
    if (kind === 'snow') {
        const cm = run.reduce((sum, x) => sum + (x.snow ?? 0), 0);
        if (cm < 0.5) return 'quelques flocons';
        const lo = Math.max(0, Math.floor(cm * 0.75));
        let hi = Math.ceil(cm * 1.25);
        if (hi <= lo) hi = lo + 1;
        return lo === 0 ? `moins de ${hi} cm` : `${lo} à ${hi} cm`;
    }
    const mm = run.reduce((sum, x) => sum + (x.precip ?? 0), 0);
    if (mm < 1) return 'faible';
    return `${Math.round(mm)} mm`;
};

/** Précipitation annoncée : le modèle en donne et la probabilité atteint 30 %. */
const LIKELY = 30;
export const likelyWet = (h) => Boolean(wetKind(h)) && (h.rainProb ?? 100) >= LIKELY;

/** Suite d'heures mouillées (probables) à partir de l'indice i. */
const runFrom = (hours, i) => {
    const kind = wetKind(hours[i]);
    let j = i;
    while (j + 1 < hours.length && likelyWet(hours[j + 1])) j++;
    return { kind, run: hours.slice(i, j + 1), end: hours[j].ts + HOUR };
};

/**
 * La phrase-réponse pour les 12 prochaines heures, et sa tonalité.
 * @param hours heures à venir, la première = l'heure en cours
 * @returns {{ text: string, tone: 'dry'|'rain'|'snow'|'ice' }}
 */
export const headline = (hours, now, offsetSec) => {
    const next = hours.filter((h) => h.ts + HOUR > now).slice(0, 24);
    if (!next.length) return { text: 'Prévision indisponible', tone: 'dry' };
    const within12 = next.slice(0, 12);
    const first = within12.findIndex(likelyWet);
    const temps = within12.map((h) => h.temp).filter((t) => t != null);
    const max = temps.length ? Math.round(Math.max(...temps)) : null;
    const min = temps.length ? Math.round(Math.min(...temps)) : null;
    const night = new Date(now + offsetSec * 1000).getUTCHours() >= 18;
    const tempTail = max == null ? '' : night ? `, jusqu’à ${fmtDeg(min)} cette nuit` : `, max ${fmtDeg(max)}`;

    if (first === -1) {
        const dryText = night ? 'Sec jusqu’à demain' : 'Sec toute la journée';
        const later = next.findIndex(likelyWet);
        if (later !== -1) return { text: `Sec pour 12 h, ${KIND_WORD[wetKind(next[later])]} vers ${clock(next[later].ts, offsetSec)}${tempTail}`, tone: 'dry' };
        const maybe = within12.find((h) => wetKind(h));
        if (maybe) return { text: `${dryText}, faible risque de ${KIND_WORD[wetKind(maybe)]} vers ${clock(maybe.ts, offsetSec)}${tempTail}`, tone: 'dry' };
        return { text: `${dryText}${tempTail}`, tone: 'dry' };
    }
    const { kind, run, end } = runFrom(within12, first);
    const amount = amountText(kind, run);
    const qty = amount === 'faible' ? ' faible' : amount === 'quelques flocons' ? ' : quelques flocons' : ` : ${amount}`;
    if (first === 0) {
        const stop = end >= within12[within12.length - 1].ts + HOUR ? 'pour la journée' : `jusqu’à ${clock(end, offsetSec)}`;
        return { text: `${cap(KIND_WORD[kind])}${qty} ${stop}${tempTail}`, tone: kind };
    }
    return {
        text: `Sec jusqu’à ${clock(within12[first].ts, offsetSec)}, puis ${KIND_WORD[kind]} jusqu’à ${clock(end, offsetSec)}${qty}`,
        tone: kind,
    };
};

const fmtDeg = (t) => `${String(t).replace('-', '−')}°`;

/**
 * Les 2 prochaines heures au quart d'heure.
 * @returns {{ quarters: object[], text: string, kind: string|null }}
 */
export const soonFrom = (quarters, now, offsetSec, horizonMin = 120) => {
    const next = quarters.filter((q) => q.ts + QUARTER > now && q.ts < now + horizonMin * 60_000)
        .map((q) => ({ ts: q.ts, precip: round1(q.precip ?? 0), snow: round1(q.snow ?? 0), prob: q.prob ?? 0, code: q.code ?? null, kind: wetKind({ ...q, rainProb: 0 }, 0.1) }));
    if (!next.length) return { quarters: [], text: null, kind: null };
    const hours = `${Math.round(horizonMin / 60)} prochaines heures`;
    const firstWet = next.findIndex((q) => q.kind);
    if (firstWet === -1) return { quarters: next, text: `Sec pour les ${hours}`, kind: null };
    const kind = next[firstWet].kind;
    if (firstWet === 0) {
        const dryAgain = next.findIndex((q) => !q.kind);
        const text = dryAgain === -1 ? `${cap(KIND_WORD[kind])} pour les ${hours} au moins` : `${cap(KIND_WORD[kind])} en ce moment, fin vers ${clock(next[dryAgain].ts, offsetSec)}`;
        return { quarters: next, text, kind };
    }
    const min = Math.max(15, Math.round((next[firstWet].ts - now) / 60_000 / 5) * 5);
    return { quarters: next, text: `${cap(KIND_WORD[kind])} dans ${min} min`, kind };
};

/** Le jour (soleil levé) d'un instant, d'après les levers et couchers. */
const isDayAt = (ts, days) => days.some((d) => ts >= d.sunrise && ts < d.sunset);

/** Les prochaines heures, la première = l'heure en cours. */
export const hoursFrom = (hours, days, now, offsetSec, count = 24) =>
    hours.filter((h) => h.ts + HOUR > now).slice(0, count).map((h) => ({
        ts: h.ts,
        hour: new Date(h.ts + offsetSec * 1000).getUTCHours(),
        temp: round1(h.temp),
        feels: round1(h.feels),
        rainProb: h.rainProb ?? 0,
        precip: round1(h.precip ?? 0),
        snow: round1(h.snow ?? 0),
        code: h.code,
        wind: Math.round(h.wind ?? 0),
        gust: Math.round(h.gust ?? 0),
        isDay: isDayAt(h.ts + HOUR / 2, days),
        kind: wetKind(h),
        likely: likelyWet(h),
    }));

/**
 * Repères dans la fenêtre : départ et retour (lundi au vendredi), lever et coucher du soleil.
 * @param outings heures locales [aller, retour], ex. [8, 17]
 */
export const markersFrom = ({ from, to, days, outings = [], offsetSec }) => {
    const out = [];
    for (let day = localDayStart(from, offsetSec); day < to; day += DAY) {
        const wd = weekday(day + 12 * HOUR, offsetSec);
        if (wd >= 1 && wd <= 5) {
            outings.forEach((hour, i) => {
                const ts = day + hour * HOUR;
                if (ts >= from && ts < to) out.push({ ts, kind: i === 0 ? 'depart' : 'retour', label: i === 0 ? 'Départ' : 'Retour' });
            });
        }
    }
    for (const d of days) {
        if (d.sunrise >= from && d.sunrise < to) out.push({ ts: d.sunrise, kind: 'sunrise', label: `Lever ${clock(d.sunrise, offsetSec)}` });
        if (d.sunset >= from && d.sunset < to) out.push({ ts: d.sunset, kind: 'sunset', label: `Coucher ${clock(d.sunset, offsetSec)}` });
    }
    return out.sort((a, b) => a.ts - b.ts);
};

/** Les 7 jours à partir d'aujourd'hui (la prévision commence la veille). */
export const daysFrom = (days, now, offsetSec, count = 7) => {
    const today = localDayStart(now, offsetSec);
    return days.filter((d) => d.ts >= today - HOUR).slice(0, count).map((d, i) => {
        const wd = weekday(d.ts + 12 * HOUR, offsetSec);
        const date = new Date(d.ts + 12 * HOUR + offsetSec * 1000).getUTCDate();
        return {
            ts: d.ts,
            label: i === 0 ? 'Aujourd’hui' : i === 1 ? 'Demain' : `${DAY_SHORT[wd]} ${date}`,
            short: `${DAY_SHORT[wd]} ${date}`,
            weekend: wd === 0 || wd === 6,
            code: d.code,
            min: d.min == null ? null : Math.round(d.min),
            max: d.max == null ? null : Math.round(d.max),
            rainProb: d.rainProb ?? 0,
            precip: round1(d.precip ?? 0),
            snow: round1(d.snow ?? 0),
            gust: d.gust == null ? null : Math.round(d.gust),
            sunrise: d.sunrise,
            sunset: d.sunset,
        };
    });
};

/**
 * Réponse de GET /api/weather/timeline.
 * @param forecast getForecast()
 * @param current { temperature, source } de la température partagée (outdoorReading)
 */
export const buildTimeline = ({ forecast, current = null, outings = [], now = Date.now(), hoursCount = 24 }) => {
    const off = forecast.offsetSec ?? 0;
    const hours = hoursFrom(forecast.hours || [], forecast.days || [], now, off, hoursCount);
    const c = forecast.current || {};
    const from = hours.length ? hours[0].ts : now;
    const to = hours.length ? hours[hours.length - 1].ts + HOUR : now;
    return {
        updatedAt: now,
        offsetSec: off,
        now: {
            temp: round1(current?.temperature ?? c.temperature_2m ?? null),
            feels: round1(c.apparent_temperature ?? null),
            code: c.weather_code ?? null,
            isDay: Boolean(c.is_day),
            wind: Math.round(c.wind_speed_10m ?? 0),
            gust: Math.round(c.wind_gusts_10m ?? 0),
            source: current?.source ?? 'météo',
        },
        headline: headline(forecast.hours || [], now, off),
        soon: soonFrom(forecast.quarters || [], now, off),
        hours,
        markers: markersFrom({ from, to, days: forecast.days || [], outings, offsetSec: off }),
        days: daysFrom(forecast.days || [], now, off),
    };
};

// ── « Avant de partir » : la carte du matin de l'accueil ─────────────────────

const LEG_WORD = { rain: 'pluie', snow: 'neige', ice: 'verglas' };

/** Une sortie (aller ou retour) : température, ressenti, vent, et ce qui tombe. */
const legOf = (h, label, offsetSec) => {
    const kind = likelyWet(h) ? wetKind(h) : null;
    return {
        ts: h.ts,
        label: `${label} · ${clock(h.ts, offsetSec).toUpperCase()}`,
        temp: Math.round(h.temp),
        feels: h.feels == null ? null : Math.round(h.feels),
        wind: Math.round(h.wind ?? 0),
        kind,
        rainProb: h.rainProb ?? 0,
        word: kind ? `${LEG_WORD[kind]} ${h.rainProb ?? 0} %` : 'sec',
    };
};

/**
 * Météo à l'aller et au retour d'un jour de semaine, tenue et étiquette (« Neige au retour »).
 * null le week-end, ou quand l'heure de retour est passée.
 * @param outings heures locales [aller, retour], ex. [8, 17]
 * @param outfits buildOutfits() de weather.js (day 'today', moment 'out' | 'back')
 */
export const departBrief = ({ forecast, outfits = [], outings = [8, 17], now = Date.now() }) => {
    const off = forecast?.offsetSec ?? 0;
    const hours = forecast?.hours || [];
    const day = localDayStart(now, off);
    const wd = weekday(day + 12 * HOUR, off);
    if (wd < 1 || wd > 5 || outings.length < 2) return null;
    const at = (hour) => hours.find((h) => h.ts === day + hour * HOUR);
    const out = at(outings[0]);
    const back = at(outings[1]);
    if (!out || !back || back.ts + HOUR <= now) return null;
    const aller = legOf(out, 'Aller', off);
    const retour = legOf(back, 'Retour', off);
    // Ce qui tombe pendant et après le retour : la quantité jusqu'à la fin de l'averse
    if (retour.kind) {
        const run = [];
        for (const h of hours.filter((x) => x.ts >= back.ts)) {
            if (!wetKind(h)) break;
            run.push(h);
        }
        const end = run.length ? run[run.length - 1].ts + HOUR : back.ts + HOUR;
        retour.detail = `${amountText(retour.kind, run)} d’ici ${clock(end, off)}`;
    } else {
        retour.detail = retour.feels != null ? `ressenti ${retour.feels}° · vent ${retour.wind}` : `vent ${retour.wind}`;
    }
    aller.detail = aller.kind ? `${amountText(aller.kind, [out])} vers ${clock(out.ts, off)}` : aller.feels != null ? `ressenti ${aller.feels}° · vent ${aller.wind}` : `vent ${aller.wind}`;

    let tag;
    let tone;
    if (aller.kind && retour.kind) { tag = `${cap(LEG_WORD[aller.kind])} à l’aller et au retour`; tone = 'warn'; }
    else if (retour.kind) { tag = `${cap(LEG_WORD[retour.kind])} au retour`; tone = 'warn'; }
    else if (aller.kind) { tag = `${cap(LEG_WORD[aller.kind])} à l’aller`; tone = 'warn'; }
    else { tag = 'Sec aller-retour'; tone = 'ok'; }

    const mine = outfits.filter((o) => o.day === 'today');
    const items = [...new Set(mine.flatMap((o) => o.items || []))].slice(0, 5);
    const tip = mine.map((o) => o.tip).find(Boolean) ?? null;
    return { aller, retour, tag, tone, items, tip, departAt: out.ts, until: out.ts + HOUR };
};
