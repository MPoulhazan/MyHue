import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { AnimatePresence } from 'framer-motion';
import { Link, NavLink } from 'react-router-dom';
import { Icon, type IconName } from '../components/Icon';
import { SkyBanner } from '../components/sky/SkyBanner';
import { useSky } from '../components/sky/sky';
import { OutfitScene, dogTip } from '../components/weather/OutfitScene';
import {
    AiringBody, BalconyTile, BarometerSheet, SunTile, WxSheet, dec, windowText,
    type Outfit, type WeatherDetails,
} from '../components/weather/weatherParts';
import './Dashboard.css';
import '../components/weather/Weather.css';
import './Outdoor.css';

// ── Données de /api/weather/timeline ─────────────────────────────────────────

type Kind = 'rain' | 'snow' | 'ice' | null;
interface TlHour {
    ts: number; hour: number; temp: number; feels: number; rainProb: number; precip: number; snow: number;
    code: number | null; wind: number; gust: number; isDay: boolean; kind: Kind; likely: boolean;
}
interface TlDay {
    ts: number; label: string; short: string; weekend: boolean; code: number | null; min: number | null; max: number | null;
    rainProb: number; precip: number; snow: number; gust: number | null; sunrise: number; sunset: number;
}
interface Timeline {
    updatedAt: number;
    now: { temp: number | null; feels: number | null; code: number | null; isDay: boolean; wind: number; gust: number; source: string };
    headline: { text: string; tone: 'dry' | 'rain' | 'snow' | 'ice' };
    soon: { quarters: { ts: number; precip: number; snow: number; prob: number; kind: Kind }[]; text: string | null; kind: Kind };
    hours: TlHour[];
    markers: { ts: number; kind: 'depart' | 'retour' | 'sunrise' | 'sunset'; label: string }[];
    days: TlDay[];
}

// ── Formats ──────────────────────────────────────────────────────────────────

const SNOW_CODES = [71, 73, 75, 77, 85, 86];
const codeIcon = (code: number | null, isDay = true): IconName => {
    if (code == null) return 'cloud';
    if (SNOW_CODES.includes(code)) return 'snow';
    if (code >= 51) return 'drop';
    if (code <= 1) return isDay ? 'sun' : 'moon';
    return 'cloud';
};
const deg = (t: number | null | undefined) => (t == null ? '–' : `${Math.round(t)}`.replace('-', '−'));
const clock = (ts: number) => {
    const d = new Date(ts);
    return `${d.getHours()} h${d.getMinutes() ? ` ${String(d.getMinutes()).padStart(2, '0')}` : ''}`;
};
const amount = (h: { precip: number; snow: number }) => (h.snow >= 0.1 ? `${dec(h.snow)} cm` : h.precip >= 0.1 ? `${dec(h.precip)} mm` : '');
const MARKER_WORD = { depart: 'Départ', retour: 'Retour', sunrise: 'Lever', sunset: 'Coucher' } as const;

/** Une phrase pour le week-end à venir, d'après les jours samedi et dimanche. */
const weekendLine = (days: TlDay[]) => {
    const we = days.filter((d) => d.weekend).slice(0, 2);
    if (!we.length) return null;
    const part = (d: TlDay) => {
        const name = d.short.startsWith('Sam') ? 'samedi' : 'dimanche';
        const sky = d.snow >= 0.5 ? `neige (${Math.round(d.snow)} cm)` : d.precip >= 1 && d.rainProb >= 50 ? (d.max != null && d.max <= 1 ? 'pluie verglaçante possible' : 'pluie') : 'sec';
        return `${name} ${sky}, ${deg(d.min)} à ${deg(d.max)}°`;
    };
    return `Week-end : ${we.map(part).join(' · ')}.`;
};

// ── En-tête commun Jour / Nuit ───────────────────────────────────────────────

