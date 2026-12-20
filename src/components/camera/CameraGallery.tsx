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

/**
 * Photos et clips du salon : alertes, mouvements maison vide et ceux pris à la main. Gardés 7 jours sur le Pi,
 * sauf ceux marqués « Garder ». `version` change à chaque nouvelle prise : on recharge.
 */
export function CameraGallery({ version = 0 }: { version?: number }) {
    const [clips, setClips] = useState<Media[] | null>(null);
    const [recording, setRecording] = useState(false);
    const [filter, setFilter] = useState<Filter>('all');
    const [open, setOpen] = useState<number | null>(null);

    useEffect(() => {
        let alive = true;
        axios.get<{ clips: Media[]; recording: unknown }>('/api/camera/clips')
            .then(({ data }) => { if (alive) { setClips(data.clips); setRecording(Boolean(data.recording)); } })
            .catch(() => { if (alive) setClips([]); });
        return () => { alive = false; };
    }, [version]);

    const shown = (clips ?? []).filter((c) => match(c, filter));

    return (
        <section className="camera-gallery" aria-label="Photos et clips">
            <div className="camera-gallery-head">
                <h3>Photos et clips</h3>
                <div className="camera-filters" role="group" aria-label="Afficher">
                    {FILTERS.map((f) => (
                        <button key={f.id} type="button" className={`camera-chip${filter === f.id ? ' on' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
                    ))}
                </div>
            </div>
            {recording && <p className="wcard-line camera-note">Un clip est en train de s’enregistrer…</p>}
            {clips === null ? null : shown.length === 0 ? (
                <p className="wcard-line camera-note">{clips.length ? 'Rien de ce genre ces 7 derniers jours.' : 'Rien ces 7 derniers jours. Le bouton photo sur l’image en prend une.'}</p>
            ) : (
                <ul className="camera-grid">
                    {shown.map((c, i) => (
                        <li key={c.id}>
                            <button type="button" className="camera-tile" onClick={() => setOpen(i)} aria-label={`${c.kind === 'photo' ? 'Photo' : 'Clip'} de ${hourOf(c.at)} : ${c.reason}`}>
                                <img src={`/api/camera/clips/${c.id}.jpg`} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
                                {c.kind === 'clip' && <span className="camera-tile-play"><Icon name="play" size={20} strokeWidth={2.4} /></span>}
                                <span className="camera-tile-cap">
                                    {(() => { const b = badgeOf(c); return b && <i className={b.cls}>{b.text}</i>; })()}
                                    {c.keep && <Icon name="pin" size={12} strokeWidth={2.4} />}
                                    {shortOf(c.at)}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            <AnimatePresence>
                {open !== null && shown[open] && (
                    <Viewer key="viewer" items={shown} index={open} onIndex={setOpen} onChange={setClips} onClose={() => setOpen(null)} />
                )}
            </AnimatePresence>
        </section>
    );
}
