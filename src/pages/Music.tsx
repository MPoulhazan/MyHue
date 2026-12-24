import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { useSearchParams } from 'react-router-dom';
import { useHomeData } from '../hooks/useHome';
import { youtubeApi, type DeviceLogin, type YouTubeAccount, type YouTubePlaylist, type YouTubeVideo } from '../services/youtubeApi';
import { musicApi, type FoundRadio, type Mood, type MusicHome, type PlayRequest, type Radio, type RadioCatalog, type Room, type Suggestion } from '../services/musicApi';
import { Icon, type IconName } from '../components/Icon';
import { Equalizer } from '../components/shell/MiniPlayer';
import { greeting } from '../components/home/cards';
import './Dashboard.css';
import '../components/music/tones.css';
import './Music.css';

const VOLUME_STEP = 10;
const SLEEP_STEPS = [0, 15, 30, 60];

const MOOD_LOOK: Record<string, { icon: IconName; tone: string }> = {
    zen: { icon: 'leaf', tone: 'mint' },
    focus: { icon: 'target', tone: 'sky' },
    energie: { icon: 'bolt', tone: 'amber' },
    diner: { icon: 'bowl', tone: 'peach' },
    soiree: { icon: 'glass', tone: 'lilac' },
    dodo: { icon: 'moon', tone: 'night' },
    noel: { icon: 'gift', tone: 'noel' },
};

// Une couleur par genre : la rangée des favoris se lit d'un coup d'œil
const RADIO_TONE: Record<string, string> = { info: 'sky', hits: 'peach', rock: 'lime', jazz: 'amber', classique: 'lilac', decouverte: 'mint', detente: 'night' };

const DAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const sinceText = (t: number) => {
    const min = Math.round((Date.now() - t) / 60_000);
    if (min < 60) return `il y a ${Math.max(1, min)} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `il y a ${h} h`;
    const d = Math.round(h / 24);
    return d === 1 ? 'hier' : `il y a ${d} jours`;
};

// Les erreurs du serveur sont en anglais et techniques : on garde un message clair, le détail va dans la console
const errorText = (err: unknown, fallback: string) => {
    if (axios.isAxiosError(err)) console.warn(fallback, err.response?.data?.error ?? err.message);
    return fallback;
};

/** Écran Musique : suggestion du moment, ambiances, pièces, playlists de chaque compte, recherche et file d'attente. */
export function Music() {
    const { cast } = useHomeData();
    const now = cast.now;
    const live = cast.speakers.filter((s) => s.online);

    const [picked, setPicked] = useState<string | null>(null);

    const [home, setHome] = useState<MusicHome | null>(null);
    // Choisie à la main, sinon celle qui joue, sinon l'enceinte par défaut de la maison (le Salon)
    const target = live.find((s) => s.id === picked) ?? live.find((s) => s.id === now?.deviceId) ?? live.find((s) => s.id === home?.device?.id) ?? live[0] ?? null;
    const [rooms, setRooms] = useState<Room[]>([]);
    const [busy, setBusy] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [queueOpen, setQueueOpen] = useState(false);
    const [radiosOpen, setRadiosOpen] = useState(false);
    const [sheet, setSheet] = useState<YouTubePlaylist | null>(null);
    // /music?q=… (« Écouter l'artiste » depuis une idée de sortie) : la recherche est déjà lancée
    const [params] = useSearchParams();
    const linkedQuery = (params.get('q') || '').trim().slice(0, 120);
    const [query, setQuery] = useState(linkedQuery);
    const [draft, setDraft] = useState(linkedQuery);
    const [results, setResults] = useState<YouTubeVideo[] | null>(null);
    const [searchError, setSearchError] = useState(false);

    useEffect(() => {
        if (!linkedQuery) return;
        musicApi.search(linkedQuery).then(setResults).catch(() => { setResults([]); setSearchError(true); });
    }, [linkedQuery]);

    const search = (q: string) => {
        setQuery(q);
        setResults(null);
        setSearchError(false);
        if (!q) { setDraft(''); return; }
        musicApi.search(q).then(setResults).catch(() => { setResults([]); setSearchError(true); });
    };

    // --- Chargements ---
    const loadHome = useCallback(() => {
        musicApi.home().then(setHome).catch(() => {});
    }, []);
    const loadRooms = useCallback(() => {
        musicApi.rooms().then(setRooms).catch(() => {});
    }, []);

    useEffect(() => {
        loadHome();
        loadRooms();
        const h = window.setInterval(loadHome, 15_000);
        const r = window.setInterval(loadRooms, 30_000);
        return () => { window.clearInterval(h); window.clearInterval(r); };
    }, [loadHome, loadRooms]);

    // Le titre change sur l'enceinte : on recale la file affichée
    useEffect(() => { loadHome(); }, [now?.title, now?.deviceId, loadHome]);

    const run = useCallback(async (key: string, fn: () => Promise<unknown>, fallback: string) => {
        setNotice(null);
        setBusy(key);
        try {
            await fn();
        } catch (err) {
            setNotice(errorText(err, fallback));
        } finally {
            setBusy(null);
            cast.refresh();
            loadHome();
            window.setTimeout(loadRooms, 1500);
        }
    }, [cast, loadHome, loadRooms]);

    const play = useCallback((key: string, req: Omit<PlayRequest, 'deviceId'>, label: string) => {
        if (!target) return;
        run(key, () => musicApi.play({ ...req, deviceId: target.id }), `Impossible de lancer « ${label} ».`);
    }, [target, run]);

    const enqueue = useCallback((tracks: YouTubeVideo[]) => {
        if (!target) return;
        run('enqueue', () => musicApi.enqueue(target.id, tracks), 'Impossible d’ajouter à la file.');
    }, [target, run]);

    const state = home?.state;
    const playingVideo = state && state.index >= 0 ? state.tracks[state.index]?.videoId : null;
    const blocked = !target;

    return (
        <div className="home music">
            <Header now={new Date()} draft={draft} onDraft={setDraft} onSearch={search} />

            {!live.length && (
                <div className="warn-line">
                    {cast.speakers.length
                        ? 'Aucune enceinte joignable. Vérifie qu’elles sont allumées : MyHue les recherche toutes les 2 minutes.'
                        : 'Aucune enceinte connue. Ajoute-les dans les options de l’add-on (cast_devices).'}
                </div>
            )}
            {notice && <div className="warn-line" role="status">{notice}</div>}

            <SearchResults query={query} results={results} error={searchError} onClose={() => search('')} busy={busy} blocked={blocked} playingVideo={playingVideo}
                onPlay={(tracks, i) => play(`t:${tracks[i].videoId}`, { kind: 'tracks', tracks, startIndex: i, name: `Recherche « ${query} »` }, tracks[i].title)}
                onPlaySelection={(tracks) => play('selection', { kind: 'tracks', tracks, name: 'Sélection' }, 'la sélection')}
                onAdd={enqueue}
                onMix={(t) => play(`mix:${t.videoId}`, { kind: 'mix', id: t.videoId, name: t.title }, `Radio de ${t.title}`)} />

            {home && (
                <ForNow home={home} busy={busy} disabled={blocked} target={target?.name}
                    onPlay={(c) => play(`s:${c.kind}:${c.id}`, { kind: c.kind, id: c.id, name: c.name, thumbnail: c.thumbnail, shuffle: c.kind === 'playlist' }, c.name)}
                    onSurprise={() => target && run('surprise', () => musicApi.surprise(target.id), 'Rien à tirer au sort pour l’instant.')}
                    onResume={() => play('resume', { kind: 'resume' }, home.state.resume?.name || 'la dernière écoute')} />
            )}

            {home && (
                <section className="mz-section" aria-label="Ambiances">
                    <div className="mz-head"><h2>Ambiances</h2><span className="muted">chacune mélange ses playlists, sans les titres des 2 derniers jours</span></div>
                    <div className="mz-moods">
                        {home.moods.map((m) => {
                            const look = MOOD_LOOK[m.id] ?? { icon: 'music' as IconName, tone: 'mint' };
                            const playing = state?.source?.kind === 'mood' && state.source.id === m.id;
                            const suggested = home.suggestion.kind === 'mood' && home.suggestion.id === m.id;
                            return (
                                <button key={m.id} type="button" className={`mz-mood tone-${look.tone} ${playing ? 'playing' : ''} ${suggested ? 'suggested' : ''}`}
                                    disabled={blocked || busy === `mood:${m.id}`} onClick={() => play(`mood:${m.id}`, { kind: 'mood', id: m.id, name: m.name }, m.name)}>
                                    <span className="mz-mood-top">
                                        <span className="mz-mood-dot" aria-hidden="true"><Icon name={look.icon} size={16} strokeWidth={2.2} /></span>
                                        <strong>{m.name}</strong>
                                        {playing ? <Equalizer paused={now?.paused} /> : busy === `mood:${m.id}` ? <span className="mz-dots">…</span> : null}
                                    </span>
                                    <span className="mz-mood-hint">{moodSub(m)}</span>
                                </button>
                            );
                        })}
                    </div>
                </section>
            )}

            <div className="mz-lower">
            <Playlists onOpen={setSheet} lastPlayed={home?.lastPlayed ?? {}} />
            {rooms.length > 0 && (
                <Rooms rooms={rooms} target={target?.id ?? null} nowDevice={now?.deviceId ?? null} busy={busy}
                    onPick={setPicked}
                    onVolume={async (room, level) => {
                        setRooms((list) => list.map((r) => (r.id === room.id ? { ...r, volume: level } : r)));
                        if (room.id === now?.deviceId) cast.volume(level);
                        else await axios.post('/api/cast/volume', { deviceId: room.id, level: level / 100 }).catch(() => setNotice('Volume refusé.'));
                    }}
                    onMove={(room) => run(`move:${room.id}`, () => musicApi.transfer(room.id).then(() => setPicked(room.id)), `Impossible de passer la musique sur ${room.name}.`)} />
            )}
            </div>

            {home && (() => {
                const playingId = state?.source?.kind === 'radio' ? state.source.id : null;
                // La radio en cours reste visible même si elle n'est pas en favori
                const row = playingId && !home.radios.some((r) => r.id === playingId) && state?.source
                    ? [{ id: playingId, name: state.source.name, sub: '', description: '', region: '', type: '' }, ...home.radios]
                    : home.radios;
                return (
                    <section className="mz-section" aria-label="Radios">
                        <div className="mz-head"><h2>Radios</h2></div>
                        <div className="mz-radios">
                            {row.map((r) => (
                                <RadioDisc key={r.id} radio={r} playing={playingId === r.id} paused={now?.paused} busy={busy === `radio:${r.id}`} disabled={blocked}
                                    onPlay={() => play(`radio:${r.id}`, { kind: 'radio', id: r.id, name: r.name }, r.name)} />
                            ))}
                            <button type="button" className="mz-radio" onClick={() => setRadiosOpen(true)}>
                                <span className="mz-radio-disc more"><Icon name="plus" size={26} /></span>
                                <span>Toutes les radios</span>
                            </button>
                        </div>
                    </section>
                );
            })()}

            {radiosOpen && (
                <RadioSheet playingId={state?.source?.kind === 'radio' ? state.source.id : null} paused={now?.paused} busy={busy} blocked={blocked}
                    onClose={() => { setRadiosOpen(false); loadHome(); }}
                    onPlay={(r) => play(`radio:${r.id}`, { kind: 'radio', id: r.id, name: r.name }, r.name)} />
            )}

            <Accounts onChange={() => window.dispatchEvent(new Event('myhue-playlists'))} />

            {now && (
                <PlayerBar home={home} onQueue={() => setQueueOpen(true)} shuffling={busy === 'shuffle'}
                    onShuffle={(on) => run('shuffle', () => musicApi.shuffle(on), 'Lecture aléatoire impossible pour l’instant, réessaie.')}
                    onSleep={(minutes) => run('sleep', () => musicApi.sleep(minutes), 'Minuterie refusée.')} />
            )}

            {queueOpen && state && (
                <QueuePanel tracks={state.tracks} index={state.index} title={state.source?.name}
                    onClose={() => setQueueOpen(false)}
                    onJump={(i) => run(`jump:${i}`, () => musicApi.jump(i), 'Impossible d’aller à ce titre.')} />
            )}

            {sheet && home && (
                <PlaylistSheet key={sheet.id} playlist={sheet} moods={home.moods} busy={busy} blocked={blocked} playingVideo={playingVideo}
                    onClose={() => setSheet(null)}
                    onPlayAll={(shuffle) => play(shuffle ? 'pl:shuffle' : 'pl:all', { kind: 'playlist', id: sheet.id, name: sheet.name, thumbnail: sheet.thumbnail, shuffle }, sheet.name)}
                    onPlayAt={(i, t) => play(`t:${t.videoId}`, { kind: 'playlist', id: sheet.id, name: sheet.name, thumbnail: sheet.thumbnail, startIndex: i }, t.title)}
                    onPlaySelection={(tracks) => play('selection', { kind: 'tracks', tracks, name: `Sélection · ${sheet.name}` }, 'la sélection')}
                    onAdd={enqueue}
                    onMix={(t) => play(`mix:${t.videoId}`, { kind: 'mix', id: t.videoId, name: t.title }, `Radio de ${t.title}`)}
                    onToggleMood={async (moodId, on) => {
                        try {
                            await musicApi.linkMood(moodId, { id: sheet.id, name: sheet.liked ? 'J’aime' : sheet.name }, on ? 'add' : 'remove');
                            loadHome();
                        } catch (err) { setNotice(errorText(err, 'Association impossible.')); }
                    }} />
            )}
        </div>
    );

}

function Header({ now, draft, onDraft, onSearch }: { now: Date; draft: string; onDraft: (q: string) => void; onSearch: (q: string) => void }) {
    return (
        <header className="mz-top">
            <div>
                <div className="mz-date">{DAYS[now.getDay()]} {now.toLocaleDateString('fr-CA', { day: 'numeric', month: 'long' })}</div>
                <h1>{greeting(now)}</h1>
            </div>
            <form className="mz-search" role="search" onSubmit={(e) => { e.preventDefault(); onSearch(draft.trim()); }}>
                <Icon name="search" size={20} />
                <input type="search" value={draft} onChange={(e) => onDraft(e.target.value)} placeholder="Titre, artiste, album…" aria-label="Rechercher de la musique" enterKeyHint="search" />
                {draft && <button type="button" className="mz-icon-btn" aria-label="Effacer" onClick={() => onSearch('')}><Icon name="close" size={18} /></button>}
            </form>
        </header>
    );
}

function SearchResults(props: {
    query: string; results: YouTubeVideo[] | null; error: boolean; onClose: () => void; busy: string | null; blocked: boolean; playingVideo: string | null;
    onPlay: (tracks: YouTubeVideo[], i: number) => void; onPlaySelection: (t: YouTubeVideo[]) => void;
    onAdd: (t: YouTubeVideo[]) => void; onMix: (t: YouTubeVideo) => void;
}) {
    const { query, error } = props;
    const results = props.results ?? [];
    const loading = props.results === null && !error;
    if (!query) return null;
    return (
        <section className="card mz-results" aria-label="Résultats de recherche">
            <div className="mz-head">
                <h2>Résultats pour « {query} »</h2>
                <button type="button" className="mz-icon-btn" aria-label="Fermer la recherche" onClick={props.onClose}><Icon name="close" size={20} /></button>
            </div>
            {loading && <p className="muted">Recherche…</p>}
            {error && <p className="muted">La recherche ne répond pas, réessaie dans un moment.</p>}
            {!loading && !error && !results.length && <p className="muted">Aucun résultat.</p>}
            {!loading && results.length > 0 && (
                <TrackList tracks={results} busy={props.busy} blocked={props.blocked} playingVideo={props.playingVideo}
                    onPlay={(i) => props.onPlay(results, i)} onPlaySelection={props.onPlaySelection} onAdd={props.onAdd} onMix={props.onMix} />
            )}
        </section>
    );
}

/** Sous-titre d'une ambiance : ses playlists, sinon ce qu'elle joue. */
const moodSub = (m: Mood) => (m.sleepMinutes
    ? `s’arrête en ${m.sleepMinutes} min`
    : m.playlists.length > 1 ? `${m.playlists.length} playlists mélangées`
        : m.playlists.length === 1 ? `« ${m.playlists[0].name} »`
            : m.hint);

const CARD_LOOK = {
    habit: { tag: 'Ton habitude', cls: 'habit' },
    rediscover: { tag: 'À redécouvrir', cls: 'again' },
    discovery: { tag: 'Découverte', cls: 'discover' },
} as const;

/** « Pour ce moment » : trois cartes (habitude, à redécouvrir, découverte), le bilan de la semaine, « Surprends-moi ». */
function ForNow({ home, busy, disabled, target, onPlay, onSurprise, onResume }: {
    home: MusicHome; busy: string | null; disabled: boolean; target?: string;
    onPlay: (c: Suggestion) => void; onSurprise: () => void; onResume: () => void;
}) {
    const cards = home.suggestions?.length ? home.suggestions : [{ ...home.suggestion, tag: 'habit' as const }];
    const r = home.state.resume;
    const week = home.week;
    return (
        <section className="mz-section mz-fornow" aria-label="Pour ce moment">
            <div className="mz-head">
                <h2>Pour ce moment</h2>
                {week?.text && <span className={`mz-week ${week.repetitive ? 'warn' : ''}`}>{week.text}{week.repetitive ? ' : et si on changeait ?' : ''}</span>}
                <button type="button" className="mz-surprise" disabled={disabled || busy === 'surprise'} onClick={onSurprise}>
                    <Icon name="shuffle" size={18} strokeWidth={2.2} />{busy === 'surprise' ? 'Je cherche…' : 'Surprends-moi'}
                </button>
            </div>
            <div className="mz-cards">
                {cards.map((c) => {
                    const look = CARD_LOOK[c.tag ?? 'habit'];
                    const mood = c.kind === 'mood' ? home.moods.find((m) => m.id === c.id) : null;
                    const key = `s:${c.kind}:${c.id}`;
                    const meta = c.tag === 'discovery' ? 'radio YouTube · se renouvelle'
                        : mood ? moodSub(mood) : c.kind === 'playlist' ? 'playlist · aléatoire' : c.kind === 'radio' ? 'radio en direct' : '';
                    return (
                        <article key={key} className={`mz-card ${look.cls}`}>
                            <span className="mz-card-tag">{c.tag === 'habit' && !c.habit ? 'Pour ce moment' : look.tag}</span>
                            <div className="mz-card-main">
                                {c.thumbnail
                                    ? <img src={c.thumbnail} alt="" className="mz-card-art" />
                                    : <span className={`mz-card-art tone-${mood ? MOOD_LOOK[mood.id]?.tone ?? 'mint' : 'dark'}`}><Icon name={mood ? MOOD_LOOK[mood.id]?.icon ?? 'music' : 'music'} size={30} /></span>}
                                <span className="mz-card-text">
                                    <strong>{c.name}</strong>
                                    <span>{c.reason}</span>
                                </span>
                            </div>
                            <div className="mz-card-foot">
                                <span>{meta}</span>
                                <button type="button" className="mz-round-play" disabled={disabled || busy === key} onClick={() => onPlay(c)}
                                    aria-label={`Lancer ${c.name}${target ? ` sur ${target}` : ''}`}>
                                    {busy === key ? '…' : <Icon name="play" size={20} strokeWidth={2.4} />}
                                </button>
                            </div>
                        </article>
                    );
                })}
            </div>
            {r && (
                <button type="button" className="mz-resume-line" disabled={disabled || busy === 'resume'} onClick={onResume}>
                    <Icon name="play" size={16} strokeWidth={2.4} />
                    <span>Reprendre <strong>{r.name}</strong></span>
                    <span className="muted">{sinceText(r.at)}{r.count ? ` · titre ${r.index + 1} sur ${r.count}` : ''}</span>
                </button>
            )}
        </section>
    );
}

function Rooms({ rooms, target, nowDevice, busy, onPick, onVolume, onMove }: {
    rooms: Room[]; target: string | null; nowDevice: string | null; busy: string | null;
    onPick: (id: string) => void; onVolume: (room: Room, level: number) => void; onMove: (room: Room) => void;
}) {
    return (
        <section className="mz-section" aria-label="Pièces">
            <div className="mz-head"><h2>Pièces</h2><span className="muted">La musique part dans la pièce sélectionnée</span></div>
            <div className="mz-rooms" role="radiogroup" aria-label="Enceinte">
                {rooms.map((r) => {
                    const selected = r.id === target;
                    const playing = r.id === nowDevice;
                    return (
                        <div key={r.id} className={`mz-room ${selected ? 'selected' : ''} ${playing ? 'playing' : ''}`}>
                            <button type="button" role="radio" aria-checked={selected} className="mz-room-pick" onClick={() => onPick(r.id)}>
                                <span className="mz-room-name">{r.name}{playing && <Equalizer />}</span>
                                <span className="muted">{playing ? 'En lecture' : r.busy ? (r.app === 'DashCast' ? 'Écran affiché' : r.app || 'Occupée') : 'Libre'}</span>
                            </button>
                            <div className="mz-room-vol" role="group" aria-label={`Volume ${r.name}`}>
                                <button type="button" aria-label={`Baisser le volume ${r.name}`} onClick={() => onVolume(r, Math.max(0, (r.volume ?? 50) - VOLUME_STEP))}><Icon name="minus" size={18} strokeWidth={2.4} /></button>
                                <span className="mz-bar" aria-hidden="true"><span style={{ width: `${r.volume ?? 0}%` }} /></span>
                                <span className="mz-vol-num" aria-live="polite">{r.volume != null ? r.volume : '–'}</span>
                                <button type="button" aria-label={`Monter le volume ${r.name}`} onClick={() => onVolume(r, Math.min(100, (r.volume ?? 50) + VOLUME_STEP))}><Icon name="plus" size={18} strokeWidth={2.4} /></button>
                            </div>
                            {nowDevice && !playing && (
                                <button type="button" className="mz-move" disabled={busy === `move:${r.id}`} onClick={() => onMove(r)}>
                                    {busy === `move:${r.id}` ? 'Déplacement…' : 'Écouter ici'}
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>
        </section>
    );
}

function Playlists({ onOpen, lastPlayed }: { onOpen: (pl: YouTubePlaylist) => void; lastPlayed: Record<string, number> }) {
    const [playlists, setPlaylists] = useState<YouTubePlaylist[]>([]);
    const [filter, setFilter] = useState<string>('again');
    // Les « j sans écoute » se comptent depuis l'ouverture de l'écran
    const [openedAt] = useState(() => Date.now());
    const [error, setError] = useState(false);

    const load = useCallback(() => {
        youtubeApi.getPlaylists()
            .then(({ playlists: list, accountError }) => { setPlaylists(list); setError(Boolean(accountError)); })
            .catch(() => setError(true));
    }, []);
    useEffect(() => {
        load();
        window.addEventListener('myhue-playlists', load);
        return () => window.removeEventListener('myhue-playlists', load);
    }, [load]);

    const owners = useMemo(() => {
        const m = new Map<string, string>();
        for (const p of playlists) if (p.accountId) m.set(p.accountId, p.accountName || 'Compte');
        return [...m.entries()];
    }, [playlists]);
    const hasLinks = playlists.some((p) => !p.accountId);
    // « À redécouvrir » : jamais lancées ici d'abord, puis les plus oubliées ; « Récentes » : l'inverse
    const lastOf = (p: YouTubePlaylist) => lastPlayed[p.id] ?? null;
    const small = playlists.filter((p) => p.itemCount != null && p.itemCount > 0 && p.itemCount < 5);
    const shown = filter === 'recent'
        ? playlists.filter((p) => lastOf(p) != null).sort((a, b) => (lastOf(b) ?? 0) - (lastOf(a) ?? 0))
        : filter === 'again'
            ? [...playlists].filter((p) => !p.liked).sort((a, b) => (lastOf(a) ?? -1) - (lastOf(b) ?? -1))
            : filter === 'small' ? small
                : playlists.filter((p) => filter === 'all' ? true : filter === 'links' ? !p.accountId : filter === 'liked' ? p.liked : p.accountId === filter);
    const ago = (p: YouTubePlaylist) => {
        const t = lastOf(p);
        if (t == null) return 'jamais lancée ici';
        const d = Math.floor((openedAt - t) / 86_400_000);
        return d < 1 ? 'aujourd’hui' : d === 1 ? 'hier' : d < 60 ? `${d} j sans écoute` : `${Math.round(d / 30)} mois sans écoute`;
    };

    return (
        <section className="mz-section" aria-label="Playlists">
            <div className="mz-head">
                <h2>Playlists</h2>
                <div className="mz-filters" role="tablist" aria-label="Filtrer les playlists">
                    <button type="button" role="tab" aria-selected={filter === 'recent'} className={filter === 'recent' ? 'on' : ''} onClick={() => setFilter('recent')}>Récentes</button>
                    <button type="button" role="tab" aria-selected={filter === 'again'} className={filter === 'again' ? 'on' : ''} onClick={() => setFilter('again')}>À redécouvrir</button>
                    <button type="button" role="tab" aria-selected={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>Toutes ({playlists.length})</button>
                    {owners.length > 1 && owners.map(([id, name]) => (
                        <button key={id} type="button" role="tab" aria-selected={filter === id} className={filter === id ? 'on' : ''} onClick={() => setFilter(id)}>{name}</button>
                    ))}
                    {owners.length > 0 && <button type="button" role="tab" aria-selected={filter === 'liked'} className={filter === 'liked' ? 'on' : ''} onClick={() => setFilter('liked')}>J’aime</button>}
                    {hasLinks && <button type="button" role="tab" aria-selected={filter === 'links'} className={filter === 'links' ? 'on' : ''} onClick={() => setFilter('links')}>Ajoutées</button>}
                    {small.length > 0 && <button type="button" role="tab" aria-selected={filter === 'small'} className={filter === 'small' ? 'on' : ''} onClick={() => setFilter('small')}>Moins de 5 titres ({small.length})</button>}
                </div>
            </div>
            {error && <p className="muted">Un compte YouTube ne répond pas pour l’instant, réessaie dans un moment.</p>}
            {!playlists.length && !error && <p className="muted">Connecte un compte YouTube plus bas, ou colle le lien d’une playlist.</p>}
            <div className="mz-playlists">
                {shown.map((p) => (
                    <button key={p.id} type="button" className="mz-pl" onClick={() => onOpen(p)}>
                        {p.liked
                            ? <span className="mz-pl-art liked"><Icon name="heart" size={36} /></span>
                            : p.thumbnail ? <img src={p.thumbnail} alt="" className="mz-pl-art" loading="lazy" /> : <span className="mz-pl-art"><Icon name="list" size={30} /></span>}
                        <strong>{p.liked ? `J’aime` : p.name}</strong>
                        {filter === 'again' || filter === 'recent'
                            ? <span className={`mz-pl-ago ${lastOf(p) == null || filter === 'again' ? 'old' : ''}`}>{ago(p)}</span>
                            : <span className="muted">{[owners.length > 1 || p.liked ? p.accountName : null, p.itemCount ? `${p.itemCount} titres` : null].filter(Boolean).join(' · ') || 'Playlist'}</span>}
                    </button>
                ))}
            </div>
        </section>
    );
}

function TrackList({ tracks, busy, blocked, playingVideo, onPlay, onPlaySelection, onAdd, onMix }: {
    tracks: YouTubeVideo[]; busy: string | null; blocked: boolean; playingVideo: string | null;
    onPlay: (i: number) => void; onPlaySelection: (t: YouTubeVideo[]) => void; onAdd: (t: YouTubeVideo[]) => void; onMix: (t: YouTubeVideo) => void;
}) {
    const [selecting, setSelecting] = useState(false);
    const [picked, setPicked] = useState<Set<string>>(new Set());
    const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    const selection = tracks.filter((t) => picked.has(t.videoId));
    const stop = () => { setSelecting(false); setPicked(new Set()); };

    return (
        <div className="mz-tracks">
            <div className="mz-tracks-bar">
                {selecting ? (
                    <>
                        <span className="muted">{selection.length} sélectionné{selection.length > 1 ? 's' : ''}</span>
                        <button type="button" className="mz-chip-btn primary" disabled={!selection.length || blocked} onClick={() => { onPlaySelection(selection); stop(); }}>
                            <Icon name="play" size={16} strokeWidth={2.4} /> Lire
                        </button>
                        <button type="button" className="mz-chip-btn" disabled={!selection.length || blocked} onClick={() => { onAdd(selection); stop(); }}>
                            <Icon name="plus" size={16} strokeWidth={2.4} /> À la file
                        </button>
                        <button type="button" className="mz-chip-btn" onClick={stop}>Annuler</button>
                    </>
                ) : (
                    <button type="button" className="mz-chip-btn" onClick={() => setSelecting(true)}><Icon name="check" size={16} strokeWidth={2.4} /> Sélectionner</button>
                )}
            </div>
            <ul>
                {tracks.map((t, i) => {
                    const playing = t.videoId === playingVideo;
                    const on = picked.has(t.videoId);
                    return (
                        <li key={`${t.videoId}-${i}`} className={`mz-track ${playing ? 'playing' : ''} ${on ? 'on' : ''}`}>
                            <button type="button" className="mz-track-main" disabled={!selecting && (blocked || busy === `t:${t.videoId}`)}
                                aria-pressed={selecting ? on : undefined}
                                onClick={() => (selecting ? toggle(t.videoId) : onPlay(i))}>
                                {selecting && <span className={`mz-check ${on ? 'on' : ''}`} aria-hidden="true">{on && <Icon name="check" size={16} strokeWidth={3} />}</span>}
                                <span className="mz-track-art">
                                    {t.thumbnail && <img src={t.thumbnail} alt="" loading="lazy" />}
                                    {(playing || busy === `t:${t.videoId}`) && <span className="mz-track-badge">{playing ? <Equalizer /> : '…'}</span>}
                                </span>
                                <span className="mz-track-text"><strong>{t.title}</strong><span className="muted">{t.artist}</span></span>
                            </button>
                            {!selecting && (
                                <span className="mz-track-actions">
                                    <button type="button" className="mz-icon-btn" aria-label={`Ajouter ${t.title} à la file`} disabled={blocked} onClick={() => onAdd([t])}><Icon name="plus" size={20} /></button>
                                    <button type="button" className="mz-icon-btn" aria-label={`Radio à partir de ${t.title}`} disabled={blocked || busy === `mix:${t.videoId}`} onClick={() => onMix(t)}><Icon name="waves" size={20} /></button>
                                </span>
                            )}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

function PlaylistSheet({ playlist, moods, busy, blocked, playingVideo, onClose, onPlayAll, onPlayAt, onPlaySelection, onAdd, onMix, onToggleMood }: {
    playlist: YouTubePlaylist; moods: Mood[]; busy: string | null; blocked: boolean; playingVideo: string | null;
    onClose: () => void; onPlayAll: (shuffle: boolean) => void; onPlayAt: (i: number, t: YouTubeVideo) => void;
    onPlaySelection: (t: YouTubeVideo[]) => void; onAdd: (t: YouTubeVideo[]) => void; onMix: (t: YouTubeVideo) => void;
    onToggleMood: (moodId: string, on: boolean) => void;
}) {
    const [tracks, setTracks] = useState<YouTubeVideo[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);

    useEffect(() => {
        youtubeApi.getPlaylistItems(playlist.id)
            .then((d) => setTracks(d.items))
            .catch(() => setError(true))
            .finally(() => setLoading(false));
    }, [playlist.id]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);


    return (
        <div className="mz-overlay" onClick={onClose}>
            <section className="mz-sheet" role="dialog" aria-modal="true" aria-label={playlist.name} onClick={(e) => e.stopPropagation()}>
                <div className="mz-sheet-head">
                    {playlist.liked
                        ? <span className="mz-sheet-art liked"><Icon name="heart" size={44} /></span>
                        : playlist.thumbnail ? <img src={playlist.thumbnail} alt="" className="mz-sheet-art" /> : <span className="mz-sheet-art"><Icon name="list" size={36} /></span>}
                    <div className="mz-sheet-title">
                        <span className="mz-eyebrow muted">{playlist.accountName || 'Playlist'}</span>
                        <h2>{playlist.liked ? `J’aime` : playlist.name}</h2>
                        <span className="muted">{loading ? 'Chargement…' : `${tracks.length} titres`}</span>
                    </div>
                    <button type="button" className="mz-icon-btn" aria-label="Fermer" onClick={onClose}><Icon name="close" size={22} /></button>
                </div>
                <div className="mz-sheet-actions">
                    <button type="button" className="mz-chip-btn primary big" disabled={blocked || !tracks.length || busy === 'pl:all'} onClick={() => onPlayAll(false)}>
                        <Icon name="play" size={18} strokeWidth={2.4} /> {busy === 'pl:all' ? 'Lancement…' : 'Tout lire'}
                    </button>
                    <button type="button" className="mz-chip-btn big" disabled={blocked || !tracks.length || busy === 'pl:shuffle'} onClick={() => onPlayAll(true)}>
                        <Icon name="shuffle" size={18} /> Aléatoire
                    </button>
                    <div className="mz-mood-link" role="group" aria-label="Ambiances qui mélangent cette playlist">
                        <span className="muted">Dans les ambiances</span>
                        {moods.filter((m) => m.id !== 'noel').map((m) => {
                            const on = m.playlists.some((p) => p.id === playlist.id);
                            return (
                                <button key={m.id} type="button" aria-pressed={on} className={`mz-mood-chip ${on ? 'on' : ''}`} onClick={() => onToggleMood(m.id, !on)}>
                                    {on && <Icon name="check" size={14} strokeWidth={2.6} />}{m.name}
                                </button>
                            );
                        })}
                    </div>
                    {!playlist.accountId && (
                        <button type="button" className="mz-chip-btn" onClick={async () => { await youtubeApi.removePlaylist(playlist.id).catch(() => {}); window.dispatchEvent(new Event('myhue-playlists')); onClose(); }}>
                            <Icon name="trash" size={16} /> Retirer
                        </button>
                    )}
                </div>
                <div className="mz-sheet-body">
                    {error && <p className="muted">Impossible de charger cette playlist.</p>}
                    {!loading && !error && (
                        <TrackList tracks={tracks} busy={busy} blocked={blocked} playingVideo={playingVideo}
                            onPlay={(i) => onPlayAt(i, tracks[i])} onPlaySelection={onPlaySelection} onAdd={onAdd} onMix={onMix} />
                    )}
                </div>
            </section>
        </div>
    );
}

function QueuePanel({ tracks, index, title, onClose, onJump }: { tracks: YouTubeVideo[]; index: number; title?: string; onClose: () => void; onJump: (i: number) => void }) {
    const current = useRef<HTMLLIElement>(null);
    useEffect(() => { current.current?.scrollIntoView({ block: 'center' }); }, []);
    return (
        <div className="mz-overlay" onClick={onClose}>
            <section className="mz-sheet narrow" role="dialog" aria-modal="true" aria-label="À suivre" onClick={(e) => e.stopPropagation()}>
                <div className="mz-sheet-head">
                    <div className="mz-sheet-title">
                        <span className="mz-eyebrow muted">{title || 'En lecture'}</span>
                        <h2>À suivre</h2>
                        <span className="muted">{index >= 0 ? `${tracks.length - index - 1} titres après celui-ci` : `${tracks.length} titres`}</span>
                    </div>
                    <button type="button" className="mz-icon-btn" aria-label="Fermer" onClick={onClose}><Icon name="close" size={22} /></button>
                </div>
                <div className="mz-sheet-body">
                    {!tracks.length && <p className="muted">Une radio joue : pas de file d’attente.</p>}
                    <ul className="mz-queue">
                        {tracks.map((t, i) => (
                            <li key={`${t.videoId}-${i}`} ref={i === index ? current : undefined} className={`${i === index ? 'current' : ''} ${i < index ? 'past' : ''}`}>
                                <button type="button" onClick={() => onJump(i)} disabled={i === index}>
                                    <span className="mz-q-num">{i === index ? <Equalizer /> : i + 1}</span>
                                    {t.thumbnail && <img src={t.thumbnail} alt="" loading="lazy" />}
                                    <span className="mz-track-text"><strong>{t.title}</strong><span className="muted">{t.artist}</span></span>
                                </button>
                            </li>
                        ))}
                    </ul>
                </div>
            </section>
        </div>
    );
}

function RadioDisc({ radio, playing, paused, busy, disabled, onPlay }: { radio: Radio; playing: boolean; paused?: boolean; busy: boolean; disabled: boolean; onPlay: () => void }) {
    return (
        <button type="button" className={`mz-radio ${playing ? 'playing' : ''}`} title={radio.sub || radio.name} disabled={disabled || busy} onClick={onPlay}>
            <span className={`mz-radio-disc tone-${RADIO_TONE[radio.type] ?? 'mint'}`}>
                {playing ? <Equalizer paused={paused} /> : <Icon name="radio" size={24} />}
            </span>
            <span>{busy ? 'Lancement…' : radio.name}</span>
        </button>
    );
}

/** Toutes les radios : par région puis par genre, recherche, étoile pour la rangée des favoris, Radio Browser pour le reste. */
function RadioSheet({ playingId, paused, busy, blocked, onClose, onPlay }: {
    playingId: string | null; paused?: boolean; busy: string | null; blocked: boolean; onClose: () => void; onPlay: (r: Radio) => void;
}) {
    const [cat, setCat] = useState<RadioCatalog | null>(null);
    const [region, setRegion] = useState('qc');
    const [q, setQ] = useState('');
    const [found, setFound] = useState<FoundRadio[] | null>(null);
    const [finding, setFinding] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => { musicApi.radios().then(setCat).catch(() => setError('Les radios ne répondent pas.')); }, []);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
    // Nouvelle recherche : les anciens résultats d'internet ne valent plus
    useEffect(() => { setFound(null); }, [q]);

    const favs = new Set(cat?.favorites ?? []);
    const toggle = async (r: Radio | FoundRadio, on: boolean) => {
        setError(null);
        try { setCat(await musicApi.favoriteRadio(r.id, on, 'url' in r ? r : undefined)); }
        catch (err) { setError(errorText(err, on ? 'Impossible d’ajouter (12 favoris au plus).' : 'Impossible de retirer.')); }
    };
    const findOnline = async () => {
        setFinding(true);
        setError(null);
        try { setFound(await musicApi.findRadios(q.trim())); } catch { setError('La recherche sur internet ne répond pas.'); setFound([]); } finally { setFinding(false); }
    };

    const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const words = norm(q).split(' ').filter(Boolean);
    const stations = cat?.stations ?? [];
    const shown = words.length
        ? stations.filter((s) => { const hay = norm(`${s.name} ${s.sub}`); return words.every((w) => hay.includes(w)); })
        : region === 'fav' ? (cat?.favorites ?? []).map((id) => stations.find((s) => s.id === id)).filter((s): s is Radio => Boolean(s))
            : stations.filter((s) => s.region === region && !s.custom);
    const groups = words.length || region === 'fav'
        ? [{ id: 'all', name: '', list: shown }]
        : (cat?.types ?? []).map((t) => ({ ...t, list: shown.filter((s) => s.type === t.id) })).filter((g) => g.list.length);

    const row = (r: Radio | FoundRadio, online = false) => {
        const fav = favs.has(r.id);
        const playing = playingId === r.id;
        return (
            <li key={r.id} className={`mz-track ${playing ? 'playing' : ''}`}>
                <button type="button" className="mz-track-main" disabled={blocked || busy === `radio:${r.id}`}
                    onClick={async () => { if (online && !fav) await toggle(r, true); onPlay(r); }}>
                    <span className={`mz-radio-dot tone-${RADIO_TONE[r.type] ?? 'mint'}`}>{playing ? <Equalizer paused={paused} /> : <Icon name="radio" size={18} />}</span>
                    <span className="mz-track-text">
                        <strong>{r.name}</strong>
                        <span className="muted">{busy === `radio:${r.id}` ? 'Lancement…' : r.sub}</span>
                    </span>
                </button>
                <span className="mz-track-actions">
                    <button type="button" className={`mz-icon-btn mz-star ${fav ? 'on' : ''}`} aria-pressed={fav}
                        aria-label={fav ? `Retirer ${r.name} des favoris` : `Ajouter ${r.name} aux favoris`} onClick={() => toggle(r, !fav)}>
                        <Icon name="star" size={20} />
                    </button>
                </span>
            </li>
        );
    };

    return (
        <div className="mz-overlay" onClick={onClose}>
            <section className="mz-sheet" role="dialog" aria-modal="true" aria-label="Toutes les radios" onClick={(e) => e.stopPropagation()}>
                <div className="mz-sheet-head">
                    <div className="mz-sheet-title">
                        <h2>Radios</h2>
                        <span className="muted">L’étoile met une radio dans ta rangée ({favs.size}/12)</span>
                    </div>
                    <button type="button" className="mz-icon-btn" aria-label="Fermer" onClick={onClose}><Icon name="close" size={22} /></button>
                </div>
                <div className="mz-sheet-actions">
                    <form className="mz-search mz-radio-search" role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 2) findOnline(); }}>
                        <Icon name="search" size={20} />
                        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom ou fréquence" aria-label="Chercher une radio" enterKeyHint="search" />
                        {q && <button type="button" className="mz-icon-btn" aria-label="Effacer" onClick={() => setQ('')}><Icon name="close" size={18} /></button>}
                    </form>
                    {!words.length && (
                        <div className="mz-mood-link" role="tablist" aria-label="Région">
                            {[...(cat?.regions ?? []), { id: 'fav', name: 'Favoris' }].map((r) => (
                                <button key={r.id} type="button" role="tab" aria-selected={region === r.id} className={`mz-mood-chip ${region === r.id ? 'on' : ''}`} onClick={() => setRegion(r.id)}>
                                    {r.id === 'fav' && <Icon name="star" size={14} />}{r.name}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
                <div className="mz-sheet-body">
                    {error && <p className="muted" role="status">{error}</p>}
                    {!cat && !error && <p className="muted">Chargement…</p>}
                    {groups.map((g) => (
                        <div key={g.id} className="mz-radio-group">
                            {g.name && <h3>{g.name}</h3>}
                            <div className="mz-tracks"><ul>{g.list.map((r) => row(r))}</ul></div>
                        </div>
                    ))}
                    {cat && region === 'fav' && !words.length && !shown.length && <p className="muted">Aucun favori : touche l’étoile d’une radio.</p>}
                    {words.length > 0 && (
                        <div className="mz-radio-group">
                            {!shown.length && <p className="muted">Pas dans la liste.</p>}
                            {found === null
                                ? q.trim().length >= 2 && (
                                    <button type="button" className="mz-chip-btn" disabled={finding} onClick={findOnline}>
                                        <Icon name="search" size={16} /> {finding ? 'Recherche…' : `Chercher « ${q.trim()} » sur internet`}
                                    </button>
                                )
                                : (
                                    <>
                                        <h3>Sur internet</h3>
                                        {found.length ? <div className="mz-tracks"><ul>{found.map((r) => row(r, true))}</ul></div> : <p className="muted">Aucune radio trouvée.</p>}
                                    </>
                                )}
                        </div>
                    )}
                </div>
            </section>
        </div>
    );
}

function PlayerBar({ home, shuffling, onQueue, onShuffle, onSleep }: {
    home: MusicHome | null; shuffling: boolean; onQueue: () => void; onShuffle: (on: boolean) => void; onSleep: (minutes: number) => void;
}) {
    const { cast } = useHomeData();
    const [clock, setClock] = useState(() => Date.now());
    useEffect(() => {
        const t = window.setInterval(() => setClock(Date.now()), 15_000);
        return () => window.clearInterval(t);
    }, []);
    const n = cast.now;
    if (!n) return null;
    const state = home?.state;
    const left = state && state.index >= 0 ? state.tracks.length - state.index - 1 : 0;
    const sleepLeft = state?.sleepAt ? Math.max(1, Math.round((state.sleepAt - clock) / 60_000)) : 0;
    const nextSleep = () => {
        const i = SLEEP_STEPS.findIndex((m) => m >= sleepLeft && (sleepLeft ? m > 0 : true));
        onSleep(sleepLeft ? (SLEEP_STEPS[(i + 1) % SLEEP_STEPS.length] ?? 0) : SLEEP_STEPS[1]);
    };
    const pct = n.duration && n.position != null ? Math.min(100, Math.round((n.position / n.duration) * 100)) : null;

    return (
        <div className="mz-player" role="region" aria-label="Lecture en cours">
            {pct != null && <div className="mz-player-progress" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>}
            {n.thumbnail ? <img src={n.thumbnail} alt="" className="mz-player-art" /> : <span className="mz-player-art"><Equalizer paused={n.paused} /></span>}
            <div className="mz-player-text">
                <strong>{n.title}</strong>
                <span className="muted">{[(state?.source?.kind === 'radio' && home?.radioLive) || n.subtitle, state?.source?.name && state.source.name !== n.title ? state.source.name : null].filter(Boolean).join(' · ')} · {n.device}</span>
            </div>
            <div className="mz-player-ctl">
                {n.queue && <button type="button" className="mz-icon-btn lg" aria-label="Titre précédent" onClick={() => cast.skip(-1)}><Icon name="prev" size={24} strokeWidth={2.2} /></button>}
                <button type="button" className="mz-play" aria-label={n.paused ? 'Reprendre' : 'Pause'} onClick={() => cast.control(n.paused ? 'play' : 'pause')}>
                    <Icon name={n.paused ? 'play' : 'pause'} size={26} strokeWidth={2.4} />
                </button>
                {n.queue && <button type="button" className="mz-icon-btn lg" aria-label="Titre suivant" onClick={() => cast.skip(1)}><Icon name="next" size={24} strokeWidth={2.2} /></button>}
                <button type="button" className="mz-icon-btn lg" aria-label="Arrêter" onClick={() => cast.control('stop')}><Icon name="stop" size={20} strokeWidth={2.4} /></button>
            </div>
            <div className="mz-player-side">
                {state && state.index >= 0 && state.tracks.length > 1 && (
                    <button type="button" className={`mz-chip-btn ${state.shuffle ? 'on' : ''}`} aria-label="Lecture aléatoire" aria-pressed={Boolean(state.shuffle)}
                        disabled={shuffling} onClick={() => onShuffle(!state.shuffle)}>
                        <Icon name="shuffle" size={18} /><span className="mz-lbl">Aléatoire</span>
                    </button>
                )}
                {state && state.tracks.length > 0 && (
                    <button type="button" className="mz-chip-btn" aria-label={`${left} à suivre, voir la file`} onClick={onQueue}><Icon name="list" size={18} />{left}<span className="mz-lbl">à suivre</span></button>
                )}
                <button type="button" className={`mz-chip-btn mz-sleep ${sleepLeft ? 'on' : ''}`} onClick={nextSleep} aria-label={sleepLeft ? `Minuterie : arrêt dans ${sleepLeft} minutes. Changer` : 'Programmer un arrêt'}>
                    <Icon name="timer" size={18} />{sleepLeft ? <> {sleepLeft} min</> : <span className="mz-lbl">Minuterie</span>}
                </button>
                <div className="mz-player-vol" role="group" aria-label="Volume">
                    <button type="button" aria-label="Baisser le volume" onClick={() => cast.volume((n.volume ?? 50) - VOLUME_STEP)}><Icon name="minus" size={18} strokeWidth={2.4} /></button>
                    <span aria-live="polite">{n.volume != null ? `${n.volume} %` : <Icon name="volume" size={18} />}</span>
                    <button type="button" aria-label="Monter le volume" onClick={() => cast.volume((n.volume ?? 50) + VOLUME_STEP)}><Icon name="plus" size={18} strokeWidth={2.4} /></button>
                </div>
            </div>
        </div>
    );
}

function Accounts({ onChange }: { onChange: () => void }) {
    const [configured, setConfigured] = useState(false);
    const [accounts, setAccounts] = useState<YouTubeAccount[]>([]);
    const [login, setLogin] = useState<DeviceLogin | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [url, setUrl] = useState('');
    const [adding, setAdding] = useState(false);

    const load = useCallback(() => youtubeApi.getAuthStatus().then((s) => {
        setConfigured(s.oauthConfigured);
        setAccounts(s.accounts ?? []);
        setLogin(s.pending && !s.pending.error ? s.pending : null);
        return s;
    }).catch(() => null), []);
    useEffect(() => { load(); }, [load]);

    // Pendant la connexion : on vérifie toutes les 3 s si le code a été saisi
    useEffect(() => {
        if (!login || login.error) return;
        const count = accounts.length;
        const timer = window.setInterval(async () => {
            const s = await youtubeApi.getAuthStatus().catch(() => null);
            if (!s) return;
            if ((s.accounts?.length ?? 0) > count || !s.pending) {
                setAccounts(s.accounts ?? []);
                setLogin(null);
                onChange();
            } else {
                setLogin(s.pending);
            }
        }, 3000);
        return () => window.clearInterval(timer);
    }, [login?.userCode, login?.error, accounts.length, onChange]);

    const connect = async () => {
        setError(null);
        try { setLogin(await youtubeApi.startLogin()); } catch (err) { setError(errorText(err, 'Connexion YouTube impossible.')); }
    };
    const addLink = async () => {
        if (!url.trim()) return;
        setAdding(true);
        try { await youtubeApi.addPlaylist(url.trim()); setUrl(''); onChange(); } catch (err) { setError(errorText(err, 'Lien de playlist non reconnu.')); } finally { setAdding(false); }
    };

    return (
        <section className="card mz-accounts" aria-label="Comptes YouTube">
            <div className="mz-accounts-row">
                <h2 className="card-title">Comptes YouTube</h2>
                <div className="mz-account-list">
                    {accounts.map((a) => (
                        <span key={a.id} className="mz-account">
                            <Icon name="user" size={16} /> {a.name}
                            <button type="button" aria-label={`Déconnecter ${a.name}`} onClick={async () => { await youtubeApi.logout(a.id).catch(() => {}); load(); onChange(); }}><Icon name="close" size={14} /></button>
                        </span>
                    ))}
                    {configured && !login && (
                        <button type="button" className="mz-chip-btn" onClick={connect}><Icon name="plus" size={16} /> {accounts.length ? 'Ajouter un compte' : 'Connecter mon compte'}</button>
                    )}
                </div>
                <form className="mz-link" onSubmit={(e) => { e.preventDefault(); addLink(); }}>
                    <input type="url" inputMode="url" placeholder="Lien d’une playlist (YouTube ou YouTube Music)" aria-label="Lien d’une playlist" value={url} onChange={(e) => setUrl(e.target.value)} />
                    <button type="submit" className="mz-icon-btn" aria-label="Ajouter la playlist" disabled={adding || !url.trim()}><Icon name="plus" size={20} strokeWidth={2.2} /></button>
                </form>
            </div>
            {login && (
                <div className="yt-login" role="status">
                    {login.error ? (
                        <><p>{login.error}</p><button type="button" className="ghost-btn" onClick={connect}>Recommencer</button></>
                    ) : (
                        <>
                            <p>Sur le téléphone de la personne à ajouter, ouvre <strong>{login.verificationUrl.replace(/^https?:\/\/(www\.)?/, '')}</strong> et entre ce code :</p>
                            <p className="yt-login-code">{login.userCode}</p>
                            <p className="muted">Google affichera « application non vérifiée » : c’est normal, choisis Continuer. La page se met à jour toute seule.</p>
                            <button type="button" className="ghost-btn" onClick={() => { youtubeApi.cancelLogin().catch(() => {}); setLogin(null); }}>Annuler</button>
                        </>
                    )}
                </div>
            )}
            {error && <p className="muted" role="status">{error}</p>}
        </section>
    );
}
