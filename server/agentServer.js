/**
 * Serveur MyHue : API maison, agent, MCP et front buildé.
 */
import 'dotenv/config';
import express from 'express';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { existsSync } from 'fs';
import * as automations from './automations.js';
import * as companion from './companion.js';
import * as presence from './presence.js';
import * as thermostat from './thermostat.js';
import * as heatingAway from './heatingAway.js';
import * as flexd from './flexd.js';
import * as briefing from './briefing.js';
import * as skyAlerts from './skyAlerts.js';
import * as lightSignals from './lightSignals.js';
import * as entranceLight from './entranceLight.js';
import * as wallSwitch from './wallSwitch.js';
import * as laundry from './laundry.js';
import * as guard from './guard.js';
import * as away from './away.js';
import * as noel from './noel.js';
import * as kitchenDisplay from './kitchenDisplay.js';
import * as circadian from './circadian.js';
import * as cooper from './cooper.js';
import * as stove from './stove.js';
import * as outdoor from './outdoor.js';
import * as mailbox from './mailbox.js';
import * as cube from './cube.js';
import * as fireplace from './fireplace.js';
import * as christmasLights from './christmasLights.js';
import * as candle from './candle.js';
import * as cinema from './cinema.js';
import * as camera from './camera.js';
import * as cameraWatch from './cameraWatch.js';
import * as cooperWatch from './cooperWatch.js';
import * as bixi from './bixi.js';
import * as commute from './commute.js';
import * as communauto from './communauto.js';
import * as city from './city.js';
import * as collecte from './collecte.js';
import * as weeklyDigest from './weeklyDigest.js';
import * as myDay from './myDay.js';
import * as together from './together.js';
import * as tonight from './tonight.js';
import * as broadlinkService from './broadlinkService.js';
import * as zigbeeService from './zigbeeService.js';
import * as health from './health.js';
import { installAuth, TOKEN, PUBLIC_PORT } from './auth.js';
import { installWakewordRoutes } from './wakewordSamples.js';
import { installTtsRoutes } from './tts.js';
import { hueProxy, hueV2Proxy } from './hue.js';
import { getSensors } from './sensors.js';
import { getTile, validTile } from './mapTiles.js';
import * as climateChart from './climateChart.js';
import './events.js';
import { router as agentRoutes, GROQ_MODEL } from './routes/agent.js';
import { router as mediaRoutes } from './routes/media.js';
import { router as homeRoutes } from './routes/home.js';

const PORT = Number(process.env.AGENT_PORT || 5174);

const app = express();
app.use(express.json({ limit: '1mb' }));
installAuth(app, express);
installWakewordRoutes(app, express);
installTtsRoutes(app);

app.use(agentRoutes);
app.use(mediaRoutes);
app.use(homeRoutes);
// Proxy Hue ; un réglage de couleur ou de blanc fait à la main suspend le circadien sur ces lampes
app.use('/api/hue', (req, res) => {
    if (req.method === 'PUT') {
        circadian.noteHueCommand(req.url, req.body);
        entranceLight.noteHueCommand(req.url, req.body); // allumée à la main : elle reste jusqu'à ce qu'on l'éteigne
        fireplace.noteHueCommand(req.url, req.body); // feu baissé à la main dans l'appli : ce niveau est gardé
        christmasLights.noteHueCommand(req.url, req.body); // lampe réglée à la main : elle sort de l'ambiance Noël
        candle.noteHueCommand(req.url, req.body); // lampe en bougie éteinte ou réglée : l'effet s'arrête
    }
    hueProxy(req, res);
});

app.use('/api/hue-v2', hueV2Proxy);

// Tuiles du plan BIXI, relayées et gardées en cache par le Pi (OSM bloque la tablette)
app.get('/api/tiles/:z/:x/:y.png', async (req, res) => {
    const [z, x, y] = [req.params.z, req.params.x, req.params.y].map(Number);
    if (!validTile(z, x, y)) return res.status(400).end();
    try {
        const png = await getTile(z, x, y);
        res.set('Cache-Control', 'public, max-age=604800').type('png').send(png);
    } catch {
        res.status(502).end();
    }
});

// --- Front buildé (add-on / prod) ---

const DIST_DIR = join(dirname(fileURLToPath(import.meta.url)), '../dist');
if (existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(join(DIST_DIR, 'index.html')));
}

// --- Démarrage ---

app.listen(PORT, () => {
    console.log(`🤖 MyHue agent server running on http://localhost:${PORT}`);
    console.log(`Using Groq with model: ${GROQ_MODEL}`);
    automations.start(getSensors);
    companion.start(getSensors);
    presence.start();
    thermostat.start(getSensors);
    climateChart.start();
    flexd.start();
    briefing.start();
    skyAlerts.start();
    lightSignals.start();
    entranceLight.start();
    guard.start();
    away.start();
    heatingAway.start();
    noel.start();
    kitchenDisplay.start();
    circadian.start();
    cooper.start();
    stove.start(getSensors);
    outdoor.start();
    mailbox.start();
    cube.start();
    wallSwitch.start();
    laundry.start();
    fireplace.start();
    cinema.start();
    camera.start();
    cameraWatch.start();
    cooperWatch.start();
    bixi.start();
    commute.start();
    communauto.start();
    city.start();
    collecte.start();
    weeklyDigest.start();
    myDay.start();
    together.start();
    tonight.start();
    broadlinkService.discover().catch((err) => console.warn('⚠️  Broadlink:', err.message));
    zigbeeService.start().catch((err) => console.warn('⚠️  Zigbee:', err.message));
    health.start();
});

// Port réservé au proxy local (Tailscale) : loopback seulement, token exigé
if (TOKEN) {
    app.listen(PUBLIC_PORT, '127.0.0.1', () => {
        console.log(`🔒 Accès distant (token requis) sur http://127.0.0.1:${PUBLIC_PORT}`);
    });
}
