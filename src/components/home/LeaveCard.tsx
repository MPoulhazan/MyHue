import { StatusPill, WidgetCard } from './widgets/WidgetCard';
import type { FeedItem, LeaveLeg } from './widgets/meta';
import './LeaveCard.css';

// ── « Avant de partir » : la carte du matin des jours de semaine ─────────────
//
// La météo à l'aller et au retour, la tenue, et le trajet que Déplacements montrait
// à cette heure-là. Le détail (heure par heure, tenue illustrée) est dans l'écran Dehors.

const minus = (t: string) => t.replace(/-(\d)/g, '−$1');

function Leg({ leg }: { leg: LeaveLeg }) {
    return (
        <div className={`leave-leg ${leg.kind ? 'wet' : ''}`}>
            <span className="leave-label">{leg.label}</span>
            <div className="leave-temp">
                <strong className="mono">{minus(`${leg.temp}`)}°</strong>
                <span className={`leave-word ${leg.kind ? 'wet' : 'dry'}`}>{leg.word}</span>
            </div>
            <span className="leave-detail">{minus(leg.detail)}</span>
        </div>
    );
}

export function LeaveCard({ item }: { item: FeedItem | undefined }) {
    const b = item?.brief;
    if (!b) return null;
    const trip = item?.trip;
    const tripLine = trip?.text ?? (trip ? `${trip.summary.charAt(0).toUpperCase()}${trip.summary.slice(1)}.` : null);
    return (
        <WidgetCard title="Avant de partir" label="Avant de partir" to="/dehors" className="leave-card"
            pills={<StatusPill level={b.tone === 'warn' ? 'warn' : 'ok'}>{b.tag}</StatusPill>}>
            <div className="leave-legs">
                <Leg leg={b.aller} />
                <Leg leg={b.retour} />
            </div>
            {b.items.length > 0 && (
                <ul className="leave-items" aria-label="Tenue">
                    {b.items.map((x) => <li key={x}>{x}</li>)}
                </ul>
            )}
            {(tripLine || b.tip) && <p className="wcard-line leave-line">{tripLine ?? b.tip}</p>}
        </WidgetCard>
    );
}
