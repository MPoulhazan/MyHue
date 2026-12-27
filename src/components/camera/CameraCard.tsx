import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cameraPoll } from '../home/widgets/polls';
import { StatusPill, WidgetCard } from '../home/widgets/WidgetCard';
import { Icon } from '../Icon';
import { cameraState, hourOf, useCameraPower } from './cameraState';
import './Camera.css';

/** /api/camera (server/camera.js) */
export interface CameraView {
    enabled: boolean;
    /** Répond sur le réseau (vérifié toutes les 5 min par le Pi) */
    online: boolean;
    /** Allumée mais plus d'image, même après réparation automatique */
    videoDown?: boolean;
    /** Quelqu'un est à la maison : MyHue ne regarde pas de lui-même */
    private: boolean;
    /** En veille : elle ne filme pas du tout (null : on ne sait pas) */
    asleep: boolean | null;
    /** MyHue sait la mettre en veille (clé locale obtenue) */
    canSleep: boolean;
    /** Veille quand quelqu'un est là, réveil maison vide */
    autoSleep: boolean;
    /** Reste allumée quand seul le Pixel 7 est à la maison */
    awakeWhenSolo?: boolean;
    /** En ce moment, seul le Pixel 7 est là (et le réglage est actif) */
    solo?: boolean;
    /** Clips sur mouvement quand la maison est vide */
    motionClips: boolean;
    /** Coupée à la main jusqu'au prochain retour */
    holdOff: boolean;
    /** Réveillée à la main jusqu'à (ms) */
    wakeUntil: number | null;
    checkedAt: number | null;
    since: number | null;
    lastShotAt: number | null;
    /** Position enregistrée où elle se trouve : 'front' (le salon), 'back' (dehors) */
    spot?: 'front' | 'back' | null;
    turning?: boolean;
}

const PHOTO_EVERY_MS = 2 * 60_000;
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
 * Maison vide : la dernière photo ; un toucher ouvre l'écran Caméra (/camera).
 * Quelqu'un là : en veille ; allumée quand même, la carte le dit et propose de la rendormir.
 */
export function CameraCard() {
    const view = cameraPoll.use();
    const navigate = useNavigate();
    const { power, busy, error } = useCameraPower();
    const awake = view?.asleep !== true;
    const { photo, failed } = usePhoto(Boolean(view?.online && !view.private && awake));
    if (!view?.enabled) return null;

    // Regarder une caméra en veille : on la réveille d'abord
    const watch = async () => {
        if (view.asleep && !(await power(true))) return;
        navigate('/camera');
    };
    const state = cameraState(view);

    let body;
    if (!view.online) {
        body = <p className="wcard-line">{state.line}</p>;
    } else if (view.asleep) {
        body = (
            <>
                <p className="wcard-line">{state.line}</p>
                <button type="button" className="camera-btn" onClick={watch} disabled={busy}>
                    <Icon name="camera" size={18} strokeWidth={2} /> {busy ? 'Réveil…' : view.private ? 'Regarder quand même' : 'La rallumer'}
                </button>
            </>
        );
    } else if (view.private) {
        body = (
            <>
                <p className="wcard-line">{state.line}</p>
                <div className="camera-row">
                    <button type="button" className="camera-btn" onClick={watch}>
                        <Icon name="camera" size={18} strokeWidth={2} /> {view.canSleep ? 'Regarder' : 'Regarder quand même'}
                    </button>
                    {view.canSleep && (
                        <button type="button" className="camera-btn" onClick={() => power(false)} disabled={busy}>
                            <Icon name="moon" size={18} strokeWidth={2} /> En veille
                        </button>
                    )}
                </div>
            </>
        );
    } else {
        body = (
            <button type="button" className="camera-thumb" onClick={watch} aria-label="Voir le salon en direct">
                {photo ? <img src={photo.url} alt="Le salon" /> : <span className="camera-thumb-wait">{failed ? 'Pas d’image pour l’instant' : 'Photo en cours…'}</span>}
                <span className="camera-thumb-cap">
                    <Icon name="play" size={14} strokeWidth={2.4} />
                    {photo ? `Photo de ${hourOf(photo.at)} · direct` : 'Direct'}
                </span>
            </button>
        );
    }

    return (
        <WidgetCard className="camera-card" label="Caméra du salon" title="Caméra · salon" to="/camera"
            pills={<StatusPill level={state.level}>{state.pill}</StatusPill>}>
            {body}
            {error && <p className="wcard-line camera-note">{error}</p>}
        </WidgetCard>
    );
}
