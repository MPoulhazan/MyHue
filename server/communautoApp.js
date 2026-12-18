/**
 * Pilote l'appli Communauto sur la tablette murale par ADB (débogage sans fil).
 *
 * Bloquer une Flex : lien direct vers sa fiche, on attend la fiche, on vérifie que le
 * bouton vert est bien là, un tap, on attend « The vehicle is waiting », puis on
 * remet MyHue (Chrome) au premier plan. Au moindre écran inattendu, on s'arrête
 * sans rien toucher : la recherche retombe sur l'alerte simple.
 *
 * Appairage une fois (POST /api/communauto/tablet/pair) : la clé ADB du Pi reste dans
 * data/adb/ (HOME de adb), l'adresse de la tablette dans data/communauto.json.
 */
import { execFile } from 'child_process';
import { mkdirSync } from 'fs';
import net from 'net';
import { dataFile } from './dataDir.js';
import { parseNodes, screenState, blockButton, tipOk, cancelButton, confirmCancelButton, isGreen, vehicleLink } from './communautoAppLogic.js';

const PKG = 'com.communauto.reservauto';
const MYHUE_APP = 'com.android.chrome'; // MyHue tourne dans Chrome sur la tablette
const ADB_HOME = dataFile('adb');
try {
    mkdirSync(ADB_HOME, { recursive: true });
} catch {
    // dossier déjà là
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const adb = (args, { timeout = 20_000, binary = false } = {}) => new Promise((resolve, reject) => {
    execFile('adb', args, {
        timeout,
        encoding: binary ? 'buffer' : 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        env: { ...process.env, HOME: ADB_HOME, ANDROID_USER_HOME: `${ADB_HOME}/.android` },
    }, (err, stdout, stderr) => {
        if (err) return reject(new Error(String(stderr || err.message).trim().split('\n').pop() || 'adb a échoué'));
        resolve(stdout);
    });
});

// --- Connexion ---

let target = null; // { host, port, serial } réglé par communauto.js
export const setTarget = (t) => {
    target = t?.host ? { host: t.host, port: t.port || null, serial: t.serial || null } : null;
};

const serial = () => (target?.port ? `${target.host}:${target.port}` : null);

// Port fixe (adb tcpip) : survit aux changements de Wi-Fi et à l'arrêt du débogage sans
// fil, jusqu'au prochain redémarrage de la tablette. Le port TLS, lui, change à chaque fois.
const FIXED_PORT = 5555;

/**
 * Débogage sans fil annoncé en mDNS (le port change à chaque réactivation).
 * Si l'IP de la tablette a changé (DHCP), on la retrouve par son numéro de série,
 * ou faute de mieux s'il n'y a qu'un seul appareil annoncé sur le réseau.
 */
const discover = async () => {
    const out = await adb(['mdns', 'services']).catch(() => '');
    const services = [...out.matchAll(/^(\S+)\s+_adb-tls-connect\._tcp\.?\s+(\d{1,3}(?:\.\d{1,3}){3}):(\d+)/gm)]
        .map(([, name, host, port]) => ({ name, host, port: Number(port) }));
    return services.find((s) => s.host === target.host)
        || (target.serial && services.find((s) => s.name.includes(target.serial)))
        || (services.length === 1 ? services[0] : null);
};

/**
 * Repli quand le mDNS ne remonte rien (fréquent depuis le conteneur) : ports TCP ouverts
 * sur la tablette dans la plage du débogage sans fil. Sur le réseau local, un port fermé
 * répond « refusé » tout de suite : quelques secondes pour 20 000 ports.
 */
const scanPorts = (host, from = 30_000, to = 50_000, concurrency = 400) => new Promise((resolve) => {
    const open = [];
    let next = from;
    let running = 0;
    const launch = () => {
        while (running < concurrency && next <= to) {
            const port = next++;
            running++;
            const sock = net.connect({ host, port });
            const done = (ok) => {
                sock.destroy();
                if (ok) open.push(port);
                running--;
                if (next > to && running === 0) resolve(open);
                else launch();
            };
            sock.setTimeout(600, () => done(false));
            sock.once('connect', () => done(true));
            sock.once('error', () => done(false));
        }
    };
    launch();
});

let lastAttempt = null; // diagnostic : ce qu'on a essayé la dernière fois

/** Connecte la tablette ; retourne le port utilisé (il peut avoir changé, l'IP aussi). */
export const connect = async () => {
    if (!target?.host) throw new Error('tablette pas appairée');
    const tried = [];
    const tryAt = async (host, port) => {
        if (!port) return false;
        const out = await adb(['connect', `${host}:${port}`], { timeout: 10_000 }).catch((err) => err.message);
        tried.push(`${host}:${port} → ${String(out).trim().split('\n').pop()}`);
        if (!/connected to/i.test(out)) return false;
        const state = await adb(['-s', `${host}:${port}`, 'get-state'], { timeout: 5_000 }).catch(() => '');
        return state.trim() === 'device';
    };
    const use = (host, port) => {
        target.host = host;
        target.port = port;
        lastAttempt = { at: Date.now(), ok: true, tried };
        return port;
    };
    if (await tryAt(target.host, target.port)) return use(target.host, target.port);
    if (target.port !== FIXED_PORT && (await tryAt(target.host, FIXED_PORT))) return use(target.host, FIXED_PORT);
    const found = await discover();
    if (found && (found.host !== target.host || found.port !== target.port) && (await tryAt(found.host, found.port))) return use(found.host, found.port);
    if (found && found.host !== target.host && (await tryAt(found.host, FIXED_PORT))) return use(found.host, FIXED_PORT);
    const open = await scanPorts(target.host);
    for (const port of open.filter((p) => p !== target.port).slice(0, 5)) {
        if (await tryAt(target.host, port)) return use(target.host, port);
    }
    lastAttempt = { at: Date.now(), ok: false, tried, mdns: found ? `${found.host}:${found.port}` : 'rien d’annoncé', scan: open };
    throw new Error('tablette injoignable (débogage sans fil coupé ?)');
};

/** Appaire le Pi avec la tablette (code à 6 chiffres de « Pair device with pairing code »). */
export const pair = async ({ host, pairPort, code }) => {
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host || '')) throw new Error('IP de la tablette invalide');
    if (!/^\d{4,5}$/.test(String(pairPort))) throw new Error('port d’appairage invalide');
    if (!/^\d{6}$/.test(String(code))) throw new Error('code d’appairage invalide (6 chiffres)');
    const out = await adb(['pair', `${host}:${pairPort}`, String(code)], { timeout: 30_000 });
    if (!/Successfully paired/i.test(out)) throw new Error(out.trim() || 'appairage refusé');
    return out.trim();
};

