/**
 * « Ce que la maison te dit » (Réglages) : briefing du matin, résumé de la semaine,
 * lampe qui prévient. Venus de l'ancien écran Météo.
 */
import { useEffect, useState } from 'react';
import axios from 'axios';
import './Weather.css';
import '../sky/Sky.css';

// ── Lampe qui prévient ───────────────────────────────────────────────────────

interface Signals { enabled: boolean; lightId: string | null; outHour: number; windowBeforeMin: number; windowAfterMin: number }
interface HueLight { name: string; state: { reachable: boolean; xy?: number[] } }

const hourMin = (min: number) => `${Math.floor(min / 60)} h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;

export function SignalTile() {
    const [s, setS] = useState<Signals | null>(null);
    const [lights, setLights] = useState<Record<string, HueLight>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const [msg, setMsg] = useState<string | null>(null);

    useEffect(() => {
        axios.get('/api/signals').then(({ data }) => setS(data)).catch(() => {});
        axios.get('/api/hue/lights').then(({ data }) => setLights(data)).catch(() => {});
    }, []);
    if (!s) return null;

    // Seules les lampes couleur savent faire bleu et ambre
    const colorLights = Object.entries(lights).filter(([, l]) => l.state?.xy);
    const save = (patch: Partial<Signals>) => {
        setS({ ...s, ...patch });
        axios.put('/api/signals', patch).then(({ data }) => setS(data)).catch(() => setMsg('Réglage refusé.'));
    };
    const tryIt = (kind: 'rain' | 'storm' | 'aurora') => {
        setBusy(kind);
        setMsg(null);
        axios.post('/api/signals/test', { kind })
            .then(({ data }) => setMsg(`${data.light.name} a respiré en ${{ rain: 'bleu', storm: 'ambre', aurora: 'vert' }[kind]}, puis a repris son état.`))
            .catch(() => setMsg('La lampe n’a pas répondu.'))
            .finally(() => setBusy(null));
    };

    return (
        <section className="wx-tile" aria-label="Lampe qui prévient">
            <span className="wx-tile-head">
                <strong>Lampe qui prévient</strong>
                <button type="button" className={`wx-switch ${s.enabled ? 'on' : ''}`} role="switch" aria-checked={s.enabled}
                    aria-label="Lampe qui prévient" onClick={() => save({ enabled: !s.enabled })}><i /></button>
            </span>
            <span className="muted">
                Quand tu pars (porte d’entrée entre {hourMin(s.outHour * 60 - s.windowBeforeMin)} et {hourMin(s.outHour * 60 + s.windowAfterMin)}, ou « Je pars »),
                la lampe respire en bleu si la pluie arrive dans 30 min, en ambre si une tempête approche.
            </span>
            <label className="wx-brief-row">
                <span className="muted">Lampe</span>
                <select value={s.lightId ?? ''} onChange={(e) => save({ lightId: e.target.value || null })}>
                    <option value="">Automatique (salon)</option>
                    {colorLights.map(([id, l]) => (
                        <option key={id} value={id} disabled={!l.state.reachable}>{l.name}{l.state.reachable ? '' : ' (injoignable)'}</option>
                    ))}
                </select>
            </label>
            <span className="wx-brief-actions">
                <button type="button" className="ghost-btn" onClick={() => tryIt('rain')} disabled={busy != null}>{busy === 'rain' ? 'En cours…' : 'Essayer la pluie'}</button>
                <button type="button" className="ghost-btn" onClick={() => tryIt('storm')} disabled={busy != null}>{busy === 'storm' ? 'En cours…' : 'Essayer la tempête'}</button>
                <button type="button" className="ghost-btn" onClick={() => tryIt('aurora')} disabled={busy != null}>{busy === 'aurora' ? 'En cours…' : 'Essayer l’aurore'}</button>
            </span>
            {msg && <span className="muted">{msg}</span>}
        </section>
    );
}

// ── Briefing du matin ────────────────────────────────────────────────────────

interface Briefing {
    enabled: boolean;
    time: string;
    days: number[];
    useAlarm: boolean;
    speaker: string;
    speakers: { id: string; name: string; available: boolean }[];
}

const DAYS = [
    { d: 1, label: 'L', name: 'lundi' },
    { d: 2, label: 'M', name: 'mardi' },
    { d: 3, label: 'M', name: 'mercredi' },
    { d: 4, label: 'J', name: 'jeudi' },
    { d: 5, label: 'V', name: 'vendredi' },
    { d: 6, label: 'S', name: 'samedi' },
    { d: 0, label: 'D', name: 'dimanche' },
];

const daysText = (days: number[]) => {
    const s = [...days].sort().join();
    if (s === '1,2,3,4,5') return 'En semaine';
    if (days.length === 7) return 'Tous les jours';
    if (s === '0,6') return 'Le week-end';
    if (!days.length) return 'Aucun jour';
    const names = DAYS.filter((x) => days.includes(x.d)).map((x) => x.name).join(', ');
    return names.charAt(0).toUpperCase() + names.slice(1);
};

interface Digest {
    enabled: boolean;
    day: number;
    time: string;
}

/** Résumé de la semaine envoyé sur Telegram. */
export function DigestTile() {
    const [d, setD] = useState<Digest | null>(null);
    const [open, setOpen] = useState(false);
    const [text, setText] = useState<string | null>(null);
    const [busy, setBusy] = useState<'preview' | 'send' | null>(null);
    const [msg, setMsg] = useState<string | null>(null);

    useEffect(() => {
        axios.get('/api/digest').then(({ data }) => setD(data)).catch(() => {});
    }, []);
    if (!d) return null;

    const dayName = DAYS.find((x) => x.d === d.day)?.name ?? '';
    const save = (patch: Partial<Digest>) => {
        setD({ ...d, ...patch });
        axios.put('/api/digest', patch)
            .then(({ data }) => setD((cur) => (cur ? { ...cur, ...data } : cur)))
            .catch(() => setMsg('Réglage refusé.'));
    };
    const preview = () => {
        setBusy('preview');
        setMsg(null);
        axios.get('/api/digest/preview')
            .then(({ data }) => setText(data.text))
            .catch(() => setMsg('Aperçu indisponible.'))
            .finally(() => setBusy(null));
    };
    const send = () => {
        setBusy('send');
        setMsg(null);
        axios.post('/api/digest/send')
            .then(({ data }) => { setText(data.text); setMsg('Envoyé sur Telegram.'); })
            .catch(() => setMsg('Envoi impossible (Telegram configuré ?).'))
            .finally(() => setBusy(null));
    };

    return (
        <section className="wx-tile wx-brief" aria-label="Résumé de la semaine">
            <span className="wx-tile-head">
                <strong>Résumé de la semaine</strong>
                <button type="button" className={`wx-switch ${d.enabled ? 'on' : ''}`} role="switch" aria-checked={d.enabled}
                    aria-label="Résumé de la semaine" onClick={() => save({ enabled: !d.enabled })}><i /></button>
            </span>
            <span className="muted">{d.enabled ? `Le ${dayName} à ${d.time} sur Telegram, sans son.` : 'Désactivé.'}</span>
            <span className="wx-brief-actions">
                <button type="button" className="ghost-btn" onClick={preview} disabled={busy != null}>{busy === 'preview' ? 'Préparation…' : 'Aperçu'}</button>
                <button type="button" className="ghost-btn" onClick={send} disabled={busy != null}>{busy === 'send' ? 'Envoi…' : 'Envoyer maintenant'}</button>
                <button type="button" className="ghost-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>Régler</button>
            </span>
            {msg && <span className="muted">{msg}</span>}
            {text && <p className="wx-brief-text" style={{ whiteSpace: 'pre-line' }}>{text}</p>}
            {open && (
                <div className="wx-brief-settings">
                    <div className="wx-brief-row" role="group" aria-label="Jour">
                        <span className="muted">Jour</span>
                        <span className="wx-days">
                            {DAYS.map((x) => (
                                <button key={x.d} type="button" className={d.day === x.d ? 'active' : ''} aria-pressed={d.day === x.d} aria-label={x.name}
                                    onClick={() => save({ day: x.d })}>{x.label}</button>
                            ))}
                        </span>
                    </div>
                    <label className="wx-brief-row">
                        <span className="muted">Heure</span>
                        <input type="time" value={d.time} onChange={(e) => e.target.value && save({ time: e.target.value })} />
                    </label>
                </div>
            )}
        </section>
    );
}

export function BriefingTile() {
    const [b, setB] = useState<Briefing | null>(null);
    const [open, setOpen] = useState(false);
    const [text, setText] = useState<string | null>(null);
    const [busy, setBusy] = useState<'preview' | 'play' | null>(null);
    const [msg, setMsg] = useState<string | null>(null);

    useEffect(() => {
        axios.get('/api/briefing').then(({ data }) => setB(data)).catch(() => {});
    }, []);
    if (!b) return null;

    const speakerName = b.speakers.find((s) => s.id === b.speaker)?.name ?? b.speaker.replace('media_player.', '');
    const save = (patch: Partial<Briefing>) => {
        setB({ ...b, ...patch });
        axios.put('/api/briefing', patch)
            .then(({ data }) => setB((cur) => (cur ? { ...cur, ...data } : cur)))
            .catch(() => setMsg('Réglage refusé.'));
    };
    const preview = () => {
        setBusy('preview');
        axios.get('/api/briefing/preview')
            .then(({ data }) => setText(data.text))
            .catch(() => setMsg('Aperçu indisponible.'))
            .finally(() => setBusy(null));
    };
    const play = () => {
        setBusy('play');
        setMsg(null);
        axios.post('/api/briefing/play')
            .then(({ data }) => { setText(data.text); setMsg(`Envoyé sur ${speakerName}.`); })
            .catch(() => setMsg(`Impossible de parler sur ${speakerName}.`))
            .finally(() => setBusy(null));
    };

    return (
        <section className="wx-tile wx-brief" aria-label="Briefing du matin">
            <span className="wx-tile-head">
                <strong>Briefing du matin</strong>
                <button type="button" className={`wx-switch ${b.enabled ? 'on' : ''}`} role="switch" aria-checked={b.enabled}
                    aria-label="Briefing du matin" onClick={() => save({ enabled: !b.enabled })}><i /></button>
            </span>
            <span className="muted">
                {b.enabled
                    ? `${daysText(b.days)} à ${b.time} sur ${speakerName}${b.useAlarm ? ', ou 5 min après l’alarme du téléphone quand HA Companion la donne' : ''}.`
                    : 'Désactivé.'}
            </span>
            <span className="wx-brief-actions">
                <button type="button" className="ghost-btn" onClick={preview} disabled={busy != null}>{busy === 'preview' ? 'Préparation…' : 'Aperçu'}</button>
                <button type="button" className="ghost-btn" onClick={play} disabled={busy != null}>{busy === 'play' ? 'Envoi…' : 'Écouter maintenant'}</button>
                <button type="button" className="ghost-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>Régler</button>
            </span>
            {msg && <span className="muted">{msg}</span>}
            {text && <p className="wx-brief-text">« {text} »</p>}
            {open && (
                <div className="wx-brief-settings">
                    <label className="wx-brief-row">
                        <span className="muted">Heure</span>
                        <input type="time" value={b.time} onChange={(e) => e.target.value && save({ time: e.target.value })} />
                    </label>
                    <div className="wx-brief-row" role="group" aria-label="Jours">
                        <span className="muted">Jours</span>
                        <span className="wx-days">
                            {DAYS.map((x) => {
                                const on = b.days.includes(x.d);
                                return (
                                    <button key={x.d} type="button" className={on ? 'active' : ''} aria-pressed={on} aria-label={x.name}
                                        onClick={() => save({ days: on ? b.days.filter((d) => d !== x.d) : [...b.days, x.d] })}>{x.label}</button>
                                );
                            })}
                        </span>
                    </div>
                    <label className="wx-brief-row">
                        <span className="muted">Enceinte</span>
                        <select value={b.speaker} onChange={(e) => save({ speaker: e.target.value })}>
                            {b.speakers.map((s) => (
                                <option key={s.id} value={s.id} disabled={!s.available}>{s.name}{s.available ? '' : ' (hors ligne)'}</option>
                            ))}
                        </select>
                    </label>
                    <label className="wx-brief-row wx-brief-check">
                        <input type="checkbox" checked={b.useAlarm} onChange={(e) => save({ useAlarm: e.target.checked })} />
                        <span>Suivre l’alarme du téléphone (HA Companion)</span>
                    </label>
                </div>
            )}
        </section>
    );
}

// ── Aurores ──

/** Réglages des alertes aurores (message Telegram, lampe qui respire en vert) : Réglages › Ce que la maison te dit. */
export function AuroraSettings() {
    const [s, setS] = useState<{ auroraAlerts: boolean; auroraLamp: boolean } | null>(null);
    useEffect(() => {
        axios.get('/api/sky/alerts').then(({ data }) => setS(data)).catch(() => {});
    }, []);
    if (!s) return null;
    const toggle = (key: 'auroraAlerts' | 'auroraLamp') => {
        const next = { ...s, [key]: !s[key] };
        setS(next);
        axios.put('/api/sky/alerts', { [key]: next[key] }).then(({ data }) => setS(data)).catch(() => setS(s));
    };
    return (
        <div className="sky-alerts" role="group" aria-label="Alertes aurores">
            <label><input type="checkbox" checked={s.auroraAlerts} onChange={() => toggle('auroraAlerts')} />Me prévenir sur Telegram</label>
            <label><input type="checkbox" checked={s.auroraLamp} onChange={() => toggle('auroraLamp')} />La lampe-signal respire en vert</label>
        </div>
    );
}
