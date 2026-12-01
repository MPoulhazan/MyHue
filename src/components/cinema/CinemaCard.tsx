import { useState } from 'react';
import axios from 'axios';
import { cinemaPoll } from '../home/widgets/polls';
import { StatusPill, WidgetCard } from '../home/widgets/WidgetCard';
import './Cinema.css';

export interface CinemaStatus {
    enabled: boolean;
    active: boolean;
    /** Sorti à la main : pas de nouveau cinéma avant la prochaine séance */
    dismissed: boolean;
    since: number | null;
    app: string | null;
}

const hourOf = (ts: number) => new Date(ts).toLocaleTimeString('fr-CA', { hour: 'numeric', minute: '2-digit' }).replace(':00', ' h').replace(':', ' h ');

/** Carte de l'accueil pendant une séance au projecteur : remettre la lumière sans couper le film. */
export function CinemaCard() {
    const status = cinemaPoll.use();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!status?.active) return null;

    const exit = async () => {
        setBusy(true);
        setError(null);
        try {
            const { data } = await axios.post<CinemaStatus>('/api/cinema/exit');
            cinemaPoll.publish(data);
        } catch (e) {
            setError(axios.isAxiosError(e) ? e.response?.data?.error || 'Le mode cinéma ne répond pas' : 'Le mode cinéma ne répond pas');
        } finally {
            setBusy(false);
        }
    };

    return (
        <WidgetCard className="cinema-card" label="Cinéma" title="Cinéma"
            pills={status.since ? <StatusPill level="warn">depuis {hourOf(status.since)}</StatusPill> : null}>
            <p className="wcard-line">{status.app ? `${status.app} au projecteur` : 'Le projecteur joue'} : lumières à 20 %, étagère éteinte.</p>
            <button type="button" className="cinema-btn" onClick={exit} disabled={busy}>
                {busy ? 'Un instant…' : 'Lumière normale'}
            </button>
            <p className="wcard-line cinema-note">Le projecteur reste allumé. Aussi à la voix : « sors du mode cinéma ».</p>
            {error && <p className="wcard-line cinema-note">{error}</p>}
        </WidgetCard>
    );
}
