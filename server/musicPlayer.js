/**
 * Lecteur de musique : lance une radio, une playlist, une ambiance, un mix ou une sélection sur une enceinte,
 * tient la file d'attente, la minuterie, le changement de pièce, et nourrit le journal des habitudes.
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import * as cast from './castService.js';
import * as yt from './youtubeService.js';
import { getYtDlpAudioUrl } from './ytdlp.js';
import { dataFile } from './dataDir.js';
import * as habits from './musicHabits.js';
import { christmasMusicOn, christmasDefault } from './christmasMusic.js';
import * as variety from './musicVarietyLogic.js';
import * as catalog from './radioCatalog.js';
import * as live from './radioLive.js';
import { shuffleOrder, originalOrder } from './queueLogic.js';

const TZ = process.env.TZ || 'America/Toronto';
const readJsonSafe = (file) => { try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf-8')) : null; } catch { return null; } };

const PORT = Number(process.env.AGENT_PORT || 5174);
const MAX_QUEUE = 100;
const VIDEO_ID = /^[\w-]{11}$/;

// Toutes les radios : le catalogue (server/radioCatalog.js) et celles ajoutées depuis Radio Browser
export const RADIOS = catalog.STATIONS;
const RADIOS_FILE = dataFile('radios.json');
// { favorites: [id], custom: [station] }
let radioPrefs = (() => {
    const saved = readJsonSafe(RADIOS_FILE);
    return { favorites: Array.isArray(saved?.favorites) ? saved.favorites : [...catalog.DEFAULT_FAVORITES], custom: Array.isArray(saved?.custom) ? saved.custom : [] };
})();

/** Une radio par son id : catalogue ou ajoutée à la main. */
export const findRadio = (id) => RADIOS.find((r) => r.id === id) || radioPrefs.custom.find((r) => r.id === id) || null;

/** Les radios du moment : celle de Noël n'existe qu'en saison. */
export const radiosNow = (now = Date.now()) => RADIOS.filter((r) => !r.seasonal || christmasMusicOn(now, TZ));

const publicRadio = (r) => ({ id: r.id, name: r.name, sub: r.sub || '', description: r.sub || '', region: r.region, type: r.type, ...(r.custom ? { custom: true } : {}) });

/** Les favoris, dans l'ordre choisi (ceux qui n'existent plus ou hors saison sont sautés). */
export const favoriteRadios = (now = Date.now()) => {
    const seasonOk = (r) => !r.seasonal || christmasMusicOn(now, TZ);
    return radioPrefs.favorites.map(findRadio).filter((r) => r && seasonOk(r)).map(publicRadio);
};

/** Tout pour le panneau « Toutes les radios ». */
export const radioCatalog = (now = Date.now()) => ({
    regions: catalog.REGIONS,
    types: catalog.TYPES,
    stations: [...radiosNow(now), ...radioPrefs.custom].map(publicRadio),
    favorites: radioPrefs.favorites,
});

/** Ajoute ou retire un favori ; une radio de Radio Browser est gardée avec son flux. */
export function setFavorite(id, on, station = null) {
    let known = findRadio(id);
    if (!known && on && station && String(id).startsWith('rb:')) {
        known = catalog.cleanCustom(station);
        if (!known || known.id !== id) throw new Error('Invalid station');
        radioPrefs.custom = [...radioPrefs.custom.filter((r) => r.id !== id), known];
    }
    if (!known) throw new Error('Unknown radio');
    const rest = radioPrefs.favorites.filter((f) => f !== id);
    if (on && rest.length >= catalog.MAX_FAVORITES) throw new Error(`${catalog.MAX_FAVORITES} favoris au plus`);
    radioPrefs.favorites = on ? [...rest, id] : rest;
    // Une radio ajoutée qu'on retire des favoris n'a plus de raison d'être gardée
    if (!on && known.custom) radioPrefs.custom = radioPrefs.custom.filter((r) => r.id !== id);
    writeJson(RADIOS_FILE, radioPrefs);
    return radioCatalog();
}

/** Ce que joue la radio en cours (titre ou émission), sans attendre le réseau. */
export function radioLiveTitle() {
    const st = state();
    if (st.source?.kind !== 'radio') return null;
    return live.peek(findRadio(st.source.id));
}

