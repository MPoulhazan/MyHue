import { useEffect, useState } from 'react';

// ── Tuile « Je pars » / « Bonne nuit » au bout des pièces de l'accueil ──────
//
// Un premier toucher arme la tuile, le second lance le moment (tout s'éteint) :
// sur une tablette au mur, un frôlement ne doit pas plonger la maison dans le noir.

const ARM_MS = 4000;

/** Bonne nuit de 20 h à 5 h, Je pars le reste du temps. */
export const leaveMomentAt = (now: Date) => {
    const h = now.getHours();
    return h >= 20 || h < 5
        ? { id: 'dodo', title: 'Bonne nuit', text: 'Tout s’éteint pour la nuit.' }
        : { id: 'depart', title: 'Je pars', text: 'Tout s’éteint. Le chauffage baisse quand plus personne n’est là.' };
};

export function LeaveTile({ now, onRun }: { now: Date; onRun: (id: string) => void }) {
    const m = leaveMomentAt(now);
    const [armed, setArmed] = useState(false);
    useEffect(() => {
        if (!armed) return;
        const t = setTimeout(() => setArmed(false), ARM_MS);
        return () => clearTimeout(t);
    }, [armed]);
    return (
        <button type="button" className={`leave-tile ${armed ? 'armed' : ''}`} aria-live="polite"
            onClick={() => {
                if (!armed) return setArmed(true);
                setArmed(false);
                onRun(m.id);
            }}>
            <strong>{armed ? 'Touche encore' : m.title}</strong>
            <span>{armed ? `pour confirmer « ${m.title} »` : m.text}</span>
        </button>
    );
}
