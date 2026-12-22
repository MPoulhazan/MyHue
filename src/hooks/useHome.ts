import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { stateToHex, ctToHex, hexToXy, pctToBri, briToPct } from '../utils/hueColor';
import { scenesByRoom } from '../utils/hueScenes';
import type { RoomScene } from '../utils/hueScenes';
import { useCast } from './useCast';
import { readDayPick } from '../pages/myDayPick';
import { PHONE_QUERY } from './useIsPhone';

export interface DashLight {
    id: string;
    name: string;
    room: string;
    color: string;
    level: number; // 0-100, 0 = éteinte
    reachable: boolean;
    dimmable: boolean;
    colorable: boolean;
}

export interface Swatch {
    label: string;
    hex: string;
    ct?: number;
}

export const SWATCHES: Swatch[] = [
    { label: 'Blanc chaud', hex: ctToHex(420), ct: 420 },
    { label: 'Blanc neutre', hex: ctToHex(300), ct: 300 },
    { label: 'Blanc froid', hex: ctToHex(200), ct: 200 },
    { label: 'Corail', hex: '#FF7A59' },
    { label: 'Rouge', hex: '#FF3B5C' },
    { label: 'Violet', hex: '#A26BFF' },
    { label: 'Bleu', hex: '#4F7DFF' },
    { label: 'Vert', hex: '#2FD98A' },
];

interface HueBody {
    on?: boolean;
    bri?: number;
    ct?: number; // mireds
    xy?: number[];
    _hex?: string;
}

export interface LogEntry {
    id: number;
    t: string;
    msg: string;
    color?: string;
    href?: string;
    /** Capteur de porte concerné : le nom affiché suit son nom actuel */
    did?: string;
}

/** Un échange avec l'agent, gardé le temps de la session. */
export interface AgentTurn {
    id: number;
    role: 'user' | 'assistant';
    content: string;
    escalation?: string;
}

/** Réponse de l'agent ; silent = ordre exécuté sans erreur, rien à lire à voix haute. */
export interface AgentAnswer {
    text: string;
    silent: boolean;
}

// Échanges renvoyés à l'agent pour qu'il suive la conversation
const AGENT_MEMORY = 10;

export interface Climate {
    temperature: number | null;
    humidity: number | null;
    pressure: number | null;
    battery: number | null;
}

export interface Heating {
    connected: boolean;
    power: boolean;
    mode: string;
    temperature: number;
    fanSpeed?: string;
    vaneVertical?: string;
    lastUpdated?: string | null;
    /** La pièce ne suit pas : peut-être éteinte à la télécommande */
    uncertain?: { since: number; reason: string } | null;
}

/** Sonde de pièce (ni le balcon ni la hotte de la cuisinière). */
export const isRoomThermo = (s: Sensor) => s.props.temperature != null && (!s.role || s.role === 'indoor');

export interface Sensor {
    did: string;
    name: string;
    type: string;
    room: string | null;
    outside: boolean;
    /** Porte par où on peut entrer : message si elle s'ouvre quand la maison est vide */
    access?: boolean;
    /** Thermomètre : pièce, balcon (outdoor) ou hotte de la cuisinière (stove) ; null sinon */
    role?: 'indoor' | 'outdoor' | 'stove' | null;
    /** En pause : échéance (ms), 'forever' sans fin, null sinon */
    pausedUntil: number | 'forever' | null;
    isOnline: boolean;
    lastUpdated: string | null;
    props: { temperature: number | null; humidity: number | null; pressure: number | null; battery: number | null; isOpen: boolean | null; leak?: boolean | null; smoke?: boolean | null; lastMotion?: string | null; lastOpen?: string | null };
    /** Porte ou boîte : depuis quand elle est dans son état actuel (ISO) */
    stateSince?: string | null;
}

/** Service dont dépend la maison (pont Hue, Zigbee, Home Assistant...), vu par le serveur. */
export interface ServiceHealth {
    id: string;
    label: string;
    ok: boolean;
    since: string;
    hint: string | null;
}

/** La température dehors de toute l'app (GET /api/weather) : balcon fiable, sinon Open-Meteo. */
export interface Weather {
    condition: string;
    temperature: number | null;
    humidity?: number | null;
    source?: 'balcon' | 'météo';
}

export interface Period {
    label: string;
    from: string; // HH:MM
    target: number;
}

export interface ThermostatStatus {
    enabled: boolean;
    target: number | null;
    why: string;
    untilLabel: string | null;
    period: { label: string; target: number; nextLabel: string } | null;
    away: boolean;
    anyoneHome: boolean | null;
    offset: number;
    status: { state: string; text: string };
    config: { schedule: Period[]; awayTarget: number; override: { target: number; until: number } | null };
}