// Une ambiance joue la playlist qu'on lui a associée (mélangée), sinon sa radio
export const MOODS = [
    { id: 'zen', name: 'Zen', hint: 'Piano, nappes, réveil doux', radio: 'piano' },
    { id: 'focus', name: 'Focus', hint: 'Lo-fi, électro calme', radio: 'lofi' },
    { id: 'energie', name: 'Énergie', hint: 'Pour le ménage ou le sport', radio: 'electronic' },
    { id: 'diner', name: 'Dîner', hint: 'Jazz, soul, bossa', radio: 'jazz' },
    { id: 'soiree', name: 'Soirée', hint: 'Détente entre amis', radio: 'chillout' },
    { id: 'dodo', name: 'Dodo', hint: 'S’arrête tout seul après 45 min', radio: 'ambient', sleepMinutes: 45 },
    // De fin novembre au 31 décembre seulement ; sans playlist, la radio des crooners de Noël
    { id: 'noel', name: 'Noël', hint: 'Les crooners de Noël en direct', radio: 'noel', seasonal: true },
];

const readJson = (file, fallback) => {
    try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf-8')) : fallback; } catch { return fallback; }
};
const writeJson = (file, data) => {
    try { writeFileSync(file, JSON.stringify(data)); } catch (err) { console.error(`music: cannot write ${file}`, err?.message); }
};

// --- Playlists associées aux ambiances ---
const MOODS_FILE = dataFile('music-moods.json');
// moodId -> [{ id, name }] ; l'ancien format (une seule playlist) est repris tel quel
const linksOf = (v) => (Array.isArray(v) ? v : v?.playlistId ? [{ id: v.playlistId, name: v.playlistName || v.playlistId }] : []);
let moodLinks = Object.fromEntries(Object.entries(readJson(MOODS_FILE, {})).map(([k, v]) => [k, linksOf(v)]));

/** Les ambiances du moment : « Noël » n'existe qu'en saison. Chacune mélange toutes ses playlists. */
export const getMoods = (now = Date.now()) => MOODS
    .filter((m) => !m.seasonal || christmasMusicOn(now, TZ))
    .map((m) => {
        const playlists = moodLinks[m.id] || [];
        return {
            ...m,
            playlists,
            // Compatibilité : la première playlist liée
            playlistId: playlists[0]?.id || null,
            playlistName: playlists[0]?.name || null,
        };
    });

/**
 * Lie une playlist à une ambiance. mode « add » l'ajoute, « remove » l'enlève,
 * « set » (par défaut, l'ancien comportement) la met seule ; sans playlist, « set » délie tout.
 */
export function linkMood(moodId, playlist, mode = 'set') {
    if (!MOODS.some((m) => m.id === moodId)) throw new Error('Unknown mood');
    const list = moodLinks[moodId] || [];
    const entry = playlist?.id ? { id: playlist.id, name: playlist.name || playlist.id } : null;
    if (mode === 'add' && entry) moodLinks[moodId] = [...list.filter((p) => p.id !== entry.id), entry].slice(0, 12);
    else if (mode === 'remove' && entry) moodLinks[moodId] = list.filter((p) => p.id !== entry.id);
    else moodLinks[moodId] = entry ? [entry] : [];
    if (!moodLinks[moodId].length) delete moodLinks[moodId];
    writeJson(MOODS_FILE, moodLinks);
    return getMoods();
}

// --- Journal des titres entendus (pour ne pas rejouer les mêmes deux soirs de suite) ---
const TRACKS_FILE = dataFile('music-tracks.json');
let trackLog = readJson(TRACKS_FILE, []);
const sourceKey = (src) => (src?.kind && src?.id ? `${src.kind}:${src.id}` : null);
const noteTrack = (videoId, source, now = Date.now()) => {
    const next = variety.appendTrack(trackLog, { videoId, source: sourceKey(source) }, now);
    if (next === trackLog) return;
    trackLog = next;
    writeJson(TRACKS_FILE, trackLog);
};
export const getTrackLog = () => trackLog;

// --- Session en cours (gardée sur disque pour « Reprendre ») ---
const SESSION_FILE = dataFile('music-session.json');
// { deviceId, source: { kind, id, name, thumbnail }, tracks: [{ videoId, title, artist, thumbnail }], lastIndex, at,
//   shuffle, original: la file avant mélange, since: début de l'écoute (gardé par une reprise) }
let session = readJson(SESSION_FILE, null);
const saveSession = () => writeJson(SESSION_FILE, session);

const deviceHost = (deviceId) => cast.getDevices().find((d) => d.id === deviceId)?.host;

