/**
 * Bouton « Bougie » de l'écran Lumières : l'effet natif Hue « candle » (API v2), comme dans l'appli Hue.
 * Avant 1.130.0 c'était un blanc 2000 K fixe à 25 % : rien ne vacillait.
 *
 * - Chaque lampe qui connaît l'effet vacille dans l'ampoule ; les autres (prises, vieux firmware) gardent
 *   le blanc très chaud fixe.
 * - Le feu de la table basse continue de brûler : la bougie ne le remplace pas.
 * - L'effet survit à l'extinction chez Hue (le prochain allumage repartirait en bougie) : une lampe en
 *   bougie qu'on éteint, ou qu'on règle à la main dans l'appli (blanc, couleur, scène), perd l'effet.
 */
import { hueClient, hueV2Get, hueV2Put, ensureHueConfigured } from './hue.js';
import * as circadian from './circadian.js';
import * as fireplace from './fireplace.js';
import * as christmasLights from './christmasLights.js';
import * as journal from './journal.js';

export const CANDLE_BRIGHTNESS = 15; // % (30 trop clair, retour du 2026-12-21)
// Flamme ambrée plus chaude que la bougie par défaut de Hue (~1800 K tirant vers l'orange)
const CANDLE_XY = { x: 0.575, y: 0.395 };
const CANDLE_SPEED = 0.5;

/** Corps v2 : couleur et vitesse via effects_v2 si la lampe le connaît, sinon couleur fixée puis effet. */
const candleBody = (v2) => ({
    on: { on: true },
    dimming: { brightness: CANDLE_BRIGHTNESS },
    ...(v2.effects_v2
        ? { effects_v2: { action: { effect: 'candle', parameters: { color: { xy: CANDLE_XY }, speed: CANDLE_SPEED } } } }
        : { ...(v2.color ? { color: { xy: CANDLE_XY } } : {}), effects: { effect: 'candle' } }),
});
const FALLBACK = { on: true, ct: 500, bri: Math.round((CANDLE_BRIGHTNESS / 100) * 254), transitiontime: 4 };
const WATCH_MS = 10_000;

const lit = new Map(); // id v1 → id v2 des lampes mises en bougie par nous
let watchTimer = null;

const supportsCandle = (v2) => (v2?.effects?.effect_values || v2?.effects?.status_values || []).includes('candle');

/**
 * Met ces lampes (ids v1) en bougie.
 * @returns {{ native: string[], fallback: string[], skipped: string[] }}
 */
export async function light(ids = [], source = 'écran') {
    ensureHueConfigured();
    const fireId = fireplace.guardedLightId();
    const wanted = [...new Set(ids.map(String))].filter((id) => /^\d+$/.test(id));
    const skipped = wanted.filter((id) => id === fireId);
    const targets = wanted.filter((id) => id !== fireId);
    let v2Lights = [];
    try {
        v2Lights = (await hueV2Get('light')).data || [];
    } catch { /* v2 injoignable : tout en blanc chaud fixe */ }
    const native = [];
    const fallback = [];
    await Promise.all(targets.map(async (id) => {
        const v2 = v2Lights.find((l) => l.id_v1 === `/lights/${id}`);
        christmasLights.noteHueCommand(`/lights/${id}/state`, { ct: 500 }); // sort de l'ambiance Noël
        circadian.markManual([id]);
        try {
            if (supportsCandle(v2)) {
                try {
                    await hueV2Put('light', v2.id, candleBody(v2));
                } catch {
                    // Couleur ou vitesse refusée par cette lampe : l'effet simple, au moins ça vacille
                    await hueV2Put('light', v2.id, { on: { on: true }, dimming: { brightness: CANDLE_BRIGHTNESS }, effects: { effect: 'candle' } });
                }
                lit.set(id, v2.id);
                native.push(id);
                return;
            }
        } catch { /* effet refusé : repli */ }
        await hueClient.put(`/lights/${id}/state`, v2?.dimming || !v2 ? FALLBACK : { on: true });
        fallback.push(id);
    }));
    if (lit.size) startWatch();
    journal.log({ kind: 'fireplace',title: `Bougie : ${native.length} lampe${native.length > 1 ? 's' : ''} qui vacille${native.length > 1 ? 'nt' : ''}`, data: { source, native, fallback } });
    return { native, fallback, skipped };
}

/** Coupe l'effet sur une lampe (elle garde son état allumé/éteint). */
async function clear(id) {
    const v2Id = lit.get(id);
    lit.delete(id);
    if (v2Id) await hueV2Put('light', v2Id, { effects: { effect: 'no_effect' } });
}

/**
 * Proxy /api/hue (l'appli) : une lampe en bougie éteinte ou réglée à la main (blanc, couleur, scène de pièce)
 * perd l'effet, sinon il reviendrait au prochain allumage ou masquerait le réglage.
 */
export function noteHueCommand(url, body) {
    if (!lit.size || !body) return;
    const changes = body.on === false || 'ct' in body || 'xy' in body || 'hue' in body || 'scene' in body;
    if (!changes) return;
    const m = /^\/lights\/(\d+)\/state/.exec(url || '');
    if (m) {
        if (lit.has(m[1])) clear(m[1]).catch(() => {});
        return;
    }
    if (/^\/groups\/\d+\/action/.test(url || '')) {
        // Pièce entière réglée : on ne sait pas quelles lampes en font partie sans relire, on coupe tout
        for (const id of [...lit.keys()]) clear(id).catch(() => {});
    }
}

/** Ronde : une lampe en bougie éteinte ailleurs (interrupteur, Google) perd l'effet ; réglée ailleurs, on l'oublie. */
async function watch() {
    if (!lit.size) return stopWatch();
    const lights = (await hueV2Get('light')).data || [];
    for (const [id, v2Id] of [...lit]) {
        const l = lights.find((x) => x.id === v2Id);
        if (!l) { lit.delete(id); continue; }
        if (!l.on?.on) await clear(id);
        else if (l.effects?.status !== 'candle') lit.delete(id);
    }
    if (!lit.size) stopWatch();
}

function startWatch() {
    if (watchTimer) return;
    watchTimer = setInterval(() => watch().catch((e) => console.warn('🕯️ Bougie:', e.message)), WATCH_MS);
    watchTimer.unref?.();
}

function stopWatch() {
    clearInterval(watchTimer);
    watchTimer = null;
}
