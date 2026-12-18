/**
 * Cloud Xiaomi, juste assez pour lire la clé locale (token miIO) d'un appareil.
 *
 * On ne garde aucun mot de passe : on reprend la session que go2rtc a déjà ouverte
 * (son /api/config contient `xiaomi: { <userId>: <passToken> }`), comme go2rtc le fait lui-même
 * (pkg/xiaomi/cloud.go : LoginWithToken puis requête signée RC4). La clé obtenue est rangée
 * dans /data et n'est jamais affichée.
 */
import { createHash, randomBytes } from 'crypto';

const SID = 'xiaomiio';
const baseUrl = (region) => (['de', 'i2', 'in', 'ru', 'sg', 'tw', 'us'].includes(region) ? `https://${region}.api.io.mi.com/app` : 'https://api.io.mi.com/app');

/** RC4 « drop 1024 » (OpenSSL 3 ne le fournit plus par défaut). */
function rc4(key, data) {
    const s = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 0, j = 0; i < 256; i++) {
        j = (j + s[i] + key[i % key.length]) & 255;
        [s[i], s[j]] = [s[j], s[i]];
    }
    let i = 0, j = 0;
    const next = () => {
        i = (i + 1) & 255;
        j = (j + s[i]) & 255;
        [s[i], s[j]] = [s[j], s[i]];
        return s[(s[i] + s[j]) & 255];
    };
    for (let k = 0; k < 1024; k++) next();
    const out = Buffer.alloc(data.length);
    for (let k = 0; k < data.length; k++) out[k] = data[k] ^ next();
    return out;
}

const sha1b64 = (s) => createHash('sha1').update(s).digest('base64');
const signature = (path, form, signedNonce) =>
    sha1b64(['POST', path, `data=${form.data}`, ...(form.rc4_hash__ ? [`rc4_hash__=${form.rc4_hash__}`] : []), signedNonce.toString('base64')].join('&'));

const cookiesOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]);

const readLogin = async (res) => {
    const body = await res.text();
    if (!body.startsWith('&&&START&&&')) throw new Error('xiaomi: réponse de connexion inattendue');
    return JSON.parse(body.slice('&&&START&&&'.length));
};

/** Session à partir du passToken de go2rtc. */
async function login(userId, passToken) {
    const r1 = await fetch(`https://account.xiaomi.com/pass/serviceLogin?_json=true&sid=${SID}`, {
        headers: { Cookie: `userId=${userId}; passToken=${passToken}` },
        signal: AbortSignal.timeout(15_000),
    });
    const v1 = await readLogin(r1);
    if (!v1.location) throw new Error('xiaomi: session go2rtc expirée (se reconnecter dans go2rtc)');
    let ssecurity = v1.ssecurity ? Buffer.from(v1.ssecurity, 'base64') : null;

    // Suivre les redirections à la main pour garder les cookies de chacune
    const jar = {};
    let url = v1.location;
    for (let hop = 0; hop < 8 && url; hop++) {
        const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
        for (const [k, v] of cookiesOf(r)) jar[k] = v;
        const pragma = r.headers.get('extension-pragma');
        if (pragma) {
            const p = JSON.parse(pragma);
            if (p.ssecurity) ssecurity = Buffer.from(p.ssecurity, 'base64');
        }
        const loc = r.headers.get('location');
        url = loc ? new URL(loc, url).toString() : null;
    }
    if (!jar.serviceToken || !ssecurity) throw new Error('xiaomi: connexion incomplète');
    return { ssecurity, cookie: `userId=${jar.userId || userId}; cUserId=${jar.cUserId || ''}; serviceToken=${jar.serviceToken}` };
}

/** Requête signée et chiffrée vers l'API des appareils. */
async function request(session, region, path, params) {
    const nonce = Buffer.concat([randomBytes(8), Buffer.alloc(4)]);
    nonce.writeUInt32BE(Math.floor(Date.now() / 60_000), 8);
    const signedNonce = createHash('sha256').update(session.ssecurity).update(nonce).digest();
    const form = { data: params };
    form.rc4_hash__ = signature(path, form, signedNonce);
    for (const k of Object.keys(form)) form[k] = rc4(signedNonce, Buffer.from(form[k])).toString('base64');
    form.signature = signature(path, form, signedNonce);
    form._nonce = nonce.toString('base64');

    const r = await fetch(baseUrl(region) + path, {
        method: 'POST',
        headers: { Cookie: session.cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form).toString(),
        signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`xiaomi: ${r.status}`);
    const plain = JSON.parse(rc4(signedNonce, Buffer.from(await r.text(), 'base64')).toString('utf8'));
    if (plain.code !== 0) throw new Error(`xiaomi: ${plain.message}`);
    return plain.result;
}

/** Lit la session Xiaomi rangée par go2rtc (userId → passToken). */
async function go2rtcSessions(go2rtcUrl) {
    const yaml = await (await fetch(`${go2rtcUrl}/api/config`, { signal: AbortSignal.timeout(5_000) })).text();
    const block = /^xiaomi:\s*\n((?:[ \t]+.+\n?)+)/m.exec(yaml)?.[1] || '';
    return [...block.matchAll(/^[ \t]+"?(\d+)"?:\s*"?([^"\s]+)"?\s*$/gm)].map((m) => ({ userId: m[1], passToken: m[2] }));
}

/**
 * La clé locale (32 caractères hexadécimaux) de l'appareil `did`, par la session de go2rtc.
 * @param region la région du compte (celle de l'URL xiaomi:// de go2rtc, ex. cn)
 */
export async function deviceToken({ go2rtcUrl, did, region = 'cn' }) {
    const sessions = await go2rtcSessions(go2rtcUrl);
    if (!sessions.length) throw new Error('aucun compte Xiaomi dans go2rtc');
    for (const { userId, passToken } of sessions) {
        const session = await login(userId, passToken);
        const res = await request(session, region, '/v2/home/device_list_page', JSON.stringify({ getVirtualModel: false, getHuamiDevices: 0, get_split_device: false, support_smart_home: true, limit: 300 }));
        const dev = (res?.list || []).find((d) => String(d.did) === String(did));
        if (dev?.token && /^[0-9a-f]{32}$/i.test(dev.token)) return dev.token;
    }
    throw new Error('appareil introuvable dans le compte Xiaomi');
}
