import { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { cameraPoll, cooperSeenPoll } from '../home/widgets/polls';
import { CameraLive } from '../camera/CameraLive';
import { Icon } from '../Icon';

/**
 * Bandeau caméra de la carte Cooper :
 * - maison vide : « Vu il y a 12 min sur le canapé, il dort », sa photo, et « Voir Cooper » en direct ;
 * - au retour : le résumé de l'absence, 3 h durant.
 * Rien quand quelqu'un est là depuis longtemps ou que la caméra est en veille ou débranchée.
 */
export function CooperSeen() {
    const seen = cooperSeenPoll.use();
    const cam = cameraPoll.use();
    const [live, setLive] = useState(false);
    if (!seen?.enabled) return null;

    const canWatch = Boolean(cam?.online && !cam.private && cam.asleep === false);
    // La photo change à chaque nouvelle vue : l'heure sert de clé de cache
    const photo = seen.photo && seen.seen ? `/api/cooper/seen.jpg?t=${seen.seen.at}` : null;

    if (seen.watching) {
        return (
            <div className="cooper-seen">
                {photo && (
                    <button type="button" className="cooper-seen-photo" onClick={() => canWatch && setLive(true)} aria-label="Voir Cooper en direct">
                        <img src={photo} alt="Cooper vu par la caméra" />
                    </button>
                )}
                <span className="cooper-seen-text">
                    <b><Icon name="camera" size={14} strokeWidth={2.2} /> Caméra du salon</b>
                    <span>{seen.line ?? 'Elle guette Cooper pendant votre absence.'}</span>
                </span>
                {canWatch && <button type="button" className="cooper-seen-btn" onClick={() => setLive(true)}>Voir Cooper</button>}
                <AnimatePresence>{live && <CameraLive key="live" onClose={() => setLive(false)} />}</AnimatePresence>
            </div>
        );
    }
    if (seen.summary) {
        return (
            <div className="cooper-seen summary">
                {photo && <span className="cooper-seen-photo"><img src={photo} alt="Cooper vu par la caméra" /></span>}
                <span className="cooper-seen-text">
                    <b><Icon name="camera" size={14} strokeWidth={2.2} /> Pendant votre absence</b>
                    <span>{seen.summary.text.replace(/^Pendant votre absence (\([^)]*\)), /, (_, span: string) => `${span.slice(1, -1)} : `)}</span>
                </span>
            </div>
        );
    }
    return null;
}