const streamUrl = (deviceId, videoId) => {
    const ip = cast.localAddressFor(deviceHost(deviceId) || '');
    if (!ip) throw new Error('No local address for the speaker');
    return `http://${ip}:${PORT}/api/youtube/stream/${videoId}`;
};

const shuffled = (list) => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
};

const cleanTracks = (tracks) => (Array.isArray(tracks) ? tracks : [])
    .filter((t) => VIDEO_ID.test(t?.videoId))
    .map((t) => ({ videoId: t.videoId, title: String(t.title || '').slice(0, 200), artist: String(t.artist || '').slice(0, 120), thumbnail: String(t.thumbnail || '').slice(0, 300) }));

/** Index du titre en cours dans la file, d'après ce que joue l'enceinte. */
export const currentIndex = () => {
    const now = cast.getNowPlaying();
    if (!now?.queue || !session?.tracks?.length || now.deviceId !== session.deviceId || Math.abs((now.since || 0) - (session.startedAt || 0)) > 60_000) return -1;
    return session.tracks.findIndex((t) => now.contentId?.endsWith(`/${t.videoId}`));
};

// On note régulièrement où on en est, pour reprendre au bon titre
setInterval(() => {
    const i = currentIndex();
    if (i >= 0 && session.lastIndex !== i) {
        session.lastIndex = i;
        session.at = Date.now();
        saveSession();
    }
    // Chaque titre qui passe va au journal des titres
    if (i >= 0 && session.tracks[i] && session.notedIndex !== i) {
        session.notedIndex = i;
        noteTrack(session.tracks[i].videoId, session.source);
    }
}, 20_000).unref?.();

// --- Minuterie ---
let sleepTimer = null;
let sleepAt = null;

export function setSleep(minutes) {
    clearTimeout(sleepTimer);
    sleepTimer = null;
    sleepAt = null;
    const min = Number(minutes);
    if (!min || min <= 0) return { sleepAt };
    sleepAt = Date.now() + min * 60_000;
    sleepTimer = setTimeout(async () => {
        sleepAt = null;
        const now = cast.getNowPlaying();
        if (now) await cast.controlPlayback(now.deviceId, 'stop').catch(() => {});
    }, min * 60_000);
    sleepTimer.unref?.();
    return { sleepAt };
}

// --- Lancer une lecture ---

/** opts : { shuffle, original, since } gardés dans la session ; position : seconde où reprendre le premier titre */
const playTracks = async (deviceId, tracks, startIndex, source, { shuffle = false, original = null, since = null, position = 0 } = {}) => {
    const list = tracks.slice(0, MAX_QUEUE);
    if (!list.length) throw new Error('Aucun titre lisible');
    let start = Math.max(0, Math.min(list.length - 1, startIndex || 0));
    const wanted = start;
    // On résout le premier titre tout de suite : une vidéo indisponible est sautée (3 essais)
    for (let tries = 0; tries < 3; tries++) {
        try { await getYtDlpAudioUrl(list[start].videoId); break; } catch (err) {
            console.warn(`music: ${list[start].videoId} unavailable (${err?.message?.slice(0, 80)})`);
            if (start + 1 >= list.length) throw new Error('Titre indisponible');
            start++;
        }
    }
    if (list[start + 1]) getYtDlpAudioUrl(list[start + 1].videoId).catch(() => {});
    const items = list.map((t) => ({ ...t, url: streamUrl(deviceId, t.videoId), contentType: 'audio/mp4' }));
    await cast.castQueue(deviceId, items, start, { source, position: start === wanted ? position : 0 });
    session = { deviceId, source, tracks: list, lastIndex: start, notedIndex: start, at: Date.now(), startedAt: Date.now(), shuffle, original: shuffle ? original : null, since: since || Date.now() };
    saveSession();
    noteTrack(list[start].videoId, source);
    return { count: list.length, index: start };
};

/** Ce qu'une reprise ou un changement de pièce garde de la session. */
const keepOrder = (s) => ({ shuffle: Boolean(s.shuffle), original: s.original || null, since: s.since || null });

const playRadio = async (deviceId, radio, source = null) => {
    if (!radio) throw new Error('Unknown radio');
    await cast.castMedia(deviceId, radio.url, catalog.contentTypeOf(radio), { title: radio.name, subtitle: radio.sub || '', live: true });
    session = { deviceId, source: source || { kind: 'radio', id: radio.id, name: radio.name, thumbnail: null }, tracks: [], lastIndex: 0, at: Date.now(), startedAt: Date.now() };
    saveSession();
};

