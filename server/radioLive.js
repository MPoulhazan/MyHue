/**
 * Ce que joue une radio en ce moment : l'API publique de Radio France (FIP, France Inter…),
 * sinon le titre ICY glissé dans le flux. Lu seulement quand l'écran le demande, gardé 25 s.
 */
import { cleanIcyTitle, parseIcyMeta, radioFranceTitle } from './radioCatalog.js';

const TTL_MS = 25_000;
const TIMEOUT_MS = 6_000;
const MAX_BYTES = 200_000;
const cache = new Map(); // stationId -> { at, title, pending }

const withTimeout = () => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    return { signal: ac.signal, abort: () => ac.abort(), done: () => clearTimeout(timer) };
};

const fromRadioFrance = async (id) => {
    const t = withTimeout();
    try {
        const r = await fetch(`https://api.radiofrance.fr/livemeta/pull/${id}`, { signal: t.signal });
        if (!r.ok) return null;
        return radioFranceTitle(await r.json());
    } finally { t.done(); }
};

// Lit le flux jusqu'au premier bloc de métadonnées, puis coupe
const fromIcy = async (url) => {
    const t = withTimeout();
    try {
        const r = await fetch(url, { headers: { 'Icy-MetaData': '1', 'User-Agent': 'MyHue/1.0' }, signal: t.signal });
        const metaint = Number(r.headers.get('icy-metaint'));
        if (!r.ok || !metaint || metaint > MAX_BYTES) { t.abort(); return null; }
        const reader = r.body.getReader();
        const chunks = [];
        let size = 0;
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            chunks.push(value);
            size += value.length;
            if (size > metaint) {
                const buf = Buffer.concat(chunks);
                const len = buf[metaint] * 16;
                if (buf.length >= metaint + 1 + len) {
                    t.abort();
                    return parseIcyMeta(buf.subarray(metaint + 1, metaint + 1 + len).toString('utf8'));
                }
            }
            if (size > MAX_BYTES) break;
        }
        t.abort();
        return null;
    } finally { t.done(); }
};

/** Titre en cours, ou null ; ne bloque jamais plus de 6 s, et une seule lecture à la fois par station. */
export async function nowOn(station) {
    if (!station || station.fmt === 'hls') return null;
    const hit = cache.get(station.id);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.title;
    if (hit?.pending) return hit.pending;
    const pending = (station.rf ? fromRadioFrance(station.rf) : fromIcy(station.url).then((raw) => cleanIcyTitle(raw, station.name)))
        .catch(() => null)
        .then((title) => { cache.set(station.id, { at: Date.now(), title }); return title; });
    cache.set(station.id, { ...(hit || { at: 0, title: null }), pending });
    return pending;
}

/** La valeur en cache tout de suite (sans attendre), et relance une lecture si elle est vieille. */
export function peek(station) {
    if (!station) return null;
    const hit = cache.get(station.id);
    if (!hit || Date.now() - hit.at >= TTL_MS) nowOn(station).catch(() => {});
    return hit?.title ?? null;
}
