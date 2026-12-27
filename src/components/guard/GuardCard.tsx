import { useState } from 'react';
import axios from 'axios';
import { guardPoll } from '../home/widgets/polls';
import { StatusPill, WidgetCard } from '../home/widgets/WidgetCard';
import './Guard.css';

// ── Données de /api/guard (server/guard.js) ──────────────────────────────────

export interface GuardView {
    mode: 'alarm' | 'vacation' | null;
    since: number | null;
    by: string | null;
    events: { at: number; sensor: string; what: 'open' | 'motion' }[];
    simulate: boolean;
    sim: { onFrom: string; onTo: string; offFrom: string; offTo: string };
    simToday: { onAt: number; offAt: number; lit: boolean } | null;
    /** Mode armé tout seul après 24 h d'absence : il se coupe quand un téléphone revient */
    auto?: boolean;
    /** Simulation lancée par la maison vide (12 h de porte fermée), sans alarme */
    autoSim?: boolean;
    /** Fin programmée du mode en cours */
    until?: number | null;
    /** Le temps de sortir : pas d'alerte avant cette heure */
    exitUntil?: number | null;
    /** Activation programmée */
    planned?: { mode: 'alarm' | 'vacation'; at: number; until: number | null } | null;
    /** Capteurs en pause : ils ne déclencheront pas d'alerte */
    pausedSensors?: { ieee: string; name: string }[];
}

