import { useEffect, useRef, useState } from 'react';
import './ChristmasLights.css';

type Status = { available: boolean; active: boolean };

/** L'ambiance Noël des lampes : disponible en décembre, relue toutes les 10 s (la voix peut l'allumer). */
function useChristmasLights() {
    const [status, setStatus] = useState<Status | null>(null);
    const [busy, setBusy] = useState(false);
    const busyUntil = useRef(0);
    useEffect(() => {
        let alive = true;
        const load = () => fetch('/api/christmas-lights').then((r) => (r.ok ? r.json() : null)).then((d) => {
            if (alive && d && Date.now() > busyUntil.current) setStatus({ available: Boolean(d.available), active: Boolean(d.active) });
        }).catch(() => {});
        load();
        const t = setInterval(load, 10_000);
        return () => {
            alive = false;
            clearInterval(t);
        };
    }, []);
    const toggle = () => {
        if (!status || busy) return;
        const on = !status.active;
        busyUntil.current = Date.now() + 15_000;
        setBusy(true);
        setStatus({ ...status, active: on });
        fetch('/api/christmas-lights', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) })
            .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
            .then((d) => setStatus({ available: Boolean(d.available), active: Boolean(d.active) }))
            .catch(() => setStatus({ ...status }))
            .finally(() => {
                busyUntil.current = 0;
                setBusy(false);
            });
    };
    return { status, busy, toggle };
}

/** Bouton « Ambiance Noël » : trois ampoules de guirlande qui s'allument quand l'ambiance tourne. */
export function ChristmasLightsButton({ className = '' }: { className?: string }) {
    const { status, busy, toggle } = useChristmasLights();
    if (!status || (!status.available && !status.active)) return null;
    const on = status.active;
    return (
        <button type="button" className={`xmas-lights-btn ${on ? 'is-on' : ''} ${className}`} aria-pressed={on} onClick={toggle} disabled={busy}
            title={on ? 'Éteindre l’ambiance Noël (les lampes reviennent comme avant)' : 'Feu de bois, guirlande rouge, or et vert, scintillements'}>
            <span className="xmas-bulbs" aria-hidden="true"><i /><i /><i /><i /></span>
            <span className="xmas-label">
                <strong>{on ? 'Ambiance Noël allumée' : 'Ambiance Noël'}</strong>
                <small>{busy ? 'Un instant…' : on ? 'Toucher pour revenir comme avant' : 'Feu, guirlande et scintillements'}</small>
            </span>
        </button>
    );
}
