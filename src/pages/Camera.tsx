import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import axios from 'axios';
import { cameraPoll } from '../components/home/widgets/polls';
import { StatusPill } from '../components/home/widgets/WidgetCard';
import { Icon } from '../components/Icon';
import type { CameraView } from '../components/camera/CameraCard';
import { cameraState, errorOf, useCameraPower } from '../components/camera/cameraState';
import { CameraStage } from '../components/camera/CameraStage';
import { CameraTalk } from '../components/camera/CameraTalk';
import { CameraClips } from '../components/camera/CameraClips';
import '../components/camera/Camera.css';
import './Dashboard.css';

/** Réglages : la veille automatique et ce qu'il faut savoir. */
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
        <section className="card cam-box camera-settings" aria-label="Réglages de la caméra">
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
                <li>Réveillée pendant que vous êtes là, elle se rendort au bout de 10 min.</li>
                <li>À la voix : « coupe la caméra », « rallume la caméra », « la caméra est allumée ? ».</li>
            </ul>
            {error && <p className="wcard-line camera-note">{error}</p>}
        </section>
    );
}

/** L'image quand il n'y a pas de direct : débranchée ou en veille. */
function StageOff({ icon, text, action }: { icon: 'moon' | 'wifi' | 'camera'; text: string; action?: ReactNode }) {
    return (
        <div className="camera-stage cam-off">
            <span className="cam-off-body">
                <Icon name={icon} size={34} strokeWidth={1.8} />
                <span>{text}</span>
                {action}
            </span>
        </div>
    );
}

/**
 * Écran Caméra (/camera) : le direct en grand, l'état et ses boutons, « Parler à Cooper »,
 * les clips d'alerte et les réglages. Quitter l'écran coupe le flux.
 */
export function Camera() {
    const view = cameraPoll.use();
    const { power, busy, error } = useCameraPower();
    const [live, setLive] = useState(false);
    const onLive = useCallback((l: boolean) => setLive(l), []);

    if (!view) return <div className="home cam-page"><h1>Caméra · salon</h1></div>;
    if (!view.enabled) {
        return (
            <div className="home cam-page">
                <h1>Caméra · salon</h1>
                <p className="wcard-line">Aucune caméra n’est réglée sur le Pi.</p>
            </div>
        );
    }

    const state = cameraState(view);
    const awake = view.online && view.asleep !== true;

    let stage;
    if (!view.online) {
        stage = <StageOff icon="wifi" text="Pas d’image : la caméra est débranchée." />;
    } else if (view.asleep) {
        stage = (
            <StageOff icon="moon" text="En veille : elle ne filme pas." action={(
                <button type="button" className="camera-btn cam-wake" onClick={() => power(true)} disabled={busy}>
                    <Icon name="camera" size={18} strokeWidth={2} />
                    {busy ? 'Réveil…' : view.private ? 'La réveiller 10 min' : 'La rallumer'}
                </button>
            )} />
        );
    } else {
        stage = <CameraStage onLive={onLive} />;
    }

    return (
        <div className="home cam-page">
            <header className="cam-head">
                <h1>Caméra · salon</h1>
                <StatusPill level={state.level}>{state.pill}</StatusPill>
            </header>

            <div className="cam-grid">
                <div className="cam-main">{stage}</div>

                <aside className="cam-side">
                    <section className="card cam-box" aria-label="État de la caméra">
                        <p className="cam-line">{state.line}</p>
                        <div className="camera-row">
                            {awake && view.canSleep && (
                                <button type="button" className="camera-btn" onClick={() => power(false)} disabled={busy}>
                                    <Icon name="moon" size={18} strokeWidth={2} /> {view.private ? 'Rendormir' : 'Couper jusqu’au retour'}
                                </button>
                            )}
                        </div>
                        {error && <p className="wcard-line camera-note bad">{error}</p>}
                    </section>

                    {awake && live && (
                        <section className="card cam-box" aria-label="Parler à Cooper">
                            <h3>Parler à Cooper</h3>
                            <CameraTalk />
                        </section>
                    )}
                </aside>
            </div>

            <div className="cam-lower">
                <section className="card cam-box"><CameraClips canTest={awake} /></section>
                <CameraSettings view={view} />
            </div>
        </div>
    );
}
