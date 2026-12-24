/**
 * URL audio directe d'une vidéo YouTube via yt-dlp (en cache 4 h).
 */
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const cache = new Map(); // videoId -> { url, expiresAt }

// YouTube donne parfois un lien qui refuse (403) tout ce qui suit le premier Mo : l'enceinte s'arrête aussitôt.
// Le tirage change d'une demande à l'autre ; en dernier essai, on se présente comme une autre appli.
const CLIENTS = [null, null, 'android_vr'];
const PROBE_FROM = 2_000_000;

/** Le lien se lit-il au-delà du premier Mo ? Seul un refus net compte : une panne de réseau ne condamne pas le lien. */
export const isPlayable = async (url, fetchFn = fetch) => {
    try {
        const res = await fetchFn(url, { headers: { Range: `bytes=${PROBE_FROM}-${PROBE_FROM + 1}` }, signal: AbortSignal.timeout(5000) });
        await res.body?.cancel();
        return res.status !== 403 && res.status !== 410;
    } catch {
        return true;
    }
};

/** Premier lien lisible, en redemandant à YouTube si besoin. */
export const firstPlayable = async (extract, probe = isPlayable) => {
    for (const client of CLIENTS) {
        const url = await extract(client);
        if (await probe(url)) return url;
    }
    throw new Error('YouTube refuses this audio (403)');
};

/** Oublie le lien gardé (refusé par YouTube) : la prochaine demande en prend un neuf. */
export const forgetAudioUrl = (videoId, url) => {
    if (cache.get(videoId)?.url === url) cache.delete(videoId);
};

const extractAudio = async (videoId, client) => {
    const { stdout } = await execFileAsync(
        'yt-dlp',
        [
            '-f',
            'bestaudio[ext=m4a]/bestaudio',
            '--get-url',
            '--no-warnings',
            '--no-playlist',
            ...(client ? ['--extractor-args', `youtube:player_client=${client}`] : []),
            `https://www.youtube.com/watch?v=${videoId}`,
        ],
        { timeout: 15000 },
    );

    const url = stdout.trim();
    if (!url) throw new Error('yt-dlp returned empty URL');
    return url;
};

export const getYtDlpAudioUrl = async (videoId) => {
    const cached = cache.get(videoId);
    if (cached && cached.expiresAt > Date.now()) return cached.url;
    const url = await firstPlayable((client) => extractAudio(videoId, client));

    // Les URLs YouTube expirent après ~6 h
    cache.set(videoId, { url, expiresAt: Date.now() + 4 * 60 * 60 * 1000 });
    return url;
};

const videoCache = new Map(); // videoId -> { url, expiresAt }

/**
 * URL vidéo directe (sans le son) d'une vidéo YouTube, pour un écran Cast : la bûche de la veillée.
 * H.264 jusqu'à 1080p, sinon le MP4 360p avec le son.
 */
export const getYtDlpVideoUrl = async (videoId) => {
    const cached = videoCache.get(videoId);
    if (cached && cached.expiresAt > Date.now()) return cached.url;
    const { stdout } = await execFileAsync(
        'yt-dlp',
        ['-f', 'bestvideo[ext=mp4][vcodec^=avc1][height<=1080]/18', '--get-url', '--no-warnings', '--no-playlist', `https://www.youtube.com/watch?v=${videoId}`],
        { timeout: 20000 },
    );
    const url = stdout.trim().split('\n')[0];
    if (!url) throw new Error('yt-dlp returned empty URL');
    videoCache.set(videoId, { url, expiresAt: Date.now() + 4 * 60 * 60 * 1000 });
    return url;
};

const muxedCache = new Map(); // videoId -> { url, expiresAt }

/**
 * URL d'un MP4 avec l'image ET le son (une bande-annonce sur un écran Cast). YouTube ne garde
 * ces fichiers d'un seul tenant qu'en 360p (format 18) pour la plupart des vidéos.
 */
export const getYtDlpMuxedUrl = async (videoId) => {
    const cached = muxedCache.get(videoId);
    if (cached && cached.expiresAt > Date.now()) return cached.url;
    const { stdout } = await execFileAsync(
        'yt-dlp',
        ['-f', 'best[ext=mp4][vcodec!=none][acodec!=none][height<=1080]/18', '--get-url', '--no-warnings', '--no-playlist', `https://www.youtube.com/watch?v=${videoId}`],
        { timeout: 20000 },
    );
    const url = stdout.trim().split('\n')[0];
    if (!url) throw new Error('yt-dlp returned empty URL');
    muxedCache.set(videoId, { url, expiresAt: Date.now() + 4 * 60 * 60 * 1000 });
    return url;
};
