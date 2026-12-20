import { Link } from 'react-router-dom';
import { Icon } from '../Icon';
import { MoonCanvas } from '../sky/MoonCanvas';
import { useSky, pct } from '../sky/sky';
import type { Sky } from '../sky/sky';
import { useTimeline, codeIcon, deg } from '../weather/timeline';
import type { Timeline } from '../weather/timeline';
import { dayWord } from '../weather/weatherParts';
import './DayRibbon.css';

// ── Ruban de l'accueil : la journée heure par heure, puis le ciel de la nuit ──
//
// Le jour : la température, la phrase-réponse et les 12 prochaines heures (départ, retour).
// Après le coucher du soleil (et jusqu'à 5 h) : la lune, le verdict de la nuit et la qualité
// du ciel heure par heure. Toucher le ruban ouvre l'écran Dehors, sur la bonne face.

const HOUR = 3600_000;
const DAY_COLS = 12;
const NIGHT_COLS = 14;

/** La nuit pour le ruban : du coucher du soleil à 5 h. */
export function isRibbonNight(t: Timeline | null, now: number) {
    const h = new Date(now).getHours();
    if (h < 5) return true;
    const today = t?.days?.[0];
    return Boolean(today?.sunset && now >= today.sunset);
}

function DayFace({ t, now }: { t: Timeline; now: number }) {
    const hours = t.hours.filter((h) => h.ts + HOUR > now).slice(0, DAY_COLS);
    const badgeOf = (ts: number) => t.markers.find((m) => (m.kind === 'depart' || m.kind === 'retour') && m.ts >= ts && m.ts < ts + HOUR);
    return (
        <Link to="/dehors" className="ribbon" aria-label="Ruban du jour : ouvrir Dehors">
            <div className="ribbon-lead">
                <div className="ribbon-now">
                    <strong className="mono">{deg(t.now.temp)}°</strong>
                    {t.now.feels != null && <span className="muted">ressenti <span className="mono">{deg(t.now.feels)}°</span></span>}
                </div>
                <strong className={`ribbon-say tone-${t.headline.tone}`}>{t.headline.text}</strong>
            </div>
            <div className="ribbon-hours" style={{ gridTemplateColumns: `repeat(${hours.length}, minmax(0, 1fr))` }}>
                {hours.map((h, i) => {
                    const b = badgeOf(h.ts);
                    return (
                        <div key={h.ts} className={`ribbon-col ${i === 0 ? 'now' : ''}`}
                            aria-label={`${i === 0 ? 'Maintenant' : `${h.hour} h`} : ${Math.round(h.temp)}°, ${h.rainProb} % de précipitations`}>
                            <span className={`ribbon-badge ${b ? b.kind : ''}`}>{b ? (b.kind === 'depart' ? 'Départ' : 'Retour') : ''}</span>
                            <span className="mono ribbon-h">{i === 0 ? 'maint.' : `${h.hour} h`}</span>
                            <Icon name={codeIcon(h.code, h.isDay)} size={22} strokeWidth={1.9} className={h.likely ? 'wet' : h.code != null && h.code <= 1 && h.isDay ? 'sunny' : ''} />
                            <span className="mono ribbon-t">{deg(h.temp)}°</span>
                            <span className="ribbon-bar"><i style={{ height: `${Math.round((h.rainProb / 100) * 22)}px` }} className={h.likely ? 'likely' : ''} /></span>
                            <span className={`mono ribbon-p ${h.rainProb >= 50 ? 'high' : ''}`}>{h.rainProb ? `${h.rainProb} %` : '—'}</span>
                        </div>
                    );
                })}
            </div>
            <Icon name="chevron" size={18} strokeWidth={2.2} className="ribbon-go" />
        </Link>
    );
}

function NightFace({ sky, t, now }: { sky: Sky; t: Timeline | null; now: number }) {
    const hours = sky.night.hours.filter((h) => h.ts + HOUR > now).slice(0, NIGHT_COLS);
    const { window } = sky.night;
    const q = (s: number, sk: string) => (sk === 'day' ? 'day' : s >= 0.7 ? 'good' : s >= 0.5 ? 'fair' : 'bad');
    const iss = (sky.iss ?? []).filter((p) => p.end > now);
    const badgeOf = (ts: number) => {
        if (iss.some((p) => p.start >= ts && p.start < ts + HOUR)) return { cls: 'iss', text: 'ISS' };
        if (window && window.from >= ts && window.from < ts + HOUR) return { cls: 'go', text: 'Sors' };
        return null;
    };
    const midnight = t?.hours.find((h) => h.hour === 0 && h.ts > now - HOUR);
    const full = sky.moon.nextFull;
    const fullSoon = full && full.ts - now < 8 * 24 * HOUR;
    return (
        <Link to="/dehors/nuit" className="ribbon is-sky" aria-label="Ruban de nuit : ouvrir Dehors, face Nuit">
            <MoonCanvas size={72} fraction={sky.moon.fraction} waxing={sky.moon.waxing} label={`${sky.moon.name}, ${pct(sky.moon.fraction)} éclairée`} />
            <div className="ribbon-lead">
                <span className="ribbon-kicker">{sky.moon.name.toUpperCase()} · {pct(sky.moon.fraction)}</span>
                <strong className="ribbon-say">{sky.verdict?.title ?? sky.night.quality.label}</strong>
                <span className="muted ribbon-sub">
                    {fullSoon ? `Pleine lune ${dayWord(full.ts).toLowerCase()}` : null}
                    {fullSoon && midnight ? ' · ' : null}
                    {midnight ? <><span className="mono">{deg(midnight.temp)}°</span> à minuit</> : null}
                </span>
            </div>
            {hours.length > 0 && (
                <div className="ribbon-night">
                    <div className="ribbon-sky" style={{ gridTemplateColumns: `repeat(${hours.length}, minmax(0, 1fr))` }}>
                        {hours.map((h) => {
                            const b = badgeOf(h.ts);
                            return (
                                <div key={h.ts} className="ribbon-skycol" aria-label={`${new Date(h.ts).getHours()} h : nuages ${h.cloud ?? '?'} %${h.moonUp ? ', lune levée' : ''}`}>
                                    <span className={`ribbon-badge ${b ? b.cls : ''}`}>{b?.text ?? ''}</span>
                                    <span className={`ribbon-q q-${q(h.score, h.sky)}`} />
                                    <span className={`ribbon-moon ${h.moonUp ? 'up' : ''}`} />
                                    <span className="mono ribbon-h">{new Date(h.ts).getHours()}</span>
                                </div>
                            );
                        })}
                    </div>
                    <div className="ribbon-legend">
                        <span><i className="q-good" />Bon ciel</span>
                        <span><i className="q-fair" />Moyen</span>
                        <span><i className="q-bad" />Couvert</span>
                        <span><i className="moon" />Lune levée</span>
                    </div>
                </div>
            )}
            <Icon name="chevron" size={18} strokeWidth={2.2} className="ribbon-go" />
        </Link>
    );
}

/** Le ruban sous le bonjour de l'accueil (tablette). */
export function DayRibbon({ now }: { now: number }) {
    const { data: t } = useTimeline();
    const sky = useSky();
    const night = isRibbonNight(t, now);
    if (night && sky) return <NightFace sky={sky} t={t} now={now} />;
    if (t) return <DayFace t={t} now={now} />;
    return <div className="ribbon ribbon-wait" aria-hidden="true" />;
}