// --- Écran ---

const shell = (...args) => adb(['-s', serial(), 'shell', ...args]);

const screenSize = async () => {
    const out = await shell('wm', 'size');
    const m = /(\d+)x(\d+)\s*$/m.exec(out.trim());
    return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 1200, h: 1920 };
};

const readScreen = async () => {
    await shell('uiautomator', 'dump', '/sdcard/myhue-ui.xml');
    return parseNodes(await shell('cat', '/sdcard/myhue-ui.xml'));
};

/** Attend un des écrans voulus ; retourne { state, nodes } (state 'other' à l'échéance). */
const waitFor = async (states, timeoutMs) => {
    const until = Date.now() + timeoutMs;
    let last = { state: 'other', nodes: [] };
    while (Date.now() < until) {
        const nodes = await readScreen().catch(() => []);
        last = { state: screenState(nodes), nodes };
        if (states.includes(last.state)) return last;
        await sleep(700);
    }
    return last;
};

const tap = ({ x, y }) => shell('input', 'tap', String(x), String(y));

const backToMyHue = () => shell('monkey', '-p', MYHUE_APP, '-c', 'android.intent.category.LAUNCHER', '1').catch(() => {});

/**
 * Couleur d'un pixel lue sur la tablette même : capture dans un fichier, puis 4 octets
 * extraits par dd (≈ 0,4 s, contre plus de 2 s pour un dump uiautomator ou une capture rapatriée).
 */
