import { AuroraSettings } from '../components/sky/SkyBanner';
import { BriefingTile, DigestTile, SignalTile } from '../components/weather/HouseTalkTiles';
import './Dashboard.css';
import './Settings.css';
import '../components/sky/Sky.css';

/** Réglages › Ce que la maison te dit : briefing, résumé de la semaine, lampe qui prévient, aurores. */
export function HouseTalkSettings() {
    return (
        <div className="home">
            <header className="home-top">
                <div className="home-hello"><h1>Ce que la maison te dit</h1></div>
            </header>
            <div className="talk-grid">
                <BriefingTile />
                <DigestTile />
                <SignalTile />
                <section className="wx-tile" aria-label="Aurores boréales">
                    <span className="wx-tile-head"><strong>Aurores boréales</strong><span className="muted">quand le Kp atteint 6 à Montréal</span></span>
                    <AuroraSettings />
                </section>
            </div>
        </div>
    );
}
