/**
 * Ambiance Noël des lampes, en décembre seulement (bouton dans Lumières, carte Veillée, voix).
 *
 * Feu de bois sur la table basse, guirlande rouge-or-vert sur le ruban du canapé, Hue Play qui
 * échangent rouge et vert, or bougie sur les autres lampes, étagère vert sapin, plafonnier éteint,
 * cuisine en blanc très chaud, bar en sucre d'orge. Une lampe au hasard scintille en or de temps en temps.
 *
 * Fin : bouton ou voix (les lampes reviennent comme avant), ou une teinte, une scène, « Je pars »,
 * « Dodo », la veillée (on laisse alors la main sans rien remettre). Si toutes les lampes sont
 * éteintes à l'interrupteur, l'ambiance s'arrête d'elle-même.
 * Le 1er janvier, le bouton disparaît ; il revient le 1er décembre.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { dataFile } from './dataDir.js';
import * as journal from './journal.js';
import * as circadian from './circadian.js';
import * as fireplace from './fireplace.js';
import { bus } from './events.js';
import { hueClient, hueBaseUrl, ensureHueConfigured, restoreLight } from './hue.js';
import { christmasSeason } from './seasonLogic.js';
import {
    christmasLightsAvailable, christmasPlan, startStates, tickStates, animatedIds, TICK_MS,
} from './christmasLightsLogic.js';

const FILE = dataFile('christmas-lights.json');
const TZ = process.env.TZ || 'America/Toronto';
const ALL_OFF_CHECK_EVERY = 30; // tours : une minute

/** active : { startedAt, source, plan, before: { id: état }, fireBefore: bool|null } */
let current = null;
try {
    if (existsSync(FILE)) current = JSON.parse(readFileSync(FILE, 'utf8')).active || null;
} catch (err) {
    console.error('❌ christmas-lights.json illisible:', err.message);
}
const save = () => {
    try {
        writeFileSync(FILE, JSON.stringify({ active: current }, null, 2), 'utf8');
    } catch (err) {
        console.error('❌ Sauvegarde de l’ambiance Noël impossible:', err.message);
    }
};

let timer = null;
let n = 0;
const candyLast = new Map(); // id → dernier état envoyé au bar

export function getStatus(now = Date.now()) {
    return {
        available: christmasLightsAvailable(christmasSeason(now, TZ)),
        active: Boolean(current),
        startedAt: current?.startedAt ?? null,
    };
}

const put = (id, state) => hueClient.put(`/lights/${id}/state`, state).catch((e) => console.warn(`noël: lampe ${id}: ${e.message}`));

/** Lampes joignables avec leur pièce et leur état complet. */
async function readLights() {
    ensureHueConfigured();
    const [{ data: lights }, { data: groups }] = await Promise.all([hueClient.get('/lights'), hueClient.get('/groups')]);
    const roomOf = {};
    for (const g of Object.values(groups)) if (g.type === 'Room') for (const id of g.lights || []) roomOf[id] = g.name;
    return Object.entries(lights)
        .filter(([, l]) => l.state?.reachable !== false)
        .map(([id, l]) => ({
            id,
            name: l.name,
            room: roomOf[id] || '',
            color: l.state?.xy !== undefined || l.state?.hue !== undefined,
            ct: l.state?.ct !== undefined,
            state: l.state,
        }));
}

/** Le bar est-il pris par une alerte (couleur ou clignotement qui n'est pas le nôtre) ? */
function candyBusy(state, last) {
    if (!state || state.alert && state.alert !== 'none') return true;
    if (!last) return false;
    if (last.xy) return !state.xy || Math.abs(state.xy[0] - last.xy[0]) > 0.03 || Math.abs(state.xy[1] - last.xy[1]) > 0.03;
    if (last.ct) return state.colormode !== 'ct' || Math.abs((state.ct || 0) - last.ct) > 20;
    return false;
}

async function tick() {
    if (!current) return;
    const plan = current.plan;
    n++;
    const { sends, sparkle } = tickStates(plan, n);
    for (const [id, raw] of sends) {
        const bri = current.bri?.[id];
        const state = bri != null && raw.bri != null ? { ...raw, bri } : raw;
        if (plan.candy.includes(id)) {
            // Lampe-signal (poubelles, Cooper, courrier…) : on ne la reprend que si elle a gardé notre couleur
            const { data } = await hueClient.get(`/lights/${id}`).catch(() => ({ data: null }));
            if (!data?.state?.on || candyBusy(data.state, candyLast.get(id))) continue;
            candyLast.set(id, state);
        }
        put(id, state);
    }
    if (sparkle) {
        setTimeout(() => {
            const bri = current?.bri?.[sparkle.id];
            if (current) put(sparkle.id, bri != null ? { ...sparkle.back, bri } : sparkle.back);
        }, 1200).unref?.();
    }
    if (n % ALL_OFF_CHECK_EVERY === 0) {
        try {
            const { data: lights } = await hueClient.get('/lights');
            const ids = [...animatedIds(plan), plan.fire].filter(Boolean);
            if (ids.length && ids.every((id) => !lights[id]?.state?.on)) await release('tout éteint');
        } catch { /* pont injoignable : prochain tour */ }
    }
}

function run() {
    clearInterval(timer);
    if (!current) return;
    n = 0;
    timer = setInterval(() => tick().catch((e) => console.warn('noël:', e.message)), TICK_MS);
    timer.unref?.();
}

