/**
 * Interrupteur mural sans fil Aqara à deux touches (WXKG02LM, lumi.remote.b286acn01) :
 * pour l'instant, chaque touche (gauche, droite ou les deux) allume la lampe de la buanderie
 * (ampoule « Entrée ») et l'éteint au prochain appui. Double appui et appui long : rien.
 */
import * as zigbeeService from './zigbeeService.js';
import * as entranceLight from './entranceLight.js';

export const SWITCH_MODELS = /WXKG02LM|b286acn01|WXKG07LM|b286acn02/i;
const DEBOUNCE_MS = 800; // les deux touches pressées ensemble peuvent arriver en deux messages

/** Action zigbee2mqtt → 'toggle' ou null. */
export const actionFor = (action) => (/^single(_|$)/.test(String(action || '')) ? 'toggle' : null);

let lastAt = 0;

const isSwitch = (name) => SWITCH_MODELS.test(zigbeeService.getDevice(name)?.model || '');

export const start = () => {
    zigbeeService.emitter.on('action', ({ friendlyName, msg }) => {
        if (!isSwitch(friendlyName) || actionFor(msg.action) !== 'toggle') return;
        const now = Date.now();
        if (now - lastAt < DEBOUNCE_MS) return;
        lastAt = now;
        entranceLight.toggleByHand('interrupteur').catch((err) => console.warn('[Interrupteur] buanderie :', err.message));
    });
    console.log('🔘 Interrupteur mural : touches → lampe de la buanderie');
};
