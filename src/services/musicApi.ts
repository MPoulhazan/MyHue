import axios from 'axios';
import type { YouTubeVideo } from './youtubeApi';

export type SourceKind = 'radio' | 'playlist' | 'mood' | 'mix' | 'tracks' | 'resume';

export interface MusicSource {
    kind: SourceKind;
    id: string | null;
    name: string;
    thumbnail: string | null;
}

export interface Radio {
    id: string;
    name: string;
    /** Fréquence, ville ou genre */
    sub: string;
    description: string;
    region: string;
    type: string;
    /** Trouvée sur Radio Browser et gardée en favori */
    custom?: boolean;
}

export interface RadioCatalog {
    regions: { id: string; name: string }[];
    types: { id: string; name: string }[];
    stations: Radio[];
    favorites: string[];
}

/** Résultat de Radio Browser : on le renvoie tel quel pour l'ajouter */
export interface FoundRadio extends Radio {
    url: string;
    fmt: string;
}

export interface Mood {
    id: string;
    name: string;
    hint: string;
    radio: string;
    sleepMinutes?: number;
    playlistId: string | null;
    playlistName: string | null;
    /** Toutes les playlists liées : l'ambiance les mélange */
    playlists: { id: string; name: string }[];
}

export interface Suggestion {
    kind: SourceKind;
    id: string;
    name: string;
    thumbnail?: string | null;
    hint?: string;
    habit?: boolean;
    reason: string;
    /** Carte de « Pour ce moment » */
    tag?: 'habit' | 'rediscover' | 'discovery';
    /** Découverte : taille de la radio et titres jamais joués ici */
    total?: number;
    unseen?: number;
    ageDays?: number;
}

export interface WeekStats {
    sources: number;
    plays: number;
    top: { name: string; kind: SourceKind; count: number } | null;
    tracks: number;
    newTracks: number;
    repetitive: boolean;
    text: string | null;
}

export interface MusicState {
    source: MusicSource | null;
    tracks: YouTubeVideo[];
    index: number;
    /** Lecture aléatoire de la file en cours */
    shuffle?: boolean;
    sleepAt: number | null;
    resume: (MusicSource & { deviceId: string; at: number; index: number; count: number }) | null;
}

export interface RecentEntry {
    t: number;
    kind: SourceKind;
    id: string;
    name: string;
    thumbnail: string | null;
}

export interface MusicHome {
    /** Les radios favorites, dans l'ordre */
    radios: Radio[];
    /** Titre ou émission de la radio en cours, quand la station le donne */
    radioLive?: string | null;
    moods: Mood[];
    suggestion: Suggestion;
    /** Les trois cartes : habitude, à redécouvrir, découverte */
    suggestions?: Suggestion[];
    week?: WeekStats;
    /** Dernière écoute de chaque playlist (id → instant) */
    lastPlayed?: Record<string, number>;
    state: MusicState;
    recent: RecentEntry[];
    /** Enceinte utilisée quand on n'en choisit pas */
    device: { id: string; name: string } | null;
}

export interface Room {
    id: string;
    name: string;
    volume: number | null;
    busy: boolean;
    app: string | null;
}

export interface PlayRequest {
    deviceId: string;
    kind: SourceKind;
    id?: string | null;
    name?: string;
    thumbnail?: string | null;
    tracks?: YouTubeVideo[];
    startIndex?: number;
    shuffle?: boolean;
}

export const musicApi = {
    async home(): Promise<MusicHome> {
        return (await axios.get<MusicHome>('/api/music/home')).data;
    },
    async state(): Promise<MusicState> {
        return (await axios.get<MusicState>('/api/music/state')).data;
    },
    async rooms(): Promise<Room[]> {
        return (await axios.get<{ rooms: Room[] }>('/api/cast/rooms')).data.rooms;
    },
    async play(req: PlayRequest): Promise<{ state: MusicState }> {
        return (await axios.post('/api/music/play', req)).data;
    },
    async skip(delta: 1 | -1): Promise<MusicState> {
        return (await axios.post(delta > 0 ? '/api/music/next' : '/api/music/prev')).data;
    },
    async jump(index: number): Promise<MusicState> {
        return (await axios.post('/api/music/jump', { index })).data;
    },
    async shuffle(on: boolean): Promise<MusicState> {
        return (await axios.post('/api/music/shuffle', { on })).data;
    },
    async enqueue(deviceId: string, tracks: YouTubeVideo[]): Promise<{ queued?: number; state: MusicState }> {
        return (await axios.post('/api/music/enqueue', { deviceId, tracks })).data;
    },
    async transfer(deviceId: string): Promise<MusicState> {
        return (await axios.post('/api/music/transfer', { deviceId })).data;
    },
    async sleep(minutes: number): Promise<{ sleepAt: number | null }> {
        return (await axios.post('/api/music/sleep', { minutes })).data;
    },
    /** mode « add » ajoute la playlist à l'ambiance, « remove » l'enlève, « set » la met seule. */
    async linkMood(moodId: string, playlist: { id: string; name: string } | null, mode: 'add' | 'remove' | 'set' = 'set'): Promise<Mood[]> {
        return (await axios.post('/api/music/mood-link', { moodId, playlist, mode })).data.moods;
    },
    /** Une source tirée au sort parmi ce qui n'a pas joué depuis longtemps. */
    async surprise(deviceId: string): Promise<{ picked: { kind: SourceKind; id: string; name: string } }> {
        return (await axios.post('/api/music/surprise', { deviceId })).data;
    },
    async radios(): Promise<RadioCatalog> {
        return (await axios.get<RadioCatalog>('/api/music/radios')).data;
    },
    async favoriteRadio(id: string, on: boolean, station?: FoundRadio): Promise<RadioCatalog> {
        return (await axios.post<RadioCatalog>('/api/music/radios/favorite', { id, on, station })).data;
    },
    async findRadios(q: string): Promise<FoundRadio[]> {
        return (await axios.get<{ results: FoundRadio[] }>('/api/music/radios/search', { params: { q } })).data.results;
    },
    async search(q: string): Promise<YouTubeVideo[]> {
        return (await axios.get<{ results: YouTubeVideo[] }>('/api/music/search', { params: { q } })).data.results;
    },
};