function OutdoorHeader({ updatedAt, alert }: { updatedAt?: number; alert?: string | null }) {
    const today = new Date().toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
    return (
        <header className="home-top out-top">
            <div className="home-hello">
                <h1>Dehors</h1>
                <span className="muted">{today}{updatedAt ? <> · mis à jour {clock(updatedAt)}</> : null}</span>
            </div>
            {alert && <span className="wx-alert"><Icon name="alert" size={18} strokeWidth={2} />{alert}</span>}
            <nav className="out-seg" aria-label="Jour ou nuit">
                <NavLink to="/dehors" end>Jour</NavLink>
                <NavLink to="/dehors/nuit">Nuit</NavLink>
            </nav>
        </header>
    );
}

// ── En bref : maintenant, la phrase-réponse, les 2 prochaines heures ─────────

function Brief({ t }: { t: Timeline }) {
    const q = t.soon.quarters.slice(0, 8);
    const maxP = Math.max(0.4, ...q.map((x) => x.precip));
    return (
        <section className="card out-brief" aria-label="En bref">
            <div className="out-now">
                <Icon name={codeIcon(t.now.code, t.now.isDay)} size={30} strokeWidth={1.8} />
                <strong className="mono">{deg(t.now.temp)}°</strong>
                <span className="muted">ressenti <span className="mono">{deg(t.now.feels)}°</span></span>
                <span className="muted">vent <span className="mono">{t.now.wind}</span> km/h{t.now.gust >= 40 ? <> · rafales <span className="mono">{t.now.gust}</span></> : null}</span>
            </div>
            <div className="out-brief-main">
                <strong className={`out-headline tone-${t.headline.tone}`} aria-live="polite">{t.headline.text}.</strong>
                {q.length > 0 && (
                    <div className="out-soon">
                        <div className="out-quarters" role="img" aria-label={t.soon.text ?? 'Les 2 prochaines heures'}>
                            <span className="out-q-title">Les 2 prochaines heures</span>
                            <span className="out-q-bars">
                                {q.map((x) => (
                                    <i key={x.ts} className={x.kind ? `wet ${x.kind}` : ''}
                                        style={{ height: `${x.kind ? Math.max(18, (x.precip / maxP) * 100) : 12}%` }} />
                                ))}
                            </span>
                            <span className="out-q-scale mono"><span>{clock(q[0].ts)}</span><span>{clock(q[q.length - 1].ts + 15 * 60_000)}</span></span>
                        </div>
                        {t.soon.text && <span className={`out-soon-text ${t.soon.kind ? 'wet' : ''}`}>{t.soon.text}.</span>}
                    </div>
                )}
            </div>
        </section>
    );
}

// ── Heure par heure ──────────────────────────────────────────────────────────

const COL = 62; // largeur d'une heure
const CURVE_H = 84;

