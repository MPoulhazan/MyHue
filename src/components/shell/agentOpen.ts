import { createContext, useContext } from 'react';

/** Micro de l'assistant, pour l'en-tête de l'accueil du téléphone (fourni par AppShell). */
export const AgentOpenContext = createContext<{ busy: boolean; open: () => void } | null>(null);
export const useAgentOpen = () => useContext(AgentOpenContext);
