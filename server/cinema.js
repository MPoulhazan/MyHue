/**
 * Mode cinéma : le soir, quand le projecteur est allumé (Netflix, YouTube, IPTV, un cast…),
 * les lampes allumées du salon et de la salle à manger passent à 20 % et l'étagère s'éteint.
 * Quand le projecteur s'éteint (1 min en veille ou hors réseau), tout revient comme avant,
 * sauf dans une pièce éteinte à la main entre-temps : elle reste éteinte.
 *
 * L'IPTV n'est pas une appli Cast : le projecteur ne la déclare pas. C'est donc l'écran allumé
 * (isStandBy faux dans le statut Cast) qui fait la séance, pas l'appli (2026-12-15 : passé de
 * YouTube à l'IPTV, la lumière était revenue). Joignable ne suffit pas : en veille le projecteur
 * reste sur le réseau (2026-12-16, cinéma lancé maison vide). Maison vide : jamais de séance.
 *
 * Aussi sur demande : scène Hue « Cinéma » du salon (« Hey Google, active Cinéma »), voix MyHue
 * (« mets le mode cinéma »). MyHue repère le rappel de la scène et applique le vrai plan à partir
 * de l'état d'avant la scène. Lancé ainsi sans projecteur, le mode tient jusqu'à ce qu'on rallume
 * ou éteigne le salon, ou qu'on en sorte ; avec le projecteur, jusqu'à son extinction.
 *
 * « Sors du mode cinéma » (voix ou carte de l'accueil) remet la lumière tout de suite, projecteur
 * allumé : le mode ne revient pas avant la séance suivante (projecteur éteint puis rallumé).
 *
 * Seule la luminosité change : un effet en cours (feu de la table basse) continue, plus bas.
 * La veillée, qui met la bûche sur le projecteur, ne déclenche pas le cinéma.
 * Désactivable avec CINEMA_ENABLED=false.
 */
import * as castService from './castService.js';
import * as circadian from './circadian.js';
import * as journal from './journal.js';
import * as veillee from './veillee.js';
import * as away from './away.js';
import { hueClient, hueBaseUrl, hueV2Get } from './hue.js';
import { cinemaPlan, isEvening, CINEMA_BRI, cinemaSceneMarks, cinemaSceneRecalled, cinemaStillApplied, cinemaRestore } from './fireplaceLogic.js';

const TV = (process.env.CINEMA_TV || process.env.VEILLEE_TV || 'Projecteur').trim();
const ENABLED = process.env.CINEMA_ENABLED !== 'false';
const TZ = process.env.TZ || 'America/Toronto';
const POLL_MS = 20_000;
const SCENE_POLL_MS = 4_000; // la scène de Google Home doit être corrigée vite
const ARRIVAL_GRACE_MS = 3 * 60_000; // lumières rallumées par le retour : pas une sortie du cinéma
const IDLE_POLLS_TO_STOP = 3; // ~1 min hors réseau : le projecteur est éteint (pas une simple coupure)

let active = null; // { since, app, manual, sawProjector, dimmed: { id: bri }, off: [ids], rooms: { id: pièce } }
let idlePolls = 0;
let dismissed = false; // sorti à la main : pas de nouveau cinéma tant que le projecteur est allumé
let busy = false;
let sceneMarks = null; // dernier relevé des scènes « Cinéma »
let snapshot = null; // lampes du salon au relevé précédent : l'état d'avant la scène
let projectorOn = false; // écran allumé (pas seulement joignable) au dernier passage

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

const colorOf = (s = {}) => {
    if (s.colormode === 'ct' && s.ct) return { ct: s.ct };
    if (s.colormode === 'hs' && s.hue != null) return { hue: s.hue, sat: s.sat };
    if (s.xy) return { xy: s.xy };
    return {};
};

/**
 * @param app nom affiché
 * @param opts.before lampes d'avant une scène (sinon l'état actuel)
 */
