/**
 * Notifications Telegram avec boutons d'action.
 * Le serveur envoie directement via l'API Bot ; les clics arrivent au processus
 * telegramBot.js (seul à faire du polling), qui les relaie à POST /api/notify/callback.
 */
import 'dotenv/config';
import axios from 'axios';
import { randomBytes } from 'crypto';

import * as builtins from './builtins.js';
import * as journal from './journal.js';
import { parsePeople, recipientsFor, deliveryFor } from './notifierLogic.js';

const TZ = process.env.TZ || 'America/Toronto';
const localMinutes = () => {
    const [h, m] = new Date().toLocaleTimeString('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).split(':');
    return Number(h) * 60 + Number(m);
};

/**
 * Niveau du message : 'urgent' (son à toute heure), 'todo' (son le jour, muet la nuit),
 * 'info' (pas de Telegram : trace dans l'appli et le résumé). Renvoie { send, silent }.
 * Une info est notée ici ; l'appelant n'envoie rien.
 */
const deliver = ({ level, silent, builtin, detail, text }) => {
    const d = deliveryFor(level, localMinutes(), silent);
    if (!d.send) {
        if (builtin) builtins.ran(builtin, 'app', detail || text.slice(0, 120));
        else journal.log({ kind: 'info', title: text.slice(0, 200), data: { level: 'info' } });
    }
    return d;
};

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const USER_IDS = (process.env.TELEGRAM_ALLOWED_USER_IDS || '')
    .split(',')
    .map((id) => parseInt(id.trim()))
    .filter(Boolean);

const BUTTON_TTL_MS = 24 * 60 * 60 * 1000;
// id court -> { buttons: [{ label, run }], at }
const pending = new Map();

const purge = () => {
    const limit = Date.now() - BUTTON_TTL_MS;
    for (const [id, p] of pending) if (p.at < limit) pending.delete(id);
};

export const isConfigured = () => Boolean(TOKEN && USER_IDS.length);

// --- Qui est derrière chaque compte : TELEGRAM_PEOPLE, sinon le prénom du compte Telegram ---

const names = parsePeople(process.env.TELEGRAM_PEOPLE);
let namesLoaded = null; // promesse : un seul appel getChat par compte inconnu
const loadNames = () =>
    (namesLoaded ??= (async () => {
        let missing = false;
        for (const id of USER_IDS) {
            if (names.has(id)) continue;
            try {
                const { data } = await axios.get(`https://api.telegram.org/bot${TOKEN}/getChat`, { params: { chat_id: id }, timeout: 10_000 });
                const name = data.result?.first_name || data.result?.username;
                if (name) names.set(id, name);
            } catch (err) {
                missing = true;
                console.warn(`⚠️  Telegram : prénom du compte ${id} illisible:`, err.response?.data?.description || err.message);
            }
        }
        if (missing) setTimeout(() => (namesLoaded = null), 10 * 60_000); // on réessaiera
    })());

/** Comptes autorisés et la personne de chacun (diagnostic). */
export const recipients = async () => {
    if (isConfigured()) await loadNames();
    return USER_IDS.map((id) => ({ id, name: names.get(id) || null }));
};

/** Les comptes qui reçoivent un message pour `to` ('all' par défaut, ou un ou plusieurs prénoms). */
const chatsFor = async (to) => {
    if (to == null || to === 'all') return USER_IDS;
    await loadNames();
    const ids = recipientsFor(USER_IDS, names, to);
    if (!ids.length) console.log(`ℹ️  Telegram : aucun compte pour « ${[].concat(to).join(', ')} », message non envoyé.`);
    return ids;
};

/**
 * @param {object} n
 * @param {string} n.text  message en texte brut
 * @param {{ label: string, run: () => Promise<string> }[]} [n.buttons]
 * @param {boolean} [n.silent]  sans son ni vibration (information, pas une alerte)
 * @param {'all'|string|string[]} [n.to]  destinataire : tout le monde (défaut) ou une ou plusieurs personnes
 * @param {'urgent'|'todo'|'info'} [n.level]  voir deliver()
 */
export const notify = async ({ text, buttons = [], silent = false, builtin = null, detail = '', to = 'all', level = null }) => {
    // Automatisme intégré : son canal Telegram peut être coupé depuis l'appli
    if (builtin && !builtins.allows(builtin, 'telegram')) return false;
    const d = deliver({ level, silent, builtin, detail, text });
    if (!d.send) return false;
    silent = d.silent;
    if (!isConfigured()) {
        console.warn('⚠️  Notification non envoyée (Telegram non configuré):', text);
        return false;
    }
    const chats = await chatsFor(to);
    if (!chats.length) return false;
    purge();
    let reply_markup;
    if (buttons.length) {
        const id = randomBytes(4).toString('hex');
        pending.set(id, { buttons, at: Date.now() });
        reply_markup = {
            inline_keyboard: [buttons.map((b, i) => ({ text: b.label, callback_data: `nb:${id}:${i}` }))],
        };
    }
    let sent = false;
    for (const chat_id of chats) {
        try {
            await axios.post(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
                chat_id,
                text,
                reply_markup,
                disable_notification: silent,
            });
            sent = true;
        } catch (err) {
            console.error(`❌ Telegram vers ${chat_id}:`, err.response?.data?.description || err.message);
        }
    }
    if (sent && builtin) builtins.ran(builtin, 'telegram', detail);
    return sent;
};

/**
 * Une photo (JPEG) ou une vidéo (MP4) avec sa légende, envoyée par fichier (multipart).
 * @param {object} m
 * @param {'photo'|'video'} m.kind
 * @param {Buffer} m.data
 * @param {string} [m.caption]
 */
export const sendMedia = async ({ kind, data, caption = '', silent = false, builtin = null, detail = '', to = 'all', level = null }) => {
    if (builtin && !builtins.allows(builtin, 'telegram')) return false;
    if (!isConfigured() || !data?.length) return false;
    const d = deliver({ level, silent, builtin, detail, text: caption });
    if (!d.send) return false;
    silent = d.silent;
    const chats = await chatsFor(to);
    if (!chats.length) return false;
    const method = kind === 'video' ? 'sendVideo' : 'sendPhoto';
    let sent = false;
    for (const chat_id of chats) {
        const form = new FormData();
        form.append('chat_id', String(chat_id));
        if (caption) form.append('caption', caption);
        if (silent) form.append('disable_notification', 'true');
        if (kind === 'video') form.append('supports_streaming', 'true');
        form.append(kind, new Blob([data], { type: kind === 'video' ? 'video/mp4' : 'image/jpeg' }), kind === 'video' ? 'salon.mp4' : 'salon.jpg');
        try {
            const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
            if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.description || String(r.status));
            sent = true;
        } catch (err) {
            console.error(`❌ Telegram (${kind}) vers ${chat_id}:`, err.message);
        }
    }
    if (sent && builtin) builtins.ran(builtin, 'telegram', detail);
    return sent;
};

/** Exécute le bouton cliqué ; renvoie le texte de confirmation à afficher. */
export const handleCallback = async (data) => {
    const m = /^nb:([0-9a-f]+):(\d+)$/.exec(data || '');
    const entry = m && pending.get(m[1]);
    const button = entry?.buttons[Number(m[2])];
    if (!button) return { ok: false, text: 'Bouton expiré.' };
    pending.delete(m[1]); // un seul clic par message
    try {
        return { ok: true, label: button.label, text: await button.run() };
    } catch (err) {
        return { ok: false, text: `Échec : ${err.message}` };
    }
};