/**
 * Lance une source sur une enceinte.
 * req : { deviceId, kind: 'radio'|'playlist'|'mood'|'mix'|'tracks'|'resume', id?, name?, tracks?, startIndex?, shuffle?, thumbnail?, position? }
 * position : pour « resume », la seconde où reprendre le titre
 */
export async function play(req) {
    const { deviceId, kind } = req;
    if (!deviceId) throw new Error('deviceId is required');
    let source;

    if (kind === 'radio') {
        await playRadio(deviceId, findRadio(req.id));
        source = session.source;
        setSleep(0);
    } else if (kind === 'mood') {
        const mood = getMoods().find((m) => m.id === req.id);
        if (!mood) throw new Error(req.id === 'noel' ? 'La musique de Noël revient fin novembre' : 'Unknown mood');
        source = { kind: 'mood', id: mood.id, name: mood.name, thumbnail: null };
        let played = false;
        if (mood.playlists.length) {
            try {
                // Toutes les playlists liées, mélangées, sans les titres entendus ces 2 derniers jours
                const lists = await Promise.allSettled(mood.playlists.map((p) => yt.fetchPlaylistItems(p.id, MAX_QUEUE)));
                const items = lists.flatMap((r) => (r.status === 'fulfilled' ? r.value.items : []));
                const mix = variety.freshMix(shuffled(items), trackLog, Date.now(), { cap: MAX_QUEUE });
                if (!mix.tracks.length) throw new Error('no playable track');
                // Une ambiance est toujours mélangée ; sans l'aléatoire, ses playlists se suivent
                await playTracks(deviceId, mix.tracks, 0, source, { shuffle: true, original: originalOrder(mix.tracks, items).map((i) => mix.tracks[i]) });
                played = true;
            } catch (err) {
                console.warn(`music: mood ${mood.id} playlists failed, using its radio (${err?.message})`);
            }
        }
        if (!played) await playRadio(deviceId, findRadio(mood.radio), source);
        setSleep(mood.sleepMinutes || 0);
    } else if (kind === 'playlist') {
        const data = await yt.fetchPlaylistItems(req.id, MAX_QUEUE);
        source = { kind: 'playlist', id: req.id, name: req.name || data.playlistName, thumbnail: req.thumbnail || data.playlistThumbnail || data.items[0]?.thumbnail || null };
        const tracks = req.shuffle ? shuffled(data.items) : data.items;
        await playTracks(deviceId, tracks, req.shuffle ? 0 : req.startIndex, source, { shuffle: Boolean(req.shuffle), original: data.items });
    } else if (kind === 'mix') {
        if (!VIDEO_ID.test(req.id)) throw new Error('Invalid video id');
        const tracks = await yt.mixFor(req.id);
        const name = String(req.name || '').startsWith('Radio · ') ? req.name : `Radio · ${req.name || tracks[0]?.title || 'titre'}`;
        source = { kind: 'mix', id: req.id, name, thumbnail: tracks[0]?.thumbnail || null };
        await playTracks(deviceId, tracks, 0, source);
        // Cette graine a servi : la prochaine découverte partira d'un autre titre
        if (discovery.card?.id === req.id) markSeedUsed(req.id);
    } else if (kind === 'tracks') {
        const tracks = cleanTracks(req.tracks);
        // Une sélection n'est pas une habitude : pas d'id stable, pas de journal
        source = { kind: 'tracks', id: null, name: req.name || (tracks.length === 1 ? tracks[0].title : 'Sélection'), thumbnail: tracks[0]?.thumbnail || null };
        await playTracks(deviceId, req.shuffle ? shuffled(tracks) : tracks, req.shuffle ? 0 : req.startIndex, source, { shuffle: Boolean(req.shuffle), original: tracks });
    } else if (kind === 'resume') {
        if (!session) throw new Error('Nothing to resume');
        const prev = session;
        if (prev.tracks?.length) await playTracks(deviceId, prev.tracks, prev.lastIndex || 0, prev.source, { ...keepOrder(prev), position: Number(req.position) || 0 });
        else if (prev.source?.kind === 'mood') return play({ deviceId, kind: 'mood', id: prev.source.id });
        else {
            const radio = findRadio(prev.source?.id);
            if (!radio) throw new Error('Nothing to resume');
            await playRadio(deviceId, radio, prev.source);
        }
        source = prev.source;
    } else {
        throw new Error('Unknown kind');
    }

    // Noël n'est pas une habitude : en janvier, il ne faudrait pas le resuggérer.
    // La radio de Cooper quand on n'est pas là non plus (req.habit === false).
    if (kind !== 'resume' && req.habit !== false && source?.id && source.id !== 'noel') habits.record({ ...source, deviceId });
    return { source, state: state() };
}

