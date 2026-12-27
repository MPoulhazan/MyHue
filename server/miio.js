/**
 * Protocole local Xiaomi (miIO, UDP 54321) : « bonjour » puis commandes chiffrées.
 * Paquet : en-tête 32 octets (0x2131, longueur, 0, did, horodatage, somme MD5) + JSON chiffré
 * en AES-128-CBC, clé = MD5(token), IV = MD5(clé + token).
 */
import dgram from 'dgram';
import { createHash, createCipheriv, createDecipheriv } from 'crypto';

const PORT = 54321;
const md5 = (...parts) => createHash('md5').update(Buffer.concat(parts)).digest();

/** Échange un paquet, ou null au bout du délai. */
function exchange(ip, packet, timeoutMs) {
    return new Promise((resolve) => {
        const sock = dgram.createSocket('udp4');
        const done = (msg) => { clearTimeout(timer); try { sock.close(); } catch { /* déjà fermée */ } resolve(msg); };
        const timer = setTimeout(() => done(null), timeoutMs);
        sock.on('message', (msg) => done(msg));
        sock.on('error', () => done(null));
        sock.send(packet, PORT, ip, (err) => err && done(null));
    });
}

const HELLO = Buffer.from('21310020' + 'ff'.repeat(28), 'hex');

/** L'appareil répond-il ? → { did, stamp } ou null. */
export async function hello(ip, timeoutMs = 2_000) {
    const msg = await exchange(ip, HELLO, timeoutMs);
    if (!msg || msg.length < 32 || msg[0] !== 0x21 || msg[1] !== 0x31) return null;
    return { did: msg.readUInt32BE(8), stamp: msg.readUInt32BE(12), at: Date.now() };
}

let nextId = Math.floor(Math.random() * 9000) + 1000;

/**
 * Envoie une commande miIO et rend son `result`.
 * @param token clé locale (32 hex)
 * @param known « bonjour » récent (hello), pour enchaîner des commandes sans le redemander
 */
export async function call(ip, token, method, params = [], timeoutMs = 4_000, known = null) {
    const tok = Buffer.from(token, 'hex');
    const key = md5(tok);
    const iv = md5(key, tok);
    const hi = known || await hello(ip, 2_000);
    if (!hi) throw new Error('appareil injoignable');

    const id = nextId++;
    const cipher = createCipheriv('aes-128-cbc', key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify({ id, method, params })), cipher.final()]);
    const header = Buffer.alloc(32);
    header.writeUInt16BE(0x2131, 0);
    header.writeUInt16BE(32 + data.length, 2);
    header.writeUInt32BE(0, 4);
    header.writeUInt32BE(hi.did, 8);
    header.writeUInt32BE(hi.stamp + Math.floor((Date.now() - hi.at) / 1000) + 1, 12);
    tok.copy(header, 16);
    md5(header, data).copy(header, 16);

    const msg = await exchange(ip, Buffer.concat([header, data]), timeoutMs);
    if (!msg || msg.length <= 32) throw new Error('pas de réponse');
    const decipher = createDecipheriv('aes-128-cbc', key, iv);
    const text = Buffer.concat([decipher.update(msg.subarray(32)), decipher.final()]).toString('utf8').replace(/\0+$/, '');
    const res = JSON.parse(text);
    if (res.error) throw new Error(res.error.message || 'erreur miIO');
    return res.result;
}
