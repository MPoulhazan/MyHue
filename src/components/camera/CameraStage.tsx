import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import axios from 'axios';
import { Icon } from '../Icon';
import { cameraPoll } from '../home/widgets/polls';
import type { CameraView } from './CameraCard';
import { DOUBLE_TAP_ZOOM, NO_ZOOM, panView, pinchView, zoomAt, zoomLabel, type ZoomView } from './cameraZoom';

type Mode = 'connecting' | 'video' | 'photos' | 'error';

/** Collée au direct : plus de 3 s de retard (réseau lent, onglet en arrière-plan), on saute à la fin. */
function keepLive(v: HTMLVideoElement) {
    if (!v.buffered.length) return;
    const end = v.buffered.end(v.buffered.length - 1);
    if (end - v.currentTime > 3) v.currentTime = end - 0.5;
}

type Dir = 'up' | 'left' | 'right' | 'down';
const ARROWS: { dir: Dir; label: string; d: string }[] = [
    { dir: 'up', label: 'Tourner vers le haut', d: 'M6 15l6-6 6 6' },
    { dir: 'left', label: 'Tourner à gauche', d: 'M15 6l-6 6 6 6' },
    { dir: 'right', label: 'Tourner à droite', d: 'M9 6l6 6-6 6' },
    { dir: 'down', label: 'Tourner vers le bas', d: 'M6 9l6 6 6-6' },
];

/** Croix de flèches posée sur l'image : chaque toucher tourne la caméra d'un pas. */
function CameraPad() {
    // Des appuis rapides s'ajoutent (le Pi les fait à la suite) ; 6 d'avance au plus
    const waiting = useRef(0);
    const [error, setError] = useState<string | null>(null);
    const move = async (dir: Dir) => {
        if (waiting.current >= 6) return;
        waiting.current++;
        try {
            await axios.post('/api/camera/move', { dir });
            setError(null);
        } catch (e) {
            setError(axios.isAxiosError(e) ? (e.response?.data as { error?: string })?.error || 'pas de réponse' : 'pas de réponse');
        } finally {
            waiting.current--;
            if (!waiting.current) cameraPoll.load();
        }
    };
    return (
        <div className="camera-pad" role="group" aria-label="Tourner la caméra">
            {ARROWS.map((a) => (
                <button key={a.dir} type="button" className={`camera-pad-btn ${a.dir}`} aria-label={a.label} onClick={() => move(a.dir)}>
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d={a.d} /></svg>
                </button>
            ))}
            {error && <span className="camera-pad-error">{error}</span>}
        </div>
    );
}

const SPOTS = [{ id: 'front', label: 'En face' }, { id: 'back', label: 'Derrière' }] as const;

/** « En face » (le salon) et « Derrière » (dehors) : la caméra y va d'un coup. */
function CameraSpots() {
    const view = cameraPoll.use();
    const [going, setGoing] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const go = async (id: 'front' | 'back') => {
        setGoing(id);
        setError(null);
        try {
            const { data } = await axios.post<CameraView>('/api/camera/position', { go: id });
            cameraPoll.publish(data);
        } catch (e) {
            setError(errorText(e));
        } finally {
            setGoing((g) => (g === id ? null : g));
        }
    };
    return (
        <>
            <div className="camera-spots" role="group" aria-label="Position de la caméra">
                {SPOTS.map((s) => (
                    <button key={s.id} type="button" className={`camera-btn${!going && view?.spot === s.id ? ' on' : ''}`}
                        aria-pressed={!going && view?.spot === s.id} aria-busy={going === s.id} onClick={() => go(s.id)}>
                        {going === s.id ? 'Elle tourne… (25 s au plus)' : s.label}
                    </button>
                ))}
            </div>
            {error && <p className="wcard-line camera-note bad" role="alert">Position : {error}</p>}
        </>
    );
}

/**
 * Le salon en direct. Vidéo HEVC relayée par le Pi (/api/camera/live.mp4) ; un écran qui ne lit
 * pas le HEVC passe aux photos toutes les 2 s. Démonter l'image coupe le flux.
 */
const RECORD_SECONDS = 30;
const errorText = (e: unknown) => (axios.isAxiosError(e) ? (e.response?.data as { error?: string })?.error || 'pas de réponse' : 'pas de réponse');

