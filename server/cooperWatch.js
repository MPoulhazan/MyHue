/**
 * Cooper vu par la caméra du salon (lot 4), seulement quand la maison est vide et la caméra
 * allumée (jamais quand quelqu'un est là).
 *
 * La caméra qui tourne, ou qui regarde dehors, ne compte pas comme un mouvement.
 * Toutes les 10 s, une petite image (320 px) comparée à la précédente sur une grille de
 * luminosité. Si quelque chose a bougé (pas juste la lumière), une photo est montrée au modèle
 * de vision de Groq : « un chien ? où ? que fait-il ? » (au plus une question toutes les 90 s).
 * Cooper vu : sa carte dit « Vu il y a 12 min sur le canapé, il dort », photo à l'appui.
 * Au retour : un résumé de l'absence sur la carte (3 h) et au journal.
 */
import { writeFileSync, readFileSync, existsSync } from 'fs';
import jpeg from 'jpeg-js';
import { dataFile } from './dataDir.js';
import { bus } from './events.js';
import * as camera from './camera.js';
import * as cameraWatch from './cameraWatch.js';
import * as presence from './presence.js';
import * as journal from './journal.js';
import { groqClient, GROQ_API_KEY } from './llm.js';
import { grayGrid, changedFraction, classifyChange, parseVision, absenceSummary, seenLine } from './cooperWatchLogic.js';

const ENABLED = process.env.COOPER_WATCH !== 'false';
const VISION_MODEL = process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b';
// Toutes les 10 s : les clips sur mouvement (cameraWatch.js) partent de ce même regard
const TICK_MS = 10_000;
const VISION_GAP_MS = 90_000;
const VISION_PER_DAY = 500;
const SUMMARY_KEEP_MS = 3 * 3_600_000;
const STATE_FILE = dataFile('cooper-seen.json');
const PHOTO_FILE = dataFile('cooper-seen.jpg');

const PROMPT = 'Image d’une caméra de salon. Y a-t-il un chien visible ? Réponds seulement en JSON : '
    + '{"dog": true|false, "where": "canapé"|"sol"|"tapis"|"près de la fenêtre"|"autre"|null, '
    + '"doing": "dort"|"couché"|"assis"|"marche"|"joue"|null, "person": true|false}';

// seen : dernière fois vu { at, where, doing } · away : { from, sightings } · summary : { at, text }
let state = { seen: null, away: null, summary: null, visionDay: null, visionCount: 0 };
try {
    if (existsSync(STATE_FILE)) state = { ...state, ...JSON.parse(readFileSync(STATE_FILE, 'utf8')) };
} catch { /* défauts */ }
const save = () => { try { writeFileSync(STATE_FILE, JSON.stringify(state), 'utf8'); } catch { /* pas grave */ } };

let prevGrid = null;
let lastVision = 0;
let ticking = false;

const today = () => new Date().toISOString().slice(0, 10);

/** Demande au modèle de vision ce qu'il voit ; null si pas de réponse. */
async function askVision(jpg) {
    if (!GROQ_API_KEY) return null;
    if (state.visionDay !== today()) { state.visionDay = today(); state.visionCount = 0; }
    if (state.visionCount >= VISION_PER_DAY) return null;
    state.visionCount++;
    try {
        const { data } = await groqClient.post('/chat/completions', {
            model: VISION_MODEL,
            temperature: 0,
            max_tokens: 120,
            response_format: { type: 'json_object' },
            messages: [{ role: 'user', content: [
                { type: 'text', text: PROMPT },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpg.toString('base64')}` } },
            ] }],
        });
        return parseVision(data?.choices?.[0]?.message?.content);
    } catch (err) {
        console.warn('[Cooper caméra] Vision :', err.response?.data?.error?.message || err.message);
        return null;
    }
}

async function tick() {
    if (ticking) return;
    const v = camera.getView();
    // Maison vide et caméra allumée seulement
    if (presence.anyoneHome() !== false || !v.online || v.asleep !== false) { prevGrid = null; return; }
    if (camera.motionIgnored()) { prevGrid = null; return; }
    ticking = true;
    try {
        const small = await camera.frame(320);
        if (!small) return;
        // Tournée pendant qu'on attendait l'image
        if (camera.motionIgnored()) { prevGrid = null; return; }
        const img = jpeg.decode(small, { useTArray: true, formatAsRGBA: true });
        const grid = grayGrid(img.data, img.width, img.height);
        const change = prevGrid ? classifyChange(changedFraction(prevGrid, grid)) : null;
        prevGrid = grid;
        if (change !== 'motion') return;
        const clip = cameraWatch.motionDue();
        if (!clip && Date.now() - lastVision < VISION_GAP_MS) return;

        lastVision = Date.now();
        const shot = await camera.snapshot().catch(() => null);
        if (!shot) return;
        const vision = askVision(shot.jpeg);
        // Le clip démarre tout de suite ; la vision dira ensuite si c'est Cooper ou quelqu'un
        if (clip) cameraWatch.motionClip(shot, vision).catch(() => {});
        const seen = await vision;
        save();
        if (!seen?.dog) return;
        state.seen = { at: shot.at, where: seen.where, doing: seen.doing };
        if (state.away) state.away.sightings = [...state.away.sightings, state.seen].slice(-200);
        writeFileSync(PHOTO_FILE, shot.jpeg);
        save();
        bus.emit('cooper-seen', state.seen);
    } catch (err) {
        console.warn('[Cooper caméra]', err.message);
    } finally {
        ticking = false;
    }
}

function onPresence(e) {
    if (e?.anyoneHome === false) {
        state.away = { from: Date.now(), sightings: [] };
        state.summary = null;
        save();
    } else if (e?.anyoneHome === true && state.away) {
        const text = absenceSummary(state.away.sightings, state.away.from, Date.now());
        state.away = null;
        state.summary = text ? { at: Date.now(), text } : null;
        save();
        if (text) journal.log({ kind: 'system', title: `Cooper : ${text}`, data: { cooper: 'summary' } });
    }
    prevGrid = null;
}

/** Pour la carte Cooper. */
export function getView(now = Date.now()) {
    const summary = state.summary && now - state.summary.at < SUMMARY_KEEP_MS ? state.summary : null;
    return {
        enabled: ENABLED,
        watching: ENABLED && presence.anyoneHome() === false && camera.getView().asleep === false,
        seen: state.seen,
        line: seenLine(state.seen, now),
        photo: Boolean(state.seen && existsSync(PHOTO_FILE)),
        summary,
    };
}

export const photoPath = () => (existsSync(PHOTO_FILE) ? PHOTO_FILE : null);

export function start() {
    if (!ENABLED) return;
    // Absence en cours au démarrage (redémarrage de l'add-on) : on la reprend
    if (presence.anyoneHome() === false && !state.away) state.away = { from: presence.emptySince() || Date.now(), sightings: [] };
    bus.on('presence', onPresence);
    setInterval(() => tick().catch(() => {}), TICK_MS);
}
