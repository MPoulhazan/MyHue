import { useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Icon } from '../Icon';
import '../../pages/Dashboard.css';
import './Weather.css';

/**
 * Morceaux de l'ancien écran Météo, repris par l'écran Dehors : types de /api/weather/details,
 * feuille du baromètre, balcon, soleil.
 */

// ── Données de /api/weather/details ──────────────────────────────────────────

export interface Gear { hat: boolean; gloves: boolean; scarf: boolean; hood: boolean; umbrella: boolean; boots: boolean; sunglasses: boolean }
export interface Outfit {
    day: 'today' | 'tomorrow';
    moment: 'out' | 'back';
    hour: number;
    past: boolean;
    ts: number;
    temp: number;
    feels: number;
    rainProb: number;
    gust: number;
    uv: number;
    coat: 'winter' | 'mid' | 'light' | 'rain' | 'none';
    layers: number;
    gear: Gear;
    items: string[];
    headline: string;
    tip: string | null;
}
export interface Barometer {
    source: 'sensor' | 'forecast';
    sensorName: string | null;
    raw: number | null;
    value: number;
    refs: Record<'3' | '6' | '24', number | null>;
    delta3h: number;
    trend: { level: string; label: string };
    curve: { ts: number; value: number; kind: 'measured' | 'forecast' }[];
}
export interface Storm {
    score: number;
    level: 'calm' | 'watch' | 'likely' | 'storm';
    label: string;
    window: { from: number; to: number } | null;
    maxGust: number;
    factors: { id: string; label: string; value: string; score: number; max: number }[];
    hours: { ts: number; bad: boolean; gust: number; rainProb: number }[];
}
export interface Airing {
    verdict: 'yes' | 'short' | 'no';
    label: string;
    reason: string;
    rainSoon: number | null;
    indoor: { name: string; temp: number; humidity: number };
    outdoor: { temp: number; humidity: number };
    door: { name: string; open: boolean | null } | null;
}
export interface RecordPoint { value: number; day: string }
export interface Balcony {
    found: boolean;
    local: { temperature: number; humidity: number | null; ts: number; name: string } | null;
    ignored: { temperature: number | null; lastUpdated: string | null } | null;
    forecast: number | null;
    gap: number | null;
    records: {
        since: string | null;
        winter: { label: string; coldest: RecordPoint | null; warmest: RecordPoint | null; firstFrost: RecordPoint | null; frostDays: number };
        year: { label: string; coldest: RecordPoint | null; warmest: RecordPoint | null };
    };
}
export interface WeatherDetails {
    updatedAt: number;
    current: { temp: number; source?: 'balcon' | 'météo'; forecastTemp?: number; feels: number; humidity: number; dewPoint: number; wind: number; gust: number; code: number; isDay: boolean };
    balcony?: Balcony | null;
    outings: number[];
    barometer: Barometer | null;
    storm: Storm | null;
    outfits: Outfit[];
    airing: Airing | null;
    sun: { sunrise: number; sunset: number; dayLengthMin: number; deltaMin: number | null } | null;
}

// ── Formats ──────────────────────────────────────────────────────────────────

export const dec = (n: number | null | undefined, d = 1) => (n == null ? '–' : n.toFixed(d).replace('.', ','));
export const hm = (ts: number) => new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
export const hOnly = (ts: number) => `${new Date(ts).getHours()} h`;
export const dayWord = (ts: number) => {
    const d = new Date(ts);
    const today = new Date();
    const diff = Math.round((new Date(d.toDateString()).getTime() - new Date(today.toDateString()).getTime()) / 86_400_000);
    if (diff === 0) return 'Aujourd’hui';
    if (diff === 1) return 'Demain';
    const w = d.toLocaleDateString('fr-FR', { weekday: 'long' });
    return w.charAt(0).toUpperCase() + w.slice(1);
};
export const windowText = (w: { from: number; to: number }) => `${dayWord(w.from)} ${hOnly(w.from)} – ${hOnly(w.to)}`;

// ── Baromètre à deux aiguilles ───────────────────────────────────────────────

