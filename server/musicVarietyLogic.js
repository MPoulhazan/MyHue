/**
 * Variété musicale : de quoi sortir de la même playlist tous les jours.
 * Fonctions pures (testées) : journal des titres, mélange sans redites, playlist à redécouvrir,
 * radio de découverte, « Surprends-moi » et le bilan de la semaine.
 */

const DAY_MS = 86_400_000;
export const TRACK_KEEP_DAYS = 90;
export const TRACK_KEEP_MAX = 6000;

const keyOf = (e) => `${e.kind}:${e.id}`;

// --- Journal des titres ---

/**
 * Ajoute un titre entendu au journal. Le même titre noté deux fois en 10 min ne compte qu'une fois.
 * tracks : [{ t, v: videoId, s: 'kind:id' de la source }]
 */
export function appendTrack(tracks, { videoId, source = null }, now) {
    if (!/^[\w-]{11}$/.test(videoId || '')) return tracks;
    const recent = tracks.slice(-20).some((x) => x.v === videoId && now - x.t < 10 * 60_000);
    if (recent) return tracks;
    return [...tracks, { t: now, v: videoId, s: source }]
        .filter((x) => now - x.t < TRACK_KEEP_DAYS * DAY_MS)
        .slice(-TRACK_KEEP_MAX);
}

/** Les titres entendus depuis `since`. */
export const heardSince = (tracks, since) => new Set(tracks.filter((x) => x.t >= since).map((x) => x.v));

/**
 * Une file sans doublon, sans les titres entendus ces `days` derniers jours
 * (sauf s'il n'en resterait pas assez : on garde alors tout).
 */
export function freshMix(items, tracks, now, { days = 2, min = 15, cap = 100, shuffle = (a) => a } = {}) {
    const seen = new Set();
    const unique = items.filter((it) => it?.videoId && !seen.has(it.videoId) && seen.add(it.videoId));
    const heard = heardSince(tracks, now - days * DAY_MS);
    const fresh = unique.filter((it) => !heard.has(it.videoId));
    const pool = fresh.length >= min ? fresh : unique;
    return { tracks: shuffle(pool).slice(0, cap), skipped: unique.length - pool.length };
}

/** Combien de titres d'une liste n'ont jamais été joués ici. */
export const unseenCount = (items, tracks) => {
    const all = new Set(tracks.map((x) => x.v));
    return items.filter((it) => !all.has(it.videoId)).length;
};

// --- Sources : dernière écoute et nouveauté ---

/** Dernière écoute de chaque source (« kind:id » → instant). */
export function lastPlayed(entries) {
    const out = {};
    for (const e of entries) if (!out[keyOf(e)] || e.t > out[keyOf(e)]) out[keyOf(e)] = e.t;
    return out;
}

/** Poids de nouveauté : 0 juste après une écoute, près de 1 au bout de trois semaines. Jamais jouée : 1. */
export const novelty = (last, now) => (last == null ? 1 : 1 - Math.exp(-Math.max(0, now - last) / (7 * DAY_MS)));

/**
 * Playlists à redécouvrir : pas lancées depuis 3 semaines. Les plus aimées (plusieurs jours d'écoute)
 * et les plus oubliées d'abord ; une playlist lancée une seule fois passe après.
 */
export function rediscoverList(entries, now, { minAgeDays = 21, exclude = [] } = {}) {
    const groups = new Map();
    for (const e of entries) {
        if (e.kind !== 'playlist' || e.t > now || exclude.includes(keyOf(e))) continue;
        const g = groups.get(keyOf(e)) || { entry: e, days: new Set(), last: 0 };
        if (e.t >= g.last) { g.last = e.t; g.entry = e; }
        g.days.add(new Date(e.t).toISOString().slice(0, 10));
        groups.set(keyOf(e), g);
    }
    return [...groups.values()]
        .map((g) => ({ ...g, ageDays: Math.floor((now - g.last) / DAY_MS) }))
        .filter((g) => g.ageDays >= minAgeDays)
        // Lancée une seule fois : candidate quand même, mais derrière celles qu'on a aimées plusieurs jours
        .map((g) => ({ g, score: (g.days.size >= 2 ? g.days.size : 0.5) * Math.min(1, g.ageDays / 60) }))
        .sort((a, b) => b.score - a.score)
        .map(({ g }) => {
            const { kind, id, name, thumbnail } = g.entry;
            return {
                kind, id, name, thumbnail: thumbnail || null, ageDays: g.ageDays, days: g.days.size,
                reason: g.days.size >= 2
                    ? `Pas écoutée depuis ${g.ageDays} jours, lancée ${g.days.size} jours avant ça`
                    : `Lancée une seule fois, il y a ${g.ageDays} jours`,
            };
        });
}