async function enter(app, { before = null, manual = false, projector = false } = {}) {
    const lights = before || await veillee.fireLights();
    const plan = cinemaPlan(lights.map((l) => ({ id: l.id, name: l.name, on: Boolean(l.state?.on), dimmable: 'bri' in (l.state || {}) })));
    const byId = Object.fromEntries(lights.map((l) => [l.id, l.state]));
    const dimmed = Object.fromEntries(plan.dim.map((id) => [id, byId[id].bri]));
    // Après une scène : les couleurs d'avant reviennent, et ce qu'elle a allumé se rééteint
    const keepOff = before ? lights.filter((l) => !l.state?.on).map((l) => l.id) : [];
    await Promise.all([
        ...plan.dim.map((id) => hueClient.put(`/lights/${id}/state`, { on: true, bri: CINEMA_BRI, ...(before ? colorOf(byId[id]) : {}), transitiontime: 20 }).catch(() => {})),
        ...[...plan.off, ...keepOff].map((id) => hueClient.put(`/lights/${id}/state`, { on: false, transitiontime: 20 }).catch(() => {})),
    ]);
    active = { since: Date.now(), app, manual, sawProjector: projector, dimmed, off: plan.off, rooms: Object.fromEntries(lights.map((l) => [l.id, l.room])) };
    idlePolls = 0;
    journal.log({ kind: 'system', title: `Mode cinéma (${app || 'projecteur'}) : lumières à 20 %`, data: { dimmed: plan.dim.length, off: plan.off.length, manual } });
}

async function leave(source = null) {
    const was = active;
    if (!was) return;
    active = null;
    const { data: lights } = await hueClient.get('/lights');
    const back = cinemaRestore(was, lights, { asked: Boolean(source) });
    const none = !back.on.length && !Object.keys(back.bri).length;
    await Promise.all([
        ...Object.entries(back.bri).map(([id, bri]) => hueClient.put(`/lights/${id}/state`, { bri, transitiontime: 30 }).catch(() => {})),
        ...back.on.map((id) => hueClient.put(`/lights/${id}/state`, { on: true }).catch(() => {})),
    ]);
    journal.log({ kind: 'system', title: `Fin du mode cinéma${source ? ` (${source})` : ''} : ${none ? 'lumières déjà éteintes, laissées éteintes' : 'lumières rétablies'}`, data: { minutes: Math.round((Date.now() - was.since) / 60_000), source } });
}

/** Sortie à la main, projecteur allumé : la lumière revient et le mode ne se relance pas. */
export async function exit(source = 'écran') {
    if (!active) return getStatus();
    dismissed = projectorOn;
    idlePolls = 0;
    await leave(source);
    return getStatus();
}

/** Lancé à la main (voix MyHue), à n'importe quelle heure. */
export async function startNow(source = 'voix') {
    if (active) return getStatus();
    dismissed = false;
    await enter(source, { manual: true, projector: projectorOn });
    return getStatus();
}

export async function voiceAnswer(command = 'exit') {
    if (command === 'enter') {
        if (active) return 'Le mode cinéma est déjà en place.';
        await startNow('voix');
        return 'Mode cinéma : lumière à 20 %, étagère éteinte.';
    }
    if (!active) return 'Le mode cinéma n’est pas actif.';
    await exit('voix');
    return 'Lumière normale, le projecteur reste allumé.';
}

// Le projecteur s'est éteint : la prochaine séance retrouvera le mode cinéma
function stopped() {
    idlePolls = 0;
    dismissed = false;
}

