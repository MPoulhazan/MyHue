// Auth par token pour l'accès distant.
// Le LAN reste libre : la tablette et le bot Telegram n'ont rien à configurer.
// Un proxy local (Tailscale Serve/Funnel, cloudflared) relaie depuis 127.0.0.1 :
// il doit viser PUBLIC_PORT, où le token est exigé quelle que soit l'origine.

import { createHash, timingSafeEqual } from 'crypto';

export const TOKEN = process.env.MYHUE_TOKEN || '';
export const PUBLIC_PORT = Number(process.env.MYHUE_PUBLIC_PORT || 5175);
const COOKIE = 'myhue_token';
const ONE_YEAR_S = 365 * 24 * 3600;
// Nom et icônes de l'app : Chrome les demande sans cookie pour l'installer. Rien de privé dedans.
const APP_FILES = new Set(['/manifest.webmanifest', '/favicon.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png']);

const PRIVATE_IP =
    /^(::1$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|f[cd][0-9a-f]{2}:|fe80:)/i;

const isRemote = (req) => {
    if (req.socket.localPort === PUBLIC_PORT) return true;
    if (req.headers['cf-connecting-ip']) return true;
    const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    return !PRIVATE_IP.test(ip);
};

const sha = (value) => createHash('sha256').update(String(value)).digest();
// Trim : le clavier d'un téléphone ajoute souvent un espace final après un collage
export const isValidToken = (candidate) => {
    const value = String(candidate ?? '').trim();
    return Boolean(TOKEN && value) && timingSafeEqual(sha(value), sha(TOKEN.trim()));
};

const readCookie = (req, name) => {
    const header = req.headers.cookie || '';
    for (const part of header.split(';')) {
        const [key, ...rest] = part.trim().split('=');
        if (key === name) return decodeURIComponent(rest.join('='));
    }
    return null;
};

const readToken = (req) => {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
    return readCookie(req, COOKIE);
};

const loginPage = (error) => `<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MyHue</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0f17;color:#e6edf7;font-family:system-ui,sans-serif}
form{display:flex;flex-direction:column;gap:12px;width:min(320px,90vw)}
input,button{font:inherit;padding:12px;border-radius:10px;border:1px solid #2a3446;background:#121826;color:inherit}
button{background:#3b82f6;border-color:#3b82f6;cursor:pointer}
p{margin:0;color:#f87171}
</style></head><body>
<form method="post" action="/login">
<h1>MyHue</h1>
${error ? '<p>Token invalide.</p>' : ''}
<input name="token" type="password" placeholder="Token d'accès" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" autofocus>
<button type="submit">Entrer</button>
</form></body></html>`;

const setSessionCookie = (req, res) => {
    // Secure seulement en HTTPS : sur http://homeassistant:5174 (Tailscale), le navigateur
    // jetterait le cookie et renverrait sans fin vers /login
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader(
        'Set-Cookie',
        `${COOKIE}=${encodeURIComponent(TOKEN)}; Path=/; Max-Age=${ONE_YEAR_S}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`,
    );
};

// À monter avant toutes les routes protégées
export const installAuth = (app, express) => {
    // Le token peut figurer dans l'URL (/login?token, /mcp/<token>) : jamais de Referer
    app.use((req, res, next) => {
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        // Le Nest Hub affiche MyHue dans le cadre de DashCast : on l'autorise sur le LAN,
        // déjà libre d'accès, et on garde l'interdiction pour l'accès distant à token
        if (isRemote(req)) res.setHeader('X-Frame-Options', 'DENY');
        next();
    });

    // Journal des accès distants, token masqué
    app.use((req, res, next) => {
        if (!isRemote(req)) return next();
        res.on('finish', () => {
            const path = req.originalUrl.replace(/\/mcp\/[^/?]+/, '/mcp/***').replace(/token=[^&]+/, 'token=***');
            console.log(`[remote] ${req.method} ${path} → ${res.statusCode}`);
        });
        next();
    });

    if (!TOKEN) {
        console.warn('⚠️  MYHUE_TOKEN absent : aucune auth, ne pas exposer MyHue hors du LAN');
        return;
    }

    // GET /login?token=... : lien à ouvrir une fois sur le téléphone
    app.get('/login', (req, res) => {
        if (isValidToken(req.query.token)) {
            setSessionCookie(req, res);
            return res.redirect('/');
        }
        res.status(req.query.token ? 401 : 200).type('html').send(loginPage(Boolean(req.query.token)));
    });

    app.post('/login', express.urlencoded({ extended: false }), (req, res) => {
        if (!isValidToken(req.body?.token)) {
            return res.status(401).type('html').send(loginPage(true));
        }
        setSessionCookie(req, res);
        res.redirect('/');
    });

    app.use((req, res, next) => {
        // /mcp/<token> se valide dans sa propre route
        if (req.path.startsWith('/mcp/')) return next();
        if (req.method === 'GET' && APP_FILES.has(req.path)) return next();
        if (!isRemote(req) || isValidToken(readToken(req))) return next();
        if (req.method === 'GET' && req.accepts('html') && !req.path.startsWith('/api/')) {
            return res.redirect('/login');
        }
        res.status(401).json({ error: 'Unauthorized' });
    });
};