function Hourly({ t }: { t: Timeline }) {
    const hours = t.hours;
    const temps = hours.map((h) => h.temp);
    const lo = Math.min(...temps);
    const hi = Math.max(...temps);
    const span = Math.max(hi - lo, 2);
    const y = (v: number) => 26 + ((hi - v) / span) * (CURVE_H - 40);
    const points = hours.map((h, i) => `${i * COL + COL / 2},${y(h.temp).toFixed(1)}`).join(' ');
    const markerAt = (h: TlHour) => t.markers.find((m) => m.ts >= h.ts && m.ts < h.ts + 3600_000);
    const last = hours[hours.length - 1];

    return (
        <section className="card out-hourly" aria-label="Heure par heure">
            <div className="out-hourly-head">
                <h2>Heure par heure</h2>
                <span className="out-legend muted"><i />chance de pluie ou de neige · vent en km/h</span>
                {last && <span className="muted out-more">glisser, jusqu’à {last.hour === 23 ? 'minuit' : `${(last.hour + 1) % 24} h`} ›</span>}
            </div>
            <div className="out-scroll">
                <div className="out-grid" style={{ width: hours.length * COL }}>
                    <div className="out-row out-cols">
                        {hours.map((h, i) => {
                            const m = markerAt(h);
                            const badge = m ? MARKER_WORD[m.kind] : i === 0 ? 'Maint.' : h.hour === 0 ? 'Demain' : '';
                            return (
                                <div key={h.ts} className={`out-col ${h.isDay ? '' : 'is-night'} ${h.hour === 0 && i > 0 ? 'day-start' : ''}`} style={{ width: COL }}>
                                    <span className={`out-badge ${m ? `m-${m.kind}` : badge ? 'plain' : ''}`} title={m?.label}>{badge}</span>
                                    <span className="out-hour mono">{h.hour} h</span>
                                    <Icon name={codeIcon(h.code, h.isDay)} size={22} strokeWidth={1.8} className={h.kind ? 'wet' : ''} />
                                </div>
                            );
                        })}
                    </div>
                    <svg className="out-curve" width={hours.length * COL} height={CURVE_H} aria-hidden="true">
                        {hours.map((h, i) => !h.isDay && <rect key={h.ts} x={i * COL} y={0} width={COL} height={CURVE_H} className="nightband" />)}
                        <polyline points={points} fill="none" stroke="var(--h-light)" strokeWidth="2.5" strokeLinejoin="round" />
                        {hours.map((h, i) => (
                            <g key={h.ts}>
                                <circle cx={i * COL + COL / 2} cy={y(h.temp)} r={i === 0 ? 5 : 3.5} fill={i === 0 ? 'var(--h-light)' : 'var(--h-surface)'} stroke="var(--h-light)" strokeWidth="2" />
                                <text x={i * COL + COL / 2} y={y(h.temp) - 10} textAnchor="middle" className="mono">{deg(h.temp)}°</text>
                            </g>
                        ))}
                    </svg>
                    <div className="out-row">
                        {hours.map((h) => (
                            <div key={h.ts} className={`out-col out-rain ${h.isDay ? '' : 'is-night'}`} style={{ width: COL }}
                                aria-label={`${h.hour} h : ${deg(h.temp)} degrés, ${h.rainProb} % ${amount(h)}`}>
                                <span className="out-bar"><i className={h.likely ? 'likely' : ''} style={{ height: `${Math.max(h.rainProb, 3)}%` }} /></span>
                                <span className={`mono out-prob ${h.rainProb >= 30 ? 'on' : ''}`}>{h.rainProb >= 10 ? `${h.rainProb} %` : '–'}</span>
                                <span className="mono out-amount">{amount(h)}</span>
                                <span className={`mono out-wind ${h.gust >= 50 ? 'gusty' : ''}`}>{h.gust >= 50 ? `↯ ${h.gust}` : h.wind}</span>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </section>
    );
}

// ── 7 jours ──────────────────────────────────────────────────────────────────

function Week({ days }: { days: TlDay[] }) {
    const mins = days.map((d) => d.min ?? 0);
    const maxs = days.map((d) => d.max ?? 0);
    const lo = Math.min(...mins);
    const span = Math.max(Math.max(...maxs) - lo, 1);
    const line = weekendLine(days);
    return (
        <section className="card out-week" aria-label="7 jours">
            <div className="out-week-head"><h2>7 jours</h2><span className="muted">min · max</span></div>
            <ul>
                {days.map((d, i) => (
                    <li key={d.ts} className={`${d.weekend ? 'weekend' : ''} ${i === 0 ? 'today' : ''}`}>
                        <span className="out-day">{d.label}</span>
                        <Icon name={codeIcon(d.code)} size={20} strokeWidth={1.8} className={d.snow >= 0.5 || (d.precip >= 1 && d.rainProb >= 50) ? 'wet' : ''} />
                        <span className={`mono out-dprob ${d.rainProb >= 50 ? 'on' : ''}`}>{d.snow >= 0.5 ? `${Math.round(d.snow)} cm` : d.rainProb >= 20 ? `${d.rainProb} %` : ''}</span>
                        <span className="mono muted out-min">{deg(d.min)}°</span>
                        <span className="out-range"><i style={{ left: `${(((d.min ?? 0) - lo) / span) * 100}%`, width: `${Math.max(6, (((d.max ?? 0) - (d.min ?? 0)) / span) * 100)}%` }} className={(d.max ?? 0) <= 0 ? 'cold' : ''} /></span>
                        <span className="mono out-max">{deg(d.max)}°</span>
                    </li>
                ))}
            </ul>
            {line && <p className="out-weekend">{line}</p>}
        </section>
    );
}

// ── Tenue ────────────────────────────────────────────────────────────────────

const outfitTitle = (o: Outfit) => `Tenue pour ${o.moment === 'out' ? 'l’aller' : 'le retour'}${o.day === 'tomorrow' ? ' demain' : ''}, ${o.hour} h`;

function OutfitCard({ o, onOpen }: { o: Outfit; onOpen: () => void }) {
    return (
        <button type="button" className="card out-outfit" onClick={onOpen} aria-label={`${outfitTitle(o)} : ${o.items.join(', ')}. Ouvrir le détail`}>
            <span className="out-outfit-head">
                <strong>{outfitTitle(o)}</strong>
                <span className="muted">{o.layers} couche{o.layers > 1 ? 's' : ''}<Icon name="chevron" size={16} strokeWidth={2.4} /></span>
            </span>
            <span className="out-chips">{o.items.map((it) => <span key={it}>{it}</span>)}</span>
            <span className="muted out-dog"><strong>Cooper</strong> : {dogTip(o)}</span>
        </button>
    );
}

function OutfitSheet({ data, onClose }: { data: WeatherDetails; onClose: () => void }) {
    const next = data.outfits.find((o) => !o.past) ?? data.outfits[0];
    const [day, setDay] = useState<'today' | 'tomorrow'>(next?.day ?? 'today');
    const [moment, setMoment] = useState<'out' | 'back'>(next?.moment ?? 'out');
    const o = data.outfits.find((x) => x.day === day && x.moment === moment) ?? null;
    const [outH, backH] = data.outings ?? [8, 17];
    return (
        <WxSheet title="Comment m’habiller" onClose={onClose} wide>
            <div className="wx-toggles">
                <div className="wx-seg" role="group" aria-label="Jour">
                    {(['today', 'tomorrow'] as const).map((k) => (
                        <button key={k} type="button" className={day === k ? 'active' : ''} aria-pressed={day === k} onClick={() => setDay(k)}>{k === 'today' ? 'Aujourd’hui' : 'Demain'}</button>
                    ))}
                </div>
                <div className="wx-seg" role="group" aria-label="Sortie">
                    {(['out', 'back'] as const).map((k) => (
                        <button key={k} type="button" className={moment === k ? 'active' : ''} aria-pressed={moment === k} onClick={() => setMoment(k)}>{k === 'out' ? `Aller · ${outH} h` : `Retour · ${backH} h`}</button>
                    ))}
                </div>
            </div>
            {o ? (
                <>
                    <h2 className={`wx-headline ${o.gust >= 60 ? 'stormy' : ''}`}>{o.past && <span className="muted">C’était : </span>}{o.headline}</h2>
                    <OutfitScene o={o} />
                    <p className="muted">Ressenti <b className="mono">{o.feels}°</b> à {o.hour} h · réel <span className="mono">{o.temp}°</span> · pluie <span className="mono">{o.rainProb} %</span> · rafales <span className="mono">{o.gust} km/h</span></p>
                    {o.tip && <p className="warn-line">{o.tip}</p>}
                    <p className="wx-dog-line"><strong>Cooper</strong> : {dogTip(o)}</p>
                </>
            ) : <p className="muted">Pas de prévision pour cette sortie.</p>}
        </WxSheet>
    );
}

// ── Petites tuiles qui ouvrent le détail ─────────────────────────────────────

type Sheet = 'baro' | 'airing' | 'balcony' | 'outfit' | null;

function DetailTiles({ data, open }: { data: WeatherDetails; open: (s: Sheet) => void }) {
    const b = data.barometer;
    const storm = data.storm;
    const tiles: { key: string; label: string; value: string; mono?: boolean; sheet: Sheet; warn?: boolean }[] = [];
    if (b) tiles.push({ key: 'baro', label: 'Baromètre', value: `${Math.round(b.value)} ${b.delta3h >= 1 ? '↗' : b.delta3h <= -1 ? '↘' : '→'}`, mono: true, sheet: 'baro' });
    if (storm) tiles.push({ key: 'storm', label: 'Tempête', value: storm.level === 'calm' ? 'Rien sur 48 h' : storm.label, sheet: 'baro', warn: storm.level !== 'calm' });
    if (data.airing) tiles.push({ key: 'airing', label: 'Aérer', value: data.airing.label, sheet: 'airing' });
    if (data.balcony?.found) tiles.push({ key: 'balcony', label: 'Balcon', value: data.balcony.local ? `${dec(data.balcony.local.temperature)}°` : 'sonde écartée', mono: Boolean(data.balcony.local), sheet: 'balcony' });
    else if (data.sun) tiles.push({ key: 'sun', label: 'Soleil', value: `${clock(data.sun.sunrise)} · ${clock(data.sun.sunset)}`, mono: true, sheet: null });
    return (
        <div className="out-tiles">
            {tiles.map((x) => (
                <button key={x.key} type="button" className={`out-tile ${x.warn ? 'warn' : ''}`} disabled={!x.sheet} onClick={() => open(x.sheet)}>
                    <span className="muted">{x.label}</span>
                    <strong className={x.mono ? 'mono' : ''}>{x.value}</strong>
                </button>
            ))}
        </div>
    );
}

// ── Page ─────────────────────────────────────────────────────────────────────

function usePoll<T>(url: string) {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState(false);
    useEffect(() => {
        const load = () => axios.get(url).then(({ data }) => { setData(data); setError(false); }).catch(() => setError(true));
        load();
        const t = setInterval(load, 10 * 60_000);
        return () => clearInterval(t);
    }, [url]);
    return { data, error };
}

/** Écran Dehors, face Jour : la réponse d'abord, l'heure par heure, la semaine, la tenue. */
export function Outdoor() {
    const { data: t, error } = usePoll<Timeline>('/api/weather/timeline');
    const { data } = usePoll<WeatherDetails>('/api/weather/details');
    const [sheet, setSheet] = useState<Sheet>(null);
    const outfit = useMemo(() => data?.outfits.find((o) => !o.past) ?? null, [data]);
    const storm = data?.storm ?? null;
    const alert = storm && storm.level !== 'calm' ? (storm.window ? `${storm.label} · ${windowText(storm.window)}` : `Tempête : ${storm.label.toLowerCase()}`) : null;

    return (
        <div className="home out-page">
            <OutdoorHeader updatedAt={t?.updatedAt} alert={alert} />
            {!t && <p className="muted">{error ? 'Météo indisponible pour l’instant.' : 'Chargement de la météo…'}</p>}
            {t && (
                <div className="out-layout">
                    <div className="out-main">
                        <Brief t={t} />
                        {t.hours.length > 1 && <Hourly t={t} />}
                        {data && <DetailTiles data={data} open={setSheet} />}
                    </div>
                    <div className="out-side">
                        {t.days.length > 0 && <Week days={t.days} />}
                        {outfit && <OutfitCard o={outfit} onOpen={() => setSheet('outfit')} />}
                    </div>
                </div>
            )}

            <AnimatePresence>
                {sheet === 'baro' && data?.barometer && <BarometerSheet key="baro" b={data.barometer} storm={storm} updatedAt={data.updatedAt} onClose={() => setSheet(null)} />}
                {sheet === 'airing' && data?.airing && (
                    <WxSheet key="airing" title="Aérer" onClose={() => setSheet(null)}><AiringBody a={data.airing} /></WxSheet>
                )}
                {sheet === 'balcony' && data?.balcony && (
                    <WxSheet key="balcony" title="Balcon" subtitle="Sonde, écart avec la météo, records" onClose={() => setSheet(null)}>
                        <BalconyTile b={data.balcony} />
                        {data.sun && <SunTile sun={data.sun} updatedAt={data.updatedAt} />}
                    </WxSheet>
                )}
                {sheet === 'outfit' && data && <OutfitSheet key="outfit" data={data} onClose={() => setSheet(null)} />}
            </AnimatePresence>
        </div>
    );
}

/** Écran Dehors, face Nuit : le bandeau du ciel en attendant sa refonte. */
export function OutdoorNight() {
    const sky = useSky();
    return (
        <div className="home out-page">
            <OutdoorHeader />
            {sky ? <SkyBanner sky={sky} /> : <p className="muted">Chargement du ciel…</p>}
            <p className="muted out-night-foot">Le reste de la météo est sur <Link to="/dehors">la face Jour</Link>.</p>
        </div>
    );
}