const pixelOnDevice = async (p, size) => {
    const skip = 4 + p.y * size.w + p.x; // en-tête de 16 octets = 4 blocs de 4
    const out = await shell(`screencap /data/local/tmp/myhue.raw && dd if=/data/local/tmp/myhue.raw bs=4 skip=${skip} count=1 2>/dev/null | od -An -tu1`);
    const [r, g, b] = out.trim().split(/\s+/).map(Number);
    return { r, g, b };
};

// Une manipulation de la tablette à la fois : les suivantes attendent leur tour
let queue = Promise.resolve();
const exclusive = (fn) => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
};

let size = null; // taille d'écran, lue une fois

/** Connexion gardée ouverte : on ne refait « adb connect » que si la tablette ne répond plus. */
const ensureOnline = async () => {
    const state = serial() ? await adb(['-s', serial(), 'get-state'], { timeout: 3_000 }).catch(() => '') : '';
    if (state.trim() !== 'device') await connect();
    size ??= await screenSize();
};

/**
 * Prépare la course : appli relancée à froid (carte propre, aucune fiche d'une autre auto
 * restée ouverte), puis retour à MyHue. Appelé au lancement d'une recherche avec blocage.
 */
export const prewarm = () => exclusive(async () => {
    await ensureOnline();
    await shell(`input keyevent KEYCODE_WAKEUP; am force-stop ${PKG}; monkey -p ${PKG} -c android.intent.category.LAUNCHER 1`);
    await waitFor(['other', 'blocked'], 12_000); // l'appli a fini de démarrer
    await sleep(3000); // la carte charge les autos
    await backToMyHue();
});

/**
 * Bloque une Flex dans l'appli, au plus vite : lien direct vers sa fiche, on guette le
 * vert du bouton sur la tablette même, un tap, puis on vérifie le blocage à l'écran.
 * @returns {{ ok: true, ms: number } | { ok: false, reason: 'gone'|'already'|'screen'|'offline', detail: string }}
 */
export const block = (carId) => exclusive(async () => {
    const t0 = Date.now();
    // L'id vient du flux public et finit dans une commande shell de la tablette : chiffres seulement
    if (!/^\d{1,10}$/.test(String(carId))) return { ok: false, reason: 'screen', detail: `identifiant d’auto inattendu (${String(carId).slice(0, 20)})` };
    try {
        await ensureOnline();
    } catch (err) {
        return { ok: false, reason: 'offline', detail: err.message };
    }
    let blocked = false;
    try {
        await shell(`input keyevent KEYCODE_WAKEUP; am start -a android.intent.action.VIEW -d '${vehicleLink(carId)}' ${PKG}`);
        // Le bouton vert, vu deux fois de suite (pas une image de transition)
        const button = blockButton(size);
        let seen = 0;
        const until = Date.now() + 12_000;
        while (Date.now() < until && seen < 2) {
            seen = isGreen(await pixelOnDevice(button, size).catch(() => ({}))) ? seen + 1 : 0;
        }
        if (seen < 2) {
            const state = screenState(await readScreen().catch(() => []));
            if (state === 'blocked') return { ok: false, reason: 'already', detail: 'une Flex est déjà bloquée' };
            return { ok: false, reason: 'screen', detail: 'fiche de l’auto pas affichée' };
        }
        await tap(button);
        const tapMs = Date.now() - t0;

        // « The vehicle is waiting » : bloquée. Le même vert sert aussi au « Ok » de « plus disponible ».
        const after = await waitFor(['blocked', 'gone'], 8_000);
        if (after.state === 'blocked') {
            blocked = true;
            console.log(`[Communauto] Flex ${carId} bloquée, tap à ${tapMs} ms`);
            return { ok: true, ms: tapMs };
        }
        if (after.state === 'gone') return { ok: false, reason: 'gone', detail: 'prise juste avant' };
        return { ok: false, reason: 'screen', detail: 'blocage pas confirmé à l’écran' };
    } finally {
        // Ne pas laisser une fiche ouverte : la prochaine course partirait d'une carte propre
        if (!blocked) await shell('input', 'keyevent', 'KEYCODE_BACK').catch(() => {});
        await sleep(blocked ? 1500 : 300);
        await backToMyHue();
    }
});

