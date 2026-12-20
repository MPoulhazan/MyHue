import { Link, useNavigate } from 'react-router-dom';
import type { DashLight, Home } from '../../hooks/useHome';
import { isRoomThermo } from '../../hooks/useHome';
import { Icon } from '../Icon';
import { MomentButton } from '../MomentButton';
import { HeatStrip, HueStatus, RoomCard, fmt, greeting, useClock } from '../home/cards';
import { LeaveTile } from '../home/LeaveTile';
import { isRibbonNight } from '../home/DayRibbon';
import { HomeWidgets } from '../home/widgets/registry';
import type { WidgetId } from '../home/widgets/meta';
import type { useHomeWidgets } from '../home/widgets/useHomeWidgets';
import { useAgentOpen } from '../shell/agentOpen';
import { useSky, pct } from '../sky/sky';
import { MoonCanvas } from '../sky/MoonCanvas';
import { SoonCells } from '../weather/SoonCells';
import { useTimeline, codeIcon, deg } from '../weather/timeline';
import type { Timeline } from '../weather/timeline';
import './PhoneHome.css';

const HOUR = 3600_000;
const COLS = 7;

/** La météo en tête : maintenant, dans 1, 2, 3 h, puis les heures qui viennent. Le soir, la lune en bas. */
function PhoneWeather({ t, now }: { t: Timeline; now: number }) {
    const sky = useSky();
    const night = isRibbonNight(t, now);
    const hours = t.hours.filter((h) => h.ts + HOUR > now).slice(0, COLS);
    const badgeOf = (ts: number) => t.markers.find((m) => (m.kind === 'depart' || m.kind === 'retour') && m.ts >= ts && m.ts < ts + HOUR);
    return (
        <section className="pw" aria-label="Météo">
            <Link to="/dehors" className="pw-top" aria-label="Météo : ouvrir Dehors">
                <strong className="mono pw-temp">{deg(t.now.temp)}°</strong>
                <span className="pw-say">
                    {t.now.feels != null && <span className="muted">ressenti <span className="mono">{deg(t.now.feels)}°</span></span>}
                    <strong className={`tone-${t.headline.tone}`}>{t.headline.text}.</strong>
                </span>
                <Icon name="chevron" size={18} strokeWidth={2.2} className="pw-go" />
            </Link>
            <SoonCells t={t} now={now} />
            <Link to="/dehors" className="pw-hours" tabIndex={-1} aria-hidden="true">
                {hours.map((h, i) => {
                    const b = badgeOf(h.ts);
                    return (
                        <span key={h.ts} className={`pw-col ${i === 0 ? 'now' : ''}`}>
                            <span className={`ribbon-badge ${b ? b.kind : ''}`}>{b ? (b.kind === 'depart' ? 'Départ' : 'Retour') : ''}</span>
                            <span className="mono pw-h">{i === 0 ? 'maint.' : `${h.hour} h`}</span>
                            <Icon name={codeIcon(h.code, h.isDay)} size={20} strokeWidth={1.9} className={h.likely ? 'wet' : h.code != null && h.code <= 1 && h.isDay ? 'sunny' : ''} />
                            <span className="mono pw-t">{deg(h.temp)}°</span>
                            <span className={`mono pw-p ${h.rainProb >= 50 ? 'high' : ''}`}>{h.rainProb ? `${h.rainProb} %` : '—'}</span>
                        </span>
                    );
                })}
            </Link>
            {night && sky && (
                <Link to="/dehors/nuit" className="pw-moon">
                    <MoonCanvas size={36} fraction={sky.moon.fraction} waxing={sky.moon.waxing} label={`${sky.moon.name}, ${pct(sky.moon.fraction)} éclairée`} />
                    <span><strong>{sky.verdict?.title ?? sky.night.quality.label}</strong>
                        <span className="muted">{sky.moon.name} · {pct(sky.moon.fraction)}</span></span>
                    <Icon name="chevron" size={16} strokeWidth={2.2} />
                </Link>
            )}
        </section>
    );
}

/**
 * Accueil du téléphone, sur une colonne : la météo (dans 1, 2, 3 h), « Avant de partir » le matin,
 * le chauffage, les lumières, puis « Maintenant » (le reste derrière « Tout voir »).
 */
