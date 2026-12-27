import { useState } from 'react';
import axios from 'axios';
import { cameraPoll } from '../home/widgets/polls';
import type { Level } from '../home/widgets/WidgetCard';
import type { CameraView } from './CameraCard';

export const hourOf = (ts: number) => new Date(ts).toLocaleTimeString('fr-CA', { hour: 'numeric', minute: '2-digit' }).replace(':', ' h ');

/** Pastille et phrase d'état, les mêmes sur la carte de l'accueil et l'écran Caméra. */
export function cameraState(view: CameraView): { level: Level; pill: string; line: string } {
    if (!view.online) return { level: 'off', pill: 'Débranchée', line: 'Débranchée. Elle revient toute seule quand on la rebranche.' };
    if (view.asleep) {
        return {
            level: 'off', pill: 'En veille',
            line: view.private ? 'En veille pendant que vous êtes là : elle ne filme pas.' : 'Coupée à la main jusqu’à votre retour.',
        };
    }
    if (view.videoDown) return { level: 'warn', pill: 'Sans image', line: 'Allumée, mais elle ne donne plus d’image. MyHue réessaie tout seul.' };
    if (view.solo) return { level: 'warn', pill: 'Allumée', line: 'Allumée : vous êtes seul à la maison (seul le Pixel 7 est sur le Wi-Fi).' };
    if (view.private) {
        const until = view.wakeUntil ? ` Elle se rendort à ${hourOf(view.wakeUntil)}.` : '';
        return view.canSleep
            ? { level: 'warn', pill: 'Allumée', line: `Allumée pendant que vous êtes là.${until}` }
            : { level: 'off', pill: 'En pause', line: `En pause pendant que vous êtes là : MyHue ne regarde pas.${until}` };
    }
    return { level: 'ok', pill: 'Veille sur l’appart', line: 'L’appart est vide : elle veille, et prévient en cas d’alerte.' };
}

export const errorOf = (e: unknown, fallback: string) => (axios.isAxiosError(e) ? e.response?.data?.error || fallback : fallback);

/** Allume (réveil 10 min si quelqu'un est là) ou met en veille ; publie le nouvel état. */
export function useCameraPower() {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const power = async (on: boolean) => {
        setBusy(true);
        setError(null);
        try {
            const { data } = await axios.post<CameraView>('/api/camera/power', { on });
            cameraPoll.publish(data);
            return true;
        } catch (e) {
            setError(errorOf(e, 'La caméra ne répond pas'));
            return false;
        } finally {
            setBusy(false);
        }
    };
    return { power, busy, error };
}