/** Annule le blocage en cours dans l'appli. */
export const cancelBlock = () => exclusive(async () => {
    await connect();
    try {
        await shell('input', 'keyevent', 'KEYCODE_WAKEUP');
        await shell('monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1');
        let screen = await waitFor(['blocked'], 15_000);
        if (screen.state !== 'blocked') throw new Error('aucun blocage affiché dans l’appli');
        const ok = tipOk(screen.nodes);
        if (ok) {
            await tap(ok);
            await sleep(800);
            screen = await waitFor(['blocked'], 5_000);
        }
        await tap(cancelButton(screen.nodes, await screenSize()));
        const confirm = await waitFor(['confirm'], 6_000);
        if (confirm.state !== 'confirm') throw new Error('confirmation d’annulation pas affichée');
        await tap(confirmCancelButton(confirm.nodes, await screenSize()));
        const after = await waitFor(['other', 'sheet'], 8_000);
        if (after.state === 'blocked' || after.state === 'confirm') throw new Error('annulation pas confirmée');
        return true;
    } finally {
        await sleep(1000);
        await backToMyHue();
    }
});

/** État pour l'écran de réglages : appairée, joignable. */
export const status = async () => {
    if (!target?.host) return { paired: false, online: false, host: null, port: null };
    const online = await connect().then(() => true).catch(() => false);
    return { paired: true, online, host: target.host, port: target.port, serial: target.serial, lastAttempt };
};

/**
 * Entretien (toutes les quelques minutes) : reconnecte si besoin, puis consolide la
 * connexion pour qu'elle survive à ce qui la coupait :
 * - débogage sans fil remis à « activé » s'il a sauté (Android le coupe au changement de Wi-Fi) ;
 * - port fixe 5555 ouvert (adb tcpip), qui tient jusqu'au prochain redémarrage ;
 * - numéro de série retenu, pour retrouver la tablette si son IP change.
 * Retourne true si la tablette répond.
 */
const fixedPortWorks = async () => {
    const out = await adb(['connect', `${target.host}:${FIXED_PORT}`], { timeout: 8_000 }).catch(() => '');
    if (!/connected to/i.test(out)) return false;
    const state = await adb(['-s', `${target.host}:${FIXED_PORT}`, 'get-state'], { timeout: 5_000 }).catch(() => '');
    return state.trim() === 'device';
};

export const keepAlive = () => exclusive(async () => {
    if (!target?.host) return false;
    try {
        await ensureOnline();
    } catch {
        return false;
    }
    target.serial ??= (await shell('getprop', 'ro.serialno').catch(() => '')).trim() || null;
    await shell('settings', 'put', 'global', 'adb_wifi_enabled', '1').catch(() => {});
    // MacroDroid (s'il est installé) rallume le débogage sans fil au démarrage : il lui faut ce droit
    await shell('pm', 'grant', 'com.arlosoft.macrodroid', 'android.permission.WRITE_SECURE_SETTINGS').catch(() => {});
    if (target.port !== FIXED_PORT) {
        if (await fixedPortWorks()) {
            target.port = FIXED_PORT;
        } else {
            // adbd relancé en écoute sur 5555 (la connexion TLS en cours tombe, le débogage sans fil reste)
            await adb(['-s', serial(), 'tcpip', String(FIXED_PORT)], { timeout: 10_000 }).catch(() => {});
            await sleep(3_000);
            if (await fixedPortWorks()) target.port = FIXED_PORT;
            else await connect().catch(() => {}); // repli : le port TLS, retrouvé en mDNS
        }
    }
    return true;
});

export const currentTarget = () => target && { ...target };

// --- Diagnostic : lire et manipuler la tablette à la main (inventaire des automatisations) ---