const hm = (ts: number) => {
    const d = new Date(ts);
    return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`;
};
const hmMin = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
const day = (ts: number) => {
    const d = new Date(ts);
    return d.toDateString() === new Date().toDateString() ? hm(ts) : `${d.toLocaleDateString('fr-CA', { weekday: 'short', day: 'numeric' })} ${hm(ts)}`;
};

const longDay = (ts: number) => `${new Date(ts).toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' })} à ${hm(ts)}`;
/** Valeur d'un champ datetime-local, à l'heure de l'écran */
const toInput = (ts: number) => new Date(ts - new Date(ts).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

const LABEL = { alarm: 'Mode alarme', vacation: 'Mode vacances' } as const;

/** Carte « Alarme » : activer à la main, voir les passages, couper en rentrant. */
export function GuardCard() {
    const view = guardPoll.use();
    const [busy, setBusy] = useState(false);
    const [end, setEnd] = useState<string | null>(null);
    const [error, setError] = useState('');
    if (!view) return null;

    const put = async (body: object) => {
        setBusy(true);
        try {
            const { data } = await axios.put('/api/guard', body);
            guardPoll.publish(data);
            setEnd(null);
            setError('');
        } catch (err) {
            setError((axios.isAxiosError(err) && err.response?.data?.error) || 'MyHue ne répond pas.');
            guardPoll.load();
        } finally {
            setBusy(false);
        }
    };

    const paused = view.pausedSensors ?? [];
    const resumeAll = async () => {
        setBusy(true);
        await Promise.all(paused.map((p) => axios.delete(`/api/sensors/${encodeURIComponent(p.ieee)}/pause`).catch(() => {})));
        await guardPoll.load();
        setBusy(false);
    };
    // Une pause oubliée ne doit pas faire un trou dans la surveillance
    const pausedWarning = paused.length > 0 && (
        <div className="guard-paused" role="status">
            <span>En pause, {view.mode ? 'non surveillé' : 'ne sera pas surveillé'} : <b>{paused.map((p) => p.name).join(', ')}</b></span>
            <button type="button" className="guard-btn" disabled={busy} onClick={resumeAll}>Réactiver</button>
        </div>
    );

    const failed = error && <p className="wcard-line" role="alert">{error}</p>;
    const endField = (label: string) => (
        <label className="guard-end">
            <span>{label}</span>
            <input type="datetime-local" value={end ?? (view.until ? toInput(view.until) : '')} disabled={busy} onChange={(e) => setEnd(e.target.value)} />
        </label>
    );
    const endValue = end ? new Date(end).getTime() : null;

    if (!view.mode && view.planned) {
        return (
            <WidgetCard className="guard-card" label="Alarme" title={LABEL[view.planned.mode]}
                pills={<StatusPill level="off">Programmé</StatusPill>}>
                {pausedWarning}
                <p className="wcard-line">
                    S’active {longDay(view.planned.at)}, une fois la maison vide
                    {view.planned.until ? `, et se coupe ${longDay(view.planned.until)}` : ''}.
                </p>
                {failed}
                <div className="guard-actions">
                    <button type="button" className="guard-btn" disabled={busy} onClick={() => put({ planned: null })}>Annuler</button>
                </div>
            </WidgetCard>
        );
    }

    if (!view.mode) {
        return (
            <WidgetCard className="guard-card" label="Alarme" title="Alarme"
                pills={<StatusPill level="off">Désactivée</StatusPill>}
                detail={{ title: 'Alarme', body: <p className="lead">Porte ou mouvement quand la maison est vide : un Telegram tout de suite. En mode vacances, les lumières s’allument aussi le soir pour faire croire qu’on est là. Personne et porte d’entrée fermée depuis 12 h : la simulation part toute seule ; 24 h : l’alarme s’arme.</p> }}>
                {pausedWarning}
                {view.autoSim && (
                    <p className="wcard-line">
                        Personne depuis 12 h : simulation de présence le soir
                        {view.simToday ? ` (${hmMin(view.simToday.onAt)} → ${hmMin(view.simToday.offAt)})` : ''}. L’alarme s’arme après 24 h.
                    </p>
                )}
                {endField('Se coupe le (facultatif)')}
                {failed}
                <div className="guard-actions">
                    <button type="button" className="guard-btn" disabled={busy} onClick={() => put({ mode: 'alarm', until: endValue })}>Mode alarme</button>
                    <button type="button" className="guard-btn" disabled={busy} onClick={() => put({ mode: 'vacation', until: endValue })}>Mode vacances</button>
                </div>
            </WidgetCard>
        );
    }

    const sim = view.simToday;
    const events = (n: number) => view.events.length ? (
        <ul className="guard-events">
            {view.events.slice(0, n).map((e) => (
                <li key={e.at}><b>{day(e.at)}</b> {e.what === 'open' ? `${e.sensor} ouverte` : `mouvement, ${e.sensor}`}</li>
            ))}
        </ul>
    ) : (
        <p className="wcard-line">Rien à signaler.</p>
    );
    const simulation = view.mode === 'vacation' && (
                <label className="guard-sim">
                    <input type="checkbox" checked={view.simulate} disabled={busy} onChange={(e) => put({ simulate: e.target.checked })} />
                    <span>
                        Lumières le soir (salon, cuisine, salle à manger)
                        {view.simulate && sim ? ` · ce soir ${hmMin(sim.onAt)} → ${hmMin(sim.offAt)}` : view.simulate ? ' · dès la nuit tombée' : ''}
                    </span>
                </label>
    );
    return (
        <WidgetCard className="guard-card on" label="Alarme" title={LABEL[view.mode]}
            pills={<StatusPill level="bad">Actif{view.since ? ` depuis ${day(view.since)}` : ''}</StatusPill>}
            detail={{ title: LABEL[view.mode], body: (
                <>
                    {events(12)}
                    {simulation}
                    {endField('Se coupe le')}
                    {end !== null && <button type="button" className="guard-btn" disabled={busy} onClick={() => put({ until: endValue })}>Enregistrer la fin</button>}
                    {failed}
                </>
            ) }}>
            {pausedWarning}
            {view.auto && <p className="wcard-line">Armé tout seul après 24 h d’absence : il se coupe quand un téléphone revient sur le Wi-Fi.</p>}
            {view.until && <p className="wcard-line">Se coupe {longDay(view.until)}{view.mode === 'vacation' ? ', ou dès qu’un téléphone revient' : ''}.</p>}
            {view.exitUntil && <p className="wcard-line">Le temps de sortir : pas d’alerte avant {hm(view.exitUntil)}.</p>}
            {events(1)}
            <div className="guard-actions">
                <button type="button" className="guard-btn stop" disabled={busy} onClick={() => put({ mode: null })}>On est rentrés</button>
            </div>
        </WidgetCard>
    );
}
