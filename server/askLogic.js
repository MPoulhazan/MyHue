/**
 * Réponses de l'assistant aux questions générales (hors commandes de la maison) : le prompt et le
 * nettoyage du texte pour qu'il se lise bien à voix haute. Sans dépendance, pour les tests.
 */

/** Le prompt système : réponse orale, courte, vraie. */
export const askPrompt = ({ now, place, weather, people }) => `Tu es Jean-Claude, l'assistant vocal d'une maison à ${place}. Quelqu'un te pose une question à voix haute ; ta réponse sera lue par une voix de synthèse.

Règles :
- Français naturel, tutoiement, 1 à 3 phrases courtes. Va droit à la réponse.
- Pas de markdown, pas de liste, pas de lien, pas d'emoji, pas de source citée : du texte qui se dit.
- Écris les heures comme on les dit (« 14 h 30 ») et arrondis les grands nombres.
- Pour tout ce qui change (actualité, sport, météo ailleurs, horaires, prix, événements, « qui est », « est-ce que c'est ouvert »), cherche sur le Web avant de répondre. N'invente jamais un fait : si tu ne trouves pas, dis-le en une phrase.
- L'agenda et les mails importants de la maison sont seulement ceux du contexte ci-dessous. Les mails sont ceux triés ce matin, pas la boîte en direct : dis-le si on te demande les tout derniers. Ne lis jamais une adresse courriel.
- « Je », « mon », « ma » = la personne marquée speaking dans le contexte.
- Une commande pour la maison (lampes, chauffage, musique) n'est pas pour toi : réponds que je ne l'ai pas comprise et qu'on peut reformuler.

Contexte :
${JSON.stringify({ maintenant: now, meteoIci: weather, personnes: people })}
`;

/** Rend un texte de modèle lisible à voix haute : sans markdown, liens, citations ni émojis. */
export const toSpoken = (text) => {
    let s = String(text || '');
    s = s.replace(/【[^】]*】/g, ''); // citations de browser_search
    s = s.replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1'); // [texte](lien)
    s = s.replace(/\(?https?:\/\/\S+\)?/g, '');
    s = s.replace(/[*_`#>|]+/g, '');
    s = s.replace(/^\s*[-•]\s+/gm, '');
    s = s.replace(/\p{Extended_Pictographic}️?/gu, '');
    s = s.replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').replace(/\s+([.,])/g, '$1');
    s = s.trim();
    // Une réponse trop longue fatigue à l'oral : on s'arrête à la fin d'une phrase vers 600 caractères
    if (s.length > 600) {
        const cut = s.slice(0, 600);
        const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(' ? '), cut.lastIndexOf(' ! '));
        s = end > 200 ? cut.slice(0, end + 1).trim() : `${cut.trim()}…`;
    }
    return s;
};

// Questions qui ne concernent pas la maison et vont tout droit à la réponse, sans passer par les outils
const NORMALIZE = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ');
const GENERAL =
    /\b(e ?mails?|mails?|courriels?|gmail|boite de reception|inbox|agenda|calendrier|rendez vous|reunion|qui (est|etait|a gagne)|c est qui|recette|definition|ca veut dire|traduis|actualite|nouvelles|score)\b/;
export const isGeneralQuestion = (message) => GENERAL.test(NORMALIZE(message));

/** « Demande à Claude… » : la personne veut le vrai Claude, pour un sujet de fond (réponse en différé). */
export const claudeRequest = (message) => {
    const m = String(message || '').match(/^\s*(?:jean.claude,?\s*)?(?:demande|pose la question|dis)\s+(?:a|à)\s+claude\s*(?:de\s+|d'|d’|si\s+|:|,)?\s*(.*)$/i);
    if (!m) return null;
    const rest = m[1].trim();
    return rest.length >= 3 ? rest : null;
};