/** Bouton photo et bouton « Enregistrer 30 s », posés sur l'image. */
function useCapture(onCaptured?: () => void) {
    const [flash, setFlash] = useState(0);
    const [toast, setToast] = useState<string | null>(null);
    const [shooting, setShooting] = useState(false);
    const [rec, setRec] = useState<{ since: number } | null>(null);
    const [left, setLeft] = useState(RECORD_SECONDS);

    useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => setToast(null), 3_000);
        return () => clearTimeout(t);
    }, [toast]);
    useEffect(() => {
        if (!rec) return;
        const t = setInterval(() => setLeft(Math.max(0, RECORD_SECONDS - Math.floor((Date.now() - rec.since) / 1000))), 250);
        return () => clearInterval(t);
    }, [rec]);

    const photo = async () => {
        if (shooting) return;
        setShooting(true);
        setFlash((f) => f + 1);
        try {
            await axios.post('/api/camera/photo');
            setToast('Photo gardée, plus bas dans « Photos et clips »');
            onCaptured?.();
        } catch (e) {
            setToast(`Pas de photo : ${errorText(e)}`);
        } finally {
            setShooting(false);
        }
    };
    const record = async () => {
        if (rec) return;
        setLeft(RECORD_SECONDS);
        setRec({ since: Date.now() });
        try {
            await axios.post('/api/camera/record');
            setToast(`Clip de ${RECORD_SECONDS} s gardé`);
            onCaptured?.();
        } catch (e) {
            setToast(`Pas de clip : ${errorText(e)}`);
        } finally {
            setRec(null);
        }
    };
    return { photo, record, flash, toast, shooting, rec, left };
}

export function CameraStage({ onLive, onCaptured }: { onLive?: (live: boolean) => void; onCaptured?: () => void }) {
    const cap = useCapture(onCaptured);
    const video = useRef<HTMLVideoElement>(null);
    const [mode, setMode] = useState<Mode>('connecting');
    const [muted, setMuted] = useState(true);
    const [photo, setPhoto] = useState<string | null>(null);
    const live = mode === 'video' || (mode === 'photos' && Boolean(photo));

    useEffect(() => { onLive?.(live); }, [live, onLive]);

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
        <div className="camera-stage-wrap">
            <ZoomStage live={live} sound={mode === 'video' ? { muted, toggle: () => setMuted((m) => !m) } : null}
                overlay={live && (
                    <>
                        {cap.flash > 0 && <span key={cap.flash} className="camera-flash" aria-hidden="true" />}
                        {cap.rec && <span className="camera-rec-pill" role="status"><i /> Enregistrement · 0:{String(cap.left).padStart(2, '0')}</span>}
                        {cap.toast && <span className="camera-toast" role="status">{cap.toast}</span>}
                    </>
                )}
                capture={(
                    <div className="camera-shoot">
                        <button type="button" className="camera-shutter" onClick={cap.photo} disabled={cap.shooting} aria-label="Prendre une photo">
                            <Icon name="camera" size={22} strokeWidth={2} />
                        </button>
                        <button type="button" className={`camera-record${cap.rec ? ' on' : ''}`} onClick={cap.record} disabled={Boolean(cap.rec)}
                            aria-label={cap.rec ? `Enregistrement en cours, encore ${cap.left} s` : `Enregistrer ${RECORD_SECONDS} s`}>
                            <i />
                        </button>
                    </div>
                )}>
                {mode !== 'photos' && mode !== 'error' && (
                    <video ref={video} src="/api/camera/live.mp4" autoPlay playsInline muted={muted}
                        // Un flux sans fin ne démarre pas toujours seul : on lance la lecture nous-mêmes
                        onCanPlay={(e) => { e.currentTarget.play().catch(() => {}); }}
                        onLoadedData={() => setMode('video')}
                        onProgress={(e) => keepLive(e.currentTarget)}
                        onError={() => setMode('photos')} />
                )}
                {mode === 'photos' && photo && <img src={photo} alt="Le salon" draggable={false} />}
                {mode === 'connecting' && <span className="camera-stage-note">Connexion à la caméra…</span>}
                {mode === 'error' && <span className="camera-stage-note">La caméra ne répond pas. Elle est peut-être débranchée.</span>}
            </ZoomStage>
            {live && <CameraSpots />}
            {mode === 'photos' && photo && <p className="wcard-line camera-note">Cet écran ne lit pas la vidéo de la caméra : une image toutes les 2 s.</p>}
        </div>
    );
}