// --- Commandes pendant la lecture ---

const activeDevice = () => {
    const now = cast.getNowPlaying();
    if (!now) throw new Error('Nothing is playing');
    return now.deviceId;
};

export async function skip(delta) {
    const deviceId = activeDevice();
    if (!cast.getNowPlaying()?.queue) throw new Error('No queue');
    await cast.queueJump(deviceId, delta);
    return state();
}

export async function jumpTo(index) {
    const i = currentIndex();
    if (i < 0) throw new Error('No queue');
    if (index === i) return state();
    await cast.queueJump(activeDevice(), index - i);
    return state();
}

/** Active ou coupe la lecture aléatoire de la file en cours, sans toucher au titre qui joue. */
export async function setShuffle(on) {
    const i = currentIndex();
    if (i < 0) throw new Error('No queue');
    const s = session;
    if (Boolean(s.shuffle) === Boolean(on)) return state();
    const original = on ? [...s.tracks] : s.original || s.tracks;
    const order = on
        ? shuffleOrder(s.tracks, i, variety.heardSince(trackLog, s.since || s.startedAt || 0))
        : originalOrder(s.tracks, original);
    await cast.queueReorder(s.deviceId, order, i);
    // Autre chose a été lancé entre-temps : sa session n'est pas à toucher
    if (session !== s) return state();
    s.tracks = order.map((k) => s.tracks[k]);
    s.shuffle = Boolean(on);
    s.original = on ? original : null;
    s.lastIndex = order.indexOf(i);
    s.notedIndex = s.lastIndex;
    s.at = Date.now();
    saveSession();
    // L'enceinte demandera bientôt le nouveau titre suivant : on le prépare
    const next = s.tracks[s.lastIndex + 1];
    if (next) getYtDlpAudioUrl(next.videoId).catch(() => {});
    return state();
}

/** Ajoute à la file en cours ; sans file en cours, lance la sélection. */
export async function enqueue(deviceId, rawTracks) {
    const tracks = cleanTracks(rawTracks);
    if (!tracks.length) throw new Error('No tracks');
    const now = cast.getNowPlaying();
    if (now?.queue && session?.deviceId === now.deviceId && session.tracks.length + tracks.length <= MAX_QUEUE) {
        await cast.queueAppend(now.deviceId, tracks.map((t) => ({ ...t, url: streamUrl(now.deviceId, t.videoId), contentType: 'audio/mp4' })));
        session.tracks = [...session.tracks, ...tracks];
        if (session.original) session.original = [...session.original, ...tracks];
        saveSession();
        return { queued: tracks.length, state: state() };
    }
    return play({ deviceId, kind: 'tracks', tracks });
}

/** Déplace la musique sur une autre enceinte, au même titre. */
export async function transfer(deviceId) {
    const from = activeDevice();
    if (from === deviceId) return state();
    const i = currentIndex();
    if (session?.tracks?.length && i >= 0) {
        await playTracks(deviceId, session.tracks, i, session.source, keepOrder(session));
    } else if (session?.source) {
        const radio = findRadio(session.source.kind === 'mood' ? MOODS.find((m) => m.id === session.source.id)?.radio : session.source.id);
        if (!radio) throw new Error('Cannot move this');
        await playRadio(deviceId, radio, session.source);
    } else {
        throw new Error('Cannot move this');
    }
    await cast.controlPlayback(from, 'stop').catch(() => {});
    return state();
}