export interface Moment {
    id: string;
    label: string;
    icon: string;
}

/** Ambiance appliquée à une pièce : blanc (ct) ou couleur (hex), à une intensité donnée. */
export interface Ambiance {
    label: string;
    level: number;
    ct?: number;
    hex?: string;
    /** Effet natif Hue (API v2) appliqué par le serveur à la place d'une couleur fixe */
    effect?: 'candle';
}

const hhmm = (d: Date) => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const now = () => hhmm(new Date());
let logSeq = 0;

// Entrée du journal serveur (/api/journal)
interface JournalEntry {
    id: string;
    ts: number;
    kind: string;
    title: string;
    data?: { did?: string; isOpen?: boolean; level?: string };
}

const journalColor = (e: JournalEntry) => {
    if (e.data?.level === 'alert') return '#FF3B5C';
    if (e.kind === 'door' && e.data?.isOpen) return '#FFB547';
    if (e.kind === 'companion' || e.kind === 'automation') return '#C8F560';
    return undefined;
};

const fromJournal = (e: JournalEntry): LogEntry => ({
    id: ++logSeq,
    t: hhmm(new Date(e.ts)),
    msg: e.title,
    color: journalColor(e),
    did: e.kind === 'door' ? e.data?.did : undefined,
});

export function useHome() {
    const [lights, setLights] = useState<DashLight[]>([]);
    const [rooms, setRooms] = useState<string[]>([]);
    const [climate, setClimate] = useState<Climate>({ temperature: null, humidity: null, pressure: null, battery: null });
    const [door, setDoor] = useState<{ name: string; open: boolean | null; since: string } | null>(null);
    const [heating, setHeating] = useState<Heating | null>(null);
    const [log, setLog] = useState<LogEntry[]>([]);
    // hue : null tant que le pont n'a pas encore répondu (chargement, pas une panne)
    const [online, setOnline] = useState<{ hue: boolean | null; zigbee: boolean }>({ hue: null, zigbee: false });
    const [sensors, setSensors] = useState<Sensor[]>([]);
    const [health, setHealth] = useState<ServiceHealth[]>([]);
    const [weather, setWeather] = useState<Weather | null>(null);
    const [moments, setMoments] = useState<Moment[]>([]);
    const [thermostat, setThermostat] = useState<ThermostatStatus | null>(null);
    const [roomScenes, setRoomScenes] = useState<Record<string, RoomScene[]>>({});
    const [conversation, setConversation] = useState<AgentTurn[]>([]);
    const [thinking, setThinking] = useState(false);
    const conversationRef = useRef<AgentTurn[]>([]);
    conversationRef.current = conversation;

    const editing = useRef<Record<string, number>>({});
    const pending = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
    const roomOf = useRef<Record<string, string>>({});
    const groupOf = useRef<Record<string, string>>({});

    const push = useCallback((msg: string, color?: string, href?: string) => {
        setLog((l) => [{ id: ++logSeq, t: now(), msg, color, href }, ...l].slice(0, 40));
    }, []);

    // --- Hue ---
    const loadLights = useCallback(async () => {
        try {
            const { data } = await axios.get('/api/hue/lights');
            setOnline((o) => ({ ...o, hue: true }));
            setLights((prev) => {
                const byId = Object.fromEntries(prev.map((l) => [l.id, l]));
                return Object.entries<any>(data).map(([id, l]) => {
                    // Ne pas écraser une lampe que l'utilisateur est en train de régler
                    if (byId[id] && Date.now() - (editing.current[id] || 0) < 2500) return byId[id];
                    const dimmable = l.state.bri !== undefined;
                    return {
                        id,
                        name: l.name.replace(/^Hue lightstrip /, 'Strip '),
                        room: roomOf.current[id] || 'Autres',
                        color: dimmable ? stateToHex(l.state) : '#FFE2B8',
                        level: l.state.on ? (dimmable ? briToPct(l.state.bri) : 100) : 0,
                        reachable: l.state.reachable !== false,
                        dimmable,
                        colorable: Boolean(l.state.colormode),
                    };
                });
            });
        } catch {
            setOnline((o) => ({ ...o, hue: false }));
        }
    }, []);

    // Pièces et scènes Hue, redemandées tant que le pont n'a pas répondu
    const groupsLoaded = useRef(false);
    const loadGroups = useCallback(async () => {
        try {
            const { data } = await axios.get('/api/hue/groups');
            const names: string[] = [];
            const roomOfGroup: Record<string, string> = {};
            for (const [gid, g] of Object.entries<any>(data)) {
                if (g.type !== 'Room' || !g.lights.length) continue;
                names.push(g.name);
                roomOfGroup[gid] = g.name;
                groupOf.current[g.name] = gid;
                g.lights.forEach((id: string) => (roomOf.current[id] = g.name));
            }
            setRooms(names);
            groupsLoaded.current = true;
            const { data: scenes } = await axios.get('/api/hue/scenes');
            setRoomScenes(scenesByRoom(scenes, roomOfGroup));
        } catch { /* pont injoignable : nouvel essai au prochain passage */ }
    }, []);

    useEffect(() => {
        const tick = async () => {
            if (!groupsLoaded.current) await loadGroups();
            await loadLights();
        };
        tick();
        const t = setInterval(tick, 3000);
        return () => clearInterval(t);
    }, [loadGroups, loadLights]);

    // body au format Hue ; _hex (la couleur voulue) n'est pas envoyé au pont
    const sendState = useCallback((id: string, body: HueBody, delay = 120) => {
        clearTimeout(pending.current[id]);
        pending.current[id] = setTimeout(() => {
            const { _hex: _unused, ...hue } = body;
            axios.put(`/api/hue/lights/${id}/state`, { ...hue, transitiontime: 2 }).catch(() => {});
        }, delay);
    }, []);

    const lightsRef = useRef<DashLight[]>([]);
    lightsRef.current = lights;

    const setLevel = useCallback((ids: string[], pct: number) => {
        const targets = lightsRef.current.filter((l) => ids.includes(l.id) && l.reachable);
        targets.forEach((l) => {
            editing.current[l.id] = Date.now();
            sendState(l.id, pct === 0 ? { on: false } : l.dimmable ? { on: true, bri: pctToBri(pct) } : { on: true });
        });
        const set = new Set(targets.map((l) => l.id));
        setLights((ls) => ls.map((l) => (set.has(l.id) ? { ...l, level: l.dimmable ? pct : pct > 0 ? 100 : 0 } : l)));
    }, [sendState]);

    const setColor = useCallback((ids: string[], sw: Swatch) => {
        const targets = lightsRef.current.filter((l) => ids.includes(l.id) && l.reachable && l.colorable);
        targets.forEach((l, i) => {
            editing.current[l.id] = Date.now();
            const level = l.level || 60;
            // Décalage par lampe : la couleur se propage en vague
            sendState(l.id, { on: true, bri: pctToBri(level), ...(sw.ct ? { ct: sw.ct } : { xy: hexToXy(sw.hex), _hex: sw.hex }) }, i * 60);
        });
        const set = new Set(targets.map((l) => l.id));
        setLights((ls) => ls.map((l) => (set.has(l.id) ? { ...l, color: sw.hex, level: l.level || 60 } : l)));
    }, [sendState]);

    const applyAmbiance = useCallback((ids: string[], a: Ambiance) => {
        const targets = lightsRef.current.filter((l) => ids.includes(l.id) && l.reachable);
        if (a.effect === 'candle') {
            // Vacillement natif dans l'ampoule (comme l'appli Hue) : c'est le Pi qui parle à l'API v2
            targets.forEach((l) => (editing.current[l.id] = Date.now()));
            axios.post('/api/lights/candle', { ids: targets.map((l) => l.id) }).catch(() => {});
        } else targets.forEach((l, i) => {
            editing.current[l.id] = Date.now();
            const color = !l.colorable ? {} : a.ct ? { ct: a.ct } : a.hex ? { xy: hexToXy(a.hex), _hex: a.hex } : {};
            sendState(l.id, l.dimmable ? { on: true, bri: pctToBri(a.level), ...color } : { on: true }, i * 60);
        });
        const set = new Set(targets.map((l) => l.id));
        const hex = a.ct ? ctToHex(a.ct) : a.hex;
        setLights((ls) => ls.map((l) => (set.has(l.id) ? { ...l, level: l.dimmable ? a.level : 100, color: l.colorable && hex ? hex : l.color } : l)));
    }, [sendState]);

    // --- Capteurs (SSE) ---
    useEffect(() => {
        const es = new EventSource('/api/sensors/events');
        let lastDoor: boolean | null = null;
        es.onmessage = (ev) => {
            try {
                const sensors = JSON.parse(ev.data) as any[];
                setSensors(sensors);
                setOnline((o) => ({ ...o, zigbee: true }));
                const th = sensors.find((s) => s.props?.temperature != null && (!s.role || s.role === 'indoor'));
                if (th) setClimate({ ...th.props, name: th.name });
                const d = sensors.find((s) => s.type === 'door');
                if (d) {
                    const open = d.props?.isOpen ?? null;
                    if (open !== lastDoor) setDoor({ name: d.name, open, since: now() });
                    lastDoor = open;
                }
            } catch { /* ignore */ }
        };
        es.onerror = () => setOnline((o) => ({ ...o, zigbee: false }));
        return () => es.close();
    }, []);

    // --- Santé des services : un service en panne s'affiche sur tous les écrans ---
    const loadHealth = useCallback(() => {
        axios.get('/api/health').then(({ data }) => setHealth(data.services)).catch(() => {
            // Serveur muet : plus rien n'est à jour à l'écran
            setHealth((h) => (h.some((s) => s.id === 'myhue') ? h : [{
                id: 'myhue', label: 'Serveur MyHue', ok: false, since: new Date().toISOString(),
                hint: 'L’écran ne joint plus MyHue : l’état affiché n’est plus à jour.',
            }]));
        });
    }, []);
    useEffect(() => {
        loadHealth();
        const t = setInterval(loadHealth, 20_000);
        return () => clearInterval(t);
    }, [loadHealth]);

    // Chauffage changé ailleurs (téléphone, voix, automatisme) : le journal en direct prévient, on relit
    const refreshHeatingRef = useRef<() => void>(() => {});

    // --- Journal de la maison (portes, clim, automatismes, compagnon) ---
    // Les échanges avec l'agent restent locaux : ils sont déjà affichés par askAgent
    useEffect(() => {
        let alive = true; // réponse ignorée après démontage (sinon le journal apparaît deux fois)
        axios.get('/api/journal', { params: { limit: 25 } }).then(({ data }) => {
            if (!alive) return;
            const entries = (data.entries as JournalEntry[]).filter((e) => e.kind !== 'agent');
            setLog((l) => [...l, ...entries.map(fromJournal)].slice(0, 40));
        }).catch(() => {});
        const es = new EventSource('/api/journal/stream');
        es.onmessage = (ev) => {
            try {
                const e = JSON.parse(ev.data) as JournalEntry;
                if (e.kind !== 'agent') setLog((l) => [fromJournal(e), ...l].slice(0, 40));
                if (e.kind === 'heating' || e.kind === 'presence') refreshHeatingRef.current();
            } catch { /* ignore */ }
        };
        return () => {
            alive = false;
            es.close();
        };
    }, []);

    // --- Météo extérieure et Moments ---
    useEffect(() => {
        const loadWeather = () => axios.get('/api/weather').then(({ data }) => setWeather(data)).catch(() => {});
        loadWeather();
        axios.get('/api/moments').then(({ data }) => setMoments(data.moments)).catch(() => {});
        const t = setInterval(loadWeather, 10 * 60_000);
        return () => clearInterval(t);
    }, []);

    /** same : Aléatoire en une seule couleur partout (appui long) */
    const runMoment = useCallback(async (id: string, opts: { same?: boolean } = {}) => {
        try {
            const { data } = await axios.post(`/api/moments/${id}`, opts.same ? { same: true } : {});
            if (data?.empty) push('Aucune lampe allumée');
        } catch {
            push('Moment · échec', '#FF3B5C');
        }
        setTimeout(loadLights, 800);
    }, [push, loadLights]);

    // Scène Hue d'une pièce : le pont l'applique à tout le groupe
    const activateScene = useCallback(async (room: string, scene: RoomScene) => {
        const gid = groupOf.current[room];
        if (!gid) return;
        try {
            await axios.put(`/api/hue/groups/${gid}/action`, { scene: scene.id });
        } catch {
            push(`${scene.name} · échec`, '#FF3B5C');
        }
        setTimeout(loadLights, 800);
    }, [push, loadLights]);

    // --- Chauffage ---
    const loadHeating = useCallback(() => {
        axios.get('/api/heating/status').then(({ data }) =>
            setHeating({ connected: data.connected, ...data.state, uncertain: data.uncertain }),
        ).catch(() => {});
    }, []);
    useEffect(() => {
        loadHeating();
        const t = setInterval(loadHeating, 60_000);
        return () => clearInterval(t);
    }, [loadHeating]);

    // --- Thermostat intelligent ---
    const loadThermostat = useCallback(() => {
        axios.get('/api/thermostat').then(({ data }) => setThermostat(data)).catch(() => {});
    }, []);
    useEffect(() => {
        loadThermostat();
        const t = setInterval(loadThermostat, 60_000);
        return () => clearInterval(t);
    }, [loadThermostat]);

    useEffect(() => {
        refreshHeatingRef.current = () => {
            loadHeating();
            loadThermostat();
        };
        // Écran rallumé (tablette en veille) : l'état a pu changer pendant ce temps
        const onVisible = () => document.visibilityState === 'visible' && refreshHeatingRef.current();
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [loadHeating, loadThermostat]);

    const updateThermostat = useCallback(async (patch: Record<string, unknown>) => {
        const { data } = await axios.put('/api/thermostat', patch);
        setThermostat(data);
        return data as ThermostatStatus;
    }, []);

    const overrideTarget = useCallback(async (target: number | null) => {
        try {
            const { data } = target == null
                ? await axios.delete('/api/thermostat/override')
                : await axios.post('/api/thermostat/override', { target });
            setThermostat(data);
        } catch {
            push('Thermostat · consigne refusée', '#FF3B5C');
        }
    }, [push]);

    const controlHeating = useCallback(async (patch: Partial<Heating>) => {
        setHeating((h) => (h ? { ...h, ...patch } : h));
        try {
            const { data } = await axios.post('/api/heating/control', patch);
            if (data?.mode) setHeating((h) => (h ? { ...h, ...data } : h));
            loadThermostat(); // « arrêt » ou « froid » désactivent le thermostat
        } catch {
            push('Clim · commande échouée', '#FF3B5C');
        }
    }, [push, loadThermostat]);

    // Changée à la télécommande : MyHue recopie l'état sans rien envoyer
    const syncHeating = useCallback(async (power: boolean) => {
        try {
            const { data } = await axios.post('/api/heating/sync', { power });
            setHeating({ connected: data.connected, ...data.state, uncertain: data.uncertain });
            loadThermostat();
        } catch {
            push('Clim · mise à jour refusée', '#FF3B5C');
        }
    }, [push, loadThermostat]);

    // --- Musique ---
    const cast = useCast(push);

    // --- Agent ---
    // Renvoie la réponse de l'agent. En vocal : lue à voix haute, ou un simple son si l'ordre a réussi (silent)
    const askAgent = useCallback(async (message: string): Promise<AgentAnswer | undefined> => {
        const history = conversationRef.current.slice(-AGENT_MEMORY).map(({ role, content }) => ({ role, content }));
        const say = (role: AgentTurn['role'], content: string, escalation?: string) =>
            setConversation((c) => [...c, { id: ++logSeq, role, content, escalation }]);
        push(`> ${message}`);
        say('user', message);
        setThinking(true);
        try {
            const { data } = await axios.post('/api/agent', { message, history, person: readDayPick(), source: window.matchMedia(PHONE_QUERY).matches ? 'phone' : 'tablet' });
            const reply: string = data.message || data.reply || 'OK';
            push(reply, '#C8F560', data.escalation?.url);
            say('assistant', reply, data.escalation?.url);
            setTimeout(loadLights, 600);
            setTimeout(cast.refresh, 1500); // l'agent a peut-être lancé ou coupé la musique
            return { text: reply, silent: Boolean(data.silent) };
        } catch {
            push('Agent indisponible', '#FF3B5C');
            say('assistant', 'Je n’arrive pas à joindre l’agent. Réessaie dans un instant.');
            return { text: 'Agent indisponible.', silent: false };
        } finally {
            setThinking(false);
        }
    }, [push, loadLights, cast.refresh]);

    const clearConversation = useCallback(() => setConversation([]), []);

    // Un capteur renommé : ses anciennes entrées prennent le nouveau nom (« Porte chambre » → « Porte d'entrée »)
    const namedLog = useMemo(() => log.map((e) => {
        const name = e.did && sensors.find((s) => s.did === e.did)?.name;
        const sep = e.msg.indexOf(' : ');
        return name && sep > 0 ? { ...e, msg: name + e.msg.slice(sep) } : e;
    }), [log, sensors]);

    return {
        lights, rooms, roomScenes, climate, door, heating, log: namedLog, online, sensors, health, loadHealth, weather, moments, thermostat, conversation, thinking,
        push, clearConversation, setLevel, setColor, applyAmbiance, activateScene, controlHeating, syncHeating, askAgent, runMoment, updateThermostat, overrideTarget, cast,
    };
}

export type Home = ReturnType<typeof useHome>;

/** État de la maison partagé par tous les écrans : une seule connexion au serveur. */
export const HomeContext = createContext<Home | null>(null);

export function useHomeData(): Home {
    const home = useContext(HomeContext);
    if (!home) throw new Error('useHomeData doit être appelé sous AppShell');
    return home;
}
