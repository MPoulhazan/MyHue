import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

// Le port « public » est lu au chargement : on en réserve un libre avant d'importer auth.js
const probe = express().listen(0, '127.0.0.1');
await new Promise((r) => probe.once('listening', r));
const { port } = probe.address();
await new Promise((r) => probe.close(r));
process.env.MYHUE_TOKEN = 'jeton-de-test';
process.env.MYHUE_PUBLIC_PORT = String(port);
const { installAuth } = await import('./auth.js');

const base = `http://127.0.0.1:${port}`;
const get = (path, headers = {}) => fetch(base + path, { headers, redirect: 'manual' });
let server;

before(async () => {
    const app = express();
    installAuth(app, express);
    app.use((_req, res) => res.send('ok'));
    server = app.listen(port, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
});
after(() => server.close());

test('accès distant : la fiche et les icônes de l’app se lisent sans connexion', async () => {
    for (const path of ['/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/favicon.svg']) {
        assert.equal((await get(path)).status, 200, path);
    }
});

test('accès distant : tout le reste demande la connexion', async () => {
    const page = await get('/', { Accept: 'text/html' });
    assert.equal(page.status, 302);
    assert.equal(page.headers.get('location'), '/login');
    for (const path of ['/api/guard', '/api/camera/snapshot.jpg', '/assets/index.js', '/manifest.webmanifest/../api/guard', '/icon-192.png/x', '/MANIFEST.webmanifest']) {
        assert.equal((await get(path, { Accept: 'application/json' })).status, 401, path);
    }
    assert.equal((await fetch(`${base}/manifest.webmanifest`, { method: 'POST' })).status, 401);
});

test('accès distant : le cookie de connexion ouvre MyHue, et il est Secure en HTTPS', async () => {
    const res = await fetch(`${base}/login`, {
        method: 'POST', redirect: 'manual', body: new URLSearchParams({ token: 'jeton-de-test ' }), headers: { 'X-Forwarded-Proto': 'https' },
    });
    const cookie = res.headers.get('set-cookie');
    assert.match(cookie, /; Secure/);
    assert.equal((await get('/api/guard', { Cookie: cookie.split(';')[0] })).status, 200);
});
