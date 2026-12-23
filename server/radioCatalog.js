/**
 * Les radios de l'écran Musique : vraies stations FM (Québec, France et voisins, monde) et webradios
 * thématiques. Chaque flux a été testé le 2026-12-23. Les anciens ids (jazz, rock, classical…) restent :
 * les ambiances, la radio de Cooper et les automatismes s'en servent.
 * Pur : aucune lecture de fichier ni de réseau ici (voir radioLive.js et musicPlayer.js).
 */

export const REGIONS = [
    { id: 'qc', name: 'Québec' },
    { id: 'fr', name: 'France et voisins' },
    { id: 'monde', name: 'Monde' },
];

// Dans l'ordre d'affichage du panneau
export const TYPES = [
    { id: 'info', name: 'Info et émissions' },
    { id: 'hits', name: 'Succès' },
    { id: 'rock', name: 'Rock' },
    { id: 'jazz', name: 'Jazz' },
    { id: 'classique', name: 'Classique' },
    { id: 'decouverte', name: 'Découverte' },
    { id: 'detente', name: 'Détente' },
];

const STW = (mount) => `https://playerservices.streamtheworld.com/api/livestream-redirect/${mount}.mp3`;
const RF = (mount) => `https://icecast.radiofrance.fr/${mount}-midfi.mp3`;
const RCA = (path) => `https://rcavliveaudio.akamaized.net/hls/live/${path}/master.m3u8`;

