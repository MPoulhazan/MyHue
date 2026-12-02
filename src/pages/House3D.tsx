import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { useHomeData } from '../hooks/useHome';
import { Icon } from '../components/Icon';
import { HouseScene } from '../components/house/houseScene';
import type { HouseData, LampSpot } from '../components/house/houseTypes';
import './House3D.css';

const HEIGHTS = [
    { label: 'Sol', h: 0.3 },
    { label: 'Table', h: 0.8 },
    { label: 'Haut', h: 1.5 },
    { label: 'Plafond', h: 2.3 },
];

/** Maquette 3D de l'appartement : on voit les lampes briller, on les allume d'un doigt, on les place. */
export default function House3D() {
    const home = useHomeData();
    const hostRef = useRef<HTMLDivElement>(null);
    const sceneRef = useRef<HouseScene | null>(null);
    const [data, setData] = useState<HouseData | null>(null);
    const [error, setError] = useState(false);
    const [view, setView] = useState('all');
    const [editing, setEditing] = useState(false);
    const [selected, setSelected] = useState<string | null>(null);

    useEffect(() => {
        axios.get('/api/house').then(({ data }) => setData(data)).catch(() => setError(true));
    }, []);

    // La scène vit tant que l'écran est ouvert ; elle ne se reconstruit que si le plan change vraiment
    // (chaque lampe déplacée renvoie tout l'état du serveur, plan compris)
    const layout = data?.layout;
    const layoutKey = useMemo(() => (layout ? JSON.stringify(layout) : ''), [layout]);
    const live = useRef({ view, editing, selected });
    useEffect(() => {
        live.current = { view, editing, selected };
    }, [view, editing, selected]);
    useEffect(() => {
        if (!hostRef.current || !layoutKey) return;
        const scene = new HouseScene(hostRef.current);
        sceneRef.current = scene;
        scene.setLayout(JSON.parse(layoutKey));
        scene.setView(live.current.view, false);
        scene.setEditing(live.current.editing, live.current.selected);
        return () => {
            scene.dispose();
            sceneRef.current = null;
        };
    }, [layoutKey]);

    const lamps = useMemo(() => home.lights.map((l) => ({ id: l.id, name: l.name, color: l.color, level: l.level, reachable: l.reachable })), [home.lights]);

    useEffect(() => {
        if (data) sceneRef.current?.setLamps(data.lamps, lamps);
    }, [data, lamps]);

    useEffect(() => sceneRef.current?.setView(view), [view]);
    useEffect(() => sceneRef.current?.setEditing(editing, selected), [editing, selected]);

    const place = useCallback((id: string, spot: LampSpot) => {
        setData((d) => (d ? { ...d, lamps: { ...d.lamps, [id]: spot } } : d));
        axios.put(`/api/house/lamps/${id}`, spot).then(({ data }) => setData(data)).catch(() => {});
    }, []);

    // Toucher une lampe l'allume ou l'éteint ; en édition, toucher le sol y pose la lampe choisie
    useEffect(() => {
        const scene = sceneRef.current;
        if (!scene) return;
        scene.onLampTap = (id) => {
            const l = home.lights.find((x) => x.id === id);
            if (l?.reachable) home.setLevel([id], l.level > 0 ? 0 : 70);
        };
        scene.onFloorTap = (floor, x, z) => {
            if (!selected) return;
            const h = data?.lamps[selected]?.h ?? 0.8;
            place(selected, { floor, x, z, h });
        };
        scene.onLampPick = (id) => setSelected(id);
        scene.onLampMove = (id, floor, x, z) => place(id, { floor, x, z, h: data?.lamps[id]?.h ?? 0.8 });
    }, [home, selected, data, place]);

    const remove = (id: string) => {
        setData((d) => {
            if (!d) return d;
            const rest = { ...d.lamps };
            delete rest[id];
            return { ...d, lamps: rest };
        });
        axios.delete(`/api/house/lamps/${id}`).then(({ data }) => setData(data)).catch(() => {});
    };

    const floors = data?.layout?.floors || [];
    const spot = selected ? data?.lamps[selected] : undefined;
    const onCount = home.lights.filter((l) => l.reachable && l.level > 0).length;
    const unplaced = home.lights.filter((l) => !data?.lamps[l.id]);

    return (
        <div className="home house">
            <header className="home-top">
                <div className="home-hello">
                    <h1>La maison</h1>
                    <span className="muted">
                        {editing ? 'Fais glisser une lampe, ou choisis-la dans la liste puis touche le plan' : onCount ? `${onCount} lampe${onCount > 1 ? 's' : ''} allumée${onCount > 1 ? 's' : ''} · touche une lampe pour l’allumer ou l’éteindre` : 'Tout est éteint · touche une lampe pour l’allumer'}
                    </span>
                </div>
                <div className="home-top-right">
                    {floors.length > 1 && (
                        <div className="house-seg" role="group" aria-label="Niveau">
                            <button type="button" className={view === 'all' ? 'on' : ''} onClick={() => setView('all')}>Tout</button>
                            {floors.map((f) => (
                                <button key={f.id} type="button" className={view === f.id ? 'on' : ''} onClick={() => setView(f.id)}>{f.name}</button>
                            ))}
                        </div>
                    )}
                    <button type="button" className={`ghost-btn ${editing ? 'active' : ''}`} onClick={() => { setEditing(!editing); setSelected(null); }}>
                        <Icon name={editing ? 'check' : 'drag'} size={18} strokeWidth={2} />
                        {editing ? 'Terminé' : 'Placer les lampes'}
                    </button>
                    <Link to="/lights" className="ghost-btn">Liste</Link>
                </div>
            </header>

            <div className={`house-body ${editing ? 'editing' : ''}`}>
                <div className="house-canvas" ref={hostRef}>
                    {error && <p className="house-empty">Le serveur ne répond pas.</p>}
                    {data && !data.layout && <p className="house-empty">Le plan de l’appartement n’est pas encore chargé.</p>}
                </div>

                {editing && (
                    <aside className="house-panel">
                        {selected && (
                            <div className="house-selected">
                                <strong>{home.lights.find((l) => l.id === selected)?.name}</strong>
                                <span className="muted">{spot ? 'Touche le plan pour la déplacer' : 'Touche le plan pour la poser'}</span>
                                {spot && (
                                    <>
                                        <div className="house-chips">
                                            {HEIGHTS.map((o) => (
                                                <button key={o.label} type="button" className={Math.abs(spot.h - o.h) < 0.05 ? 'on' : ''}
                                                    onClick={() => place(selected, { ...spot, h: o.h })}>{o.label}</button>
                                            ))}
                                        </div>
                                        <button type="button" className="ghost-btn danger" onClick={() => remove(selected)}>Retirer du plan</button>
                                    </>
                                )}
                            </div>
                        )}
                        {unplaced.length > 0 && <h3>À placer</h3>}
                        {unplaced.map((l) => (
                            <button key={l.id} type="button" className={`house-item ${selected === l.id ? 'on' : ''}`} onClick={() => setSelected(l.id)}>
                                <span className="dot" style={{ background: l.level > 0 ? l.color : undefined }} />{l.name}
                            </button>
                        ))}
                        <h3>Sur le plan</h3>
                        {home.lights.filter((l) => data?.lamps[l.id]).map((l) => (
                            <button key={l.id} type="button" className={`house-item ${selected === l.id ? 'on' : ''}`} onClick={() => setSelected(l.id)}>
                                <span className="dot" style={{ background: l.level > 0 ? l.color : undefined }} />{l.name}
                                <span className="muted">{floors.find((f) => f.id === data?.lamps[l.id]?.floor)?.name}</span>
                            </button>
                        ))}
                    </aside>
                )}
            </div>
        </div>
    );
}