const sameName = (a, b) => String(a || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '') === String(b || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * La musique de MyHue joue en ce moment sur une de ces enceintes (noms Home Assistant) ?
 * Note le titre en cours pour pouvoir la relancer après une annonce.
 */
export function liveOn(names) {
    const now = cast.getNowPlaying();
    if (!now || now.paused || !state().source || !names.some((n) => sameName(n, now.device))) return null;
    const i = currentIndex();
    if (i >= 0 && session) {
        session.lastIndex = i;
        saveSession();
    }
    return { deviceId: now.deviceId, name: now.device, since: now.since, position: i >= 0 ? now.position || 0 : 0 };
}

/** Une autre lecture a-t-elle été lancée depuis ce relevé de liveOn ? */
export const startedSince = (ours) => {
    const now = cast.getNowPlaying();
    return Boolean(now && now.since !== ours.since);
};

/** État pour l'écran : source, file, position, minuterie, et de quoi reprendre. */
export function state() {
    const now = cast.getNowPlaying();
    // Ce qui joue vient bien de nous (et pas d'une commande vocale lancée après)
    const live = Boolean(now && session && now.deviceId === session.deviceId && Math.abs((now.since || 0) - (session.startedAt || 0)) < 60_000);
    return {
        source: live ? session.source : null,
        tracks: live ? session.tracks : [],
        index: currentIndex(),
        shuffle: Boolean(live && session.shuffle),
        sleepAt,
        resume: !live && session?.source ? { ...session.source, deviceId: session.deviceId, at: session.at, index: session.lastIndex, count: session.tracks?.length || 0 } : null,
    };
}

/** Suggestion du moment : une habitude si elle existe, sinon une ambiance selon l'heure. */
export function suggestion(now = Date.now()) {
    const playing = cast.getNowPlaying() && session?.source?.id ? `${session.source.kind}:${session.source.id}` : null;
    const habit = habits.suggest(habits.getEntries(), now, { exclude: playing });
    const band = habits.slotOf(now, TZ).band;
    const s = habit || (christmasMusicOn(now, TZ) && christmasDefault(band)
        ? { kind: 'mood', id: 'noel', habit: false, reason: 'C’est la saison' }
        : habits.defaultMood(now));
    if (s.kind === 'mood') {
        const mood = getMoods(now).find((m) => m.id === s.id) || MOODS.find((m) => m.id === s.id);
        return { ...s, name: mood.name, hint: mood.hint };
    }
    return s;
}

// Enceinte de la maison par défaut (option music_default_speaker de l'add-on)
const DEFAULT_SPEAKER = (process.env.MUSIC_DEFAULT_SPEAKER || 'Salon').trim().toLowerCase();

/**
 * Enceinte par défaut quand on n'en cite pas : celle qui joue, sinon le Salon,
 * sinon la dernière utilisée, la plus utilisée du journal, ou la première joignable.
 */
export function defaultDevice() {
    const online = cast.getDevices().filter((d) => d.online);
    const byId = (id) => online.find((d) => d.id === id);
    const now = cast.getNowPlaying();
    if (now && byId(now.deviceId)) return byId(now.deviceId);
    const home = online.find((d) => d.name.toLowerCase() === DEFAULT_SPEAKER || d.id === DEFAULT_SPEAKER);
    if (home) return home;
    if (session?.deviceId && byId(session.deviceId)) return byId(session.deviceId);
    const counts = new Map();
    for (const e of habits.getEntries().slice(-200)) if (e.deviceId) counts.set(e.deviceId, (counts.get(e.deviceId) || 0) + 1);
    const usual = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => byId(id)).find(Boolean);
    return usual || online[0] || null;
}

/** Lance la suggestion du moment (habitude ou ambiance de l'heure). */
export async function playSuggestion(deviceId) {
    const id = deviceId || defaultDevice()?.id;
    if (!id) throw new Error('Aucune enceinte joignable');
    const s = suggestion();
    const result = await play({ deviceId: id, kind: s.kind, id: s.id, name: s.name, thumbnail: s.thumbnail });
    return { ...result, suggestion: s };
}

// --- Variété : trois suggestions, « Surprends-moi », le bilan de la semaine ---

// Découverte : une radio YouTube née d'un titre aimé, préparée en arrière-plan (yt-dlp est lent)
const DISCOVERY_FILE = dataFile('music-discovery.json');
const DISCOVERY_TTL = 6 * 3_600_000;
let discovery = readJson(DISCOVERY_FILE, { card: null, at: 0, usedSeeds: {} });
let discoveryBusy = null;

function markSeedUsed(videoId) {
    discovery.usedSeeds = Object.fromEntries(Object.entries({ ...discovery.usedSeeds, [videoId]: Date.now() })
        .filter(([, t]) => Date.now() - t < 30 * 86_400_000));
    discovery.at = 0; // la prochaine visite en prépare une autre
    writeJson(DISCOVERY_FILE, discovery);
}

