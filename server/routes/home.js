/**
 * Maison : chauffage, capteurs Zigbee (registre, appairage, flux SSE), règles, Home Assistant.
 */
import express from 'express';
import * as automations from '../automations.js';
import * as notifier from '../notifier.js';
import * as companion from '../companion.js';
import * as broadlinkService from '../broadlinkService.js';
import * as zigbeeService from '../zigbeeService.js';
import * as sensorRegistry from '../sensorRegistry.js';
import * as sensorPause from '../sensorPause.js';
import * as house from '../house.js';
import * as haService from '../haService.js';
import * as journal from '../journal.js';
import * as builtins from '../builtins.js';
import { getSensors, getSensorHistory, getOutdoorWeather } from '../sensors.js';
import { indoorClimate } from '../sensorRoles.js';
import * as stove from '../stove.js';
import * as outdoor from '../outdoor.js';
import { getWeatherDetails, getForecast, weatherOutings } from '../weather.js';
import { buildTimeline } from '../weatherTimelineLogic.js';
import * as climateChart from '../climateChart.js';
import { getSky } from '../astro.js';
import * as skyAlerts from '../skyAlerts.js';
import * as moments from '../moments.js';
import * as presence from '../presence.js';
import * as thermostat from '../thermostat.js';
import * as flexd from '../flexd.js';
import * as briefing from '../briefing.js';
import * as lightSignals from '../lightSignals.js';
import * as circadian from '../circadian.js';
import * as cooper from '../cooper.js';
import * as advent from '../advent.js';
import * as veillee from '../veillee.js';
import * as christmasLights from '../christmasLights.js';
import * as cinema from '../cinema.js';
import * as fireplace from '../fireplace.js';
import * as candle from '../candle.js';
import * as noel from '../noel.js';
import { christmasSeason } from '../seasonLogic.js';
import { snowIntensity } from '../christmasMusic.js';
import * as mailbox from '../mailbox.js';
import * as entranceLight from '../entranceLight.js';
import * as guard from '../guard.js';
import * as away from '../away.js';
import * as kitchenDisplay from '../kitchenDisplay.js';
import * as alarm from '../alarm.js';
import * as weeklyDigest from '../weeklyDigest.js';
import * as homeWidgets from '../homeWidgets.js';
import * as homeFeed from '../homeFeed.js';
import * as cube from '../cube.js';
import * as bixi from '../bixi.js';
import * as commute from '../commute.js';
import * as communauto from '../communauto.js';
import * as city from '../city.js';
import * as collecte from '../collecte.js';
import * as health from '../health.js';
import * as myDay from '../myDay.js';
import * as outingMedia from '../outingMedia.js';
import * as outingSearch from '../outingSearch.js';
import * as together from '../together.js';
import * as tabletDebug from '../communautoApp.js';
import { existsSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { clipName, LINES } from '../cooperCallLogic.js';
import { dataFile } from '../dataDir.js';
import { synthesize } from '../tts.js';
import { hueV2Get } from '../hue.js';
import * as camera from '../camera.js';
import * as cameraWatch from '../cameraWatch.js';
import * as cooperWatch from '../cooperWatch.js';

export const router = express.Router();

// --- Diagnostic (réseau local seulement) : tablette par ADB, routines de l'appli Hue ---
const localOnly = (req, res, next) => {
    const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    // + Tailscale (100.64.0.0/10) : diagnostic à distance depuis nos propres appareils
    if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$)/.test(ip)) return next();
    res.status(403).json({ error: 'réservé au réseau local' });
};
router.get('/api/debug/tablet/screen', localOnly, async (_req, res) => {
    try { res.json(await tabletDebug.debugScreen()); } catch (e) { res.status(503).json({ error: e.message }); }
});
router.get('/api/debug/tablet/screenshot', localOnly, async (_req, res) => {
    try { res.type('png').send(await tabletDebug.debugScreenshot()); } catch (e) { res.status(503).json({ error: e.message }); }
});
router.get('/api/debug/tablet/power', localOnly, async (_req, res) => {
    try { res.json(await tabletDebug.debugPower()); } catch (e) { res.status(503).json({ error: e.message }); }
});
router.post('/api/debug/tablet/action', localOnly, async (req, res) => {
    try { await tabletDebug.debugAction(req.body || {}); res.json({ ok: true }); } catch (e) { res.status(503).json({ error: e.message }); }
});
router.get('/api/debug/hue-v2/:resource', localOnly, async (req, res) => {
    try { res.json(await hueV2Get(req.params.resource)); } catch (e) { res.status(503).json({ error: e.message }); }
});

// Une consigne changée depuis l'interface : notée tout de suite pour le graphique Climat
router.use(['/api/heating', '/api/thermostat'], (req, _res, next) => {
    if (req.method !== 'GET') climateChart.touch();
    next();
});

// --- Chauffage ---

router.get('/api/heating/status', (_req, res) => {
    res.json(broadlinkService.getStatus());
});

router.post('/api/heating/control', async (req, res) => {
    try {
        res.json(await thermostat.userCommand(req.body || {}));
    } catch (error) {
        res.status(500).json({ error: error?.message || 'Heating control failed' });
    }
});

// Changée à la télécommande : on recopie l'état sans rien envoyer
router.post('/api/heating/sync', (req, res) => {
    const { power } = req.body || {};
    if (typeof power !== 'boolean') return res.status(400).json({ error: 'power (booléen) attendu' });
    // « Elle tourne bien » alors qu'on la croyait allumée : seul le doute est levé
    if (power && broadlinkService.getState().power) broadlinkService.clearUncertain();
    else broadlinkService.markState({ power });
    res.json(broadlinkService.getStatus());
});

// Capte une trame de la vraie télécommande (pointer le Broadlink et appuyer dans les 20 s)
router.post('/api/heating/learn', async (_req, res) => {
    try {
        res.json(await broadlinkService.learn());
    } catch (error) {
        res.status(500).json({ error: error?.message || 'Apprentissage impossible' });
    }
});

router.post('/api/heating/discover', async (_req, res) => {
    try {
        await broadlinkService.discover();
        res.json({ ok: true, ...broadlinkService.getStatus() });
    } catch (error) {
        res.status(500).json({ error: error?.message || 'Discovery failed' });
    }
});

// --- Thermostat intelligent ---

router.get('/api/thermostat', (_req, res) => res.json(thermostat.getStatus()));

