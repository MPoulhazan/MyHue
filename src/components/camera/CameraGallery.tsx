import { useEffect, useState } from 'react';
import axios from 'axios';
import { AnimatePresence } from 'framer-motion';
import { WidgetSheet } from '../home/widgets/WidgetCard';
import { Icon } from '../Icon';

/** /api/camera/clips (server/cameraWatch.js) */
export interface Media {
    id: string;
    at: number;
    kind: 'clip' | 'photo';
    source: 'alert' | 'manual' | 'motion';
    /** Clip sur mouvement : ce que la caméra a reconnu */
    label?: 'person' | 'cooper' | 'motion';
    reason: string;
    seconds?: number;
    /** Gardé au-delà de 7 jours */
    keep?: boolean;
}
type Filter = 'all' | 'photo' | 'clip' | 'motion' | 'alert';
const FILTERS: { id: Filter; label: string }[] = [
    { id: 'all', label: 'Tout' }, { id: 'photo', label: 'Photos' }, { id: 'clip', label: 'Clips' }, { id: 'motion', label: 'Mouvement' }, { id: 'alert', label: 'Alertes' },
];
const match = (c: Media, f: Filter) => f === 'all' || (f === 'alert' || f === 'motion' ? c.source === f : c.kind === f);
/** Pastille sur la vignette */
const badgeOf = (c: Media): { text: string; cls: string } | null => {
    if (c.source === 'alert') return { text: 'Alerte', cls: 'alert' };
    if (c.source !== 'motion') return null;
    if (c.label === 'person') return { text: 'Personne', cls: 'alert' };
    if (c.label === 'cooper') return { text: 'Cooper', cls: 'cooper' };
    return { text: 'Mouvement', cls: 'motion' };
};

const whenOf = (ts: number) => {
    const d = new Date(ts);
    const day = d.toDateString() === new Date().toDateString() ? 'Aujourd’hui' : d.toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
    return `${day.charAt(0).toUpperCase()}${day.slice(1)}, ${d.toLocaleTimeString('fr-CA', { hour: 'numeric', minute: '2-digit' }).replace(':', ' h ')}`;
};
/** Vignette : « 14 h 55 » aujourd'hui, « ven. 18 · 14 h 55 » avant */
const shortOf = (ts: number) => {
    const d = new Date(ts);
    const h = d.toLocaleTimeString('fr-CA', { hour: 'numeric', minute: '2-digit' }).replace(':', ' h ');
    return d.toDateString() === new Date().toDateString() ? h : `${d.toLocaleDateString('fr-CA', { weekday: 'short', day: 'numeric' })} · ${h}`;
};
const hourOf = (ts: number) => new Date(ts).toLocaleTimeString('fr-CA', { hour: 'numeric', minute: '2-digit' }).replace(':', ' h ');
const errorOf = (e: unknown) => (axios.isAxiosError(e) ? (e.response?.data as { error?: string })?.error || 'pas de réponse' : 'pas de réponse');
const fileOf = (m: Media) => `/api/camera/clips/${m.id}.${m.kind === 'photo' ? 'jpg' : 'mp4'}`;