/** Prépare la carte Découverte si elle est vieille de plus de 6 h. Ne lève jamais. */
export function refreshDiscovery({ force = false } = {}) {
    if (discoveryBusy) return discoveryBusy;
    if (!force && discovery.card && Date.now() - discovery.at < DISCOVERY_TTL) return Promise.resolve(discovery.card);
    discoveryBusy = (async () => {
        try {
            let liked = [];
            for (const account of yt.getAccounts()) {
                try { liked.push(...(await yt.fetchPlaylistItems(`liked:${account.id}`, 200)).items); } catch { /* compte suivant */ }
            }
            liked = liked.filter((it) => it?.videoId);
            const seed = variety.pickSeed(liked, trackLog, discovery.usedSeeds, Date.now());
            if (!seed) return discovery.card;
            const mix = await yt.mixFor(seed.videoId);
            const card = variety.discoveryCard(seed, mix, trackLog);
            if (card) discovery = { ...discovery, card, at: Date.now() };
            writeJson(DISCOVERY_FILE, discovery);
        } catch (err) {
            console.warn(`music: discovery failed (${err?.message})`);
        } finally {
            discoveryBusy = null;
        }
        return discovery.card;
    })();
    return discoveryBusy;
}
setTimeout(() => refreshDiscovery(), 90_000).unref?.();

const playingKey = () => (cast.getNowPlaying() && session?.source?.id ? `${session.source.kind}:${session.source.id}` : null);

/**
 * Les trois cartes de « Pour ce moment » : l'habitude (ou l'ambiance de l'heure),
 * une playlist à redécouvrir, une radio de découverte. Jamais deux fois la même source.
 */
export function suggestions(now = Date.now()) {
    refreshDiscovery();
    const entries = habits.getEntries();
    const habit = { ...suggestion(now), tag: 'habit' };
    const taken = [sourceKey(habit), playingKey()].filter(Boolean);
    const again = variety.rediscoverList(entries, now, { exclude: taken })[0];
    const disc = discovery.card && !taken.includes(sourceKey(discovery.card)) ? discovery.card : null;
    return [
        habit,
        again ? { ...again, tag: 'rediscover' } : null,
        disc ? { ...disc, tag: 'discovery' } : null,
    ].filter(Boolean);
}

/** Dernière écoute de chaque playlist (id → instant), pour le tri « À redécouvrir » de l'écran. */
export function playlistsLastPlayed() {
    const last = variety.lastPlayed(habits.getEntries());
    return Object.fromEntries(Object.entries(last).filter(([k]) => k.startsWith('playlist:')).map(([k, t]) => [k.slice(9), t]));
}

export const week = (now = Date.now()) => variety.weekStats(habits.getEntries(), trackLog, now);

/**
 * « Surprends-moi » : une source tirée au sort parmi la découverte, les playlists à redécouvrir
 * et les ambiances liées à des playlists, en favorisant ce qui n'a pas joué depuis longtemps.
 */
export async function surprise(deviceId, now = Date.now()) {
    const id = deviceId || defaultDevice()?.id;
    if (!id) throw new Error('Aucune enceinte joignable');
    const last = variety.lastPlayed(habits.getEntries());
    const playing = playingKey();
    const candidates = [
        ...(discovery.card ? [{ ...discovery.card, boost: 1.5 }] : []),
        ...variety.rediscoverList(habits.getEntries(), now).slice(0, 4),
        ...getMoods(now).filter((m) => m.playlists.length && m.id !== 'dodo').map((m) => ({ kind: 'mood', id: m.id, name: m.name })),
    ].filter((c) => sourceKey(c) !== playing).map((c) => ({ ...c, last: last[sourceKey(c)] ?? null }));
    // Rien de prêt (aucun historique) : une radio au hasard
    const pick = variety.surprisePick(candidates, now)
        || (() => { const r = radiosNow(now).filter((x) => !x.seasonal && x.type !== 'info'); return { kind: 'radio', ...r[Math.floor(Math.random() * r.length)] }; })();
    const result = await play({ deviceId: id, kind: pick.kind, id: pick.id, name: pick.name, thumbnail: pick.thumbnail, shuffle: pick.kind === 'playlist' });
    return { ...result, picked: { kind: pick.kind, id: pick.id, name: pick.name, reason: pick.reason || null } };
}
