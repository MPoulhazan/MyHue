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

// ── « Dans 1 h, 2 h, 3 h » ──

const SOON_HOUR = 3600_000;
const KIND_WORD = { rain: 'Pluie', snow: 'Neige', ice: 'Verglas' } as const;

export interface SoonCell { label: string; hour: TlHour; word: string; wet: boolean }

/** Le mot d'une heure : « Sec », « 30 % » ou « Neige 80 % ». */
export function wordOf(h: TlHour) {
    const kind = h.kind ?? (h.snow > 0 ? 'snow' : 'rain');
    if (h.likely || h.rainProb >= 50) return { word: `${KIND_WORD[kind]} ${h.rainProb} %`, wet: true };
    if (h.rainProb >= 20) return { word: `${h.rainProb} %`, wet: false };
    return { word: 'Sec', wet: false };
}

/** L'heure qui contient maintenant + 1 h, + 2 h, + 3 h. */
export function soonCells(t: Timeline, now: number): SoonCell[] {
    const cells: SoonCell[] = [];
    for (const k of [1, 2, 3]) {
        const at = now + k * SOON_HOUR;
        const hour = t.hours.find((h) => h.ts <= at && at < h.ts + SOON_HOUR);
        if (hour) cells.push({ label: `Dans ${k} h`, hour, ...wordOf(hour) });
    }
    return cells;
}

// Une seule lecture partagée par l'écran Dehors et le ruban de l'accueil
const timelinePoll = createSharedPoll<Timeline>('/api/weather/timeline', 10 * 60_000);
/** Même forme que l'ancienne lecture de l'écran Dehors (une panne laisse l'écran en attente). */
export const useTimeline = () => ({ data: timelinePoll.use(), error: false });
