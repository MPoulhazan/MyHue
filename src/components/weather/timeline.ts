import { createSharedPoll } from '../../hooks/sharedPoll';
import type { IconName } from '../Icon';

// ── Données de /api/weather/timeline ─────────────────────────────────────────

export type Kind = 'rain' | 'snow' | 'ice' | null;
export interface TlHour {
    ts: number; hour: number; temp: number; feels: number; rainProb: number; precip: number; snow: number;
    code: number | null; wind: number; gust: number; isDay: boolean; kind: Kind; likely: boolean;
}
export interface TlDay {
    ts: number; label: string; short: string; weekend: boolean; code: number | null; min: number | null; max: number | null;
    rainProb: number; precip: number; snow: number; gust: number | null; sunrise: number; sunset: number;
}
export interface Timeline {
    updatedAt: number;
    now: { temp: number | null; feels: number | null; code: number | null; isDay: boolean; wind: number; gust: number; source: string };
    headline: { text: string; tone: 'dry' | 'rain' | 'snow' | 'ice' };
    soon: { quarters: { ts: number; precip: number; snow: number; prob: number; kind: Kind }[]; text: string | null; kind: Kind };
    hours: TlHour[];
    markers: { ts: number; kind: 'depart' | 'retour' | 'sunrise' | 'sunset'; label: string }[];
    days: TlDay[];
}

// ── Formats ──────────────────────────────────────────────────────────────────

export const SNOW_CODES = [71, 73, 75, 77, 85, 86];
export const codeIcon = (code: number | null, isDay = true): IconName => {
    if (code == null) return 'cloud';
    if (SNOW_CODES.includes(code)) return 'snow';
    if (code >= 51) return 'drop';
    if (code <= 1) return isDay ? 'sun' : 'moon';
    return 'cloud';
};
export const deg = (t: number | null | undefined) => (t == null ? '–' : `${Math.round(t)}`.replace('-', '−'));
export const clock = (ts: number) => {
    const d = new Date(ts);
    return `${d.getHours()} h${d.getMinutes() ? ` ${String(d.getMinutes()).padStart(2, '0')}` : ''}`;
};

// Une seule lecture partagée par l'écran Dehors et le ruban de l'accueil
const timelinePoll = createSharedPoll<Timeline>('/api/weather/timeline', 10 * 60_000);
/** Même forme que l'ancienne lecture de l'écran Dehors (une panne laisse l'écran en attente). */
export const useTimeline = () => ({ data: timelinePoll.use(), error: false });
