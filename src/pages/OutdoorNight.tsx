import { Link } from 'react-router-dom';
import { MoonCanvas } from '../components/sky/MoonCanvas';
import { hm, hOnly, pct, useSky, type IssPass, type Sky, type SkyBody } from '../components/sky/sky';
import { OutdoorHeader } from './Outdoor';
import './Dashboard.css';
import './Outdoor.css';
import './OutdoorNight.css';

const HOUR = 3600_000;
const AURORA_KP = 6; // seuil de Montréal (server/astro.js)
const MONTHS = ['JANV', 'FÉVR', 'MARS', 'AVR', 'MAI', 'JUIN', 'JUIL', 'AOÛT', 'SEPT', 'OCT', 'NOV', 'DÉC'];
const DAY_SHORT = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'];
const dayWord = (ts: number) => {
    const days = Math.round((new Date(new Date(ts).toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000);
    if (days === 0) return 'ce soir';
    if (days === 1) return 'demain';
    return new Date(ts).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric' });
};

// ── La lune et ses 14 nuits ──────────────────────────────────────────────────

function MoonPanel({ sky }: { sky: Sky }) {
    const m = sky.moon;
    const next = m.up ? `se couche à ${hm(m.set)}` : `se lève à ${hm(m.rise)}`;
    return (
        <section className="night-card nm-moonpanel" aria-label="La lune">
            <MoonCanvas size={180} fraction={m.fraction} waxing={m.waxing} label={`${m.name}, ${pct(m.fraction)} éclairée`} />
            <div className="night-moon-text">
                <strong>{m.name}</strong>
                <span className="muted"><span className="mono">{pct(m.fraction)}</span> éclairée · {next}</span>
                <span className="night-full">Pleine lune {dayWord(m.nextFull.ts)} : la {m.nextFull.name}</span>
            </div>
            {sky.phases && sky.phases.length > 0 && (
                <div className="night-phases">
                    <span className="night-label">Les 14 prochaines nuits</span>
                    <ul>
                        {sky.phases.map((p, i, all) => {
                            const d = new Date(p.ts);
                            // Une seule nuit marquée : la plus pleine (ou la plus noire) de la série
                            const top = Math.max(...all.map((x) => x.fraction));
                            const low = Math.min(...all.map((x) => x.fraction));
                            const full = p.fraction >= 0.97 && p.fraction === top && all.findIndex((x) => x.fraction === top) === i;
                            const isNew = p.fraction <= 0.03 && p.fraction === low && all.findIndex((x) => x.fraction === low) === i;
                            return (
                                <li key={p.ts} className={`${full ? 'full' : ''} ${isNew ? 'new' : ''} ${i === 0 ? 'tonight' : ''}`} title={`${p.name}, ${pct(p.fraction)}`}>
                                    <MoonCanvas size={26} fraction={p.fraction} waxing={p.waxing} label={`${DAY_SHORT[d.getDay()]} ${d.getDate()} : ${p.name}, ${pct(p.fraction)}`} />
                                    <span className="mono">{i === 0 ? 'auj.' : d.getDate()}</span>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            )}
        </section>
    );
}

// ── Verdict et nuit heure par heure ──────────────────────────────────────────

function Verdict({ sky }: { sky: Sky }) {
    const v = sky.verdict;
    if (!v) return null;
    return (
        <section className={`night-card night-verdict tone-${v.tone}`} aria-label="Verdict de la nuit">
            <span className="night-badge">{v.badge}</span>
            <strong>{v.title}</strong>
            {v.detail && <p className="muted">{v.detail}</p>}
        </section>
    );
}

function NightHours({ sky }: { sky: Sky }) {
    const { hours, window } = sky.night;
    const issTonight = (sky.iss ?? []).filter((p) => p.start >= hours[0].ts && p.start < hours[hours.length - 1].ts + HOUR);
    const badgeFor = (ts: number) => {
        const iss = issTonight.find((p) => p.start >= ts && p.start < ts + HOUR);
        if (iss) return { cls: 'iss', text: 'ISS' };
        if (sky.moon.rise && sky.moon.rise >= ts && sky.moon.rise < ts + HOUR) return { cls: 'moon', text: 'Lune' };
        if (window && window.from >= ts && window.from < ts + HOUR) return { cls: 'go', text: 'Sors' };
        return null;
    };
    const q = (s: number, sk: string) => (sk === 'day' ? 'day' : s >= 0.7 ? 'good' : s >= 0.5 ? 'fair' : 'bad');
    return (
        <section className="night-card night-hours" aria-label="La nuit heure par heure">
            <h2>La nuit, heure par heure <span className="muted">de {hOnly(hours[0].ts)} à {hOnly(hours[hours.length - 1].ts + HOUR)}</span></h2>
            <div className="night-grid" style={{ gridTemplateColumns: `repeat(${hours.length}, minmax(0, 1fr))` }}>
                {hours.map((h) => {
                    const b = badgeFor(h.ts);
                    return (
                        <div key={h.ts} className="night-col" aria-label={`${hOnly(h.ts)} : nuages ${h.cloud ?? '?'} %, ${h.moonUp ? 'lune levée' : 'pas de lune'}`}>
                            <span className={`night-mark ${b ? `m-${b.cls}` : ''}`}>{b?.text ?? ''}</span>
                            <span className={`night-q q-${q(h.score, h.sky)}`} />
                            <span className={`night-moonline ${h.moonUp ? 'up' : ''}`} />
                            <span className="mono night-cloud">{h.cloud == null ? '–' : h.cloud}</span>
                            <span className="mono night-h">{new Date(h.ts).getHours()}</span>
                        </div>
                    );
                })}
            </div>
            <div className="night-legend">
                <span><i className="q-good" />Bon ciel</span>
                <span><i className="q-fair" />Moyen</span>
                <span><i className="q-bad" />Couvert ou trop clair</span>
                <span><i className="moon" />Lune levée</span>
                <span>chiffre = % de nuages</span>
                <span className="night-sun">Soleil couché {hm(sky.sun.set)} · levé {hm(sky.sun.rise)}</span>
            </div>
        </section>
    );
}

// ── Boussole du ciel ─────────────────────────────────────────────────────────

const C = 90;
const R = 74;
const at = (az: number, alt: number) => {
    const r = (Math.max(0, 90 - alt) / 90) * R;
    const a = (az * Math.PI) / 180;
    return [C + r * Math.sin(a), C - r * Math.cos(a)];
};
const dirShort = (az: number) => ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'][Math.round(az / 45) % 8];

function Compass({ sky }: { sky: Sky }) {
    const bodies: SkyBody[] = (sky.positions?.bodies ?? []).filter((b) => b.alt > 0);
    const when = sky.positions?.ts;
    const iss: IssPass | undefined = (sky.iss ?? []).find((p) => p.end > sky.updatedAt && p.start - sky.updatedAt < 18 * HOUR && p.fromAz != null);
    let issPath: string | null = null;
    if (iss && iss.fromAz != null && iss.toAz != null && iss.peakAz != null) {
        const [x0, y0] = at(iss.fromAz, 0);
        const [x1, y1] = at(iss.peakAz, iss.maxEl);
        const [x2, y2] = at(iss.toAz, 0);
        // Point de contrôle pour que la courbe passe par le sommet
        const cx = 2 * x1 - (x0 + x2) / 2;
        const cy = 2 * y1 - (y0 + y2) / 2;
        issPath = `M${x0.toFixed(1)} ${y0.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    }
    const label = bodies.map((b) => `${b.name} au ${dirShort(b.az)}, ${b.alt}°`).join(', ');
    return (
        <section className="night-card night-compass" aria-label="Où regarder">
            <h2>Où regarder{when ? <span className="muted"> à {hOnly(when)}</span> : null}</h2>
            <div className="night-compass-body">
                <svg viewBox="0 0 180 180" role="img" aria-label={`Boussole du ciel : ${label || 'rien au-dessus de l’horizon'}`}>
                    <circle cx={C} cy={C} r={R} className="ring" />
                    <circle cx={C} cy={C} r={(R * 2) / 3} className="ring dash" />
                    <circle cx={C} cy={C} r={R / 3} className="ring dash" />
                    <text x={C} y={11} textAnchor="middle">N</text>
                    <text x={174} y={94} textAnchor="middle">E</text>
                    <text x={C} y={178} textAnchor="middle">S</text>
                    <text x={7} y={94} textAnchor="middle">O</text>
                    {issPath && <path d={issPath} className="iss" />}
                    {bodies.map((b) => {
                        const [x, y] = at(b.az, b.alt);
                        return <circle key={b.id} cx={x} cy={y} r={b.kind === 'moon' ? 8 : 5} className={b.kind === 'moon' ? 'moon' : 'planet'} />;
                    })}
                </svg>
                <ul>
                    {bodies.map((b) => (
                        <li key={b.id}><i className={b.kind === 'moon' ? 'moon' : 'planet'} /><span><b>{b.name}</b> <span className="muted">{dirShort(b.az)}, {b.alt}° de haut</span></span></li>
                    ))}
                    {iss && <li><i className="iss" /><span><b>Station spatiale</b> <span className="muted">{dayWord(iss.start)} {hm(iss.start)}, du {iss.from} vers le {iss.to}</span></span></li>}
                    {!bodies.length && !iss && <li className="muted">Rien de brillant au-dessus de l’horizon.</li>}
                </ul>
            </div>
            <span className="muted night-compass-hint">Centre = au-dessus de ta tête, bord = l’horizon.</span>
        </section>
    );
}

// ── À venir et aurores ───────────────────────────────────────────────────────

function Upcoming({ sky }: { sky: Sky }) {
    if (!sky.events.length) return null;
    return (
        <section className="night-card night-events" aria-label="À venir">
            <h2>À venir</h2>
            <ul>
                {sky.events.slice(0, 3).map((e) => {
                    const d = new Date(e.ts);
                    return (
                        <li key={`${e.type}-${e.ts}`}>
                            <span className="night-date"><b>{d.getDate()}</b><span>{MONTHS[d.getMonth()]}</span></span>
                            <span><strong>{e.title}</strong><span className={`night-lvl l-${e.level}`}>{e.label}</span></span>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

function AuroraGauge({ sky }: { sky: Sky }) {
    const a = sky.aurora;
    if (!a || !a.series.length) return null;
    const top = Math.max(9, Math.ceil(a.max));
    const fmt = (n: number) => String(n).replace('.', ',');
    return (
        <section className={`night-card night-aurora ${a.level === 'alert' ? 'alert' : ''}`} aria-label="Aurores boréales">
            <div className="night-aurora-head">
                <h2>Aurores</h2>
                <span className="muted">Kp max <b className="mono">{fmt(a.max)}</b> · seuil <b className="mono">{AURORA_KP}</b> à Montréal</span>
            </div>
            <div className="night-kp" role="img" aria-label={`Indice Kp sur 3 jours, au plus ${fmt(a.max)}, seuil ${AURORA_KP}`}>
                <span className="night-kp-line" style={{ bottom: `${(AURORA_KP / top) * 100}%` }} />
                {a.series.map((k) => (
                    <i key={k.ts} className={k.kp >= AURORA_KP ? 'hot' : k.kp >= AURORA_KP - 1 ? 'warm' : ''} style={{ height: `${Math.max(4, (k.kp / top) * 100)}%` }} />
                ))}
            </div>
            <span className="muted">{a.label}{a.level === 'calm' ? ' : il faudrait un Kp de 6 pour en voir d’ici.' : '.'}</span>
        </section>
    );
}

// ── Page ─────────────────────────────────────────────────────────────────────

/** Écran Dehors, face Nuit : la lune, le verdict, la nuit heure par heure, où regarder, ce qui vient. */
export function OutdoorNight() {
    const sky = useSky();
    return (
        <div className="home out-page night-page">
            <OutdoorHeader night updatedAt={sky?.updatedAt} />
            {!sky && <p className="muted">Chargement du ciel…</p>}
            {sky && (
                <div className="night-layout">
                    <MoonPanel sky={sky} />
                    <div className="night-center">
                        <Verdict sky={sky} />
                        {sky.night.hours.length > 0 && <NightHours sky={sky} />}
                        <AuroraGauge sky={sky} />
                    </div>
                    <div className="night-side">
                        <Compass sky={sky} />
                        <Upcoming sky={sky} />
                    </div>
                </div>
            )}
            <p className="muted out-night-foot">Les alertes aurores se règlent dans <Link to="/settings/maison-te-dit">Réglages › Ce que la maison te dit</Link>.</p>
        </div>
    );
}