// fmt : mp3 (par défaut), aac, hls. rf : id Radio France pour le titre en cours (sinon les métadonnées ICY du flux).
export const STATIONS = [
    // --- Québec ---
    { id: 'ici-premiere', name: 'ICI Première', sub: '95,1 · Radio-Canada', region: 'qc', type: 'info', url: RCA('2006635/P-2QMTL0_MTL'), fmt: 'hls' },
    { id: 'cbc-one', name: 'CBC Radio One', sub: '88,5 · en anglais', region: 'qc', type: 'info', url: 'https://cbcradiolive.akamaized.net/hls/live/2041030/ES_R1EMT/master.m3u8', fmt: 'hls' },
    { id: '98-5', name: '98,5', sub: 'Info, sport', region: 'qc', type: 'info', url: STW('CHMPFM') },
    { id: 'ckoi', name: 'CKOI', sub: '96,9', region: 'qc', type: 'hits', url: STW('CKOIFM') },
    { id: 'rouge', name: 'Rouge', sub: '107,3', region: 'qc', type: 'hits', url: STW('CITEFM') },
    { id: 'energie', name: 'Énergie', sub: '94,3', region: 'qc', type: 'rock', url: STW('CKMFFM') },
    { id: 'ici-musique', name: 'ICI Musique', sub: '100,7 · Radio-Canada', region: 'qc', type: 'decouverte', url: RCA('2006979/M-7QMTL0_MTL'), fmt: 'hls' },
    { id: 'ici-classique', name: 'ICI Musique Classique', sub: 'Radio-Canada, sans animation', region: 'qc', type: 'classique', url: STW('ICI_MusiqueClassique_SRC') },
    { id: 'cism', name: 'CISM', sub: '89,3 · Université de Montréal', region: 'qc', type: 'decouverte', url: 'http://stream03.ustream.ca/cism128.mp3' },
    { id: 'ckut', name: 'CKUT', sub: '90,3 · McGill', region: 'qc', type: 'decouverte', url: 'https://delray.ckut.ca:8001/ckut-live-128' },

    // --- France et voisins ---
    { id: 'france-inter', name: 'France Inter', sub: 'Radio France', region: 'fr', type: 'info', url: RF('franceinter'), rf: 1 },
    { id: 'franceinfo', name: 'franceinfo', sub: 'Info en continu', region: 'fr', type: 'info', url: RF('franceinfo'), rf: 2 },
    { id: 'france-culture', name: 'France Culture', sub: 'Idées, savoirs', region: 'fr', type: 'info', url: RF('franceculture'), rf: 5 },
    { id: 'nostalgie', name: 'Nostalgie', sub: 'Les succès d’hier', region: 'fr', type: 'hits', url: 'https://streaming.nrjaudio.fm/oug7girb92oc' },
    { id: 'rock', name: 'FIP Rock', sub: 'Sans pub', region: 'fr', type: 'rock', url: RF('fiprock'), rf: 64 },
    { id: 'classic21', name: 'Classic 21', sub: 'RTBF, Belgique', region: 'fr', type: 'rock', url: 'https://radios.rtbf.be/classic21-128.mp3' },
    { id: 'jazz', name: 'FIP Jazz', sub: 'Sans pub', region: 'fr', type: 'jazz', url: RF('fipjazz'), rf: 65 },
    { id: 'tsf-jazz', name: 'TSF Jazz', sub: 'Paris', region: 'fr', type: 'jazz', url: 'https://tsfjazz.ice.infomaniak.ch/tsfjazz-high.mp3' },
    { id: 'france-musique', name: 'France Musique', sub: 'Radio France', region: 'fr', type: 'classique', url: RF('francemusique'), rf: 4 },
    { id: 'radio-classique', name: 'Radio Classique', sub: 'Paris', region: 'fr', type: 'classique', url: 'https://radioclassique.ice.infomaniak.ch/radioclassique-high.mp3' },
    { id: 'piano', name: 'Classique doux', sub: 'France Musique, pièces calmes', region: 'fr', type: 'classique', url: 'https://icecast.radiofrance.fr/francemusiqueeasyclassique-midfi.mp3' },
    { id: 'fip', name: 'FIP', sub: 'Éclectique, sans pub', region: 'fr', type: 'decouverte', url: RF('fip'), rf: 7 },
    { id: 'fip-nouveautes', name: 'FIP Nouveautés', sub: 'Sans pub', region: 'fr', type: 'decouverte', url: RF('fipnouveautes'), rf: 70 },
    { id: 'fip-groove', name: 'FIP Groove', sub: 'Soul, funk, hip-hop', region: 'fr', type: 'decouverte', url: RF('fipgroove'), rf: 66 },
    { id: 'electronic', name: 'FIP Électro', sub: 'Sans pub', region: 'fr', type: 'decouverte', url: RF('fipelectro'), rf: 74 },
    { id: 'fip-monde', name: 'FIP Monde', sub: 'Musiques du monde', region: 'fr', type: 'decouverte', url: RF('fipworld'), rf: 69 },
    { id: 'fip-reggae', name: 'FIP Reggae', sub: 'Sans pub', region: 'fr', type: 'decouverte', url: RF('fipreggae'), rf: 71 },
    { id: 'nova', name: 'Radio Nova', sub: 'Paris', region: 'fr', type: 'decouverte', url: 'https://novazz.ice.infomaniak.ch/novazz-128.mp3' },
    { id: 'meuh', name: 'Radio Meuh', sub: 'Groove, sans pub', region: 'fr', type: 'decouverte', url: 'https://radiomeuh.ice.infomaniak.ch/radiomeuh-128.mp3' },
    { id: 'couleur3', name: 'Couleur 3', sub: 'RTS, Suisse', region: 'fr', type: 'decouverte', url: 'https://stream.srg-ssr.ch/m/couleur3/mp3_128' },

    // --- Monde ---
    { id: 'bbc-world', name: 'BBC World Service', sub: 'Info en anglais', region: 'monde', type: 'info', url: 'https://stream.live.vc.bbcmedia.co.uk/bbc_world_service' },
    { id: 'wqxr', name: 'WQXR', sub: '105,9 · New York', region: 'monde', type: 'classique', url: 'https://stream.wqxr.org/wqxr' },
    { id: 'classical', name: 'Radio Swiss Classic', sub: 'Sans animation', region: 'monde', type: 'classique', url: 'https://stream.srg-ssr.ch/m/rsc_de/mp3_128' },
    { id: 'kexp', name: 'KEXP', sub: '90,3 · Seattle', region: 'monde', type: 'decouverte', url: 'https://kexp.streamguys1.com/kexp160.aac', fmt: 'aac' },
    { id: 'chillout', name: 'Groove Salad', sub: 'SomaFM, chill-out', region: 'monde', type: 'detente', url: 'https://ice4.somafm.com/groovesalad-128-mp3' },
    { id: 'lofi', name: 'Fluid', sub: 'SomaFM, hip-hop instrumental', region: 'monde', type: 'detente', url: 'https://ice4.somafm.com/fluid-128-mp3' },
    { id: 'ambient', name: 'Drone Zone', sub: 'SomaFM, ambient', region: 'monde', type: 'detente', url: 'https://ice2.somafm.com/dronezone-128-mp3' },
    // En saison seulement (fin novembre au 31 décembre) : Sinatra, Crosby, Nat King Cole en direct
    { id: 'noel', name: 'Noël crooners', sub: 'Les grands crooners de Noël', region: 'monde', type: 'detente', url: 'https://listen.181fm.com/181-xstandards_128k.mp3', seasonal: true },
];

