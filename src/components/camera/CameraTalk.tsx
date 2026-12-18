import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Icon } from '../Icon';

/** Phrases toutes prêtes, lues en voix de synthèse par le haut-parleur de la caméra. */
const PHRASES = ['Coucou Cooper !', 'Bon chien, Cooper !', 'On arrive bientôt', 'Couché, Cooper'];
const MAX_TALK_MS = 30_000;

/** Le micro n'est permis qu'en HTTPS (ou si Chrome a été réglé pour faire confiance à MyHue). */
const canRecord = () =>
    typeof window !== 'undefined' && window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined';

type State = { kind: 'idle' } | { kind: 'recording'; since: number } | { kind: 'sending' } | { kind: 'done'; text: string } | { kind: 'error'; text: string };

const errorOf = (e: unknown) => (axios.isAxiosError(e) ? (e.response?.data as { error?: string })?.error || e.message : String(e));

/**
 * « Parler à Cooper », sous le direct : maintenir le bouton pour lui parler (talkie-walkie),
 * ou toucher une phrase toute prête. De dehors : un vocal au bot Telegram fait la même chose.
 */
export function CameraTalk() {
    const [state, setState] = useState<State>({ kind: 'idle' });
    const [secs, setSecs] = useState(0);
    const rec = useRef<{ recorder: MediaRecorder; stream: MediaStream; timer: number } | null>(null);
    const mic = canRecord();

    // Chronomètre pendant l'enregistrement
    useEffect(() => {
        if (state.kind !== 'recording') return;
        const since = state.since;
        const t = setInterval(() => setSecs(Math.floor((Date.now() - since) / 1000)), 250);
        return () => clearInterval(t);
    }, [state]);

    // Le message s'efface après quelques secondes
    useEffect(() => {
        if (state.kind !== 'done' && state.kind !== 'error') return;
        const t = setTimeout(() => setState({ kind: 'idle' }), 5_000);
        return () => clearTimeout(t);
    }, [state]);

    // Fermer le panneau en parlant : on coupe le micro
    useEffect(() => () => {
        if (rec.current) { clearTimeout(rec.current.timer); rec.current.stream.getTracks().forEach((t) => t.stop()); }
    }, []);

    const say = async (text: string) => {
        setState({ kind: 'sending' });
        try {
            await axios.post('/api/camera/talk', { text });
            setState({ kind: 'done', text: `« ${text} » joué au salon` });
        } catch (e) {
            setState({ kind: 'error', text: errorOf(e) });
        }
    };

    const stop = () => {
        const r = rec.current;
        if (!r) return;
        rec.current = null;
        clearTimeout(r.timer);
        if (r.recorder.state !== 'inactive') r.recorder.stop();
    };

    const start = async () => {
        if (rec.current || state.kind === 'sending') return;
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
            const recorder = new MediaRecorder(stream);
            const chunks: Blob[] = [];
            recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
            recorder.onstop = async () => {
                stream.getTracks().forEach((t) => t.stop());
                const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
                if (blob.size < 2_000) return setState({ kind: 'error', text: 'Trop court : garde le bouton appuyé en parlant' });
                setState({ kind: 'sending' });
                try {
                    await axios.post('/api/camera/talk', blob, { headers: { 'Content-Type': blob.type.split(';')[0] } });
                    setState({ kind: 'done', text: 'Ton message est joué au salon' });
                } catch (e) {
                    setState({ kind: 'error', text: errorOf(e) });
                }
            };
            recorder.start();
            const timer = window.setTimeout(() => stop(), MAX_TALK_MS);
            rec.current = { recorder, stream, timer };
            setSecs(0);
            setState({ kind: 'recording', since: performance.timeOrigin + performance.now() });
        } catch {
            setState({ kind: 'error', text: 'Micro refusé ou indisponible' });
        }
    };

    const busy = state.kind === 'sending' || state.kind === 'recording';

    return (
        <section className="camera-talk" aria-label="Parler à Cooper">
            {mic && (
                <button type="button" className={`camera-talk-btn${state.kind === 'recording' ? ' on' : ''}`}
                    onPointerDown={(e) => { e.preventDefault(); start(); }}
                    onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
                    onContextMenu={(e) => e.preventDefault()}
                    disabled={state.kind === 'sending'}>
                    <Icon name="mic" size={20} strokeWidth={2.2} />
                    {state.kind === 'recording' ? `Je t’écoute… 0:${String(secs).padStart(2, '0')}` : 'Maintenir pour parler à Cooper'}
                </button>
            )}
            <div className="camera-talk-phrases">
                {PHRASES.map((p) => (
                    <button key={p} type="button" className="camera-chip" disabled={busy} onClick={() => say(p)}>{p}</button>
                ))}
            </div>
            <p className={`wcard-line camera-note${state.kind === 'error' ? ' bad' : ''}`} aria-live="polite">
                {state.kind === 'sending' ? 'Envoi au salon…'
                    : state.kind === 'done' ? `🔊 ${state.text}.`
                    : state.kind === 'error' ? `Pas pu : ${state.text}.`
                    : mic ? 'Il t’entend par la caméra. De dehors, envoie un vocal au bot Telegram.'
                    : 'Ta vraie voix : envoie un vocal au bot Telegram, il est joué au salon.'}
            </p>
        </section>
    );
}
