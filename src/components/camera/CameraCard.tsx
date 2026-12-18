import { useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { cameraPoll } from '../home/widgets/polls';
import { StatusPill, WidgetCard } from '../home/widgets/WidgetCard';
import { Icon } from '../Icon';
import { CameraLive } from './CameraLive';
import './Camera.css';

/** /api/camera (server/camera.js) */
export interface CameraView {
    enabled: boolean;
    /** Répond sur le réseau (vérifié toutes les 5 min par le Pi) */
    online: boolean;
    /** Quelqu'un est à la maison : MyHue ne regarde pas de lui-même */
    private: boolean;
    checkedAt: number | null;
    since: number | null;
    lastShotAt: number | null;
}

const PHOTO_EVERY_MS = 2 * 60_000;
const hourOf = (ts: number) => new Date(ts).toLocaleTimeString('fr-CA', { hour: 'numeric', minute: '2-digit' }).replace(':', ' h ');

/** Une photo fraîche toutes les 2 min tant que la carte est à l'écran (maison vide seulement). */
function usePhoto(active: boolean) {
    const [photo, setPhoto] = useState<{ url: string; at: number } | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (!active) return;
        let alive = true;
        let url: string | null = null;
        const load = async () => {
            if (document.hidden) return;
            try {
                const r = await fetch('/api/camera/snapshot.jpg', { cache: 'no-store' });
                if (!r.ok) throw new Error(String(r.status));
                const at = Number(r.headers.get('X-Shot-At')) || Date.now();
                const next = URL.createObjectURL(await r.blob());
                if (!alive) return URL.revokeObjectURL(next);
                if (url) URL.revokeObjectURL(url);
                url = next;
                setPhoto({ url: next, at });
                setFailed(false);
            } catch {
                if (alive) setFailed(true);
            }
        };
        load();
        const t = setInterval(load, PHOTO_EVERY_MS);
        return () => { alive = false; clearInterval(t); if (url) URL.revokeObjectURL(url); };
    }, [active]);
    return { photo, failed };
}

/**
 * Carte « Caméra » de l'accueil. Débranchée : absente (le Pi la retire de « Maintenant »).
 * Maison vide : la dernière photo, et le direct d'un toucher. Quelqu'un là : en pause.
 */
export function CameraCard() {
    const view = cameraPoll.use();
    const [live, setLive] = useState(false);
    const watching = Boolean(view?.online && !view.private);
    const { photo, failed } = usePhoto(watching);
    if (!view?.enabled) return null;

    const pill = !view.online
        ? <StatusPill level="off">Débranchée</StatusPill>
        : view.private
            ? <StatusPill level="off">En pause</StatusPill>
            : <StatusPill level="ok">Veille</StatusPill>;

    return (
        <WidgetCard className="camera-card" label="Caméra du salon" title="Caméra · salon" pills={pill}>
            {!view.online ? (
                <p className="wcard-line">Débranchée. Elle revient toute seule quand on la rebranche.</p>
            ) : view.private ? (
                <>
                    <p className="wcard-line">En pause pendant que vous êtes là : MyHue ne regarde pas.</p>
                    <button type="button" className="camera-btn" onClick={() => setLive(true)}>
                        <Icon name="camera" size={18} strokeWidth={2} /> Regarder quand même
                    </button>
                </>
            ) : (
                <button type="button" className="camera-thumb" onClick={() => setLive(true)} aria-label="Voir le salon en direct">
                    {photo ? <img src={photo.url} alt="Le salon" /> : <span className="camera-thumb-wait">{failed ? 'Pas d’image pour l’instant' : 'Photo en cours…'}</span>}
                    <span className="camera-thumb-cap">
                        <Icon name="play" size={14} strokeWidth={2.4} />
                        {photo ? `Photo de ${hourOf(photo.at)} · direct` : 'Direct'}
                    </span>
                </button>
            )}
            <AnimatePresence>
                {live && <CameraLive key="live" onClose={() => setLive(false)} />}
            </AnimatePresence>
        </WidgetCard>
    );
}
