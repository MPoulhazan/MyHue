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
import { CameraGallery } from '../components/camera/CameraGallery';
import '../components/camera/Camera.css';
import './Dashboard.css';

/** Réglages : la veille automatique et ce qu'il faut savoir. */
function CameraSettings({ view, onTested }: { view: CameraView; onTested: () => void }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const toggle = async (change: Partial<Pick<CameraView, 'autoSleep' | 'awakeWhenSolo' | 'motionClips'>>) => {
        setBusy(true);
        setError(null);
        try {
            const { data } = await axios.post<CameraView>('/api/camera/settings', change);
            cameraPoll.publish(data);
        } catch (e) {
            setError(errorOf(e, 'Réglage impossible pour l’instant'));
        } finally {
            setBusy(false);
        }
    };
    const [note, setNote] = useState<string | null>(null);
    const awake = view.online && view.asleep === false;
    const saveSpot = async (spot: 'front' | 'back') => {
        setNote(null);
        try {
            const { data } = await axios.post<CameraView>('/api/camera/position', { save: spot });
            cameraPoll.publish(data);
            setNote(`La vue actuelle est maintenant « ${spot === 'front' ? 'En face' : 'Derrière'} ».`);
        } catch (e) {
            setNote(errorOf(e, 'Position pas enregistrée'));
        }
    };
    const test = async () => {
        setNote(null);
        try {
            await axios.post('/api/camera/test');
            setNote('Essai lancé : deux photos puis un clip de 15 s arrivent sur Telegram. Le clip apparaîtra dans « Photos et clips ».');
            setTimeout(onTested, 40_000);
        } catch (e) {
            setNote(errorOf(e, 'Essai impossible'));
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
                        aria-label="Veille quand quelqu’un est là" disabled={busy} onClick={() => toggle({ autoSleep: !view.autoSleep })}><i /></button>
                </div>
            ) : (
                <p className="wcard-line">MyHue n’a pas encore la clé de la caméra : il ne regarde pas quand quelqu’un est là, mais ne peut pas la mettre en veille.</p>
            )}
            {view.canSleep ? (
                <div className="camera-switch">
                    <span>
                        <b>Allumée quand je suis seul</b>
                        <small>Si le Pixel 7 est le seul téléphone sur le Wi-Fi, elle reste allumée. Dès qu’un autre téléphone arrive, elle se rendort (en moins d’une minute).</small>
                    </span>
                    <button type="button" className={`camera-toggle ${view.awakeWhenSolo !== false ? 'on' : ''}`} role="switch" aria-checked={view.awakeWhenSolo !== false}
                        aria-label="Allumée quand je suis seul" disabled={busy} onClick={() => toggle({ awakeWhenSolo: view.awakeWhenSolo === false })}><i /></button>
                </div>
            ) : null}
            <div className="camera-switch">
                <span>
                    <b>Clips sur mouvement, maison vide</b>
                    <small>Un mouvement au salon fait un clip de 20 s. Une personne : photo et clip sur Telegram. Cooper : rangé sans bruit.</small>
                </span>
                <button type="button" className={`camera-toggle ${view.motionClips ? 'on' : ''}`} role="switch" aria-checked={view.motionClips}
                    aria-label="Clips sur mouvement, maison vide" disabled={busy} onClick={() => toggle({ motionClips: !view.motionClips })}><i /></button>
            </div>
            {awake && (
                <div className="camera-save-spot">
                    <b>Changer les positions</b>
                    <small>Oriente la caméra avec les flèches, puis enregistre la vue.</small>
                    <div className="camera-spots">
                        <button type="button" className="camera-btn" onClick={() => saveSpot('front')}>En face, c’est ici</button>
                        <button type="button" className="camera-btn" onClick={() => saveSpot('back')}>Derrière, c’est ici</button>
                    </div>
                </div>
            )}
            <details className="camera-help">
                <summary><Icon name="chevron" size={18} strokeWidth={2} /> Comment ça marche</summary>
                <ul className="camera-facts">
                    <li>Maison vide, tournée ailleurs que « En face », elle y revient au bout de 10 min, ou tout de suite en cas d’alerte.</li>
                    <li>Tourner la caméra ne compte pas comme un mouvement, ni ce qui bouge dehors quand elle regarde « Derrière ». Vue décalée ? Touche de nouveau le bouton « En face » sous l’image : elle se recale.</li>
                    <li>Débranchée, elle disparaît de l’accueil et revient toute seule (vérifié toutes les 5 min).</li>
                    <li>Réveillée pendant que vous êtes là, elle se rendort au bout de 10 min.</li>
                    <li>Alerte (porte ou mouvement pendant la garde, fumée, fuite) : si elle veille, deux photos et un clip de 15 s partent sur Telegram. En veille, rien.</li>
                    <li>Clips sur mouvement : jamais quand quelqu’un est là, au plus 60 par jour, 1 min de calme entre deux (5 min si c’était Cooper), et pas plus de 2 Go en tout.</li>
                    <li>Photos et clips sont effacés au bout de 7 jours, sauf ceux marqués « Garder ».</li>
                    <li>À la voix : « prends une photo du salon », « coupe la caméra », « rallume la caméra », « la caméra est allumée ? ».</li>
                </ul>
            </details>
            {awake && <button type="button" className="camera-btn camera-test" onClick={test}><Icon name="bolt" size={18} strokeWidth={2} /> Faire un essai d’alerte</button>}
            {(error || note) && <p className="wcard-line camera-note">{error || note}</p>}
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
    const [mediaVersion, setMediaVersion] = useState(0);
    const bump = useCallback(() => setMediaVersion((v) => v + 1), []);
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
        stage = <CameraStage onLive={onLive} onCaptured={bump} />;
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
                <section className="card cam-box"><CameraGallery version={mediaVersion} /></section>
                <CameraSettings view={view} onTested={bump} />
            </div>
        </div>
    );
}