// { enabled?, schedule?, awayTarget?, away?, sensorDid? }
router.put('/api/thermostat', (req, res) => {
    try {
        res.json(thermostat.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// { target, hours? } : dérogation jusqu'à la fin de la période (ou pendant `hours` heures)
router.post('/api/thermostat/override', (req, res) => {
    try {
        res.json(thermostat.setOverride(Number(req.body?.target), req.body?.hours ? Number(req.body.hours) : undefined));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.delete('/api/thermostat/override', (_req, res) => res.json(thermostat.clearOverride()));

// --- Lampes qui informent ---

router.get('/api/signals', (_req, res) => res.json(lightSignals.getStatus()));

router.put('/api/signals', (req, res) => {
    try {
        res.json(lightSignals.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/api/signals/test', async (req, res) => {
    try {
        res.json(await lightSignals.test(req.body?.kind));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Lampe de l'entrée (Hue) ---

router.get('/api/entrance-light', (_req, res) => res.json(entranceLight.getStatus()));

router.put('/api/entrance-light', (req, res) => {
    try {
        res.json(entranceLight.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/api/entrance-light/test', async (req, res) => {
    try {
        res.json(await entranceLight.test(req.body?.kind));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Mode alarme / vacances ---

router.get('/api/guard', (_req, res) => res.json(guard.getView()));

router.put('/api/guard', async (req, res) => {
    try {
        const body = req.body || {};
        if (body.mode && body.startAt) return res.json(guard.plan(body.mode, { at: body.startAt, until: body.until, by: body.by }));
        if (body.mode !== undefined) await guard.setMode(body.mode || null, body.by || 'écran', { until: body.until });
        res.json(guard.update(body));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Maison vide : veilleuse et radio de Cooper, retour, absence longue ---

router.get('/api/away', (_req, res) => res.json(away.getView()));

router.put('/api/away', (req, res) => {
    try {
        res.json(away.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Écran de la cuisine (Nest Hub) ---

router.get('/api/kitchen-display', (_req, res) => res.json(kitchenDisplay.getView()));

router.put('/api/kitchen-display', (req, res) => {
    try {
        res.json(kitchenDisplay.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/api/kitchen-display/show', async (_req, res) => {
    try {
        res.json(await kitchenDisplay.showNow());
    } catch (err) {
        res.status(502).json({ error: err.message });
    }
});

// --- Widgets de l'accueil : Auto / Toujours / Masqué ---

router.get('/api/home-widgets', (_req, res) => res.json(homeWidgets.getPins()));

// Liste « Maintenant » : pertinence, résumé, ordre et échéance de chaque widget (server/homeFeed.js)
router.get('/api/home-feed', async (req, res) => {
    try {
        res.json(await homeFeed.getFeed({ fresh: req.query.fresh === '1' }));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.put('/api/home-widgets', (req, res) => {
    try {
        const pins = homeWidgets.updatePins(req.body || {});
        homeFeed.invalidate();
        res.json(pins);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Repas de Cooper ---

// Calendrier de l'Avent (décembre) : la vue, et une case à ouvrir (celle du jour par défaut)
// ?at=2026-12-12 : la vue à cette date (démo, lecture seule)
router.get('/api/advent', (req, res) => {
    const at = /^\d{4}-\d{2}-\d{2}$/.test(req.query.at || '') ? Date.parse(`${req.query.at}T12:00:00-05:00`) : Date.now();
    res.json(advent.getView(at));
});
router.post('/api/advent/open', async (req, res) => {
    try {
        const result = await advent.open(req.body?.n ?? null, 'écran');
        homeFeed.invalidate();
        res.json(result);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Veillée de Noël (décembre) : bûche, jazz, feu de cheminée, un degré de plus
router.get('/api/veillee', (_req, res) => res.json(veillee.getStatus()));
router.post('/api/veillee/start', async (_req, res) => {
    try {
        const status = await veillee.start('écran');
        homeFeed.invalidate();
        res.json(status);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});
router.post('/api/veillee/stop', async (_req, res) => {
    try {
        const status = await veillee.stop('écran');
        homeFeed.invalidate();
        res.json(status);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Ambiance Noël des lampes (décembre) : bouton de l'écran Lumières et de la carte Veillée
router.get('/api/christmas-lights', (_req, res) => res.json(christmasLights.getStatus()));
router.post('/api/christmas-lights', async (req, res) => {
    try {
        const status = req.body?.on === false ? await christmasLights.stop('écran') : await christmasLights.start('écran');
        homeFeed.invalidate();
        res.json(status);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Feu de bois de la table basse : bouton de l'écran Lumières
router.get('/api/fireplace', async (_req, res) => {
    try { res.json(await fireplace.status()); } catch (err) { res.status(503).json({ error: err.message }); }
});
router.post('/api/fireplace', async (req, res) => {
    try {
        if (req.body?.on === false) await fireplace.turnOff('écran');
        else await fireplace.turnOn('écran');
        res.json(await fireplace.status());
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Bouton « Bougie » de l'écran Lumières : effet natif Hue sur les lampes de la pièce
router.post('/api/lights/candle', async (req, res) => {
    try {
        res.json(await candle.light(Array.isArray(req.body?.ids) ? req.body.ids : [], 'écran'));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Mode cinéma (projecteur) : remettre la lumière normale sans éteindre le projecteur
// --- Caméra du salon (go2rtc) : état, photo, vidéo en direct ---
router.get('/api/camera', (_req, res) => res.json(camera.getView()));
router.get('/api/camera/snapshot.jpg', async (req, res) => {
    try {
        // ?last=1 : la dernière photo prise, sans réveiller la caméra
        const s = req.query.last ? camera.lastSnapshot() : await camera.snapshot();
        if (!s) return res.status(404).json({ error: 'pas encore de photo' });
        res.set({ 'Cache-Control': 'no-store', 'X-Shot-At': String(s.at) }).type('jpeg').send(s.jpeg);
    } catch (e) {
        res.status(e.status || 503).json({ error: e.message });
    }
});
router.post('/api/camera/power', async (req, res) => {
    try { res.json(await camera.setManual(Boolean(req.body?.on))); homeFeed.invalidate(); } catch (e) { res.status(503).json({ error: e.message }); }
});
router.post('/api/camera/settings', async (req, res) => {
    try { res.json(await camera.setSettings(req.body || {})); homeFeed.invalidate(); } catch (e) { res.status(503).json({ error: e.message }); }
});
// Tourner la caméra d'un pas
router.post('/api/camera/move', async (req, res) => {
    try {
        res.json(await camera.move(String(req.body?.dir || '')));
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

// Positions : { go: 'front' | 'back' } y va d'un coup, { save: 'front' | 'back' } retient la vue du moment
router.post('/api/camera/position', async (req, res) => {
    try {
        res.json(req.body?.save ? camera.saveSpot(String(req.body.save)) : await camera.goTo(String(req.body?.go || '')));
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

// Parler à Cooper : un son enregistré (corps brut) ou une phrase ({ text }) joué au salon
router.post('/api/camera/talk', express.raw({ type: ['audio/*', 'video/webm', 'application/octet-stream'], limit: '8mb' }), async (req, res) => {
    try {
        const out = Buffer.isBuffer(req.body) && req.body.length
            ? await camera.talk(req.body, req.get('content-type') || 'audio/mpeg', 'un message vocal')
            : await camera.say(String(req.body?.text || '').trim().slice(0, 300) || 'Coucou Cooper !');
        res.json(out);
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});
// go2rtc vient chercher le son ici (même machine)
router.get('/api/camera/talk/:id', localOnly, (req, res) => {
    const clip = camera.talkClip(req.params.id);
    if (!clip) return res.status(404).end();
    res.type(clip.type).send(clip.data);
});

// Cooper vu par la caméra (maison vide) : dernière fois vu, photo, résumé de l'absence
router.get('/api/cooper/seen', (_req, res) => res.json(cooperWatch.getView()));
router.get('/api/cooper/seen.jpg', (_req, res) => {
    const p = cooperWatch.photoPath();
    if (!p) return res.status(404).json({ error: 'pas encore vu' });
    res.sendFile(p, { headers: { 'Cache-Control': 'no-store' } });
});

// Photos et clips (alertes et pris à la main, 7 jours sauf « à garder ») et essai de la rafale
router.get('/api/camera/clips', (_req, res) => res.json({ clips: cameraWatch.listClips(), recording: cameraWatch.recordingView(), motion: cameraWatch.motionView(), summary: cameraWatch.summaryView(), days: cameraWatch.recentDays() }));
router.get('/api/camera/day', (req, res) => {
    try { res.json(cameraWatch.dayView(req.query.date ? String(req.query.date) : undefined)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
router.get('/api/camera/clips/:file', (req, res) => {
    const m = /^(\d{13})\.(mp4|jpg)$/.exec(req.params.file);
    const p = m && cameraWatch.clipPath(m[1], m[2]);
    if (!p) return res.status(404).json({ error: 'clip introuvable' });
    // ?dl=1 : téléchargement avec un nom lisible
    if (req.query.dl) res.attachment(cameraWatch.downloadName(m[1], m[2]));
    res.sendFile(p, { headers: { 'Cache-Control': 'private, max-age=3600' } });
});
const cameraError = (res, e) => res.status(e.status || 500).json({ error: e.message });
router.post('/api/camera/photo', async (req, res) => {
    try { res.json({ item: await cameraWatch.takePhoto({ send: Boolean(req.body?.send) }), clips: cameraWatch.listClips() }); } catch (e) { cameraError(res, e); }
});
router.post('/api/camera/record', async (_req, res) => {
    try { res.json({ item: await cameraWatch.recordManual(), clips: cameraWatch.listClips() }); } catch (e) { cameraError(res, e); }
});
router.post('/api/camera/clips/:id/keep', (req, res) => {
    const item = cameraWatch.setKeep(req.params.id, req.body?.keep !== false);
    if (!item) return res.status(404).json({ error: 'introuvable' });
    res.json({ item, clips: cameraWatch.listClips() });
});
router.post('/api/camera/clips/:id/send', async (req, res) => {
    try { res.json({ ok: await cameraWatch.sendToTelegram(req.params.id) }); } catch (e) { cameraError(res, e); }
});
router.delete('/api/camera/clips/:id', (req, res) => res.json({ ok: cameraWatch.deleteClip(req.params.id), clips: cameraWatch.listClips() }));
router.post('/api/camera/test', (_req, res) => {
    const v = camera.getView();
    if (!v.online || v.asleep !== false) return res.status(409).json({ error: 'La caméra doit être allumée pour un essai' });
    cameraWatch.test();
    res.json({ ok: true });
});
router.get('/api/camera/live.mp4', (req, res) => camera.pipeLive(req, res).catch((e) => res.headersSent ? res.end() : res.status(503).json({ error: e.message })));

router.get('/api/cinema', (_req, res) => res.json(cinema.getStatus()));
router.post('/api/cinema/exit', async (_req, res) => {
    try {
        const status = await cinema.exit('écran');
        homeFeed.invalidate();
        res.json(status);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Matin de Noël « Il est passé ! » : l'écran de la tablette, et un essai à la main
router.get('/api/noel', (_req, res) => res.json(noel.getView()));
router.post('/api/noel/try', async (_req, res) => {
    try {
        res.json(await noel.fire('essai'));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});
router.post('/api/noel/end', async (_req, res) => res.json(await noel.end()));

// Ambiance de la saison sur la tablette : la neige qui tombe quand il neige vraiment
// ?snow=1 : aperçu (neige modérée, même hors saison)
router.get('/api/christmas/ambience', async (req, res) => {
    if (req.query.snow === '1') return res.json({ on: true, snow: 0.7, code: 73, preview: true });
    const season = christmasSeason(Date.now(), process.env.TZ || 'America/Toronto');
    if (!season.on) return res.json({ on: false, snow: 0, code: null });
    try {
        const code = (await getForecast()).current?.weather_code ?? null;
        res.json({ on: true, snow: snowIntensity(code), code });
    } catch {
        res.json({ on: true, snow: 0, code: null });
    }
});

router.get('/api/cooper', (_req, res) => res.json(cooper.getView()));

router.get('/api/cooper/settings', (_req, res) => res.json(cooper.getSettings()));

router.put('/api/cooper/settings', (req, res) => {
    try {
        res.json(cooper.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/api/cooper/history', (_req, res) => res.json(cooper.getHistory()));

router.post('/api/cooper/fed', async (req, res) => {
    try {
        res.json(await cooper.markFed(req.body?.meal || null, 'écran'));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/api/cooper/test', async (req, res) => {
    try {
        await cooper.test(req.body?.kind);
        res.json({ ok: true });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Cooper appelle en visio (tablette murale) ---

const CALL_VIDEO = dataFile('cooper-call.mp4'); // sur le ThinkCentre, hors du dépôt public
// Répliques enregistrées (voix ElevenLabs « Charlie cartoon, son de visio ») ; sinon Piper
const VOICE_DIR = dataFile('cooper-voice');
mkdirSync(VOICE_DIR, { recursive: true });
const clipFor = (text) => join(VOICE_DIR, clipName(text));
const fromWallTablet = (req) => {
    const host = tabletDebug.currentTarget()?.host;
    const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    return Boolean(host && ip === host);
};

router.get('/api/cooper/call', (req, res) => {
    res.json({ ...cooper.getCallState(), wall: fromWallTablet(req), video: existsSync(CALL_VIDEO), voicePack: existsSync(clipFor(LINES.nudge)) });
});

router.post('/api/cooper/call/start', (req, res) => {
    const kind = req.body?.kind === 'test' ? 'test' : req.body?.kind === 'walk' ? 'walk' : 'meal';
    const key = kind === 'walk' ? 'walk' : kind === 'test' ? null : String(req.body?.key || '');
    if (kind === 'meal' && !key) return res.status(400).json({ error: 'repas manquant' });
    cooper.startCall({ kind, key });
    res.json(cooper.getCallState());
});

router.post('/api/cooper/call/end', async (req, res) => {
    const { id, outcome } = req.body || {};
    if (!['later', 'hung', 'timeout', 'fed', 'walked'].includes(outcome)) return res.status(400).json({ error: 'fin inconnue' });
    try {
        const call = cooper.getCallState().active;
        // « Je le nourris » : c'est comme la boîte ouverte (le repas en attente est noté)
        if (outcome === 'fed' && call?.kind === 'meal') await cooper.markFed(call.key, 'appel');
        else if (outcome === 'walked') cooper.walkStarted();
        else cooper.endCall(id, outcome === 'fed' ? 'hung' : outcome);
        res.json(cooper.getCallState());
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/api/cooper/call/audio', async (req, res) => {
    const text = cooper.callText(String(req.query.id || ''), ['end', 'nudge'].includes(req.query.what) ? req.query.what : 'line');
    if (!text) return res.status(404).end();
    if (existsSync(clipFor(text))) return res.sendFile(clipFor(text), { maxAge: '1h' });
    try {
        const audio = await synthesize(text, { voice: cooper.callVoice() });
        res.set('Cache-Control', 'private, max-age=600').set('X-Text', encodeURIComponent(text)).type('audio/mpeg').send(audio);
    } catch (err) {
        res.status(503).json({ error: err.message });
    }
});

router.put('/api/cooper/call/voice/:name', express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '5mb' }), (req, res) => {
    if (!/^[0-9a-f]{12}.mp3$/.test(req.params.name)) return res.status(400).json({ error: 'nom invalide' });
    if (!Buffer.isBuffer(req.body) || req.body.length < 1000) return res.status(400).json({ error: 'audio vide' });
    writeFileSync(join(VOICE_DIR, req.params.name), req.body);
    res.json({ ok: true });
});

router.get('/api/cooper/call/video', (_req, res) => {
    if (!existsSync(CALL_VIDEO)) return res.status(404).end();
    res.sendFile(CALL_VIDEO, { maxAge: '1h' });
});

router.put('/api/cooper/call/video', express.raw({ type: ['video/*', 'application/octet-stream'], limit: '60mb' }), (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length < 10_000) return res.status(400).json({ error: 'vidéo vide ou trop petite' });
    try {
        writeFileSync(CALL_VIDEO, req.body);
        res.json({ ok: true, bytes: req.body.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Boîte aux lettres ---

router.get('/api/mailbox', (_req, res) => res.json(mailbox.getView()));

router.get('/api/mailbox/history', (_req, res) => res.json(mailbox.getHistory()));

router.get('/api/mailbox/settings', (_req, res) => res.json(mailbox.getSettings()));

router.put('/api/mailbox/settings', (req, res) => {
    try {
        res.json(mailbox.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/api/mailbox/collected', async (_req, res) => {
    try {
        res.json(await mailbox.markCollected(Date.now(), 'écran'));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/api/mailbox/night-ok', (_req, res) => res.json(mailbox.dismissNight()));

router.post('/api/mailbox/test', async (_req, res) => {
    try {
        await mailbox.test();
        res.json({ ok: true });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Trajet du matin (BIXI, bus, à pied) ---

router.get('/api/commute', async (req, res) => {
    try {
        res.json(await commute.getView(typeof req.query.person === 'string' ? req.query.person : null));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/api/commute/settings', (_req, res) => res.json(commute.getSettings()));

router.put('/api/commute/settings', (req, res) => {
    try {
        res.json(commute.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- BIXI ---

router.get('/api/bixi', async (_req, res) => {
    try {
        res.json(await bixi.getView());
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/api/bixi/settings', (_req, res) => res.json(bixi.getSettings()));

router.put('/api/bixi/settings', (req, res) => {
    try {
        res.json(bixi.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Communauto Flex : recherche d'une auto autour de la maison ---

router.get('/api/communauto', async (req, res) => {
    try {
        res.json(await communauto.getView({ fresh: req.query.fresh === '1' }));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/api/communauto/search', async (req, res) => {
    try {
        res.json(await communauto.startSearch({ ...(req.body || {}), by: 'MyHue' }));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.delete('/api/communauto/search', async (_req, res) => {
    try {
        res.json(await communauto.stop('MyHue'));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/api/communauto/booking', async (_req, res) => {
    try {
        res.json(await communauto.cancelBooking('MyHue'));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Tablette murale pilotée par ADB : { host, pairPort, code, port? } (code de « Pair device with pairing code »)
router.post('/api/communauto/tablet/pair', async (req, res) => {
    try {
        res.json(await communauto.pairTablet(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/api/communauto/tablet', async (_req, res) => res.json(await communauto.tabletStatus()));

router.get('/api/communauto/settings', (_req, res) => res.json(communauto.getSettings()));

router.put('/api/communauto/settings', (req, res) => {
    try {
        res.json(communauto.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Alarme maison (fumée, fuite) : écran d'alerte de la tablette ---

router.get('/api/alarm', (_req, res) => {
    const active = alarm.list().map((x) => {
        const s = sensorRegistry.find(x.did);
        return { ...x, name: s?.name || x.did, room: s?.room || null, type: s?.type || 'other' };
    });
    res.json({ active });
});

router.post('/api/alarm/clear', async (req, res) => {
    if (!req.body?.did) return res.status(400).json({ error: 'did requis' });
    try {
        res.json(await automations.acknowledgeAlarm(req.body.did));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Alertes de la ville ---

router.get('/api/city', (_req, res) => res.json(city.getView()));

router.post('/api/city/ack', (req, res) => {
    if (!req.body?.id) return res.status(400).json({ error: 'id requis' });
    res.json(city.ack(req.body.id));
});

router.get('/api/city/settings', (_req, res) => res.json(city.getSettings()));

router.put('/api/city/settings', (req, res) => {
    try {
        res.json(city.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Collecte des bacs ---

router.get('/api/collecte', (_req, res) => res.json(collecte.getView()));

router.post('/api/collecte/done', async (_req, res) => {
    try {
        res.json(await collecte.markDone('tablette'));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/api/collecte/test', async (req, res) => {
    try {
        res.json(await collecte.test(req.body?.id));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/api/collecte/settings', (_req, res) => res.json(collecte.getSettings()));

router.put('/api/collecte/settings', (req, res) => {
    try {
        res.json(collecte.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Cube ---

router.get('/api/cube', (_req, res) => res.json(cube.getView()));

router.get('/api/cube/settings', (_req, res) => res.json(cube.getSettings()));

router.put('/api/cube/settings', (req, res) => {
    try {
        res.json(cube.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/api/cube/test', async (req, res) => {
    try {
        res.json({ ok: true, label: await cube.test(req.body?.face) });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Ma journée (une page par personne) ---

const fail = (res, err, code = 400) => res.status(code).json({ error: err.message });

router.get('/api/day/people', (_req, res) => res.json({ people: myDay.getPeople(), default: myDay.defaultPerson() }));

router.put('/api/day/people', (req, res) => {
    try {
        res.json({ people: myDay.setPeople(req.body?.people) });
    } catch (err) {
        fail(res, err);
    }
});

// --- À deux : petits mots et liste d'épicerie ---

const run = (fn) => (req, res) => {
    try {
        res.json(fn(req));
    } catch (err) {
        fail(res, err);
    }
};

router.get('/api/together', run((req) => together.getView(req.query.person ? String(req.query.person) : null)));
router.post('/api/together/notes', run((req) => together.addNote(req.body || {})));
router.post('/api/together/notes/:id/read', run((req) => together.markRead(req.params.id)));
router.delete('/api/together/notes/:id', run((req) => together.deleteNote(req.params.id)));
router.post('/api/together/grocery', run((req) => together.addItems(String(req.body?.text || '').split(/\s*,\s*/), req.body?.by)));
router.post('/api/together/grocery/:id/toggle', run((req) => together.toggleItem(req.params.id)));
router.delete('/api/together/grocery/:id', run((req) => together.removeItem(req.params.id)));
router.post('/api/together/grocery/clear-done', run(() => together.clearDone()));

router.get('/api/day/briefing', async (req, res) => {
    try {
        res.json({ text: await myDay.briefingFor(String(req.query.person || '')) });
    } catch (err) {
        fail(res, err, 503);
    }
});

router.put('/api/day/calendar', async (req, res) => {
    try {
        res.json(await myDay.setCalendar(req.body?.person, req.body?.url || null));
    } catch (err) {
        fail(res, err);
    }
});

router.get('/api/day', async (req, res) => {
    try {
        res.json(await myDay.getDay(String(req.query.person || '')));
    } catch (err) {
        fail(res, err, 503);
    }
});

router.put('/api/day/mails', (req, res) => {
    try {
        res.json(myDay.setMails(req.body?.person, req.body?.items));
    } catch (err) {
        fail(res, err);
    }
});

// La fiche sortie : idées à deux avec trajet, vélos, météo du soir et agendas
router.get('/api/day/outings', async (req, res) => {
    try {
        res.json({ ...(await myDay.getOutings(String(req.query.filter || 'all'))), screens: outingMedia.screens(), search: { ...myDay.searchStatus(), available: outingSearch.via() } });
    } catch (err) {
        fail(res, err, 503);
    }
});

// Bande-annonce sur le projecteur (tv) ou le Hub de la cuisine (kitchen)
router.post('/api/day/outings/:id/trailer', async (req, res) => {
    try {
        res.json(await outingMedia.castTrailer(myDay.findIdea(req.params.id), req.body?.target));
    } catch (err) {
        fail(res, err, 502);
    }
});

// Invitation Google Agenda : options, création (QR code), suivi, réponse donnée de vive voix
router.get('/api/day/outings/:id/invite', (req, res) => {
    try {
        res.json(myDay.inviteOptions(req.params.id));
    } catch (err) {
        fail(res, err);
    }
});

router.post('/api/day/outings/:id/invite', async (req, res) => {
    try {
        res.json(await myDay.createInvite(req.params.id, req.body || {}));
    } catch (err) {
        fail(res, err);
    }
});

// « Trouve-moi autre chose » : nouvelle recherche (tâche Claude par son adresse /fire, sinon Groq)
router.post('/api/day/outings/search', async (_req, res) => {
    try {
        res.json(await outingSearch.request());
    } catch (err) {
        fail(res, err);
    }
});

// Nos sorties : historique, avis du lendemain, montant, photo souvenir
router.get('/api/day/history', run(() => myDay.getHistory()));
router.post('/api/day/history/:id/rate', run((req) => myDay.rateOuting(req.params.id, req.body?.rating)));
router.put('/api/day/history/:id/spent', run((req) => myDay.setSpent(req.params.id, req.body?.amount ?? null)));
router.post('/api/day/history/:id/photo', run((req) => myDay.savePhoto(req.params.id, req.body?.image)));
router.get('/api/day/history/:id/photo', (req, res) => {
    const file = myDay.photoPath(req.params.id);
    if (!file) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=31536000, immutable');
    res.sendFile(file);
});

// Ce soir à deux : le programme du jour d'une sortie prévue (null sinon)
router.get('/api/day/tonight', async (_req, res) => {
    try {
        res.json({ tonight: await myDay.tonightView() });
    } catch (err) {
        fail(res, err, 503);
    }
});

router.get('/api/day/plan', async (req, res) => {
    try {
        res.json(req.query.qr ? (await myDay.planQr()) || { plan: null } : { plan: myDay.planView() });
    } catch (err) {
        fail(res, err, 503);
    }
});

router.post('/api/day/plan/:action', (req, res) => {
    try {
        res.json(myDay.updatePlan(req.params.action));
    } catch (err) {
        fail(res, err);
    }
});

router.put('/api/day/people/:id/email', (req, res) => {
    try {
        res.json(myDay.setEmail(req.params.id, req.body?.email || null));
    } catch (err) {
        fail(res, err);
    }
});

router.put('/api/day/outings', (req, res) => {
    try {
        res.json(myDay.setOutings(req.body?.ideas));
    } catch (err) {
        fail(res, err);
    }
});

router.post('/api/day/outings/:id/:action', (req, res) => {
    try {
        res.json(myDay.reactOuting(req.params.id, req.params.action));
    } catch (err) {
        fail(res, err);
    }
});

// --- Briefing du matin ---

router.get('/api/briefing', async (_req, res) => {
    const speakers = await briefing.getSpeakers().catch(() => []);
    res.json({ ...briefing.getStatus(), speakers });
});

router.put('/api/briefing', (req, res) => {
    try {
        res.json(briefing.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/api/briefing/preview', async (_req, res) => {
    try {
        res.json({ text: await briefing.preview() });
    } catch (err) {
        res.status(503).json({ error: err.message });
    }
});

router.post('/api/briefing/play', async (_req, res) => {
    try {
        res.json(await briefing.play());
    } catch (err) {
        res.status(503).json({ error: err.message });
    }
});

// --- Résumé de la semaine (Telegram) ---

router.get('/api/digest', (_req, res) => res.json(weeklyDigest.getStatus()));

router.put('/api/digest', (req, res) => {
    try {
        res.json(weeklyDigest.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/api/digest/preview', async (_req, res) => {
    try {
        const { text, by } = await weeklyDigest.preview();
        res.json({ text, by });
    } catch (err) {
        res.status(503).json({ error: err.message });
    }
});

router.post('/api/digest/send', async (_req, res) => {
    try {
        res.json(await weeklyDigest.send('écran'));
    } catch (err) {
        res.status(503).json({ error: err.message });
    }
});

// --- Pointes Flex D (Hydro-Québec) ---

router.get('/api/flexd', (_req, res) => res.json(flexd.getStatus()));

router.put('/api/flexd', (req, res) => {
    try {
        res.json(flexd.update(req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Lumière qui suit le soleil ---

router.get('/api/circadian', async (_req, res) => res.json(await circadian.getStatus()));

// { enabled }
router.put('/api/circadian', async (req, res) => res.json(await circadian.setEnabled(req.body?.enabled)));

// --- Automatismes (ex « règles ») ---

router.get('/api/automations', (_req, res) => {
    res.json({ automations: automations.getAll() });
});

// Ce qui tourne hors de MyHue : appli Hue lue en direct, Google tel que relevé sur la tablette
router.get('/api/automations/external', async (_req, res) => {
    const { GOOGLE_ROUTINES, GOOGLE_SEEN_AT, hueRows, planLabel } = await import('../externalAutomationsLogic.js');
    let hue = [];
    let hueError = null;
    try {
        const [inst, scripts] = await Promise.all([hueV2Get('behavior_instance'), hueV2Get('behavior_script')]);
        hue = hueRows(inst.data, scripts.data);
    } catch (err) {
        hueError = err.message;
    }
    const withLabel = (r) => ({ ...r, planLabel: planLabel(r) });
    res.json({ hue: hue.map(withLabel), hueError, google: GOOGLE_ROUTINES.map(withLabel), googleSeenAt: GOOGLE_SEEN_AT });
});

// Automatismes intégrés : la liste avec un interrupteur par canal, et ce qui a tourné
router.get('/api/automations/builtin', (_req, res) => res.json({ builtins: builtins.list() }));
router.get('/api/automations/recent', (req, res) => res.json({ runs: builtins.recent({ days: Math.min(Number(req.query.days) || 7, 30) }) }));
// { channel, on } | { all } | { deleted }
router.patch('/api/automations/builtin/:id', (req, res) => {
    try {
        res.json(builtins.update(req.params.id, req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/api/automations/templates', (_req, res) => {
    res.json({
        templates: Object.entries(automations.TEMPLATES).map(([id, t]) => ({
            id,
            label: t.label,
            description: t.description,
            sensorType: t.sensorType || null,
        })),
    });
});

// { template, params: { did, minutes... } } ou un seuil libre { rule: { sensorDid, property, operator, value, name, message } }
router.post('/api/automations', (req, res) => {
    try {
        const { template, params, rule } = req.body || {};
        if (rule) {
            if (!rule.sensorDid || !rule.property || !rule.operator || typeof rule.value !== 'number') {
                return res.status(400).json({ error: '"sensorDid", "property", "operator" et "value" sont requis' });
            }
            return res.json(automations.addRule(rule));
        }
        res.json(automations.createFromTemplate(template, params || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.delete('/api/automations/:id', (req, res) => {
    if (!automations.remove(req.params.id)) return res.status(404).json({ error: 'Automatisme introuvable' });
    res.json({ ok: true });
});

router.patch('/api/automations/:id/toggle', (req, res) => {
    const a = automations.toggle(req.params.id);
    if (!a) return res.status(404).json({ error: 'Automatisme introuvable' });
    res.json(a);
});

// Ancien nom, encore utilisé par le bot Telegram
router.get('/api/rules', (_req, res) => res.json(automations.getAll()));
router.delete('/api/rules/:id', (req, res) => {
    if (!automations.remove(req.params.id)) return res.status(404).json({ error: 'Rule not found' });
    res.json({ ok: true });
});

// Ce que le compagnon remarque en ce moment (sans rien envoyer) et sa sensibilité apprise
router.get('/api/companion', async (_req, res) => {
    try {
        res.json(await companion.inspect());
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Clic sur un bouton d'une notification Telegram (relayé par telegramBot.js)
router.post('/api/notify/callback', async (req, res) => {
    res.json(await notifier.handleCallback(req.body?.data));
});

// Qui reçoit les messages Telegram : chaque compte et la personne reconnue (id masqué)
router.get('/api/notify/recipients', async (_req, res) => {
    const list = await notifier.recipients();
    res.json({ recipients: list.map((r) => ({ account: `…${String(r.id).slice(-3)}`, name: r.name })) });
});

// --- Capteurs ---

router.get('/api/sensors', async (_req, res) => {
    try {
        res.json({ sensors: await getSensors() });
    } catch (error) {
        res.status(500).json({ error: error?.message || 'Failed to fetch sensors' });
    }
});

router.get('/api/sensors/registry', (_req, res) => {
    res.json({ sensors: sensorRegistry.getAll() });
});

// { ieee, name, type, room?, outside?, automations?: ['door_left_open', ...] }
router.post('/api/sensors/registry', (req, res) => {
    const { ieee, name, type, room, outside, access, automations: templates } = req.body || {};
    if (!ieee || !name || !type) {
        return res.status(400).json({ error: '"ieee", "name" et "type" sont requis' });
    }
    const previousName = sensorRegistry.find(ieee)?.name;
    const entry = sensorRegistry.upsert({ ieee, name, type, room, outside, access });
    automations.renameSensor(ieee, previousName, name);
    // Automatismes choisis dans l'assistant d'ajout
    const created = [];
    for (const template of Array.isArray(templates) ? templates : []) {
        try {
            created.push(automations.createFromTemplate(template, { did: ieee }));
        } catch (err) {
            console.warn(`Automatisme ${template} non créé:`, err.message);
        }
    }
    res.json({ ...entry, automations: created });
});

router.delete('/api/sensors/registry/:ieee', (req, res) => {
    if (!sensorRegistry.remove(decodeURIComponent(req.params.ieee))) {
        return res.status(404).json({ error: 'Capteur introuvable dans le registre' });
    }
    res.json({ ok: true });
});

// Flux temps réel des capteurs (SSE)
const sseClients = new Set();

router.get('/api/sensors/events', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    try {
        res.write(`data: ${JSON.stringify(await getSensors())}\n\n`);
    } catch { /* ignore */ }

    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
});

let sseBroadcastTimer = null;
const broadcastSensors = () => {
    // Regroupe les mises à jour rapprochées (200 ms)
    if (sseBroadcastTimer) return;
    sseBroadcastTimer = setTimeout(async () => {
        sseBroadcastTimer = null;
        if (sseClients.size === 0) return;
        try {
            const data = `data: ${JSON.stringify(await getSensors())}\n\n`;
            for (const client of sseClients) client.write(data);
        } catch { /* ignore */ }
    }, 200);
};
zigbeeService.emitter.on('update', broadcastSensors);
sensorPause.emitter.on('change', broadcastSensors);

// --- Pause d'un capteur ---

router.get('/api/sensors/pauses', (_req, res) => res.json({ pauses: sensorPause.list() }));

// { duration: '1h' | 'morning' | 'forever' | minutes, force?: true (détecteurs de sécurité) }
router.post('/api/sensors/:ieee/pause', (req, res) => {
    try {
        const { duration = 'morning', force } = req.body || {};
        res.json(sensorPause.pause(decodeURIComponent(req.params.ieee), duration, { force: Boolean(force) }));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.delete('/api/sensors/:ieee/pause', (req, res) => {
    res.json({ ok: sensorPause.resume(decodeURIComponent(req.params.ieee)) });
});

// --- Zigbee (zigbee2mqtt via Mosquitto) ---

const unregisteredDevices = () => {
    const registered = new Set(sensorRegistry.getAll().map((e) => e.ieee));
    return zigbeeService
        .getDevices()
        .filter((d) => !registered.has(d.ieeeAddr))
        .map((d) => ({
            ieeeAddr: d.ieeeAddr,
            friendlyName: d.friendlyName,
            model: d.model || null,
            vendor: d.vendor || null,
            description: d.description || null,
            lastSeen: d.lastSeen ? new Date(d.lastSeen).toISOString() : null,
        }));
};

// Fiche capteur « En direct » : messages reçus depuis ?since (ms)
router.get('/api/zigbee/live/:ieee', (req, res) => {
    res.json({ now: Date.now(), events: zigbeeService.getRecent(decodeURIComponent(req.params.ieee), Number(req.query.since) || 0) });
});

router.get('/api/zigbee/devices', (_req, res) => {
    res.json(zigbeeService.getDevices());
});

router.get('/api/zigbee/unregistered', (_req, res) => {
    res.json({ devices: unregisteredDevices() });
});

// Statut d'appairage, interrogé par l'UI pendant le mode appairage
router.get('/api/zigbee/pairing-status', (_req, res) => {
    res.json({
        permitJoinActive: zigbeeService.isPermitJoinActive(),
        lastJoin: zigbeeService.getLastJoinEvent(),
        bridge: zigbeeService.getBridgeStatus(),
        newDevices: unregisteredDevices(),
    });
});

router.post('/api/zigbee/permit-join', async (req, res) => {
    try {
        const seconds = req.body?.seconds ?? 120;
        await zigbeeService.permitJoin(seconds);
        res.json({ ok: true, seconds });
    } catch (err) {
        res.status(503).json({ error: err.message });
    }
});

router.post('/api/zigbee/stop-join', async (_req, res) => {
    try {
        await zigbeeService.disallowJoin();
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/api/zigbee/rename', async (req, res) => {
    try {
        const { from: fromName, to: toName } = req.body || {};
        if (!fromName || !toName) {
            return res.status(400).json({ error: '"from" et "to" sont requis' });
        }
        await zigbeeService.setFriendlyName(fromName, toName);
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ?hours=24 par défaut, jusqu'à 30 jours (recorder Home Assistant)
router.get('/api/zigbee/history/:deviceId', async (req, res) => {
    const hours = Math.min(Number(req.query.hours) || 24, 24 * 30);
    const history = await getSensorHistory(decodeURIComponent(req.params.deviceId), hours);
    res.json({ deviceId: req.params.deviceId, hours, ...history });
});

// Graphique « Dernières 24 h » de l'écran Climat
router.get('/api/climate/chart/:deviceId', async (req, res) => {
    const did = decodeURIComponent(req.params.deviceId);
    const [history, forecast, sensors, weather] = await Promise.all([
        getSensorHistory(did, 24),
        getForecast().catch(() => null),
        getSensors().catch(() => []),
        getOutdoorWeather().catch(() => null),
    ]);
    const { sensorDid } = thermostat.getStatus().config;
    const room = sensors.find((s) => s.did === sensorDid && s.props.temperature != null)
        || indoorClimate(sensors)[0];
    res.json(climateChart.buildChart({ points: history.points || [], forecast, withSetpoint: room?.did === did, outdoorNow: weather?.temperature ?? null }));
});

router.post('/api/zigbee/install-code', async (req, res) => {
    const { code } = req.body;
    if (!code?.trim()) return res.status(400).json({ error: 'code requis' });
    try {
        await zigbeeService.addInstallCode(code.trim());
        res.json({ ok: true });
    } catch (err) {
        res.status(503).json({ error: err.message });
    }
});

// --- Maquette 3D (maison de poupée) ---

router.get('/api/house', (_req, res) => res.json(house.get()));
router.put('/api/house/layout', (req, res) => {
    try {
        res.json(house.setLayout(req.body));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});
router.put('/api/house/lamps/:id', (req, res) => {
    try {
        res.json(house.placeLamp(req.params.id, req.body || {}));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});
router.delete('/api/house/lamps/:id', (req, res) => res.json(house.removeLamp(req.params.id)));

// --- Journal ---

router.get('/api/journal', (req, res) => {
    res.json({
        entries: journal.list({
            limit: Math.min(Number(req.query.limit) || 50, 500),
            kind: req.query.kind || undefined,
            since: req.query.since ? Number(req.query.since) : undefined,
        }),
    });
});

// Nouvelles entrées en direct (SSE)
router.get('/api/journal/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    const send = (entry) => res.write(`data: ${JSON.stringify(entry)}

`);
    journal.emitter.on('entry', send);
    req.on('close', () => journal.emitter.off('entry', send));
});

// --- Présence (HA Companion) ---

router.get('/api/presence', (_req, res) => {
    res.json({ anyoneHome: presence.anyoneHome(), people: presence.getPeople() });
});

// Présence Wi-Fi : appareils vus sur le réseau, sans les enceintes, la tablette ni le pont Hue
const wifiExclusions = async () => {
    const { getDevices } = await import('../castService.js');
    const { BRIDGE_IP } = await import('../hue.js');
    const { currentTarget } = await import('../communautoApp.js');
    return new Set([...getDevices().map((d) => d.host), BRIDGE_IP, currentTarget()?.host].filter(Boolean));
};

router.get('/api/presence/wifi', async (_req, res) => {
    const wifi = await import('../wifiPresence.js');
    res.json({ ...wifi.status(), anyoneHome: presence.anyoneHome(), devices: wifi.list(await wifiExclusions()) });
});

router.put('/api/presence/wifi/:mac', async (req, res) => {
    try {
        const wifi = await import('../wifiPresence.js');
        wifi.setPhone(req.params.mac, req.body?.phone === true);
        res.json({ ...wifi.status(), anyoneHome: presence.anyoneHome(), devices: wifi.list(await wifiExclusions()) });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Moments (boutons de teinte ; Cinéma, Dodo, Je pars restent pour la voix et les automatismes) ---

router.get('/api/moments', (_req, res) => res.json({ moments: moments.list({ visible: true }) }));

router.post('/api/moments/:id', async (req, res) => {
    try {
        res.json(await moments.run(req.params.id, { same: Boolean(req.body?.same) }));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- Météo extérieure ---

router.get('/api/weather', async (_req, res) => {
    const weather = await getOutdoorWeather();
    if (!weather) return res.status(503).json({ error: 'Météo indisponible' });
    res.json(weather);
});

router.get('/api/weather/details', async (_req, res) => {
    try {
        const [details, balcony] = await Promise.all([getWeatherDetails(), outdoor.getView().catch(() => null)]);
        res.json({ ...details, balcony });
    } catch (err) {
        console.warn('[Météo] Détails indisponibles:', err.message);
        res.status(503).json({ error: 'Météo indisponible' });
    }
});

// Frise de l'écran Dehors et du ruban de l'accueil : phrase-réponse, 2 h au quart d'heure, 24 h, 7 jours
router.get('/api/weather/timeline', async (req, res) => {
    try {
        const [forecast, current] = await Promise.all([getForecast(), getOutdoorWeather().catch(() => null)]);
        const hoursCount = Math.min(Math.max(Number(req.query.hours) || 24, 6), 36);
        res.json(buildTimeline({ forecast, current, outings: weatherOutings(), hoursCount }));
    } catch (err) {
        console.warn('[Météo] Frise indisponible:', err.message);
        res.status(503).json({ error: 'Météo indisponible' });
    }
});

// --- Sonde du balcon et cuisinière ---

router.get('/api/outdoor', async (_req, res) => {
    res.json(await outdoor.getView());
});

router.get('/api/stove', (_req, res) => res.json(stove.getView()));
router.patch('/api/stove', (req, res) => res.json(stove.update(req.body || {})));

// Carte « Maison » : ce que les capteurs seuls ne disent pas (cuisinière, balcon, mode garde)
router.get('/api/house', async (_req, res) => {
    const g = guard.getView();
    res.json({
        stove: stove.getView(),
        balcony: await outdoor.getBrief().catch(() => null),
        guard: g.mode ? { mode: g.mode, since: g.since } : null,
    });
});

// --- Ciel de la nuit (lune, planètes, étoiles filantes, aurores) ---

router.get('/api/sky/alerts', (_req, res) => res.json(skyAlerts.getStatus()));
router.put('/api/sky/alerts', (req, res) => res.json(skyAlerts.update(req.body || {})));

router.get('/api/sky', async (_req, res) => {
    try {
        res.json(await getSky());
    } catch (err) {
        console.warn('[Ciel] Indisponible:', err.message);
        res.status(503).json({ error: 'Ciel indisponible' });
    }
});

// --- Santé des services (bandeau d'alerte de l'interface) ---

router.get('/api/health', (_req, res) => {
    res.json({ services: health.getHealth() });
});

// --- Home Assistant ---

router.get('/api/ha/status', async (_req, res) => {
    res.json({ ...(await haService.getStatus()), zigbee: zigbeeService.isRunning() });
});

router.get('/api/ha/states', async (req, res) => {
    try {
        res.json(await haService.getStates(req.query.domain));
    } catch (err) {
        res.status(503).json({ error: err.message });
    }
});