const ang = (p: number) => -135 + (Math.max(960, Math.min(1060, p)) - 960) * 2.7;
const pt = (a: number, r: number) => {
    const t = (a * Math.PI) / 180;
    return [160 + r * Math.sin(t), 160 - r * Math.cos(t)];
};
const arc = (p0: number, p1: number, r: number) => {
    const [x0, y0] = pt(ang(p0), r);
    const [x1, y1] = pt(ang(p1), r);
    return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 ${ang(p1) - ang(p0) > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
};
const TICKS = (() => {
    let minor = '';
    let major = '';
    for (let p = 960; p <= 1060; p += 5) {
        const isMajor = p % 10 === 0;
        const [x0, y0] = pt(ang(p), 118);
        const [x1, y1] = pt(ang(p), isMajor ? 104 : 110);
        const seg = `M${x0.toFixed(1)} ${y0.toFixed(1)} L${x1.toFixed(1)} ${y1.toFixed(1)} `;
        if (isMajor) major += seg;
        else minor += seg;
    }
    return { minor, major };
})();
const DIAL_LABELS: [number, string, string][] = [
    [970, 'TEMPÊTE', 'var(--h-light-text)'],
    [990, 'PLUIE', 'var(--h-cool-text)'],
    [1010, 'VARIABLE', 'var(--h-muted)'],
    [1030, 'BEAU', 'var(--h-accent)'],
    [1050, 'SEC', 'var(--h-accent)'],
];

function Gauge({ value, reference, label }: { value: number; reference: number | null; label: string }) {
    return (
        <svg className="wx-gauge" viewBox="0 0 320 270" role="img" aria-label={`Pression ${dec(value)} hectopascals, ${label}`}>
            <path d={arc(960, 985, 132)} stroke="var(--h-light)" strokeWidth="10" fill="none" />
            <path d={arc(985, 1005, 132)} stroke="var(--h-cool)" strokeWidth="10" fill="none" />
            <path d={arc(1005, 1020, 132)} stroke="var(--h-line-2)" strokeWidth="10" fill="none" />
            <path d={arc(1020, 1060, 132)} stroke="var(--h-accent)" strokeWidth="10" fill="none" />
            <path d={TICKS.minor} stroke="var(--h-muted)" strokeWidth="1.5" />
            <path d={TICKS.major} stroke="var(--h-text)" strokeWidth="2.5" />
            {DIAL_LABELS.map(([p, text, color]) => {
                const [x, y] = pt(ang(p), 92);
                return <text key={text} x={x} y={y + 4} fill={color} fontSize="12" fontWeight="700" textAnchor="middle">{text}</text>;
            })}
            {reference != null && (
                <g className="wx-needle" style={{ transform: `rotate(${ang(reference)}deg)` }}>
                    <path d="M160 160 L160 42" stroke="var(--h-light)" strokeWidth="3" strokeLinecap="round" strokeDasharray="2 5" />
                    <path d="M153 50 L160 34 L167 50 Z" fill="var(--h-light)" />
                </g>
            )}
            <g className="wx-needle" style={{ transform: `rotate(${ang(value)}deg)` }}>
                <path d="M160 176 L160 40" stroke="var(--h-text)" strokeWidth="5" strokeLinecap="round" />
            </g>
            <circle cx="160" cy="160" r="12" fill="var(--h-text)" />
            <circle cx="160" cy="160" r="5" fill="var(--h-surface)" />
            <text x="160" y="226" fill="var(--h-text)" fontSize="40" fontWeight="500" textAnchor="middle" className="mono">{dec(value)}</text>
            <text x="160" y="248" fill="var(--h-muted)" fontSize="13" textAnchor="middle">hPa</text>
        </svg>
    );
}

/** Pression d'hier à demain, avec la fenêtre de tempête en ambre. */
function PressureChart({ b, storm, updatedAt }: { b: Barometer; storm: Storm | null; updatedAt: number }) {
    if (b.curve.length < 2) return null;
    const W = 700;
    const H = 200;
    const t0 = b.curve[0].ts;
    const t1 = b.curve[b.curve.length - 1].ts;
    const vals = b.curve.map((p) => p.value);
    const min = Math.floor(Math.min(...vals) - 2);
    const max = Math.ceil(Math.max(...vals) + 2);
    const X = (ts: number) => 44 + ((ts - t0) / Math.max(t1 - t0, 1)) * (W - 54);
    const Y = (v: number) => 14 + ((max - v) / Math.max(max - min, 1)) * (H - 40);
    const measured = b.curve.filter((p) => p.kind === 'measured');
    // La prévision part du dernier point mesuré pour que les deux traits se touchent
    const forecast = [...measured.slice(-1), ...b.curve.filter((p) => p.kind === 'forecast')];
    const line = (pts: Barometer['curve']) => pts.map((p) => `${X(p.ts).toFixed(1)},${Y(p.value).toFixed(1)}`).join(' ');
    const now = updatedAt;
    const mid = Math.round((min + max) / 2);
    const w = storm?.window;
    return (
        <svg className="wx-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
            aria-label={`Pression d’hier à demain, entre ${min} et ${max} hectopascals`}>
            {w && w.from < t1 && (
                <rect x={X(Math.max(w.from, t0))} y="8" width={Math.max(4, X(Math.min(w.to, t1)) - X(Math.max(w.from, t0)))} height={H - 34}
                    fill="var(--h-light)" opacity="0.14" />
            )}
            {[max - 2, mid, min + 2].map((v) => (
                <g key={v}>
                    <path d={`M44 ${Y(v)} H${W - 10}`} stroke="var(--h-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                    <text x="38" y={Y(v) + 4} fill="var(--h-muted)" fontSize="11" textAnchor="end" className="mono">{v}</text>
                </g>
            ))}
            <path d={`M${X(now)} 8 V${H - 26}`} stroke="var(--h-accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            <text x={X(now)} y={H - 8} fill="var(--h-accent)" fontSize="12" fontWeight="700" textAnchor="middle">maintenant</text>
            <polyline points={line(measured)} fill="none" stroke="var(--h-text)" strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <polyline points={line(forecast)} fill="none" stroke="var(--h-cool)" strokeWidth="3" strokeDasharray="7 6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
    );
}

// Seuils de variation (légère, marquée, rapide) en hPa, selon la durée comparée
const REFS: { id: '3' | '6' | '24'; label: string; steps: [number, number, number] }[] = [
    { id: '3', label: '3 h', steps: [1, 3, 6] },
    { id: '6', label: '6 h', steps: [2, 5, 9] },
    { id: '24', label: '24 h', steps: [4, 10, 20] },
];

function trendFor(delta: number | null, steps: [number, number, number]) {
    if (delta == null) return { level: 'stable', label: 'Pas de mesure' };
    const [light, marked, fast] = steps;
    if (delta <= -fast) return { level: 'storm', label: 'Chute rapide : tempête probable' };
    if (delta <= -marked) return { level: 'falling', label: 'Baisse marquée : ça se gâte' };
    if (delta <= -light) return { level: 'easing', label: 'Légère baisse' };
    if (delta >= marked) return { level: 'rising', label: 'Hausse marquée : ça se dégage' };
    if (delta >= light) return { level: 'rising', label: 'Légère hausse' };
    return { level: 'stable', label: 'Stable' };
}

export function BarometerSheet({ b, storm, updatedAt, onClose }: { b: Barometer; storm: Storm | null; updatedAt: number; onClose: () => void }) {
    const [ref, setRef] = useState<'3' | '6' | '24'>('3');
    const refValue = b.refs[ref];
    const delta = refValue != null ? b.value - refValue : null;
    const trend = trendFor(delta, REFS.find((r) => r.id === ref)!.steps);
    return (
        <div className="sheet-backdrop" onClick={onClose}>
            <motion.div className="sheet wx-sheet" role="dialog" aria-modal="true" aria-label="Baromètre"
                initial={{ opacity: 0, y: 32 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 32 }}
                transition={{ duration: 0.2 }} onClick={(e) => e.stopPropagation()}>
                <div className="sheet-head">
                    <div className="sheet-title">
                        <h2>Baromètre</h2>
                        <span className="muted">
                            {b.source === 'sensor' ? `capteur ${b.sensorName} · ramené au niveau de la mer (brut ${dec(b.raw)})` : 'prévision Open-Meteo'}
                        </span>
                    </div>
                    <button type="button" className="round-btn" aria-label="Fermer" onClick={onClose}><Icon name="close" size={22} strokeWidth={2} /></button>
                </div>

                <div className="wx-sheet-grid">
                    <div className="wx-dial">
                        <Gauge value={b.value} reference={refValue} label={trend.label} />
                        <div className="wx-refs" role="group" aria-label="Aiguille témoin">
                            <span className="muted">Aiguille témoin</span>
                            {REFS.map((r) => (
                                <button key={r.id} type="button" className={ref === r.id ? 'active' : ''} aria-pressed={ref === r.id} onClick={() => setRef(r.id)}>
                                    {r.label}
                                </button>
                            ))}
                        </div>
                        <div className={`wx-trend lvl-${trend.level}`}>
                            <strong>{trend.label}</strong>
                            {delta != null && <span className="mono">{delta >= 0 ? '+' : '−'}{dec(Math.abs(delta))} hPa en {ref} h</span>}
                        </div>
                    </div>

                    <div className="wx-sheet-side">
                        {storm && (
                            <section className="wx-panel" aria-label="Risque de tempête">
                                <div className="wx-storm-head">
                                    <div>
                                        <span className="muted">Risque de tempête · 48 h</span>
                                        <strong className={`wx-score lvl-${storm.level}`}>{storm.score}</strong>
                                        <span className="wx-storm-label">{storm.label}{storm.window ? ` · ${windowText(storm.window)}` : ''}</span>
                                    </div>
                                </div>
                                <ul className="wx-factors">
                                    {storm.factors.map((f) => (
                                        <li key={f.id}>
                                            <span>{f.label}</span>
                                            <span className="wx-bar"><i style={{ width: `${(f.score / f.max) * 100}%` }} className={f.score / f.max > 0.5 ? 'hot' : ''} /></span>
                                            <span className="mono muted">{f.value}</span>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}
                        <section className="wx-panel" aria-label="Pression d’hier à demain">
                            <div className="wx-chart-head">
                                <strong>Pression · hier → demain</strong>
                                <span className="muted"><i className="wx-key solid" />mesurée <i className="wx-key dashed" />prévue</span>
                            </div>
                            <PressureChart b={b} storm={storm} updatedAt={updatedAt} />
                        </section>
                    </div>
                </div>
            </motion.div>
        </div>
    );
}

// ── Page ─────────────────────────────────────────────────────────────────────

/** Écran Météo (sous Climat) : la tenue d'abord, puis tempête, baromètre, aération, soleil. */
const dayLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short' });
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${dec(Math.abs(n))}`;

/** Sonde du balcon : mesure du moment, écart avec la météo, records de l'hiver et de l'année. */
export function BalconyTile({ b }: { b: Balcony }) {
    const r = b.records;
    const rows: [string, RecordPoint | null][] = [
        [`Le plus froid de l’hiver ${r.winter.label}`, r.winter.coldest],
        [`Le plus chaud de ${r.year.label}`, r.year.warmest],
        ['Premier gel de la saison', r.winter.firstFrost],
    ];
    const shown = rows.filter((row): row is [string, RecordPoint] => row[1] != null);
    return (
        <section className="wx-tile" aria-label="Balcon">
            <span className="wx-tile-head">
                <strong>Au balcon</strong>
                {b.local
                    ? <span className="mono">{dec(b.local.temperature)}°{b.local.humidity != null ? ` · ${b.local.humidity} %` : ''}</span>
                    : <span className="muted">écartée</span>}
            </span>
            {b.local && b.gap != null && Math.abs(b.gap) >= 1 && (
                <span className="muted">{signed(b.gap)}° par rapport à la météo ({dec(b.forecast)}°)</span>
            )}
            {!b.local && b.ignored && (
                <span className="muted">La sonde indique {dec(b.ignored.temperature)}°, trop loin de la météo ({dec(b.forecast)}°) : au soleil, collée au mur ou pas encore acclimatée. On garde la météo en attendant.</span>
            )}
            {shown.length > 0 && (
                <ul className="wx-records">
                    {shown.map(([label, p]) => (
                        <li key={label}><span className="muted">{label}</span><b className="mono">{dec(p.value)}° <span className="muted">· {dayLabel(p.day)}</span></b></li>
                    ))}
                    {r.winter.frostDays > 0 && <li><span className="muted">Jours de gel cet hiver</span><b className="mono">{r.winter.frostDays}</b></li>}
                </ul>
            )}
            {r.since && <span className="muted">Records depuis le {dayLabel(r.since)}.</span>}
        </section>
    );
}

export function Spark({ curve }: { curve: { ts: number; value: number }[] }) {
    if (curve.length < 2) return <span />;
    const vals = curve.map((p) => p.value);
    const min = Math.min(...vals);
    const span = Math.max(Math.max(...vals) - min, 1);
    const pts = curve.map((p, i) => `${((i / (curve.length - 1)) * 200).toFixed(1)},${(56 - ((p.value - min) / span) * 48).toFixed(1)}`).join(' ');
    const last = pts.split(' ').pop()!.split(',');
    return (
        <svg className="wx-spark" viewBox="0 0 200 64" preserveAspectRatio="none" aria-hidden="true">
            <polyline points={pts} fill="none" stroke="var(--h-text)" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <circle cx={last[0]} cy={last[1]} r="4" fill="var(--h-light)" />
        </svg>
    );
}

export function SunTile({ sun, updatedAt }: { sun: NonNullable<WeatherDetails['sun']>; updatedAt: number }) {
    const now = updatedAt;
    const f = Math.max(0, Math.min(1, (now - sun.sunrise) / (sun.sunset - sun.sunrise)));
    const up = now > sun.sunrise && now < sun.sunset;
    // Point sur la courbe de Bézier quadratique (20,64) (190,-40) (360,64)
    const x = (1 - f) ** 2 * 20 + 2 * (1 - f) * f * 190 + f ** 2 * 360;
    const y = (1 - f) ** 2 * 64 + 2 * (1 - f) * f * -40 + f ** 2 * 64;
    return (
        <section className="wx-tile" aria-label={`Soleil : lever ${hm(sun.sunrise)}, coucher ${hm(sun.sunset)}`}>
            <svg className="wx-sun" viewBox="0 0 380 72" aria-hidden="true">
                <path d="M20 64 Q190 -40 360 64" fill="none" stroke="var(--h-line)" strokeWidth="3" strokeDasharray="4 6" />
                <path d="M10 64 H370" stroke="var(--h-line)" strokeWidth="1.5" />
                {up && <circle cx={x} cy={y} r="9" fill="var(--h-light)" />}
            </svg>
            <span className="wx-sun-row muted">
                <span>Lever <b className="mono">{hm(sun.sunrise)}</b></span>
                {sun.deltaMin != null && <span>{sun.deltaMin > 0 ? '+' : '−'}{Math.abs(sun.deltaMin)} min / jour</span>}
                <span>Coucher <b className="mono">{hm(sun.sunset)}</b></span>
            </span>
        </section>
    );
}


/** Feuille du bas pour les détails de l'écran Dehors (aérer, balcon, tenue). */
export function WxSheet({ title, subtitle, onClose, children, wide = false }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
    return (
        <div className="sheet-backdrop" onClick={onClose}>
            <motion.div className={`sheet ${wide ? 'wx-sheet' : 'out-sheet'}`} role="dialog" aria-modal="true" aria-label={title}
                initial={{ opacity: 0, y: 32 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 32 }}
                transition={{ duration: 0.2 }} onClick={(e) => e.stopPropagation()}>
                <div className="sheet-head">
                    <div className="sheet-title">
                        <h2>{title}</h2>
                        {subtitle && <span className="muted">{subtitle}</span>}
                    </div>
                    <button type="button" className="round-btn" aria-label="Fermer" onClick={onClose}><Icon name="close" size={22} strokeWidth={2} /></button>
                </div>
                {children}
            </motion.div>
        </div>
    );
}

/** Aérer maintenant ? Pièce, dehors et la raison. */
export function AiringBody({ a }: { a: Airing }) {
    return (
        <section className="wx-tile" aria-label="Aérer">
            <span className="wx-tile-head">
                <strong>Ouvrir {a.door ? `la ${a.door.name.toLowerCase()}` : 'les fenêtres'} ?</strong>
                <span className={`wx-verdict v-${a.verdict}`}>{a.label}</span>
            </span>
            <span className="wx-two muted">
                <span>{a.indoor.name} <b className="mono">{dec(a.indoor.temp)}° · {a.indoor.humidity} %</b></span>
                <span>Dehors <b className="mono">{dec(a.outdoor.temp)}° · {a.outdoor.humidity} %</b></span>
            </span>
            <span className="muted">
                {a.reason}
                {a.rainSoon && a.verdict !== 'no' ? ` Ferme avant ${hm(a.rainSoon)}, la pluie arrive.` : ''}
                {a.door?.open ? ' (elle est ouverte en ce moment)' : ''}
            </span>
        </section>
    );
}