export async function start(source = 'écran', now = Date.now()) {
    if (current) return getStatus(now);
    if (!christmasLightsAvailable(christmasSeason(now, TZ))) throw new Error('L’ambiance Noël revient en décembre');
    if (!hueBaseUrl) throw new Error('Pont Hue non configuré');

    // La veillée a déjà ses propres lampes : on la termine d'abord
    try {
        const veillee = await import('./veillee.js');
        if (veillee.getStatus(now).active) await veillee.stop('ambiance Noël');
    } catch { /* pas de veillée : rien à faire */ }

    const lights = await readLights();
    let fire = null;
    try {
        fire = await fireplace.findLight();
    } catch { /* pas de table basse : pas de feu */ }
    const plan = christmasPlan(lights, fire?.id ?? null);
    const touched = [...animatedIds(plan), ...plan.off];
    const before = {};
    for (const l of lights) if (touched.includes(l.id)) before[l.id] = l.state;

    current = { startedAt: now, source, plan, before, fireBefore: fire ? fireplace.burning(fire) : null };
    save();
    circadian.markManual(touched);
    for (const [id, state] of startStates(plan)) {
        if (plan.candy.includes(id)) candyLast.set(id, { xy: state.xy });
        await put(id, state);
    }
    if (plan.fire && !current.fireBefore) await fireplace.turnOn('ambiance Noël', 'fire', fire).catch((e) => console.warn(`noël: feu: ${e.message}`));
    run();
    journal.log({ kind: 'system', title: 'Ambiance Noël allumée', data: { source, lights: touched.length + (plan.fire ? 1 : 0) } });
    return getStatus(now);
}

/** La veillée ou le matin du 25 prennent les lampes : on s'efface sans rien remettre. */
export const yieldTo = (reason) => release(reason);

/** Arrêt sans rien remettre : une teinte, une scène, « Je pars » ou la veillée a déjà repris les lampes. */
async function release(reason) {
    if (!current) return;
    const was = current;
    current = null;
    save();
    clearInterval(timer);
    candyLast.clear();
    circadian.unmarkManual([...animatedIds(was.plan), ...was.plan.off]);
    journal.log({ kind: 'system', title: 'Ambiance Noël terminée', data: { reason } });
}

/** Arrêt à la demande : les lampes reviennent comme avant, le feu s'éteint s'il ne brûlait pas avant. */
export async function stop(source = 'écran') {
    if (!current) return getStatus();
    const was = current;
    current = null;
    save();
    clearInterval(timer);
    candyLast.clear();
    for (const [id, before] of Object.entries(was.before || {})) await restoreLight(id, before).catch(() => {});
    if (was.plan.fire && was.fireBefore === false) await fireplace.turnOff('ambiance Noël').catch(() => {});
    circadian.unmarkManual([...animatedIds(was.plan), ...was.plan.off]);
    journal.log({ kind: 'system', title: 'Ambiance Noël terminée', data: { source, minutes: Math.round((Date.now() - was.startedAt) / 60_000) } });
    return getStatus();
}

/**
 * Proxy /api/hue (l'appli) : une scène ou un réglage de pièce entière reprend la main ;
 * une seule lampe réglée à la main sort de l'animation, les autres continuent.
 */
export function noteHueCommand(url, body) {
    if (!current || !body) return;
    if (/^\/groups\/\d+\/action/.test(url || '')) {
        if ('scene' in body || 'xy' in body || 'ct' in body || 'hue' in body || body.on === false) release('scène ou pièce réglée dans l’appli').catch(() => {});
        return;
    }
    const m = /^\/lights\/(\d+)\/state/.exec(url || '');
    if (!m) return;
    const id = m[1];
    const plan = current.plan;
    if (!['xy', 'ct', 'hue', 'sat', 'bri'].some((k) => k in body)) return;
    if (!['xy', 'ct', 'hue', 'sat'].some((k) => k in body)) {
        // Intensité seule (curseur) : la lampe garde l'ambiance, à ce niveau
        current.bri = { ...(current.bri || {}), [id]: body.bri };
        save();
        return;
    }
    for (const key of ['garland', 'swap', 'gold', 'green', 'candy']) plan[key] = plan[key].filter((x) => x !== id);
    save();
}

/** Réponse à la voix. */
export async function voiceAnswer(command) {
    if (command === 'stop') {
        if (!current) return 'L’ambiance Noël n’est pas allumée.';
        await stop('voix');
        return 'Ambiance Noël éteinte, les lampes reviennent comme avant.';
    }
    if (!getStatus().available) return 'L’ambiance Noël revient en décembre.';
    if (current) return 'L’ambiance Noël est déjà allumée.';
    await start('voix');
    return 'Ho ho ho ! Le feu crépite, la guirlande tourne, joyeux Noël.';
}

// Une teinte, Dodo ou Je pars : ils ont repris les lampes, on s'efface sans rien remettre
bus.on('moment', ({ id } = {}) => {
    if (current) release(`moment ${id}`).catch(() => {});
});

// Après un redémarrage : l'ambiance continue si on est encore en décembre
if (current) {
    if (!getStatus().available) setTimeout(() => release('fin de décembre').catch(() => {}), 5000);
    else run();
}

// Le 1er janvier à minuit, l'ambiance oubliée s'efface d'elle-même
setInterval(() => {
    if (current && !getStatus().available) release('fin de décembre').catch(() => {});
}, 3600_000).unref?.();

