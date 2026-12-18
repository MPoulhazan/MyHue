import { useEffect, useRef, useState } from 'react';
import { WidgetSheet } from '../home/widgets/WidgetCard';
import { Icon } from '../Icon';
import { CameraTalk } from './CameraTalk';

type Mode = 'connecting' | 'video' | 'photos' | 'error';

/** Collée au direct : plus de 3 s de retard (réseau lent, onglet en arrière-plan), on saute à la fin. */
function keepLive(v: HTMLVideoElement) {
    if (!v.buffered.length) return;
    const end = v.buffered.end(v.buffered.length - 1);
    if (end - v.currentTime > 3) v.currentTime = end - 0.5;
}

/**
 * Le salon en direct. Vidéo HEVC relayée par le Pi (/api/camera/live.mp4) ; un écran qui ne lit
 * pas le HEVC passe aux photos toutes les 2 s. Fermer le panneau coupe le flux.
 */
export function CameraLive({ onClose }: { onClose: () => void }) {
    const video = useRef<HTMLVideoElement>(null);
    const [mode, setMode] = useState<Mode>('connecting');
    const [muted, setMuted] = useState(true);
    const [photo, setPhoto] = useState<string | null>(null);

    // Pas d'image au bout de 20 s (la 1re connexion à la caméra en prend 5 à 10) : on passe aux photos
    useEffect(() => {
        if (mode !== 'connecting') return;
        const t = setTimeout(() => setMode('photos'), 20_000);
        return () => clearTimeout(t);
    }, [mode]);

    // Coupe le flux en partant (le navigateur garderait sinon la connexion un moment)
    useEffect(() => {
        const v = video.current;
        return () => { if (v) { v.removeAttribute('src'); v.load(); } };
    }, []);

    useEffect(() => {
        if (mode !== 'photos') return;
        let alive = true;
        let url: string | null = null;
        let misses = 0;
        const load = async () => {
            try {
                const r = await fetch('/api/camera/snapshot.jpg', { cache: 'no-store' });
                if (!r.ok) throw new Error(String(r.status));
                const next = URL.createObjectURL(await r.blob());
                if (!alive) return URL.revokeObjectURL(next);
                if (url) URL.revokeObjectURL(url);
                url = next;
                setPhoto(next);
                misses = 0;
            } catch {
                if (alive && ++misses >= 3) setMode('error');
            }
        };
        load();
        const t = setInterval(load, 2_000);
        return () => { alive = false; clearInterval(t); if (url) URL.revokeObjectURL(url); };
    }, [mode]);

    return (
        <WidgetSheet title="Salon en direct" className="camera-sheet" onClose={onClose}>
            <div className="camera-stage">
                {mode !== 'photos' && mode !== 'error' && (
                    <video ref={video} src="/api/camera/live.mp4" autoPlay playsInline muted={muted}
                        // Un flux sans fin ne démarre pas toujours seul : on lance la lecture nous-mêmes
                        onCanPlay={(e) => { e.currentTarget.play().catch(() => {}); }}
                        onLoadedData={() => setMode('video')}
                        onProgress={(e) => keepLive(e.currentTarget)}
                        onError={() => setMode('photos')} />
                )}
                {mode === 'photos' && photo && <img src={photo} alt="Le salon" />}
                {mode === 'connecting' && <span className="camera-stage-note">Connexion à la caméra…</span>}
                {mode === 'error' && <span className="camera-stage-note">La caméra ne répond pas. Elle est peut-être débranchée.</span>}
                {(mode === 'video' || (mode === 'photos' && photo)) && <span className="camera-live-pill"><i /> En direct</span>}
            </div>
            <div className="camera-actions">
                {mode === 'video' && (
                    <button type="button" className="camera-btn" onClick={() => setMuted((m) => !m)}>
                        <Icon name="volume" size={18} strokeWidth={2} /> {muted ? 'Écouter' : 'Couper le son'}
                    </button>
                )}
                {mode === 'photos' && <p className="wcard-line camera-note">Cet écran ne lit pas la vidéo de la caméra : une image toutes les 2 s.</p>}
            </div>
            {(mode === 'video' || mode === 'photos') && <CameraTalk />}
        </WidgetSheet>
    );
}
