/**
 * Table basse : le ruban LED sous la table en effets natifs Hue (feu de cheminée, bougie, sous l'eau…).
 *
 * - « Allume la cheminée » / « éteins la cheminée », « table basse en bougie », « enlève l'effet ».
 * - Double tape sur le cube : le feu s'allume ou s'éteint (cube.js).
 * - Retour de la balade de Cooper (porte d'entrée, 16 h 30 – 19 h, moins de 5 °C dehors) : feu allumé,
 *   une fois par jour, après que le retour a allumé le reste de la maison.
 * - La veillée de Noël met aussi la table basse en vrai feu (veillee.js).
 *
 * Les effets vivent dans l'API v2 du pont (la v1 ne connaît que colorloop). Sans effet
 * (firmware trop vieux, v2 injoignable), le feu retombe sur un orange chaud fixe en v1.
 * Le circadien laisse la lampe tranquille tant qu'un effet tourne.
 */
import { hueClient, hueBaseUrl, hueV2Get, hueV2Put, ensureHueConfigured } from './hue.js';
import { bus } from './events.js';
import * as circadian from './circadian.js';
import * as journal from './journal.js';
import * as sensorRegistry from './sensorRegistry.js';
import * as away from './away.js';
import {
    pickFireplaceLight, fireOnBody, fireWarmupBody, FIRE_FADE_MS, fireOffBody, supportsFire, FALLBACK_STATE, FIRE_BRIGHTNESS,
    effectLabel, shouldLightOnReturn, fireGuardAction, appBrightness, FIRE_FULL,
} from './fireplaceLogic.js';

const WANTED = (process.env.FIREPLACE_LIGHT || '').trim();
const TZ = process.env.TZ || 'America/Toronto';
const RETURN_DELAY_MS = 8000; // le retour (away.js) rallume la maison au blanc : le feu passe après
const GUARD_MS = 4000; // ronde de la garde du feu
const GUARD_QUIET_MS = 2500; // juste après notre propre envoi, le pont n'a pas encore l'état à jour

// Garde du feu (2026-12-21) : tant qu'il brûle, il reste à 100 % (ou au niveau choisi à la main dans l'appli).
// Le cube, l'interrupteur ou une scène du salon qui le baissent ou lui ôtent l'effet : on le remet.
// Éteint (interrupteur, « éteins tout ») : on respecte, la garde s'arrête.
let guard = null; // { target, sentAt } ou null
let fireLightId = null;
const arm = (target = FIRE_FULL) => { guard = { target, sentAt: Date.now() }; };
const disarm = () => { guard = null; };

/** La lampe v1 ({ id, name, state }) et sa jumelle v2 (si le pont répond en v2). */
export async function findLight() {
    ensureHueConfigured();
    const { data } = await hueClient.get('/lights');
    const light = pickFireplaceLight(Object.entries(data).map(([id, l]) => ({ id, name: l.name, state: l.state })), WANTED);
    if (!light) throw new Error('lampe de la table basse introuvable (nomme-la « Table basse » dans Hue)');
    let v2 = null;
    try {
        v2 = (await hueV2Get('light')).data?.find((l) => l.id_v1 === `/lights/${light.id}`) || null;
    } catch { /* v2 injoignable : repli v1 */ }
    return { ...light, v2 };
}

const supports = (v2, effect) => effect === 'fire' ? supportsFire(v2) : (v2?.effects?.effect_values || []).includes(effect);

/** Le feu (ou un autre effet) brûle-t-il en ce moment ? */
export const burning = (light) => Boolean(light.v2 ? light.v2.on?.on && light.v2.effects?.status === 'fire' : light.state?.on);

/**
 * Allume la table basse dans un effet (feu par défaut).
 * @returns {{ name: string, effect: string, native: boolean }}
 */
export async function turnOn(source = 'voix', effect = 'fire', light = null) {
    light ||= await findLight();
    fireLightId = light.id;
    circadian.markManual([light.id]);
    if (light.v2 && supports(light.v2, effect)) {
        if (effect === 'fire') {
            // Éteinte, la lampe repartirait à sa dernière intensité (souvent 70-100 %) avant de descendre :
            // on monte d'abord en fondu jusqu'au niveau du feu, puis l'effet prend le relais.
            if (!light.v2.on?.on) {
                await hueV2Put('light', light.v2.id, fireWarmupBody());
                await new Promise((r) => setTimeout(r, FIRE_FADE_MS + 100));
            }
            await hueV2Put('light', light.v2.id, fireOnBody(light.v2));
            arm();
        } else {
            disarm();
            await hueV2Put('light', light.v2.id, { on: { on: true }, dimming: { brightness: FIRE_BRIGHTNESS }, effects: { effect } });
        }
        journal.log({ kind: 'fireplace', title: `Table basse : ${effectLabel(effect)}`, data: { source, light: light.name } });
        return { name: light.name, effect, native: true };
    }
    if (effect !== 'fire') throw new Error(`la table basse ne connaît pas l’effet ${effectLabel(effect)}`);
    await hueClient.put(`/lights/${light.id}/state`, FALLBACK_STATE);
    journal.log({ kind: 'fireplace', title: 'Table basse : orange chaud (sans effet)', data: { source, light: light.name } });
    return { name: light.name, effect, native: false };
}

