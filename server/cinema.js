/**
 * Mode cinéma : le soir, quand quelque chose joue sur le projecteur (Netflix, YouTube, un cast…),
 * les lampes allumées du salon et de la salle à manger passent à 20 % et l'étagère s'éteint.
 * Quand le projecteur s'arrête (1 min sans appli), tout revient comme avant.
 *
 * « Sors du mode cinéma » (voix ou carte de l'accueil) remet la lumière tout de suite, projecteur
 * allumé : le mode ne revient pas avant la séance suivante (projecteur arrêté puis relancé).
 *
 * Seule la luminosité change : un effet en cours (feu de la table basse) continue, plus bas.
 * La veillée, qui met la bûche sur le projecteur, ne déclenche pas le cinéma.
 * Désactivable avec CINEMA_ENABLED=false.
 */
import * as castService from './castService.js';
import * as circadian from './circadian.js';
import * as journal from './journal.js';
import * as veillee from './veillee.js';
import { hueClient, hueBaseUrl } from './hue.js';
import { cinemaPlan, isEvening, CINEMA_BRI } from './fireplaceLogic.js';

const TV = (process.env.CINEMA_TV || process.env.VEILLEE_TV || 'Projecteur').trim();
const ENABLED = process.env.CINEMA_ENABLED !== 'false';
const TZ = process.env.TZ || 'America/Toronto';
const POLL_MS = 20_000;
const IDLE_POLLS_TO_STOP = 3; // ~1 min sans appli : le film est fini (pas une simple coupure)

let active = null; // { since, app, dimmed: { id: bri }, off: [ids] }
let idlePolls = 0;
let dismissed = false; // sorti à la main : pas de nouveau cinéma tant que le projecteur joue
let busy = false;

const localMinutes = () => {
    const [h, m] = new Date().toLocaleTimeString('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number);
    return h * 60 + m;
};

async function dark() {
    try {
        const { elevation } = await circadian.getStatus();
        return Number.isFinite(elevation) ? elevation < 0 : false;
    } catch {
        return false;
    }
}

async function enter(app) {
    const lights = await veillee.fireLights();
    const plan = cinemaPlan(lights.map((l) => ({ id: l.id, name: l.name, on: Boolean(l.state?.on), dimmable: 'bri' in (l.state || {}) })));
    const byId = Object.fromEntries(lights.map((l) => [l.id, l.state]));
    const dimmed = Object.fromEntries(plan.dim.map((id) => [id, byId[id].bri]));
    await Promise.all([
        ...plan.dim.map((id) => hueClient.put(`/lights/${id}/state`, { bri: CINEMA_BRI, transitiontime: 20 }).catch(() => {})),
        ...plan.off.map((id) => hueClient.put(`/lights/${id}/state`, { on: false, transitiontime: 20 }).catch(() => {})),
    ]);
    active = { since: Date.now(), app, dimmed, off: plan.off };
    journal.log({ kind: 'system', title: `Mode cinéma (${app || 'projecteur'}) : lumières à 20 %`, data: { dimmed: plan.dim.length, off: plan.off.length } });
}

async function leave(source = null) {
    const was = active;
    if (!was) return;
    active = null;
    const { data: lights } = await hueClient.get('/lights');
    await Promise.all([
        // Une lampe éteinte entre-temps reste éteinte ; une lampe qu'on a re-réglée garde son réglage
        ...Object.entries(was.dimmed).filter(([id]) => lights[id]?.state?.on && lights[id].state.bri === CINEMA_BRI)
            .map(([id, bri]) => hueClient.put(`/lights/${id}/state`, { bri, transitiontime: 30 }).catch(() => {})),
        ...was.off.map((id) => hueClient.put(`/lights/${id}/state`, { on: true }).catch(() => {})),
    ]);
    journal.log({ kind: 'system', title: source ? `Fin du mode cinéma (${source}) : lumières rétablies` : 'Fin du mode cinéma : lumières rétablies', data: { minutes: Math.round((Date.now() - was.since) / 60_000), source } });
}

/** Sortie à la main, projecteur allumé : la lumière revient et le mode ne se relance pas. */
export async function exit(source = 'écran') {
    if (!active) return getStatus();
    dismissed = true;
    idlePolls = 0;
    await leave(source);
    return getStatus();
}

export async function voiceAnswer() {
    if (!active) return 'Le mode cinéma n’est pas actif.';
    await exit('voix');
    return 'Lumière normale, le projecteur reste allumé.';
}

// Le projecteur s'est arrêté : la prochaine séance retrouvera le mode cinéma
function stopped() {
    idlePolls = 0;
    dismissed = false;
}

async function tick() {
    if (busy) return;
    busy = true;
    try {
        const tv = castService.findDevice(TV);
        if (!tv?.online) {
            if ((active || dismissed) && ++idlePolls >= IDLE_POLLS_TO_STOP) {
                await leave();
                stopped();
            }
            return;
        }
        let apps;
        try {
            apps = await castService.getApps(tv.id);
        } catch {
            return; // projecteur momentanément muet : on ne conclut rien
        }
        if (apps.length) {
            idlePolls = 0;
            if (!active && !dismissed && !veillee.getStatus().active && isEvening(localMinutes(), await dark())) await enter(apps[0].name || null);
        } else if ((active || dismissed) && ++idlePolls >= IDLE_POLLS_TO_STOP) {
            await leave();
            stopped();
        }
    } catch (err) {
        console.warn('🎬 Cinéma:', err.message);
    } finally {
        busy = false;
    }
}

export const getStatus = () => ({ enabled: ENABLED, active: Boolean(active), dismissed, since: active?.since ?? null, app: active?.app ?? null });

export const start = () => {
    if (!ENABLED || !hueBaseUrl) return;
    setInterval(tick, POLL_MS).unref?.();
    console.log(`🎬 Mode cinéma : surveille ${TV}`);
};
