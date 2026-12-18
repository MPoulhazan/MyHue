import { useEffect, useState } from 'react';
import axios from 'axios';
import { Icon } from '../Icon';

interface Clip { id: string; at: number; reason: string; seconds: number }

const whenOf = (ts: number) => {
    const d = new Date(ts);
    const day = d.toDateString() === new Date().toDateString() ? 'Aujourd’hui' : d.toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
    return `${day.charAt(0).toUpperCase()}${day.slice(1)}, ${d.toLocaleTimeString('fr-CA', { hour: 'numeric', minute: '2-digit' }).replace(':', ' h ')}`;
};

/** Les clips des alertes (gardés 7 jours sur le Pi) : miniature, lecture, effacer. */
export function CameraClips({ canTest }: { canTest: boolean }) {
    const [clips, setClips] = useState<Clip[] | null>(null);
    const [playing, setPlaying] = useState<string | null>(null);
    const [note, setNote] = useState<string | null>(null);

    useEffect(() => {
        axios.get<{ clips: Clip[] }>('/api/camera/clips').then(({ data }) => setClips(data.clips)).catch(() => setClips([]));
    }, []);

    const remove = async (id: string) => {
        const { data } = await axios.delete<{ clips: Clip[] }>(`/api/camera/clips/${id}`).catch(() => ({ data: null }));
        if (data) setClips(data.clips);
        if (playing === id) setPlaying(null);
    };
    const test = async () => {
        setNote(null);
        try {
            await axios.post('/api/camera/test');
            setNote('Essai lancé : deux photos puis un clip de 15 s arrivent sur Telegram. Le clip apparaîtra ici.');
        } catch (e) {
            setNote(axios.isAxiosError(e) ? e.response?.data?.error || 'Essai impossible' : 'Essai impossible');
        }
    };

    return (
        <section className="camera-clips">
            <h3>Alertes</h3>
            <p className="wcard-line">Porte ou mouvement pendant la garde, fumée ou fuite : si elle veille, deux photos et un clip de 15 s partent sur Telegram. En veille, rien.</p>
            {clips === null ? null : clips.length === 0 ? (
                <p className="wcard-line camera-note">Aucun clip ces 7 derniers jours.</p>
            ) : (
                <ul className="camera-clip-list">
                    {clips.map((c) => (
                        <li key={c.id} className={playing === c.id ? 'open' : ''}>
                            {playing === c.id ? (
                                <video src={`/api/camera/clips/${c.id}.mp4`} autoPlay controls playsInline />
                            ) : (
                                <button type="button" className="camera-clip-thumb" onClick={() => setPlaying(c.id)} aria-label={`Lire le clip : ${c.reason}`}>
                                    <img src={`/api/camera/clips/${c.id}.jpg`} alt="" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
                                    <Icon name="play" size={22} strokeWidth={2.4} />
                                </button>
                            )}
                            <span className="camera-clip-meta"><b>{whenOf(c.at)}</b><small>{c.reason}</small></span>
                            <button type="button" className="round-btn" aria-label="Effacer ce clip" onClick={() => remove(c.id)}><Icon name="trash" size={18} strokeWidth={2} /></button>
                        </li>
                    ))}
                </ul>
            )}
            {canTest && <button type="button" className="camera-btn camera-test" onClick={test}><Icon name="bolt" size={18} strokeWidth={2} /> Faire un essai</button>}
            {note && <p className="wcard-line camera-note">{note}</p>}
        </section>
    );
}