// Au premier lancement : de quoi écouter tout de suite, le reste est dans « Toutes les radios »
export const DEFAULT_FAVORITES = ['ici-premiere', 'ici-musique', '98-5', 'fip', 'france-inter', 'tsf-jazz', 'wqxr'];
export const MAX_FAVORITES = 12;

const CONTENT_TYPES = { mp3: 'audio/mpeg', aac: 'audio/aac', hls: 'application/x-mpegurl' };
export const contentTypeOf = (station) => CONTENT_TYPES[station?.fmt] || 'audio/mpeg';

export const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Cherche dans le catalogue et les radios ajoutées : nom, fréquence, sous-titre. */
export const filterStations = (list, q) => {
    const words = norm(q).split(' ').filter(Boolean);
    if (!words.length) return list;
    return list.filter((s) => { const hay = norm(`${s.name} ${s.sub || ''}`); return words.every((w) => hay.includes(w)); });
};

/**
 * Titre ICY lisible, ou null : on écarte le vide, le nom de la station, les codes internes (« 3388 - 3388 »)
 * et les messages techniques (« BBC World Service Online »).
 */
export const cleanIcyTitle = (raw, stationName = '') => {
    const t = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!t || !/[a-zA-ZÀ-ÿ]{2}/.test(t)) return null;
    const n = norm(t);
    const station = norm(stationName);
    if (station && (n === station || n.replace(/ /g, '') === station.replace(/ /g, ''))) return null;
    if (/\bonline\b|\bstream\b|^advert|^pub\b/.test(n)) return null;
    if (n.length > 140) return null;
    return t;
};

/** Le texte de la balise ICY : StreamTitle='…'; */
export const parseIcyMeta = (meta) => {
    const m = /StreamTitle='(.*?)';/s.exec(String(meta || ''));
    return m ? m[1] : null;
};

/** Le titre en cours d'une station Radio France (réponse de api.radiofrance.fr/livemeta/pull/:id). */
export const radioFranceTitle = (data, nowSec = Date.now() / 1000) => {
    const levels = data?.levels || [];
    // Le niveau le plus fin d'abord : le morceau, puis l'émission
    for (const level of [...levels].reverse()) {
        const step = data.steps?.[level.items?.[level.position]];
        if (!step?.title || (step.end && step.end < nowSec - 60)) continue;
        const who = step.authors || step.performers || '';
        return who ? `${who} · ${step.title}` : step.title;
    }
    return null;
};

/** Une station trouvée sur Radio Browser, réduite à ce qu'on garde (id préfixé « rb: »). */
export const fromRadioBrowser = (s) => {
    const url = String(s?.url_resolved || s?.url || '');
    if (!s?.stationuuid || !/^https?:\/\//.test(url)) return null;
    const codec = String(s.codec || '').toLowerCase();
    const fmt = s.hls === 1 || /\.m3u8(\?|$)/.test(url) ? 'hls' : codec.includes('aac') ? 'aac' : 'mp3';
    const where = [s.state, s.countrycode].filter(Boolean).join(', ');
    return { id: `rb:${s.stationuuid}`, name: String(s.name || 'Radio').trim().slice(0, 60), sub: where || 'Ajoutée', region: 'monde', type: 'decouverte', url, fmt, custom: true };
};

/** Une radio ajoutée renvoyée par l'écran (format de fromRadioBrowser), vérifiée champ par champ. */
export const cleanCustom = (s) => {
    const id = String(s?.id || '');
    const url = String(s?.url || '');
    if (!/^rb:[\w-]{8,64}$/.test(id) || !/^https?:\/\/\S+$/.test(url) || url.length > 500) return null;
    // Le serveur lit ce flux (titre ICY) : jamais une adresse du réseau local
    const host = (() => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } })();
    if (!host || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[)|\.local$|\.lan$|^[^.]+$/.test(host)) return null;
    return {
        id, url, custom: true, region: 'monde', type: 'decouverte',
        name: String(s.name || 'Radio').trim().slice(0, 60) || 'Radio',
        sub: String(s.sub || 'Ajoutée').trim().slice(0, 60),
        fmt: ['mp3', 'aac', 'hls'].includes(s.fmt) ? s.fmt : 'mp3',
    };
};