/** Effet coupé, lampe allumée (« enlève l'effet ») : le circadien la reprend. */
export async function clearEffect(light = null) {
    light ||= await findLight();
    disarm();
    if (light.v2) await hueV2Put('light', light.v2.id, { effects: { effect: 'no_effect' } });
    circadian.unmarkManual([light.id]);
    return { name: light.name };
}

export async function turnOff(source = 'voix', light = null) {
    light ||= await findLight();
    disarm();
    if (light.v2) await hueV2Put('light', light.v2.id, fireOffBody());
    else await hueClient.put(`/lights/${light.id}/state`, { on: false });
    circadian.unmarkManual([light.id]);
    journal.log({ kind: 'fireplace', title: 'Cheminée éteinte', data: { source, light: light.name } });
    return { name: light.name };
}

/** Écran Lumières : quelle lampe fait le feu, et brûle-t-il ? */
export async function status() {
    const light = await findLight();
    return { lightId: light.id, name: light.name, burning: burning(light), native: Boolean(light.v2 && supportsFire(light.v2)) };
}

/** Cube : double tape = feu allumé ou éteint. */
export async function toggle(source = 'cube') {
    const light = await findLight();
    if (burning(light)) {
        await turnOff(source, light);
        return false;
    }
    await turnOn(source, 'fire', light);
    return true;
}

/** @param command 'on' | 'off' | { effect } */
export async function voiceAnswer(command) {
    if (command === 'off') {
        await turnOff('voix');
        return 'Cheminée éteinte.';
    }
    if (command === 'on') {
        const { native } = await turnOn('voix');
        return native ? 'Le feu crépite sous la table basse.' : 'Cheminée allumée, en orange chaud (l’effet feu n’est pas dispo sur cette lampe).';
    }
    if (command?.effect === 'no_effect') {
        await clearEffect();
        return 'Effet enlevé, la table basse reste allumée.';
    }
    await turnOn('voix', command.effect);
    return `Table basse en ${effectLabel(command.effect)}.`;
}

/** L'id v1 de la table basse quand le feu brûle (le cube la laisse de côté), sinon null. */
export const guardedLightId = () => (guard ? fireLightId : null);

/**
 * Proxy /api/hue (l'appli) : un réglage de luminosité fait à la main sur la table basse devient
 * le niveau gardé ; l'éteindre à la main arrête la garde.
 */
export function noteHueCommand(url, body) {
    const m = /^\/lights\/(\d+)\/state/.exec(url || '');
    if (!guard || !m || m[1] !== fireLightId) return;
    if (body?.on === false) return disarm();
    const bri = appBrightness(body);
    if (bri != null) guard = { target: bri, sentAt: Date.now() };
}

/** Une ronde : remet le feu s'il a été baissé ou a perdu l'effet. */
export async function holdFire() {
    if (!guard || Date.now() - guard.sentAt < GUARD_QUIET_MS) return;
    const light = await findLight();
    fireLightId = light.id;
    if (!guard) return;
    if (!light.v2 || !supportsFire(light.v2)) return disarm();
    const action = fireGuardAction(light.v2, guard.target);
    if (action === 'off') return disarm();
    if (action !== 'restore') return;
    guard.sentAt = Date.now();
    // Pas de dynamics : une transition coupe l'effet sur la bande (bug du 2026-12-04)
    await hueV2Put('light', light.v2.id, fireOnBody(light.v2, guard.target));
    circadian.markManual([light.id]);
}

// --- Retour de la balade de Cooper ---

let prevDoorAt = null;
let doneDay = null;

const localNow = (ts = Date.now()) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('fr-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(ts)).map((p) => [p.type, p.value]));
    return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
};

async function onEntranceOpen(wasEmpty) {
    const now = Date.now();
    const { day, minutes } = localNow(now);
    const before = prevDoorAt;
    prevDoorAt = now;
    let outdoorTemp = null;
    try {
        outdoorTemp = await (await import('./outdoor.js')).currentOutdoorTemp();
    } catch { /* météo injoignable : pas de feu automatique */ }
    if (!shouldLightOnReturn({ minutes, outdoorTemp, wasEmpty, prevDoorAt: before, now, doneToday: doneDay === day })) return;
    doneDay = day;
    setTimeout(() => {
        turnOn(`retour de balade (${Math.round(outdoorTemp)} °C dehors)`).catch((e) => console.warn('🔥 Feu du retour:', e.message));
    }, RETURN_DELAY_MS).unref?.();
}

export const start = () => {
    if (!hueBaseUrl) return;
    // Avant away.js, qui repasse la maison à « là » dès l'ouverture : on veut savoir si elle était vide
    bus.prependListener('sensor', ({ sensor, prop, value }) => {
        if (prop !== 'isOpen' || value !== true || sensor.type !== 'door' || !sensorRegistry.isEntrance(sensor.name)) return;
        onEntranceOpen(away.getView().phase !== 'home').catch((e) => console.warn('🔥 Retour de balade:', e.message));
    });
    // Feu déjà allumé au démarrage (redéploiement) : la garde reprend à 100 %
    findLight().then((l) => { fireLightId = l.id; if (burning(l) && l.v2) arm(); }).catch(() => {});
    setInterval(() => holdFire().catch((e) => console.warn('🔥 Garde du feu:', e.message)), GUARD_MS).unref?.();
    console.log('🔥 Table basse : cheminée prête');
};
