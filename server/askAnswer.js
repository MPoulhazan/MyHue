/**
 * Répond à voix haute aux questions qui ne sont pas des commandes de la maison (culture, actualité,
 * agenda, mails triés le matin…). Groq gpt-oss-120b avec sa recherche Web intégrée : gratuit,
 * sur le Pi, sans le PC. Remplace l'ancien « Je passe la main à Claude » qui ne donnait qu'un lien.
 */
import { GROQ_API_KEY, groqClient } from './llm.js';
import * as myDay from './myDay.js';
import { getOutdoorWeather } from './sensors.js';
import { askPrompt, toSpoken } from './askLogic.js';

const MODEL = process.env.GROQ_ASK_MODEL || 'openai/gpt-oss-120b';
const FALLBACK_MODEL = 'openai/gpt-oss-20b';
const MAX_WAIT_S = 15;
const TZ =process.env.TZ || 'America/Toronto';

/**
 * @param {{ message: string, history?: {role,content}[], person?: string|null }} input
 * @returns {Promise<string>} la réponse, prête à être dite
 */
export const answerQuestion = async ({ message, history = [], person = null }) => {
    if (!GROQ_API_KEY) return 'Je ne peux pas répondre à ça : la clé Groq n’est pas configurée.';
    const weather = await getOutdoorWeather().catch(() => null);
    const system = askPrompt({
        now: new Date().toLocaleString('fr-CA', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
        place: 'Montréal',
        weather,
        people: myDay.answerContext(person),
    });
    const ask = async (model) => {
        const { data } = await groqClient.post(
            '/chat/completions',
            {
                model,
                messages: [{ role: 'system', content: system }, ...history.slice(-4), { role: 'user', content: message }],
                tools: [{ type: 'browser_search' }],
                tool_choice: 'auto',
                temperature: 0.3,
                reasoning_effort: 'low',
                max_tokens: 2000,
            },
            { timeout: 45_000 },
        );
        return toSpoken(data?.choices?.[0]?.message?.content);
    };
    try {
        let text;
        try {
            text = await ask(MODEL);
        } catch (err) {
            // Palier gratuit : 8 000 jetons par minute et par modèle, et une recherche Web en prend ~8 000.
            // Attente courte : on patiente et on redemande au même modèle (le petit se trompe plus souvent).
            if (err.response?.status !== 429) throw err;
            const wait = Number(err.response.headers?.['retry-after']) || Number(String(err.response.data?.error?.message || '').match(/try again in ([\d.]+)s/)?.[1]) || 60;
            if (wait <= MAX_WAIT_S) {
                await new Promise((r) => setTimeout(r, Math.ceil(wait * 1000) + 300));
                text = await ask(MODEL).catch((again) => {
                    if (again.response?.status !== 429 || MODEL === FALLBACK_MODEL) throw again;
                    return ask(FALLBACK_MODEL);
                });
            } else if (MODEL !== FALLBACK_MODEL) {
                text = await ask(FALLBACK_MODEL);
            } else throw err;
        }
        return text || 'Je n’ai pas trouvé de réponse, désolé.';
    } catch (err) {
        if (err.response?.status === 429) return 'J’ai trop parlé d’un coup, redemande-moi dans une minute.';
        if (err.code === 'ECONNABORTED') return 'Ma recherche a pris trop de temps, redemande-moi.';
        console.warn('[Réponse] Groq :', err.response?.data?.error?.message || err.message);
        return 'Je n’arrive pas à répondre pour l’instant, réessaie dans un moment.';
    }
};
