/**
 * Cheminée de la table basse : le ruban LED sous la table en effet natif Hue « Feu de cheminée ».
 *
 * L'effet vit dans l'API v2 du pont (la v1 ne connaît que colorloop). Sans l'effet
 * (firmware trop vieux, v2 injoignable), on retombe sur un orange chaud fixe en v1.
 * Le circadien laisse la lampe tranquille tant que le feu brûle.
 */
import { hueClient, hueV2Get, hueV2Put, ensureHueConfigured } from './hue.js';
import * as circadian from './circadian.js';
import * as journal from './journal.js';
import { pickFireplaceLight, fireOnBody, fireOffBody, supportsFire, FALLBACK_STATE } from './fireplaceLogic.js';

const WANTED = (process.env.FIREPLACE_LIGHT || '').trim();

/** La lampe v1 ({ id, name }) et sa jumelle v2 (si le pont répond en v2). */
async function findLight() {
    ensureHueConfigured();
    const { data } = await hueClient.get('/lights');
    const light = pickFireplaceLight(Object.entries(data).map(([id, l]) => ({ id, name: l.name })), WANTED);
    if (!light) throw new Error('lampe de la table basse introuvable (nomme-la « Table basse » dans Hue)');
    let v2 = null;
    try {
        v2 = (await hueV2Get('light')).data?.find((l) => l.id_v1 === `/lights/${light.id}`) || null;
    } catch { /* v2 injoignable : repli v1 */ }
    return { ...light, v2 };
}

/** @returns {{ name: string, native: boolean }} */
export async function turnOn(source = 'voix') {
    const light = await findLight();
    circadian.markManual([light.id]);
    let native = false;
    if (light.v2 && supportsFire(light.v2)) {
        await hueV2Put('light', light.v2.id, fireOnBody());
        native = true;
    } else {
        await hueClient.put(`/lights/${light.id}/state`, FALLBACK_STATE);
    }
    journal.log({ kind: 'fireplace', title: 'Cheminée allumée', data: { source, light: light.name, native } });
    return { name: light.name, native };
}

export async function turnOff(source = 'voix') {
    const light = await findLight();
    if (light.v2) await hueV2Put('light', light.v2.id, fireOffBody());
    else await hueClient.put(`/lights/${light.id}/state`, { on: false });
    circadian.unmarkManual([light.id]);
    journal.log({ kind: 'fireplace', title: 'Cheminée éteinte', data: { source, light: light.name } });
    return { name: light.name };
}

export async function voiceAnswer(command) {
    if (command === 'off') {
        await turnOff('voix');
        return 'Cheminée éteinte.';
    }
    const { native } = await turnOn('voix');
    return native ? 'Le feu crépite sous la table basse.' : 'Cheminée allumée, en orange chaud (l’effet feu n’est pas dispo sur cette lampe).';
}
