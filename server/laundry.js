/**
 * Lessive oubliée : capteur d'ouverture sur la porte de la machine à laver (nom avec « machine »,
 * « laver » ou « lessive »). La porte reste ouverte entre deux lessives ; refermée = lessive lancée.
 * Pas rouverte 2 h après : rappel Telegram « à faire » (sans son la nuit), un second 3 h plus tard,
 * seulement quand quelqu'un est à la maison (sinon au retour). Le capteur de vibration, plus tard,
 * pourra dire quand le cycle finit vraiment.
 * Au moment du rappel, la lampe de l'entrée pulse doucement 3 fois, puis à chaque passage dans
 * l'entrée (2 min au moins entre deux), jusqu'à ce que la machine soit rouverte ou « C'est sorti ».
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { dataFile } from './dataDir.js';
import { bus } from './events.js';
import * as sensorRegistry from './sensorRegistry.js';
import * as notifier from './notifier.js';
import * as presence from './presence.js';
import * as journal from './journal.js';
import * as builtins from './builtins.js';
import * as alarm from './alarm.js';
import * as entranceLight from './entranceLight.js';
import { DEFAULTS, onDoor, reminderDue, reminderText, lampDue } from './laundryLogic.js';

const FILE = dataFile('laundry.json');
const NAME = /machine|laver|lessive/i;

let data = { config: { ...DEFAULTS }, state: { closedAt: null, reminders: 0, remindedAt: null } };
try {
    if (existsSync(FILE)) {
        const saved = JSON.parse(readFileSync(FILE, 'utf8'));
        data = { config: { ...DEFAULTS, ...(saved.config || {}) }, state: { ...data.state, ...(saved.state || {}) } };
    }
} catch (err) {
    console.error('❌ laundry.json illisible:', err.message);
}
const save = () => {
    try {
        writeFileSync(FILE, JSON.stringify(data, null, 2), 'utf8');
    } catch (err) {
        console.error('❌ Sauvegarde lessive impossible:', err.message);
    }
};

const isWasher = (sensor) => sensor && NAME.test(sensor.name || '') && sensorRegistry.find(sensor.did);

const emptied = (how) => {
    data.state = onDoor(data.state, true, Date.now());
    save();
    journal.log({ kind: 'system', title: `Lessive sortie (${how})` });
};

let lastLampAt = 0;
/** Lampe de l'entrée : 3 pulsations, sauf pendant une alarme fumée ou fuite. */
const signalLamp = async (why) => {
    const now = Date.now();
    if (!lampDue(data.state, now, lastLampAt, data.config) || alarm.anyActive() || !builtins.allows('laundry.forgotten', 'lamp')) return;
    lastLampAt = now;
    if (await entranceLight.softPulse()) builtins.ran('laundry.forgotten', 'lamp', why);
};
const lampFailed = (err) => console.warn('⚠️  Lessive, lampe de l’entrée:', err.message);

const tick = async () => {
    const now = Date.now();
    if (!reminderDue(data.state, now, data.config, presence.anyoneHome())) return;
    const text = reminderText(data.state, now);
    data.state = { ...data.state, reminders: (data.state.reminders || 0) + 1, remindedAt: now };
    save();
    lastLampAt = 0;
    signalLamp('rappel').catch(lampFailed); // sans attendre : le message part au même moment
    await notifier
        .notify({
            text,
            level: 'todo',
            builtin: 'laundry.forgotten',
            detail: 'machine fermée',
            buttons: [{ label: '✅ C’est sorti', run: async () => (emptied('Telegram'), 'Noté, lessive sortie.') }],
        })
        .catch(() => {});
};

export const start = () => {
    bus.on('sensor', ({ sensor, prop, value, ts }) => {
        if (prop !== 'isOpen' || !isWasher(sensor)) return;
        if (value === true) {
            if (data.state.closedAt) emptied('porte ouverte');
            return;
        }
        data.state = onDoor(data.state, false, ts || Date.now());
        save();
        journal.log({ kind: 'system', title: 'Machine à laver fermée : lessive lancée' });
    });
    entranceLight.onMotion(() => signalLamp('passage dans l’entrée').catch(lampFailed));
    setInterval(() => tick().catch(() => {}), 60_000);
    console.log(`🧺 Lessive oubliée ${data.config.enabled ? 'active' : 'désactivée'} (rappel ${data.config.delayMin} min après la fermeture)`);
};

export const getStatus = () => ({ ...data.config, ...data.state });