export function PhoneHome({ home, roomLights, onAdd, widgets, shown, more, onShowAll }: {
    home: Home;
    roomLights: [string, DashLight[]][];
    onAdd: () => void;
    /** Même liste que la tablette, calculée par le Pi */
    widgets: ReturnType<typeof useHomeWidgets>;
    /** Les cartes montrées (phoneLayout) */
    shown: WidgetId[];
    /** Combien d'autres sont derrière « Tout voir » */
    more: number;
    onShowAll: () => void;
}) {
    const navigate = useNavigate();
    const clock = useClock();
    const now = clock.getTime();
    const agent = useAgentOpen();
    const { data: timeline } = useTimeline();
    const climate = home.sensors.find(isRoomThermo);
    const openDoors = home.sensors.filter((s) => s.type === 'door' && s.props.isOpen);
    // « Avant de partir » monte sous la météo ; les autres cartes restent dans « Maintenant »
    const leaveFirst = shown.includes('leave');
    const nowIds = shown.filter((id) => id !== 'leave');
    const lit = roomLights.filter(([, lights]) => lights.length > 0 || !home.lights.length);
    const onCount = home.lights.filter((l) => l.reachable && l.level > 0).length;
    const ctx = { home, onAdd, itemOf: widgets.itemOf };

    return (
        <div className="home phone">
            <header className="phone-head">
                <div>
                    <h1>{greeting(clock)}</h1>
                    <div className="muted">
                        {clock.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' })}
                        {' · '}{climate?.name ?? 'Salon'} <strong className="mono">{fmt(climate?.props.temperature)}°</strong>
                    </div>
                </div>
                {agent && (
                    <button type="button" className={`phone-mic ${agent.busy ? 'busy' : ''}`} aria-label="Parler à la maison" onClick={agent.open}>
                        <Icon name="mic" size={22} strokeWidth={2.2} />
                    </button>
                )}
            </header>

            {/* Une porte ouverte se voit tout de suite, sauf si la carte Maison le dit déjà */}
            {openDoors.length > 0 && !shown.includes('house') && (
                <div className="phone-alert" role="status">
                    <Icon name="door" size={20} strokeWidth={2} />
                    <span>{openDoors.map((s) => s.name).join(', ')} ouverte{openDoors.length > 1 ? 's' : ''}</span>
                </div>
            )}

            {timeline ? <PhoneWeather t={timeline} now={now} /> : <div className="pw pw-wait" aria-hidden="true" />}

            {leaveFirst && <HomeWidgets ctx={ctx} ids={['leave']} />}

            <HeatStrip home={home} />

            <Link to="/lights" className="phone-section phone-section-link">
                Lumières <span className="muted">{onCount ? `${onCount} allumée${onCount > 1 ? 's' : ''}` : 'tout est éteint'}</span>
                <Icon name="chevron" size={16} strokeWidth={2.4} />
            </Link>
            {home.moments.length > 0 && (
                <div className="phone-moments">
                    {home.moments.map((m) => <MomentButton key={m.id} moment={m} onRun={home.runMoment} iconSize={16} />)}
                </div>
            )}
            <div className="rooms">
                {/* Les pièces qui n'ont qu'un capteur vivent dans la carte Maison */}
                {lit.map(([room, lights]) => (
                    <RoomCard key={room} name={room} lights={lights}
                        sensors={home.sensors.filter((s) => s.room === room)}
                        onLevel={(v) => home.setLevel(lights.map((l) => l.id), v)}
                        onOpen={() => navigate(`/lights?room=${encodeURIComponent(room)}`)} />
                ))}
                {/* Dans le trou à côté de la dernière pièce, ou sur toute la largeur */}
                <LeaveTile now={clock} onRun={home.runMoment} />
                <HueStatus />
            </div>

            <section className="phone-now" aria-label="Maintenant">
                <div className="now-head">
                    <h2>Maintenant</h2>
                    {more > 0 && (
                        <button type="button" className="now-all" aria-haspopup="dialog" onClick={onShowAll}>
                            Tout voir <span>({more})</span>
                            <Icon name="chevron" size={16} strokeWidth={2.4} />
                        </button>
                    )}
                </div>
                <HomeWidgets ctx={ctx} ids={nowIds} />
                {!nowIds.length && <p className="now-empty">Rien d’urgent pour le moment.</p>}
            </section>
        </div>
    );
}