/** Une photo ou un clip en grand, avec ses actions ; flèches pour passer au suivant. */
function Viewer({ items, index, onIndex, onChange, onClose }: {
    items: Media[]; index: number; onIndex: (i: number) => void; onChange: (clips: Media[]) => void; onClose: () => void;
}) {
    const m = items[index];
    const [note, setNote] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
            if (e.key === 'ArrowRight' && index < items.length - 1) onIndex(index + 1);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [index, items.length, onIndex]);
    if (!m) return null;

    const act = async (fn: () => Promise<string | null>) => {
        setBusy(true);
        setNote(null);
        try { setNote(await fn()); } catch (e) { setNote(`Pas pu : ${errorOf(e)}.`); } finally { setBusy(false); }
    };
    const keep = () => act(async () => {
        const { data } = await axios.post<{ clips: Media[] }>(`/api/camera/clips/${m.id}/keep`, { keep: !m.keep });
        onChange(data.clips);
        return m.keep ? 'Sera effacé au bout de 7 jours.' : 'Gardé : il ne sera pas effacé.';
    });
    const send = () => act(async () => {
        await axios.post(`/api/camera/clips/${m.id}/send`);
        return 'Envoyé sur Telegram.';
    });
    const remove = () => act(async () => {
        const { data } = await axios.delete<{ clips: Media[] }>(`/api/camera/clips/${m.id}`);
        onChange(data.clips);
        if (!data.clips.length) onClose();
        else onIndex(Math.min(index, data.clips.length - 1));
        return null;
    });

    return (
        <WidgetSheet title={whenOf(m.at)} className="camera-viewer" onClose={onClose}>
            <div className="camera-viewer-stage">
                {m.kind === 'photo'
                    ? <img key={m.id} src={fileOf(m)} alt={m.reason} />
                    : <video key={m.id} src={fileOf(m)} poster={`/api/camera/clips/${m.id}.jpg`} autoPlay controls playsInline />}
                {index > 0 && (
                    <button type="button" className="camera-viewer-nav prev" aria-label="Plus récent" onClick={() => onIndex(index - 1)}><Icon name="prev" size={22} strokeWidth={2.2} /></button>
                )}
                {index < items.length - 1 && (
                    <button type="button" className="camera-viewer-nav next" aria-label="Plus ancien" onClick={() => onIndex(index + 1)}><Icon name="next" size={22} strokeWidth={2.2} /></button>
                )}
            </div>
            <p className="camera-viewer-meta">
                <b>{m.kind === 'photo' ? 'Photo' : `Clip${m.seconds ? ` de ${m.seconds} s` : ''}`}</b> · {m.reason}
                {m.keep ? ' · gardé' : ''}
            </p>
            <div className="camera-row camera-viewer-actions">
                <a className="camera-btn" href={`${fileOf(m)}?dl=1`} download><Icon name="download" size={18} strokeWidth={2} /> Télécharger</a>
                <button type="button" className="camera-btn" onClick={send} disabled={busy}><Icon name="send" size={18} strokeWidth={2} /> Telegram</button>
                <button type="button" className={`camera-btn${m.keep ? ' on' : ''}`} onClick={keep} disabled={busy} aria-pressed={Boolean(m.keep)}>
                    <Icon name="pin" size={18} strokeWidth={2} /> {m.keep ? 'Gardé' : 'Garder'}
                </button>
                <button type="button" className="camera-btn danger" onClick={remove} disabled={busy}><Icon name="trash" size={18} strokeWidth={2} /> Effacer</button>
            </div>
            {note && <p className="wcard-line camera-note" aria-live="polite">{note}</p>}
        </WidgetSheet>
    );
}

/** /api/camera/day */
interface DayInfo { date: string; from: number; to: number; awake: [number, number][]; away: [number, number][] }
interface DayCount { date: string; count: number }
/** /api/camera/clips : summary (résumé du dernier retour, 3 h) */
interface ReturnSummary { from: number; to: number; text: string; persons: number }

