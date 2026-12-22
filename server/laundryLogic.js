/**
 * Lessive oubliée : logique pure (testée). La porte de la machine reste ouverte entre deux
 * lessives ; la fermer = une lessive lancée. Pas rouverte après le cycle = linge resté dedans.
 */
export const DEFAULTS = { enabled: true, delayMin: 120, repeatMin: 180, maxReminders: 2 };

/** Porte qui s'ouvre ou se ferme → nouvel état. */
export const onDoor = (state, isOpen, ts) => (isOpen ? { closedAt: null, reminders: 0, remindedAt: null } : { closedAt: ts, reminders: 0, remindedAt: null });

/** Faut-il envoyer un rappel maintenant ? (quelqu'un doit être là pour le lire utilement) */
export const reminderDue = (state, now, cfg = DEFAULTS, someoneHome = true) => {
    if (!cfg.enabled || state?.closedAt == null || !someoneHome) return false;
    const n = state.reminders || 0;
    if (n >= cfg.maxReminders) return false;
    if (n === 0) return now - state.closedAt >= cfg.delayMin * 60_000;
    return now - (state.remindedAt ?? state.closedAt) >= cfg.repeatMin * 60_000;
};

const hm = (ms) => {
    const min = Math.round(ms / 60_000);
    const h = Math.floor(min / 60);
    return h ? `${h} h${min % 60 ? String(min % 60).padStart(2, '0') : ''}` : `${min} min`;
};

export const reminderText = (state, now) =>
    (state.reminders || 0) === 0
        ? `🧺 La lessive est sûrement finie : la machine est fermée depuis ${hm(now - state.closedAt)}. Pense à la sortir !`
        : `🧺 Toujours du linge dans la machine (fermée depuis ${hm(now - state.closedAt)}).`;