/** Texte de l'écran (libellés + centres) et appli au premier plan. */
export const debugScreen = () => exclusive(async () => {
    await ensureOnline();
    const nodes = await readScreen();
    const top = await shell('dumpsys', 'window').then((o) => /mCurrentFocus=.*\{[^ ]+ [^ ]+ ([^}\s]+)\}/.exec(o)?.[1] || null).catch(() => null);
    return { focus: top, size, nodes: nodes.map((n) => ({ label: n.label, x: Math.round((n.x1 + n.x2) / 2), y: Math.round((n.y1 + n.y2) / 2), box: [n.x1, n.y1, n.x2, n.y2] })) };
});

/** Capture PNG de l'écran. */
export const debugScreenshot = () => exclusive(async () => {
    await ensureOnline();
    return adb(['-s', serial(), 'exec-out', 'screencap', '-p'], { binary: true, timeout: 20_000 });
});

/** Santé de la tablette : batterie, charge, temps depuis le démarrage, raisons des derniers redémarrages. */
export const debugPower = () => exclusive(async () => {
    await ensureOnline();
    const run = (cmd) => shell(cmd).catch((e) => `ERR ${e.message}`);
    const out = {};
    for (const [k, cmd] of Object.entries({
        battery: 'dumpsys battery',
        uptime: 'uptime',
        bootReason: 'getprop sys.boot.reason; getprop ro.boot.bootreason; getprop persist.sys.boot.reason.history',
        protect: 'settings get global protect_battery; settings get global charging_mode; settings get secure adaptive_charging_enabled',
        stayOn: 'settings get global stay_on_while_plugged_in',
        events: 'logcat -b events -d -t 3000 | grep -E "battery_level|battery_status|power_screen|shutdown|boot_progress_start" | tail -60',
        sysLog: 'logcat -d -t 4000 | grep -iE "shutdown|low battery|thermal|overheat|charger|plugged" | tail -60',
        health: 'dumpsys batterystats --checkin | grep -E "^9,0,l,(bt|dc|lv)," | head -5',
    })) out[k] = (await run(cmd)).trim();
    return out;
});

/** Une action : tap, back, scroll (swipe vertical), launch (paquet), myhue (retour à MyHue). */
export const debugAction = ({ type, x, y, dy, pkg }) => exclusive(async () => {
    await ensureOnline();
    const n = (v) => String(Math.round(Number(v)));
    if (type === 'tap') return shell('input', 'tap', n(x), n(y));
    if (type === 'back') return shell('input', 'keyevent', 'KEYCODE_BACK');
    if (type === 'scroll') {
        // Paysage ou portrait : on glisse au milieu de l'écran tel qu'il est affiché
        const rot = await shell('dumpsys', 'input').then((o) => /SurfaceOrientation: (d)/.exec(o)?.[1]).catch(() => '0');
        const [w, h] = rot === '1' || rot === '3' ? [size.h, size.w] : [size.w, size.h];
        const cx = n(x ?? w / 2), from = Number(y) || Math.round(h * 0.75);
        return shell('input', 'swipe', cx, n(from), cx, n(Math.max(50, from - Number(dy || h * 0.4))), '500');
    }
    if (type === 'launch' && /^[\w.]+$/.test(pkg || '')) return shell(`input keyevent KEYCODE_WAKEUP; monkey -p ${pkg} -c android.intent.category.LAUNCHER 1`);
    if (type === 'myhue') return backToMyHue();
    throw new Error('action inconnue');
});

// --- Volume des médias de la tablette (appel de Cooper) ---

/** Volume « médias » de la tablette (0–15), ou null si elle ne répond pas. */
export const getMediaVolume = () => exclusive(async () => {
    if (!target?.host) return null;
    await ensureOnline();
    const out = await shell('cmd', 'media_session', 'volume', '--stream', '3', '--get');
    const m = /volume is (\d+)/.exec(out);
    return m ? Number(m[1]) : null;
});

export const setMediaVolume = (level) => exclusive(async () => {
    if (!target?.host) return;
    const n = Math.max(0, Math.min(15, Math.round(Number(level))));
    if (!Number.isFinite(n)) return;
    await ensureOnline();
    await shell('cmd', 'media_session', 'volume', '--stream', '3', '--set', String(n));
});
