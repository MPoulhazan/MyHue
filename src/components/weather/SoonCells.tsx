import { Icon } from '../Icon';
import { codeIcon, deg, soonCells } from './timeline';
import type { Timeline } from './timeline';
import './SoonCells.css';

// ── « Dans 1 h, 2 h, 3 h » : la question du matin, en trois cases ──

export function SoonCells({ t, now, big = false }: { t: Timeline; now: number; big?: boolean }) {
    const cells = soonCells(t, now);
    if (!cells.length) return null;
    return (
        <div className={`soon-cells ${big ? 'big' : ''}`}>
            {cells.map((c) => (
                <div key={c.label} className={`soon-cell ${c.wet ? 'wet' : ''}`}>
                    <span className="soon-when">{c.label}</span>
                    {big && <Icon name={codeIcon(c.hour.code, c.hour.isDay)} size={24} strokeWidth={1.9} />}
                    <strong>{c.word}</strong>
                    {big && <span className="mono muted">{deg(c.hour.temp)}°</span>}
                </div>
            ))}
        </div>
    );
}