const HIDE_CONTROLS_MS = 3_000;
const TAP_MS = 300;

/** Plein écran du navigateur si possible (sinon l'image couvre la page), paysage sur un téléphone. */
function useFullscreen(el: React.RefObject<HTMLDivElement | null>) {
    const [full, setFull] = useState(false);
    useEffect(() => {
        const sync = () => { if (!document.fullscreenElement) setFull(false); };
        document.addEventListener('fullscreenchange', sync);
        return () => document.removeEventListener('fullscreenchange', sync);
    }, []);
    // Échap ferme aussi le plein écran de secours
    useEffect(() => {
        if (!full) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [full]);
    // Quitter l'écran en plein écran : on en sort
    useEffect(() => () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }, []);

    const enter = async () => {
        setFull(true);
        try {
            await el.current?.requestFullscreen?.({ navigationUI: 'hide' });
            const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
            if (window.matchMedia('(pointer: coarse) and (max-width: 900px)').matches) await o.lock?.('landscape').catch(() => {});
        } catch { /* pas d'API plein écran : la classe .full suffit */ }
    };
    const exit = () => {
        setFull(false);
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        screen.orientation?.unlock?.();
    };
    return { full, enter, exit };
}

const FS_PATH = { in: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', out: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5' };

/**
 * Le cadre de l'image : pincer ou molette pour zoomer (jusqu'à 4×), double toucher pour 2,5× / retour,
 * glisser pour se déplacer dans l'image agrandie. En plein écran, les boutons s'effacent au bout de 3 s.
 */
