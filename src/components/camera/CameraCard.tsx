import { useEffect, useState } from 'react';
import axios from 'axios';
import { AnimatePresence } from 'framer-motion';
import { cameraPoll } from '../home/widgets/polls';
import { StatusPill, WidgetCard } from '../home/widgets/WidgetCard';
import { Icon } from '../Icon';
import { CameraLive } from './CameraLive';
import { CameraClips } from './CameraClips';
import './Camera.css';

/** /api/camera (server/camera.js) */
export interface CameraView {
    enabled: boolean;
    /** Répond sur le réseau (vérifié toutes les 5 min par le Pi) */
    online: boolean;
    /** Quelqu'un est à la maison : MyHue ne regarde pas de lui-même */
    private: boolean;
    /** En veille : elle ne filme pas du tout (null : on ne sait pas) */
    asleep: boolean | null;
    /** MyHue sait la mettre en veille (clé locale obtenue) */
    canSleep: boolean;
    /** Veille quand quelqu'un est là, réveil maison vide */
    autoSleep: boolean;
    /** Coupée à la main jusqu'au prochain retour */
    holdOff: boolean;
    /** Réveillée à la main jusqu'à (ms) */
    wakeUntil: number | null;
    checkedAt: number | null;
    since: number | null;
    lastShotAt: number | null;
}

const PHOTO_EVERY_MS = 2 * 60_000;
const hourOf = (ts: number) => new Date(ts).toLocaleTimeString('fr-CA', { hour: 'numeric', minute: '2-digit' }).replace(':', ' h ');
const errorOf = (e: unknown, fallback: string) => (axios.isAxiosError(e) ? e.response?.data?.error || fallback : fallback);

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

/** Réglage de la carte : la veille automatique. */
function CameraSettings({ view }: { view: CameraView }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const toggle = async () => {
        setBusy(true);
        setError(null);
        try {
            const { data } = await axios.post<CameraView>('/api/camera/settings', { autoSleep: !view.autoSleep });
            cameraPoll.publish(data);
        } catch (e) {
            setError(errorOf(e, 'Réglage impossible pour l’instant'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="camera-settings">
            <CameraClips canTest={view.online && view.asleep === false} />
            <h3>Réglages</h3>
            {view.canSleep ? (
                <div className="camera-switch">
                    <span>
                        <b>Veille quand quelqu’un est là</b>
                        <small>Elle ne filme pas du tout pendant que vous êtes à la maison, et se réveille quand l’appart se vide.</small>
                    </span>
                    <button type="button" className={`camera-toggle ${view.autoSleep ? 'on' : ''}`} role="switch" aria-checked={view.autoSleep}
                        aria-label="Veille quand quelqu’un est là" disabled={busy} onClick={toggle}><i /></button>
                </div>
            ) : (
                <p className="wcard-line">MyHue n’a pas encore la clé de la caméra : il ne regarde pas quand quelqu’un est là, mais ne peut pas la mettre en veille.</p>
            )}
            <ul className="camera-facts">
                <li>Débranchée, elle disparaît de l’accueil et revient toute seule (vérifié toutes les 5 min).</li>
                <li>« Regarder quand même » la réveille 10 min, puis elle se rendort.</li>
                <li>À la voix : « coupe la caméra », « rallume la caméra », « la caméra est allumée ? ».</li>
            </ul>
            {error && <p className="wcard-line camera-note">{error}</p>}
        </div>
    );
}

/**
 * Carte « Caméra » de l'accueil. Débranchée : absente (le Pi la retire de « Maintenant »).
 * Maison vide : la dernière photo, et le direct d'un toucher. Quelqu'un là : en veille ;
 * allumée quand même, la carte le dit et propose de la rendormir.
 */
export function CameraCard() {
    const view = cameraPoll.use();
    const [live, setLive] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const awake = view?.asleep !== true;
    const { photo, failed } = usePhoto(Boolean(view?.online && !view.private && awake));
    if (!view?.enabled) return null;

    const power = async (on: boolean) => {
        setBusy(true);
        setError(null);
        try {
            const { data } = await axios.post<CameraView>('/api/camera/power', { on });
            cameraPoll.publish(data);
            return true;
        } catch (e) {
            setError(errorOf(e, 'La caméra ne répond pas'));
            return false;
        } finally {
            setBusy(false);
        }
    };
    // Regarder une caméra en veille : on la réveille d'abord
    const watch = async () => {
        if (view.asleep && !(await power(true))) return;
        setLive(true);
    };

    const pill = !view.online
        ? <StatusPill level="off">Débranchée</StatusPill>
        : view.asleep
            ? <StatusPill level="off">En veille</StatusPill>
            : view.private
                ? view.canSleep ? <StatusPill level="warn">Allumée</StatusPill> : <StatusPill level="off">En pause</StatusPill>
                : <StatusPill level="ok">Veille sur l’appart</StatusPill>;

    let body;
    if (!view.online) {
        body = <p className="wcard-line">Débranchée. Elle revient toute seule quand on la rebranche.</p>;
    } else if (view.asleep) {
        body = (
            <>
                <p className="wcard-line">{view.private ? 'En veille pendant que vous êtes là : elle ne filme pas.' : 'Coupée à la main jusqu’à votre retour.'}</p>
                <button type="button" className="camera-btn" onClick={watch} disabled={busy}>
                    <Icon name="camera" size={18} strokeWidth={2} /> {busy ? 'Réveil…' : view.private ? 'Regarder quand même' : 'La rallumer'}
                </button>
            </>
        );
    } else if (view.private) {
        body = (
            <>
                <p className="wcard-line">
                    {view.canSleep ? 'Allumée pendant que vous êtes là.' : 'En pause pendant que vous êtes là : MyHue ne regarde pas.'}
                    {view.wakeUntil ? ` Elle se rendort à ${hourOf(view.wakeUntil)}.` : ''}
                </p>
                <div className="camera-row">
                    <button type="button" className="camera-btn" onClick={() => setLive(true)}>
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
            <button type="button" className="camera-thumb" onClick={() => setLive(true)} aria-label="Voir le salon en direct">
                {photo ? <img src={photo.url} alt="Le salon" /> : <span className="camera-thumb-wait">{failed ? 'Pas d’image pour l’instant' : 'Photo en cours…'}</span>}
                <span className="camera-thumb-cap">
                    <Icon name="play" size={14} strokeWidth={2.4} />
                    {photo ? `Photo de ${hourOf(photo.at)} · direct` : 'Direct'}
                </span>
            </button>
        );
    }

    return (
        <WidgetCard className="camera-card" label="Caméra du salon" title="Caméra · salon" pills={pill}
            detail={{ title: 'Caméra du salon', body: <CameraSettings view={view} />, className: 'camera-settings-sheet' }}>
            {body}
            {error && <p className="wcard-line camera-note">{error}</p>}
            <AnimatePresence>
                {live && <CameraLive key="live" onClose={() => setLive(false)} />}
            </AnimatePresence>
        </WidgetCard>
    );
}