const dayLabel = (date: string, i: number) => {
    if (i === 0) return 'Aujourd’hui';
    if (i === 1) return 'Hier';
    const d = new Date(`${date}T12:00:00`);
    const t = d.toLocaleDateString('fr-CA', { weekday: 'short', day: 'numeric' });
    return t.charAt(0).toUpperCase() + t.slice(1);
};
const localDate = (ts: number) => {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** La journée sur une barre de 24 h : maison vide, caméra réveillée, un point par photo ou clip. */
function DayBar({ info, items, onOpen }: { info: DayInfo; items: Media[]; onOpen: (i: number) => void }) {
    const span = info.to - info.from;
    const pos = (ts: number) => `${Math.max(0, Math.min(100, ((ts - info.from) / span) * 100))}%`;
    const width = ([a, b]: [number, number]) => `${((b - a) / span) * 100}%`;
    const [now] = useState(() => Date.now());
    return (
        <div className="camera-day">
            <div className="camera-day-bar">
                {info.away.map((r) => <span key={`a${r[0]}`} className="camera-day-away" style={{ left: pos(r[0]), width: width(r) }} />)}
                {info.awake.map((r) => <span key={`w${r[0]}`} className="camera-day-awake" style={{ left: pos(r[0]), width: width(r) }} />)}
                {now > info.from && now < info.to && <span className="camera-day-now" style={{ left: pos(now) }} />}
                {items.map((c, i) => {
                    const b = badgeOf(c);
                    return (
                        <button key={c.id} type="button" className={`camera-day-dot ${b?.cls ?? c.kind}`} style={{ left: pos(c.at) }}
                            aria-label={`${c.kind === 'photo' ? 'Photo' : 'Clip'} de ${hourOf(c.at)} : ${c.reason}`} onClick={() => onOpen(i)} />
                    );
                })}
            </div>
            <div className="camera-day-hours" aria-hidden="true">
                {[0, 6, 12, 18, 24].map((h) => <span key={h} style={{ left: `${(h / 24) * 100}%` }}>{h} h</span>)}
            </div>
            <div className="camera-day-legend">
                <span><i className="away" /> Maison vide</span>
                <span><i className="awake" /> Caméra réveillée</span>
                <span><i className="dot alert" /> Personne ou alerte</span>
                <span><i className="dot cooper" /> Cooper</span>
                <span><i className="dot" /> Autre</span>
            </div>
        </div>
    );
}

/**
 * Photos et clips du salon : alertes, mouvements maison vide et ceux pris à la main. Gardés 7 jours sur le Pi,
 * sauf ceux marqués « Garder ». `version` change à chaque nouvelle prise : on recharge.
 */
export function CameraGallery({ version = 0 }: { version?: number }) {
    const [clips, setClips] = useState<Media[] | null>(null);
    const [recording, setRecording] = useState(false);
    const [summary, setSummary] = useState<ReturnSummary | null>(null);
    const [days, setDays] = useState<DayCount[]>([]);
    const [filter, setFilter] = useState<Filter>('all');
    const [mode, setMode] = useState<'grid' | 'day'>('grid');
    const [date, setDate] = useState<string | null>(null);
    const [info, setInfo] = useState<DayInfo | null>(null);
    const [open, setOpen] = useState<number | null>(null);

    useEffect(() => {
        let alive = true;
        axios.get<{ clips: Media[]; recording: unknown; summary?: ReturnSummary | null; days?: DayCount[] }>('/api/camera/clips')
            .then(({ data }) => {
                if (!alive) return;
                setClips(data.clips);
                setRecording(Boolean(data.recording));
                setSummary(data.summary ?? null);
                setDays(data.days ?? []);
            })
            .catch(() => { if (alive) setClips([]); });
        return () => { alive = false; };
    }, [version]);

    const day = date ?? days[0]?.date ?? null;
    useEffect(() => {
        if (mode !== 'day' || !day) return;
        let alive = true;
        axios.get<DayInfo>('/api/camera/day', { params: { date: day } })
            .then(({ data }) => { if (alive) setInfo(data); })
            .catch(() => { if (alive) setInfo(null); });
        return () => { alive = false; };
    }, [mode, day, version]);

    const dayInfo = mode === 'day' && info && info.date === day ? info : null;
    const shown = (clips ?? []).filter((c) => match(c, filter) && (!dayInfo || (c.at >= dayInfo.from && c.at < dayInfo.to)));
    const showDay = (d: string) => { setMode('day'); setDate(d); setOpen(null); };
    // Jour : regroupé par heure, du plus récent au plus ancien (même ordre que la visionneuse)
    const groups: { hour: string; items: { c: Media; i: number }[] }[] = [];
    if (mode === 'day') {
        shown.forEach((c, i) => {
            const hour = `${new Date(c.at).getHours()} h`;
            const g = groups[groups.length - 1];
            if (g?.hour === hour) g.items.push({ c, i });
            else groups.push({ hour, items: [{ c, i }] });
        });
    }
    const tile = (c: Media, i: number) => (
        <li key={c.id}>
            <button type="button" className="camera-tile" onClick={() => setOpen(i)} aria-label={`${c.kind === 'photo' ? 'Photo' : 'Clip'} de ${hourOf(c.at)} : ${c.reason}`}>
                <img src={`/api/camera/clips/${c.id}.jpg`} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
                {c.kind === 'clip' && <span className="camera-tile-play"><Icon name="play" size={20} strokeWidth={2.4} /></span>}
                <span className="camera-tile-cap">
                    {(() => { const b = badgeOf(c); return b && <i className={b.cls}>{b.text}</i>; })()}
                    {c.keep && <Icon name="pin" size={12} strokeWidth={2.4} />}
                    {mode === 'day' ? hourOf(c.at) : shortOf(c.at)}
                </span>
            </button>
        </li>
    );
    const empty = clips && clips.length ? (mode === 'day' ? 'Rien ce jour-là.' : 'Rien de ce genre ces 7 derniers jours.') : 'Rien ces 7 derniers jours. Le bouton photo sur l’image en prend une.';

    return (
        <section className="camera-gallery" aria-label="Photos et clips">
            <div className="camera-gallery-head">
                <h3>Photos et clips</h3>
                <div className="camera-filters" role="group" aria-label="Présentation">
                    <button type="button" className={`camera-chip${mode === 'grid' ? ' on' : ''}`} aria-pressed={mode === 'grid'} onClick={() => { setMode('grid'); setOpen(null); }}>Grille</button>
                    <button type="button" className={`camera-chip${mode === 'day' ? ' on' : ''}`} aria-pressed={mode === 'day'} onClick={() => day && showDay(day)}>Journée</button>
                </div>
            </div>
            {summary && (
                <div className={`camera-summary${summary.persons ? ' alert' : ''}`}>
                    <Icon name={summary.persons ? 'alert' : 'home'} size={20} strokeWidth={2} />
                    <span>{summary.text}</span>
                    {!(mode === 'day' && day === localDate(summary.to)) && (
                        <button type="button" className="camera-btn" onClick={() => showDay(localDate(summary.to))}>Voir la journée</button>
                    )}
                </div>
            )}
            {mode === 'day' && (
                <div className="camera-filters camera-days" role="group" aria-label="Jour">
                    {days.map((d, i) => (i < 2 || d.count > 0) && (
                        <button key={d.date} type="button" className={`camera-chip${day === d.date ? ' on' : ''}`} aria-pressed={day === d.date} onClick={() => showDay(d.date)}>
                            {dayLabel(d.date, i)}{d.count ? <small> {d.count}</small> : null}
                        </button>
                    ))}
                </div>
            )}
            <div className="camera-filters" role="group" aria-label="Afficher">
                {FILTERS.map((f) => (
                    <button key={f.id} type="button" className={`camera-chip${filter === f.id ? ' on' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
                ))}
            </div>
            {mode === 'day' && dayInfo && <DayBar info={dayInfo} items={shown} onOpen={setOpen} />}
            {recording && <p className="wcard-line camera-note">Un clip est en train de s’enregistrer…</p>}
            {clips === null || (mode === 'day' && !dayInfo) ? null : shown.length === 0 ? (
                <p className="wcard-line camera-note">{empty}</p>
            ) : mode === 'day' ? (
                groups.map((g) => (
                    <div key={g.hour} className="camera-hour">
                        <h4>{g.hour}</h4>
                        <ul className="camera-grid">{g.items.map(({ c, i }) => tile(c, i))}</ul>
                    </div>
                ))
            ) : (
                <ul className="camera-grid">{shown.map((c, i) => tile(c, i))}</ul>
            )}
            <AnimatePresence>
                {open !== null && shown[open] && (
                    <Viewer key="viewer" items={shown} index={open} onIndex={setOpen} onChange={setClips} onClose={() => setOpen(null)} />
                )}
            </AnimatePresence>
        </section>
    );
}