// --- Découverte : une radio YouTube née d'un titre aimé ---

/**
 * Le titre qui servira de graine : un J'aime pas encore utilisé ces 14 derniers jours.
 * Sans J'aime (pas de compte YouTube), un titre souvent entendu ici.
 */
export function pickSeed(liked, tracks, usedSeeds, now, rnd = Math.random) {
    const used = new Set(Object.entries(usedSeeds || {}).filter(([, t]) => now - t < 14 * DAY_MS).map(([v]) => v));
    const pool = (liked || []).filter((it) => it?.videoId && !used.has(it.videoId));
    if (pool.length) return { ...pool[Math.floor(rnd() * pool.length)], from: 'liked' };
    const counts = new Map();
    for (const x of tracks) if (!used.has(x.v)) counts.set(x.v, (counts.get(x.v) || 0) + 1);
    const top = [...counts.entries()].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 10);
    if (!top.length) return null;
    return { videoId: top[Math.floor(rnd() * top.length)][0], title: null, from: 'often' };
}

/** La carte « Découverte » d'après la radio obtenue. */
export function discoveryCard(seed, mix, tracks) {
    if (!seed || !mix?.length) return null;
    const unseen = unseenCount(mix, tracks);
    const title = seed.title || mix[0]?.title || 'un titre';
    return {
        kind: 'mix', id: seed.videoId, name: `Radio · ${title}`, thumbnail: mix[0]?.thumbnail || null,
        total: mix.length, unseen,
        reason: `${seed.from === 'liked' ? 'Née d’un de tes J’aime' : 'Née d’un titre que tu écoutes souvent'} : ${mix.length} titres, dont ${unseen} jamais joués ici`,
    };
}

// --- « Surprends-moi » ---

/**
 * Tire une source au sort, en favorisant ce qui n'a pas joué depuis longtemps.
 * candidates : [{ kind, id, ..., last?: instant, boost?: nombre }]
 */
export function surprisePick(candidates, now, rnd = Math.random) {
    const weighted = candidates
        .map((c) => ({ c, w: novelty(c.last, now) * (c.boost ?? 1) }))
        .filter((x) => x.w > 0.05);
    if (!weighted.length) return candidates[0] || null;
    let r = rnd() * weighted.reduce((s, x) => s + x.w, 0);
    for (const x of weighted) {
        r -= x.w;
        if (r <= 0) return x.c;
    }
    return weighted[weighted.length - 1].c;
}

// --- Le bilan de la semaine ---

/** Sources et titres des 7 derniers jours, et une phrase pour l'écran. */
export function weekStats(entries, tracks, now) {
    const since = now - 7 * DAY_MS;
    const week = entries.filter((e) => e.t >= since && e.t <= now);
    const counts = new Map();
    for (const e of week) {
        const c = counts.get(keyOf(e)) || { name: e.name || e.id, kind: e.kind, count: 0 };
        c.count++;
        counts.set(keyOf(e), c);
    }
    const top = [...counts.values()].sort((a, b) => b.count - a.count)[0] || null;
    const before = new Set(tracks.filter((x) => x.t < since).map((x) => x.v));
    const weekTracks = new Set(tracks.filter((x) => x.t >= since && x.t <= now).map((x) => x.v));
    const newTracks = [...weekTracks].filter((v) => !before.has(v)).length;
    const sources = counts.size;
    let text = null;
    if (sources === 1 && top) text = `Cette semaine : seulement ${top.name}, ${top.count} fois`;
    else if (sources > 1 && top) text = `Cette semaine : ${sources} sources, dont ${top.name} ${top.count} fois`;
    if (text && weekTracks.size) text += ` · ${newTracks} titre${newTracks > 1 ? 's' : ''} nouveau${newTracks > 1 ? 'x' : ''}`;
    // Une seule source qui revient sans cesse : l'écran pousse vers autre chose
    const repetitive = Boolean(top && top.count >= 4 && top.count / Math.max(1, week.length) >= 0.6);
    return { sources, plays: week.length, top, tracks: weekTracks.size, newTracks, repetitive, text };
}

