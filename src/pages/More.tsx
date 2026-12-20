import { Link } from 'react-router-dom';
import { useHomeData, isRoomThermo } from '../hooks/useHome';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { fmt } from '../components/home/cards';
import { cameraPoll } from '../components/home/widgets/polls';
import { cameraState } from '../components/camera/cameraState';
import './More.css';

// ── Téléphone, onglet « Plus » : tout ce qui n'a pas d'onglet ────────────────

interface Entry { to: string; label: string; icon: IconName; sub?: string }

export function More() {
    const home = useHomeData();
    const room = home.sensors.find(isRoomThermo);
    const t = home.thermostat;
    const target = t?.enabled && t.target != null ? t.target : home.heating?.power ? home.heating.temperature : null;
    const heat = `${fmt(room?.props.temperature)}°${target != null ? ` → ${String(target).replace('.', ',')}°` : ' · arrêté'}`;

    const camera = cameraPoll.use();
    const big: Entry[] = [
        { to: '/climate', label: 'Chauffage', icon: 'thermo', sub: heat },
        { to: '/journee', label: 'Ma journée', icon: 'user', sub: 'agenda, trajets' },
        { to: '/nos-sorties', label: 'Sorties', icon: 'heart', sub: 'idées, ce soir à deux' },
        { to: '/maison', label: 'Maison 3D', icon: 'home', sub: 'les lampes en plan' },
        ...(camera?.enabled ? [{ to: '/camera', label: 'Caméra', icon: 'camera' as const, sub: cameraState(camera).pill }] : []),
    ];
    const list: Entry[] = [
        { to: '/settings/cooper', label: 'Cooper', icon: 'bowl', sub: 'repas, appel vidéo' },
        { to: '/sensors', label: 'Capteurs', icon: 'wifi', sub: String(home.sensors.length) },
        { to: '/speakers', label: 'Enceintes', icon: 'cast' },
        { to: '/rules', label: 'Automatisations', icon: 'rules' },
        { to: '/settings/widgets', label: 'Cartes de l’accueil', icon: 'grid' },
        { to: '/settings', label: 'Réglages', icon: 'settings' },
    ];

    return (
        <div className="home more-page">
            <h1>Plus</h1>
            <div className="more-big">
                {big.map((e) => (
                    <Link key={e.to} to={e.to} className="more-tile">
                        <Icon name={e.icon} size={26} strokeWidth={2} />
                        <span><strong>{e.label}</strong><span className="muted">{e.sub}</span></span>
                    </Link>
                ))}
            </div>
            <nav className="more-list" aria-label="Autres écrans">
                {list.map((e) => (
                    <Link key={e.to} to={e.to}>
                        <Icon name={e.icon} size={22} strokeWidth={2} />
                        <span className="more-label">{e.label}</span>
                        {e.sub && <span className="muted">{e.sub}</span>}
                        <Icon name="chevron" size={16} strokeWidth={2.2} />
                    </Link>
                ))}
            </nav>
        </div>
    );
}