async function tick() {
    if (busy) return;
    busy = true;
    try {
        // Maison vide : pas de séance (le projecteur reste parfois sur le réseau en veille).
        // « Je pars » éteint tout : rien à rétablir ; au retour, la séance repart si le projecteur joue.
        const view = away.getView();
        if (view.phase && view.phase !== 'home') {
            if (active) journal.log({ kind: 'system', title: 'Fin du mode cinéma : maison vide', data: { minutes: Math.round((Date.now() - active.since) / 60_000) } });
            active = null;
            dismissed = false;
            idlePolls = 0;
            return;
        }
        // Le salon a été rallumé ou éteint à la main (Google Home, interrupteur) : la séance est finie
        if (active) {
            const { data: lights } = await hueClient.get('/lights');
            if (!cinemaStillApplied(active, lights)) {
                // Le retour à la maison rallume tout : ce n'est pas un « non merci » au cinéma
                const byArrival = view.arrivedAt && Date.now() - view.arrivedAt < ARRIVAL_GRACE_MS;
                journal.log({ kind: 'system', title: byArrival ? 'Mode cinéma : lumières rallumées par le retour' : 'Fin du mode cinéma : lumières changées à la main', data: { minutes: Math.round((Date.now() - active.since) / 60_000) } });
                if (!byArrival && projectorOn) dismissed = true;
                active = null;
                if (byArrival) return; // au prochain passage, la séance reprend sur les lumières du retour
            }
        }
        const tv = castService.findDevice(TV);
        let screen = null;
        if (tv?.online) {
            try {
                screen = await castService.getReceiverState(tv.id);
            } catch {
                return; // projecteur momentanément muet : on ne conclut rien
            }
        }
        // Joignable ne suffit pas : en veille, le projecteur reste sur le réseau (vu le 2026-12-16)
        projectorOn = Boolean(screen && (screen.standby !== true || screen.apps.length));
        if (!projectorOn) {
            // Lancé à la main sans projecteur : rien à attendre de lui
            const watching = active && (!active.manual || active.sawProjector);
            if ((watching || dismissed) && ++idlePolls >= IDLE_POLLS_TO_STOP) {
                if (watching) await leave();
                stopped();
            }
            return;
        }
        idlePolls = 0;
        if (active) {
            active.sawProjector = true;
            return;
        }
        // La bûche de la veillée n'est pas un film, ni ce qui reste allumé après
        if (veillee.getStatus().active) {
            dismissed = true;
            return;
        }
        if (dismissed || !isEvening(localMinutes(), await dark())) return;
        // L'appli n'est que pour le nom : l'IPTV n'en déclare pas
        await enter(screen.apps[0]?.name || null, { projector: true });
    } catch (err) {
        console.warn('🎬 Cinéma:', err.message);
    } finally {
        busy = false;
    }
}

/** Scène Hue « Cinéma » lancée (Google Home, appli Hue) : on applique le vrai mode cinéma. */
async function sceneTick() {
    if (busy) return;
    busy = true;
    try {
        const [{ data: scenes }, lights] = await Promise.all([hueV2Get('scene'), veillee.fireLights()]);
        const marks = cinemaSceneMarks(scenes);
        const recalled = cinemaSceneRecalled(sceneMarks, marks);
        sceneMarks = marks;
        const before = snapshot;
        snapshot = lights;
        if (!recalled || !before) return;
        if (active) {
            // Déjà en séance : la scène a écrasé le plan, on le remet
            const was = active;
            active = null;
            await enter(was.app, { before, manual: was.manual, projector: was.sawProjector });
            Object.assign(active, { dimmed: was.dimmed, off: was.off, since: was.since });
            return;
        }
        dismissed = false;
        await enter('Google Home', { before, manual: true, projector: projectorOn });
        snapshot = null; // le prochain relevé reprendra l'état cinéma
    } catch (err) {
        if (!/not configured/.test(err.message)) console.warn('🎬 Cinéma (scène):', err.message);
    } finally {
        busy = false;
    }
}

export const getStatus = () => ({ enabled: ENABLED, active: Boolean(active), dismissed, since: active?.since ?? null, app: active?.app ?? null, manual: Boolean(active?.manual) });

export const start = () => {
    if (!ENABLED || !hueBaseUrl) return;
    setInterval(tick, POLL_MS).unref?.();
    setInterval(sceneTick, SCENE_POLL_MS).unref?.();
    console.log(`🎬 Mode cinéma : surveille ${TV} et la scène « Cinéma »`);
};