function ZoomStage({ live, sound, overlay, capture, children }: {
    live: boolean;
    sound: { muted: boolean; toggle: () => void } | null;
    /** Toujours visible (flash, enregistrement en cours, message) */
    overlay?: ReactNode;
    /** Boutons de prise, qui s'effacent avec les autres */
    capture?: ReactNode;
    children: ReactNode;
}) {
    const box = useRef<HTMLDivElement>(null);
    const { full, enter, exit } = useFullscreen(box);
    const [view, setView] = useState<ZoomView>(NO_ZOOM);
    const viewRef = useRef(view);
    const set = (v: ZoomView) => { viewRef.current = v; setView(v); };
    const [shown, setShown] = useState(true);
    const hideTimer = useRef(0);
    const gesture = useRef<{
        pts: Map<number, { x: number; y: number }>;
        pinch: { v: ZoomView; m: { x: number; y: number }; d: number } | null;
        pan: { v: ZoomView; x: number; y: number } | null;
        moved: boolean;
        lastTap: { t: number; x: number; y: number };
    }>({ pts: new Map(), pinch: null, pan: null, moved: false, lastTap: { t: 0, x: 0, y: 0 } });

    // Boutons visibles, puis effacés au bout de 3 s en plein écran
    const poke = () => {
        setShown(true);
        window.clearTimeout(hideTimer.current);
        if (full) hideTimer.current = window.setTimeout(() => setShown(false), HIDE_CONTROLS_MS);
    };
    useEffect(() => {
        if (!full) return;
        hideTimer.current = window.setTimeout(() => setShown(false), HIDE_CONTROLS_MS);
        return () => window.clearTimeout(hideTimer.current);
    }, [full]);

    // Le cadre change de taille (plein écran, rotation) : on repart sans zoom
    useEffect(() => {
        const el = box.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        let last = `${el.clientWidth}x${el.clientHeight}`;
        const ro = new ResizeObserver(() => {
            const now = `${el.clientWidth}x${el.clientHeight}`;
            if (now !== last) { last = now; set(NO_ZOOM); }
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // Molette (ordinateur) : listener non passif pour empêcher la page de défiler
    useEffect(() => {
        const el = box.current;
        if (!el) return;
        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            const r = el.getBoundingClientRect();
            const v = viewRef.current;
            set(zoomAt(v, e.clientX - r.left, e.clientY - r.top, v.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15), r.width, r.height));
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, []);

    const local = (e: React.PointerEvent) => {
        const r = box.current!.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
    };
    const spread = (pts: Map<number, { x: number; y: number }>) => {
        const [a, b] = [...pts.values()];
        return { m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, d: Math.hypot(a.x - b.x, a.y - b.y) };
    };

    const onPointerDown = (e: React.PointerEvent) => {
        if ((e.target as HTMLElement).closest('button')) return;
        const g = gesture.current;
        box.current?.setPointerCapture(e.pointerId);
        const p = local(e);
        g.pts.set(e.pointerId, p);
        if (g.pts.size === 1) g.moved = false;
        if (g.pts.size === 2) {
            const { m, d } = spread(g.pts);
            g.pinch = { v: viewRef.current, m, d };
            g.pan = null;
        } else if (g.pts.size === 1) {
            g.pan = { v: viewRef.current, x: p.x, y: p.y };
        }
    };
    const onPointerMove = (e: React.PointerEvent) => {
        const g = gesture.current;
        if (!g.pts.has(e.pointerId)) return;
        const p = local(e);
        g.pts.set(e.pointerId, p);
        if (g.pinch && g.pts.size >= 2) {
            const { m, d } = spread(g.pts);
            g.moved = true;
            set(pinchView(g.pinch.v, g.pinch.m, g.pinch.d, m, d, p.w, p.h));
        } else if (g.pan) {
            const dx = p.x - g.pan.x;
            const dy = p.y - g.pan.y;
            if (Math.hypot(dx, dy) > 6) g.moved = true;
            if (g.moved && g.pan.v.z > 1) set(panView(g.pan.v, dx, dy, p.w, p.h));
        }
    };
    const onPointerUp = (e: React.PointerEvent) => {
        const g = gesture.current;
        if (!g.pts.has(e.pointerId)) return;
        const p = local(e);
        g.pts.delete(e.pointerId);
        if (g.pts.size === 1) {
            // Un doigt reste après le pincement : il continue en glissé
            const [rest] = [...g.pts.values()];
            g.pinch = null;
            g.pan = { v: viewRef.current, x: rest.x, y: rest.y };
            return;
        }
        if (g.pts.size > 0) return;
        g.pinch = null;
        g.pan = null;
        if (g.moved || e.type === 'pointercancel') return;
        // Un toucher : montre les boutons ; deux rapprochés : zoom 2,5× ou retour
        const now = e.timeStamp;
        if (now - g.lastTap.t < TAP_MS && Math.hypot(p.x - g.lastTap.x, p.y - g.lastTap.y) < 40) {
            g.lastTap.t = 0;
            const v = viewRef.current;
            set(v.z > 1 ? NO_ZOOM : zoomAt(v, p.x, p.y, DOUBLE_TAP_ZOOM, p.w, p.h));
        } else {
            g.lastTap = { t: now, x: p.x, y: p.y };
        }
        poke();
    };

    const controls = shown || !full;
    return (
        <div ref={box} className={`camera-stage zoomable${full ? ' full' : ''}${view.z > 1 ? ' zoomed' : ''}${controls ? '' : ' calm'}`}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
            onMouseMove={full ? poke : undefined}>
            <div className="camera-zoom" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>{children}</div>
            {live && <span className="camera-live-pill"><i /> En direct</span>}
            {overlay}
            {live && <div className="camera-controls">
                <CameraPad />
                {capture}
                {sound && (
                    <button type="button" className="camera-sound" onClick={sound.toggle} aria-pressed={!sound.muted}>
                        <Icon name="volume" size={18} strokeWidth={2} /> {sound.muted ? 'Écouter' : 'Couper le son'}
                    </button>
                )}
                {view.z > 1 && (
                    <button type="button" className="camera-zoom-chip" onClick={() => set(NO_ZOOM)} aria-label="Revenir à l’image entière">
                        {zoomLabel(view.z)} <Icon name="close" size={14} strokeWidth={2.4} />
                    </button>
                )}
                <button type="button" className="camera-fs" onClick={full ? exit : () => { setShown(true); enter(); }} aria-label={full ? 'Quitter le plein écran' : 'Plein écran'}>
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d={full ? FS_PATH.out : FS_PATH.in} /></svg>
                </button>
            </div>}
        </div>
    );
}
